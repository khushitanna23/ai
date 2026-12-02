import React, { useState, useMemo } from 'react';
import {
  PhoneIncoming,
  Search,
  CheckCircle2,
  Clock,
  Eye,
  Loader2,
  RotateCcw,
  RefreshCw,
  AlertCircle,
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

export default function CallbackRequestsSection({
  callbacks = [],
  counts = { all: 0, pending: 0, completed: 0 },
  loading,
  error = '',
  onRefresh,
  onToggleCallbackStatus,
  onOpenCallDetails,
}) {
  const [filter, setFilter] = useState('all'); // 'all' | 'pending' | 'completed'
  const [searchQuery, setSearchQuery] = useState('');
  const [updatingId, setUpdatingId] = useState('');

  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return callbacks.filter((cb) => {
      if (filter === 'pending' && cb.callbackStatus !== 'Pending') return false;
      if (filter === 'completed' && cb.callbackStatus !== 'Completed') return false;
      if (!q) return true;
      return (
        (cb.customerName || '').toLowerCase().includes(q) ||
        (cb.phone || '').toLowerCase().includes(q) ||
        (cb.callbackReason || cb.notes || '').toLowerCase().includes(q) ||
        (cb.callSid || '').toLowerCase().includes(q)
      );
    });
  }, [callbacks, filter, searchQuery]);

  const handleAction = async (cb, nextStatus) => {
    setUpdatingId(cb._id);
    try {
      await onToggleCallbackStatus(cb._id, nextStatus);
    } finally {
      setUpdatingId('');
    }
  };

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

      {/* Filter Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {[
          { key: 'all', label: 'All Callback Requests', count: counts.all ?? callbacks.length },
          {
            key: 'pending',
            label: 'Pending',
            count: counts.pending ?? callbacks.filter((c) => c.callbackStatus === 'Pending').length,
          },
          {
            key: 'completed',
            label: 'Completed',
            count:
              counts.completed ?? callbacks.filter((c) => c.callbackStatus === 'Completed').length,
          },
        ].map((tab) => {
          const active = filter === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setFilter(tab.key)}
              className={`p-3.5 rounded-2xl border text-left transition-all ${
                active
                  ? 'bg-[#0B1120] text-white border-[#0B1120] shadow-md'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
              }`}
            >
              <div className={`text-[11px] font-semibold ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                {tab.label}
              </div>
              <div className="text-xl font-black mt-1">{tab.count}</div>
            </button>
          );
        })}
      </div>

      {/* Search & Refresh Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search callback requests by customer name, phone, or reason..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-blue-500 focus:bg-white text-sm outline-none transition-all"
          />
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-500 font-medium whitespace-nowrap">
            Showing <span className="font-bold text-slate-800">{filtered.length}</span>{' '}
            {filtered.length === 1 ? 'request' : 'requests'}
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

      {/* Table */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500 flex flex-col items-center gap-3">
          <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
          <span className="text-sm font-medium">Loading callback requests from MongoDB...</span>
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500">
          <PhoneIncoming className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <div className="text-base font-bold text-slate-700">
            {error ? 'Could not load callback requests' : 'No callback requests found'}
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
            {error
              ? error
              : searchQuery || filter !== 'all'
              ? 'Try clearing your search or changing the status filter.'
              : 'No callback requests have been found in MongoDB yet. When a caller asks for a callback during an AI call, it will appear here automatically.'}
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
                  <th className="py-3.5 px-4">Callback Request Date</th>
                  <th className="py-3.5 px-4">Callback Reason</th>
                  <th className="py-3.5 px-4">Callback Status</th>
                  <th className="py-3.5 px-4">Related Call</th>
                  <th className="py-3.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((cb) => {
                  const isCompleted = cb.callbackStatus === 'Completed';
                  const isUpdating = updatingId === cb._id;
                  const reasonText = cb.callbackReason || cb.notes || '—';
                  return (
                    <tr key={cb._id} className="hover:bg-slate-50/80 transition-colors align-top">
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-900">{cb.customerName}</div>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {cb.phone}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {formatDateTime(cb.callbackDate)}
                      </td>
                      <td className="py-3.5 px-4 max-w-xs">
                        <p className="text-xs text-slate-600 line-clamp-2" title={reasonText}>
                          {reasonText}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                            isCompleted
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {isCompleted ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                          <span>{cb.callbackStatus}</span>
                        </span>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {cb.linkedCall ? (
                          <button
                            onClick={() => onOpenCallDetails(cb.linkedCall)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50 text-slate-700 hover:text-blue-700 text-xs font-semibold transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Call Details</span>
                          </button>
                        ) : (
                          <span className="text-xs font-mono text-slate-400">
                            {cb.callSid || '—'}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        {isCompleted ? (
                          <button
                            onClick={() => handleAction(cb, 'Pending')}
                            disabled={isUpdating}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600 text-xs font-semibold transition-colors"
                          >
                            {isUpdating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                            <span>Reopen</span>
                          </button>
                        ) : (
                          <button
                            onClick={() => handleAction(cb, 'Completed')}
                            disabled={isUpdating}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-xs font-semibold shadow-sm transition-colors"
                          >
                            {isUpdating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                            <span>Mark as Completed</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
