import { randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { decryptData, encryptData } from '@/lib/crypto';
import { logAuditEvent } from '@/lib/api-auth';
import { connectionSecrets, processSubmission, receiveSubmission } from '@/lib/lead-intake/service';
import { parseMetaTimestamp } from '@/lib/lead-intake/normalize';
import { getMetaAppConfig, getMetaGraphVersion } from './config';
import { graphDelete, graphGet, graphPaginate, graphPost, MetaGraphError } from './graph';

export interface MetaAccountSecret {
  userAccessToken: string;
}

export interface MetaAccountSummary {
  id: string;
  fbUserId: string;
  name: string;
  pictureUrl: string | null;
  scopes: string[];
  tokenExpiresAt: string | null;
  status: string;
  lastCheckedAt: string | null;
  lastError: string | null;
  updatedAt: string;
}

export interface MetaAdAccountItem {
  id: string;
  accountId: string;
  name: string;
  accountStatus: number;
  currency: string | null;
  businessName: string | null;
}

export interface MetaCampaignItem {
  id: string;
  name: string;
  status: string;
  effectiveStatus: string | null;
  objective: string | null;
}

export interface MetaPageItem {
  id: string;
  name: string;
  category: string | null;
  pictureUrl: string | null;
  tasks: string[];
  canManageLeads: boolean;
  connected: boolean;
  connectionId: string | null;
  enabled: boolean;
  adAccountId: string | null;
  adAccountName: string | null;
  syncAllCampaigns: boolean;
  campaignIds: string[];
  status: string | null;
  statusMessage: string | null;
  lastReceivedAt: string | null;
  lastSyncedAt: string | null;
}

export class MetaServiceError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.name = 'MetaServiceError';
    this.status = status;
    this.code = code;
  }
}

export function encryptMetaAccountSecret(secret: MetaAccountSecret): Prisma.InputJsonValue {
  return { ...encryptData(JSON.stringify(secret)) } as unknown as Prisma.InputJsonValue;
}

export function decryptMetaAccountSecret(credentials: unknown): MetaAccountSecret {
  const payload = credentials as { ciphertext?: string; iv?: string; authTag?: string } | null;
  if (!payload?.ciphertext || !payload.iv || !payload.authTag) {
    throw new MetaServiceError(
      'Facebook credentials are unavailable. Please reconnect your Facebook account.',
      401,
      'needs_reauth'
    );
  }
  return JSON.parse(
    decryptData({ ciphertext: payload.ciphertext, iv: payload.iv, authTag: payload.authTag })
  ) as MetaAccountSecret;
}

export function normalizeAdAccountId(raw: string): string {
  const trimmed = raw.trim();
  if (/^act_\d+$/.test(trimmed)) return trimmed;
  if (/^\d+$/.test(trimmed)) return `act_${trimmed}`;
  throw new MetaServiceError('Invalid Meta ad account ID format.', 400, 'invalid_ad_account');
}

export async function markMetaAccountNeedsReauth(metaAccountId: string, errorMessage: string) {
  const now = new Date();
  await db.$transaction([
    db.metaAccount.updateMany({
      where: { id: metaAccountId },
      data: {
        status: 'needs_reauth',
        lastError: errorMessage.slice(0, 1000),
        lastCheckedAt: now,
      },
    }),
    db.leadConnection.updateMany({
      where: { metaAccountId, provider: 'meta' },
      data: {
        status: 'needs_reauth',
        statusMessage: errorMessage.slice(0, 1000),
      },
    }),
  ]);
}

async function resolveActiveMetaAccount(organizationId: string, metaAccountId?: string) {
  const account = metaAccountId
    ? await db.metaAccount.findFirst({
        where: { id: metaAccountId, organizationId },
      })
    : await db.metaAccount.findFirst({
        where: { organizationId, status: { not: 'revoked' } },
        orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
      });

  if (!account || account.status === 'revoked') {
    throw new MetaServiceError(
      'No active Facebook account connected. Connect Facebook first.',
      400,
      'no_meta_account'
    );
  }

  const secret = decryptMetaAccountSecret(account.credentials);
  if (!secret.userAccessToken) {
    throw new MetaServiceError(
      'Facebook access token is missing. Reconnect Facebook to restore access.',
      401,
      'needs_reauth'
    );
  }

  return { account, userAccessToken: secret.userAccessToken };
}

