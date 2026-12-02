import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Play,
  Pause,
  Volume2,
  VolumeX,
  Phone,
  Calendar,
  Clock,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Bot,
  User,
  Headphones,
  FileText,
  Loader2,
  Info,
  Download,
} from 'lucide-react';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

const formatClock = (seconds) => {
  const secs = Number(seconds);
  if (!Number.isFinite(secs) || secs < 0) return '00:00';
  const mins = Math.floor(secs / 60);
  const rem = Math.floor(secs % 60);
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
};

const formatDurationLabel = (seconds) => {
  const secs = Math.round(Number(seconds) || 0);
  if (secs <= 0) return '0s';
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return mins > 0 ? `${mins}m ${rem}s` : `${rem}s`;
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

export default function CallDetailsModal({
  call,
  authToken,
  autoPlayAudio = false,
  onClose,
}) {
  const [detailData, setDetailData] = useState(call || null);
  const [loadingDetails, setLoadingDetails] = useState(false);

  // Audio player state
  const audioRef = useRef(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isAudioLoading, setIsAudioLoading] = useState(false);
  const [audioError, setAudioError] = useState('');
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

  useEffect(() => {
    setDetailData(call || null);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setAudioError('');
  }, [call]);

  // Fetch freshest protected call details from backend
  useEffect(() => {
    if (!call?._id || !authToken) return;
    let cancelled = false;

    const loadDetails = async () => {
      setLoadingDetails(true);
      try {
        const res = await fetch(
          `${API_BASE}/api/calls/${encodeURIComponent(call._id)}/details`,
          {
            headers: {
              Authorization: `Bearer ${authToken}`,
            },
          }
        );
        if (res.ok) {
          const data = await res.json();
          if (!cancelled && data?.call) {
            setDetailData(data.call);
          }
        }
      } catch (e) {
        // Keep initial call object if refresh fails
      } finally {
        if (!cancelled) setLoadingDetails(false);
      }
    };

    loadDetails();
    return () => {
      cancelled = true;
    };
  }, [call?._id, authToken]);

  const hasRecording = Boolean(detailData?.hasRecording && detailData?.recordingPlaybackUrl && authToken);
  const audioSrc = hasRecording
    ? `${API_BASE}${detailData.recordingPlaybackUrl}?token=${encodeURIComponent(authToken)}`
    : '';
  const downloadSrc = hasRecording ? `${audioSrc}&download=1` : '';

  const diagnoseAudioError = async () => {
    if (!audioSrc) return;
    try {
      const resp = await fetch(audioSrc, { headers: { Range: 'bytes=0-1' } });
      if (!resp.ok) {
        const errJson = await resp.json().catch(() => null);
        setAudioError(
          errJson?.message ||
            `Audio stream unavailable (HTTP ${resp.status}). Check that the voice provider has a recording for this call.`
        );
        return;
      }
    } catch (e) {
      // Fallback generic message below
    }
    setAudioError('Could not load audio stream from the server.');
  };

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = playbackRate;
  }, [playbackRate]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !audioSrc || !autoPlayAudio) return;
    audio
      .play()
      .then(() => setIsPlaying(true))
      .catch(() => {
        // Browser autoplay policy may require manual click
        setIsPlaying(false);
      });
  }, [audioSrc, autoPlayAudio]);

  if (!call || !detailData) return null;

  const togglePlayPause = async () => {
    const audio = audioRef.current;
    if (!audio || !hasRecording) return;
    setAudioError('');

    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      try {
        setIsAudioLoading(true);
        await audio.play();
        setIsPlaying(true);
      } catch (err) {
        setIsPlaying(false);
        await diagnoseAudioError();
      } finally {
        setIsAudioLoading(false);
      }
    }
  };

  const handleSeek = (e) => {
    const nextTime = Number(e.target.value);
    if (audioRef.current && Number.isFinite(nextTime)) {
      audioRef.current.currentTime = nextTime;
      setCurrentTime(nextTime);
    }
  };

  const toggleMute = () => {
    if (audioRef.current) {
      audioRef.current.muted = !isMuted;
      setIsMuted(!isMuted);
    }
  };

  const transcriptList = Array.isArray(detailData.transcript) ? detailData.transcript : [];
  const appt = detailData.appointment || null;
  const effectiveDuration = duration || detailData.recordingDurationSeconds || detailData.callDurationSeconds || 0;
  const progressPct = effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/70 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-200 flex flex-col">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between sticky top-0 bg-white/95 backdrop-blur z-10 rounded-t-3xl">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#0B1120] text-blue-400 flex items-center justify-center shrink-0">
              <Headphones className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
                {detailData.callerName || 'Inbound Caller'}
              </h3>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-0.5">
                <span className="font-mono">{detailData.callerPhone || '—'}</span>
                {detailData.callSid && (
                  <>
                    <span>•</span>
                    <span className="font-mono text-blue-600">SID: {detailData.callSid}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            aria-label="Close call details modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {loadingDetails && (
            <div className="flex items-center gap-2 text-xs text-blue-600 font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Refreshing latest call data from MongoDB...</span>
            </div>
          )}

          {/* Audio Recording Player OR Clear Unavailable Notice */}
          <div className="rounded-2xl border border-slate-200 bg-[#0B1120] text-white p-5 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Headphones className="w-4 h-4 text-blue-400" />
                <span className="text-xs font-bold uppercase tracking-wider text-slate-200">
                  Call Audio Recording
                </span>
              </div>
              <span
                className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                  hasRecording && !audioError
                    ? 'bg-emerald-950/80 border-emerald-500/40 text-emerald-400'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                }`}
              >
                {hasRecording && !audioError ? 'Audio Available' : 'Audio Unavailable'}
              </span>
            </div>

            {hasRecording ? (
              <div className="space-y-3">
                <audio
                  ref={audioRef}
                  src={audioSrc}
                  preload="metadata"
                  onLoadStart={() => setIsAudioLoading(true)}
                  onCanPlay={() => setIsAudioLoading(false)}
                  onLoadedMetadata={(e) => {
                    setIsAudioLoading(false);
                    if (Number.isFinite(e.currentTarget.duration)) {
                      setDuration(e.currentTarget.duration);
                    }
                  }}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onEnded={() => setIsPlaying(false)}
                  onError={() => {
                    setIsAudioLoading(false);
                    setIsPlaying(false);
                    diagnoseAudioError();
                  }}
                />

                {audioError && (
                  <div className="p-2.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>{audioError}</span>
                  </div>
                )}

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    className="w-11 h-11 rounded-full bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center shrink-0 shadow-lg shadow-blue-600/30 transition-all"
                    aria-label={isPlaying ? 'Pause recording' : 'Play recording'}
                  >
                    {isAudioLoading ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : isPlaying ? (
                      <Pause className="w-5 h-5" />
                    ) : (
                      <Play className="w-5 h-5 ml-0.5" />
                    )}
                  </button>

                  <div className="flex-1 min-w-0">
                    <input
                      type="range"
                      min={0}
                      max={effectiveDuration || 0}
                      step={0.1}
                      value={currentTime}
                      onChange={handleSeek}
                      aria-label="Seek recording playback"
                      className="w-full accent-blue-500 cursor-pointer h-1.5 bg-slate-700 rounded-lg"
                      style={{
                        background: `linear-gradient(to right, #3b82f6 ${progressPct}%, #334155 ${progressPct}%)`,
                      }}
                    />
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 mt-1">
                      <span>{formatClock(currentTime)}</span>
                      <span>{formatClock(effectiveDuration)}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setPlaybackRate((r) => (r === 1 ? 1.25 : r === 1.25 ? 1.5 : r === 1.5 ? 2 : 1))
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-mono font-semibold text-slate-200 transition-colors"
                    title="Change playback speed"
                  >
                    {playbackRate}x
                  </button>

                  <button
                    type="button"
                    onClick={toggleMute}
                    className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                    aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                  >
                    {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>

                  {downloadSrc && (
                    <a
                      href={downloadSrc}
                      download={`call-${detailData.callSid || detailData._id}.wav`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition-colors"
                      title="Download audio recording (WAV)"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">WAV</span>
                    </a>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-3.5 rounded-xl bg-[#070C1E] border border-slate-800 flex items-start gap-3 text-xs text-slate-300">
                <Info className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-white">Audio recording is unavailable for this call.</div>
                  <p className="text-slate-400 mt-0.5 leading-relaxed">
                    No audio recording file or URL is stored in MongoDB or returned by the voice provider for this call. Review the stored call summary and conversation transcript below.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Customer, Call Metadata & Appointment Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Call & Customer Info */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-blue-600" />
                <span>Call & Customer Details</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Customer</span>
                  <span className="font-semibold text-slate-800">{detailData.callerName || 'Inbound Caller'}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Phone</span>
                  <span className="font-mono font-semibold text-slate-800">{detailData.callerPhone || '—'}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Date & Time</span>
                  <span className="font-medium text-slate-700">{formatDateTime(detailData.createdAt)}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Duration</span>
                  <span className="font-semibold text-slate-800">
                    {formatDurationLabel(detailData.callDurationSeconds)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Call Status</span>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200 capitalize mt-0.5">
                    {detailData.status || 'completed'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Intent / End Reason</span>
                  <span className="font-medium text-slate-700">
                    {detailData.detectedIntent || 'General Inquiry'}
                    {detailData.endReason ? ` (${detailData.endReason})` : ''}
                  </span>
                </div>
              </div>
            </div>

            {/* Linked Appointment Info */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-blue-600" />
                <span>Linked Appointment Details</span>
              </div>

              {appt ? (
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Status</span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 mt-0.5">
                      {String(appt.status).toLowerCase().includes('cancel') ? (
                        <XCircle className="w-3 h-3 text-rose-600" />
                      ) : (
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                      )}
                      <span>{appt.status}</span>
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Reference</span>
                    <span className="font-mono font-semibold text-blue-600">
                      {appt.bookingReference || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Date</span>
                    <span className="font-semibold text-slate-800">{appt.date || 'Not Specified'}</span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Time</span>
                    <span className="font-semibold text-slate-800 flex items-center gap-1">
                      <Clock className="w-3 h-3 text-slate-400" />
                      <span>{appt.time || 'Not Specified'}</span>
                    </span>
                  </div>
                  {appt.notes && (
                    <div className="col-span-2">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Appointment Notes</span>
                      <span className="text-slate-700">{appt.notes}</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-xs text-slate-500 py-3">
                  No appointment record linked to this call.
                </div>
              )}
            </div>
          </div>

          {/* Call Summary */}
          {(detailData.summary || detailData.shortSummary) && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-blue-600" />
                <span>AI Call Summary</span>
              </div>
              <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                {detailData.summary || detailData.shortSummary}
              </p>
            </div>
          )}

          {/* Chronological Chat-Style Transcript */}
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Call Transcript (Chronological)
              </span>
              <span className="text-[11px] font-semibold text-slate-500">
                {transcriptList.length} {transcriptList.length === 1 ? 'message' : 'messages'}
              </span>
            </div>

            <div className="p-4 space-y-3 max-h-80 overflow-y-auto bg-slate-50/40">
              {transcriptList.length > 0 ? (
                transcriptList.map((msg, idx) => {
                  const isAi = msg.sender === 'ai';
                  return (
                    <div
                      key={idx}
                      className={`flex items-start gap-2.5 ${isAi ? 'justify-start' : 'justify-end'}`}
                    >
                      {isAi && (
                        <div className="w-7 h-7 rounded-full bg-blue-600/15 border border-blue-200 text-blue-600 flex items-center justify-center shrink-0 mt-0.5">
                          <Bot className="w-3.5 h-3.5" />
                        </div>
                      )}

                      <div className={`max-w-[82%] flex flex-col ${isAi ? 'items-start' : 'items-end'}`}>
                        <div className="flex items-center gap-2 mb-1 px-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            {isAi ? 'AI Receptionist' : 'Customer'}
                          </span>
                          {msg.timestamp && (
                            <span className="text-[10px] font-mono text-slate-400">
                              {msg.timestamp}
                            </span>
                          )}
                        </div>
                        <div
                          className={`px-3.5 py-2.5 rounded-2xl text-xs sm:text-sm leading-relaxed ${
                            isAi
                              ? 'bg-blue-50 border border-blue-100 text-slate-800 rounded-tl-sm'
                              : 'bg-white border border-slate-200 text-slate-800 rounded-tr-sm shadow-sm'
                          }`}
                        >
                          {msg.text}
                        </div>
                      </div>

                      {!isAi && (
                        <div className="w-7 h-7 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 mt-0.5">
                          <User className="w-3.5 h-3.5" />
                        </div>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="text-center py-6 text-xs text-slate-500">
                  No turn-by-turn conversation messages are stored in MongoDB for this call.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
