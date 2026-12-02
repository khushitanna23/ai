const express = require('express');
const router = express.Router();
const { requireFounderAuth } = require('../middleware/auth');
const { getAppointments, getAppointmentById, updateAppointment } = require('../models/Appointment');
const { getCallLogs, getCallById, updateCallLogById } = require('../models/CallLog');
const { sanitizeCallRecordForClient } = require('../services/callRecordingService');

const toPlain = (doc) => (typeof doc?.toObject === 'function' ? doc.toObject() : { ...doc });

const CALLBACK_TEXT_RE =
  /\b(call\s*back|callback|request(?:ed)?\s+(?:a\s+)?call\s*back|call\s+me\s+later|ring\s+me\s+back|someone\s+(?:will\s+)?call\s+back|team\s+will\s+call|representative\s+will\s+call|wapas\s+call)\b/i;

const isAppointmentCallback = (appt) => {
  const status = String(appt?.status || appt?.appointmentStatus || '').toLowerCase().trim();
  const cbStatus = String(appt?.callbackStatus || '').toLowerCase().trim();
  return (
    status === 'callback requested' ||
    status === 'callback_requested' ||
    status === 'callback completed' ||
    cbStatus === 'pending' ||
    cbStatus === 'completed'
  );
};

const isCallLogCallback = (call) => {
  const intent = String(call?.detectedIntent || '').toLowerCase().trim();
  const qual = String(call?.qualificationStatus || '').toLowerCase().trim();
  const cbStatus = String(call?.callbackStatus || '').toLowerCase().trim();
  if (
    intent.includes('callback') ||
    qual.includes('callback_requested') ||
    qual.includes('callback requested') ||
    cbStatus === 'pending' ||
    cbStatus === 'completed'
  ) {
    return true;
  }

  // Fallback inspection of stored summary/transcript only when no normal booking intent exists
  if (intent.includes('appointment booking')) return false;
  const transcriptText = Array.isArray(call?.transcript)
    ? call.transcript.map((t) => t?.text || '').join(' ')
    : '';
  const combined = [call?.shortSummary, call?.summary, transcriptText].filter(Boolean).join(' ');
  return CALLBACK_TEXT_RE.test(combined);
};

const resolveCallbackStatus = (doc) => {
  const cbStatus = String(doc?.callbackStatus || '').toLowerCase().trim();
  const status = String(doc?.status || doc?.appointmentStatus || '').toLowerCase().trim();
  if (cbStatus === 'completed' || status === 'callback completed' || status === 'completed') {
    return 'Completed';
  }
  return 'Pending';
};

