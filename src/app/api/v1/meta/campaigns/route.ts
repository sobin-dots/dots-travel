import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api-auth';
import { listMetaCampaigns } from '@/lib/meta/service';
import { metaErrorResponse, metaJson } from '@/lib/meta/api-helper';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const { auth, errorResponse } = await authenticateRequest(req, 'admin');
  if (errorResponse) return errorResponse;

  const sp = req.nextUrl.searchParams;
  const adAccountId = sp.get('adAccountId') || '';
  if (!adAccountId.trim()) {
    return metaJson({ error: 'adAccountId query parameter is required' }, 400);
  }

  try {
    const campaigns = await listMetaCampaigns(auth!.organizationId, adAccountId, {
      metaAccountId: sp.get('accountId') || undefined,
      q: sp.get('q') || undefined,
    });
    return metaJson({ campaigns });
  } catch (err) {
    return metaErrorResponse(err, 'Unable to load Meta campaigns');
  }
}
