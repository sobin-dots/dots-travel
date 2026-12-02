import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api-auth';
import { listMetaPages } from '@/lib/meta/service';
import { metaErrorResponse, metaJson } from '@/lib/meta/api-helper';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const { auth, errorResponse } = await authenticateRequest(req, 'admin');
  if (errorResponse) return errorResponse;

  try {
    const sp = req.nextUrl.searchParams;
    const pages = await listMetaPages(auth!.organizationId, {
      metaAccountId: sp.get('accountId') || undefined,
      q: sp.get('q') || undefined,
    });
    return metaJson({ pages });
  } catch (err) {
    return metaErrorResponse(err, 'Unable to load Facebook Pages');
  }
}
