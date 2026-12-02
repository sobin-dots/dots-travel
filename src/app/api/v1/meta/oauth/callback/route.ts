import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { logAuditEvent } from '@/lib/api-auth';
import { resolveMetaPublicBaseUrl } from '@/lib/meta/config';
import { exchangeMetaOAuthCode, verifyMetaOAuthState } from '@/lib/meta/oauth';
import { encryptMetaAccountSecret } from '@/lib/meta/service';

export const runtime = 'nodejs';

function buildSettingsRedirect(origin: string, params: Record<string, string>) {
  const target = new URL('/console/settings/meta-ads', origin);
  for (const [key, value] of Object.entries(params)) {
    target.searchParams.set(key, value);
  }
  return NextResponse.redirect(target);
}

export async function GET(req: NextRequest) {
  const fallbackBase = resolveMetaPublicBaseUrl(req);
  const sp = req.nextUrl.searchParams;
  const stateParam = sp.get('state') || '';
  const state = stateParam ? await verifyMetaOAuthState(stateParam) : null;
  const targetOrigin = state?.redirectOrigin || fallbackBase;

  const oauthError = sp.get('error');
  if (oauthError) {
    const description =
      sp.get('error_description') ||
      sp.get('error_reason') ||
      'Facebook connection was cancelled.';
    return buildSettingsRedirect(targetOrigin, { error: description.slice(0, 300) });
  }

  const code = sp.get('code') || '';
  if (!state || !code) {
    return buildSettingsRedirect(targetOrigin, {
      error: 'Invalid or expired Facebook login session. Please try again.',
    });
  }

  try {
    // Reject state replay by checking AuditLog for this single-use jti
    const replayed = await db.auditLog.findFirst({
      where: {
        organizationId: state.organizationId,
        action: 'meta.connect',
        metadata: { path: ['stateJti'], equals: state.jti },
      },
      select: { id: true },
    });
    if (replayed) {
      return buildSettingsRedirect(targetOrigin, {
        error: 'This Facebook login callback has already been used. Please connect again.',
      });
    }

    // Confirm user still holds active admin/owner access in this organization
    const membership = await db.membership.findUnique({
      where: {
        organizationId_userId: {
          organizationId: state.organizationId,
          userId: state.userId,
        },
      },
      include: { user: { select: { status: true } } },
    });
    if (
      !membership ||
      membership.user.status !== 'active' ||
      !['owner', 'admin'].includes(membership.role)
    ) {
      return buildSettingsRedirect(targetOrigin, {
        error: 'Workspace administrator permission is required to connect Facebook.',
      });
    }

    const redirectUri = `${targetOrigin.replace(/\/+$/, '')}/api/v1/meta/oauth/callback`;
    const identity = await exchangeMetaOAuthCode({ code, redirectUri });
    const encrypted = encryptMetaAccountSecret({ userAccessToken: identity.userAccessToken });

    const account = await db.metaAccount.upsert({
      where: {
        organizationId_fbUserId: {
          organizationId: state.organizationId,
          fbUserId: identity.fbUserId,
        },
      },
      create: {
        organizationId: state.organizationId,
        fbUserId: identity.fbUserId,
        name: identity.name,
        pictureUrl: identity.pictureUrl,
        credentials: encrypted,
        scopes: identity.scopes,
        tokenExpiresAt: identity.tokenExpiresAt,
        status: 'active',
        lastCheckedAt: new Date(),
        lastError: null,
        connectedById: state.userId,
      },
      update: {
        name: identity.name,
        pictureUrl: identity.pictureUrl,
        credentials: encrypted,
        scopes: identity.scopes,
        tokenExpiresAt: identity.tokenExpiresAt,
        status: 'active',
        lastCheckedAt: new Date(),
        lastError: null,
        connectedById: state.userId,
      },
      select: { id: true },
    });

    // Clear needs_reauth flags on previously connected Pages belonging to this Facebook user
    await db.leadConnection.updateMany({
      where: {
        organizationId: state.organizationId,
        metaAccountId: account.id,
        provider: 'meta',
        status: 'needs_reauth',
      },
      data: {
        status: 'active',
        statusMessage: null,
      },
    });

    await logAuditEvent({
      organizationId: state.organizationId,
      actorUserId: state.userId,
      action: 'meta.connect',
      targetType: 'MetaAccount',
      targetId: account.id,
      metadata: {
        fbUserId: identity.fbUserId,
        name: identity.name,
        scopes: identity.scopes,
        stateJti: state.jti,
      },
    });

    return buildSettingsRedirect(targetOrigin, {
      connected: '1',
      accountId: account.id,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Unable to complete Facebook sign-in.';
    return buildSettingsRedirect(targetOrigin, { error: message.slice(0, 300) });
  }
}
