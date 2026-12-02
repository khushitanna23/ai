const mongoose = require('mongoose');
const { getIsConnected } = require('../config/db');

const TranscriptItemSchema = new mongoose.Schema(
  {
    sender: {
      type: String,
      enum: ['user', 'ai', 'system'],
      required: true,
    },
    name: {
      type: String,
      default: 'Caller',
    },
    text: {
      type: String,
      required: true,
    },
    timestamp: {
      type: String,
      default: () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  },
  { _id: false }
);

const CallLogSchema = new mongoose.Schema(
  {
    callSid: {
      type: String,
      trim: true,
      index: true,
      sparse: true,
    },
    callerName: {
      type: String,
      default: 'Inbound Caller',
      trim: true,
    },
    callerPhone: {
      type: String,
      default: 'Not Specified',
      trim: true,
    },
    language: {
      type: String,
      default: 'hindi',
      trim: true,
    },
    scenario: {
      type: String,
      default: 'general',
      trim: true,
    },
    callDurationSeconds: {
      type: Number,
      default: 0,
      min: 0,
    },
    transcript: [TranscriptItemSchema],
    shortSummary: {
      type: String,
      default: '',
    },
    summary: {
      type: String,
      default: 'AI receptionist handled inbound inquiry, provided answers, and qualified the lead.',
    },
    detectedIntent: {
      type: String,
      default: 'General Inquiry',
    },
    status: {
      type: String,
      enum: ['initiated', 'ringing', 'queued', 'in-progress', 'completed', 'transferred', 'missed', 'failed'],
      default: 'initiated',
    },
    qualificationStatus: {
      type: String,
      default: 'Qualified & Verified',
    },
    transferredTo: {
      type: String,
      default: null,
    },
    endReason: {
      type: String,
      default: '',
    },
    recordingUrl: {
      type: String,
      default: '',
    },
    audioUrl: {
      type: String,
      default: '',
    },
    recordingPath: {
      type: String,
      default: '',
    },
    recordingId: {
      type: String,
      default: '',
    },
    recordingDurationSeconds: {
      type: Number,
      default: null,
    },
    recordingMimeType: {
      type: String,
      default: '',
    },
    syncedAt: {
      type: Date,
      default: null,
    },
    notes: {
      type: String,
      default: '',
    },
    callbackStatus: {
      type: String,
      enum: ['', 'Pending', 'Completed'],
      default: '',
    },
    callbackCompletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

let MongoCallLogModel;
try {
  MongoCallLogModel = mongoose.model('CallLog', CallLogSchema);
} catch (e) {
  MongoCallLogModel = mongoose.models.CallLog;
}

// In-memory fallback call logs
let memoryCallLogs = [
  {
    _id: 'call_sample_1',
    callerName: 'David Miller',
    callerPhone: '+1 (415) 890-1234',
    scenario: 'dental',
    callDurationSeconds: 84,
    transcript: [
      { sender: 'ai', name: 'Downtown Dental AI', text: 'Hi! Thanks for calling Downtown Dental Care. How can I help you today?', timestamp: '10:14 AM' },
      { sender: 'user', name: 'David Miller', text: 'Hi, I cracked a molar this morning and I am in severe pain. Can someone see me today?', timestamp: '10:14 AM' },
      { sender: 'ai', name: 'Downtown Dental AI', text: 'For dental emergencies involving severe pain or trauma, I prioritize the caller, collect symptom details, and immediately attempt an intelligent call transfer to your on-call dentist or triage desk.', timestamp: '10:15 AM' },
    ],
    summary: 'Emergency dental call regarding cracked molar and sharp pain. Call prioritized and transferred to on-call triage desk.',
    detectedIntent: 'Emergency Dental Assistance',
    status: 'transferred',
    qualificationStatus: 'Emergency • High Priority',
    transferredTo: '+1 (415) 890-9999 (Dr. Triage Desk)',
    createdAt: new Date(Date.now() - 3 * 3600000),
    updatedAt: new Date(Date.now() - 3 * 3600000),
  },
  {
    _id: 'call_sample_2',
    callerName: 'Elena Rostova',
    callerPhone: '+1 (305) 777-3321',
    scenario: 'realestate',
    callDurationSeconds: 110,
    transcript: [
      { sender: 'ai', name: 'Premier Realty AI', text: 'Hi! Thanks for calling Premier Realty Group. Are you inquiring about buying, selling, or a specific property listing?', timestamp: '02:30 PM' },
      { sender: 'user', name: 'Elena Rostova', text: 'I would like to schedule a private tour for the 4-bedroom villa on Ocean Drive this Saturday.', timestamp: '02:31 PM' },
      { sender: 'ai', name: 'Premier Realty AI', text: 'I can answer questions regarding approved property specifications and collect the prospect contact information to schedule a guided or private tour.', timestamp: '02:31 PM' },
    ],
    summary: 'Prospect interested in touring 4-bedroom oceanfront listing on Saturday. Pre-qualification questions answered and appointment requested.',
    detectedIntent: 'Property Tour Scheduling',
    status: 'completed',
    qualificationStatus: 'Pre-Qualified Buyer ($1.5M+)',
    transferredTo: null,
    createdAt: new Date(Date.now() - 5 * 3600000),
    updatedAt: new Date(Date.now() - 5 * 3600000),
  },
];

const saveCallLog = async (data) => {
  const payload = { ...data };
  if (!payload.callSid) {
    delete payload.callSid;
  }

  if (getIsConnected() && MongoCallLogModel) {
    if (payload.callSid) {
      const existing = await MongoCallLogModel.findOne({ callSid: payload.callSid });
      if (existing) {
        Object.assign(existing, payload);
        return await existing.save();
      }
    }
    const call = new MongoCallLogModel(payload);
    return await call.save();
  } else {
    if (payload.callSid) {
      const existingIndex = memoryCallLogs.findIndex((c) => c.callSid === payload.callSid);
      if (existingIndex !== -1) {
        memoryCallLogs[existingIndex] = {
          ...memoryCallLogs[existingIndex],
          ...payload,
          updatedAt: new Date(),
        };
        return memoryCallLogs[existingIndex];
      }
    }
    const call = {
      _id: 'call_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9),
      ...payload,
      callerName: payload.callerName || 'Inbound Caller',
      callerPhone: payload.callerPhone || 'Not Specified',
      language: payload.language || 'hindi',
      scenario: payload.scenario || 'general',
      callDurationSeconds: payload.callDurationSeconds ?? 0,
      transcript: payload.transcript || [],
      shortSummary: payload.shortSummary || '',
      summary: payload.summary || 'AI receptionist handled inbound inquiry.',
      detectedIntent: payload.detectedIntent || 'General Inquiry',
      status: payload.status || 'initiated',
      qualificationStatus: payload.qualificationStatus || 'Qualified & Verified',
      transferredTo: payload.transferredTo || null,
      endReason: payload.endReason || '',
      syncedAt: payload.syncedAt || null,
      notes: payload.notes || '',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    memoryCallLogs.unshift(call);
    return call;
  }
};

const getCallLogs = async (filter = {}) => {
  if (getIsConnected() && MongoCallLogModel) {
    const query = {};
    if (filter.scenario) query.scenario = filter.scenario;
    if (filter.status) query.status = filter.status;
    if (filter.callSid) query.callSid = filter.callSid;
    if (filter.search) {
      const regex = new RegExp(filter.search, 'i');
      query.$or = [
        { callerName: regex },
        { callerPhone: regex },
        { callSid: regex },
        { detectedIntent: regex },
        { summary: regex },
      ];
    }
    const limit = parseInt(filter.limit) || 50;
    return await MongoCallLogModel.find(query).sort({ createdAt: -1 }).limit(limit);
  } else {
    let results = [...memoryCallLogs];
    if (filter.scenario) {
      results = results.filter((c) => c.scenario === filter.scenario);
    }
    if (filter.status) {
      results = results.filter((c) => c.status === filter.status);
    }
    if (filter.callSid) {
      results = results.filter((c) => c.callSid === filter.callSid);
    }
    if (filter.search) {
      const q = filter.search.toLowerCase();
      results = results.filter(
        (c) =>
          (c.callerName && c.callerName.toLowerCase().includes(q)) ||
          (c.callerPhone && c.callerPhone.includes(q)) ||
          (c.callSid && c.callSid.toLowerCase().includes(q)) ||
          (c.detectedIntent && c.detectedIntent.toLowerCase().includes(q)) ||
          (c.summary && c.summary.toLowerCase().includes(q))
      );
    }
    const limit = parseInt(filter.limit) || 50;
    return results.slice(0, limit);
  }
};

const getCallById = async (id) => {
  if (getIsConnected() && MongoCallLogModel) {
    if (mongoose.Types.ObjectId.isValid(id)) {
      const byId = await MongoCallLogModel.findById(id);
      if (byId) return byId;
    }
    return await MongoCallLogModel.findOne({ callSid: id });
  } else {
    return memoryCallLogs.find((c) => String(c._id) === String(id) || c.callSid === id) || null;
  }
};

const getCallBySid = async (callSid) => {
  if (!callSid) return null;
  if (getIsConnected() && MongoCallLogModel) {
    return await MongoCallLogModel.findOne({ callSid: String(callSid).trim() });
  } else {
    return memoryCallLogs.find((c) => c.callSid === String(callSid).trim()) || null;
  }
};

const updateCallLogBySid = async (callSid, updateData = {}) => {
  if (!callSid) return null;
  const cleanSid = String(callSid).trim();
  if (getIsConnected() && MongoCallLogModel) {
    return await MongoCallLogModel.findOneAndUpdate(
      { callSid: cleanSid },
      { $set: updateData },
      { new: true, runValidators: true }
    );
  } else {
    const index = memoryCallLogs.findIndex((c) => c.callSid === cleanSid);
    if (index === -1) return null;
    memoryCallLogs[index] = {
      ...memoryCallLogs[index],
      ...updateData,
      updatedAt: new Date(),
    };
    return memoryCallLogs[index];
  }
};

const updateCallLogById = async (id, updateData = {}) => {
  if (!id) return null;
  if (getIsConnected() && MongoCallLogModel) {
    return await MongoCallLogModel.findByIdAndUpdate(
      id,
      { $set: updateData },
      { new: true, runValidators: true }
    );
  } else {
    const index = memoryCallLogs.findIndex((c) => String(c._id) === String(id));
    if (index === -1) return null;
    memoryCallLogs[index] = {
      ...memoryCallLogs[index],
      ...updateData,
      updatedAt: new Date(),
    };
    return memoryCallLogs[index];
  }
};

const deleteCallLog = async (id) => {
  if (getIsConnected() && MongoCallLogModel) {
    const res = await MongoCallLogModel.findByIdAndDelete(id);
    return !!res;
  } else {
    const initialLen = memoryCallLogs.length;
    memoryCallLogs = memoryCallLogs.filter((c) => String(c._id) !== String(id));
    return memoryCallLogs.length < initialLen;
  }
};

const getCallsAnalytics = async () => {
  const calls = await getCallLogs({ limit: 500 });
  const totalCalls = calls.length;
  const totalDuration = calls.reduce((acc, c) => acc + (c.callDurationSeconds || 0), 0);
  const avgDuration = totalCalls > 0 ? Math.round(totalDuration / totalCalls) : 0;
  
  const byScenario = {};
  const byStatus = { initiated: 0, 'in-progress': 0, completed: 0, transferred: 0, missed: 0, failed: 0 };

  calls.forEach((c) => {
    byScenario[c.scenario] = (byScenario[c.scenario] || 0) + 1;
    if (byStatus[c.status] !== undefined) {
      byStatus[c.status]++;
    }
  });

  return {
    totalCalls,
    totalDurationSeconds: totalDuration,
    avgDurationSeconds: avgDuration,
    byScenario,
    byStatus,
  };
};

module.exports = {
  MongoCallLogModel,
  saveCallLog,
  getCallLogs,
  getCallById,
  getCallBySid,
  updateCallLogBySid,
  updateCallLogById,
  deleteCallLog,
  getCallsAnalytics,
};