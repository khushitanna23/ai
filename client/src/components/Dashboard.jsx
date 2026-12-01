import React, { useState, useEffect, useMemo } from 'react';
import {
  User,
  Calendar,
  LogOut,
  PhoneCall,
  RefreshCw,
  Search,
  CheckCircle2,
  XCircle,
  Clock,
  PhoneIncoming,
  Edit3,
  Trash2,
  Eye,
  Database,
  ArrowLeft,
  Menu,
  X,
  AlertCircle,
  Loader2,
  Sparkles,
  FileText,
  Save,
} from 'lucide-react';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

const getStatusCategory = (appt) => {
  const raw = String(appt?.status || appt?.appointmentStatus || '').toLowerCase().trim();
  if (raw === 'cancelled' || raw === 'canceled') return 'cancelled';
  if (raw === 'rescheduled') return 'rescheduled';
  if (raw === 'callback requested' || raw === 'callback_requested') return 'callback';
  return 'confirmed';
};

const getStatusBadgeStyle = (appt) => {
  const cat = getStatusCategory(appt);
  if (cat === 'cancelled') {
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }
  if (cat === 'rescheduled') {
    return 'bg-amber-50 text-amber-700 border-amber-200';
  }
  if (cat === 'callback') {
    return 'bg-violet-50 text-violet-700 border-violet-200';
  }
  return 'bg-emerald-50 text-emerald-700 border-emerald-200';
};

const getDisplayStatus = (appt) => {
  return appt?.status || appt?.appointmentStatus || 'Confirmed';
};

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

