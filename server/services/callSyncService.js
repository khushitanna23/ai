const {
  getCallLogs,
  getCallBySid,
  saveCallLog,
  updateCallLogBySid,
} = require('../models/CallLog');
const { syncAppointmentFromCall, formatPhoneNumber } = require('../models/Appointment');
const { sendCallBookingNotification } = require('./emailService');

const POLL_INTERVAL_MS = 15 * 1000; // 15 seconds
const MAX_POLL_DURATION_MS = 5 * 60 * 1000; // 5 minutes
const VALID_ACTIONS = new Set(['BOOKED', 'CANCELLED', 'RESCHEDULED', 'CALLBACK_REQUESTED', 'NONE']);

// Active background pollers and in-flight sync promises keyed by callSid
const activePollers = new Map();
const inFlightSyncs = new Map();

const sanitizeEnvValue = (val = '') =>
  String(val)
    .replace(/[\r\n]+/g, '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();

const getNeuraConfig = () => {
  const rawBaseUrl = sanitizeEnvValue(
    process.env.NEURA_CALL_BASE_URL || 'https://neura-call.dialflow.in/api/call'
  )
    .replace(/^NEURA_CALL_BASE_URL=/i, '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .replace(/^http:\/\/neura-call\.dialflow\.in/i, 'https://neura-call.dialflow.in')
    .replace(/\/+$/, '');

  const rawKey = sanitizeEnvValue(process.env.NEURA_CALL_API_KEY || '')
    .replace(/^NEURA_CALL_API_KEY=/i, '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .replace(/[\r\n\s]+/g, '');

  return {
    baseUrl: rawBaseUrl || 'https://neura-call.dialflow.in/api/call',
    apiKey: rawKey,
  };
};

const neuraRequestFull = async (url, options = {}) => {
  const { apiKey } = getNeuraConfig();
  if (!apiKey) {
    throw new Error('NEURA_CALL_API_KEY is not configured in environment variables');
  }

  const headers = {
    'Content-Type': 'application/json',
    'X-API-Key': apiKey,
    ...(options.headers || {}),
  };

  const response = await fetch(url, {
    ...options,
    headers,
  });

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (e) {
      data = { rawText: text };
    }
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      console.warn(
        `[Neura Call Auth Error] HTTP ${response.status} from ${url} (NEURA_CALL_API_KEY configured=true, length=${apiKey.length})`
      );
    }
    const errMsg = data?.message || data?.error || `Neura Call API responded with status ${response.status}`;
    const err = new Error(errMsg);
    err.statusCode = response.status;
    err.responseBody = data;
    throw err;
  }

  return { status: response.status, data: data || {} };
};

const neuraRequest = async (url, options = {}) => {
  const { data } = await neuraRequestFull(url, options);
  return data;
};

/**
 * Initiate an outbound AI voice call via Neura Call API.
 */
const initiateNeuraCall = async ({ phone, language = 'hindi' } = {}) => {
  const { baseUrl } = getNeuraConfig();
  const stripped = String(phone || '')
    .replace(/^\s*\+?91[\s-]*/, '')
    .replace(/\D/g, '');
  const normalizedPhone = stripped.length >= 10 ? stripped.slice(-10) : stripped;

  if (normalizedPhone.length !== 10) {
    const err = new Error('A valid 10-digit phone number is required to initiate a call.');
    err.statusCode = 400;
    throw err;
  }

  const payload = {
    phone: normalizedPhone,
    language: String(language || 'hindi').toLowerCase().trim(),
  };

  const { status, data } = await neuraRequestFull(baseUrl, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  console.log('[Neura Call Raw Response]:', status, data);

  if (data?.success === false) {
    const err = new Error(data.message || data.error || 'Neura Call API reported failure.');
    err.statusCode = 502;
    err.responseBody = data;
    throw err;
  }

  const rawSid =
    data.callSid ||
    data.callId ||
    data.reference ||
    data.id ||
    data.data?.callSid ||
    data.data?.callId ||
    data.data?.reference ||
    data.data?.id ||
    data.call_sid ||
    data.sid ||
    data.call?.callSid ||
    '';

  const callSid = rawSid ? String(rawSid).trim() : null;
  if (!callSid) {
    console.warn('[Neura Call] Call succeeded without returning a callSid/reference/id; background polling skipped.');
  }

  return {
    callSid,
    phone: normalizedPhone,
    language: payload.language,
    raw: data,
  };
};

/**
 * Fetch live WAV recording stream from Neura Call API (follows 302 redirect to GCS signed URL without caching it).
 */
const fetchNeuraRecordingStream = async (callSid, rangeHeader = '') => {
  const trimmedSid = String(callSid || '').trim();
  if (!trimmedSid || trimmedSid.length > 128 || !/^[a-zA-Z0-9._:-]+$/.test(trimmedSid)) {
    const err = new Error('Invalid callSid format.');
    err.statusCode = 400;
    throw err;
  }

  const { baseUrl, apiKey } = getNeuraConfig();
  if (!apiKey) {
    const err = new Error('NEURA_CALL_API_KEY is not configured in server/.env');
    err.statusCode = 500;
    throw err;
  }

  const recordingEndpoint = `${baseUrl}/${encodeURIComponent(trimmedSid)}/recording`;
  let initialRes;
  try {
    initialRes = await fetch(recordingEndpoint, {
      method: 'GET',
      headers: {
        'X-API-Key': apiKey,
      },
      redirect: 'manual',
    });
  } catch (networkErr) {
    console.error(`[Neura Recording Proxy] Network error for callSid=${trimmedSid}:`, networkErr.message);
    const err = new Error('Unable to reach Neura Call recording server.');
    err.statusCode = 502;
    throw err;
  }

  console.log(`[Neura Recording Proxy] Neura Call GET /${trimmedSid}/recording -> HTTP ${initialRes.status}`);

  let mediaRes = initialRes;

  if (initialRes.status === 401 || initialRes.status === 403) {
    const err = new Error(`Neura Call API authentication failed (HTTP ${initialRes.status}). Check NEURA_CALL_API_KEY.`);
    err.statusCode = 502;
    throw err;
  }

  if (initialRes.status === 404) {
    const errBody = await initialRes.text().catch(() => '');
    const routeMissing = /Cannot GET\s+/i.test(errBody);
    console.warn(
      `[Neura Recording Proxy] 404 from Neura Call for callSid=${trimmedSid} (routeMissing=${routeMissing})`
    );
    const err = new Error(
      routeMissing
        ? `No audio recording available on Neura Call for callSid: ${trimmedSid} (provider endpoint returned HTTP 404).`
        : `No audio recording exists on Neura Call for callSid: ${trimmedSid}.`
    );
    err.statusCode = 404;
    throw err;
  }

  if ([301, 302, 303, 307, 308].includes(initialRes.status)) {
    const location = initialRes.headers.get('location');
    if (!location) {
      const err = new Error('Neura Call recording redirect missing Location header.');
      err.statusCode = 502;
      throw err;
    }

    const resolvedUrl = new URL(location, recordingEndpoint);
    console.log(
      `[Neura Recording Proxy] Redirect HTTP ${initialRes.status} -> ${resolvedUrl.origin}${resolvedUrl.pathname}`
    );

    const mediaHeaders = {};
    if (rangeHeader) {
      mediaHeaders.Range = rangeHeader;
    }

    // Do NOT forward X-API-Key to Google Cloud Storage signed URL
    try {
      mediaRes = await fetch(resolvedUrl.toString(), {
        method: 'GET',
        headers: mediaHeaders,
      });
    } catch (storageNetErr) {
      console.error(`[Neura Recording Proxy] GCS fetch failed for callSid=${trimmedSid}:`, storageNetErr.message);
      const err = new Error('Failed to connect to recording storage server.');
      err.statusCode = 502;
      throw err;
    }

    console.log(
      `[Neura Recording Proxy] Storage response for callSid=${trimmedSid} -> HTTP ${mediaRes.status} (${mediaRes.headers.get('content-type') || 'unknown'})`
    );
  }

  if (!mediaRes.ok || !mediaRes.body) {
    let statusCode = 502;
    let message = `Neura Call recording upstream responded with HTTP ${mediaRes.status}.`;
    if (mediaRes.status === 404) {
      statusCode = 404;
      message = `No audio recording available on Neura Call for callSid: ${trimmedSid}.`;
    } else if (mediaRes.status === 401 || mediaRes.status === 403) {
      statusCode = 502;
      message = `Signed recording storage URL expired or denied access (HTTP ${mediaRes.status}).`;
    }
    const err = new Error(message);
    err.statusCode = statusCode;
    throw err;
  }

  const rawContentType = (mediaRes.headers.get('content-type') || '').toLowerCase();
  if (rawContentType.includes('text/html') || rawContentType.includes('application/json')) {
    const err = new Error(`Expected audio stream from provider, received ${rawContentType}.`);
    err.statusCode = 502;
    throw err;
  }

  const contentType =
    rawContentType && !rawContentType.includes('octet-stream')
      ? rawContentType
      : 'audio/wav';

  return {
    status: mediaRes.status,
    contentType,
    contentLength: mediaRes.headers.get('content-length') || null,
    contentRange: mediaRes.headers.get('content-range') || null,
    acceptRanges: mediaRes.headers.get('accept-ranges') || 'bytes',
    body: mediaRes.body,
  };
};

/**
 * Fetch post-call report for a callSid.
 */
const fetchCallReport = async (callSid) => {
  const { baseUrl } = getNeuraConfig();
  const url = `${baseUrl}/${encodeURIComponent(callSid)}/report`;
  const raw = await neuraRequest(url, { method: 'GET' });
  const report = raw?.report || raw?.data || raw || {};
  return {
    raw,
    status: report.status || '',
    summaryReady: Boolean(report.summaryReady),
    shortSummary: report.shortSummary || '',
    summary: report.summary || '',
    talkDurationSeconds: Number(
      report.timing?.talkDurationSeconds ??
      report.talkDurationSeconds ??
      report.durationSeconds ??
      report.duration ??
      0
    ) || 0,
    endReason: report.outcome?.endReason || report.endReason || '',
    phone: report.phone || report.to || report.from || report.callerPhone || '',
    customerName: report.customerName || report.callerName || '',
    recordingUrl:
      report.recordingUrl ||
      report.audioUrl ||
      report.recording?.url ||
      report.recording?.recordingUrl ||
      report.media?.recordingUrl ||
      report.recording_url ||
      raw?.recordingUrl ||
      '',
    recordingPath: report.recordingPath || report.recording?.path || '',
    recordingId: report.recordingId || report.recording?.id || '',
    recordingDurationSeconds:
      Number(report.recording?.durationSeconds ?? report.recordingDurationSeconds) || null,
    recordingMimeType: report.recording?.mimeType || report.recordingMimeType || '',
  };
};

const formatMessageTimestamp = (rawTs) => {
  if (!rawTs) {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const d = new Date(rawTs);
  if (!isNaN(d.getTime())) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return String(rawTs);
};

/**
 * Fetch in-call messages and map roles to CallLog transcript format.
 * MESSAGE_ROLE_AGENT -> 'ai', MESSAGE_ROLE_USER -> 'user'
 */
const fetchCallMessages = async (callSid, callerName = 'Caller') => {
  const { baseUrl } = getNeuraConfig();
  const url = `${baseUrl}/${encodeURIComponent(callSid)}/messages?mode=in_call`;
  const raw = await neuraRequest(url, { method: 'GET' });

  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.messages)
    ? raw.messages
    : Array.isArray(raw?.data)
    ? raw.data
    : [];

  return list
    .map((msg) => {
      const role = String(msg.role || msg.sender || msg.speaker || '').toUpperCase().trim();
      let sender = 'system';
      let name = 'System';

      if (role === 'MESSAGE_ROLE_AGENT' || role === 'AGENT' || role === 'AI' || role === 'ASSISTANT') {
        sender = 'ai';
        name = 'Sneha (Vedanco AI)';
      } else if (role === 'MESSAGE_ROLE_USER' || role === 'USER' || role === 'CALLER' || role === 'CUSTOMER') {
        sender = 'user';
        name = callerName || 'Caller';
      }

      const text = String(msg.text ?? msg.content ?? msg.message ?? msg.transcript ?? '').trim();
      if (!text) return null;

      return {
        sender,
        name,
        text,
        timestamp: formatMessageTimestamp(msg.timestamp || msg.createdAt || msg.time),
      };
    })
    .filter(Boolean);
};

const pad2 = (n) => String(n).padStart(2, '0');

const toIsoDate = (d) => {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};

const normalizeDateString = (rawDate = '') => {
  const str = String(rawDate || '').trim();
  if (!str || /^not\s*specified$/i.test(str) || /^none$/i.test(str) || /^null$/i.test(str)) {
    return 'Not Specified';
  }

  const lower = str.toLowerCase();
  const now = new Date();

  if (lower === 'today' || lower === 'aaj') return toIsoDate(now);
  if (lower === 'tomorrow' || lower === 'kal') {
    return toIsoDate(new Date(now.getTime() + 86400000));
  }
  if (lower === 'day after tomorrow' || lower === 'parso') {
    return toIsoDate(new Date(now.getTime() + 2 * 86400000));
  }

  const isoMatch = str.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (isoMatch) {
    return `${isoMatch[1]}-${pad2(isoMatch[2])}-${pad2(isoMatch[3])}`;
  }

  const dmyMatch = str.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10);
    let year = parseInt(dmyMatch[3], 10);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  const parsed = new Date(str);
  if (!isNaN(parsed.getTime()) && /\d{4}/.test(str)) {
    return toIsoDate(parsed);
  }

  return str;
};

const normalizeTimeString = (rawTime = '') => {
  const str = String(rawTime || '').trim();
  if (!str || /^not\s*specified$/i.test(str) || /^none$/i.test(str) || /^null$/i.test(str)) {
    return 'Not Specified';
  }

  const match12 = str.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (match12) {
    const hour = parseInt(match12[1], 10);
    const min = match12[2] || '00';
    const period = match12[3].toUpperCase();
    return `${pad2(hour)}:${min} ${period}`;
  }

  const match24 = str.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (match24) {
    const hour24 = parseInt(match24[1], 10);
    const min = match24[2];
    const period = hour24 >= 12 ? 'PM' : 'AM';
    const hour12 = hour24 % 12 || 12;
    return `${pad2(hour12)}:${min} ${period}`;
  }

  return str;
};

const extractDateFromText = (text = '') => {
  const now = new Date();
  const lower = text.toLowerCase();

  // Explicit YYYY-MM-DD
  const isoMatch = text.match(/\b(\d{4}-\d{1,2}-\d{1,2})\b/);
  if (isoMatch) return normalizeDateString(isoMatch[1]);

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = text.match(/\b(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/);
  if (dmyMatch) return normalizeDateString(dmyMatch[1]);

  // "20 Nov 2026", "20th November", "Nov 20, 2026", "December 5"
  const months = {
    jan: 0, january: 0,
    feb: 1, february: 1,
    mar: 2, march: 2,
    apr: 3, april: 3,
    may: 4,
    jun: 5, june: 5,
    jul: 6, july: 6,
    aug: 7, august: 7,
    sep: 8, sept: 8, september: 8,
    oct: 9, october: 9,
    nov: 10, november: 10,
    dec: 11, december: 11,
  };
  const monthPattern = Object.keys(months).join('|');
  const dayMonthRe = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthPattern})(?:,?\\s+(\\d{4}))?\\b`, 'i');
  const monthDayRe = new RegExp(`\\b(${monthPattern})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'i');

  const dm = text.match(dayMonthRe);
  if (dm) {
    const day = parseInt(dm[1], 10);
    const monthIdx = months[dm[2].toLowerCase()];
    const year = dm[3] ? parseInt(dm[3], 10) : now.getFullYear();
    const candidate = new Date(year, monthIdx, day);
    if (!dm[3] && candidate < new Date(now.getFullYear(), now.getMonth(), now.getDate())) {
      candidate.setFullYear(year + 1);
    }
    return toIsoDate(candidate);
  }

  const md = text.match(monthDayRe);
  if (md) {
    const monthIdx = months[md[1].toLowerCase()];
    const day = parseInt(md[2], 10);
    const year = md[3] ? parseInt(md[3], 10) : now.getFullYear();
    const candidate = new Date(year, monthIdx, day);
    if (!md[3] && candidate < new Date(now.getFullYear(), now.getMonth(), now.getDate())) {
      candidate.setFullYear(year + 1);
    }
    return toIsoDate(candidate);
  }

  if (/\b(day after tomorrow|parso)\b/i.test(lower)) {
    return toIsoDate(new Date(now.getTime() + 2 * 86400000));
  }
  if (/\b(tomorrow|kal)\b/i.test(lower)) {
    return toIsoDate(new Date(now.getTime() + 86400000));
  }
  if (/\b(today|aaj)\b/i.test(lower)) {
    return toIsoDate(now);
  }

  const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const dayIndex = weekdays.findIndex((d) => new RegExp(`\\b${d}\\b`, 'i').test(lower));
  if (dayIndex !== -1) {
    let diff = dayIndex - now.getDay();
    if (diff <= 0) diff += 7;
    return toIsoDate(new Date(now.getTime() + diff * 86400000));
  }

  return 'Not Specified';
};

