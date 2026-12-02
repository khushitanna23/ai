const express = require('express');
const router = express.Router();
const { requireFounderAuth } = require('../middleware/auth');
const { getCallLogs } = require('../models/CallLog');
const { getAppointments, formatPhoneNumber } = require('../models/Appointment');
const { sanitizeCallRecordForClient } = require('../services/callRecordingService');

const GENERIC_NAMES = new Set([
  '',
  'demo caller',
  'inbound caller',
  'caller',
  'customer',
  'phone caller',
  'unknown',
]);

const isGenericName = (name = '') => {
  const lower = String(name).trim().toLowerCase();
  return GENERIC_NAMES.has(lower) || lower.startsWith('caller (');
};

const getPhoneKey = (rawPhone = '') => {
  const str = String(rawPhone || '').trim();
  if (!str || /^not\s*specified$/i.test(str)) return '';
  const digits = str.replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits || str.toLowerCase();
};

const toPlain = (doc) => (typeof doc?.toObject === 'function' ? doc.toObject() : { ...doc });

const deriveCustomerStatus = (calls = [], appointments = []) => {
  if (appointments.length > 0) {
    const latest = appointments[0];
    const st = String(latest.status || '').toLowerCase().trim();
    const cb = String(latest.callbackStatus || '').toLowerCase().trim();
    if (cb === 'pending' || st === 'callback requested' || st === 'callback_requested') {
      return 'Callback Pending';
    }
    if (st === 'cancelled' || st === 'canceled') return 'Cancelled';
    if (st === 'rescheduled') return 'Rescheduled';
    if (st === 'callback completed' || cb === 'completed') return 'Callback Completed';
    return 'Appointment Booked';
  }

  if (calls.length > 0) {
    const latestCall = calls[0];
    const st = String(latestCall.status || '').toLowerCase().trim();
    const intent = String(latestCall.detectedIntent || '').toLowerCase().trim();
    if (intent.includes('callback') && String(latestCall.callbackStatus || '').toLowerCase() !== 'completed') {
      return 'Callback Pending';
    }
    if (st === 'completed') return 'Call Completed';
    if (st === 'transferred') return 'Transferred';
    if (st === 'missed' || st === 'failed') return 'Missed Call';
    return 'In Progress';
  }

  return 'Recorded';
};

