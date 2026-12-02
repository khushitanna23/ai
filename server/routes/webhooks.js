const express = require('express');
const router = express.Router();
const { saveAppointment } = require('../models/Appointment');
const { saveCallLog } = require('../models/CallLog');
const { sendCallBookingNotification, NOTIFICATION_EMAIL } = require('../services/emailService');

/**
 * Universal Webhook Handler for Telephony AI Agents & Voice Calls
 * Supports Dialflow, Neura-call, Vapi, Retell, Bland AI, Twilio, and standard webhooks.
 */
const handleVoiceWebhook = async (req, res) => {
  try {
    const body = req.body || {};
    console.log('[Vedanco AI Webhook] Received payload:', JSON.stringify(body).slice(0, 300));

    // Extract parameters from potential nested structures
    const params =
      body.parameters ||
      body.queryResult?.parameters ||
      body.sessionInfo?.parameters ||
      body.args ||
      body.extracted_data ||
      body.call?.extracted_data ||
      body.data ||
      body.tool_call?.arguments ||
      {};

    let parsedParams = params;
    if (typeof params === 'string') {
      try {
        parsedParams = JSON.parse(params);
      } catch (e) {
        parsedParams = {};
      }
    }

    const merged = { ...body, ...parsedParams };

    // Phone extraction: confirmed contact number takes precedence, then call provider number
    const confirmedPhone =
      merged.confirmedContactNumber ||
      merged.confirmedPhone ||
      merged.contactNumber ||
      merged.customerPhone ||
      merged.clientPhone ||
      merged.phone;

    const providerPhone =
      merged.callerPhone ||
      merged.caller_phone ||
      merged.customer_number ||
      merged.from ||
      merged.userPhone ||
      body.call?.customer?.number;

    const rawPhone = confirmedPhone || providerPhone || '';

    // Name extraction
    const customerName = (
      merged.customerName ||
      merged.customer_name ||
      merged.clientName ||
      merged.callerName ||
      merged.caller_name ||
      merged.name ||
      ''
    ).trim();

    // Call ID / SID extraction
    const callId = String(
      merged.callSid ||
      merged.callId ||
      merged.call_id ||
      merged.reference ||
      body.call?.id ||
      body.reference ||
      ''
    ).trim();

    // Date extraction
    let appointmentDate = (
      merged.appointmentDate ||
      merged.date ||
      merged.scheduledDate ||
      merged.preferredDate ||
      merged.slot_date ||
      merged['date-time'] ||
      merged.datetime ||
      merged.dateTime ||
      ''
    ).trim();

    // Time extraction
    let appointmentTime = (
      merged.appointmentTime ||
      merged.time ||
      merged.timeSlot ||
      merged.scheduledTime ||
      merged.preferredTime ||
      merged.slot_time ||
      ''
    ).trim();

    // If combined datetime string
    if (appointmentDate && (appointmentDate.includes('T') || appointmentDate.includes(' '))) {
      const parts = appointmentDate.split(/[T ]/);
      if (!appointmentTime && parts[1]) {
        appointmentTime = parts[1].slice(0, 5);
      }
      appointmentDate = parts[0];
    }

    // Relative dates
    const now = new Date();
    if (appointmentDate.toLowerCase() === 'today') {
      appointmentDate = now.toISOString().split('T')[0];
    } else if (appointmentDate.toLowerCase() === 'tomorrow') {
      const tomorrow = new Date(now.getTime() + 86400000);
      appointmentDate = tomorrow.toISOString().split('T')[0];
    }

    if (appointmentTime) {
      const lowerTime = String(appointmentTime).trim().toLowerCase();
      if (lowerTime.endsWith('pm') || lowerTime.endsWith('am')) {
        appointmentTime = appointmentTime.toUpperCase();
      } else if (lowerTime.includes(':')) {
        const [h, m] = lowerTime.split(':');
        const hourNum = parseInt(h, 10);
        if (!isNaN(hourNum)) {
          const period = hourNum >= 12 ? 'PM' : 'AM';
          const displayHour = hourNum % 12 || 12;
          appointmentTime = `${String(displayHour).padStart(2, '0')}:${m.slice(0, 2)} ${period}`;
        }
      }
    }

    // Status extraction (default: 'booked')
    const appointmentStatus = merged.appointmentStatus || merged.status || 'booked';

    // Service & Notes
    const serviceType = merged.serviceType || merged.industry || merged.type || 'AI Voice Receptionist Consultation';
    const notes = merged.notes || merged.summary || (typeof merged.transcript === 'string' ? merged.transcript : '') || 'Appointment booked during live AI voice call';
    const createdAt = merged.createdAt ? new Date(merged.createdAt) : new Date();

    const isExpiringSignedUrl = (u = '') =>
      /storage\.googleapis\.com/i.test(u) && /(?:X-Goog-Signature|GoogleAccessId|Expires)=/i.test(u);

    const rawRecordingUrl =
      merged.recordingUrl ||
      merged.recording_url ||
      merged.recording?.url ||
      body.call?.recordingUrl ||
      body.call?.recording_url ||
      '';
    const rawAudioUrl =
      merged.audioUrl ||
      merged.audio_url ||
      body.call?.audioUrl ||
      '';
    // Never cache expiring GCS signed URLs in MongoDB when callSid is present
    const recordingUrl = callId && isExpiringSignedUrl(rawRecordingUrl) ? '' : rawRecordingUrl;
    const audioUrl = callId && isExpiringSignedUrl(rawAudioUrl) ? '' : rawAudioUrl;
    const recordingId =
      merged.recordingId ||
      merged.recording_id ||
      merged.recording?.id ||
      '';
    const recordingMimeType =
      merged.recordingMimeType ||
      merged.recording?.mimeType ||
      '';
    const callTranscript = Array.isArray(merged.transcript)
      ? merged.transcript
      : Array.isArray(body.call?.transcript)
      ? body.call.transcript
      : Array.isArray(merged.messages)
      ? merged.messages
      : [];

    // 1. If no appointment date/time was sent, treat as a post-call recording / transcript / status webhook
    if (!appointmentDate || !appointmentTime) {
      const savedCall = await saveCallLog({
        callSid: callId || undefined,
        callerName: customerName || 'Inbound Caller',
        callerPhone: rawPhone || 'Not Specified',
        scenario: 'general',
        callDurationSeconds: Number(merged.duration || merged.callDurationSeconds || body.call?.durationSeconds || 0),
        summary: merged.summary || merged.shortSummary || 'Voice call webhook event received.',
        shortSummary: merged.shortSummary || '',
        detectedIntent: merged.detectedIntent || 'Voice Call Recording / Event',
        status: ['missed', 'failed', 'initiated', 'in-progress', 'transferred'].includes(String(merged.status || '').toLowerCase())
          ? String(merged.status).toLowerCase()
          : 'completed',
        recordingUrl,
        audioUrl,
        recordingId,
        recordingMimeType,
        transcript: callTranscript,
        notes: `CallID: ${callId}. ${notes}`,
      });

      return res.status(200).json({
        success: true,
        message: 'Voice call log & recording webhook processed successfully.',
        call: savedCall,
      });
    }

    // 2. Save appointment in MongoDB using existing connection and database
    const savedAppt = await saveAppointment({
      customerName,
      customerPhone: rawPhone,
      appointmentDate,
      appointmentTime,
      appointmentStatus,
      callId,
      createdAt,
      serviceType,
      notes,
      bookedVia: 'AI Voice Call (Sneha / Telephony Webhook)',
    });

    console.log(`[Vedanco AI Webhook] SUCCESS! Appointment saved to MongoDB: ID=${savedAppt._id}, Customer=${savedAppt.customerName}, Phone=${savedAppt.customerPhone}, Date=${savedAppt.appointmentDate}, Time=${savedAppt.appointmentTime}`);

    // Exact document structure required
    const formattedDocument = {
      customerName: savedAppt.customerName,
      customerPhone: savedAppt.customerPhone,
      appointmentDate: savedAppt.appointmentDate,
      appointmentTime: savedAppt.appointmentTime,
      appointmentStatus: savedAppt.appointmentStatus || 'booked',
      callId: savedAppt.callId || '',
      createdAt: savedAppt.createdAt,
    };

    // 3. Also log the call session (and any recording/transcript) into MongoDB
    try {
      await saveCallLog({
        callSid: callId || undefined,
        callerName: savedAppt.customerName,
        callerPhone: savedAppt.customerPhone,
        scenario: 'general',
        callDurationSeconds: Number(merged.duration || merged.callDurationSeconds || 45),
        summary: merged.summary || `Live voice call completed. Appointment scheduled for ${savedAppt.appointmentDate} at ${savedAppt.appointmentTime}.`,
        detectedIntent: 'Appointment Booking',
        status: 'completed',
        qualificationStatus: 'High Intent • Appointment Booked',
        recordingUrl,
        audioUrl,
        recordingId,
        recordingMimeType,
        transcript: callTranscript,
        notes: `CallID: ${callId}. Notes: ${notes}`,
      });
    } catch (callLogErr) {
      console.warn('[Vedanco AI Webhook] Non-critical call log notice:', callLogErr.message);
    }

    // 3. Dispatch admin email notification
    try {
      sendCallBookingNotification({
        customerName: savedAppt.customerName,
        clientName: savedAppt.customerName,
        customerPhone: savedAppt.customerPhone,
        clientPhone: savedAppt.customerPhone,
        clientEmail: savedAppt.clientEmail,
        appointmentDate: savedAppt.appointmentDate,
        appointmentTime: savedAppt.appointmentTime,
        serviceType,
        notes,
      }).catch(() => {});
    } catch (mailErr) {}

    // Response formatted for various AI Voice Platforms
    return res.status(200).json({
      success: true,
      message: `Appointment successfully booked for ${savedAppt.appointmentDate} at ${savedAppt.appointmentTime}! Stored in MongoDB.`,
      result: `Appointment successfully booked for ${savedAppt.appointmentDate} at ${savedAppt.appointmentTime}!`,
      fulfillmentText: `Thank you! Your appointment has been scheduled for ${savedAppt.appointmentDate} at ${savedAppt.appointmentTime}. Sneha has saved it in our system.`,
      fulfillment_response: {
        messages: [
          {
            text: {
              text: [`Your appointment has been scheduled for ${savedAppt.appointmentDate} at ${savedAppt.appointmentTime}.`],
            },
          },
        ],
      },
      appointment: formattedDocument,
      targetEmail: NOTIFICATION_EMAIL,
    });
  } catch (err) {
    console.error('[Vedanco AI Webhook] Failed to process webhook:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to process voice webhook.',
      error: err.message,
    });
  }
};

router.post('/', handleVoiceWebhook);
router.post('/call', handleVoiceWebhook);
router.post('/appointment', handleVoiceWebhook);

module.exports = router;