async function withAccountGraphGuard<T>(
  accountId: string,
  fn: () => Promise<T>
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof MetaGraphError && err.isAuthError) {
      await markMetaAccountNeedsReauth(accountId, err.userMessage);
    }
    throw err;
  }
}

interface RawGraphAdAccount {
  id: string;
  account_id?: string;
  name?: string;
  account_status?: number;
  currency?: string;
  business_name?: string;
}

export async function listMetaAdAccounts(
  organizationId: string,
  opts?: { metaAccountId?: string; q?: string }
): Promise<MetaAdAccountItem[]> {
  const { account, userAccessToken } = await resolveActiveMetaAccount(
    organizationId,
    opts?.metaAccountId
  );

  const raw = await withAccountGraphGuard(account.id, () =>
    graphPaginate<RawGraphAdAccount>('me/adaccounts', userAccessToken, {
      fields: 'id,account_id,name,account_status,currency,business_name',
      limit: 100,
    })
  );

  const query = opts?.q?.trim().toLowerCase() || '';
  return raw
    .map((item) => ({
      id: String(item.id),
      accountId: String(item.account_id || String(item.id).replace(/^act_/, '')),
      name: item.name?.trim() || `Ad Account ${item.account_id || item.id}`,
      accountStatus: typeof item.account_status === 'number' ? item.account_status : 1,
      currency: item.currency || null,
      businessName: item.business_name || null,
    }))
    .filter((item) => {
      if (!query) return true;
      return (
        item.name.toLowerCase().includes(query) ||
        item.id.toLowerCase().includes(query) ||
        (item.businessName || '').toLowerCase().includes(query)
      );
    });
}

interface RawGraphCampaign {
  id: string;
  name?: string;
  status?: string;
  effective_status?: string;
  objective?: string;
}

export async function listMetaCampaigns(
  organizationId: string,
  adAccountId: string,
  opts?: { metaAccountId?: string; q?: string }
): Promise<MetaCampaignItem[]> {
  const normalizedAdAccountId = normalizeAdAccountId(adAccountId);
  const { account, userAccessToken } = await resolveActiveMetaAccount(
    organizationId,
    opts?.metaAccountId
  );

  const raw = await withAccountGraphGuard(account.id, () =>
    graphPaginate<RawGraphCampaign>(`${normalizedAdAccountId}/campaigns`, userAccessToken, {
      fields: 'id,name,status,effective_status,objective',
      limit: 100,
    })
  );

  const query = opts?.q?.trim().toLowerCase() || '';
  return raw
    .map((item) => ({
      id: String(item.id),
      name: item.name?.trim() || `Campaign ${item.id}`,
      status: String(item.status || 'UNKNOWN'),
      effectiveStatus: item.effective_status ? String(item.effective_status) : null,
      objective: item.objective ? String(item.objective) : null,
    }))
    .filter((item) => {
      if (!query) return true;
      return item.name.toLowerCase().includes(query) || item.id.includes(query);
    });
}

interface RawGraphPage {
  id: string;
  name?: string;
  category?: string;
  tasks?: string[];
  access_token?: string;
  picture?: {
    data?: {
      url?: string;
    };
  };
}

const LEAD_ELIGIBLE_TASKS = new Set(['MANAGE', 'ADVERTISE', 'CREATE_CONTENT', 'MODERATE']);

function pageCanManageLeads(tasks: string[] | undefined): boolean {
  if (!Array.isArray(tasks) || tasks.length === 0) return true;
  return tasks.some((t) => LEAD_ELIGIBLE_TASKS.has(String(t).toUpperCase()));
}

