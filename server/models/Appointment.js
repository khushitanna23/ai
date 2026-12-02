const mongoose = require('mongoose');
const { getIsConnected } = require('../config/db');

/**
 * Appointment Schema for Vedanco AI Call Agent
 * Matches exact required document structure:
 * {
 *   customerName: "Rahul Patel",
 *   customerPhone: "+919876543210",
 *   appointmentDate: "2026-11-20",
 *   appointmentTime: "11:30 AM",
 *   appointmentStatus: "booked",
 *   callId: "call_123456",
 *   createdAt: "2026-11-17T10:30:00Z"
 * }
 */
const AppointmentSchema = new mongoose.Schema(
  {
    customerName: {
      type: String,
      required: [true, 'Customer name is required'],
      trim: true,
    },
    customerPhone: {
      type: String,
      required: [true, 'Customer phone number is required'],
      trim: true,
    },
    appointmentDate: {
      type: String,
      required: [true, 'Appointment date is required (YYYY-MM-DD)'],
      trim: true,
    },
    appointmentTime: {
      type: String,
      required: [true, 'Appointment time is required (e.g. 11:30 AM)'],
      trim: true,
    },
    appointmentStatus: {
      type: String,
      required: [true, 'Appointment status is required'],
      enum: [
        'booked',
        'confirmed',
        'scheduled',
        'rescheduled',
        'cancelled',
        'callback_requested',
        'Confirmed',
        'Callback Requested',
        'Callback Completed',
        'Completed',
        'Cancelled',
        'Rescheduled',
      ],
      default: 'booked',
    },
    callSid: {
      type: String,
      trim: true,
      index: true,
      sparse: true,
    },
    relatedCallSids: [{ type: String, trim: true }],
    callId: {
      type: String,
      default: '',
      trim: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },

    // Backward compatibility fields for existing dashboard and reporting workflows
    clientName: { type: String, trim: true },
    clientPhone: { type: String, trim: true },
    phone: { type: String, trim: true },
    clientEmail: { type: String, trim: true },
    customerEmail: { type: String, trim: true },
    date: { type: String },
    time: { type: String },
    timeSlot: { type: String },
    scheduledDate: { type: String },
    scheduledTime: { type: String },
    status: { type: String, default: 'scheduled' },
    bookingReference: { type: String, trim: true },
    company: { type: String, default: 'Individual / Not specified' },
    serviceType: { type: String, default: 'AI Voice Receptionist Consultation' },
    type: { type: String, default: 'Discovery Consultation' },
    timezone: { type: String, default: 'Asia/Kolkata (IST)' },
    notes: { type: String, default: '' },
    bookedVia: { type: String, default: 'AI Voice Call' },
    callbackStatus: { type: String, enum: ['', 'Pending', 'Completed'], default: '' },
    callbackCompletedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    strict: false,
  }
);

// Indexes for fast lookup and duplicate prevention
AppointmentSchema.index({ callId: 1 });
AppointmentSchema.index({ customerPhone: 1, appointmentDate: 1, appointmentTime: 1 });

let MongoAppointmentModel;
try {
  MongoAppointmentModel = mongoose.model('Appointment', AppointmentSchema);
} catch (e) {
  MongoAppointmentModel = mongoose.models.Appointment;
}

// In-memory fallback store
let memoryAppointments = [];

/**
 * Validate and format phone number
 * Prefers confirmed contact number, falls back to caller provider number
 */
const formatPhoneNumber = (phone) => {
  if (!phone) return '';
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length === 10) {
    return `+91${digits}`;
  } else if (digits.length === 12 && digits.startsWith('91')) {
    return `+${digits}`;
  }
  return String(phone).trim();
};

/**
 * Automatically save successful phone call appointment into MongoDB
 */
