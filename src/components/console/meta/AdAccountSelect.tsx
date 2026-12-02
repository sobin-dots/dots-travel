'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ExternalLink, Loader2, Search, X } from 'lucide-react';
import type { MetaAdAccountDto } from './types';

interface AdAccountSelectProps {
  adAccounts: MetaAdAccountDto[];
  selectedId: string;
  onSelect: (adAccount: MetaAdAccountDto | null) => void;
  loading: boolean;
  disabled: boolean;
}

export function AdAccountSelect({
  adAccounts,
  selectedId,
  onSelect,
  loading,
  disabled,
}: AdAccountSelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [open]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return adAccounts;
    return adAccounts.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q) ||
        (a.businessName || '').toLowerCase().includes(q)
    );
  }, [adAccounts, search]);

  const selected = adAccounts.find((a) => a.id === selectedId) || null;

  return (
    <div ref={containerRef} className="space-y-1.5 relative">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-semibold text-zinc-200">Select a Meta ads account</label>
        <a
          href="https://www.facebook.com/business/help/910137316041095"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-400 hover:underline"
        >
          How to create a Meta ads account?
          <ExternalLink className="w-3 h-3" />
        </a>
      </div>

      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setOpen((prev) => !prev);
          setSearch('');
        }}
        className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-left text-xs text-zinc-200 flex items-center justify-between gap-2 hover:border-zinc-600 transition disabled:opacity-50 cursor-pointer"
      >
        <span className="truncate">
          {loading
            ? 'Loading Meta ad accounts...'
            : selected
              ? `${selected.name} (${selected.id}${selected.currency ? ` · ${selected.currency}` : ''})`
              : disabled
                ? 'Connect Facebook above to load your Meta ad accounts'
                : adAccounts.length === 0
                  ? 'No Meta ad accounts found on this Facebook user'
                  : 'Search ad account...'}
        </span>
        {loading ? (
          <Loader2 className="w-4 h-4 text-zinc-400 animate-spin shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
        )}
      </button>

      {open && !disabled && (
        <div className="absolute left-0 right-0 z-30 mt-1 rounded-xl border border-zinc-700 bg-zinc-900 shadow-2xl overflow-hidden">
          <div className="p-2 border-b border-zinc-800 flex items-center gap-2 bg-zinc-950/70">
            <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            <input
              type="text"
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by ad account name or ID..."
              className="w-full bg-transparent text-xs text-white placeholder-zinc-500 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="text-zinc-500 hover:text-zinc-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="max-h-56 overflow-y-auto divide-y divide-zinc-800/60">
            {selected && (
              <button
                type="button"
                onClick={() => {
                  onSelect(null);
                  setOpen(false);
                }}
                className="w-full px-3.5 py-2 text-left text-xs text-zinc-400 hover:bg-zinc-800/60 transition cursor-pointer"
              >
                Clear ad account selection
              </button>
            )}
            {filtered.length === 0 ? (
              <div className="px-3.5 py-4 text-center text-xs text-zinc-500">
                No matching ad accounts found.
              </div>
            ) : (
              filtered.map((acc) => {
                const isSelected = acc.id === selectedId;
                return (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => {
                      onSelect(acc);
                      setOpen(false);
                    }}
                    className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 hover:bg-zinc-800/70 transition cursor-pointer ${
                      isSelected ? 'bg-indigo-950/40 text-indigo-200' : 'text-zinc-200'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{acc.name}</div>
                      <div className="text-[11px] text-zinc-400 font-mono">
                        {acc.id}
                        {acc.currency ? ` · ${acc.currency}` : ''}
                        {acc.businessName ? ` · ${acc.businessName}` : ''}
                      </div>
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-indigo-400 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
