const express = require('express');
const router = express.Router();
const {
  saveAppointment,
  getAppointments,
  getAppointmentById,
  updateAppointment,
  deleteAppointment,
} = require('../models/Appointment');
const { sendCallBookingNotification, NOTIFICATION_EMAIL } = require('../services/emailService');

// Helper to parse date/time & caller details from various telephony & webhook formats
const parseDateTimePayload = (body = {}) => {
  // Check nested containers (Dialflow, Retell, Vapi, Bland, or custom webhook)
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

  // 1. Resolve Phone: Confirmed number from customer takes precedence, then call provider number
  const confirmedPhone =
    merged.confirmedContactNumber ||
    merged.confirmedPhone ||
    merged.contactNumber ||
    merged.customerPhone ||
    merged.clientPhone ||
    merged.phone ||
    '';

  const providerPhone =
    merged.callerPhone ||
    merged.caller_phone ||
    merged.customer_number ||
    merged.from ||
    merged.userPhone ||
    body.call?.customer?.number ||
    '';

  const rawPhone = confirmedPhone || providerPhone;

  // 2. Resolve Customer Name
  const customerName = (
    merged.customerName ||
    merged.customer_name ||
    merged.clientName ||
    merged.callerName ||
    merged.caller_name ||
    merged.name ||
    ''
  ).trim();

  // 3. Resolve Date & Time
  let appointmentDate = (
    merged.appointmentDate ||
    merged.date ||
    merged.scheduledDate ||
    merged.preferredDate ||
    merged.slot_date ||
    merged['date-time'] ||
    merged.datetime ||
    merged.dateTime ||
    merged.date_time ||
    ''
  ).trim();

  let appointmentTime = (
    merged.appointmentTime ||
    merged.time ||
    merged.timeSlot ||
    merged.scheduledTime ||
    merged.preferredTime ||
    merged.slot_time ||
    ''
  ).trim();

  // If appointmentDate contains a combined ISO or datetime (e.g. 2026-11-20T14:00:00Z)
  if (appointmentDate && (appointmentDate.includes('T') || appointmentDate.includes(' '))) {
    const parts = appointmentDate.split(/[T ]/);
    if (!appointmentTime && parts[1]) {
      appointmentTime = parts[1].slice(0, 5);
    }
    appointmentDate = parts[0];
  }

  // Handle relative dates
  const now = new Date();
  if (appointmentDate.toLowerCase() === 'today') {
    appointmentDate = now.toISOString().split('T')[0];
  } else if (appointmentDate.toLowerCase() === 'tomorrow') {
    const tomorrow = new Date(now.getTime() + 86400000);
    appointmentDate = tomorrow.toISOString().split('T')[0];
  }

  // Format simple time like "3pm", "3:00pm", "14:00", "11:30 AM"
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

  // 4. Resolve Status
  const appointmentStatus = merged.appointmentStatus || merged.status || 'booked';

  // 5. Resolve Call ID
  const callId = String(
    merged.callId ||
    merged.call_id ||
    merged.reference ||
    body.reference ||
    ''
  ).trim();

  const createdAt = merged.createdAt ? new Date(merged.createdAt) : new Date();

  return {
    customerName,
    customerPhone: rawPhone,
    appointmentDate,
    appointmentTime,
    appointmentStatus,
    callId,
    createdAt,
    email: merged.customerEmail || merged.clientEmail || merged.email,
    company: merged.company,
    serviceType: merged.serviceType || merged.industry || 'AI Voice Receptionist Consultation',
    notes: merged.notes || merged.summary || merged.transcript || '',
    bookedVia: merged.bookedVia || 'AI Voice Call',
  };
};

