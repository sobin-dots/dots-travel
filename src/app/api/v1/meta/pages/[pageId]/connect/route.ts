import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticateRequest } from '@/lib/api-auth';
import { connectMetaPage } from '@/lib/meta/service';
import { metaErrorResponse, metaJson } from '@/lib/meta/api-helper';

export const runtime = 'nodejs';

const connectBodySchema = z.object({
  metaAccountId: z.string().uuid().optional(),
  adAccountId: z.string().trim().max(64).nullable().optional(),
  adAccountName: z.string().trim().max(200).nullable().optional(),
  syncAllCampaigns: z.boolean().optional(),
  campaignIds: z.array(z.string().trim().regex(/^\d+$/)).max(500).optional(),
});

type Context = { params: Promise<{ pageId: string }> };

export async function POST(req: NextRequest, context: Context) {
  const { auth, errorResponse } = await authenticateRequest(req, 'admin');
  if (errorResponse) return errorResponse;

  const parsed = connectBodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return metaJson(
      { error: parsed.error.issues[0]?.message || 'Invalid Page connection parameters' },
      400
    );
  }

  try {
    const { pageId } = await context.params;
    const connection = await connectMetaPage({
      organizationId: auth!.organizationId,
      actorUserId: auth!.userId,
      pageId,
      metaAccountId: parsed.data.metaAccountId,
      adAccountId: parsed.data.adAccountId,
      adAccountName: parsed.data.adAccountName,
      syncAllCampaigns: parsed.data.syncAllCampaigns,
      campaignIds: parsed.data.campaignIds,
    });
    return metaJson({ connection }, 201);
  } catch (err) {
    return metaErrorResponse(err, 'Unable to connect Facebook Page');
  }
}
