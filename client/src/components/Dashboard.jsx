import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  User,
  Calendar,
  LogOut,
  PhoneCall,
  Headphones,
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
  Play,
  Users,
  BarChart3,
  Download,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import CallDetailsModal from './CallDetailsModal';
import CustomersSection from './CustomersSection';
import CallbackRequestsSection from './CallbackRequestsSection';
import CallAnalyticsSection from './CallAnalyticsSection';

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

const getCallStatusBadge = (status = '') => {
  const s = String(status).toLowerCase().trim();
  if (s === 'completed') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (s === 'missed' || s === 'failed') return 'bg-rose-50 text-rose-700 border-rose-200';
  if (s === 'transferred') return 'bg-amber-50 text-amber-700 border-amber-200';
  return 'bg-blue-50 text-blue-700 border-blue-200';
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

const formatDuration = (seconds) => {
  const secs = Math.round(Number(seconds) || 0);
  if (secs <= 0) return '0s';
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return mins > 0 ? `${mins}m ${rem}s` : `${rem}s`;
};

export default function Dashboard({ user, onLogout, onBackToSite }) {
  const [activeTab, setActiveTab] = useState('appointments'); // 'profile' | 'appointments' | 'calls' | 'recordings'
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const [appointments, setAppointments] = useState([]);
  const [calls, setCalls] = useState([]);
  const [recordings, setRecordings] = useState([]);
  const [recordingCounts, setRecordingCounts] = useState({
    all: 0,
    completed: 0,
    missed: 0,
    appointment_booked: 0,
  });
  const [healthInfo, setHealthInfo] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [customersError, setCustomersError] = useState('');
  const [callbacks, setCallbacks] = useState([]);
  const [callbacksError, setCallbacksError] = useState('');
  const [callbackCounts, setCallbackCounts] = useState({ all: 0, pending: 0, completed: 0 });
  const [analytics, setAnalytics] = useState(null);
  const [analyticsRange, setAnalyticsRange] = useState('all'); // 'today' | '7d' | '30d' | 'all'
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  // Appointments filtering & search
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'confirmed' | 'rescheduled' | 'cancelled' | 'callback'
  const [searchQuery, setSearchQuery] = useState('');

  // Call Recordings filtering & search
  const [recordingFilter, setRecordingFilter] = useState('all'); // 'all' | 'completed' | 'missed' | 'appointment_booked'
  const [recordingSearch, setRecordingSearch] = useState('');

  // Manual Call SID sync
  const [syncSidInput, setSyncSidInput] = useState('');
  const [isSyncingSid, setIsSyncingSid] = useState(false);

  // Modals: view detail & edit appointment & call details/playback
  const [selectedAppointment, setSelectedAppointment] = useState(null);
  const [editingAppointment, setEditingAppointment] = useState(null);
  const [editForm, setEditForm] = useState({ date: '', time: '', status: 'Confirmed', notes: '' });
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const [activeCallModal, setActiveCallModal] = useState(null); // { call, autoPlayAudio }

  // Call logs & recordings expand / audio playback error tracking
  const [expandedCallId, setExpandedCallId] = useState(null);
  const [expandedRecordingId, setExpandedRecordingId] = useState(null);
  const [audioErrorById, setAudioErrorById] = useState({});
  const [syncingCallSid, setSyncingCallSid] = useState('');

  const handleRecordingAudioError = useCallback(async (recordId, audioSrc) => {
    let reason = 'Audio recording is currently unavailable from the voice provider for this call.';
    if (audioSrc) {
      try {
        const res = await fetch(audioSrc, { headers: { Range: 'bytes=0-1' } });
        if (!res.ok) {
          const data = await res.json().catch(() => null);
          if (data?.message) reason = data.message;
        }
      } catch (e) {
        // Keep fallback message
      }
    }
    setAudioErrorById((prev) => ({
      ...prev,
      [recordId]: reason,
    }));
  }, []);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? '' : prev));
    }, 4000);
  };

  const authHeaders = useMemo(() => {
    return user?.token ? { Authorization: `Bearer ${user.token}` } : {};
  }, [user?.token]);

  const fetchAnalytics = useCallback(
    async (rangeVal = analyticsRange) => {
      setAnalyticsLoading(true);
      try {
        const res = await fetch(
          `${API_BASE}/api/stats/analytics?range=${encodeURIComponent(rangeVal)}`,
          { headers: authHeaders }
        );
        if (res.ok) {
          const data = await res.json();
          setAnalytics(data);
        }
      } catch (e) {
        // Non-blocking
      } finally {
        setAnalyticsLoading(false);
      }
    },
    [authHeaders, analyticsRange]
  );

  const fetchDashboardData = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    setCustomersError('');
    setCallbacksError('');
    const errors = [];

    try {
      const [
        apptOutcome,
        recOutcome,
        healthOutcome,
        custOutcome,
        cbOutcome,
        analyticsOutcome,
      ] = await Promise.allSettled([
        fetch(`${API_BASE}/api/appointments`),
        fetch(`${API_BASE}/api/calls/recordings`, { headers: authHeaders }),
        fetch(`${API_BASE}/api/health`),
        fetch(`${API_BASE}/api/customers`, { headers: authHeaders }),
        fetch(`${API_BASE}/api/callbacks`, { headers: authHeaders }),
        fetch(`${API_BASE}/api/stats/analytics?range=${encodeURIComponent(analyticsRange)}`, {
          headers: authHeaders,
        }),
      ]);

      // 1. Health status (never leave stuck on "Checking...")
      if (healthOutcome.status === 'fulfilled' && healthOutcome.value.ok) {
        const hData = await healthOutcome.value.json().catch(() => null);
        setHealthInfo(hData);
      } else {
        const statusCode = healthOutcome.status === 'fulfilled' ? healthOutcome.value.status : 'offline';
        setHealthInfo({
          database: {
            isConnected: false,
            state: statusCode === 'offline' ? 'Offline' : `HTTP ${statusCode}`,
            type: 'Backend API Unreachable',
            databaseName: 'vedanco_ai',
          },
        });
      }

      // 2. Appointments
      if (apptOutcome.status === 'fulfilled') {
        const res = apptOutcome.value;
        if (res.ok) {
          const apptData = await res.json();
          setAppointments(Array.isArray(apptData.appointments) ? apptData.appointments : []);
        } else {
          errors.push(`Failed to fetch appointments (HTTP ${res.status})`);
        }
      } else {
        errors.push('Unable to connect to appointments API.');
      }

      // 3. Protected Call Recordings & Call Logs (single source of truth)
      if (recOutcome.status === 'fulfilled') {
        const res = recOutcome.value;
        if (res.status === 401) {
          errors.push('Session expired or unauthorized. Please log out and sign in again.');
        } else if (res.ok) {
          const recData = await res.json();
          const list = Array.isArray(recData.recordings) ? recData.recordings : [];
          setRecordings(list);
          setCalls(list);
          if (recData.counts) {
            setRecordingCounts(recData.counts);
          }
        } else {
          const callsFallbackRes = await fetch(`${API_BASE}/api/calls?limit=100`).catch(() => null);
          if (callsFallbackRes && callsFallbackRes.ok) {
            const cData = await callsFallbackRes.json();
            const list = Array.isArray(cData.calls) ? cData.calls : [];
            setCalls(list);
            setRecordings(list);
          } else {
            errors.push(`Failed to fetch call records (HTTP ${res.status})`);
          }
        }
      } else {
        errors.push('Unable to connect to call recordings API.');
      }

      // 4. Customers
      if (custOutcome.status === 'fulfilled') {
        const res = custOutcome.value;
        const custData = await res.json().catch(() => null);
        if (res.ok && custData?.success) {
          setCustomers(Array.isArray(custData.customers) ? custData.customers : []);
        } else {
          const msg =
            res.status === 401
              ? 'Session expired or unauthorized. Please log out and sign in again.'
              : custData?.message || `Failed to load customers (HTTP ${res.status})`;
          setCustomersError(msg);
          errors.push(msg);
        }
      } else {
        const msg = 'Unable to connect to customers API.';
        setCustomersError(msg);
        errors.push(msg);
      }

      // 5. Callback Requests
      if (cbOutcome.status === 'fulfilled') {
        const res = cbOutcome.value;
        const cbData = await res.json().catch(() => null);
        if (res.ok && cbData?.success) {
          setCallbacks(Array.isArray(cbData.callbacks) ? cbData.callbacks : []);
          if (cbData.counts) setCallbackCounts(cbData.counts);
        } else {
          const msg =
            res.status === 401
              ? 'Session expired or unauthorized. Please log out and sign in again.'
              : cbData?.message || `Failed to load callback requests (HTTP ${res.status})`;
          setCallbacksError(msg);
          errors.push(msg);
        }
      } else {
        const msg = 'Unable to connect to callback requests API.';
        setCallbacksError(msg);
        errors.push(msg);
      }

      // 6. Call Analytics
      if (analyticsOutcome.status === 'fulfilled') {
        const res = analyticsOutcome.value;
        const aData = await res.json().catch(() => null);
        if (res.ok && aData?.success) {
          setAnalytics(aData);
        } else if (!res.ok) {
          errors.push(aData?.message || `Failed to load analytics (HTTP ${res.status})`);
        }
      }

      if (errors.length > 0) {
        const hint = errors.some((e) => e.includes('404'))
          ? ' — Ensure the backend server is running on port 5000 (npm run dev).'
          : '';
        setErrorMsg(errors[0] + hint);
      }
    } catch (err) {
      setErrorMsg(
        err?.message || 'Unable to reach backend database API. Ensure server is running on port 5000.'
      );
    } finally {
      setLoading(false);
    }
  }, [authHeaders, analyticsRange]);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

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

  const filteredRecordings = useMemo(() => {
    return recordings.filter((item) => {
      const status = String(item.status || '').toLowerCase();
      const apptStatus = String(item.appointmentStatus || item.appointment?.status || '').toLowerCase();
      const isApptBooked = ['confirmed', 'booked', 'scheduled', 'rescheduled'].includes(apptStatus);

      if (recordingFilter === 'completed' && status !== 'completed') return false;
      if (recordingFilter === 'missed' && status !== 'missed' && status !== 'failed') return false;
      if (recordingFilter === 'appointment_booked' && !isApptBooked) return false;

      if (!recordingSearch.trim()) return true;
      const q = recordingSearch.toLowerCase().trim();
      const haystack = [
        item.callerName,
        item.callerPhone,
        item.callSid,
        item.appointment?.customerName,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [recordings, recordingFilter, recordingSearch]);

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
        headers: { 'Content-Type': 'application/json', ...authHeaders },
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
        headers: { 'Content-Type': 'application/json', ...authHeaders },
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
        headers: { 'Content-Type': 'application/json', ...authHeaders },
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
        headers: authHeaders,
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

  const handleToggleCallbackStatus = async (callbackId, nextStatus) => {
    const res = await fetch(`${API_BASE}/api/callbacks/${encodeURIComponent(callbackId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ callbackStatus: nextStatus }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      throw new Error(data?.message || 'Failed to update callback status.');
    }
    await fetchDashboardData();
    showToast(`Callback marked as ${nextStatus}.`);
  };

  const handleChangeAnalyticsRange = (nextRange) => {
    setAnalyticsRange(nextRange);
    fetchAnalytics(nextRange);
  };

  const navItems = [
    { id: 'profile', label: 'Profile', icon: User },
    { id: 'appointments', label: 'Appointments', icon: Calendar, badge: appointments.length },
    { id: 'calls', label: 'Call Logs', icon: PhoneCall, badge: calls.length },
    { id: 'recordings', label: 'Call Recordings', icon: Headphones, badge: recordings.length },
    { id: 'customers', label: 'Customers', icon: Users, badge: customers.length },
    { id: 'callbacks', label: 'Callback Requests', icon: PhoneIncoming, badge: callbackCounts.pending || callbacks.length },
    { id: 'analytics', label: 'Call Analytics', icon: BarChart3 },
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

      {/* Left Sidebar (Profile -> Appointments -> Call Logs -> Call Recordings -> Logout at bottom) */}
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
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      healthInfo?.database?.isConnected ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                  />
                  <span>{healthInfo?.database?.isConnected ? 'MongoDB Live' : 'Checking DB'}</span>
                </div>
              </div>
            </div>

            {/* Sidebar Navigation */}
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
                          isActive ? 'bg-white/20 text-white' : 'bg-slate-800 text-slate-300'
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
              {activeTab === 'recordings' && 'Call Recordings & Playback'}
              {activeTab === 'customers' && 'Customers Directory'}
              {activeTab === 'callbacks' && 'Callback Requests'}
              {activeTab === 'analytics' && 'Call Analytics'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              {activeTab === 'profile' &&
                'Account details, MongoDB Atlas connection status, and live activity metrics.'}
              {activeTab === 'appointments' &&
                'Live records from MongoDB — bookings, cancellations, reschedules, and callback requests.'}
              {activeTab === 'calls' &&
                'Complete AI voice call history, summaries, and Neura Call transcripts.'}
              {activeTab === 'recordings' &&
                'Review stored call recordings, playback controls, appointment outcomes, and verified transcripts.'}
              {activeTab === 'customers' &&
                'Deduplicated customer profiles built from stored MongoDB call logs and appointments.'}
              {activeTab === 'callbacks' &&
                'Track and resolve customers who requested a callback during an AI call.'}
              {activeTab === 'analytics' &&
                'Real-time call volume, completion rates, and appointment metrics from MongoDB.'}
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
                          : 'bg-rose-950/80 border-rose-500/40 text-rose-300'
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
                      <span className="text-slate-400">Call Logs / Recordings</span>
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
                { key: 'all', label: 'All Records', count: counts.all },
                { key: 'confirmed', label: 'Booked / Confirmed', count: counts.confirmed },
                { key: 'rescheduled', label: 'Rescheduled', count: counts.rescheduled },
                { key: 'cancelled', label: 'Cancelled', count: counts.cancelled },
                { key: 'callback', label: 'Callback Req.', count: counts.callback },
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
                            className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${getCallStatusBadge(
                              call.status
                            )}`}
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
                          <span>Duration: {formatDuration(call.callDurationSeconds)}</span>
                          <span>Language: {call.language || 'hindi'}</span>
                          <span>{formatDateTime(call.createdAt)}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                          onClick={() => setActiveCallModal({ call, autoPlayAudio: Boolean(call.hasRecording) })}
                          className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          {call.hasRecording ? <Play className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          <span>{call.hasRecording ? 'Play Recording' : 'View Details'}</span>
                        </button>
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
                                {msg.sender === 'ai' ? 'AI Receptionist' : 'Customer'}
                                {msg.timestamp ? ` • ${msg.timestamp}` : ''}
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

        {/* ================= CALL RECORDINGS TAB ================= */}
        {activeTab === 'recordings' && (
          <div className="space-y-5">
            {/* Filter Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { key: 'all', label: 'All Calls', count: recordingCounts.all ?? recordings.length },
                {
                  key: 'completed',
                  label: 'Completed Calls',
                  count:
                    recordingCounts.completed ??
                    recordings.filter((c) => c.status === 'completed').length,
                },
                {
                  key: 'missed',
                  label: 'Missed Calls',
                  count:
                    recordingCounts.missed ??
                    recordings.filter((c) => c.status === 'missed' || c.status === 'failed').length,
                },
                {
                  key: 'appointment_booked',
                  label: 'Appointment Booked',
                  count:
                    recordingCounts.appointment_booked ??
                    recordings.filter((c) =>
                      ['confirmed', 'booked', 'scheduled', 'rescheduled'].includes(
                        String(c.appointmentStatus || '').toLowerCase()
                      )
                    ).length,
                },
              ].map((tab) => {
                const active = recordingFilter === tab.key;
                return (
                  <button
                    key={tab.key}
                    onClick={() => setRecordingFilter(tab.key)}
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

            {/* Search Bar */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={recordingSearch}
                  onChange={(e) => setRecordingSearch(e.target.value)}
                  placeholder="Search calls by customer name or phone number..."
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-blue-500 focus:bg-white text-sm outline-none transition-all"
                />
              </div>
              <div className="text-xs text-slate-500 font-medium whitespace-nowrap">
                Showing <span className="font-bold text-slate-800">{filteredRecordings.length}</span>{' '}
                {filteredRecordings.length === 1 ? 'call' : 'calls'}
              </div>
            </div>

            {/* Recordings Table */}
            {loading ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500 flex flex-col items-center gap-3">
                <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
                <span className="text-sm font-medium">Loading MongoDB call recordings & transcripts...</span>
              </div>
            ) : filteredRecordings.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-slate-500">
                <Headphones className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                <div className="text-base font-bold text-slate-700">No call recordings found</div>
                <p className="text-xs text-slate-400 mt-1">
                  {recordingSearch || recordingFilter !== 'all'
                    ? 'Try clearing your search or filter selection.'
                    : 'No stored AI call records exist in MongoDB yet.'}
                </p>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        <th className="py-3.5 px-4">Caller & Summary</th>
                        <th className="py-3.5 px-4">Phone Number</th>
                        <th className="py-3.5 px-4">Date & Time</th>
                        <th className="py-3.5 px-4">Duration & Status</th>
                        <th className="py-3.5 px-4">Appointment</th>
                        <th className="py-3.5 px-4 min-w-[300px]">Audio Recording & Download</th>
                        <th className="py-3.5 px-4 text-right">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {filteredRecordings.map((rec) => {
                        const apptStatus = rec.appointmentStatus || 'No Appointment';
                        const isExpanded = expandedRecordingId === rec._id;
                        const tokenSuffix = user?.token ? `?token=${encodeURIComponent(user.token)}` : '';
                        const baseStreamPath = rec.callSid
                          ? `/api/calls/${encodeURIComponent(rec.callSid)}/recording`
                          : rec.recordingPlaybackUrl || '';
                        const canStreamAudio =
                          Boolean(baseStreamPath) &&
                          (Boolean(rec.callSid) || rec.hasRecording) &&
                          rec.status !== 'missed' &&
                          rec.status !== 'failed';
                        const audioSrc = canStreamAudio ? `${API_BASE}${baseStreamPath}${tokenSuffix}` : '';
                        const downloadHref = canStreamAudio
                          ? `${audioSrc}${tokenSuffix ? '&' : '?'}download=1`
                          : '';
                        const audioErrorMsg = audioErrorById[rec._id] || '';
                        const hasAudioError = Boolean(audioErrorMsg);

                        return (
                          <React.Fragment key={rec._id}>
                            <tr className="hover:bg-slate-50/80 transition-colors align-top">
                              <td className="py-4 px-4 max-w-[260px]">
                                <div className="font-bold text-slate-900">
                                  {rec.callerName || 'Inbound Caller'}
                                </div>
                                {rec.callSid && (
                                  <div className="text-[10px] font-mono text-slate-400 mt-0.5 truncate" title={rec.callSid}>
                                    SID: {rec.callSid}
                                  </div>
                                )}
                                {rec.summary && (
                                  <p className="text-xs text-slate-600 mt-1.5 line-clamp-2 leading-relaxed">
                                    {rec.summary}
                                  </p>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedRecordingId(isExpanded ? null : rec._id)
                                  }
                                  className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700"
                                >
                                  <FileText className="w-3 h-3" />
                                  <span>
                                    {isExpanded ? 'Hide Transcript' : 'Show Transcript'}
                                    {Array.isArray(rec.transcript) && rec.transcript.length > 0
                                      ? ` (${rec.transcript.length})`
                                      : ''}
                                  </span>
                                  {isExpanded ? (
                                    <ChevronUp className="w-3 h-3" />
                                  ) : (
                                    <ChevronDown className="w-3 h-3" />
                                  )}
                                </button>
                              </td>

                              <td className="py-4 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                                {rec.callerPhone || '—'}
                              </td>

                              <td className="py-4 px-4 text-xs text-slate-700 whitespace-nowrap">
                                {formatDateTime(rec.createdAt)}
                              </td>

                              <td className="py-4 px-4 whitespace-nowrap">
                                <div className="text-xs font-semibold text-slate-800 mb-1.5">
                                  {formatDuration(rec.callDurationSeconds)}
                                </div>
                                <span
                                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border capitalize ${getCallStatusBadge(
                                    rec.status
                                  )}`}
                                >
                                  {rec.status || 'completed'}
                                </span>
                              </td>

                              <td className="py-4 px-4 whitespace-nowrap">
                                {rec.appointment ? (
                                  <div>
                                    <span
                                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border ${getStatusBadgeStyle(
                                        rec.appointment
                                      )}`}
                                    >
                                      {apptStatus}
                                    </span>
                                    {(rec.appointment.date || rec.appointment.time) && (
                                      <div className="text-[11px] text-slate-500 mt-1">
                                        {rec.appointment.date || '—'}
                                        {rec.appointment.time && rec.appointment.time !== 'Not Specified'
                                          ? ` · ${rec.appointment.time}`
                                          : ''}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-xs text-slate-400">No Appointment</span>
                                )}
                              </td>

                              <td className="py-4 px-4 min-w-[300px]">
                                {canStreamAudio ? (
                                  <div className="space-y-2">
                                    {hasAudioError ? (
                                      <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-800 font-medium space-y-1">
                                        <div>{audioErrorMsg}</div>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setAudioErrorById((prev) => {
                                              const next = { ...prev };
                                              delete next[rec._id];
                                              return next;
                                            })
                                          }
                                          className="text-blue-700 hover:underline font-semibold"
                                        >
                                          Retry Audio
                                        </button>
                                      </div>
                                    ) : (
                                      <audio
                                        controls
                                        preload="none"
                                        src={audioSrc}
                                        onError={() => handleRecordingAudioError(rec._id, audioSrc)}
                                        className="w-full h-9 rounded-lg"
                                      >
                                        Your browser does not support audio playback.
                                      </audio>
                                    )}
                                    <div className="flex items-center gap-2">
                                      <a
                                        href={downloadHref}
                                        download={`call-${rec.callSid || rec._id}.wav`}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:border-blue-300 hover:bg-blue-50 text-slate-700 hover:text-blue-700 text-[11px] font-semibold transition-colors"
                                      >
                                        <Download className="w-3 h-3" />
                                        <span>Download WAV</span>
                                      </a>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setActiveCallModal({ call: rec, autoPlayAudio: !hasAudioError })
                                        }
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-semibold transition-colors"
                                      >
                                        <Play className="w-3 h-3" />
                                        <span>Open Player</span>
                                      </button>
                                    </div>
                                  </div>
                                ) : !rec.callSid ? (
                                  <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-500 font-medium">
                                    Legacy call record — no Neura Call SID available for audio recording
                                  </div>
                                ) : (
                                  <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-500 font-medium">
                                    No audio recorded ({rec.status || 'unavailable'})
                                  </div>
                                )}
                              </td>

                              <td className="py-4 px-4 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => setActiveCallModal({ call: rec, autoPlayAudio: false })}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50 text-slate-700 hover:text-blue-700 text-xs font-semibold transition-colors"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>View Details</span>
                                </button>
                              </td>
                            </tr>

                            {isExpanded && (
                              <tr className="bg-slate-50/70">
                                <td colSpan={7} className="px-5 py-4 border-t border-slate-100">
                                  <div className="space-y-3">
                                    {rec.summary && (
                                      <div className="p-3 rounded-xl bg-white border border-slate-200">
                                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                                          Call Summary
                                        </div>
                                        <p className="text-xs text-slate-700 leading-relaxed">{rec.summary}</p>
                                      </div>
                                    )}
                                    <div className="p-3.5 rounded-xl bg-white border border-slate-200">
                                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                                        Conversation Transcript
                                      </div>
                                      {Array.isArray(rec.transcript) && rec.transcript.length > 0 ? (
                                        <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                                          {rec.transcript.map((turn, idx) => {
                                            const isAi = String(turn.speaker || '').toLowerCase() === 'ai';
                                            return (
                                              <div
                                                key={idx}
                                                className={`flex ${isAi ? 'justify-start' : 'justify-end'}`}
                                              >
                                                <div
                                                  className={`max-w-[82%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
                                                    isAi
                                                      ? 'bg-slate-100 text-slate-800 border border-slate-200'
                                                      : 'bg-blue-600 text-white'
                                                  }`}
                                                >
                                                  <div
                                                    className={`text-[10px] font-bold mb-0.5 ${
                                                      isAi ? 'text-slate-500' : 'text-blue-100'
                                                    }`}
                                                  >
                                                    {isAi ? 'AI Receptionist' : rec.callerName || 'Customer'}
                                                  </div>
                                                  <div>{turn.text}</div>
                                                </div>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      ) : (
                                        <div className="text-xs text-slate-400">
                                          No transcript turns stored for this call yet.
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= CUSTOMERS TAB ================= */}
        {activeTab === 'customers' && (
          <CustomersSection
            customers={customers}
            loading={loading}
            error={customersError}
            onRefresh={fetchDashboardData}
            onOpenCallDetails={(call, autoPlayAudio = false) =>
              setActiveCallModal({ call, autoPlayAudio })
            }
          />
        )}

        {/* ================= CALLBACK REQUESTS TAB ================= */}
        {activeTab === 'callbacks' && (
          <CallbackRequestsSection
            callbacks={callbacks}
            counts={callbackCounts}
            loading={loading}
            error={callbacksError}
            onRefresh={fetchDashboardData}
            onToggleCallbackStatus={handleToggleCallbackStatus}
            onOpenCallDetails={(call) => setActiveCallModal({ call, autoPlayAudio: false })}
          />
        )}

        {/* ================= CALL ANALYTICS TAB ================= */}
        {activeTab === 'analytics' && (
          <CallAnalyticsSection
            analytics={analytics}
            range={analyticsRange}
            onChangeRange={handleChangeAnalyticsRange}
            loading={analyticsLoading || loading}
          />
        )}
      </main>

      {/* ================= CALL RECORDING PLAYBACK & DETAILS MODAL ================= */}
      {activeCallModal?.call && (
        <CallDetailsModal
          call={activeCallModal.call}
          authToken={user?.token}
          autoPlayAudio={activeCallModal.autoPlayAudio}
          onClose={() => setActiveCallModal(null)}
        />
      )}

      {/* ================= VIEW APPOINTMENT DETAILS MODAL ================= */}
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

            {/* Linked Call Recording / Transcript Shortcut */}
            {selectedAppointment.callSid && callsBySid.get(selectedAppointment.callSid) && (
              <div className="border-t border-slate-100 pt-4 flex items-center justify-between">
                <div className="text-xs font-bold uppercase text-slate-500">
                  Linked Call ({selectedAppointment.callSid})
                </div>
                <button
                  onClick={() => {
                    const linked = callsBySid.get(selectedAppointment.callSid);
                    setSelectedAppointment(null);
                    setActiveCallModal({ call: linked, autoPlayAudio: false });
                  }}
                  className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Headphones className="w-3.5 h-3.5" />
                  <span>Open Call Recording & Transcript</span>
                </button>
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
