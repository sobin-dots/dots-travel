'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  Loader2,
  Megaphone,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useConsole } from '@/context/ConsoleContext';
import { MetaConnectCard } from '@/components/console/meta/MetaConnectCard';
import { AdAccountSelect } from '@/components/console/meta/AdAccountSelect';
import { CampaignSyncPanel } from '@/components/console/meta/CampaignSyncPanel';
import { PageConnectList } from '@/components/console/meta/PageConnectList';
import { MetaLeadsTable } from '@/components/console/meta/MetaLeadsTable';
import type {
  MetaAdAccountDto,
  MetaCampaignDto,
  MetaLeadsResponseDto,
  MetaPageDto,
  MetaStatusDto,
} from '@/components/console/meta/types';

export default function MetaAdsSettingsPage() {
  const { authFetch, bearerToken, currentOrg, fetchData, handleSelectLead } = useConsole();
  const router = useRouter();
  const admin = ['owner', 'admin'].includes(currentOrg?.role);

  const [tab, setTab] = useState<'connection' | 'leads'>('connection');
  const [statusData, setStatusData] = useState<MetaStatusDto | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);

  const [selectedAccountId, setSelectedAccountId] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('accountId') || '';
  });
  const [adAccounts, setAdAccounts] = useState<MetaAdAccountDto[]>([]);
  const [loadingAdAccounts, setLoadingAdAccounts] = useState(false);
  const [selectedAdAccountId, setSelectedAdAccountId] = useState('');
  const [selectedAdAccountName, setSelectedAdAccountName] = useState('');

  const [campaigns, setCampaigns] = useState<MetaCampaignDto[]>([]);
  const [loadingCampaigns, setLoadingCampaigns] = useState(false);
  const [syncAllCampaigns, setSyncAllCampaigns] = useState(true);
  const [selectedCampaignIds, setSelectedCampaignIds] = useState<string[]>([]);

  const [pages, setPages] = useState<MetaPageDto[]>([]);
  const [loadingPages, setLoadingPages] = useState(false);

  const [connectingFb, setConnectingFb] = useState(false);
  const [disconnectingAccountId, setDisconnectingAccountId] = useState<string | null>(null);
  const [busyPageId, setBusyPageId] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);

  const [leadsData, setLeadsData] = useState<MetaLeadsResponseDto | null>(null);
  const [loadingLeads, setLoadingLeads] = useState(false);
  const [syncingLeads, setSyncingLeads] = useState(false);
  const [importingCsv, setImportingCsv] = useState(false);
  const [processingPending, setProcessingPending] = useState(false);
  const [retryingSubmissionId, setRetryingSubmissionId] = useState<string | null>(null);
  const [leadFilters, setLeadFilters] = useState({
    q: '',
    status: '',
    pageId: '',
    formId: '',
    campaignId: '',
    page: 1,
  });

  const [error, setError] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('error') || '';
  });
  const [notice, setNotice] = useState(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('connected') === '1'
      ? 'Facebook account connected. Select your Ad Account and Pages below.'
      : '';
  });
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await authFetch('/api/v1/meta/status');
      const json = (await res.json().catch(() => null)) as
        | (MetaStatusDto & { error?: string })
        | null;
      if (!res.ok || !json) {
        throw new Error(json?.error || `Failed to load Meta status (${res.status})`);
      }
      setStatusData(json);

      // Initialize default account / ad account / campaign preferences from saved workspace state
      if (json.accounts.length > 0) {
        setSelectedAccountId((prev) =>
          prev && json.accounts.some((a) => a.id === prev) ? prev : json.accounts[0].id
        );
      } else {
        setSelectedAccountId('');
        setAdAccounts([]);
        setPages([]);
      }

      const firstConnected = json.connections.find((c) => c.enabled && c.externalPageId);
      if (firstConnected) {
        setSelectedAdAccountId((prev) => prev || firstConnected.adAccountId || '');
        setSelectedAdAccountName((prev) => prev || firstConnected.adAccountName || '');
        setSyncAllCampaigns(firstConnected.syncAllCampaigns);
        setSelectedCampaignIds(firstConnected.campaignIds || []);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load Meta Ads status');
    } finally {
      setLoadingStatus(false);
    }
  }, [authFetch]);

  const loadAdAccountsAndPages = useCallback(
    async (accountId: string) => {
      if (!accountId) return;
      setLoadingAdAccounts(true);
      setLoadingPages(true);
      try {
        const [adRes, pageRes] = await Promise.all([
          authFetch(`/api/v1/meta/ad-accounts?accountId=${encodeURIComponent(accountId)}`),
          authFetch(`/api/v1/meta/pages?accountId=${encodeURIComponent(accountId)}`),
        ]);
        const adJson = (await adRes.json().catch(() => null)) as {
          adAccounts?: MetaAdAccountDto[];
          error?: string;
        } | null;
        const pageJson = (await pageRes.json().catch(() => null)) as {
          pages?: MetaPageDto[];
          error?: string;
        } | null;

        if (adRes.ok && adJson?.adAccounts) {
          setAdAccounts(adJson.adAccounts);
        } else if (adJson?.error) {
          setError(adJson.error);
        }

        if (pageRes.ok && pageJson?.pages) {
          setPages(pageJson.pages);
        } else if (pageJson?.error) {
          setError(pageJson.error);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Unable to load Facebook assets');
      } finally {
        setLoadingAdAccounts(false);
        setLoadingPages(false);
      }
    },
    [authFetch]
  );

  const loadCampaigns = useCallback(
    async (accountId: string, adAccountId: string) => {
      if (!accountId || !adAccountId) {
        setCampaigns([]);
        return;
      }
      setLoadingCampaigns(true);
      try {
        const res = await authFetch(
          `/api/v1/meta/campaigns?accountId=${encodeURIComponent(accountId)}&adAccountId=${encodeURIComponent(adAccountId)}`
        );
        const json = (await res.json().catch(() => null)) as {
          campaigns?: MetaCampaignDto[];
          error?: string;
        } | null;
        if (!res.ok) throw new Error(json?.error || 'Could not load campaigns');
        setCampaigns(json?.campaigns || []);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not load Meta campaigns');
      } finally {
        setLoadingCampaigns(false);
      }
    },
    [authFetch]
  );

  const loadLeads = useCallback(async () => {
    setLoadingLeads(true);
    try {
      const qs = new URLSearchParams({
        page: String(leadFilters.page),
        pageSize: '25',
      });
      if (leadFilters.q.trim()) qs.set('q', leadFilters.q.trim());
      if (leadFilters.status) qs.set('status', leadFilters.status);
      if (leadFilters.pageId) qs.set('pageId', leadFilters.pageId);
      if (leadFilters.formId) qs.set('formId', leadFilters.formId);
      if (leadFilters.campaignId) qs.set('campaignId', leadFilters.campaignId);

      const res = await authFetch(`/api/v1/meta/leads?${qs.toString()}`);
      const json = (await res.json().catch(() => null)) as
        | (MetaLeadsResponseDto & { error?: string })
        | null;
      if (!res.ok || !json) throw new Error(json?.error || 'Could not load Meta leads');
      setLeadsData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load Meta leads');
    } finally {
      setLoadingLeads(false);
    }
  }, [authFetch, leadFilters]);

  // Clean OAuth callback params from address bar without synchronous setState
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.has('connected') || sp.has('error') || sp.has('accountId')) {
      window.history.replaceState({}, '', '/console/settings/meta-ads');
    }
  }, []);

  useEffect(() => {
    if (!bearerToken || !admin) return;
    const timer = setTimeout(() => {
      void loadStatus();
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bearerToken, admin, currentOrg?.id]);

  useEffect(() => {
    if (!bearerToken || !admin || !selectedAccountId) return;
    const acc = statusData?.accounts.find((a) => a.id === selectedAccountId);
    if (!acc || acc.status !== 'active') return;
    const timer = setTimeout(() => {
      void loadAdAccountsAndPages(selectedAccountId);
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bearerToken, admin, selectedAccountId, statusData?.accounts.length]);

  useEffect(() => {
    if (!bearerToken || !admin) return;
    const timer = setTimeout(() => {
      if (selectedAccountId && selectedAdAccountId) {
        void loadCampaigns(selectedAccountId, selectedAdAccountId);
      } else {
        setCampaigns([]);
      }
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bearerToken, admin, selectedAccountId, selectedAdAccountId]);

  useEffect(() => {
    if (!bearerToken || !admin || tab !== 'leads') return;
    const timer = setTimeout(() => {
      void loadLeads();
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bearerToken, admin, tab, leadFilters]);

  const handleCopy = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    });
  };

  const handleConnectFacebook = async () => {
    setConnectingFb(true);
    setError('');
    try {
      const res = await authFetch('/api/v1/meta/oauth/start', { method: 'POST' });
      const json = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (!res.ok || !json?.url) {
        throw new Error(json?.error || 'Unable to start Facebook login');
      }
      window.location.href = json.url;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to start Facebook login');
      setConnectingFb(false);
    }
  };

  const handleDisconnectAccount = async (accountId: string) => {
    setDisconnectingAccountId(accountId);
    setError('');
    setNotice('');
    try {
      const res = await authFetch(`/api/v1/meta/accounts/${accountId}`, { method: 'DELETE' });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(json?.error || 'Could not disconnect Facebook account');
      setNotice('Facebook account disconnected.');
      await loadStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not disconnect Facebook account');
    } finally {
      setDisconnectingAccountId(null);
    }
  };

  const handleConnectPage = async (pageId: string) => {
    setBusyPageId(pageId);
    setError('');
    setNotice('');
    try {
      const res = await authFetch(`/api/v1/meta/pages/${pageId}/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          metaAccountId: selectedAccountId || undefined,
          adAccountId: selectedAdAccountId || null,
          adAccountName: selectedAdAccountName || null,
          syncAllCampaigns,
          campaignIds: syncAllCampaigns ? [] : selectedCampaignIds,
        }),
      });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(json?.error || 'Could not connect Facebook Page');
      setNotice('Facebook Page connected and subscribed to live leadgen webhooks.');
      await Promise.all([loadStatus(), loadAdAccountsAndPages(selectedAccountId)]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not connect Facebook Page');
    } finally {
      setBusyPageId(null);
    }
  };

  const handleDisconnectPage = async (pageId: string) => {
    setBusyPageId(pageId);
    setError('');
    setNotice('');
    try {
      const res = await authFetch(`/api/v1/meta/pages/${pageId}`, { method: 'DELETE' });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(json?.error || 'Could not disconnect Page');
      setNotice('Facebook Page disconnected.');
      await Promise.all([loadStatus(), loadAdAccountsAndPages(selectedAccountId)]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not disconnect Page');
    } finally {
      setBusyPageId(null);
    }
  };

  const connectedPages = (statusData?.connections || []).filter(
    (c) => c.enabled && c.externalPageId
  );

  const handleGetStarted = async () => {
    setSavingAll(true);
    setError('');
    setNotice('');
    try {
      for (const conn of connectedPages) {
        if (!conn.externalPageId) continue;
        const res = await authFetch(`/api/v1/meta/pages/${conn.externalPageId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            adAccountId: selectedAdAccountId || null,
            adAccountName: selectedAdAccountName || null,
            syncAllCampaigns,
            campaignIds: syncAllCampaigns ? [] : selectedCampaignIds,
          }),
        });
        if (!res.ok) {
          const json = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(json?.error || 'Could not save Page sync settings');
        }
      }
      await Promise.all([loadStatus(), fetchData()]);
      setNotice('Meta Ads settings saved. Incoming leads will now appear below.');
      setTab('leads');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save Meta Ads configuration');
    } finally {
      setSavingAll(false);
    }
  };

  const handleSyncLeads = async (days: number) => {
    setSyncingLeads(true);
    setError('');
    setNotice('');
    try {
      const res = await authFetch('/api/v1/meta/leads/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days }),
      });
      const json = (await res.json().catch(() => null)) as {
        discovered?: number;
        processed?: number;
        imported?: number;
        failed?: number;
        ignored?: number;
        errors?: string[];
        error?: string;
      } | null;
      if (!res.ok) throw new Error(json?.error || 'Sync failed');
      const discovered = json?.discovered ?? 0;
      const imported = json?.imported ?? json?.processed ?? 0;
      const failed = json?.failed ?? 0;
      const ignored = json?.ignored ?? 0;
      const parts = [`${discovered} found`, `${imported} imported`];
      if (failed > 0) parts.push(`${failed} failed`);
      if (ignored > 0) parts.push(`${ignored} ignored`);
      const warnText = json?.errors?.length ? ` (${json.errors[0]})` : '';
      const summary = `Synced Meta leads: ${parts.join(', ')}${warnText}.`;
      if (failed > 0 && imported === 0) {
        setError(summary);
      } else {
        setNotice(summary);
      }
      await Promise.all([loadLeads(), loadStatus(), fetchData()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sync failed');
    } finally {
      setSyncingLeads(false);
    }
  };

  const handleImportCsv = async (file: File) => {
    setImportingCsv(true);
    setError('');
    setNotice('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      const selectedConn = leadFilters.pageId
        ? connectedPages.find((c) => c.externalPageId === leadFilters.pageId)
        : connectedPages.length === 1
          ? connectedPages[0]
          : undefined;
      if (selectedConn?.id) {
        formData.append('connectionId', selectedConn.id);
      }

      const res = await authFetch('/api/v1/meta/leads/import-csv', {
        method: 'POST',
        body: formData,
      });
      const json = (await res.json().catch(() => null)) as {
        totalRows?: number;
        imported?: number;
        duplicates?: number;
        failed?: number;
        errors?: string[];
        error?: string;
      } | null;
      if (!res.ok) throw new Error(json?.error || 'CSV import failed');

      const imported = json?.imported ?? 0;
      const duplicates = json?.duplicates ?? 0;
      const failed = json?.failed ?? 0;
      const warnText = json?.errors?.length ? ` (${json.errors[0]})` : '';
      const summary = `Imported ${imported} Meta lead(s) from CSV (${duplicates} duplicate(s) skipped, ${failed} failed)${warnText}.`;
      if (imported === 0 && failed > 0) {
        setError(summary);
      } else {
        setNotice(summary);
      }
      await Promise.all([loadLeads(), loadStatus(), fetchData()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'CSV import failed');
    } finally {
      setImportingCsv(false);
    }
  };

  const handleProcessPending = async () => {
    setProcessingPending(true);
    setError('');
    try {
      const res = await authFetch('/api/v1/lead-intake/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = (await res.json().catch(() => null)) as {
        processed?: number;
        error?: string;
      } | null;
      if (!res.ok) throw new Error(json?.error || 'Failed to process pending submissions');
      setNotice(`Processed ${json?.processed ?? 0} pending submission(s).`);
      await Promise.all([loadLeads(), loadStatus(), fetchData()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to process pending submissions');
    } finally {
      setProcessingPending(false);
    }
  };

  const handleRetrySubmission = async (submissionId: string) => {
    setRetryingSubmissionId(submissionId);
    setError('');
    try {
      const retryRes = await authFetch('/api/v1/lead-intake', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry', id: submissionId }),
      });
      if (!retryRes.ok) {
        const j = (await retryRes.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error || 'Could not queue retry');
      }
      await authFetch('/api/v1/lead-intake/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      await Promise.all([loadLeads(), loadStatus(), fetchData()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Retry failed');
    } finally {
      setRetryingSubmissionId(null);
    }
  };

  const handleOpenLead = (leadId: string) => {
    handleSelectLead(leadId);
    router.push(`/console/leads?leadId=${leadId}`);
  };

  if (!admin) {
    return (
      <div className="p-8 text-center bg-zinc-900 border border-zinc-800 rounded-2xl max-w-xl mx-auto my-12">
        <ShieldCheck className="w-12 h-12 text-zinc-500 mx-auto mb-3" />
        <h2 className="text-lg font-semibold text-white">Access Restricted</h2>
        <p className="text-sm text-zinc-400 mt-1">
          Meta Ads connections and lead sync settings are reserved for owners and administrators.
        </p>
      </div>
    );
  }

  const dashboardUrls = statusData
    ? [
        { key: 'oauth', label: 'Valid OAuth Redirect URI', value: statusData.oauthCallbackUrl },
        { key: 'webhook', label: 'Page Webhook Callback URL', value: statusData.webhookUrl },
        { key: 'deauth', label: 'Deauthorize Callback URL', value: statusData.deauthorizeUrl },
        { key: 'delete', label: 'Data Deletion Callback URL', value: statusData.dataDeletionUrl },
        { key: 'privacy', label: 'Privacy Policy URL', value: statusData.privacyPolicyUrl },
        { key: 'terms', label: 'Terms of Service URL', value: statusData.termsUrl },
      ]
    : [];

  const renderUrlGrid = (borderClass: string, marginTopClass = '') => (
    <div className={`grid sm:grid-cols-2 gap-2 ${marginTopClass}`}>
      {dashboardUrls.map((item) => (
        <div
          key={item.key}
          className={`rounded-lg border ${borderClass} bg-zinc-950/80 px-3 py-2 flex items-center justify-between gap-2`}
        >
          <div className="min-w-0">
            <div className="text-[10px] text-zinc-400">{item.label}</div>
            <div className="font-mono text-[11px] text-zinc-200 truncate">{item.value}</div>
          </div>
          <button
            type="button"
            onClick={() => handleCopy(item.key, item.value)}
            className="shrink-0 text-zinc-400 hover:text-white p-1 cursor-pointer"
            title="Copy URL"
          >
            {copiedKey === item.key ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      ))}
    </div>
  );

  return (
    <div className="max-w-6xl space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-800/80 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs text-zinc-500 mb-1.5">
            <Link href="/console/settings" className="hover:text-zinc-300 transition">
              Settings Domain
            </Link>
            <span className="text-zinc-600">&gt;</span>
            <span className="text-indigo-400 font-medium">Meta Ads</span>
          </div>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#1877F2]/20 border border-[#1877F2]/40 flex items-center justify-center text-[#5EA2FF]">
              <Megaphone className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-white">
                Get started with Ad Manager
              </h1>
              <p className="text-xs text-zinc-400 mt-0.5">
                Connect Facebook, pick your Meta ad account &amp; Pages, and capture Lead Ads straight into{' '}
                <Link href="/console/contacts" className="text-indigo-400 hover:underline">
                  Enquiries
                </Link>
                .
              </p>
            </div>
          </div>
        </div>

        <Link
          href="/console/settings/lead-intake"
          className="text-xs text-zinc-400 hover:text-zinc-200 border border-zinc-800 rounded-lg px-3 py-1.5"
        >
          Lead Intake &amp; Rotation &rarr;
        </Link>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-zinc-800 gap-6">
        <button
          type="button"
          onClick={() => setTab('connection')}
          className={`pb-3 text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
            tab === 'connection'
              ? 'text-indigo-400 border-b-2 border-indigo-500'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Globe className="w-4 h-4" />
          Connection ({connectedPages.length} Pages)
        </button>

        <button
          type="button"
          onClick={() => setTab('leads')}
          className={`pb-3 text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
            tab === 'leads'
              ? 'text-indigo-400 border-b-2 border-indigo-500'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Sparkles className="w-4 h-4" />
          Leads ({statusData?.stats.total ?? 0})
        </button>
      </div>

      {/* Banners */}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-800/70 bg-rose-950/50 p-3.5 text-xs text-rose-200 flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <div className="flex-1">{error}</div>
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-800/70 bg-emerald-950/50 p-3.5 text-xs text-emerald-200 flex items-start gap-2.5"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <div className="flex-1">{notice}</div>
        </div>
      )}
      {statusData && statusData.missingScopes.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-amber-700/70 bg-amber-950/40 p-3.5 text-xs text-amber-200 flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="flex-1 space-y-1">
            <div className="font-semibold text-amber-100">
              Facebook token is missing required Lead Ads permissions
            </div>
            <p className="text-amber-200/90">
              Missing scopes:{' '}
              <code className="font-mono text-amber-100">
                {statusData.missingScopes.join(', ')}
              </code>
              . Ensure these permissions are enabled in your Meta App Dashboard (or Facebook Login for Business Configuration), then click{' '}
              <span className="font-semibold text-amber-100">Add / Reconnect Facebook</span>{' '}
              below and reconnect your Page to refresh the token.
            </p>
          </div>
        </div>
      )}

      {loadingStatus && !statusData ? (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading Meta Ads configuration...
        </div>
      ) : (
        <>
          {/* Platform Meta App Setup Callout when env vars aren't configured yet */}
          {statusData && !statusData.appConfigured && (
            <div className="rounded-xl border border-amber-800/60 bg-amber-950/30 p-4 space-y-3 text-xs">
              <div className="font-semibold text-amber-200">
                Meta Platform App Environment Variables Needed
              </div>
              <p className="text-amber-200/80">
                Add <code className="font-mono text-amber-100">META_APP_ID</code>,{' '}
                <code className="font-mono text-amber-100">META_APP_SECRET</code>,{' '}
                <code className="font-mono text-amber-100">META_WEBHOOK_VERIFY_TOKEN</code>, and{' '}
                <code className="font-mono text-amber-100">META_GRAPH_VERSION</code> to your deployment environment, and register these URLs in your Meta App Dashboard:
              </p>
              {renderUrlGrid('border-amber-900/50')}
            </div>
          )}

          {tab === 'connection' && statusData && (
            <div className="space-y-4">
              {statusData.appConfigured && (
                <details className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3.5 text-xs">
                  <summary className="cursor-pointer font-semibold text-zinc-200 select-none">
                    Meta App Dashboard URLs (Webhook, OAuth &amp; Privacy Policy)
                  </summary>
                  {renderUrlGrid('border-zinc-800', 'mt-3')}
                </details>
              )}
              {/* 1. Connect / Manage Facebook Account */}
              <MetaConnectCard
                accounts={statusData.accounts}
                selectedAccountId={selectedAccountId}
                onSelectAccount={(id) => setSelectedAccountId(id)}
                onConnectFacebook={handleConnectFacebook}
                onDisconnectAccount={handleDisconnectAccount}
                connecting={connectingFb}
                disconnectingId={disconnectingAccountId}
                appConfigured={statusData.appConfigured}
              />

              {/* 2. Select Meta Ad Account */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4">
                <AdAccountSelect
                  adAccounts={adAccounts}
                  selectedId={selectedAdAccountId}
                  loading={loadingAdAccounts}
                  disabled={!selectedAccountId}
                  onSelect={(acc) => {
                    setSelectedAdAccountId(acc?.id || '');
                    setSelectedAdAccountName(acc?.name || '');
                    setSelectedCampaignIds([]);
                  }}
                />
              </div>

              {/* 3. Choose which campaigns to sync */}
              <CampaignSyncPanel
                adAccountSelected={Boolean(selectedAdAccountId)}
                syncAllCampaigns={syncAllCampaigns}
                onToggleSyncAll={(val) => setSyncAllCampaigns(val)}
                campaigns={campaigns}
                selectedCampaignIds={selectedCampaignIds}
                onToggleCampaign={(campaignId) =>
                  setSelectedCampaignIds((prev) =>
                    prev.includes(campaignId)
                      ? prev.filter((id) => id !== campaignId)
                      : [...prev, campaignId]
                  )
                }
                onSelectAllCampaigns={() => setSelectedCampaignIds(campaigns.map((c) => c.id))}
                onClearCampaigns={() => setSelectedCampaignIds([])}
                loading={loadingCampaigns}
              />

              {/* 4. Which Facebook page do you want to connect? */}
              <PageConnectList
                hasAccount={Boolean(selectedAccountId)}
                pages={pages}
                loading={loadingPages}
                busyPageId={busyPageId}
                onRefresh={() => loadAdAccountsAndPages(selectedAccountId)}
                onConnectPage={handleConnectPage}
                onDisconnectPage={handleDisconnectPage}
              />

              {/* 5. Get Started Primary Action */}
              <button
                type="button"
                disabled={!selectedAccountId || connectedPages.length === 0 || savingAll}
                onClick={handleGetStarted}
                className="w-full rounded-xl bg-[#1877F2] hover:bg-[#166FE5] py-3 px-4 text-sm font-semibold text-white shadow-lg shadow-blue-950/40 transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-2"
              >
                {savingAll && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Get started &mdash; Save &amp; View Meta Leads</span>
              </button>

              {/* Feature Summary Card (mirrors bottom card in reference) */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5 grid sm:grid-cols-2 gap-3 text-xs text-zinc-300">
                {[
                  'One-click Facebook login with encrypted long-lived tokens.',
                  'Automatic Lead Ads webhook subscription per connected Page.',
                  'Optional campaign filter so only selected campaigns enter CRM.',
                  'Automatic contact matching & round-robin salesperson assignment.',
                  'On-demand 7-day / 30-day / 90-day lead backfill plus 15-minute reconciliation.',
                ].map((line) => (
                  <div key={line} className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{line}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'leads' && (
            <MetaLeadsTable
              data={leadsData}
              loading={loadingLeads}
              syncing={syncingLeads}
              importingCsv={importingCsv}
              processing={processingPending}
              retryingId={retryingSubmissionId}
              hasConnectedPages={connectedPages.length > 0}
              filters={leadFilters}
              onFiltersChange={(next) => setLeadFilters((prev) => ({ ...prev, ...next }))}
              onSyncLeads={handleSyncLeads}
              onImportCsv={handleImportCsv}
              onProcessPending={handleProcessPending}
              onRetrySubmission={handleRetrySubmission}
              onOpenLead={handleOpenLead}
            />
          )}
        </>
      )}
    </div>
  );
}
