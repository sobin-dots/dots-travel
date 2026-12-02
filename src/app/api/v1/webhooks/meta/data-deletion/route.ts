import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { db } from '@/lib/db';
import { logAuditEvent } from '@/lib/api-auth';
import { extractSignedRequestParam } from '@/lib/meta/api-helper';
import { getMetaAppConfig, resolveMetaPublicBaseUrl } from '@/lib/meta/config';
import { parseMetaSignedRequest } from '@/lib/meta/oauth';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const code = (req.nextUrl.searchParams.get('code') || '').trim();
  if (!code) {
    return NextResponse.json({ error: 'Deletion confirmation code is required' }, { status: 400 });
  }
  return NextResponse.json({
    confirmation_code: code,
    status: 'completed',
    message: 'Meta user tokens and profile metadata have been purged.',
  });
}

export async function POST(req: NextRequest) {
  const { appSecret } = getMetaAppConfig();
  if (!appSecret) {
    return NextResponse.json({ error: 'Meta app secret not configured' }, { status: 503 });
  }

  const signedRequest = await extractSignedRequestParam(req);
  const payload = parseMetaSignedRequest(signedRequest, appSecret);
  if (!payload || !payload.user_id) {
    return NextResponse.json({ error: 'Invalid signed_request' }, { status: 400 });
  }

  const fbUserId = String(payload.user_id);
  const confirmationCode = `del_${randomBytes(10).toString('hex')}`;
  const matching = await db.metaAccount.findMany({
    where: { fbUserId },
    select: { id: true, organizationId: true },
  });

  for (const acc of matching) {
    await db.leadConnection.updateMany({
      where: { metaAccountId: acc.id, provider: 'meta' },
      data: {
        enabled: false,
        externalPageId: null,
        metaAccountId: null,
        status: 'needs_reauth',
        statusMessage: 'Disconnected following Meta user data deletion request.',
      },
    });
    await db.metaAccount.delete({ where: { id: acc.id } });
    await logAuditEvent({
      organizationId: acc.organizationId,
      actorType: 'webhook',
      action: 'meta.data_deletion',
      targetType: 'MetaAccount',
      targetId: acc.id,
      metadata: { fbUserId, confirmationCode },
    });
  }

  const baseUrl = resolveMetaPublicBaseUrl(req);
  const statusUrl = `${baseUrl}/api/v1/webhooks/meta/data-deletion?code=${confirmationCode}`;
  return NextResponse.json({
    url: statusUrl,
    confirmation_code: confirmationCode,
  });
}
