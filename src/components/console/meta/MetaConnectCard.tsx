'use client';

import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  UserCheck,
} from 'lucide-react';
import type { MetaAccountDto } from './types';

interface MetaConnectCardProps {
  accounts: MetaAccountDto[];
  selectedAccountId: string;
  onSelectAccount: (accountId: string) => void;
  onConnectFacebook: () => void;
  onDisconnectAccount: (accountId: string) => void;
  connecting: boolean;
  disconnectingId: string | null;
  appConfigured: boolean;
}

export function MetaConnectCard({
  accounts,
  selectedAccountId,
  onSelectAccount,
  onConnectFacebook,
  onDisconnectAccount,
  connecting,
  disconnectingId,
  appConfigured,
}: MetaConnectCardProps) {
  const needsReauthAccount = accounts.find((acc) => acc.status !== 'active');

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-white">Manage accounts</h2>
          <p className="text-xs text-zinc-400">
            We recommend connecting 1 Facebook account with Page &amp; Ad Manager access to start with.
          </p>
        </div>

        <button
          type="button"
          disabled={!appConfigured || connecting}
          onClick={onConnectFacebook}
          className="inline-flex items-center gap-2 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition disabled:opacity-50 cursor-pointer"
        >
          {connecting ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : accounts.length > 0 ? (
            <Plus className="w-3.5 h-3.5" />
          ) : (
            <UserCheck className="w-3.5 h-3.5" />
          )}
          <span>{accounts.length > 0 ? 'Add / Reconnect Facebook' : 'Connect Facebook'}</span>
        </button>
      </div>

      {needsReauthAccount && (
        <div className="rounded-lg border border-amber-700/60 bg-amber-950/40 p-3 text-xs text-amber-200 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Reconnect required for {needsReauthAccount.name}</p>
              <p className="text-amber-300/90 mt-0.5">
                {needsReauthAccount.lastError ||
                  'Facebook session expired or permissions were changed. Click Reconnect Facebook to restore lead sync.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={!appConfigured || connecting}
            onClick={onConnectFacebook}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 px-3 py-1.5 text-xs font-semibold text-amber-200 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reconnect
          </button>
        </div>
      )}

      {accounts.length > 0 && (
        <div className="space-y-2 pt-1">
          {accounts.map((acc) => {
            const isSelected = acc.id === selectedAccountId;
            const isActive = acc.status === 'active';
            const isDisconnecting = disconnectingId === acc.id;

            return (
              <div
                key={acc.id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5 transition ${
                  isSelected
                    ? 'border-indigo-500/60 bg-indigo-950/20'
                    : 'border-zinc-800 bg-zinc-950/60 hover:border-zinc-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectAccount(acc.id)}
                  className="flex items-center gap-3 text-left flex-1 min-w-[180px] cursor-pointer"
                >
                  {acc.pictureUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={acc.pictureUrl}
                      alt={acc.name}
                      className="w-8 h-8 rounded-full border border-zinc-700 object-cover shrink-0"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-[#1877F2]/20 border border-[#1877F2]/40 flex items-center justify-center text-xs font-bold text-[#5EA2FF] shrink-0">
                      {acc.name.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-white truncate">{acc.name}</span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium border ${
                          isActive
                            ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700/60'
                            : 'bg-amber-950/60 text-amber-300 border-amber-700/60'
                        }`}
                      >
                        {isActive ? (
                          <CheckCircle2 className="w-2.5 h-2.5" />
                        ) : (
                          <AlertTriangle className="w-2.5 h-2.5" />
                        )}
                        {isActive ? 'Connected' : 'Reconnect required'}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400">
                      FB ID {acc.fbUserId}
                      {acc.tokenExpiresAt
                        ? ` · Token expires ${new Date(acc.tokenExpiresAt).toLocaleDateString()}`
                        : ''}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={isDisconnecting}
                  onClick={() => onDisconnectAccount(acc.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-rose-950/50 hover:border-rose-700/60 hover:text-rose-300 px-2.5 py-1.5 text-xs text-zinc-300 transition disabled:opacity-50 cursor-pointer"
                >
                  {isDisconnecting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <LogOut className="w-3.5 h-3.5" />
                  )}
                  Disconnect
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
