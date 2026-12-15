'use client';

import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Slash,
  Upload,
} from 'lucide-react';
import type { MetaLeadsResponseDto } from './types';

interface MetaLeadsTableProps {
  data: MetaLeadsResponseDto | null;
  loading: boolean;
  syncing: boolean;
  importingCsv: boolean;
  processing: boolean;
  retryingId: string | null;
  hasConnectedPages: boolean;
  filters: {
    q: string;
    status: string;
    pageId: string;
    formId: string;
    campaignId: string;
    page: number;
  };
  onFiltersChange: (next: Partial<MetaLeadsTableProps['filters']>) => void;
  onSyncLeads: (days: number) => void;
  onImportCsv: (file: File) => void;
  onProcessPending: () => void;
  onRetrySubmission: (submissionId: string) => void;
  onOpenLead: (leadId: string) => void;
}

export function MetaLeadsTable({
  data,
  loading,
  syncing,
  importingCsv,
  processing,
  retryingId,
  hasConnectedPages,
  filters,
  onFiltersChange,
  onSyncLeads,
  onImportCsv,
  onProcessPending,
  onRetrySubmission,
  onOpenLead,
}: MetaLeadsTableProps) {
  const [syncDays, setSyncDays] = useState(7);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stats = data?.stats || { total: 0, processed: 0, pending: 0, failed: 0, ignored: 0 };
  const items = data?.items || [];
  const pagination = data?.pagination || { page: 1, pageSize: 25, totalCount: 0, totalPages: 1 };

  const renderStatusBadge = (status: string, assignedToName?: string | null) => {
    if (status === 'processed') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-950/70 border border-emerald-700/60 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
          <CheckCircle2 className="w-3 h-3" />
          Imported{assignedToName ? ` · ${assignedToName}` : ''}
        </span>
      );
    }
    if (status === 'failed') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-950/70 border border-rose-700/60 px-2 py-0.5 text-[11px] font-medium text-rose-300">
          <AlertCircle className="w-3 h-3" />
          Failed
        </span>
      );
    }
    if (status === 'ignored') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-zinc-800 border border-zinc-700 px-2 py-0.5 text-[11px] font-medium text-zinc-300">
          <Slash className="w-3 h-3" />
          Ignored
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-950/70 border border-amber-700/60 px-2 py-0.5 text-[11px] font-medium text-amber-300">
        <Clock className="w-3 h-3" />
        Pending
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* Stats + Sync Controls */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
          <div className="text-lg font-bold text-white">{stats.total}</div>
          <div className="text-[11px] text-zinc-400">Total Meta Leads</div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
          <div className="text-lg font-bold text-emerald-300">{stats.processed}</div>
          <div className="text-[11px] text-zinc-400">Imported</div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
          <div className="text-lg font-bold text-amber-300">{stats.pending}</div>
          <div className="text-[11px] text-zinc-400">Pending</div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
          <div className="text-lg font-bold text-rose-300">{stats.failed}</div>
          <div className="text-[11px] text-zinc-400">Failed</div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
          <div className="text-lg font-bold text-zinc-300">{stats.ignored}</div>
          <div className="text-[11px] text-zinc-400">Ignored</div>
        </div>
      </div>

      {/* Filter & Action Toolbar */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filters.q}
              onChange={(e) => onFiltersChange({ q: e.target.value, page: 1 })}
              placeholder="Search lead name, phone, email, form or campaign..."
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 pl-8 pr-3 py-1.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Sync window"
              value={syncDays}
              onChange={(e) => setSyncDays(Number(e.target.value))}
              className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200"
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
            <button
              type="button"
              disabled={!hasConnectedPages || syncing}
              onClick={() => onSyncLeads(syncDays)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] px-3 py-1.5 text-xs font-semibold text-white transition disabled:opacity-50 cursor-pointer"
            >
              {syncing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              Import Past Leads
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.tsv,text/csv,text/tab-separated-values"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) onImportCsv(file);
              }}
            />
            <button
              type="button"
              disabled={importingCsv}
              onClick={() => fileInputRef.current?.click()}
              title="Upload CSV/TSV exported from Meta Leads Center (Direct, Organic, or >90 days)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 px-3 py-1.5 text-xs font-medium text-white transition disabled:opacity-50 cursor-pointer"
            >
              {importingCsv ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              Import CSV
            </button>

            <button
              type="button"
              disabled={processing}
              onClick={onProcessPending}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 px-3 py-1.5 text-xs font-medium text-white transition disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${processing ? 'animate-spin' : ''}`} />
              Process Pending
            </button>
          </div>
        </div>

        <div className="grid sm:grid-cols-4 gap-2">
          <select
            aria-label="Filter by status"
            value={filters.status}
            onChange={(e) => onFiltersChange({ status: e.target.value, page: 1 })}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200"
          >
            <option value="">All statuses</option>
            <option value="processed">Imported</option>
            <option value="pending">Pending</option>
            <option value="failed">Failed</option>
            <option value="ignored">Ignored</option>
          </select>

          <select
            aria-label="Filter by Facebook Page"
            value={filters.pageId}
            onChange={(e) => onFiltersChange({ pageId: e.target.value, page: 1 })}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200"
          >
            <option value="">All Facebook Pages</option>
            {(data?.facets.pages || [])
              .filter((p) => p.pageId)
              .map((p) => (
                <option key={p.connectionId} value={p.pageId!}>
                  {p.name}
                </option>
              ))}
          </select>

          <select
            aria-label="Filter by Lead Form"
            value={filters.formId}
            onChange={(e) => onFiltersChange({ formId: e.target.value, page: 1 })}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200"
          >
            <option value="">All forms</option>
            {(data?.facets.forms || []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Campaign"
            value={filters.campaignId}
            onChange={(e) => onFiltersChange({ campaignId: e.target.value, page: 1 })}
            className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200"
          >
            <option value="">All campaigns</option>
            {(data?.facets.campaigns || []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 overflow-hidden">
        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading Meta leads...
          </div>
        ) : items.length === 0 ? (
          <div className="py-12 text-center text-xs text-zinc-400 px-4">
            <p className="font-medium text-zinc-200">No Meta leads recorded yet</p>
            <p className="mt-1 text-zinc-500">
              Connect a Facebook Page and submit a Lead Ad test (or click Import Past Leads above) to see leads appear here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse min-w-[920px]">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-950/70 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  <th className="py-3 px-4">Received</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Page &amp; Form</th>
                  <th className="py-3 px-4">Campaign &amp; Ad</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70 text-zinc-200">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-zinc-800/30 align-top">
                    <td className="py-3 px-4 whitespace-nowrap text-zinc-400">
                      <div>{new Date(item.createdAt).toLocaleDateString()}</div>
                      <div className="text-[11px] text-zinc-500">
                        {new Date(item.createdAt).toLocaleTimeString()}
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <div className="font-semibold text-white">
                        {item.customerName || `Lead #${item.externalId}`}
                      </div>
                      <div className="text-[11px] font-mono text-emerald-400 mt-0.5">
                        {item.customerPhone || '—'}
                      </div>
                      <div className="text-[11px] text-zinc-400 truncate max-w-[200px]">
                        {item.customerEmail || '—'}
                      </div>
                      {item.submittedFields && Object.keys(item.submittedFields).length > 0 && (
                        <details className="mt-1.5 text-[11px] text-zinc-400">
                          <summary className="cursor-pointer text-zinc-300 hover:text-white select-none">
                            View {Object.keys(item.submittedFields).length} submitted field(s)
                          </summary>
                          <dl className="mt-1 space-y-0.5 rounded-lg border border-zinc-800 bg-zinc-950/70 p-2 max-w-[260px]">
                            {Object.entries(item.submittedFields).map(([k, v]) => (
                              <div key={k} className="flex gap-1.5">
                                <dt className="text-zinc-500 shrink-0">{k}:</dt>
                                <dd className="text-zinc-200 break-words">{v || '—'}</dd>
                              </div>
                            ))}
                          </dl>
                        </details>
                      )}
                    </td>

                    <td className="py-3 px-4">
                      <div className="font-medium text-zinc-200">{item.pageName}</div>
                      <div className="text-[11px] text-zinc-400">
                        {item.formName || (item.formId ? `Form ${item.formId}` : 'Lead form')}
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <div className="text-zinc-200">
                        {item.campaignName || (item.campaignId ? `Campaign ${item.campaignId}` : '—')}
                      </div>
                      {(item.adName || item.adId) && (
                        <div className="text-[11px] text-zinc-500">
                          Ad: {item.adName || item.adId}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4 space-y-1">
                      {renderStatusBadge(item.status, item.assignedTo?.name)}
                      {item.error && (
                        <p className="text-[11px] text-amber-300/90 max-w-xs whitespace-pre-wrap">
                          {item.error}
                        </p>
                      )}
                    </td>

                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        {item.status === 'failed' && (
                          <button
                            type="button"
                            disabled={retryingId === item.id}
                            onClick={() => onRetrySubmission(item.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-50 cursor-pointer"
                          >
                            {retryingId === item.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <RotateCcw className="w-3 h-3" />
                            )}
                            Retry
                          </button>
                        )}
                        {item.leadId && (
                          <button
                            type="button"
                            onClick={() => onOpenLead(item.leadId!)}
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-950/50 hover:bg-indigo-900/60 px-2.5 py-1 text-[11px] font-medium text-indigo-200 cursor-pointer"
                          >
                            <span>Open lead</span>
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {pagination.totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-zinc-800 px-4 py-2.5 text-xs text-zinc-400">
            <span>
              Page {pagination.page} of {pagination.totalPages} ({pagination.totalCount} total)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1}
                onClick={() => onFiltersChange({ page: pagination.page - 1 })}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => onFiltersChange({ page: pagination.page + 1 })}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 disabled:opacity-40 cursor-pointer"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
