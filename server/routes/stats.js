const express = require('express');
const router = express.Router();
const { getLeads, getLeadsStats } = require('../models/Lead');
const { getAppointments } = require('../models/Appointment');
const { getCallLogs, getCallsAnalytics } = require('../models/CallLog');
const { getConnectionInfo } = require('../config/db');
const { requireFounderAuth } = require('../middleware/auth');

// GET /api/stats/dashboard - Combined analytics dashboard
router.get('/dashboard', async (req, res) => {
  try {
    const [leadStats, appointments, callAnalytics] = await Promise.all([
      getLeadsStats(),
      getAppointments(),
      getCallsAnalytics(),
    ]);

    const totalLeads = leadStats.total;
    const qualifiedLeads = (leadStats.byStatus.qualified || 0) + (leadStats.byStatus.converted || 0);
    const totalAppointments = appointments.length;
    const totalCalls = callAnalytics.totalCalls;

    // Conversion rate: leads converted / total leads
    const conversionRate = totalLeads > 0
      ? ((qualifiedLeads / totalLeads) * 100).toFixed(1) + '%'
      : '0.0%';

    const dbInfo = getConnectionInfo();

    return res.json({
      success: true,
      timestamp: new Date().toISOString(),
      database: dbInfo,
      metrics: {
        totalLeads,
        qualifiedLeads,
        totalCalls,
        totalAppointments,
        conversionRate,
        averageCallDurationSec: callAnalytics.avgDurationSeconds,
      },
      leadBreakdown: leadStats.byStatus,
      callBreakdown: callAnalytics.byStatus,
      scenarioBreakdown: callAnalytics.byScenario,
    });
  } catch (error) {
    console.error('[Vedanco AI] Error generating dashboard stats:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to generate dashboard analytics.',
    });
  }
});

const toLocalIsoDay = (dateInput) => {
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const formatShortDayLabel = (isoDay) => {
  const [y, m, d] = isoDay.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

const getRangeStartDate = (range) => {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  if (range === 'today') return startOfToday;
  if (range === '7d') return new Date(startOfToday.getTime() - 6 * 86400000);
  if (range === '30d') return new Date(startOfToday.getTime() - 29 * 86400000);
  return null;
};

// GET /api/stats/analytics - Protected founder call & appointment analytics with date filtering
router.get('/analytics', requireFounderAuth, async (req, res) => {
  try {
    const range = String(req.query.range || 'all').toLowerCase().trim();
    const validRange = ['today', '7d', '30d', 'all'].includes(range) ? range : 'all';
    const rangeStart = getRangeStartDate(validRange);

    const [allCalls, allAppointments] = await Promise.all([
      getCallLogs({ limit: 1000 }),
      getAppointments(),
    ]);

    const calls = rangeStart
      ? allCalls.filter((c) => c.createdAt && new Date(c.createdAt) >= rangeStart)
      : allCalls;

    const appointments = rangeStart
      ? allAppointments.filter((a) => a.createdAt && new Date(a.createdAt) >= rangeStart)
      : allAppointments;

    const totalCalls = calls.length;
    const completedCalls = calls.filter((c) => String(c.status || '').toLowerCase() === 'completed').length;
    const missedCalls = calls.filter((c) => {
      const s = String(c.status || '').toLowerCase();
      return s === 'missed' || s === 'failed';
    }).length;
    const otherCalls = Math.max(0, totalCalls - completedCalls - missedCalls);

    const totalDuration = calls.reduce((sum, c) => sum + (Number(c.callDurationSeconds) || 0), 0);
    const avgDurationSeconds = totalCalls > 0 ? Math.round(totalDuration / totalCalls) : 0;

    // Appointment booking breakdown
    let confirmed = 0;
    let rescheduled = 0;
    let cancelled = 0;
    let callbackRequested = 0;
    let callbackCompleted = 0;

    appointments.forEach((a) => {
      const st = String(a.status || a.appointmentStatus || '').toLowerCase().trim();
      const cb = String(a.callbackStatus || '').toLowerCase().trim();
      if (st === 'cancelled' || st === 'canceled') {
        cancelled++;
      } else if (st === 'rescheduled') {
        rescheduled++;
      } else if (st === 'callback completed' || cb === 'completed') {
        callbackCompleted++;
      } else if (st === 'callback requested' || st === 'callback_requested' || cb === 'pending') {
        callbackRequested++;
      } else {
        confirmed++;
      }
    });

    const totalAppointmentsBooked = confirmed + rescheduled;

    // Calls by day buckets
    const dayMap = new Map();
    if (rangeStart) {
      const todayEnd = new Date();
      const cursor = new Date(rangeStart);
      while (cursor <= todayEnd) {
        const iso = toLocalIsoDay(cursor);
        dayMap.set(iso, {
          date: iso,
          label: formatShortDayLabel(iso),
          total: 0,
          completed: 0,
          missed: 0,
          other: 0,
        });
        cursor.setDate(cursor.getDate() + 1);
      }
    }

    calls.forEach((c) => {
      const iso = toLocalIsoDay(c.createdAt || new Date());
      if (!iso) return;
      if (!dayMap.has(iso)) {
        dayMap.set(iso, {
          date: iso,
          label: formatShortDayLabel(iso),
          total: 0,
          completed: 0,
          missed: 0,
          other: 0,
        });
      }
      const bucket = dayMap.get(iso);
      const s = String(c.status || '').toLowerCase();
      bucket.total += 1;
      if (s === 'completed') bucket.completed += 1;
      else if (s === 'missed' || s === 'failed') bucket.missed += 1;
      else bucket.other += 1;
    });

    const callsByDay = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));

    const completedRate = totalCalls > 0 ? Math.round((completedCalls / totalCalls) * 100) : 0;
    const missedRate = totalCalls > 0 ? Math.round((missedCalls / totalCalls) * 100) : 0;

    return res.json({
      success: true,
      range: validRange,
      summary: {
        totalCalls,
        completedCalls,
        missedCalls,
        otherCalls,
        totalAppointmentsBooked,
        totalAppointmentsAll: appointments.length,
        avgDurationSeconds,
      },
      completedVsMissed: {
        completed: completedCalls,
        missed: missedCalls,
        other: otherCalls,
        completedRate,
        missedRate,
      },
      callsByDay,
      appointmentSummary: {
        total: appointments.length,
        bookedAndConfirmed: confirmed,
        rescheduled,
        cancelled,
        callbackRequested,
        callbackCompleted,
      },
    });
  } catch (error) {
    console.error('[Vedanco AI] Error generating call analytics:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to generate call analytics from MongoDB.',
    });
  }
});

module.exports = router;