export async function listMetaPages(
  organizationId: string,
  opts?: { metaAccountId?: string; q?: string }
): Promise<MetaPageItem[]> {
  const { account, userAccessToken } = await resolveActiveMetaAccount(
    organizationId,
    opts?.metaAccountId
  );

  const [rawPages, existingConnections] = await Promise.all([
    withAccountGraphGuard(account.id, () =>
      graphPaginate<RawGraphPage>('me/accounts', userAccessToken, {
        fields: 'id,name,category,tasks,picture.type(small)',
        limit: 100,
      })
    ),
    db.leadConnection.findMany({
      where: { organizationId, provider: 'meta' },
      select: {
        id: true,
        externalPageId: true,
        enabled: true,
        adAccountId: true,
        adAccountName: true,
        syncAllCampaigns: true,
        campaignIds: true,
        status: true,
        statusMessage: true,
        lastReceivedAt: true,
        lastSyncedAt: true,
      },
    }),
  ]);

  const connectionByPageId = new Map<string, (typeof existingConnections)[number]>();
  for (const conn of existingConnections) {
    if (conn.externalPageId) {
      connectionByPageId.set(conn.externalPageId, conn);
    }
  }

  const query = opts?.q?.trim().toLowerCase() || '';
  return rawPages
    .map((page) => {
      const pageId = String(page.id);
      const tasks = Array.isArray(page.tasks) ? page.tasks.map(String) : [];
      const conn = connectionByPageId.get(pageId);
      return {
        id: pageId,
        name: page.name?.trim() || `Page ${pageId}`,
        category: page.category || null,
        pictureUrl: page.picture?.data?.url || null,
        tasks,
        canManageLeads: pageCanManageLeads(tasks),
        connected: Boolean(conn && conn.enabled),
        connectionId: conn?.id || null,
        enabled: conn?.enabled ?? false,
        adAccountId: conn?.adAccountId || null,
        adAccountName: conn?.adAccountName || null,
        syncAllCampaigns: conn?.syncAllCampaigns ?? true,
        campaignIds: conn?.campaignIds || [],
        status: conn?.status || null,
        statusMessage: conn?.statusMessage || null,
        lastReceivedAt: conn?.lastReceivedAt ? conn.lastReceivedAt.toISOString() : null,
        lastSyncedAt: conn?.lastSyncedAt ? conn.lastSyncedAt.toISOString() : null,
      };
    })
    .filter((page) => {
      if (!query) return true;
      return (
        page.name.toLowerCase().includes(query) ||
        page.id.includes(query) ||
        (page.category || '').toLowerCase().includes(query)
      );
    });
}

interface RawLeadgenForm {
  id: string;
  name?: string;
}

