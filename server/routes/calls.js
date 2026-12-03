const express = require('express');
const router = express.Router();
const {
  saveCallLog,
  getCallLogs,
  getCallById,
  deleteCallLog,
  getCallsAnalytics,
} = require('../models/CallLog');
const { saveAppointment, syncAppointmentFromCall, formatPhoneNumber } = require('../models/Appointment');
const {
  initiateNeuraCall,
  startCallPolling,
  syncCallBySid,
  syncPendingInitiatedCalls,
} = require('../services/callSyncService');
const { requireFounderAuth } = require('../middleware/auth');
const {
  getEnrichedCallsList,
  getEnrichedCallRecordings,
  getEnrichedCallDetails,
  streamRecordingForCall,
} = require('../services/callRecordingService');

// POST /api/calls - Initiate live Neura Call outbound call OR log a call session
router.post('/', async (req, res) => {
  try {
    const {
      phone,
      language,
      callSid: providedCallSid,
      callerName,
      callerPhone,
      scenario,
      callDurationSeconds,
      transcript,
      summary,
      detectedIntent,
      status,
      qualificationStatus,
      transferredTo,
      notes,
      appointmentDate,
      appointmentTime,
      date,
      time,
    } = req.body;

    const isCompletedLog = status === 'completed' || (Array.isArray(transcript) && transcript.length > 0);
    const shouldTriggerOutbound = Boolean(phone && !providedCallSid && !isCompletedLog);

    if (shouldTriggerOutbound) {
      const initiated = await initiateNeuraCall({
        phone,
        language: language || 'hindi',
      });

      const formattedPhone = callerPhone || formatPhoneNumber(initiated.phone);

      const pollingStarted = initiated.callSid ? startCallPolling(initiated.callSid) : false;

      const newCall = await saveCallLog({
        callSid: initiated.callSid || undefined,
        callerName: callerName || 'Demo Caller',
        callerPhone: formattedPhone,
        language: initiated.language,
        scenario: scenario || 'general',
        callDurationSeconds: 0,
        transcript: [],
        summary: summary || `Outbound AI voice call initiated in ${initiated.language}.`,
        detectedIntent: detectedIntent || 'Live Outbound Demo Call',
        status: 'initiated',
        qualificationStatus:
          qualificationStatus ||
          (pollingStarted ? 'Call Initiated • Polling Active' : 'Call Initiated'),
        transferredTo: null,
        notes:
          notes ||
          `Language: ${initiated.language}${initiated.callSid ? `, CallSID: ${initiated.callSid}` : ''}`,
      });

      console.log(
        `[Vedanco AI] Outbound call initiated: callSid=${initiated.callSid || 'none'}, phone=${formattedPhone}, language=${initiated.language}`
      );

      return res.status(201).json({
        success: true,
        message: initiated.raw?.message || 'Call initiated successfully.',
        callSid: initiated.callSid,
        reference: initiated.callSid || 'VED_' + Math.random().toString(36).substring(2, 8).toUpperCase(),
        language: initiated.language,
        pollingStarted,
        call: newCall,
      });
    }

    const resolvedCallSid = providedCallSid ? String(providedCallSid).trim() : undefined;
    const resolvedStatus = status || (resolvedCallSid ? 'initiated' : 'completed');

    const newCall = await saveCallLog({
      callSid: resolvedCallSid,
      callerName: callerName || 'Inbound Caller',
      callerPhone: callerPhone || (phone ? formatPhoneNumber(phone) : 'Not Specified'),
      language: language || 'hindi',
      scenario: scenario || 'general',
      callDurationSeconds: Number(callDurationSeconds) || (resolvedStatus === 'initiated' ? 0 : 45),
      transcript: transcript || [],
      summary: summary || 'AI Receptionist answered caller questions and logged details.',
      detectedIntent: detectedIntent || 'General Inquiry',
      status: resolvedStatus,
      qualificationStatus: qualificationStatus || 'Qualified & Verified',
      transferredTo: transferredTo || null,
      notes: notes || '',
    });

    let pollingStarted = false;
    if (resolvedCallSid && resolvedStatus !== 'completed') {
      pollingStarted = startCallPolling(resolvedCallSid);
    }

    console.log(
      `[Vedanco AI] Call session logged: Scenario=${newCall.scenario}, Duration=${newCall.callDurationSeconds}s, Status=${newCall.status}${resolvedCallSid ? `, callSid=${resolvedCallSid}` : ''}`
    );

    // If an appointment was booked during this call, save it directly to MongoDB
    let bookedAppointment = null;
    const resolvedDate = appointmentDate || date;
    const resolvedTime = appointmentTime || time;
    if (resolvedDate && resolvedTime) {
      try {
        bookedAppointment = await saveAppointment({
          clientName: callerName || 'Customer',
          clientPhone: callerPhone || '',
          appointmentDate: resolvedDate,
          appointmentTime: resolvedTime,
          serviceType: scenario || 'AI Voice Demo',
          notes: notes || summary || 'Booked during phone call session',
          bookedVia: 'AI Voice Call Session',
          callId: String(resolvedCallSid || newCall._id || ''),
        });
        console.log(`[Vedanco AI] Appointment automatically stored in MongoDB from call session!`);
      } catch (apptErr) {
        console.error('[Vedanco AI] Failed to auto-save appointment from call:', apptErr.message);
      }
    } else {
      const combinedCallbackText = [
        detectedIntent,
        summary,
        notes,
        Array.isArray(transcript) ? transcript.map((t) => t?.text || '').join(' ') : '',
      ]
        .filter(Boolean)
        .join(' ');
      if (
        /\b(call\s*back|callback|call\s+me\s+later|ring\s+me\s+back|wapas\s+call)\b/i.test(
          combinedCallbackText
        )
      ) {
        try {
          bookedAppointment = await syncAppointmentFromCall({
            callSid: String(resolvedCallSid || newCall._id || ''),
            action: 'CALLBACK_REQUESTED',
            customerName: callerName || 'Inbound Caller',
            phone: callerPhone || phone || '',
            date: 'Not Specified',
            time: 'Not Specified',
            notes: summary || notes || 'Callback requested during call session',
          });
        } catch (cbErr) {
          console.warn('[Vedanco AI] Callback auto-sync notice:', cbErr.message);
        }
      }
    }

    return res.status(201).json({
      success: true,
      message: 'Call session logged successfully.',
      callSid: resolvedCallSid || null,
      pollingStarted,
      call: newCall,
      appointment: bookedAppointment,
    });
  } catch (error) {
    console.error('[Vedanco AI] Error logging/initiating call session:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || 'Error logging call session.',
    });
  }
});