// GET /api/callbacks - Fetch real callback requests from MongoDB
router.get('/', requireFounderAuth, async (req, res) => {
  try {
    const filter = String(req.query.filter || 'all').toLowerCase().trim();
    const search = String(req.query.search || '').toLowerCase().trim();

    const [rawAppointments, rawCalls] = await Promise.all([
      getAppointments(),
      getCallLogs({ limit: 500 }),
    ]);

    const callsBySid = new Map();
    const callsById = new Map();
    rawCalls.forEach((raw) => {
      const c = toPlain(raw);
      const sanitized = sanitizeCallRecordForClient(c);
      if (c.callSid && !callsBySid.has(c.callSid)) {
        callsBySid.set(c.callSid, sanitized);
      }
      if (c._id) {
        callsById.set(String(c._id), sanitized);
      }
    });

    const seenCallSids = new Set();
    const allCallbacks = [];

    // 1. Callbacks stored in Appointments collection
    rawAppointments.forEach((raw) => {
      const appt = toPlain(raw);
      if (!isAppointmentCallback(appt)) return;

      const sid = appt.callSid || appt.callId || '';
      if (sid) seenCallSids.add(sid);

      const linkedCall =
        (sid && callsBySid.get(sid)) || (sid && callsById.get(sid)) || null;
      const dateStr = appt.date || appt.appointmentDate || '';
      const timeStr = appt.time || appt.appointmentTime || '';
      const reason =
        appt.notes ||
        linkedCall?.shortSummary ||
        linkedCall?.summary ||
        '';

      allCallbacks.push({
        _id: String(appt._id),
        sourceType: 'appointment',
        customerName: appt.customerName || appt.clientName || 'Inbound Caller',
        phone: appt.phone || appt.customerPhone || appt.clientPhone || 'Not Specified',
        callbackDate:
          dateStr && !/^not\s*specified$/i.test(dateStr)
            ? `${dateStr}${timeStr && !/^not\s*specified$/i.test(timeStr) ? ` (${timeStr})` : ''}`
            : appt.createdAt,
        rawDate: dateStr,
        rawTime: timeStr,
        callbackReason: reason,
        callbackStatus: resolveCallbackStatus(appt),
        callbackCompletedAt: appt.callbackCompletedAt || null,
        callSid: sid,
        notes: appt.notes || '',
        createdAt: appt.createdAt,
        linkedCall,
      });
    });

    // 2. Callbacks recorded on CallLogs without a corresponding Appointment doc
    rawCalls.forEach((raw) => {
      const call = toPlain(raw);
      if (!isCallLogCallback(call)) return;
      if (call.callSid && seenCallSids.has(call.callSid)) return;

      const sanitized = sanitizeCallRecordForClient(call);
      const reason = call.shortSummary || call.summary || call.notes || '';
      allCallbacks.push({
        _id: String(call._id),
        sourceType: 'calllog',
        customerName: call.callerName || 'Inbound Caller',
        phone: call.callerPhone || 'Not Specified',
        callbackDate: call.createdAt,
        rawDate: '',
        rawTime: '',
        callbackReason: reason,
        callbackStatus: resolveCallbackStatus(call),
        callbackCompletedAt: call.callbackCompletedAt || null,
        callSid: call.callSid || '',
        notes: reason,
        createdAt: call.createdAt,
        linkedCall: sanitized,
      });
    });

    allCallbacks.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

    const counts = {
      all: allCallbacks.length,
      pending: allCallbacks.filter((c) => c.callbackStatus === 'Pending').length,
      completed: allCallbacks.filter((c) => c.callbackStatus === 'Completed').length,
    };

    const filtered = allCallbacks.filter((cb) => {
      if (filter === 'pending' && cb.callbackStatus !== 'Pending') return false;
      if (filter === 'completed' && cb.callbackStatus !== 'Completed') return false;
      if (!search) return true;
      return (
        cb.customerName.toLowerCase().includes(search) ||
        cb.phone.toLowerCase().includes(search) ||
        (cb.callbackReason || '').toLowerCase().includes(search) ||
        (cb.callSid || '').toLowerCase().includes(search)
      );
    });

    return res.json({
      success: true,
      count: filtered.length,
      counts,
      callbacks: filtered,
    });
  } catch (error) {
    console.error('[Vedanco AI] Error fetching callback requests:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to load callback requests from MongoDB.',
    });
  }
});

// PATCH /api/callbacks/:id - Mark callback request as Completed or Pending in MongoDB
router.patch('/:id', requireFounderAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const nextStatus =
      String(req.body?.callbackStatus || 'Completed').toLowerCase().trim() === 'pending'
        ? 'Pending'
        : 'Completed';

    const completedAt = nextStatus === 'Completed' ? new Date() : null;

    // Try Appointment record first
    const appt = await getAppointmentById(id).catch(() => null);
    if (appt) {
      const nextApptStatus = nextStatus === 'Completed' ? 'Callback Completed' : 'Callback Requested';
      const updated = await updateAppointment(id, {
        callbackStatus: nextStatus,
        callbackCompletedAt: completedAt,
        status: nextApptStatus,
        appointmentStatus: nextApptStatus,
      });
      return res.json({
        success: true,
        message: `Callback marked as ${nextStatus}.`,
        callback: {
          _id: String(updated._id),
          sourceType: 'appointment',
          callbackStatus: nextStatus,
          callbackCompletedAt: updated.callbackCompletedAt,
        },
      });
    }

    // Fallback to CallLog record
    const call = await getCallById(id).catch(() => null);
    if (call) {
      const updated = await updateCallLogById(call._id, {
        callbackStatus: nextStatus,
        callbackCompletedAt: completedAt,
      });
      return res.json({
        success: true,
        message: `Callback marked as ${nextStatus}.`,
        callback: {
          _id: String(updated._id),
          sourceType: 'calllog',
          callbackStatus: nextStatus,
          callbackCompletedAt: updated.callbackCompletedAt,
        },
      });
    }

    return res.status(404).json({
      success: false,
      message: `Callback request not found with id: ${id}`,
    });
  } catch (error) {
    console.error('[Vedanco AI] Error updating callback status:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update callback status.',
    });
  }
});

module.exports = router;