export async function connectMetaPage(input: {
  organizationId: string;
  actorUserId: string;
  pageId: string;
  metaAccountId?: string;
  adAccountId?: string | null;
  adAccountName?: string | null;
  syncAllCampaigns?: boolean;
  campaignIds?: string[];
}) {
  const pageId = input.pageId.trim();
  if (!/^\d+$/.test(pageId)) {
    throw new MetaServiceError('Invalid Facebook Page ID.', 400, 'invalid_page_id');
  }

  const conflict = await db.leadConnection.findFirst({
    where: {
      provider: 'meta',
      externalPageId: pageId,
      NOT: { organizationId: input.organizationId },
    },
    select: { id: true },
  });
  if (conflict) {
    throw new MetaServiceError(
      'This Facebook Page is already connected to another workspace.',
      409,
      'page_claimed'
    );
  }

  const { account, userAccessToken } = await resolveActiveMetaAccount(
    input.organizationId,
    input.metaAccountId
  );

  // Fetch /me/accounts with access_token strictly inside server memory (never returned)
  const rawPages = await withAccountGraphGuard(account.id, () =>
    graphPaginate<RawGraphPage>('me/accounts', userAccessToken, {
      fields: 'id,name,access_token,tasks',
      limit: 100,
    })
  );

  const targetPage = rawPages.find((p) => String(p.id) === pageId);
  if (!targetPage || !targetPage.access_token) {
    throw new MetaServiceError(
      'Could not obtain Page access token. Confirm you are an admin on this Facebook Page and granted Page permissions.',
      403,
      'page_token_unavailable'
    );
  }

  const pageAccessToken = targetPage.access_token;
  const pageName = targetPage.name?.trim() || `Facebook Page ${pageId}`;
  const graphVersion = getMetaGraphVersion();

  // Subscribe our platform Meta app to real-time `leadgen` events for this Page
  try {
    await graphPost(`${pageId}/subscribed_apps`, pageAccessToken, {
      subscribed_fields: 'leadgen',
    });
  } catch (err) {
    if (err instanceof MetaGraphError) {
      if (err.isAuthError) {
        await markMetaAccountNeedsReauth(account.id, err.userMessage);
      }
      throw new MetaServiceError(
        `Unable to subscribe "${pageName}" to lead events: ${err.userMessage}`,
        err.status >= 400 && err.status < 500 ? err.status : 400,
        'webhook_subscription_failed'
      );
    }
    throw err;
  }

  // Best-effort prefetch of leadgen forms for human-readable attribution
  const formNames: Record<string, string> = {};
  try {
    const forms = await graphPaginate<RawLeadgenForm>(
      `${pageId}/leadgen_forms`,
      pageAccessToken,
      { fields: 'id,name', limit: 100 },
      3
    );
    for (const form of forms) {
      if (form.id && form.name) {
        formNames[String(form.id)] = form.name;
      }
    }
  } catch {
    // Non-fatal: individual form names are fetched lazily when a lead arrives
  }

  const normalizedAdAccountId = input.adAccountId
    ? normalizeAdAccountId(input.adAccountId)
    : null;
  const syncAllCampaigns = input.syncAllCampaigns ?? true;
  const campaignIds = syncAllCampaigns
    ? []
    : Array.from(new Set((input.campaignIds || []).filter((id) => /^\d+$/.test(id))));

  // Preserve an existing disconnected/connected connection row in this workspace for the same Page
  const existingRows = await db.leadConnection.findMany({
    where: { organizationId: input.organizationId, provider: 'meta' },
  });
  let existingRow = existingRows.find((row) => row.externalPageId === pageId);
  if (!existingRow) {
    existingRow = existingRows.find((row) => {
      if (row.externalPageId) return false;
      try {
        return connectionSecrets(row.credentials).pageId === pageId;
      } catch {
        return row.pageName === pageName;
      }
    });
  }

  let existingWebhookSecret = '';
  if (existingRow) {
    try {
      existingWebhookSecret = connectionSecrets(existingRow.credentials).webhookSecret || '';
    } catch {}
  }

  const credentials = {
    ...encryptData(
      JSON.stringify({
        webhookSecret: existingWebhookSecret || randomBytes(24).toString('hex'),
        pageAccessToken,
        pageId,
        graphVersion,
      })
    ),
  };

  const mergedFormNames = {
    ...(existingRow?.formNames && typeof existingRow.formNames === 'object'
      ? (existingRow.formNames as Record<string, string>)
      : {}),
    ...formNames,
  };

  const saved = existingRow
    ? await db.leadConnection.update({
        where: { id: existingRow.id },
        data: {
          name: pageName,
          enabled: true,
          credentials,
          formNames: mergedFormNames,
          metaAccountId: account.id,
          externalPageId: pageId,
          pageName,
          adAccountId: normalizedAdAccountId,
          adAccountName: input.adAccountName?.trim() || null,
          syncAllCampaigns,
          campaignIds,
          status: 'active',
          statusMessage: null,
        },
        select: {
          id: true,
          name: true,
          externalPageId: true,
          pageName: true,
          enabled: true,
          adAccountId: true,
          adAccountName: true,
          syncAllCampaigns: true,
          campaignIds: true,
          status: true,
          lastReceivedAt: true,
          lastSyncedAt: true,
        },
      })
    : await db.leadConnection.create({
        data: {
          organizationId: input.organizationId,
          name: pageName,
          provider: 'meta',
          enabled: true,
          credentials,
          formNames: mergedFormNames,
          metaAccountId: account.id,
          externalPageId: pageId,
          pageName,
          adAccountId: normalizedAdAccountId,
          adAccountName: input.adAccountName?.trim() || null,
          syncAllCampaigns,
          campaignIds,
          status: 'active',
          statusMessage: null,
        },
        select: {
          id: true,
          name: true,
          externalPageId: true,
          pageName: true,
          enabled: true,
          adAccountId: true,
          adAccountName: true,
          syncAllCampaigns: true,
          campaignIds: true,
          status: true,
          lastReceivedAt: true,
          lastSyncedAt: true,
        },
      });

  await logAuditEvent({
    organizationId: input.organizationId,
    actorUserId: input.actorUserId,
    action: 'meta.page_connect',
    targetType: 'LeadConnection',
    targetId: saved.id,
    metadata: {
      pageId,
      pageName,
      adAccountId: normalizedAdAccountId,
      syncAllCampaigns,
      campaignCount: campaignIds.length,
    },
  });

  return saved;
}

