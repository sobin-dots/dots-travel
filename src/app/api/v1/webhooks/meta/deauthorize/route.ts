import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { logAuditEvent } from '@/lib/api-auth';
import { extractSignedRequestParam } from '@/lib/meta/api-helper';
import { getMetaAppConfig } from '@/lib/meta/config';
import { parseMetaSignedRequest } from '@/lib/meta/oauth';

export const runtime = 'nodejs';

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
  const matching = await db.metaAccount.findMany({
    where: { fbUserId },
    select: { id: true, organizationId: true },
  });

  for (const acc of matching) {
    await db.$transaction([
      db.metaAccount.update({
        where: { id: acc.id },
        data: {
          status: 'revoked',
          credentials: {},
          lastError: 'App deauthorized in Facebook user settings',
          lastCheckedAt: new Date(),
        },
      }),
      db.leadConnection.updateMany({
        where: { metaAccountId: acc.id, provider: 'meta' },
        data: {
          enabled: false,
          externalPageId: null,
          status: 'needs_reauth',
          statusMessage: 'Facebook app was deauthorized by the connected user.',
        },
      }),
    ]);

    await logAuditEvent({
      organizationId: acc.organizationId,
      actorType: 'webhook',
      action: 'meta.deauthorize',
      targetType: 'MetaAccount',
      targetId: acc.id,
      metadata: { fbUserId },
    });
  }

  return NextResponse.json({ success: true });
}