const saveAppointment = async (data = {}) => {
  try {
    // 1. Resolve & normalize Customer Name
    let customerName = (
      data.customerName ||
      data.customer_name ||
      data.clientName ||
      data.client_name ||
      data.callerName ||
      data.caller_name ||
      data.fullName ||
      data.full_name ||
      data.contactName ||
      data.contact_name ||
      data.first_name ||
      data.name ||
      ''
    ).trim();

    // 2. Resolve Customer Phone (Use confirmed contact number if customer provides one, else call provider number)
    const rawPhone =
      data.confirmedContactNumber ||
      data.confirmedPhone ||
      data.confirmed_number ||
      data.contactNumber ||
      data.contact_number ||
      data.customerPhone ||
      data.customer_phone ||
      data.clientPhone ||
      data.client_phone ||
      data.phone ||
      data.callerPhone ||
      data.caller_phone ||
      data.customer_number ||
      data.from ||
      data.userPhone ||
      '';
    const customerPhone = formatPhoneNumber(rawPhone);

    if (!customerName && customerPhone) {
      customerName = `Caller (${customerPhone})`;
    }

    // 3. Resolve Appointment Date & Time
    let appointmentDate = (
      data.appointmentDate ||
      data.appointment_date ||
      data.date ||
      data.scheduledDate ||
      data.scheduled_date ||
      data.preferredDate ||
      data.preferred_date ||
      data.slot_date ||
      data.booking_date ||
      data['date-time'] ||
      data.datetime ||
      data.dateTime ||
      data.date_time ||
      ''
    ).trim();

    let appointmentTime = (
      data.appointmentTime ||
      data.appointment_time ||
      data.time ||
      data.timeSlot ||
      data.time_slot ||
      data.scheduledTime ||
      data.scheduled_time ||
      data.preferredTime ||
      data.preferred_time ||
      data.slot_time ||
      data.booking_time ||
      ''
    ).trim();

    // If combined ISO datetime provided (e.g. 2026-11-20T11:30:00Z)
    if (appointmentDate && (appointmentDate.includes('T') || appointmentDate.includes(' '))) {
      const parts = appointmentDate.split(/[T ]/);
      if (!appointmentTime && parts[1]) {
        appointmentTime = parts[1].slice(0, 5);
      }
      appointmentDate = parts[0];
    }

    // Relative date handling
    const now = new Date();
    if (appointmentDate.toLowerCase() === 'today') {
      appointmentDate = now.toISOString().split('T')[0];
    } else if (appointmentDate.toLowerCase() === 'tomorrow') {
      const tomorrow = new Date(now.getTime() + 86400000);
      appointmentDate = tomorrow.toISOString().split('T')[0];
    }

    // 4. Resolve Status
    const rawStatus = (data.appointmentStatus || data.status || 'booked').toLowerCase();

    // Validation: Do not save incomplete or unsuccessful bookings
    const unsuccessfulStatuses = ['failed', 'cancelled', 'canceled', 'missed', 'incomplete', 'unsuccessful', 'in-progress'];
    if (unsuccessfulStatuses.includes(rawStatus)) {
      const err = new Error(`Booking is incomplete or unsuccessful (status: ${rawStatus}). Not saved.`);
      err.statusCode = 400;
      throw err;
    }

    const appointmentStatus = ['confirmed', 'scheduled'].includes(rawStatus) ? rawStatus : 'booked';

    // 5. Validation: Required fields check
    const missingFields = [];
    if (!customerName) missingFields.push('customerName');
    if (!customerPhone || customerPhone.replace(/\D/g, '').length < 10) missingFields.push('customerPhone');
    if (!appointmentDate) missingFields.push('appointmentDate');
    if (!appointmentTime) missingFields.push('appointmentTime');

    if (missingFields.length > 0) {
      const err = new Error(`Validation failed: Required appointment fields missing (${missingFields.join(', ')})`);
      err.statusCode = 400;
      throw err;
    }

    // 6. Resolve Call ID
    const callId = String(
      data.callId ||
      data.call_id ||
      data.reference ||
      data.callReference ||
      ''
    ).trim();

    const createdAt = data.createdAt ? new Date(data.createdAt) : new Date();

    // 7. Prevent duplicate records for the same booking
    if (getIsConnected() && MongoAppointmentModel) {
      // Check 7a: Duplicate check by callId (if provided)
      if (callId) {
        const existingByCallId = await MongoAppointmentModel.findOne({ callId });
        if (existingByCallId) {
          console.log(`[Vedanco AI] Duplicate booking prevented for callId: ${callId}. Existing document returned.`);
          return existingByCallId;
        }
      }

      // Check 7b: Duplicate check by same customer phone, date, and time
      const existingBySlot = await MongoAppointmentModel.findOne({
        customerPhone,
        appointmentDate,
        appointmentTime,
      });
      if (existingBySlot) {
        console.log(`[Vedanco AI] Duplicate booking prevented for slot (${customerPhone} on ${appointmentDate} at ${appointmentTime}). Existing document returned.`);
        return existingBySlot;
      }
    } else {
      // In-memory duplicate check
      const memDup = memoryAppointments.find(
        (a) =>
          (callId && a.callId === callId) ||
          (a.customerPhone === customerPhone && a.appointmentDate === appointmentDate && a.appointmentTime === appointmentTime)
      );
      if (memDup) {
        return memDup;
      }
    }

    // 8. Construct MongoDB document
    const refCode = data.bookingReference || 'VED-' + Math.random().toString(36).substring(2, 8).toUpperCase();
    const cleanDigits = customerPhone.replace(/\D/g, '');
    const email = data.customerEmail || data.clientEmail || data.email || `${cleanDigits}@vedanco.ai`;

    const appointmentDocument = {
      // Core required fields matching specification
      customerName,
      customerPhone,
      appointmentDate,
      appointmentTime,
      appointmentStatus,
      callId,
      createdAt,

      // Compatibility fields for existing application workflows
      clientName: customerName,
      callerName: customerName,
      clientPhone: customerPhone,
      callerPhone: customerPhone,
      clientEmail: email,
      customerEmail: email,
      date: appointmentDate,
      scheduledDate: appointmentDate,
      timeSlot: appointmentTime,
      scheduledTime: appointmentTime,
      status: appointmentStatus,
      bookingReference: refCode,
      company: data.company || 'Individual / Not specified',
      serviceType: data.serviceType || 'AI Voice Receptionist Consultation',
      notes: data.notes || '',
      bookedVia: data.bookedVia || 'AI Voice Call',
    };

    // 9. Save into existing MongoDB database
    if (getIsConnected() && MongoAppointmentModel) {
      const appt = new MongoAppointmentModel(appointmentDocument);
      const savedDoc = await appt.save();
      console.log(`[Vedanco AI] Successfully saved appointment in MongoDB: ID=${savedDoc._id}, Customer=${customerName}, Phone=${customerPhone}, Date=${appointmentDate}, Time=${appointmentTime}`);
      return savedDoc;
    } else {
      const appt = {
        _id: 'appt_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9),
        ...appointmentDocument,
        updatedAt: new Date(),
      };
      memoryAppointments.unshift(appt);
      return appt;
    }
  } catch (error) {
    console.error('[Vedanco AI] Database error saving appointment:', error.message);
    throw error;
  }
};

