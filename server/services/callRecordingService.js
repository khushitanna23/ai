const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const mongoose = require('mongoose');
const { getIsConnected } = require('../config/db');
const { getCallLogs, getCallById } = require('../models/CallLog');
const { getAppointments } = require('../models/Appointment');
const { fetchNeuraRecordingStream, getNeuraConfig } = require('./callSyncService');

const getLast10Digits = (phone = '') => {
  const digits = String(phone).replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
};

const toPlain = (doc) => {
  if (!doc) return null;
  return typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
};

const isAppointmentBooked = (appt) => {
  if (!appt) return false;
  const status = String(appt.status || appt.appointmentStatus || '').toLowerCase().trim();
  return ['confirmed', 'booked', 'scheduled', 'rescheduled'].includes(status);
};

const findCollectionDocsSafe = async (collectionName) => {
  if (!getIsConnected() || !mongoose.connection?.db) return [];
  try {
    return await mongoose.connection.db
      .collection(collectionName)
      .find({})
      .sort({ createdAt: -1 })
      .limit(200)
      .toArray();
  } catch (e) {
    return [];
  }
};

const RECORDINGS_ROOT = path.resolve(__dirname, '../recordings');
const LOCAL_AUDIO_EXTS = ['.mp3', '.wav', '.ogg', '.m4a', '.webm'];

const findLocalRecordingById = (callObj) => {
  if (!fs.existsSync(RECORDINGS_ROOT)) return '';
  const candidates = [callObj?.recordingId, callObj?.callSid, callObj?._id ? String(callObj._id) : '']
    .map((v) => String(v || '').trim())
    .filter((v) => v && !v.includes('..') && !v.includes('/') && !v.includes('\\'));

  for (const baseName of candidates) {
    for (const ext of LOCAL_AUDIO_EXTS) {
      const candidatePath = path.resolve(RECORDINGS_ROOT, `${baseName}${ext}`);
      if (candidatePath.startsWith(RECORDINGS_ROOT + path.sep) && fs.existsSync(candidatePath)) {
        return `${baseName}${ext}`;
      }
    }
  }
  return '';
};

const resolveRawRecordingSource = (callObj, extraRecDoc = null) => {
  let url =
    callObj?.recordingUrl ||
    callObj?.audioUrl ||
    callObj?.recordingPath ||
    extraRecDoc?.recordingUrl ||
    extraRecDoc?.audioUrl ||
    extraRecDoc?.url ||
    extraRecDoc?.fileUrl ||
    extraRecDoc?.filePath ||
    extraRecDoc?.recordingPath ||
    '';

  if (!url) {
    url = findLocalRecordingById(callObj);
  }

  const durationSeconds =
    callObj?.recordingDurationSeconds ??
    extraRecDoc?.durationSeconds ??
    extraRecDoc?.duration ??
    null;

  const mimeType =
    callObj?.recordingMimeType ||
    extraRecDoc?.mimeType ||
    extraRecDoc?.contentType ||
    '';

  return {
    source: String(url || '').trim(),
    durationSeconds: durationSeconds !== null && durationSeconds !== undefined ? Number(durationSeconds) : null,
    mimeType: String(mimeType || '').trim(),
  };
};

const normalizeTranscriptItems = (items = [], fallbackCallerName = 'Customer') => {
  if (!Array.isArray(items)) return [];
  const mapped = items
    .map((item, idx) => {
      const rawSender = String(item?.sender || item?.role || '').toLowerCase().trim();
      let sender = 'system';
      if (rawSender === 'ai' || rawSender === 'agent' || rawSender === 'assistant' || rawSender === 'message_role_agent') {
        sender = 'ai';
      } else if (rawSender === 'user' || rawSender === 'caller' || rawSender === 'customer' || rawSender === 'message_role_user') {
        sender = 'user';
      }

      const text = String(item?.text ?? item?.content ?? item?.message ?? '').trim();
      if (!text) return null;

      const rawTs = item?.createdAt || item?.timestamp || '';
      const parsedMs = rawTs && (String(rawTs).includes('T') || /^\d{4}-\d{2}-\d{2}/.test(String(rawTs)))
        ? Date.parse(rawTs)
        : NaN;

      return {
        index: idx,
        sender,
        roleLabel: sender === 'ai' ? 'AI Receptionist' : sender === 'user' ? 'Customer' : 'System',
        name: item?.name || (sender === 'ai' ? 'AI Receptionist' : fallbackCallerName || 'Customer'),
        text,
        timestamp: item?.timestamp || item?.createdAt || '',
        _sortMs: Number.isFinite(parsedMs) ? parsedMs : null,
      };
    })
    .filter(Boolean);

  // Sort chronologically if ISO timestamps are available, otherwise preserve stored order
  if (mapped.length > 1 && mapped.every((m) => m._sortMs !== null)) {
    mapped.sort((a, b) => a._sortMs - b._sortMs || a.index - b.index);
  }

  return mapped.map(({ _sortMs, ...rest }, idx) => ({ ...rest, index: idx }));
};

