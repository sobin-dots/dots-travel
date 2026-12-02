'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  Unplug,
} from 'lucide-react';
import type { MetaPageDto } from './types';

interface PageConnectListProps {
  hasAccount: boolean;
  pages: MetaPageDto[];
  loading: boolean;
  busyPageId: string | null;
  onRefresh: () => void;
  onConnectPage: (pageId: string) => void;
  onDisconnectPage: (pageId: string) => void;
}

export function PageConnectList({
  hasAccount,
  pages,
  loading,
  busyPageId,
  onRefresh,
  onConnectPage,
  onDisconnectPage,
}: PageConnectListProps) {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return pages;
    return pages.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.id.includes(q) ||
        (p.category || '').toLowerCase().includes(q)
    );
  }, [pages, search]);

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-full bg-[#1877F2] flex items-center justify-center text-white text-xs font-bold">
            <Globe className="w-3.5 h-3.5" aria-hidden="true" />
          </div>
          <h3 className="text-sm font-semibold text-white">
            Which Facebook page do you want to connect?
          </h3>
        </div>

        {hasAccount && (
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 hover:bg-zinc-800 px-2.5 py-1.5 text-[11px] text-zinc-300 transition disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh Pages
          </button>
        )}
      </div>

      <div className="relative">
        <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          disabled={!hasAccount}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search for a page"
          className="w-full rounded-lg border border-zinc-700 bg-zinc-950 pl-8 pr-3 py-2 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-indigo-500 disabled:opacity-50"
        />
      </div>

      {!hasAccount ? (
        <div className="rounded-lg border border-dashed border-zinc-800 bg-zinc-950/50 py-8 text-center text-xs text-zinc-500">
          Connect your Facebook account above to browse and link your Facebook Pages.
        </div>
      ) : loading && pages.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading Facebook Pages...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-zinc-800 bg-zinc-950/50 py-6 text-center text-xs text-zinc-500">
          {pages.length === 0
            ? 'No Facebook Pages were returned. Confirm your Facebook account has admin access to at least one Page.'
            : 'No Facebook Pages match your search.'}
        </div>
      ) : (
        <div className="max-h-72 overflow-y-auto divide-y divide-zinc-800/70 rounded-xl border border-zinc-800 bg-zinc-950/70">
          {filtered.map((page) => {
            const isBusy = busyPageId === page.id;
            const hasWarning = page.connected && page.status && page.status !== 'active';

            return (
              <div
                key={page.id}
                className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-zinc-900/60 transition"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  {page.pictureUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={page.pictureUrl}
                      alt={page.name}
                      className="w-8 h-8 rounded-full border border-zinc-700 object-cover shrink-0"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-indigo-950 border border-indigo-800/60 flex items-center justify-center text-xs font-bold text-indigo-300 shrink-0">
                      {page.name.slice(0, 2).toUpperCase()}
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-white truncate">
                        {page.name}
                      </span>
                      {page.connected && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium border ${
                            hasWarning
                              ? 'bg-amber-950/60 text-amber-300 border-amber-700/60'
                              : 'bg-emerald-950/60 text-emerald-300 border-emerald-700/60'
                          }`}
                        >
                          {hasWarning ? (
                            <AlertTriangle className="w-2.5 h-2.5" />
                          ) : (
                            <CheckCircle2 className="w-2.5 h-2.5" />
                          )}
                          {hasWarning ? 'Needs attention' : 'Receiving leads'}
                        </span>
                      )}
                      {!page.canManageLeads && !page.connected && (
                        <span className="rounded-full px-2 py-0.5 text-[10px] bg-zinc-800 text-amber-300 border border-zinc-700">
                          Check Page role
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-zinc-500 truncate">
                      ID {page.id}
                      {page.category ? ` · ${page.category}` : ''}
                      {page.lastReceivedAt
                        ? ` · Last lead ${new Date(page.lastReceivedAt).toLocaleString()}`
                        : page.connected
                          ? ' · Subscribed to leadgen webhook'
                          : ''}
                    </p>
                    {hasWarning && page.statusMessage && (
                      <p className="text-[11px] text-amber-300/90 mt-0.5">{page.statusMessage}</p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {page.connected ? (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onConnectPage(page.id)}
                        className="rounded-lg border border-indigo-600/50 bg-indigo-950/50 hover:bg-indigo-900/60 px-2.5 py-1.5 text-xs font-medium text-indigo-200 transition disabled:opacity-50 cursor-pointer"
                      >
                        {isBusy ? 'Saving...' : 'Sync settings'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onDisconnectPage(page.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-rose-950/50 hover:border-rose-700/60 hover:text-rose-300 px-2.5 py-1.5 text-xs text-zinc-300 transition disabled:opacity-50 cursor-pointer"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Unplug className="w-3 h-3" />
                        )}
                        Disconnect
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onConnectPage(page.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600 border border-indigo-500/40 hover:border-indigo-500 px-3 py-1.5 text-xs font-semibold text-indigo-200 hover:text-white transition disabled:opacity-50 cursor-pointer"
                    >
                      {isBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                      Connect
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