export default function Dashboard({ user, onLogout, onBackToSite }) {
  const [activeTab, setActiveTab] = useState('appointments'); // 'profile' | 'appointments' | 'calls'
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const [appointments, setAppointments] = useState([]);
  const [calls, setCalls] = useState([]);
  const [healthInfo, setHealthInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  // Appointments filtering & search
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'confirmed' | 'rescheduled' | 'cancelled' | 'callback'
  const [searchQuery, setSearchQuery] = useState('');

  // Manual Call SID sync
  const [syncSidInput, setSyncSidInput] = useState('');
  const [isSyncingSid, setIsSyncingSid] = useState(false);

  // Modals: view detail & edit appointment
  const [selectedAppointment, setSelectedAppointment] = useState(null);
  const [editingAppointment, setEditingAppointment] = useState(null);
  const [editForm, setEditForm] = useState({ date: '', time: '', status: 'Confirmed', notes: '' });
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Call logs expand
  const [expandedCallId, setExpandedCallId] = useState(null);
  const [syncingCallSid, setSyncingCallSid] = useState('');

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? '' : prev));
    }, 4000);
  };

  const fetchDashboardData = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [apptRes, callsRes, healthRes] = await Promise.all([
        fetch(`${API_BASE}/api/appointments`),
        fetch(`${API_BASE}/api/calls?limit=100`),
        fetch(`${API_BASE}/api/health`),
      ]);

      if (!apptRes.ok) {
        throw new Error(`Failed to fetch appointments (HTTP ${apptRes.status})`);
      }

      const apptData = await apptRes.json();
      setAppointments(Array.isArray(apptData.appointments) ? apptData.appointments : []);

      if (callsRes.ok) {
        const callsData = await callsRes.json();
        setCalls(Array.isArray(callsData.calls) ? callsData.calls : []);
      }

      if (healthRes.ok) {
        const hData = await healthRes.json();
        setHealthInfo(hData);
      }
    } catch (err) {
      setErrorMsg(
        err?.message || 'Unable to reach backend database API. Ensure server is running on port 5000.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, []);

  const counts = useMemo(() => {
    const result = { all: appointments.length, confirmed: 0, rescheduled: 0, cancelled: 0, callback: 0 };
    appointments.forEach((a) => {
      const cat = getStatusCategory(a);
      result[cat] = (result[cat] || 0) + 1;
    });
    return result;
  }, [appointments]);

  const filteredAppointments = useMemo(() => {
    return appointments.filter((a) => {
      if (statusFilter !== 'all' && getStatusCategory(a) !== statusFilter) {
        return false;
      }
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase().trim();
      const haystack = [
        a.customerName,
        a.clientName,
        a.phone,
        a.customerPhone,
        a.clientPhone,
        a.date,
        a.appointmentDate,
        a.time,
        a.appointmentTime,
        a.status,
        a.appointmentStatus,
        a.callSid,
        a.callId,
        a.bookingReference,
        a.notes,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [appointments, statusFilter, searchQuery]);

  const callsBySid = useMemo(() => {
    const map = new Map();
    calls.forEach((c) => {
      if (c.callSid) map.set(c.callSid, c);
    });
    return map;
  }, [calls]);

  const handleSyncBySid = async (sidToSync) => {
    const cleanSid = String(sidToSync || '').trim();
    if (!cleanSid) return;
    setIsSyncingSid(true);
    setSyncingCallSid(cleanSid);
    setErrorMsg('');
    try {
      const res = await fetch(`${API_BASE}/api/calls/${encodeURIComponent(cleanSid)}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || `Failed to sync callSid ${cleanSid}`);
      }
      setSyncSidInput('');
      await fetchDashboardData();
      showToast(
        `Synced call ${cleanSid}${
          data?.extracted?.action && data.extracted.action !== 'NONE'
            ? ` (${data.extracted.action})`
            : ''
        }`
      );
    } catch (err) {
      setErrorMsg(err?.message || 'Sync failed.');
    } finally {
      setIsSyncingSid(false);
      setSyncingCallSid('');
    }
  };

  const openEditModal = (appt) => {
    setEditingAppointment(appt);
    setEditForm({
      date: appt.date || appt.appointmentDate || '',
      time: appt.time || appt.appointmentTime || '',
      status: appt.status || appt.appointmentStatus || 'Confirmed',
      notes: appt.notes || '',
    });
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editingAppointment?._id) return;
    setIsSavingEdit(true);
    setErrorMsg('');
    try {
      const payload = {
        date: editForm.date,
        appointmentDate: editForm.date,
        scheduledDate: editForm.date,
        time: editForm.time,
        appointmentTime: editForm.time,
        scheduledTime: editForm.time,
        timeSlot: editForm.time,
        status: editForm.status,
        appointmentStatus: editForm.status,
        notes: editForm.notes,
      };
      const res = await fetch(`${API_BASE}/api/appointments/${editingAppointment._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || 'Failed to update appointment.');
      }
      setEditingAppointment(null);
      await fetchDashboardData();
      showToast('Appointment updated in database.');
    } catch (err) {
      setErrorMsg(err?.message || 'Failed to save changes.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleQuickStatusChange = async (appt, nextStatus) => {
    try {
      const res = await fetch(`${API_BASE}/api/appointments/${appt._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: nextStatus,
          appointmentStatus: nextStatus,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || 'Failed to update status.');
      }
      await fetchDashboardData();
      showToast(`Status updated to "${nextStatus}".`);
    } catch (err) {
      setErrorMsg(err?.message || 'Could not update status.');
    }
  };

  const handleDeleteAppointment = async (appt) => {
    if (!window.confirm(`Delete appointment for "${appt.customerName || 'Caller'}"?`)) {
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/appointments/${appt._id}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || 'Failed to delete appointment.');
      }
      if (selectedAppointment?._id === appt._id) setSelectedAppointment(null);
      await fetchDashboardData();
      showToast('Appointment deleted.');
    } catch (err) {
      setErrorMsg(err?.message || 'Could not delete appointment.');
    }
  };

  const navItems = [
    { id: 'profile', label: 'Profile', icon: User },
    { id: 'appointments', label: 'Appointments', icon: Calendar, badge: appointments.length },
    { id: 'calls', label: 'Call Logs', icon: PhoneCall, badge: calls.length },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Mobile Top Header */}
      <div className="lg:hidden bg-[#0B1120] text-white px-4 py-3 flex items-center justify-between border-b border-slate-800 sticky top-0 z-30">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center">
            <Sparkles className="w-4 h-4 text-blue-400" />
          </div>
          <div>
            <div className="text-sm font-black tracking-tight leading-none">VEDANCO AI</div>
            <div className="text-[10px] text-slate-400">Admin Dashboard</div>
          </div>
        </div>
        <button
          onClick={() => setMobileSidebarOpen(!mobileSidebarOpen)}
          className="p-2 rounded-lg text-slate-300 hover:bg-white/10"
          aria-label="Toggle dashboard navigation"
        >
          {mobileSidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {/* Left Sidebar (Profile -> Appointments -> Call Logs -> Logout at bottom) */}
      <aside
        className={`${
          mobileSidebarOpen ? 'fixed inset-0 z-40 flex' : 'hidden'
        } lg:static lg:flex lg:w-72 lg:shrink-0 flex-col bg-[#0B1120] text-white border-r border-slate-800`}
      >
        <div className="flex flex-col justify-between h-full w-72 bg-[#0B1120] p-5">
          <div>
            {/* Brand Header */}
            <div className="flex items-center justify-between pb-5 mb-5 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center shrink-0">
                  <div className="flex items-center gap-0.5">
                    <span className="w-1 h-3 bg-blue-500 rounded-full" />
                    <span className="w-1 h-4.5 bg-blue-400 rounded-full" />
                    <span className="w-1 h-3 bg-blue-500 rounded-full" />
                  </div>
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-base font-black tracking-tight">VEDANCO</span>
                    <span className="text-[10px] font-bold bg-blue-600 text-white px-1.5 py-0.5 rounded">
                      AI
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">
                    Founder Dashboard
                  </div>
                </div>
              </div>
              <button
                onClick={() => setMobileSidebarOpen(false)}
                className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Logged-in quick pill */}
            <div className="mb-5 p-3 rounded-2xl bg-[#070C1E] border border-slate-800 flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-blue-600/25 border border-blue-500/40 flex items-center justify-center text-blue-400 font-bold text-sm">
                {(user?.id || 'V')[0].toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-white truncate">{user?.id || 'vendaco'}</div>
                <div className="text-[11px] text-emerald-400 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  <span>MongoDB Live</span>
                </div>
              </div>
            </div>

            {/* Sidebar Navigation: Profile first, Appointments second, Call Logs third */}
            <nav className="space-y-1.5">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileSidebarOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3.5 py-3 rounded-xl text-sm font-semibold transition-all ${
                      isActive
                        ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/25'
                        : 'text-slate-300 hover:bg-white/5 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </span>
                    {typeof item.badge === 'number' && (
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-full font-bold ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Bottom Actions: Back to Site + Logout last */}
          <div className="pt-4 border-t border-slate-800 space-y-2">
            <button
              onClick={onBackToSite}
              className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-medium text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Website</span>
            </button>
            <button
              onClick={onLogout}
              className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-sm font-semibold text-rose-400 hover:text-white hover:bg-rose-600/20 border border-rose-500/20 transition-all"
            >
              <LogOut className="w-4 h-4" />
              <span>Logout</span>
            </button>
          </div>
        </div>

        {/* Mobile backdrop */}
        <div
          className="flex-1 bg-black/50 lg:hidden"
          onClick={() => setMobileSidebarOpen(false)}
        />
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
        {/* Top Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
              {activeTab === 'profile' && 'Profile & Account Overview'}
              {activeTab === 'appointments' && 'Appointments Database'}
              {activeTab === 'calls' && 'AI Call Logs & Transcripts'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              {activeTab === 'profile' &&
                'Account details, MongoDB Atlas connection status, and live activity metrics.'}
              {activeTab === 'appointments' &&
                'Live records from MongoDB — bookings, cancellations, reschedules, and callback requests.'}
              {activeTab === 'calls' &&
                'Complete AI voice call history, summaries, and Neura Call transcripts.'}
            </p>
          </div>

          <button
            onClick={fetchDashboardData}
            disabled={loading}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-blue-300 text-slate-700 hover:text-blue-600 text-xs font-semibold shadow-sm transition-all self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Data</span>
          </button>
        </div>

        {/* Toast / Error Banners */}
        {toastMsg && (
          <div className="mb-4 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-medium flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{toastMsg}</span>
          </div>
        )}
        {errorMsg && (
          <div className="mb-4 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-medium flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* ================= PROFILE TAB ================= */}
        {activeTab === 'profile' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Account Card */}
              <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-5 border-b border-slate-100">
                  <div className="w-16 h-16 rounded-2xl bg-[#0B1120] text-blue-400 flex items-center justify-center text-2xl font-black shadow-md">
                    {(user?.id || 'V')[0].toUpperCase()}
                  </div>
                  <div>
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-blue-700 text-[10px] font-bold uppercase tracking-wider mb-1">
                      Admin Authenticated
                    </div>
                    <h2 className="text-xl font-bold text-slate-900">Vedanco AI Workspace</h2>
                    <p className="text-xs text-slate-500">
                      User ID: <span className="font-mono font-semibold text-slate-800">{user?.id || 'vendaco'}</span>
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-5 text-sm">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                    <div className="text-[11px] font-semibold uppercase text-slate-400">Organization</div>
                    <div className="font-bold text-slate-800 mt-0.5">Vedanco AI</div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                    <div className="text-[11px] font-semibold uppercase text-slate-400">AI Receptionist</div>
                    <div className="font-bold text-slate-800 mt-0.5">Sneha (Neura Call Voice Agent)</div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                    <div className="text-[11px] font-semibold uppercase text-slate-400">Role</div>
                    <div className="font-bold text-slate-800 mt-0.5">Founder / Operations Admin</div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                    <div className="text-[11px] font-semibold uppercase text-slate-400">Session Started</div>
                    <div className="font-bold text-slate-800 mt-0.5">{formatDateTime(user?.loginAt)}</div>
                  </div>
                </div>
              </div>

              {/* Database Status Card */}
              <div className="bg-[#0B1120] text-white rounded-2xl border border-slate-800 p-6 shadow-sm flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400">
                      <Database className="w-5 h-5" />
                    </div>
                    <span
                      className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${
                        healthInfo?.database?.isConnected
                          ? 'bg-emerald-950/80 border-emerald-500/40 text-emerald-400'
                          : 'bg-amber-950/80 border-amber-500/40 text-amber-300'
                      }`}
                    >
                      {healthInfo?.database?.state || 'Checking...'}
                    </span>
                  </div>
                  <h3 className="text-base font-bold">Database Sync Status</h3>
                  <p className="text-xs text-slate-400 mt-1">
                    {healthInfo?.database?.type || 'MongoDB Atlas'}
                  </p>
                  <div className="mt-4 space-y-2 text-xs">
                    <div className="flex justify-between py-1.5 border-b border-slate-800">
                      <span className="text-slate-400">Database</span>
                      <span className="font-mono text-blue-400">
                        {healthInfo?.database?.databaseName || 'vedanco_ai'}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-800">
                      <span className="text-slate-400">Appointments</span>
                      <span className="font-bold">{appointments.length}</span>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <span className="text-slate-400">Call Logs</span>
                      <span className="font-bold">{calls.length}</span>
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => setActiveTab('appointments')}
                  className="mt-5 w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
                >
                  Open Appointments →
                </button>
              </div>
            </div>

            {/* Live Metrics Row */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                <div className="text-xs font-semibold text-slate-500">Total Appointments</div>
                <div className="text-2xl font-black text-slate-900 mt-1">{counts.all}</div>
              </div>
              <div className="bg-white rounded-2xl border border-emerald-200 p-4 shadow-sm">
                <div className="text-xs font-semibold text-emerald-700">Confirmed / Booked</div>
                <div className="text-2xl font-black text-emerald-600 mt-1">{counts.confirmed}</div>
              </div>
              <div className="bg-white rounded-2xl border border-amber-200 p-4 shadow-sm">
                <div className="text-xs font-semibold text-amber-700">Rescheduled</div>
                <div className="text-2xl font-black text-amber-600 mt-1">{counts.rescheduled}</div>
              </div>
              <div className="bg-white rounded-2xl border border-rose-200 p-4 shadow-sm">
                <div className="text-xs font-semibold text-rose-700">Cancelled</div>
                <div className="text-2xl font-black text-rose-600 mt-1">{counts.cancelled}</div>
              </div>
              <div className="bg-white rounded-2xl border border-violet-200 p-4 shadow-sm">
                <div className="text-xs font-semibold text-violet-700">Callback Requested</div>
                <div className="text-2xl font-black text-violet-600 mt-1">{counts.callback}</div>
              </div>
            </div>
          </div>
        )}

        {/* ================= APPOINTMENTS TAB ================= */}
        {activeTab === 'appointments' && (
          <div className="space-y-5">
            {/* Summary Filter Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {[
                { key: 'all', label: 'All Records', count: counts.all, color: 'blue' },
                { key: 'confirmed', label: 'Booked / Confirmed', count: counts.confirmed, color: 'emerald' },
                { key: 'rescheduled', label: 'Rescheduled', count: counts.rescheduled, color: 'amber' },
                { key: 'cancelled', label: 'Cancelled', count: counts.cancelled, color: 'rose' },
                { key: 'callback', label: 'Callback Req.', count: counts.callback, color: 'violet' },
              ].map((tab) => {
                const active = statusFilter === tab.key;
                return (
                  <button
                    key={tab.key}
                    onClick={() => setStatusFilter(tab.key)}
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

            {/* Search + Manual Call SID Sync Bar */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col lg:flex-row gap-3 lg:items-center lg:justify-between">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by customer name, phone, callSid, date, status, or notes..."
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-blue-500 focus:bg-white text-sm outline-none transition-all"
                />
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={syncSidInput}
                  onChange={(e) => setSyncSidInput(e.target.value)}
                  placeholder="Paste callSid to sync..."
                  className="w-full sm:w-56 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-blue-500 focus:bg-white text-xs font-mono outline-none"
                />
                <button
                  type="button"
                  disabled={!syncSidInput.trim() || isSyncingSid}
                  onClick={() => handleSyncBySid(syncSidInput)}
                  className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors"
                >
                  {isSyncingSid ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  <span>Sync Call</span>
                </button>
              </div>
            </div>

            {/* Appointments List / Table */}
            {loading ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500 flex flex-col items-center gap-3">
                <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
                <span className="text-sm font-medium">Loading MongoDB appointments...</span>
              </div>
            ) : filteredAppointments.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500">
                <Calendar className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                <div className="text-base font-bold text-slate-700">No appointments found</div>
                <p className="text-xs text-slate-400 mt-1">
                  {searchQuery || statusFilter !== 'all'
                    ? 'Try clearing your search or status filter.'
                    : 'Appointments booked or cancelled via AI calls will appear here automatically.'}
                </p>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        <th className="py-3.5 px-4">Customer</th>
                        <th className="py-3.5 px-4">Phone</th>
                        <th className="py-3.5 px-4">Date & Time</th>
                        <th className="py-3.5 px-4">Status</th>
                        <th className="py-3.5 px-4">Call SID / Ref</th>
                        <th className="py-3.5 px-4">Notes</th>
                        <th className="py-3.5 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {filteredAppointments.map((appt) => {
                        const displayName = appt.customerName || appt.clientName || 'Unknown Caller';
                        const displayPhone = appt.phone || appt.customerPhone || appt.clientPhone || '—';
                        const displayDate = appt.date || appt.appointmentDate || 'Not Specified';
                        const displayTime = appt.time || appt.appointmentTime || appt.timeSlot || 'Not Specified';
                        const sidOrRef = appt.callSid || appt.callId || appt.bookingReference || '—';

                        return (
                          <tr key={appt._id} className="hover:bg-slate-50/80 transition-colors align-top">
                            <td className="py-3.5 px-4">
                              <div className="font-bold text-slate-900">{displayName}</div>
                              <div className="text-[11px] text-slate-400 mt-0.5">
                                {appt.bookedVia || 'AI Voice Call'}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                              {displayPhone}
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="text-xs font-bold text-slate-800">{displayDate}</div>
                              <div className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                                <Clock className="w-3 h-3 text-slate-400" />
                                <span>{displayTime}</span>
                              </div>
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold border ${getStatusBadgeStyle(
                                  appt
                                )}`}
                              >
                                {getStatusCategory(appt) === 'cancelled' && <XCircle className="w-3 h-3" />}
                                {getStatusCategory(appt) === 'confirmed' && <CheckCircle2 className="w-3 h-3" />}
                                {getStatusCategory(appt) === 'callback' && <PhoneIncoming className="w-3 h-3" />}
                                {getStatusCategory(appt) === 'rescheduled' && <Clock className="w-3 h-3" />}
                                <span>{getDisplayStatus(appt)}</span>
                              </span>
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="font-mono text-xs text-blue-600 font-semibold max-w-[160px] truncate" title={sidOrRef}>
                                {sidOrRef}
                              </div>
                              <div className="text-[10px] text-slate-400 mt-0.5">
                                {formatDateTime(appt.createdAt)}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 max-w-xs">
                              <p className="text-xs text-slate-600 line-clamp-2" title={appt.notes || ''}>
                                {appt.notes || '—'}
                              </p>
                            </td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  onClick={() => setSelectedAppointment(appt)}
                                  title="View full database details"
                                  className="p-2 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => openEditModal(appt)}
                                  title="Edit appointment"
                                  className="p-2 rounded-lg text-slate-500 hover:text-amber-600 hover:bg-amber-50 transition-colors"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                                {getStatusCategory(appt) !== 'cancelled' && (
                                  <button
                                    onClick={() => handleQuickStatusChange(appt, 'Cancelled')}
                                    title="Mark as Cancelled"
                                    className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                                  >
                                    <XCircle className="w-4 h-4" />
                                  </button>
                                )}
                                <button
                                  onClick={() => handleDeleteAppointment(appt)}
                                  title="Delete appointment"
                                  className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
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
        )}

        {/* ================= CALL LOGS TAB ================= */}
        {activeTab === 'calls' && (
          <div className="space-y-4">
            {loading ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500 flex flex-col items-center gap-3">
                <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
                <span className="text-sm font-medium">Loading MongoDB call logs...</span>
              </div>
            ) : calls.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500">
                <PhoneCall className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                <div className="text-base font-bold text-slate-700">No call logs recorded yet</div>
              </div>
            ) : (
              calls.map((call) => {
                const isExpanded = expandedCallId === call._id;
                return (
                  <div
                    key={call._id}
                    className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900">
                            {call.callerName || 'Inbound Caller'}
                          </span>
                          <span className="text-xs font-mono text-slate-600">
                            {call.callerPhone}
                          </span>
                          <span
                            className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                              call.status === 'completed'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-blue-50 text-blue-700 border-blue-200'
                            }`}
                          >
                            {call.status}
                          </span>
                          {call.detectedIntent && (
                            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700">
                              {call.detectedIntent}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-3">
                          {call.callSid && (
                            <span className="font-mono text-blue-600">SID: {call.callSid}</span>
                          )}
                          <span>Duration: {call.callDurationSeconds || 0}s</span>
                          <span>Language: {call.language || 'hindi'}</span>
                          <span>{formatDateTime(call.createdAt)}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {call.callSid && (
                          <button
                            onClick={() => handleSyncBySid(call.callSid)}
                            disabled={syncingCallSid === call.callSid}
                            className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold inline-flex items-center gap-1.5"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${
                                syncingCallSid === call.callSid ? 'animate-spin' : ''
                              }`}
                            />
                            <span>Sync</span>
                          </button>
                        )}
                        <button
                          onClick={() => setExpandedCallId(isExpanded ? null : call._id)}
                          className="px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>{isExpanded ? 'Hide Transcript' : 'Transcript'}</span>
                        </button>
                      </div>
                    </div>

                    {call.summary && (
                      <p className="mt-3 text-xs sm:text-sm text-slate-600 bg-slate-50 rounded-xl p-3 border border-slate-100">
                        {call.summary}
                      </p>
                    )}

                    {isExpanded && (
                      <div className="mt-4 pt-4 border-t border-slate-100 space-y-2">
                        {Array.isArray(call.transcript) && call.transcript.length > 0 ? (
                          call.transcript.map((msg, idx) => (
                            <div
                              key={idx}
                              className={`p-3 rounded-xl text-xs ${
                                msg.sender === 'ai'
                                  ? 'bg-blue-50/70 border border-blue-100 text-slate-800'
                                  : 'bg-slate-100 text-slate-800 ml-6'
                              }`}
                            >
                              <div className="font-bold uppercase text-[10px] text-slate-500 mb-0.5">
                                {msg.name || msg.sender} • {msg.timestamp}
                              </div>
                              <div>{msg.text}</div>
                            </div>
                          ))
                        ) : (
                          <div className="text-xs text-slate-400 italic">
                            No transcript messages recorded for this call yet.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </main>

      {/* ================= VIEW DETAILS MODAL ================= */}
      {selectedAppointment && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedAppointment(null);
          }}
        >
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Appointment Database Record
                </h3>
                <p className="text-xs text-slate-500 font-mono mt-0.5">
                  ID: {selectedAppointment._id}
                </p>
              </div>
              <button
                onClick={() => setSelectedAppointment(null)}
                className="p-2 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 my-4 text-xs">
              {[
                ['Customer Name', selectedAppointment.customerName || selectedAppointment.clientName],
                ['Phone', selectedAppointment.phone || selectedAppointment.customerPhone],
                ['Date', selectedAppointment.date || selectedAppointment.appointmentDate],
                ['Time', selectedAppointment.time || selectedAppointment.appointmentTime],
                ['Status', getDisplayStatus(selectedAppointment)],
                ['Call SID', selectedAppointment.callSid || selectedAppointment.callId || '—'],
                ['Booking Ref', selectedAppointment.bookingReference || '—'],
                ['Booked Via', selectedAppointment.bookedVia || '—'],
                ['Service Type', selectedAppointment.serviceType || '—'],
                ['Email', selectedAppointment.customerEmail || selectedAppointment.clientEmail || '—'],
                ['Created At', formatDateTime(selectedAppointment.createdAt)],
                ['Updated At', formatDateTime(selectedAppointment.updatedAt)],
              ].map(([label, val]) => (
                <div key={label} className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                  <div className="text-[10px] font-bold uppercase text-slate-400">{label}</div>
                  <div className="font-semibold text-slate-800 mt-0.5 break-all">{val || '—'}</div>
                </div>
              ))}
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 text-xs mb-4">
              <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">Notes / Summary</div>
              <div className="text-slate-700 leading-relaxed">
                {selectedAppointment.notes || 'No notes stored.'}
              </div>
            </div>

            {/* Linked Call Transcript if available */}
            {selectedAppointment.callSid && callsBySid.get(selectedAppointment.callSid) && (
              <div className="border-t border-slate-100 pt-4">
                <div className="text-xs font-bold uppercase text-slate-500 mb-2">
                  Linked AI Call Transcript ({selectedAppointment.callSid})
                </div>
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {(callsBySid.get(selectedAppointment.callSid).transcript || []).map((msg, i) => (
                    <div
                      key={i}
                      className={`p-2.5 rounded-xl text-xs ${
                        msg.sender === 'ai'
                          ? 'bg-blue-50 text-slate-800 border border-blue-100'
                          : 'bg-slate-100 text-slate-800'
                      }`}
                    >
                      <span className="font-bold uppercase text-[10px] text-slate-500 mr-2">
                        {msg.name || msg.sender}:
                      </span>
                      <span>{msg.text}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= EDIT APPOINTMENT MODAL ================= */}
      {editingAppointment && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSavingEdit) setEditingAppointment(null);
          }}
        >
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <h3 className="text-base font-bold text-slate-900">
                Edit Appointment ({editingAppointment.customerName || 'Caller'})
              </h3>
              <button
                onClick={() => setEditingAppointment(null)}
                disabled={isSavingEdit}
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3.5 text-sm">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Status</label>
                <select
                  value={editForm.status}
                  onChange={(e) => setEditForm((f) => ({ ...f, status: e.target.value }))}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 outline-none"
                >
                  <option value="Confirmed">Confirmed</option>
                  <option value="Rescheduled">Rescheduled</option>
                  <option value="Cancelled">Cancelled</option>
                  <option value="Callback Requested">Callback Requested</option>
                  <option value="booked">booked</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Date</label>
                  <input
                    type="text"
                    value={editForm.date}
                    onChange={(e) => setEditForm((f) => ({ ...f, date: e.target.value }))}
                    placeholder="YYYY-MM-DD"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 outline-none font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Time</label>
                  <input
                    type="text"
                    value={editForm.time}
                    onChange={(e) => setEditForm((f) => ({ ...f, time: e.target.value }))}
                    placeholder="11:30 AM"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 outline-none font-mono text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Notes</label>
                <textarea
                  rows={3}
                  value={editForm.notes}
                  onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 outline-none text-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingAppointment(null)}
                  disabled={isSavingEdit}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm"
                >
                  {isSavingEdit ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>Save Changes</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