const sanitizeCallRecordForClient = (callObj, matchedAppt = null, extraRec = null, extraTranscript = null) => {
  const plain = toPlain(callObj);
  if (!plain) return null;

  const { source, durationSeconds, mimeType } = resolveRawRecordingSource(plain, extraRec);
  const hasCallSid = Boolean(plain.callSid && plain.status !== 'missed' && plain.status !== 'failed');
  const hasRecording = Boolean(source || hasCallSid);
  const playbackIdentifier = source ? String(plain._id) : hasCallSid ? String(plain.callSid) : '';

  const rawTranscript =
    Array.isArray(plain.transcript) && plain.transcript.length > 0
      ? plain.transcript
      : Array.isArray(extraTranscript?.messages) && extraTranscript.messages.length > 0
      ? extraTranscript.messages
      : Array.isArray(extraTranscript?.transcript)
      ? extraTranscript.transcript
      : [];

  const transcript = normalizeTranscriptItems(rawTranscript, plain.callerName);

  // Never expose raw private recordingUrl / audioUrl / recordingPath to frontend
  const {
    recordingUrl: _omitRecUrl,
    audioUrl: _omitAudioUrl,
    recordingPath: _omitRecPath,
    ...safeFields
  } = plain;

  const appointment = matchedAppt
    ? {
        _id: matchedAppt._id,
        customerName: matchedAppt.customerName || matchedAppt.clientName || plain.callerName,
        phone: matchedAppt.phone || matchedAppt.customerPhone || plain.callerPhone,
        date: matchedAppt.date || matchedAppt.appointmentDate || 'Not Specified',
        time: matchedAppt.time || matchedAppt.appointmentTime || 'Not Specified',
        status: matchedAppt.status || matchedAppt.appointmentStatus || 'Confirmed',
        bookingReference: matchedAppt.bookingReference || '',
        bookedVia: matchedAppt.bookedVia || '',
        notes: matchedAppt.notes || '',
        createdAt: matchedAppt.createdAt,
      }
    : null;

  return {
    ...safeFields,
    callerName:
      plain.callerName && plain.callerName !== 'Demo Caller'
        ? plain.callerName
        : appointment?.customerName || plain.callerName || 'Inbound Caller',
    transcript,
    hasTranscript: transcript.length > 0,
    hasRecording,
    recordingPlaybackUrl:
      hasRecording && playbackIdentifier
        ? `/api/calls/${encodeURIComponent(playbackIdentifier)}/recording`
        : null,
    recordingDurationSeconds: durationSeconds ?? (plain.callDurationSeconds || null),
    recordingMimeType: mimeType || (hasCallSid ? 'audio/wav' : null),
    appointment,
    appointmentStatus: appointment ? appointment.status : 'No Appointment',
  };
};

const buildLookupMaps = async () => {
  const [appointments, extraRecordings, extraTranscripts] = await Promise.all([
    getAppointments(),
    findCollectionDocsSafe('callrecordings'),
    findCollectionDocsSafe('calltranscripts'),
  ]);

  const apptBySid = new Map();
  const apptByPhone = new Map();
  appointments.forEach((raw) => {
    const a = toPlain(raw);
    const sid = a.callSid || a.callId;
    if (sid && !apptBySid.has(sid)) {
      apptBySid.set(sid, a);
    }
    const digits = getLast10Digits(a.phone || a.customerPhone || a.clientPhone || '');
    if (digits.length === 10 && !apptByPhone.has(digits)) {
      apptByPhone.set(digits, a);
    }
  });

  const recBySid = new Map();
  extraRecordings.forEach((r) => {
    const key = r.callSid || r.callId || (r.callLogId ? String(r.callLogId) : '');
    if (key && !recBySid.has(key)) recBySid.set(key, r);
  });

  const transBySid = new Map();
  extraTranscripts.forEach((t) => {
    const key = t.callSid || t.callId || (t.callLogId ? String(t.callLogId) : '');
    if (key && !transBySid.has(key)) transBySid.set(key, t);
  });

  return { apptBySid, apptByPhone, recBySid, transBySid };
};