export async function updateMetaPageSettings(input: {
  organizationId: string;
  actorUserId: string;
  pageId: string;
  enabled?: boolean;
  adAccountId?: string | null;
  adAccountName?: string | null;
  syncAllCampaigns?: boolean;
  campaignIds?: string[];
}) {
  const existing = await db.leadConnection.findFirst({
    where: {
      organizationId: input.organizationId,
      provider: 'meta',
      externalPageId: input.pageId.trim(),
    },
  });
  if (!existing) {
    throw new MetaServiceError('Connected Facebook Page not found.', 404, 'page_not_found');
  }

  const nextSyncAll = input.syncAllCampaigns ?? existing.syncAllCampaigns;
  const nextCampaignIds = nextSyncAll
    ? []
    : Array.from(
        new Set((input.campaignIds ?? existing.campaignIds).filter((id) => /^\d+$/.test(id)))
      );
  const nextAdAccountId =
    input.adAccountId !== undefined
      ? input.adAccountId
        ? normalizeAdAccountId(input.adAccountId)
        : null
      : existing.adAccountId;

  const updated = await db.leadConnection.update({
    where: { id: existing.id },
    data: {
      enabled: input.enabled ?? existing.enabled,
      adAccountId: nextAdAccountId,
      adAccountName:
        input.adAccountName !== undefined
          ? input.adAccountName?.trim() || null
          : existing.adAccountName,
      syncAllCampaigns: nextSyncAll,
      campaignIds: nextCampaignIds,
    },
    select: {
      id: true,
      name: true,
      externalPageId: true,
      pageName: true,
      enabled: true,
      adAccountId: true,
      adAccountName: true,
      syncAllCampaigns: true,
      campaignIds: true,
      status: true,
      statusMessage: true,
    },
  });

  await logAuditEvent({
    organizationId: input.organizationId,
    actorUserId: input.actorUserId,
    action: 'meta.page_update',
    targetType: 'LeadConnection',
    targetId: updated.id,
    metadata: {
      pageId: input.pageId,
      enabled: updated.enabled,
      adAccountId: updated.adAccountId,
      syncAllCampaigns: updated.syncAllCampaigns,
    },
  });

  return updated;
}

export async function disconnectMetaPage(input: {
  organizationId: string;
  actorUserId: string;
  pageId: string;
}) {
  const existing = await db.leadConnection.findFirst({
    where: {
      organizationId: input.organizationId,
      provider: 'meta',
      externalPageId: input.pageId.trim(),
    },
  });
  if (!existing) {
    throw new MetaServiceError('Connected Facebook Page not found.', 404, 'page_not_found');
  }

  try {
    const secrets = connectionSecrets(existing.credentials);
    if (secrets.pageAccessToken) {
      await graphDelete(`${input.pageId.trim()}/subscribed_apps`, secrets.pageAccessToken);
    }
  } catch {
    // Best-effort unsubscribe on Meta's side; local disconnect always succeeds
  }

  await db.leadConnection.update({
    where: { id: existing.id },
    data: {
      enabled: false,
      externalPageId: null,
      status: 'active',
      statusMessage: 'Disconnected by administrator',
    },
  });

  await logAuditEvent({
    organizationId: input.organizationId,
    actorUserId: input.actorUserId,
    action: 'meta.page_disconnect',
    targetType: 'LeadConnection',
    targetId: existing.id,
    metadata: { pageId: input.pageId, pageName: existing.pageName },
  });

  return { success: true };
}

