import React from 'react';
import {
  BarChart3,
  PhoneCall,
  CheckCircle2,
  PhoneMissed,
  Calendar,
  Loader2,
  Clock,
} from 'lucide-react';

const DATE_RANGES = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: 'Last 7 Days' },
  { key: '30d', label: 'Last 30 Days' },
  { key: 'all', label: 'All Time' },
];

export default function CallAnalyticsSection({
  analytics,
  range,
  onChangeRange,
  loading,
}) {
  const summary = analytics?.summary || {
    totalCalls: 0,
    completedCalls: 0,
    missedCalls: 0,
    otherCalls: 0,
    totalAppointmentsBooked: 0,
    totalAppointmentsAll: 0,
    avgDurationSeconds: 0,
  };
  const callsByDay = Array.isArray(analytics?.callsByDay) ? analytics.callsByDay : [];
  const completedVsMissed = analytics?.completedVsMissed || {
    completed: 0,
    missed: 0,
    other: 0,
    completedRate: 0,
    missedRate: 0,
  };
  const apptSummary = analytics?.appointmentSummary || {
    total: 0,
    bookedAndConfirmed: 0,
    rescheduled: 0,
    cancelled: 0,
    callbackRequested: 0,
    callbackCompleted: 0,
  };

  const maxDayTotal = Math.max(1, ...callsByDay.map((d) => d.total || 0));

  return (
    <div className="space-y-6">
      {/* Date Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
          <BarChart3 className="w-4 h-4 text-blue-600" />
          <span>Analytics Date Range</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {DATE_RANGES.map((opt) => {
            const active = range === opt.key;
            return (
              <button
                key={opt.key}
                onClick={() => onChangeRange(opt.key)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
                  active
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {loading && !analytics ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500 flex flex-col items-center gap-3">
          <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
          <span className="text-sm font-medium">Calculating real MongoDB analytics...</span>
        </div>
      ) : (
        <>
          {/* Summary KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">Total Calls</span>
                <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                  <PhoneCall className="w-4 h-4" />
                </div>
              </div>
              <div className="text-3xl font-black text-slate-900 mt-2">{summary.totalCalls}</div>
              <div className="text-[11px] text-slate-400 mt-1 flex items-center gap-1">
                <Clock className="w-3 h-3" />
                <span>Avg Duration: {summary.avgDurationSeconds}s</span>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-emerald-200 p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-emerald-700">Completed Calls</span>
                <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <CheckCircle2 className="w-4 h-4" />
                </div>
              </div>
              <div className="text-3xl font-black text-emerald-600 mt-2">
                {summary.completedCalls}
              </div>
              <div className="text-[11px] text-emerald-700/70 mt-1">
                {completedVsMissed.completedRate}% of total calls
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-rose-200 p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-rose-700">Missed Calls</span>
                <div className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
                  <PhoneMissed className="w-4 h-4" />
                </div>
              </div>
              <div className="text-3xl font-black text-rose-600 mt-2">{summary.missedCalls}</div>
              <div className="text-[11px] text-rose-700/70 mt-1">
                {completedVsMissed.missedRate}% of total calls
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-blue-200 p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-blue-700">Total Appointments Booked</span>
                <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                  <Calendar className="w-4 h-4" />
                </div>
              </div>
              <div className="text-3xl font-black text-blue-600 mt-2">
                {summary.totalAppointmentsBooked}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                {apptSummary.total} total appointment records
              </div>
            </div>
          </div>

          {/* Charts Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Calls by Day Bar Chart */}
            <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
              <div className="flex items-center justify-between mb-5">
                <div>
                  <h3 className="text-base font-bold text-slate-900">Calls by Day</h3>
                  <p className="text-xs text-slate-500">Daily call volume from MongoDB</p>
                </div>
                <div className="flex items-center gap-3 text-[11px] font-semibold">
                  <span className="flex items-center gap-1.5 text-slate-600">
                    <span className="w-2.5 h-2.5 rounded-sm bg-blue-600" />
                    Completed
                  </span>
                  <span className="flex items-center gap-1.5 text-slate-600">
                    <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" />
                    Missed
                  </span>
                </div>
              </div>

              {callsByDay.length === 0 ? (
                <div className="h-48 flex items-center justify-center text-xs text-slate-400">
                  No call activity recorded in this date range.
                </div>
              ) : (
                <div className="overflow-x-auto pb-2">
                  <div className="min-w-[360px] h-52 flex items-end gap-2 pt-6 border-b border-slate-200 px-2">
                    {callsByDay.map((day) => {
                      const heightPct = Math.round((day.total / maxDayTotal) * 100);
                      const completedPct =
                        day.total > 0 ? Math.round((day.completed / day.total) * 100) : 0;
                      const missedPct =
                        day.total > 0 ? Math.round((day.missed / day.total) * 100) : 0;

                      return (
                        <div
                          key={day.date}
                          className="flex-1 min-w-[26px] flex flex-col items-center justify-end h-full group"
                          title={`${day.label}: ${day.total} total (${day.completed} completed, ${day.missed} missed)`}
                        >
                          <div className="text-[10px] font-bold text-slate-600 mb-1">
                            {day.total > 0 ? day.total : ''}
                          </div>
                          <div
                            className="w-full max-w-[34px] rounded-t-lg overflow-hidden bg-slate-100 flex flex-col justify-end transition-all"
                            style={{ height: day.total > 0 ? `${Math.max(12, heightPct)}%` : '4px' }}
                          >
                            {day.total > 0 ? (
                              <>
                                {day.missed > 0 && (
                                  <div
                                    className="w-full bg-rose-500"
                                    style={{ height: `${missedPct}%` }}
                                  />
                                )}
                                {day.completed > 0 && (
                                  <div
                                    className="w-full bg-blue-600"
                                    style={{ height: `${completedPct}%` }}
                                  />
                                )}
                                {day.other > 0 && (
                                  <div
                                    className="w-full bg-slate-400 flex-1"
                                  />
                                )}
                              </>
                            ) : (
                              <div className="w-full h-full bg-slate-200" />
                            )}
                          </div>
                          <div className="text-[10px] text-slate-500 mt-2 truncate max-w-full">
                            {day.label}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Completed vs Missed Calls Chart */}
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm flex flex-col justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Completed vs Missed Calls</h3>
                <p className="text-xs text-slate-500 mt-0.5">Call outcome distribution</p>

                {/* Stacked Bar Visual */}
                <div className="mt-6">
                  <div className="w-full h-4 rounded-full bg-slate-100 overflow-hidden flex">
                    {summary.totalCalls > 0 ? (
                      <>
                        <div
                          className="bg-emerald-500 h-full transition-all"
                          style={{ width: `${completedVsMissed.completedRate}%` }}
                        />
                        <div
                          className="bg-rose-500 h-full transition-all"
                          style={{ width: `${completedVsMissed.missedRate}%` }}
                        />
                        <div className="bg-slate-400 h-full flex-1" />
                      </>
                    ) : null}
                  </div>
                </div>

                <div className="mt-5 space-y-3 text-xs">
                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-100">
                    <span className="font-semibold text-emerald-800">Completed Calls</span>
                    <span className="font-black text-emerald-700">
                      {completedVsMissed.completed} ({completedVsMissed.completedRate}%)
                    </span>
                  </div>
                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-rose-50/70 border border-rose-100">
                    <span className="font-semibold text-rose-800">Missed / Failed Calls</span>
                    <span className="font-black text-rose-700">
                      {completedVsMissed.missed} ({completedVsMissed.missedRate}%)
                    </span>
                  </div>
                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="font-semibold text-slate-700">Other (Initiated / Transferred)</span>
                    <span className="font-black text-slate-800">{completedVsMissed.other}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Appointment Booking Summary */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">Appointment Booking Summary</h3>
                <p className="text-xs text-slate-500">
                  Real outcomes from MongoDB appointments collection in selected date range
                </p>
              </div>
              <span className="text-xs font-bold px-3 py-1 rounded-full bg-slate-100 text-slate-700">
                Total Records: {apptSummary.total}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
                <div className="text-[11px] font-semibold text-emerald-700">Booked / Confirmed</div>
                <div className="text-2xl font-black text-emerald-700 mt-1">
                  {apptSummary.bookedAndConfirmed}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200">
                <div className="text-[11px] font-semibold text-amber-700">Rescheduled</div>
                <div className="text-2xl font-black text-amber-700 mt-1">
                  {apptSummary.rescheduled}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200">
                <div className="text-[11px] font-semibold text-rose-700">Cancelled</div>
                <div className="text-2xl font-black text-rose-700 mt-1">
                  {apptSummary.cancelled}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-violet-50 border border-violet-200">
                <div className="text-[11px] font-semibold text-violet-700">Callback Pending</div>
                <div className="text-2xl font-black text-violet-700 mt-1">
                  {apptSummary.callbackRequested}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200">
                <div className="text-[11px] font-semibold text-blue-700">Callback Completed</div>
                <div className="text-2xl font-black text-blue-700 mt-1">
                  {apptSummary.callbackCompleted}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