const extractTimeFromText = (text = '') => {
  const lower = text.toLowerCase();

  // Match "11:30 AM", "3 pm", "4:15pm"
  const amPmMatch = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (amPmMatch) {
    const hour = parseInt(amPmMatch[1], 10);
    const min = amPmMatch[2] || '00';
    const period = amPmMatch[3].toUpperCase();
    return `${pad2(hour)}:${min} ${period}`;
  }

  // Match Hindi/English "3 baje", "11:30 baje" or "at 4" or "at 14:30"
  const bajeMatch = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*baje\b/i);
  if (bajeMatch) {
    let hour = parseInt(bajeMatch[1], 10);
    const min = bajeMatch[2] || '00';
    let period = 'AM';
    if (hour >= 12) {
      period = 'PM';
      if (hour > 12) hour -= 12;
    } else if (hour >= 1 && hour <= 7) {
      period = 'PM';
    }
    if (/\b(subah|morning)\b/i.test(lower)) period = 'AM';
    if (/\b(shaam|evening|dopehar|afternoon)\b/i.test(lower)) period = 'PM';
    return `${pad2(hour)}:${min} ${period}`;
  }

  const time24Match = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (time24Match) {
    const h = parseInt(time24Match[1], 10);
    const m = time24Match[2];
    const period = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${pad2(h12)}:${m} ${period}`;
  }

  if (/\bmorning\b|\bsubah\b/i.test(lower)) return '10:00 AM';
  if (/\bafternoon\b|\bdopehar\b/i.test(lower)) return '02:00 PM';
  if (/\bevening\b|\bshaam\b/i.test(lower)) return '05:00 PM';

  return 'Not Specified';
};

const NAME_STOPWORDS = new Set([
  'sneha',
  'vedanco',
  'ai',
  'calling',
  'interested',
  'looking',
  'available',
  'fine',
  'good',
  'okay',
  'sorry',
  'yes',
  'no',
  'booking',
  'appointment',
  'demo',
  'callback',
  'caller',
  'user',
  'customer',
  'hindi',
  'english',
]);

const NAME_TRAILING_STOPWORDS = new Set([
  'and',
  'please',
  'booked',
  'cancelled',
  'canceled',
  'rescheduled',
  'requested',
  'asked',
  'called',
  'wants',
  'want',
  'needs',
  'need',
  'would',
  'will',
  'to',
  'for',
  'at',
  'on',
  'from',
  'i',
  'my',
  'here',
  'calling',
  'speaking',
]);

const extractNameFromText = (text = '', fallbackCallerName = 'Inbound Caller') => {
  const patterns = [
    /(?:customer\s*name|caller\s*name|client\s*name|name)\s*[:-]\s*([A-Za-z][A-Za-z'-]*(?:[ \t]+[A-Za-z][A-Za-z'-]*){0,2})/i,
    /(?:my\s+name\s+is|i\s+am|i'm|this\s+is|mera\s+naam)\s+([A-Za-z][A-Za-z'-]*(?:[ \t]+[A-Za-z][A-Za-z'-]*){0,2})/i,
    /\b(?:for|with)\s+(?:mr\.?|mrs\.?|ms\.?)\s+([A-Za-z][A-Za-z'-]*(?:[ \t]+[A-Za-z][A-Za-z'-]*){0,2})/i,
  ];

  for (const re of patterns) {
    const match = text.match(re);
    if (match && match[1]) {
      const words = match[1].trim().split(/\s+/);
      const kept = [];
      for (const w of words) {
        if (NAME_TRAILING_STOPWORDS.has(w.toLowerCase())) break;
        kept.push(w);
      }
      const candidate = kept.join(' ').trim();
      const firstWord = (kept[0] || '').toLowerCase();
      if (candidate.length >= 2 && !NAME_STOPWORDS.has(firstWord)) {
        return candidate;
      }
    }
  }

  return fallbackCallerName || 'Inbound Caller';
};

const extractPhoneFromText = (text = '', fallbackPhone = '') => {
  const match = text.match(/(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{3,5}\)?[\s-]?)?\d{5}[\s-]?\d{5}|\+?\d{10,12}/);
  if (match) {
    const digits = match[0].replace(/\D/g, '');
    if (digits.length >= 10) {
      return formatPhoneNumber(digits);
    }
  }
  return fallbackPhone ? formatPhoneNumber(fallbackPhone) : 'Not Specified';
};

/**
 * Deterministic regex/keyword fallback for structured post-call extraction.
 */
const regexFallbackExtract = ({
  summary = '',
  shortSummary = '',
  transcript = [],
  fallbackCallerName = 'Inbound Caller',
  fallbackPhone = '',
}) => {
  const transcriptText = transcript.map((t) => `${t.sender}: ${t.text}`).join('\n');
  const combinedText = [shortSummary, summary, transcriptText].filter(Boolean).join('\n');
  const lower = combinedText.toLowerCase();

  let action = 'NONE';

  const hasCancel =
    /\b(cancel(?:led|ed|ation)?|call\s+off|radd)\b/i.test(lower) &&
    !/\b(not\s+cancel|don'?t\s+cancel|do\s+not\s+cancel)\b/i.test(lower);

  const hasReschedule =
    /\b(reschedul(?:e|ed|ing)|postpon(?:e|ed)|prepon(?:e|ed)|move\s+(?:my|the)\s+appointment|change\s+(?:the\s+)?(?:date|time|slot|appointment)|shift\s+(?:the\s+)?(?:appointment|slot))\b/i.test(
      lower
    );

  const hasCallback =
    /\b(call\s*back|callback|request(?:ed)?\s+(?:a\s+)?call\s*back|follow\s*-?\s*up\s+call|ring\s+me\s+back|call\s+(?:me\s+)?(?:again\s+)?later|someone\s+(?:will\s+)?call|team\s+will\s+call|representative\s+will\s+call|wapas\s+call)\b/i.test(
      lower
    );

  const hasBooked =
    /\b(book(?:ed|ing)?|confirm(?:ed)?|schedul(?:e|ed)|slot\s+reserved|appointment\s+fixed|fixed\s+an?\s+appointment)\b/i.test(
      lower
    ) && /\b(appointment|demo|meeting|slot|consultation|visit|call)\b/i.test(lower);

  if (hasReschedule) {
    action = 'RESCHEDULED';
  } else if (hasCancel) {
    action = 'CANCELLED';
  } else if (hasBooked) {
    action = 'BOOKED';
  } else if (hasCallback) {
    action = 'CALLBACK_REQUESTED';
  }

  const customerName = extractNameFromText(combinedText, fallbackCallerName);
  const phone = extractPhoneFromText(combinedText, fallbackPhone);
  const date = extractDateFromText(combinedText);
  const time = extractTimeFromText(combinedText);

  const notesSource = shortSummary || summary || transcript.find((t) => t.sender === 'user')?.text || '';
  const notes = String(notesSource).trim().slice(0, 400) || 'Call completed via Neura Call AI.';

  return {
    action,
    customerName,
    phone,
    date: action === 'CALLBACK_REQUESTED' && date === 'Not Specified' ? 'Not Specified' : date,
    time: action === 'CALLBACK_REQUESTED' && time === 'Not Specified' ? 'Not Specified' : time,
    notes,
    extractionMethod: 'regex_fallback',
  };
};

const normalizeExtractedResult = (rawObj, fallbackArgs) => {
  const rawAction = String(rawObj?.action || 'NONE').toUpperCase().trim();
  const action = VALID_ACTIONS.has(rawAction) ? rawAction : 'NONE';

  const customerName =
    String(rawObj?.customerName || '').trim() || fallbackArgs.fallbackCallerName || 'Inbound Caller';
  const rawPhone = String(rawObj?.phone || '').trim() || fallbackArgs.fallbackPhone || '';
  const phone = rawPhone ? formatPhoneNumber(rawPhone) : 'Not Specified';

  const date = normalizeDateString(rawObj?.date || '');
  const time = normalizeTimeString(rawObj?.time || '');
  const notes =
    String(rawObj?.notes || '').trim() ||
    fallbackArgs.shortSummary ||
    fallbackArgs.summary ||
    'Call completed via Neura Call AI.';

  return {
    action,
    customerName,
    phone,
    date,
    time,
    notes,
  };
};

const buildExtractionPrompt = ({ summary, shortSummary, transcript, fallbackCallerName, fallbackPhone }) => {
  const todayIso = toIsoDate(new Date());
  const transcriptLines = transcript.map((t) => `${t.sender.toUpperCase()}: ${t.text}`).join('\n');

  return `Today's date is ${todayIso}.
Analyze the following AI voice call summary, short summary, and transcript, and extract structured JSON.

Return ONLY valid JSON with these exact keys:
{
  "action": "BOOKED" | "CANCELLED" | "RESCHEDULED" | "CALLBACK_REQUESTED" | "NONE",
  "customerName": string,
  "phone": string,
  "date": string,
  "time": string,
  "notes": string
}

Rules:
- "action":
  - "BOOKED": caller booked/confirmed a new appointment, demo, or consultation.
  - "CANCELLED": caller cancelled an existing appointment.
  - "RESCHEDULED": caller changed/moved an existing appointment's date or time.
  - "CALLBACK_REQUESTED": caller asked for a callback or team follow-up without a fixed slot.
  - "NONE": general inquiry / no booking, cancellation, reschedule, or callback action.
- "customerName": extracted full name, or "${fallbackCallerName || 'Inbound Caller'}" if not mentioned.
- "phone": extracted phone number, or "${fallbackPhone || 'Not Specified'}" if not mentioned.
- "date": normalized YYYY-MM-DD date if determinable, clear string otherwise, or "Not Specified".
- "time": e.g. "11:30 AM", or "Not Specified".
- "notes": brief 1-2 sentence summary of the conversation/request.

Short Summary: ${shortSummary || 'N/A'}
Summary: ${summary || 'N/A'}
Transcript:
${transcriptLines || 'N/A'}`;
};

/**
 * Extract structured post-call data using configured OpenAI/Gemini LLM or regex/keyword fallback.
 */
const extractStructuredCallData = async ({
  summary = '',
  shortSummary = '',
  transcript = [],
  fallbackCallerName = 'Inbound Caller',
  fallbackPhone = '',
}) => {
  const promptArgs = { summary, shortSummary, transcript, fallbackCallerName, fallbackPhone };
  const prompt = buildExtractionPrompt(promptArgs);

  // 1. Try OpenAI if OPENAI_API_KEY is configured
  if (process.env.OPENAI_API_KEY) {
    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: 'You extract structured appointment and call outcome JSON from voice call records.',
            },
            { role: 'user', content: prompt },
          ],
        }),
      });

      if (response.ok) {
        const data = await response.json();
        const content = data?.choices?.[0]?.message?.content;
        if (content) {
          const parsed = JSON.parse(content);
          return {
            ...normalizeExtractedResult(parsed, promptArgs),
            extractionMethod: 'openai',
          };
        }
      }
    } catch (err) {
      console.warn('[CallSyncService] OpenAI extraction failed, falling back:', err.message);
    }
  }

  // 2. Try Gemini if GEMINI_API_KEY is configured
  if (process.env.GEMINI_API_KEY) {
    try {
      const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        process.env.GEMINI_API_KEY
      )}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
          },
        }),
      });

      if (response.ok) {
        const data = await response.json();
        const content = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (content) {
          const parsed = JSON.parse(content);
          return {
            ...normalizeExtractedResult(parsed, promptArgs),
            extractionMethod: 'gemini',
          };
        }
      }
    } catch (err) {
      console.warn('[CallSyncService] Gemini extraction failed, falling back:', err.message);
    }
  }

  // 3. Regex / Keyword fallback
  return regexFallbackExtract(promptArgs);
};

const ACTION_TO_INTENT = {
  BOOKED: 'Appointment Booking',
  CANCELLED: 'Appointment Cancellation',
  RESCHEDULED: 'Appointment Rescheduling',
  CALLBACK_REQUESTED: 'Callback Requested',
  NONE: 'General Inquiry',
};

const isGenericName = (name = '') => {
  const lower = String(name).trim().toLowerCase();
  return (
    !lower ||
    lower === 'demo caller' ||
    lower === 'inbound caller' ||
    lower === 'caller' ||
    lower === 'customer' ||
    lower === 'phone caller' ||
    lower === 'unknown' ||
    lower.startsWith('caller (')
  );
};

const isMissingOrFakePhone = (phone = '') => {
  const str = String(phone).trim();
  const digits = str.replace(/\D/g, '');
  return !str || str === 'Not Specified' || digits === '18005550100' || digits.length < 7;
};

const resolveSyncedCallStatus = (report = {}) => {
  const rawStatus = String(report.status || '').toLowerCase().trim();
  const endReason = String(report.endReason || '').toLowerCase().trim();
  if (
    rawStatus === 'missed' ||
    ['missed', 'no-answer', 'no_answer', 'unanswered', 'busy', 'declined'].includes(endReason)
  ) {
    return 'missed';
  }
  if (rawStatus === 'failed' || ['failed', 'error'].includes(endReason)) {
    return 'failed';
  }
  return 'completed';
};

/**
 * Sync a call's report, transcript, extracted appointment action, and MongoDB documents by callSid.
 */
const syncCallBySid = async (callSid, options = {}) => {
  const cleanSid = String(callSid || '').trim();
  if (!cleanSid) {
    const err = new Error('callSid is required for syncing.');
    err.statusCode = 400;
    throw err;
  }

  if (inFlightSyncs.has(cleanSid)) {
    return inFlightSyncs.get(cleanSid);
  }

  const syncPromise = (async () => {
    let existingCall = await getCallBySid(cleanSid);

    // Fetch report (use pre-fetched report if provided, otherwise fetch fresh)
    let report = options.report || (await fetchCallReport(cleanSid));

    // If status is 'ended' but summary hasn't populated yet, wait briefly once and re-fetch
    if (
      report &&
      report.status === 'ended' &&
      !report.summaryReady &&
      !report.summary &&
      !report.shortSummary &&
      !options.skipSummaryWait
    ) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      try {
        report = await fetchCallReport(cleanSid);
      } catch (e) {}
    }

    const fallbackCallerName =
      options.callerName ||
      existingCall?.callerName ||
      report.customerName ||
      'Inbound Caller';

    const fallbackPhone =
      options.callerPhone ||
      existingCall?.callerPhone ||
      report.phone ||
      '';

    let transcript = [];
    try {
      transcript = await fetchCallMessages(cleanSid, fallbackCallerName);
    } catch (msgErr) {
      console.warn(`[CallSyncService] Could not fetch messages for ${cleanSid}:`, msgErr.message);
      transcript = [];
    }

    // Fallback to any transcript/messages embedded in report or already stored in MongoDB
    if (!transcript.length) {
      const reportMsgs =
        report.raw?.transcript ||
        report.raw?.messages ||
        report.raw?.report?.transcript ||
        report.raw?.report?.messages;
      if (Array.isArray(reportMsgs) && reportMsgs.length > 0) {
        transcript = reportMsgs
          .map((m) => {
            const role = String(m.role || m.sender || '').toUpperCase();
            const sender =
              role.includes('AGENT') || role === 'AI' || role === 'ASSISTANT'
                ? 'ai'
                : role.includes('USER') || role === 'CALLER' || role === 'CUSTOMER'
                ? 'user'
                : 'system';
            const text = String(m.text ?? m.content ?? m.message ?? '').trim();
            if (!text) return null;
            return {
              sender,
              name: m.name || (sender === 'ai' ? 'Sneha (Vedanco AI)' : fallbackCallerName),
              text,
              timestamp: formatMessageTimestamp(m.timestamp || m.createdAt),
            };
          })
          .filter(Boolean);
      } else if (Array.isArray(existingCall?.transcript) && existingCall.transcript.length > 0) {
        transcript = existingCall.transcript;
      }
    }

    const summaryText =
      report.summary ||
      report.shortSummary ||
      existingCall?.summary ||
      'AI voice call completed.';

    const extracted = await extractStructuredCallData({
      summary: summaryText,
      shortSummary: report.shortSummary || '',
      transcript,
      fallbackCallerName,
      fallbackPhone,
    });

    // Preserve real existing callerName; only replace if existing is generic and a real name was extracted
    const resolvedCallerName =
      !isGenericName(existingCall?.callerName)
        ? existingCall.callerName
        : !isGenericName(extracted.customerName)
        ? extracted.customerName
        : fallbackCallerName;

    // Preserve real existing callerPhone; never replace with fake default or unrelated numbers
    const resolvedCallerPhone = !isMissingOrFakePhone(existingCall?.callerPhone)
      ? existingCall.callerPhone
      : !isMissingOrFakePhone(fallbackPhone)
      ? formatPhoneNumber(fallbackPhone)
      : !isMissingOrFakePhone(extracted.phone)
      ? extracted.phone
      : 'Not Specified';

    // Update transcript user display name if we extracted a real customer name
    const normalizedTranscript = transcript.map((item) =>
      item.sender === 'user' && isGenericName(item.name) && !isGenericName(resolvedCallerName)
        ? { ...item, name: resolvedCallerName }
        : item
    );

    const detectedIntent = ACTION_TO_INTENT[extracted.action] || existingCall?.detectedIntent || 'General Inquiry';
    const resolvedStatus = resolveSyncedCallStatus(report);

    const callUpdatePayload = {
      callSid: cleanSid,
      callerName: resolvedCallerName,
      callerPhone: resolvedCallerPhone,
      status: resolvedStatus,
      shortSummary: report.shortSummary || existingCall?.shortSummary || '',
      summary: summaryText,
      callDurationSeconds: report.talkDurationSeconds || existingCall?.callDurationSeconds || 0,
      detectedIntent,
      endReason: report.endReason || existingCall?.endReason || '',
      recordingUrl: report.recordingUrl || existingCall?.recordingUrl || '',
      recordingPath: report.recordingPath || existingCall?.recordingPath || '',
      recordingId: report.recordingId || existingCall?.recordingId || '',
      recordingDurationSeconds:
        report.recordingDurationSeconds ?? existingCall?.recordingDurationSeconds ?? null,
      recordingMimeType: report.recordingMimeType || existingCall?.recordingMimeType || '',
      transcript: normalizedTranscript,
      syncedAt: new Date(),
      qualificationStatus:
        extracted.action !== 'NONE'
          ? `Synced • ${extracted.action.replace('_', ' ')}`
          : existingCall?.qualificationStatus || 'Completed & Synced',
    };

    let updatedCall;
    if (existingCall) {
      updatedCall = await updateCallLogBySid(cleanSid, callUpdatePayload);
    } else {
      updatedCall = await saveCallLog({
        ...callUpdatePayload,
        scenario: 'general',
        notes: `Synced on demand for callSid: ${cleanSid}`,
      });
    }

    // Save/update Appointment single source of truth
    let syncedAppointment = null;
    if (extracted.action && extracted.action !== 'NONE') {
      syncedAppointment = await syncAppointmentFromCall({
        callSid: cleanSid,
        action: extracted.action,
        customerName: resolvedCallerName,
        phone: resolvedCallerPhone,
        date: extracted.date,
        time: extracted.time,
        notes: extracted.notes,
      });

      if (syncedAppointment && (extracted.action === 'BOOKED' || extracted.action === 'RESCHEDULED')) {
        try {
          sendCallBookingNotification({
            customerName: syncedAppointment.customerName,
            clientName: syncedAppointment.customerName,
            customerPhone: syncedAppointment.phone || syncedAppointment.customerPhone,
            clientPhone: syncedAppointment.phone || syncedAppointment.customerPhone,
            clientEmail: syncedAppointment.clientEmail,
            appointmentDate: syncedAppointment.date || syncedAppointment.appointmentDate,
            appointmentTime: syncedAppointment.time || syncedAppointment.appointmentTime,
            serviceType: syncedAppointment.serviceType,
            notes: syncedAppointment.notes,
            bookedVia: 'Neura Call AI Post-Call Sync',
          }).catch(() => {});
        } catch (mailErr) {}
      }
    }

    console.log(
      `[CallSyncService] Synced callSid=${cleanSid} | status=${resolvedStatus} | action=${extracted.action} | duration=${callUpdatePayload.callDurationSeconds}s | messages=${normalizedTranscript.length}`
    );

    return {
      call: updatedCall,
      extracted,
      appointment: syncedAppointment,
      report,
    };
  })();

  inFlightSyncs.set(cleanSid, syncPromise);
  try {
    return await syncPromise;
  } finally {
    inFlightSyncs.delete(cleanSid);
  }
};

/**
 * Start an automated background polling loop for a callSid.
 * Checks GET /api/call/:callSid/report every 15s for up to 5 minutes until status === 'ended' or summaryReady === true.
 */
const startCallPolling = (callSid) => {
  if (process.env.VERCEL) {
    return false;
  }

  const cleanSid = String(callSid || '').trim();
  if (!cleanSid) return false;

  if (activePollers.has(cleanSid)) {
    return false;
  }

  const startedAt = Date.now();
  let isChecking = false;

  const stop = () => {
    const entry = activePollers.get(cleanSid);
    if (entry) {
      clearInterval(entry.timer);
      activePollers.delete(cleanSid);
    }
  };

  const pollOnce = async () => {
    if (isChecking) return;
    isChecking = true;

    try {
      if (Date.now() - startedAt >= MAX_POLL_DURATION_MS) {
        console.warn(`[CallSyncService] Polling timed out after 5 minutes for callSid=${cleanSid}`);
        stop();
        return;
      }

      const report = await fetchCallReport(cleanSid);
      if (report.status === 'ended' || report.summaryReady === true) {
        console.log(
          `[CallSyncService] Call ended/ready for callSid=${cleanSid} (status=${report.status}, summaryReady=${report.summaryReady}). Running post-call sync...`
        );
        stop();
        await syncCallBySid(cleanSid, { report });
      }
    } catch (err) {
      console.warn(`[CallSyncService] Poll check error for callSid=${cleanSid}:`, err.message);
      if (Date.now() - startedAt >= MAX_POLL_DURATION_MS) {
        stop();
      }
    } finally {
      isChecking = false;
    }
  };

  const timer = setInterval(pollOnce, POLL_INTERVAL_MS);
  if (timer.unref) {
    timer.unref();
  }

  activePollers.set(cleanSid, { timer, startedAt });
  console.log(`[CallSyncService] Started background polling for callSid=${cleanSid} (every 15s, max 5m)`);
  return true;
};

const stopCallPolling = (callSid) => {
  const entry = activePollers.get(String(callSid || '').trim());
  if (entry) {
    clearInterval(entry.timer);
    activePollers.delete(String(callSid || '').trim());
    return true;
  }
  return false;
};

const stopAllPollers = () => {
  for (const [, entry] of activePollers.entries()) {
    clearInterval(entry.timer);
  }
  activePollers.clear();
};

const getActivePollerCount = () => activePollers.size;

/**
 * Sync recent pending/initiated calls when running in serverless environments (or after restarts)
 * where background setInterval polling does not persist across requests.
 */
const syncPendingInitiatedCalls = async () => {
  const now = Date.now();
  if (global._lastPendingSyncAt && now - global._lastPendingSyncAt < 15000) {
    return 0;
  }
  global._lastPendingSyncAt = now;

  try {
    const recent = await getCallLogs({ limit: 20 });
    const cutoffMinAgeMs = 12 * 1000;
    const cutoffMaxAgeMs = 24 * 60 * 60 * 1000;
    const pending = recent
      .filter((c) => {
        if (!c?.callSid) return false;
        if (!['initiated', 'ringing', 'queued', 'in-progress'].includes(String(c.status || '').toLowerCase())) {
          return false;
        }
        const ageMs = now - new Date(c.createdAt || now).getTime();
        return ageMs >= cutoffMinAgeMs && ageMs <= cutoffMaxAgeMs;
      })
      .slice(0, 5);

    if (pending.length === 0) return 0;

    let syncedCount = 0;
    await Promise.allSettled(
      pending.map(async (c) => {
        try {
          const report = await fetchCallReport(c.callSid);
          if (report.status === 'ended' || report.summaryReady === true) {
            await syncCallBySid(c.callSid, { report, skipSummaryWait: true });
            syncedCount += 1;
          }
        } catch (e) {
          // Ignore individual pending call report errors
        }
      })
    );
    return syncedCount;
  } catch (err) {
    return 0;
  }
};

module.exports = {
  POLL_INTERVAL_MS,
  MAX_POLL_DURATION_MS,
  getNeuraConfig,
  initiateNeuraCall,
  fetchCallReport,
  fetchCallMessages,
  fetchNeuraRecordingStream,
  extractStructuredCallData,
  regexFallbackExtract,
  syncCallBySid,
  syncPendingInitiatedCalls,
  startCallPolling,
  stopCallPolling,
  stopAllPollers,
  getActivePollerCount,
};
