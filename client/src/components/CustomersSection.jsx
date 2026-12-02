import React, { useState, useMemo } from 'react';
import {
  Users,
  Search,
  Eye,
  Phone,
  Calendar,
  PhoneCall,
  Clock,
  X,
  Loader2,
  CheckCircle2,
  XCircle,
  Headphones,
  RefreshCw,
  AlertCircle,
  Play,
  FileText,
} from 'lucide-react';

const formatDateTime = (value) => {
  if (!value) return '—';
  const d = new Date(value);
  if (isNaN(d.getTime())) return String(value);
  return d.toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const getCustomerStatusStyle = (status = '') => {
  const s = String(status).toLowerCase();
  if (s.includes('booked') || s.includes('confirmed') || s.includes('completed')) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (s.includes('pending') || s.includes('rescheduled')) {
    return 'bg-amber-50 text-amber-700 border-amber-200';
  }
  if (s.includes('cancel') || s.includes('missed')) {
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }
  return 'bg-blue-50 text-blue-700 border-blue-200';
};

export default function CustomersSection({
  customers = [],
  loading,
  error = '',
  onRefresh,
  onOpenCallDetails,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState(null);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    const qDigits = q.replace(/\D/g, '');
    if (!q) return customers;
    return customers.filter((c) => {
      const nameMatch = (c.customerName || '').toLowerCase().includes(q);
      const phoneMatch = (c.phone || '').toLowerCase().includes(q);
      const digitMatch = qDigits.length >= 3 && (c.phone || '').replace(/\D/g, '').includes(qDigits);
      return nameMatch || phoneMatch || digitMatch;
    });
  }, [customers, searchQuery]);

  return (
    <div className="space-y-5">
      {/* Error Banner */}
      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-medium flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{error}</span>
          </div>
          {onRefresh && (
            <button
              onClick={onRefresh}
              className="px-3 py-1 rounded-lg bg-white border border-rose-200 text-rose-700 text-xs font-semibold hover:bg-rose-100 shrink-0"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Search & Refresh Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search customers by name or phone number..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-blue-500 focus:bg-white text-sm outline-none transition-all"
          />
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-500 font-medium whitespace-nowrap">
            Showing <span className="font-bold text-slate-800">{filteredCustomers.length}</span>{' '}
            {filteredCustomers.length === 1 ? 'customer' : 'customers'}
          </span>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 hover:border-blue-300 text-xs font-semibold text-slate-700 hover:text-blue-600 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          )}
        </div>
      </div>

      {/* Customers Table */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500 flex flex-col items-center gap-3">
          <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
          <span className="text-sm font-medium">Loading customers from MongoDB...</span>
        </div>
      ) : filteredCustomers.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500">
          <Users className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <div className="text-base font-bold text-slate-700">
            {error ? 'Could not load customers' : 'No customers found'}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            {error
              ? error
              : searchQuery
              ? 'Try clearing your search query.'
              : 'No customer call or appointment records were found in MongoDB.'}
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3.5 px-4">Customer Name</th>
                  <th className="py-3.5 px-4">Phone Number</th>
                  <th className="py-3.5 px-4">Total Calls</th>
                  <th className="py-3.5 px-4">Total Appointments</th>
                  <th className="py-3.5 px-4">Last Call Date</th>
                  <th className="py-3.5 px-4">Customer Status</th>
                  <th className="py-3.5 px-4 text-right">View Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredCustomers.map((cust) => (
                  <tr key={cust.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-slate-900">{cust.customerName}</div>
                      {cust.email && (
                        <div className="text-[11px] text-slate-400 mt-0.5">{cust.email}</div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {cust.phone}
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                        <PhoneCall className="w-3 h-3" />
                        <span>{cust.totalCalls}</span>
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        <Calendar className="w-3 h-3" />
                        <span>{cust.totalAppointments}</span>
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                      {formatDateTime(cust.lastCallDate)}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border ${getCustomerStatusStyle(
                          cust.customerStatus
                        )}`}
                      >
                        {cust.customerStatus || 'Recorded'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <button
                        onClick={() => setSelectedCustomer(cust)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-colors"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>View Details</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Customer Details Modal */}
      {selectedCustomer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedCustomer(null);
          }}
        >
          <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-bold text-slate-900">{selectedCustomer.customerName}</h3>
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${getCustomerStatusStyle(
                      selectedCustomer.customerStatus
                    )}`}
                  >
                    {selectedCustomer.customerStatus}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 mt-1">
                  <span className="font-mono flex items-center gap-1">
                    <Phone className="w-3.5 h-3.5 text-blue-600" />
                    {selectedCustomer.phone}
                  </span>
                  {selectedCustomer.email && (
                    <>
                      <span>•</span>
                      <span>{selectedCustomer.email}</span>
                    </>
                  )}
                  <span>•</span>
                  <span>{selectedCustomer.totalCalls} Calls</span>
                  <span>•</span>
                  <span>{selectedCustomer.totalAppointments} Appointments</span>
                </div>
              </div>
              <button
                onClick={() => setSelectedCustomer(null)}
                className="p-2 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-6 mt-5">
              {/* Previous Appointments */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-blue-600" />
                  <span>Previous Appointments ({selectedCustomer.appointments.length})</span>
                </h4>
                {selectedCustomer.appointments.length === 0 ? (
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-100 text-xs text-slate-500">
                    No appointments recorded for this customer.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {selectedCustomer.appointments.map((a) => {
                      const isCancelled = String(a.status || '').toLowerCase().includes('cancel');
                      return (
                        <div
                          key={a._id}
                          className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-slate-900">
                                {a.date} • {a.time}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                                  isCancelled
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                }`}
                              >
                                {isCancelled ? <XCircle className="w-3 h-3" /> : <CheckCircle2 className="w-3 h-3" />}
                                <span>{a.status}</span>
                              </span>
                            </div>
                            {a.notes && <p className="text-xs text-slate-600 mt-1">{a.notes}</p>}
                          </div>
                          {a.bookingReference && (
                            <span className="text-[11px] font-mono font-semibold text-blue-600">
                              {a.bookingReference}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Previous Calls, Recordings & Transcripts */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3 flex items-center gap-1.5">
                  <PhoneCall className="w-3.5 h-3.5 text-blue-600" />
                  <span>Previous Calls, Recordings & Transcripts ({selectedCustomer.calls.length})</span>
                </h4>
                {selectedCustomer.calls.length === 0 ? (
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-100 text-xs text-slate-500">
                    No AI call logs recorded for this customer.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {selectedCustomer.calls.map((c) => (
                      <div
                        key={c._id}
                        className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-bold text-slate-800">{formatDateTime(c.createdAt)}</span>
                            <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-bold capitalize">
                              {c.status}
                            </span>
                            <span className="text-slate-500 flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {Math.round(c.callDurationSeconds || 0)}s
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                                c.hasRecording
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-slate-100 text-slate-600 border-slate-200'
                              }`}
                            >
                              {c.hasRecording ? 'Recording Available' : 'Audio Unavailable'}
                            </span>
                          </div>
                          {onOpenCallDetails && (
                            <button
                              onClick={() => {
                                setSelectedCustomer(null);
                                onOpenCallDetails(c, Boolean(c.hasRecording));
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold self-start sm:self-auto"
                            >
                              {c.hasRecording ? (
                                <>
                                  <Play className="w-3.5 h-3.5" />
                                  <span>Play Recording & Transcript</span>
                                </>
                              ) : (
                                <>
                                  <Headphones className="w-3.5 h-3.5" />
                                  <span>Open Call Details</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>

                        {(c.shortSummary || c.summary) && (
                          <p className="text-xs text-slate-700 leading-relaxed bg-white p-2.5 rounded-lg border border-slate-100">
                            {c.shortSummary || c.summary}
                          </p>
                        )}

                        {Array.isArray(c.transcript) && c.transcript.length > 0 ? (
                          <div className="bg-white rounded-lg border border-slate-100 p-2.5 space-y-1.5 max-h-36 overflow-y-auto">
                            <div className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                              <FileText className="w-3 h-3" />
                              <span>Transcript ({c.transcript.length} messages)</span>
                            </div>
                            {c.transcript.map((m, idx) => (
                              <div key={idx} className="text-xs text-slate-700">
                                <span className="font-bold text-slate-900 mr-1.5">
                                  {m.sender === 'ai' ? 'AI Receptionist:' : 'Customer:'}
                                </span>
                                <span>{m.text}</span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-400 italic">
                            No turn-by-turn transcript messages stored for this call.
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