const getAppointments = async (filter = {}) => {
  if (getIsConnected() && MongoAppointmentModel) {
    const query = {};
    if (filter.status) {
      query.$or = [{ appointmentStatus: filter.status }, { status: filter.status }];
    }
    if (filter.date) {
      query.$or = [{ appointmentDate: filter.date }, { date: filter.date }, { scheduledDate: filter.date }];
    }
    if (filter.search) {
      const regex = new RegExp(filter.search, 'i');
      query.$or = [
        { customerName: regex },
        { clientName: regex },
        { customerPhone: regex },
        { clientPhone: regex },
        { callId: regex },
        { bookingReference: regex },
      ];
    }
    return await MongoAppointmentModel.find(query).sort({ createdAt: -1 });
  } else {
    let results = [...memoryAppointments];
    if (filter.status) {
      results = results.filter((a) => a.appointmentStatus === filter.status || a.status === filter.status);
    }
    if (filter.date) {
      results = results.filter((a) => a.appointmentDate === filter.date || a.date === filter.date);
    }
    if (filter.search) {
      const q = filter.search.toLowerCase();
      results = results.filter(
        (a) =>
          (a.customerName && a.customerName.toLowerCase().includes(q)) ||
          (a.customerPhone && a.customerPhone.includes(q)) ||
          (a.callId && a.callId.toLowerCase().includes(q))
      );
    }
    return results;
  }
};