export async function disconnectMetaAccount(input: {
  organizationId: string;
  actorUserId: string;
  metaAccountId: string;
}) {
  const account = await db.metaAccount.findFirst({
    where: { id: input.metaAccountId, organizationId: input.organizationId },
    include: {
      connections: {
        where: { provider: 'meta' },
        select: { id: true, externalPageId: true },
      },
    },
  });
  if (!account) {
    throw new MetaServiceError('Facebook account not found.', 404, 'account_not_found');
  }

  for (const conn of account.connections) {
    if (conn.externalPageId) {
      try {
        await disconnectMetaPage({
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          pageId: conn.externalPageId,
        });
      } catch {}
    }
  }

  await db.leadConnection.updateMany({
    where: { metaAccountId: account.id, organizationId: input.organizationId },
    data: { enabled: false, externalPageId: null, metaAccountId: null },
  });

  try {
    const secret = decryptMetaAccountSecret(account.credentials);
    await graphDelete('me/permissions', secret.userAccessToken);
  } catch {
    // Best-effort remote revoke
  }

  await db.metaAccount.delete({ where: { id: account.id } });

  await logAuditEvent({
    organizationId: input.organizationId,
    actorUserId: input.actorUserId,
    action: 'meta.disconnect',
    targetType: 'MetaAccount',
    targetId: account.id,
    metadata: { fbUserId: account.fbUserId, name: account.name },
  });

  return { success: true };
}

interface RawGraphLeadItem {
  id: string;
  created_time?: string;
  ad_id?: string;
  campaign_id?: string;
  form_id?: string;
}

export async function syncMetaPageLeads(input: {
  organizationId: string;
  connectionId?: string;
  days?: number;
}): Promise<{
  connectionsSynced: number;
  discovered: number;
  processed: number;
  imported: number;
  failed: number;
  ignored: number;
  errors: string[];
}> {
  const days = Math.min(90, Math.max(1, Math.trunc(input.days ?? 7)));
  const sinceUnix = Math.floor((Date.now() - days * 86_400_000) / 1000);

  const connections = await db.leadConnection.findMany({
    where: {
      organizationId: input.organizationId,
      provider: 'meta',
      enabled: true,
      externalPageId: { not: null },
      ...(input.connectionId ? { id: input.connectionId } : {}),
    },
  });

  let connectionsSynced = 0;
  let discovered = 0;
  let imported = 0;
  let failed = 0;
  let ignored = 0;
  const errors: string[] = [];

  for (const conn of connections) {
    if (!conn.externalPageId) continue;
    try {
      const secrets = connectionSecrets(conn.credentials);
      if (!secrets.pageAccessToken) {
        throw new MetaServiceError('Missing Page access token; reconnect Facebook Page.', 401);
      }

      const forms = await graphPaginate<RawLeadgenForm>(
        `${conn.externalPageId}/leadgen_forms`,
        secrets.pageAccessToken,
        { fields: 'id,name', limit: 50 },
        3,
        { version: secrets.graphVersion || getMetaGraphVersion() }
      );

      const updatedFormNames = {
        ...(conn.formNames && typeof conn.formNames === 'object'
          ? (conn.formNames as Record<string, string>)
          : {}),
      };
      for (const form of forms) {
        if (form.id && form.name) {
          updatedFormNames[String(form.id)] = form.name;
        }
      }

      await db.leadConnection.update({
        where: { id: conn.id },
        data: { formNames: updatedFormNames },
      });

      const filtering = JSON.stringify([
        { field: 'time_created', operator: 'GREATER_THAN', value: sinceUnix },
      ]);

      for (const form of forms) {
        const leads = await graphPaginate<RawGraphLeadItem>(
          `${form.id}/leads`,
          secrets.pageAccessToken,
          { fields: 'id,created_time,ad_id,campaign_id,form_id', filtering, limit: 50 },
          4,
          { version: secrets.graphVersion || getMetaGraphVersion() }
        );

        for (const lead of leads) {
          if (!lead.id) continue;
          discovered += 1;
          const createdAt = parseMetaTimestamp(lead.created_time) ?? undefined;
          const row = await receiveSubmission(
            conn,
            String(lead.id),
            {
              leadgen_id: String(lead.id),
              page_id: conn.externalPageId,
              form_id: String(lead.form_id || form.id),
              ...(lead.ad_id ? { ad_id: String(lead.ad_id) } : {}),
              ...(lead.campaign_id ? { campaign_id: String(lead.campaign_id) } : {}),
              ...(lead.created_time ? { created_time: lead.created_time } : {}),
            },
            createdAt
          );
          if (row.status === 'pending' || row.status === 'failed') {
            await processSubmission(row.id);
            const refreshed = await db.leadSubmission.findUnique({
              where: { id: row.id },
              select: { status: true },
            });
            if (refreshed?.status === 'processed') imported += 1;
            else if (refreshed?.status === 'failed') failed += 1;
            else if (refreshed?.status === 'ignored') ignored += 1;
          }
        }
      }

      await db.leadConnection.update({
        where: { id: conn.id },
        data: { lastSyncedAt: new Date(), status: 'active', statusMessage: null },
      });
      connectionsSynced += 1;
    } catch (err) {
      const message =
        err instanceof MetaGraphError
          ? err.userMessage
          : err instanceof Error
            ? err.message
            : 'Meta sync failed';
      errors.push(`${conn.pageName || conn.name}: ${message}`);
      const nextStatus =
        err instanceof MetaGraphError && err.isAuthError ? 'needs_reauth' : 'webhook_error';
      await db.leadConnection.update({
        where: { id: conn.id },
        data: { status: nextStatus, statusMessage: message.slice(0, 1000) },
      });
      if (err instanceof MetaGraphError && err.isAuthError && conn.metaAccountId) {
        await markMetaAccountNeedsReauth(conn.metaAccountId, message);
      }
    }
  }

  return { connectionsSynced, discovered, processed: imported, imported, failed, ignored, errors };
}

