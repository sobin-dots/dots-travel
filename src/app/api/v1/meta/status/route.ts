import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { authenticateRequest } from '@/lib/api-auth';
import { getMetaAppConfig, META_OAUTH_SCOPES, resolveMetaPublicBaseUrl } from '@/lib/meta/config';
import { sanitizeMetaAccount } from '@/lib/meta/service';
import { metaErrorResponse, metaJson } from '@/lib/meta/api-helper';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const { auth, errorResponse } = await authenticateRequest(req, 'admin');
  if (errorResponse) return errorResponse;

  try {
    const organizationId = auth!.organizationId;
    const config = getMetaAppConfig();
    const baseUrl = resolveMetaPublicBaseUrl(req);

    const [accounts, connections, submissionCounts] = await Promise.all([
      db.metaAccount.findMany({
        where: { organizationId },
        select: {
          id: true,
          fbUserId: true,
          name: true,
          pictureUrl: true,
          scopes: true,
          tokenExpiresAt: true,
          status: true,
          lastCheckedAt: true,
          lastError: true,
          updatedAt: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      db.leadConnection.findMany({
        where: { organizationId, provider: 'meta' },
        select: {
          id: true,
          name: true,
          enabled: true,
          metaAccountId: true,
          externalPageId: true,
          pageName: true,
          adAccountId: true,
          adAccountName: true,
          syncAllCampaigns: true,
          campaignIds: true,
          status: true,
          statusMessage: true,
          lastReceivedAt: true,
          lastSyncedAt: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      db.leadSubmission.groupBy({
        by: ['status'],
        where: {
          organizationId,
          connection: { provider: 'meta' },
        },
        _count: { _all: true },
      }),
    ]);

    const stats = {
      total: 0,
      processed: 0,
      pending: 0,
      failed: 0,
      ignored: 0,
    };
    for (const row of submissionCounts) {
      const count = row._count._all;
      stats.total += count;
      if (row.status === 'processed') stats.processed += count;
      else if (row.status === 'pending' || row.status === 'processing') stats.pending += count;
      else if (row.status === 'failed') stats.failed += count;
      else if (row.status === 'ignored') stats.ignored += count;
    }

    const grantedScopes = new Set(accounts.flatMap((acc) => acc.scopes));
    const missingScopes =
      accounts.length > 0 && accounts.some((acc) => acc.scopes.length > 0)
        ? META_OAUTH_SCOPES.filter((scope) => !grantedScopes.has(scope))
        : [];

    return metaJson({
      appConfigured: config.configured,
      webhookVerifyTokenConfigured: Boolean(config.webhookVerifyToken),
      graphVersion: config.graphVersion,
      oauthCallbackUrl: `${baseUrl}/api/v1/meta/oauth/callback`,
      webhookUrl: `${baseUrl}/api/v1/webhooks/meta`,
      dataDeletionUrl: `${baseUrl}/api/v1/webhooks/meta/data-deletion`,
      deauthorizeUrl: `${baseUrl}/api/v1/webhooks/meta/deauthorize`,
      privacyPolicyUrl: `${baseUrl}/privacy`,
      termsUrl: `${baseUrl}/terms`,
      accounts: accounts.map(sanitizeMetaAccount),
      connections: connections.map((conn) => ({
        ...conn,
        lastReceivedAt: conn.lastReceivedAt ? conn.lastReceivedAt.toISOString() : null,
        lastSyncedAt: conn.lastSyncedAt ? conn.lastSyncedAt.toISOString() : null,
        createdAt: conn.createdAt.toISOString(),
        updatedAt: conn.updatedAt.toISOString(),
      })),
      missingScopes,
      stats,
    });
  } catch (err) {
    return metaErrorResponse(err, 'Unable to load Meta Ads integration status');
  }
}