const getAppointmentById = async (id) => {
  if (getIsConnected() && MongoAppointmentModel) {
    return await MongoAppointmentModel.findById(id);
  } else {
    return memoryAppointments.find((a) => String(a._id) === String(id)) || null;
  }
};

const updateAppointment = async (id, updateData) => {
  if (getIsConnected() && MongoAppointmentModel) {
    return await MongoAppointmentModel.findByIdAndUpdate(id, updateData, { new: true, runValidators: true });
  } else {
    const index = memoryAppointments.findIndex((a) => String(a._id) === String(id));
    if (index === -1) return null;
    memoryAppointments[index] = {
      ...memoryAppointments[index],
      ...updateData,
      updatedAt: new Date(),
    };
    return memoryAppointments[index];
  }
};

const deleteAppointment = async (id) => {
  if (getIsConnected() && MongoAppointmentModel) {
    const res = await MongoAppointmentModel.findByIdAndDelete(id);
    return !!res;
  } else {
    const initialLen = memoryAppointments.length;
    memoryAppointments = memoryAppointments.filter((a) => String(a._id) !== String(id));
    return memoryAppointments.length < initialLen;
  }
};

const GENERIC_CALLER_NAMES = new Set([
  '',
  'demo caller',
  'inbound caller',
  'caller',
  'customer',
  'phone caller',
  'unknown',
]);

const getLast10Digits = (phone = '') => {
  const digits = String(phone).replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
};

const isGenericCallerName = (name = '') => {
  const lower = String(name).trim().toLowerCase();
  return GENERIC_CALLER_NAMES.has(lower) || lower.startsWith('caller (');
};

const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Sync extracted post-call appointment action into MongoDB Appointment collection (single source of truth).
 * Prevents duplicate records by callSid.
 */