// POST /api/calls/:callSid/sync - Manually sync post-call report, transcript & appointment for any callSid
router.post('/:callSid/sync', async (req, res) => {
  try {
    const { callSid } = req.params;
    const result = await syncCallBySid(callSid, {
      callerName: req.body?.callerName,
      callerPhone: req.body?.callerPhone,
      skipSummaryWait: Boolean(req.body?.skipSummaryWait),
    });

    return res.json({
      success: true,
      message: 'Post-call sync completed successfully.',
      callSid,
      call: result.call,
      extracted: result.extracted,
      appointment: result.appointment,
    });
  } catch (error) {
    console.error(`[Vedanco AI] Error syncing callSid=${req.params.callSid}:`, error.message);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || 'Failed to sync call details.',
    });
  }
});

// POST /api/calls/appointment - Book appointment from call
router.post('/appointment', async (req, res) => {
  try {
    const {
      callId,
      callerName,
      name,
      callerPhone,
      phone,
      appointmentDate,
      date,
      appointmentTime,
      time,
      notes,
      scenario,
    } = req.body;

    const resolvedPhone = callerPhone || phone || '';
    const resolvedName = callerName || name || (resolvedPhone ? `Caller (${resolvedPhone})` : 'Phone Caller');
    const resolvedDate = appointmentDate || date || new Date().toISOString().split('T')[0];
    const resolvedTime = appointmentTime || time || '11:00 AM';

    const newAppt = await saveAppointment({
      clientName: resolvedName,
      clientPhone: resolvedPhone,
      appointmentDate: resolvedDate,
      appointmentTime: resolvedTime,
      serviceType: scenario || 'AI Voice Receptionist Demo',
      notes: notes || 'Booked during call',
      bookedVia: 'AI Voice Call (Sneha)',
      callId: callId || '',
    });

    return res.status(201).json({
      success: true,
      message: `Appointment scheduled successfully for ${resolvedDate} at ${resolvedTime}! Stored in MongoDB.`,
      appointment: newAppt,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Error booking appointment from call.',
    });
  }
});