const matchCallEnrichment = (callObj, maps) => {
  const sid = callObj.callSid || '';
  const idStr = String(callObj._id || '');
  const digits = getLast10Digits(callObj.callerPhone || '');

  const matchedAppt =
    (sid && maps.apptBySid.get(sid)) ||
    (idStr && maps.apptBySid.get(idStr)) ||
    (digits.length === 10 && maps.apptByPhone.get(digits)) ||
    null;

  const extraRec =
    (sid && maps.recBySid.get(sid)) ||
    (idStr && maps.recBySid.get(idStr)) ||
    null;

  const extraTrans =
    (sid && maps.transBySid.get(sid)) ||
    (idStr && maps.transBySid.get(idStr)) ||
    null;

  return { matchedAppt, extraRec, extraTrans };
};

/**
 * Fetch enriched call recordings & transcripts for the Founder Dashboard.
 */
const getEnrichedCallRecordings = async ({ search = '', filter = 'all', limit = 200 } = {}) => {
  const [calls, maps] = await Promise.all([
    getCallLogs({ limit }),
    buildLookupMaps(),
  ]);

  const enriched = calls
    .map((c) => {
      const plain = toPlain(c);
      const { matchedAppt, extraRec, extraTrans } = matchCallEnrichment(plain, maps);
      return sanitizeCallRecordForClient(plain, matchedAppt, extraRec, extraTrans);
    })
    .filter(Boolean);

  // Compute filter counts before applying active filter
  const counts = {
    all: enriched.length,
    completed: enriched.filter((c) => c.status === 'completed').length,
    missed: enriched.filter((c) => c.status === 'missed' || c.status === 'failed').length,
    appointment_booked: enriched.filter((c) => isAppointmentBooked(c.appointment)).length,
    with_audio: enriched.filter((c) => c.hasRecording).length,
    with_transcript: enriched.filter((c) => c.hasTranscript).length,
  };

  const normalizedFilter = String(filter || 'all').toLowerCase().trim();
  const normalizedSearch = String(search || '').toLowerCase().trim();

  const recordings = enriched.filter((item) => {
    if (normalizedFilter === 'completed' && item.status !== 'completed') return false;
    if (normalizedFilter === 'missed' && item.status !== 'missed' && item.status !== 'failed') {
      return false;
    }
    if (normalizedFilter === 'appointment_booked' && !isAppointmentBooked(item.appointment)) {
      return false;
    }

    if (!normalizedSearch) return true;
    const haystack = [
      item.callerName,
      item.callerPhone,
      item.callSid,
      item.detectedIntent,
      item.summary,
      item.appointment?.customerName,
      item.appointment?.status,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    return haystack.includes(normalizedSearch);
  });

  return { recordings, counts };
};

/**
 * Fetch recent calls enriched with linked Appointment details (sorted newest first).
 */
const getEnrichedCallsList = async ({ scenario, status, search, limit } = {}) => {
  const [calls, maps] = await Promise.all([
    getCallLogs({ scenario, status, search, limit }),
    buildLookupMaps(),
  ]);

  return calls
    .map((c) => {
      const plain = toPlain(c);
      const { matchedAppt, extraRec, extraTrans } = matchCallEnrichment(plain, maps);
      return sanitizeCallRecordForClient(plain, matchedAppt, extraRec, extraTrans);
    })
    .filter(Boolean);
};

/**
 * Fetch a single enriched call detail record by _id or callSid.
 */
const getEnrichedCallDetails = async (id) => {
  const call = await getCallById(id);
  if (!call) return null;

  const plain = toPlain(call);
  const maps = await buildLookupMaps();
  const { matchedAppt, extraRec, extraTrans } = matchCallEnrichment(plain, maps);
  return sanitizeCallRecordForClient(plain, matchedAppt, extraRec, extraTrans);
};

/**
 * Stream audio directly from Neura Call API (follows 302 GCS redirect without caching signed URL).
 */
const pipeNeuraRecordingStream = async ({ callSid, wantsDownload, safeBaseName, req, res }) => {
  try {
    const streamResult = await fetchNeuraRecordingStream(callSid, req.headers.range);
    res.status(streamResult.status || 200);
    res.setHeader('Content-Type', streamResult.contentType || 'audio/wav');
    res.setHeader('Accept-Ranges', streamResult.acceptRanges || 'bytes');
    if (streamResult.contentLength) res.setHeader('Content-Length', streamResult.contentLength);
    if (streamResult.contentRange) res.setHeader('Content-Range', streamResult.contentRange);
    res.setHeader('Cache-Control', 'no-store');
    if (wantsDownload) {
      res.setHeader('Content-Disposition', `attachment; filename="call-${safeBaseName}.wav"`);
    }

    const nodeStream = Readable.fromWeb(streamResult.body);
    req.on('close', () => {
      if (!nodeStream.destroyed) nodeStream.destroy();
    });
    nodeStream.on('error', () => {
      if (!res.headersSent) res.status(502).end();
    });
    return nodeStream.pipe(res);
  } catch (err) {
    const statusCode = err?.statusCode || 502;
    return res.status(statusCode).json({
      success: false,
      message: err?.message || 'Unable to stream recording from Neura Call API.',
    });
  }
};

/**
 * Securely stream an actual audio recording without exposing upstream URLs or API keys.
 * Accepts either a MongoDB CallLog _id or a Neura Call callSid.
 */
const streamRecordingForCall = async (id, req, res) => {
  const rawId = String(id || '').trim();
  const call = await getCallById(rawId);
  const resolvedCallSid =
    call?.callSid || (!mongoose.Types.ObjectId.isValid(rawId) ? rawId : '');

  if (!call && !resolvedCallSid) {
    return res.status(404).json({
      success: false,
      message: `Call not found with id: ${id}`,
    });
  }

  let source = '';
  let mimeType = '';
  const plain = call ? toPlain(call) : null;

  if (plain) {
    const maps = await buildLookupMaps();
    const { extraRec } = matchCallEnrichment(plain, maps);
    const resolved = resolveRawRecordingSource(plain, extraRec);
    source = resolved.source;
    mimeType = resolved.mimeType;
  }

  const wantsDownload =
    req.query?.download === '1' || String(req.query?.download || '').toLowerCase() === 'true';
  const safeBaseName = (resolvedCallSid || rawId || 'recording').replace(/[^a-zA-Z0-9_-]/g, '_');

  // If no explicit local/static recording path exists, stream live WAV via Neura Call API (follows 302 to GCS signed URL)
  if (!source) {
    if (plain && (plain.status === 'missed' || plain.status === 'failed')) {
      return res.status(404).json({
        success: false,
        message: 'Audio recording is unavailable for missed or failed calls.',
      });
    }

    if (!resolvedCallSid) {
      return res.status(404).json({
        success: false,
        message: 'Audio recording is unavailable because this call record has no Neura Call SID.',
      });
    }

    return pipeNeuraRecordingStream({
      callSid: resolvedCallSid,
      wantsDownload,
      safeBaseName,
      req,
      res,
    });
  }

  if (wantsDownload) {
    const dlExt = mimeType?.includes('wav') ? 'wav' : 'mp3';
    res.setHeader('Content-Disposition', `attachment; filename="call-${safeBaseName}.${dlExt}"`);
  }

  // Case 1: Remote HTTP(S) recording URL
  if (/^https?:\/\//i.test(source)) {
    let parsedUrl;
    try {
      parsedUrl = new URL(source);
    } catch (e) {
      return res.status(400).json({ success: false, message: 'Invalid recording URL format.' });
    }

    if (!['http:', 'https:'].includes(parsedUrl.protocol) || parsedUrl.hostname === '169.254.169.254') {
      return res.status(400).json({ success: false, message: 'Unsupported recording URL host.' });
    }

    const headers = {};
    if (req.headers.range) {
      headers.Range = req.headers.range;
    }
    const { apiKey: neuraApiKey } = getNeuraConfig();
    if (
      (parsedUrl.hostname === 'neura-call.dialflow.in' ||
        parsedUrl.hostname.endsWith('.neura-call.dialflow.in')) &&
      neuraApiKey
    ) {
      headers['X-API-Key'] = neuraApiKey;
    }

    const upstream = await fetch(source, { headers });
    if (!upstream.ok || !upstream.body) {
      // Fallback to fresh Neura Call stream if stored URL is expired/unavailable and callSid exists
      if (resolvedCallSid) {
        return pipeNeuraRecordingStream({
          callSid: resolvedCallSid,
          wantsDownload,
          safeBaseName,
          req,
          res,
        });
      }
      return res.status(upstream.status === 404 ? 404 : 502).json({
        success: false,
        message: 'Stored audio recording could not be retrieved from the voice provider.',
      });
    }

    res.status(upstream.status);
    const contentType = upstream.headers.get('content-type') || mimeType || 'audio/mpeg';
    res.setHeader('Content-Type', contentType);
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);
    res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=300');

    const nodeStream = Readable.fromWeb(upstream.body);
    req.on('close', () => {
      if (!nodeStream.destroyed) nodeStream.destroy();
    });
    nodeStream.on('error', () => {
      if (!res.headersSent) res.status(502).end();
    });
    return nodeStream.pipe(res);
  }

  // Case 2: Local recording file inside server/recordings (with strict path-traversal guard)
  const sanitizedRelative = source.replace(/^[/\\]+/, '');
  if (sanitizedRelative.includes('..') || sanitizedRelative.includes('\0')) {
    return res.status(403).json({
      success: false,
      message: 'Invalid recording file path.',
    });
  }

  const resolvedFile = path.resolve(RECORDINGS_ROOT, sanitizedRelative);
  if (
    !resolvedFile.startsWith(RECORDINGS_ROOT + path.sep) ||
    !fs.existsSync(resolvedFile) ||
    !fs.statSync(resolvedFile).isFile()
  ) {
    return res.status(404).json({
      success: false,
      message: 'Audio recording file not found on server.',
    });
  }

  const stat = fs.statSync(resolvedFile);
  if (stat.size === 0) {
    return res.status(404).json({
      success: false,
      message: 'Audio recording file is empty.',
    });
  }

  const ext = path.extname(resolvedFile).toLowerCase();
  const inferredMime =
    mimeType ||
    (ext === '.wav' ? 'audio/wav' : ext === '.ogg' ? 'audio/ogg' : ext === '.m4a' ? 'audio/mp4' : ext === '.webm' ? 'audio/webm' : 'audio/mpeg');

  const range = req.headers.range;
  if (range && typeof range === 'string' && range.startsWith('bytes=')) {
    const [rawStart, rawEnd] = range.replace(/^bytes=/, '').split('-');
    let start;
    let end;

    if (rawStart === '' && rawEnd !== '') {
      // Suffix byte range (e.g. bytes=-500)
      const suffixLen = parseInt(rawEnd, 10);
      if (isNaN(suffixLen) || suffixLen <= 0) {
        return res.status(416).set('Content-Range', `bytes */${stat.size}`).end();
      }
      start = Math.max(0, stat.size - suffixLen);
      end = stat.size - 1;
    } else {
      start = parseInt(rawStart, 10);
      end = rawEnd ? Math.min(parseInt(rawEnd, 10), stat.size - 1) : stat.size - 1;
    }

    if (isNaN(start) || isNaN(end) || start < 0 || start >= stat.size || end < start) {
      return res.status(416).set('Content-Range', `bytes */${stat.size}`).end();
    }

    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', end - start + 1);
    res.setHeader('Content-Type', inferredMime);
    const stream = fs.createReadStream(resolvedFile, { start, end });
    req.on('close', () => stream.destroy());
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    return stream.pipe(res);
  }

  res.setHeader('Content-Length', stat.size);
  res.setHeader('Content-Type', inferredMime);
  res.setHeader('Accept-Ranges', 'bytes');
  const fullStream = fs.createReadStream(resolvedFile);
  req.on('close', () => fullStream.destroy());
  fullStream.on('error', () => {
    if (!res.headersSent) res.status(500).end();
  });
  return fullStream.pipe(res);
};

module.exports = {
  getEnrichedCallsList,
  getEnrichedCallRecordings,
  getEnrichedCallDetails,
  streamRecordingForCall,
  sanitizeCallRecordForClient,
};