const syncAppointmentFromCall = async ({
  callSid,
  action,
  customerName,
  phone,
  date,
  time,
  notes = '',
}) => {
  const normalizedAction = String(action || 'NONE').toUpperCase().trim();
  if (!normalizedAction || normalizedAction === 'NONE') {
    return null;
  }

  const cleanSid = String(callSid || '').trim();
  const formattedPhone = formatPhoneNumber(phone) || String(phone || '').trim() || 'Not Specified';
  const digits10 = getLast10Digits(formattedPhone);
  const resolvedName =
    String(customerName || '').trim() ||
    (formattedPhone !== 'Not Specified' ? `Caller (${formattedPhone})` : 'Inbound Caller');
  const resolvedDate = String(date || '').trim() || 'Not Specified';
  const resolvedTime = String(time || '').trim() || 'Not Specified';
  const resolvedNotes = String(notes || '').trim();

  const useMongo = getIsConnected() && MongoAppointmentModel;

  const findByCallSid = async () => {
    if (!cleanSid) return null;
    if (useMongo) {
      return await MongoAppointmentModel.findOne({
        $or: [{ callSid: cleanSid }, { callId: cleanSid }, { relatedCallSids: cleanSid }],
      });
    }
    return (
      memoryAppointments.find(
        (a) =>
          a.callSid === cleanSid ||
          a.callId === cleanSid ||
          (Array.isArray(a.relatedCallSids) && a.relatedCallSids.includes(cleanSid))
      ) || null
    );
  };

  const findActiveAppointment = async () => {
    const cancelledValues = ['Cancelled', 'cancelled', 'canceled'];
    if (useMongo) {
      const matchClauses = [];
      if (digits10.length >= 10) {
        const phoneRegex = new RegExp(`${escapeRegex(digits10)}$`);
        matchClauses.push({ phone: phoneRegex }, { customerPhone: phoneRegex }, { clientPhone: phoneRegex });
      } else if (formattedPhone && formattedPhone !== 'Not Specified') {
        matchClauses.push(
          { phone: formattedPhone },
          { customerPhone: formattedPhone },
          { clientPhone: formattedPhone }
        );
      }

      if (!isGenericCallerName(resolvedName)) {
        const nameRegex = new RegExp(`^${escapeRegex(resolvedName)}$`, 'i');
        matchClauses.push({ customerName: nameRegex }, { clientName: nameRegex });
      }

      if (matchClauses.length === 0) return null;

      return await MongoAppointmentModel.findOne({
        $and: [
          { $or: matchClauses },
          { status: { $nin: cancelledValues } },
          { appointmentStatus: { $nin: cancelledValues } },
        ],
      }).sort({ createdAt: -1 });
    }

    return (
      memoryAppointments.find((a) => {
        const isCancelled =
          cancelledValues.includes(a.status) || cancelledValues.includes(a.appointmentStatus);
        if (isCancelled) return false;

        const apptDigits = getLast10Digits(a.phone || a.customerPhone || a.clientPhone || '');
        const phoneMatch = digits10.length >= 10 && apptDigits === digits10;
        const nameMatch =
          !isGenericCallerName(resolvedName) &&
          [a.customerName, a.clientName].some(
            (n) => n && n.trim().toLowerCase() === resolvedName.toLowerCase()
          );
        return phoneMatch || nameMatch;
      }) || null
    );
  };

  const buildNewDocument = (targetStatus) => {
    const cleanDigits = formattedPhone.replace(/\D/g, '');
    const email = cleanDigits ? `${cleanDigits}@vedanco.ai` : 'caller@vedanco.ai';
    return {
      callSid: cleanSid || undefined,
      callId: cleanSid,
      relatedCallSids: cleanSid ? [cleanSid] : [],
      customerName: resolvedName,
      clientName: resolvedName,
      callerName: resolvedName,
      phone: formattedPhone,
      customerPhone: formattedPhone,
      clientPhone: formattedPhone,
      callerPhone: formattedPhone,
      clientEmail: email,
      customerEmail: email,
      date: resolvedDate,
      appointmentDate: resolvedDate,
      scheduledDate: resolvedDate,
      time: resolvedTime,
      appointmentTime: resolvedTime,
      scheduledTime: resolvedTime,
      timeSlot: resolvedTime,
      status: targetStatus,
      appointmentStatus: targetStatus,
      bookingReference: 'VED-' + Math.random().toString(36).substring(2, 8).toUpperCase(),
      serviceType:
        normalizedAction === 'CALLBACK_REQUESTED'
          ? 'Callback Request'
          : 'AI Voice Receptionist Consultation',
      notes: resolvedNotes,
      bookedVia: 'Neura Call AI Post-Call Sync',
      callbackStatus: normalizedAction === 'CALLBACK_REQUESTED' ? 'Pending' : '',
    };
  };

  const persistUpdate = async (existing, updates) => {
    const nextSids = new Set(Array.isArray(existing.relatedCallSids) ? existing.relatedCallSids : []);
    if (cleanSid) nextSids.add(cleanSid);
    const mergedUpdates = {
      ...updates,
      relatedCallSids: Array.from(nextSids),
      callSid: existing.callSid || cleanSid || undefined,
      callId: existing.callId || cleanSid || '',
    };

    if (useMongo) {
      return await MongoAppointmentModel.findByIdAndUpdate(
        existing._id,
        { $set: mergedUpdates },
        { new: true, runValidators: true }
      );
    }
    const idx = memoryAppointments.findIndex((a) => String(a._id) === String(existing._id));
    if (idx === -1) return null;
    memoryAppointments[idx] = {
      ...memoryAppointments[idx],
      ...mergedUpdates,
      updatedAt: new Date(),
    };
    return memoryAppointments[idx];
  };

  const persistCreate = async (docData) => {
    if (useMongo) {
      const appt = new MongoAppointmentModel(docData);
      return await appt.save();
    }
    const appt = {
      _id: 'appt_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9),
      ...docData,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    memoryAppointments.unshift(appt);
    return appt;
  };

  // 1. Prevent duplicates if this callSid was already synced
  const existingBySid = await findByCallSid();

  if (normalizedAction === 'BOOKED' || normalizedAction === 'CALLBACK_REQUESTED') {
    const targetStatus = normalizedAction === 'CALLBACK_REQUESTED' ? 'Callback Requested' : 'Confirmed';
    if (existingBySid) {
      return await persistUpdate(existingBySid, {
        customerName: resolvedName,
        clientName: resolvedName,
        phone: formattedPhone,
        customerPhone: formattedPhone,
        clientPhone: formattedPhone,
        date: resolvedDate,
        appointmentDate: resolvedDate,
        scheduledDate: resolvedDate,
        time: resolvedTime,
        appointmentTime: resolvedTime,
        scheduledTime: resolvedTime,
        timeSlot: resolvedTime,
        status: targetStatus,
        appointmentStatus: targetStatus,
        notes: resolvedNotes || existingBySid.notes || '',
      });
    }
    return await persistCreate(buildNewDocument(targetStatus));
  }

  if (normalizedAction === 'CANCELLED') {
    if (existingBySid) {
      return await persistUpdate(existingBySid, {
        status: 'Cancelled',
        appointmentStatus: 'Cancelled',
        notes: resolvedNotes || existingBySid.notes || '',
      });
    }
    const active = await findActiveAppointment();
    if (active) {
      const combinedNotes =
        resolvedNotes && active.notes && !active.notes.includes(resolvedNotes)
          ? `${active.notes} | Cancelled: ${resolvedNotes}`
          : resolvedNotes || active.notes || '';
      return await persistUpdate(active, {
        status: 'Cancelled',
        appointmentStatus: 'Cancelled',
        notes: combinedNotes,
      });
    }
    return await persistCreate(buildNewDocument('Cancelled'));
  }

  if (normalizedAction === 'RESCHEDULED') {
    if (existingBySid) {
      return await persistUpdate(existingBySid, {
        date: resolvedDate,
        appointmentDate: resolvedDate,
        scheduledDate: resolvedDate,
        time: resolvedTime,
        appointmentTime: resolvedTime,
        scheduledTime: resolvedTime,
        timeSlot: resolvedTime,
        status: 'Rescheduled',
        appointmentStatus: 'Rescheduled',
        notes: resolvedNotes || existingBySid.notes || '',
      });
    }
    const active = await findActiveAppointment();
    if (active) {
      const combinedNotes =
        resolvedNotes && active.notes && !active.notes.includes(resolvedNotes)
          ? `${active.notes} | Rescheduled: ${resolvedNotes}`
          : resolvedNotes || active.notes || '';
      return await persistUpdate(active, {
        date: resolvedDate !== 'Not Specified' ? resolvedDate : active.appointmentDate,
        appointmentDate: resolvedDate !== 'Not Specified' ? resolvedDate : active.appointmentDate,
        scheduledDate: resolvedDate !== 'Not Specified' ? resolvedDate : active.appointmentDate,
        time: resolvedTime !== 'Not Specified' ? resolvedTime : active.appointmentTime,
        appointmentTime: resolvedTime !== 'Not Specified' ? resolvedTime : active.appointmentTime,
        scheduledTime: resolvedTime !== 'Not Specified' ? resolvedTime : active.appointmentTime,
        timeSlot: resolvedTime !== 'Not Specified' ? resolvedTime : active.appointmentTime,
        status: 'Rescheduled',
        appointmentStatus: 'Rescheduled',
        notes: combinedNotes,
      });
    }
    return await persistCreate(buildNewDocument('Rescheduled'));
  }

  return null;
};

module.exports = {
  MongoAppointmentModel,
  saveAppointment,
  syncAppointmentFromCall,
  getAppointments,
  getAppointmentById,
  updateAppointment,
  deleteAppointment,
  formatPhoneNumber,
};
