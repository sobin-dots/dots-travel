import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api-auth';
import { disconnectMetaAccount } from '@/lib/meta/service';
import { metaErrorResponse, metaJson } from '@/lib/meta/api-helper';

export const runtime = 'nodejs';

type Context = { params: Promise<{ id: string }> };

export async function DELETE(req: NextRequest, context: Context) {
  const { auth, errorResponse } = await authenticateRequest(req, 'admin');
  if (errorResponse) return errorResponse;

  try {
    const { id } = await context.params;
    const result = await disconnectMetaAccount({
      organizationId: auth!.organizationId,
      actorUserId: auth!.userId,
      metaAccountId: id,
    });
    return metaJson(result);
  } catch (err) {
    return metaErrorResponse(err, 'Failed to disconnect Facebook account');
  }
}
