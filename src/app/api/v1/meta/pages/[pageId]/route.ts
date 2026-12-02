import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticateRequest } from '@/lib/api-auth';
import { disconnectMetaPage, updateMetaPageSettings } from '@/lib/meta/service';
import { metaErrorResponse, metaJson } from '@/lib/meta/api-helper';

export const runtime = 'nodejs';

const patchSchema = z.object({
  enabled: z.boolean().optional(),
  adAccountId: z.string().trim().max(64).nullable().optional(),
  adAccountName: z.string().trim().max(200).nullable().optional(),
  syncAllCampaigns: z.boolean().optional(),
  campaignIds: z.array(z.string().trim().regex(/^\d+$/)).max(500).optional(),
});

type Context = { params: Promise<{ pageId: string }> };

export async function PATCH(req: NextRequest, context: Context) {
  const { auth, errorResponse } = await authenticateRequest(req, 'admin');
  if (errorResponse) return errorResponse;

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return metaJson(
      { error: parsed.error.issues[0]?.message || 'Invalid Page update settings' },
      400
    );
  }

  try {
    const { pageId } = await context.params;
    const connection = await updateMetaPageSettings({
      organizationId: auth!.organizationId,
      actorUserId: auth!.userId,
      pageId,
      ...parsed.data,
    });
    return metaJson({ connection });
  } catch (err) {
    return metaErrorResponse(err, 'Unable to update Facebook Page settings');
  }
}

export async function DELETE(req: NextRequest, context: Context) {
  const { auth, errorResponse } = await authenticateRequest(req, 'admin');
  if (errorResponse) return errorResponse;

  try {
    const { pageId } = await context.params;
    const result = await disconnectMetaPage({
      organizationId: auth!.organizationId,
      actorUserId: auth!.userId,
      pageId,
    });
    return metaJson(result);
  } catch (err) {
    return metaErrorResponse(err, 'Unable to disconnect Facebook Page');
  }
}