// Common booking handler logic
const handleCreateAppointment = async (req, res) => {
  try {
    const parsed = parseDateTimePayload(req.body);

    // Save into MongoDB with strict validation and duplicate prevention
    const savedAppt = await saveAppointment({
      customerName: parsed.customerName,
      customerPhone: parsed.customerPhone,
      appointmentDate: parsed.appointmentDate,
      appointmentTime: parsed.appointmentTime,
      appointmentStatus: parsed.appointmentStatus,
      callId: parsed.callId,
      createdAt: parsed.createdAt,
      customerEmail: parsed.email,
      company: parsed.company,
      serviceType: parsed.serviceType,
      notes: parsed.notes,
      bookedVia: parsed.bookedVia,
    });

    console.log(`[Vedanco AI] Appointment booked in MongoDB: Customer="${savedAppt.customerName}", Phone="${savedAppt.customerPhone}", Date="${savedAppt.appointmentDate}", Time="${savedAppt.appointmentTime}", Status="${savedAppt.appointmentStatus}", CallID="${savedAppt.callId}"`);

    // Non-blocking email notification to admin
    try {
      sendCallBookingNotification({
        customerName: savedAppt.customerName,
        clientName: savedAppt.customerName,
        customerPhone: savedAppt.customerPhone,
        clientPhone: savedAppt.customerPhone,
        clientEmail: savedAppt.clientEmail,
        appointmentDate: savedAppt.appointmentDate,
        appointmentTime: savedAppt.appointmentTime,
        serviceType: savedAppt.serviceType,
        industry: savedAppt.serviceType,
        notes: savedAppt.notes,
      }).catch(() => {});
    } catch (mailErr) {}

    // Formatted exact document structure
    const formattedDocument = {
      customerName: savedAppt.customerName,
      customerPhone: savedAppt.customerPhone,
      appointmentDate: savedAppt.appointmentDate,
      appointmentTime: savedAppt.appointmentTime,
      appointmentStatus: savedAppt.appointmentStatus || 'booked',
      callId: savedAppt.callId || '',
      createdAt: savedAppt.createdAt,
    };

    return res.status(201).json({
      success: true,
      message: `Appointment successfully saved to MongoDB for ${savedAppt.customerName} on ${savedAppt.appointmentDate} at ${savedAppt.appointmentTime}.`,
      result: `Appointment scheduled for ${savedAppt.appointmentDate} at ${savedAppt.appointmentTime}`,
      fulfillmentText: `Thank you ${savedAppt.customerName}! Your appointment is confirmed for ${savedAppt.appointmentDate} at ${savedAppt.appointmentTime}.`,
      appointment: formattedDocument,
    });
  } catch (error) {
    const statusCode = error.statusCode || 400;
    console.error('[Vedanco AI] Appointment booking error:', error.message);
    return res.status(statusCode).json({
      success: false,
      message: error.message || 'Error booking appointment.',
    });
  }
};

// POST /api/appointments - Book a new demo call / appointment
router.post('/', handleCreateAppointment);

// POST /api/appointments/webhook - Direct webhook endpoint for telephony AI agents (Dialflow / Neura-call)
router.post('/webhook', handleCreateAppointment);

// POST /api/appointments/book-from-call - Dedicated endpoint for in-call appointment bookings
router.post('/book-from-call', handleCreateAppointment);

// GET /api/appointments - List appointments with optional filters
router.get('/', async (req, res) => {
  try {
    const { status, date, search } = req.query;
    const appointments = await getAppointments({ status, date, search });
    return res.json({
      success: true,
      count: appointments.length,
      appointments,
    });
  } catch (error) {
    console.error('[Vedanco AI] Error fetching appointments:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch appointments.',
    });
  }
});

// GET /api/appointments/:id - Single appointment detail
router.get('/:id', async (req, res) => {
  try {
    const appt = await getAppointmentById(req.params.id);
    if (!appt) {
      return res.status(404).json({
        success: false,
        message: `Appointment not found with id: ${req.params.id}`,
      });
    }
    return res.json({
      success: true,
      appointment: appt,
    });
  } catch (error) {
    console.error('[Vedanco AI] Error fetching appointment by id:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch appointment details.',
    });
  }
});

// PATCH /api/appointments/:id - Update status or reschedule
router.patch('/:id', async (req, res) => {
  try {
    const updated = await updateAppointment(req.params.id, req.body);
    if (!updated) {
      return res.status(404).json({
        success: false,
        message: `Appointment not found with id: ${req.params.id}`,
      });
    }
    return res.json({
      success: true,
      message: 'Appointment updated successfully.',
      appointment: updated,
    });
  } catch (error) {
    console.error('[Vedanco AI] Error updating appointment:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update appointment.',
    });
  }
});

// DELETE /api/appointments/:id - Cancel/delete appointment
router.delete('/:id', async (req, res) => {
  try {
    const deleted = await deleteAppointment(req.params.id);
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: `Appointment not found with id: ${req.params.id}`,
      });
    }
    return res.json({
      success: true,
      message: 'Appointment deleted successfully.',
    });
  } catch (error) {
    console.error('[Vedanco AI] Error deleting appointment:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete appointment.',
    });
  }
});

module.exports = router;
