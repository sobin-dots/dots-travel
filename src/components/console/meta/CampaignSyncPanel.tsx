'use client';

import React, { useMemo, useState } from 'react';
import { HelpCircle, Loader2, Search } from 'lucide-react';
import type { MetaCampaignDto } from './types';

interface CampaignSyncPanelProps {
  adAccountSelected: boolean;
  syncAllCampaigns: boolean;
  onToggleSyncAll: (syncAll: boolean) => void;
  campaigns: MetaCampaignDto[];
  selectedCampaignIds: string[];
  onToggleCampaign: (campaignId: string) => void;
  onSelectAllCampaigns: () => void;
  onClearCampaigns: () => void;
  loading: boolean;
}

export function CampaignSyncPanel({
  adAccountSelected,
  syncAllCampaigns,
  onToggleSyncAll,
  campaigns,
  selectedCampaignIds,
  onToggleCampaign,
  onSelectAllCampaigns,
  onClearCampaigns,
  loading,
}: CampaignSyncPanelProps) {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return campaigns;
    return campaigns.filter(
      (c) => c.name.toLowerCase().includes(q) || c.id.includes(q)
    );
  }, [campaigns, search]);

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-semibold text-white">Choose which campaigns to sync</h3>
          <span
            title="When enabled, all Lead Ad campaigns from your connected Pages sync into Enquiries. Turn off to select only specific campaigns."
            className="text-zinc-500"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </span>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={syncAllCampaigns}
          aria-label="Sync all campaigns"
          onClick={() => onToggleSyncAll(!syncAllCampaigns)}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
            syncAllCampaigns ? 'bg-indigo-600' : 'bg-zinc-700'
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
              syncAllCampaigns ? 'translate-x-5' : 'translate-x-1'
            }`}
          />
        </button>
      </div>

      {syncAllCampaigns ? (
        <p className="text-xs text-zinc-400">
          {adAccountSelected
            ? 'All Lead Ads campaigns on your selected Meta ad account & connected Pages will sync automatically.'
            : 'Select a Meta ads account above to view or filter specific campaigns. All leads from connected Pages will sync by default.'}
        </p>
      ) : !adAccountSelected ? (
        <p className="text-xs text-amber-300/90">
          Select a Meta ads account above to see which campaigns can sync.
        </p>
      ) : loading ? (
        <div className="flex items-center gap-2 py-3 text-xs text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading campaigns...
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search campaigns..."
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 pl-8 pr-3 py-1.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={onSelectAllCampaigns}
                className="text-indigo-400 hover:underline cursor-pointer"
              >
                Select all ({campaigns.length})
              </button>
              <span className="text-zinc-700">·</span>
              <button
                type="button"
                onClick={onClearCampaigns}
                className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className="text-xs text-zinc-500 py-2">
              {campaigns.length === 0
                ? 'No campaigns found in this ad account.'
                : 'No campaigns match your search.'}
            </p>
          ) : (
            <div className="max-h-48 overflow-y-auto divide-y divide-zinc-800/60 rounded-lg border border-zinc-800 bg-zinc-950/70">
              {filtered.map((campaign) => {
                const checked = selectedCampaignIds.includes(campaign.id);
                return (
                  <label
                    key={campaign.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-zinc-900/70 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => onToggleCampaign(campaign.id)}
                        className="rounded border-zinc-600 bg-zinc-900 text-indigo-500 focus:ring-indigo-500"
                      />
                      <div className="min-w-0">
                        <div className="text-zinc-100 font-medium truncate">{campaign.name}</div>
                        <div className="text-[11px] text-zinc-500 font-mono">
                          ID {campaign.id}
                          {campaign.objective ? ` · ${campaign.objective}` : ''}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        (campaign.effectiveStatus || campaign.status) === 'ACTIVE'
                          ? 'bg-emerald-950/70 text-emerald-300 border border-emerald-800/60'
                          : 'bg-zinc-800 text-zinc-400 border border-zinc-700'
                      }`}
                    >
                      {campaign.effectiveStatus || campaign.status}
                    </span>
                  </label>
                );
              })}
            </div>
          )}

          <p className="text-[11px] text-zinc-500">
            {selectedCampaignIds.length} campaign(s) selected. Leads from other campaigns will be recorded as ignored.
          </p>
        </div>
      )}
    </div>
  );
}
