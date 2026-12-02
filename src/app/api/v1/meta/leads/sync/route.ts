import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticateRequest } from '@/lib/api-auth';
import { syncMetaPageLeads } from '@/lib/meta/service';
import { metaErrorResponse, metaJson } from '@/lib/meta/api-helper';

export const runtime = 'nodejs';

const syncSchema = z.object({
  connectionId: z.string().uuid().optional(),
  days: z.number().int().min(1).max(30).default(7),
});

export async function POST(req: NextRequest) {
  const { auth, errorResponse } = await authenticateRequest(req, 'admin');
  if (errorResponse) return errorResponse;

  const parsed = syncSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return metaJson(
      { error: parsed.error.issues[0]?.message || 'Invalid sync options' },
      400
    );
  }

  try {
    const result = await syncMetaPageLeads({
      organizationId: auth!.organizationId,
      connectionId: parsed.data.connectionId,
      days: parsed.data.days,
    });
    return metaJson(result);
  } catch (err) {
    return metaErrorResponse(err, 'Unable to sync Meta leads');
  }
}