export async function refreshMetaTokenHealth(organizationId?: string): Promise<number> {
  if (!getMetaAppConfig().configured) return 0;

  const staleThreshold = new Date(Date.now() - 55 * 60_000);
  const accounts = await db.metaAccount.findMany({
    where: {
      ...(organizationId ? { organizationId } : {}),
      status: 'active',
      OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: staleThreshold } }],
    },
    take: 20,
  });

  let checked = 0;
  for (const account of accounts) {
    checked += 1;
    try {
      const secret = decryptMetaAccountSecret(account.credentials);
      await graphGet('me', secret.userAccessToken, { fields: 'id' });
      await db.metaAccount.update({
        where: { id: account.id },
        data: { lastCheckedAt: new Date(), lastError: null, status: 'active' },
      });
    } catch (err) {
      if (err instanceof MetaGraphError && err.isAuthError) {
        await markMetaAccountNeedsReauth(account.id, err.userMessage);
      } else {
        await db.metaAccount.update({
          where: { id: account.id },
          data: { lastCheckedAt: new Date() },
        });
      }
    }
  }
  return checked;
}

export function sanitizeMetaAccount(account: {
  id: string;
  fbUserId: string;
  name: string;
  pictureUrl: string | null;
  scopes: string[];
  tokenExpiresAt: Date | null;
  status: string;
  lastCheckedAt: Date | null;
  lastError: string | null;
  updatedAt: Date;
}): MetaAccountSummary {
  return {
    id: account.id,
    fbUserId: account.fbUserId,
    name: account.name,
    pictureUrl: account.pictureUrl,
    scopes: account.scopes,
    tokenExpiresAt: account.tokenExpiresAt ? account.tokenExpiresAt.toISOString() : null,
    status: account.status,
    lastCheckedAt: account.lastCheckedAt ? account.lastCheckedAt.toISOString() : null,
    lastError: account.lastError,
    updatedAt: account.updatedAt.toISOString(),
  };
}