// POST /api/calls/webhook - Telephony webhook for incoming call events
router.post('/webhook', async (req, res) => {
  try {
    const body = req.body || {};
    const phone = body.phone || body.callerPhone || body.customer_number || body.caller_phone || body.from || '';
    const date = body.appointmentDate || body.date || body.scheduledDate || body.datetime?.split('T')[0] || body.slot_date;
    const time = body.appointmentTime || body.time || body.scheduledTime || body.timeSlot || body.slot_time || '11:00 AM';

    let appt = null;
    if (date) {
      appt = await saveAppointment({
        clientPhone: phone,
        clientName: body.name || body.callerName || `Caller (${phone})`,
        appointmentDate: date,
        appointmentTime: time,
        notes: body.notes || body.summary || body.transcript || 'Booked via telephony webhook',
        bookedVia: 'AI Voice Call Webhook',
      });
      console.log(`[Vedanco AI Webhook] Call appointment stored in MongoDB: ${date} at ${time}`);
    }

    return res.json({
      success: true,
      message: 'Call webhook processed successfully.',
      result: date ? `Appointment confirmed for ${date} at ${time}` : 'Call recorded',
      fulfillmentText: date ? `Your appointment has been booked for ${date} at ${time}.` : 'Call event received.',
      appointment: appt,
    });
  } catch (error) {
    console.error('[Vedanco AI Webhook] Error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/calls/recordings - Protected founder endpoint for Call Recordings & Transcripts
router.get('/recordings', requireFounderAuth, async (req, res) => {
  try {
    if (process.env.VERCEL) {
      await syncPendingInitiatedCalls();
    }
    const { search, filter, limit } = req.query;
    const { recordings, counts } = await getEnrichedCallRecordings({ search, filter, limit });
    return res.json({
      success: true,
      count: recordings.length,
      counts,
      recordings,
    });
  } catch (error) {
    console.error('[Vedanco AI] Error fetching call recordings:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch call recordings from database.',
    });
  }
});

// GET /api/calls/analytics - Call analytics & performance metrics
router.get('/analytics', async (req, res) => {
  try {
    const analytics = await getCallsAnalytics();
    return res.json({
      success: true,
      analytics,
    });
  } catch (error) {
    console.error('[Vedanco AI] Error fetching call analytics:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch call analytics.',
    });
  }
});

// GET /api/calls - List recent calls (sorted newest first, joined with linked Appointment details)
router.get('/', async (req, res) => {
  try {
    if (process.env.VERCEL) {
      await syncPendingInitiatedCalls();
    }
    const { scenario, status, search, limit } = req.query;
    const sanitizedCalls = await getEnrichedCallsList({ scenario, status, search, limit });
    return res.json({
      success: true,
      count: sanitizedCalls.length,
      calls: sanitizedCalls,
    });
  } catch (error) {
    console.error('[Vedanco AI] Error fetching calls:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch call logs.',
    });
  }
});

// GET /api/calls/:id/details - Protected founder endpoint for full call details, transcript & appointment
router.get('/:id/details', requireFounderAuth, async (req, res) => {
  try {
    const call = await getEnrichedCallDetails(req.params.id);
    if (!call) {
      return res.status(404).json({
        success: false,
        message: `Call record not found with id: ${req.params.id}`,
      });
    }
    return res.json({
      success: true,
      call,
    });
  } catch (error) {
    console.error('[Vedanco AI] Error fetching call details:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch call details.',
    });
  }
});

// GET /api/calls/:id/recording - Protected founder audio stream endpoint
router.get('/:id/recording', requireFounderAuth, async (req, res) => {
  try {
    return await streamRecordingForCall(req.params.id, req, res);
  } catch (error) {
    console.error('[Vedanco AI] Error streaming recording:', error);
    if (!res.headersSent) {
      return res.status(500).json({
        success: false,
        message: 'Failed to stream call recording.',
      });
    }
  }
});

// GET /api/calls/:id - Get single call log with transcript
router.get('/:id', async (req, res) => {
  try {
    const call = await getCallById(req.params.id);
    if (!call) {
      return res.status(404).json({
        success: false,
        message: `Call log not found with id: ${req.params.id}`,
      });
    }
    return res.json({
      success: true,
      call: sanitizeCallRecordForClient(call),
    });
  } catch (error) {
    console.error('[Vedanco AI] Error fetching call by id:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch call details.',
    });
  }
});

// DELETE /api/calls/:id - Delete a call log
router.delete('/:id', async (req, res) => {
  try {
    const deleted = await deleteCallLog(req.params.id);
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: `Call log not found with id: ${req.params.id}`,
      });
    }
    return res.json({
      success: true,
      message: 'Call log deleted successfully.',
    });
  } catch (error) {
    console.error('[Vedanco AI] Error deleting call log:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete call log.',
    });
  }
});

module.exports = router;