// GET /api/customers - Deduplicated customer directory from MongoDB calls & appointments
router.get('/', requireFounderAuth, async (req, res) => {
  try {
    const search = String(req.query.search || '').trim().toLowerCase();
    const searchDigits = search.replace(/\D/g, '');

    const [rawCalls, rawAppointments] = await Promise.all([
      getCallLogs({ limit: 500 }),
      getAppointments(),
    ]);

    const customerMap = new Map();

    const ensureEntry = (phoneRaw, nameRaw) => {
      const phoneKey = getPhoneKey(phoneRaw);
      const cleanName = String(nameRaw || '').trim();
      const key = phoneKey
        ? `phone:${phoneKey}`
        : !isGenericName(cleanName)
        ? `name:${cleanName.toLowerCase()}`
        : `unknown:${Math.random()}`;

      if (!customerMap.has(key)) {
        customerMap.set(key, {
          key,
          customerName: cleanName || 'Inbound Caller',
          phone:
            phoneRaw && !/^not\s*specified$/i.test(phoneRaw)
              ? formatPhoneNumber(phoneRaw) || String(phoneRaw).trim()
              : 'Not Specified',
          email: '',
          calls: [],
          appointments: [],
          seenCallIds: new Set(),
          seenApptIds: new Set(),
          lastCallDate: null,
          lastActivityDate: null,
        });
      }

      const entry = customerMap.get(key);
      if (isGenericName(entry.customerName) && !isGenericName(cleanName)) {
        entry.customerName = cleanName;
      }
      if (entry.phone === 'Not Specified' && phoneRaw && !/^not\s*specified$/i.test(phoneRaw)) {
        entry.phone = formatPhoneNumber(phoneRaw) || String(phoneRaw).trim();
      }
      return entry;
    };

    rawCalls.forEach((rawCall) => {
      const call = toPlain(rawCall);
      const callPhone = call.callerPhone || call.phone || call.customerPhone || call.from || '';
      const callName = call.callerName || call.customerName || call.clientName || '';
      const sanitized = sanitizeCallRecordForClient(call);
      const entry = ensureEntry(callPhone, callName);

      const idStr = String(call._id || '');
      if (!entry.seenCallIds.has(idStr)) {
        entry.seenCallIds.add(idStr);
        entry.calls.push(sanitized);

        const callTime = call.createdAt ? new Date(call.createdAt) : null;
        if (callTime && !isNaN(callTime.getTime())) {
          if (!entry.lastCallDate || callTime > new Date(entry.lastCallDate)) {
            entry.lastCallDate = callTime.toISOString();
          }
          if (!entry.lastActivityDate || callTime > new Date(entry.lastActivityDate)) {
            entry.lastActivityDate = callTime.toISOString();
          }
        }
      }
    });

    rawAppointments.forEach((rawAppt) => {
      const appt = toPlain(rawAppt);
      const phone = appt.phone || appt.customerPhone || appt.clientPhone || appt.callerPhone || '';
      const name = appt.customerName || appt.clientName || appt.callerName || '';
      const entry = ensureEntry(phone, name);

      const idStr = String(appt._id || '');
      if (!entry.seenApptIds.has(idStr)) {
        entry.seenApptIds.add(idStr);
        entry.appointments.push({
          _id: appt._id,
          customerName: name || entry.customerName,
          phone: phone || entry.phone,
          date: appt.date || appt.appointmentDate || 'Not Specified',
          time: appt.time || appt.appointmentTime || appt.timeSlot || 'Not Specified',
          status: appt.status || appt.appointmentStatus || 'Confirmed',
          callbackStatus: appt.callbackStatus || '',
          bookingReference: appt.bookingReference || '',
          callSid: appt.callSid || appt.callId || '',
          notes: appt.notes || '',
          createdAt: appt.createdAt,
        });

        const apptEmail = appt.customerEmail || appt.clientEmail || '';
        if (!entry.email && apptEmail && !apptEmail.endsWith('@vedanco.ai')) {
          entry.email = apptEmail;
        }

        const apptTime = appt.createdAt ? new Date(appt.createdAt) : null;
        if (apptTime && !isNaN(apptTime.getTime())) {
          if (!entry.lastActivityDate || apptTime > new Date(entry.lastActivityDate)) {
            entry.lastActivityDate = apptTime.toISOString();
          }
        }
      }
    });

    let customers = Array.from(customerMap.values()).map((c) => {
      c.calls.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
      c.appointments.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
      return {
        id: c.key,
        customerName: c.customerName,
        phone: c.phone,
        email: c.email || null,
        totalCalls: c.calls.length,
        totalAppointments: c.appointments.length,
        lastCallDate: c.lastCallDate,
        lastActivityDate: c.lastActivityDate,
        customerStatus: deriveCustomerStatus(c.calls, c.appointments),
        calls: c.calls,
        appointments: c.appointments,
      };
    });

    customers.sort((a, b) => new Date(b.lastActivityDate || 0) - new Date(a.lastActivityDate || 0));

    if (search) {
      customers = customers.filter((c) => {
        const nameMatch = c.customerName.toLowerCase().includes(search);
        const phoneLowerMatch = c.phone.toLowerCase().includes(search);
        const digitMatch = searchDigits.length >= 3 && c.phone.replace(/\D/g, '').includes(searchDigits);
        return nameMatch || phoneLowerMatch || digitMatch;
      });
    }

    return res.json({
      success: true,
      count: customers.length,
      customers,
    });
  } catch (error) {
    console.error('[Vedanco AI] Error fetching customers:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to load customers from MongoDB.',
    });
  }
});

module.exports = router;
