'use client';

import { useCallback, useEffect, useState } from 'react';
import { Sparkles, Download, RefreshCw, FileText, Clock, ChevronLeft, ChevronRight } from 'lucide-react';
import { useConsole } from '@/context/ConsoleContext';

export default function RecordingsPage() {
  const {
    recordings,
    recordingsTotalCount,
    authFetch,
    handleTriggerTranscription,
    transcribingRecId,
    transcribingProvider,
    integrationsSummary,
  } = useConsole();

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [pagedRecordings, setPagedRecordings] = useState<any[]>(recordings);
  const [totalCount, setTotalCount] = useState<number>(recordingsTotalCount || recordings.length);
  const [loadingPage, setLoadingPage] = useState(false);
  const [audioDurations, setAudioDurations] = useState<Record<string, number>>({});

  const fetchRecordingsPage = useCallback(async (targetPage: number, limit: number) => {
    setLoadingPage(true);
    try {
      const offset = (targetPage - 1) * limit;
      const res = await authFetch(`/api/v1/recordings?limit=${limit}&offset=${offset}`);
      if (res.ok) {
        const data = await res.json();
        setPagedRecordings(Array.isArray(data.objects) ? data.objects : []);
        setTotalCount(typeof data.totalCount === 'number' ? data.totalCount : (data.objects?.length || 0));
      }
    } finally {
      setLoadingPage(false);
    }
  }, [authFetch]);

  useEffect(() => {
    fetchRecordingsPage(page, pageSize);
  }, [page, pageSize, recordings, fetchRecordingsPage]);

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const startItem = totalCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const endItem = Math.min(page * pageSize, totalCount);

  const openaiInteg = integrationsSummary?.integrations?.find((i: any) => i.provider === 'openai');
  const configuredTranscriptionModel = openaiInteg?.metadata?.model || 'gpt-4o-transcribe';

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">Call Recordings</h2>
          <p className="text-xs sm:text-sm text-zinc-400 mt-1">
            Audio streaming proxied via short-lived signed URLs. Raw vendor URLs are never exposed.
          </p>
        </div>
        <button
          type="button"
          onClick={() => fetchRecordingsPage(page, pageSize)}
          disabled={loadingPage}
          className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-300 flex items-center gap-1.5 transition self-start sm:self-auto disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingPage ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {pagedRecordings.length === 0 ? (
          <div className="col-span-full py-12 text-center text-zinc-500 text-xs">
            {loadingPage ? 'Loading recordings...' : 'No audio recordings available yet.'}
          </div>
        ) : (
          pagedRecordings.map((rec) => {
            const hasTranscription = rec.transcriptions && rec.transcriptions.length > 0;
            const primaryTranscript = hasTranscription ? rec.transcriptions[0] : null;

            const rawDate = rec.createdAt || rec.startedAt || rec.call?.startedAt;
            const dateObj = rawDate ? new Date(rawDate) : null;
            const formattedDate = dateObj && !isNaN(dateObj.getTime())
              ? dateObj.toLocaleDateString('en-IN', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
              })
              : null;
            const formattedTime = dateObj && !isNaN(dateObj.getTime())
              ? dateObj.toLocaleTimeString('en-IN', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: true,
              })
              : null;

            const trRawDate = primaryTranscript?.createdAt || primaryTranscript?.updatedAt;
            const trDateObj = trRawDate ? new Date(trRawDate) : null;
            const formattedTrDate = trDateObj && !isNaN(trDateObj.getTime())
              ? trDateObj.toLocaleDateString('en-IN', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
              })
              : null;
            const formattedTrTime = trDateObj && !isNaN(trDateObj.getTime())
              ? trDateObj.toLocaleTimeString('en-IN', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: true,
              })
              : null;

            const displayDuration =
              audioDurations[rec.id] ??
              (rec.durationSeconds && rec.durationSeconds > 0 ? rec.durationSeconds : null);
            const formattedDuration =
              displayDuration === null
                ? '—'
                : displayDuration >= 60
                ? `${Math.floor(displayDuration / 60)}m ${displayDuration % 60}s`
                : `${displayDuration}s`;

            return (
              <div key={rec.id} className="bg-zinc-900/40 border border-zinc-800/80 rounded-xl p-4 sm:p-5 space-y-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="font-mono text-xs font-semibold text-zinc-200 truncate">{rec.plivoRecordingId}</div>
                    <div className="flex items-center gap-2 text-[11px] text-zinc-400 font-mono flex-wrap">
                      {formattedDate && (
                        <span className="flex items-center gap-1 text-zinc-300">
                          <Clock className="w-3 h-3 text-indigo-400 shrink-0" />
                          {formattedDate} at {formattedTime}
                        </span>
                      )}
                      {formattedDate && <span>•</span>}
                      <span className="text-zinc-500">Duration: {formattedDuration}</span>
                      {rec.call && (
                        <>
                          <span className="text-zinc-600">•</span>
                          <span className="text-zinc-400">{rec.call.from} → {rec.call.to}</span>
                        </>
                      )}
                    </div>
                  </div>
                  {(() => {
                    const badgeStatus = rec.call?.status || rec.status;
                    const badgeClass =
                      badgeStatus === 'completed'
                        ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                        : badgeStatus === 'busy' || badgeStatus === 'no-answer'
                        ? 'bg-amber-500/10 border-amber-500/20 text-amber-400'
                        : badgeStatus === 'failed' || badgeStatus === 'canceled'
                        ? 'bg-rose-500/10 border-rose-500/20 text-rose-400'
                        : 'bg-zinc-800 border-zinc-700 text-zinc-300';
                    return (
                      <span className={`px-2 py-0.5 border rounded text-[10px] font-medium shrink-0 ${badgeClass}`}>
                        {badgeStatus}
                      </span>
                    );
                  })()}
                </div>

                {/* Inline HTML5 Audio Player via Signed Proxy URL */}
                <div className="bg-zinc-950 p-2.5 sm:p-3 rounded-lg border border-zinc-800">
                  <audio
                    controls
                    className="w-full h-8"
                    src={rec.streamUrl}
                    onLoadedMetadata={(e) => {
                      const d = e.currentTarget.duration;
                      if (Number.isFinite(d) && d > 0) {
                        setAudioDurations((prev) => ({ ...prev, [rec.id]: Math.round(d) }));
                      }
                    }}
                  >
                    Your browser does not support audio element.
                  </audio>
                </div>

                {/* Transcription Preview if Available */}
                {primaryTranscript && (
                  <div className="bg-zinc-950/70 p-3 rounded-lg border border-zinc-800/80 space-y-1.5">
                    <div className="flex items-center justify-between text-[10px] flex-wrap gap-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-1.5 py-0.5 rounded font-mono font-medium border bg-emerald-950/80 text-emerald-400 border-emerald-800/60">
                          OpenAI ({primaryTranscript.rawPayload?.model || configuredTranscriptionModel})
                        </span>
                        {formattedTrDate && (
                          <span className="text-zinc-400 font-mono flex items-center gap-1">
                            <Clock className="w-2.5 h-2.5 text-indigo-400 shrink-0" />
                            {formattedTrDate} at {formattedTrTime}
                          </span>
                        )}
                      </div>
                      <span className="text-zinc-500 font-mono">
                        {primaryTranscript.wordCount || 0} words
                      </span>
                    </div>
                    <p className="text-xs text-zinc-300 font-mono line-clamp-3 leading-relaxed whitespace-pre-line">
                      {primaryTranscript.text || '(Empty transcript)'}
                    </p>
                  </div>
                )}

                <div className="flex items-center justify-between pt-2 border-t border-zinc-800/80 gap-2 flex-wrap">
                  <div className="text-[11px] text-zinc-500">Storage: $0.0003/mo</div>
                  <div className="flex gap-2 flex-wrap">
                    {/* Transcribe with Primary OpenAI Model */}
                    <button
                      type="button"
                      onClick={() => handleTriggerTranscription(rec.id, 'openai', configuredTranscriptionModel)}
                      disabled={transcribingRecId === rec.id}
                      className="text-[11px] bg-gradient-to-r from-emerald-600/20 to-teal-600/20 hover:from-emerald-600/30 hover:to-teal-600/30 text-emerald-300 px-2.5 py-1 rounded border border-emerald-500/30 flex items-center gap-1.5 transition disabled:opacity-50 cursor-pointer"
                      title={`Generate high-accuracy transcription using OpenAI primary model (${configuredTranscriptionModel})`}
                    >
                      <Sparkles className="w-3 h-3 text-emerald-400" />
                      <span>
                        {transcribingRecId === rec.id && transcribingProvider === 'openai'
                          ? 'Transcribing...'
                          : (hasTranscription ? `Re-transcribe (${configuredTranscriptionModel})` : `Transcribe (${configuredTranscriptionModel})`)}
                      </span>
                    </button>

                    <a
                      href={rec.streamUrl}
                      download
                      className="text-[11px] bg-zinc-800 hover:bg-zinc-700 text-zinc-300 px-2.5 py-1 rounded border border-zinc-700 flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" /> Download
                    </a>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {totalCount > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-zinc-800/80 text-xs text-zinc-400">
          <div>
            Showing <span className="text-zinc-200 font-medium">{startItem}–{endItem}</span> of{' '}
            <span className="text-zinc-200 font-medium">{totalCount}</span> recordings
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <label className="flex items-center gap-1.5">
              <span>Rows per page:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="bg-zinc-900 border border-zinc-800 rounded-md px-2 py-1 text-xs text-zinc-200 focus:outline-none focus:border-indigo-500/60"
              >
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
              </select>
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1 || loadingPage}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 disabled:opacity-40 flex items-center gap-1 transition"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Prev
              </button>
              <span className="px-2 text-zinc-300">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages || loadingPage}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 disabled:opacity-40 flex items-center gap-1 transition"
              >
                Next <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

