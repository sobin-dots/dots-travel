import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api-auth';
import { listMetaAdAccounts } from '@/lib/meta/service';
import { metaErrorResponse, metaJson } from '@/lib/meta/api-helper';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const { auth, errorResponse } = await authenticateRequest(req, 'admin');
  if (errorResponse) return errorResponse;

  try {
    const sp = req.nextUrl.searchParams;
    const metaAccountId = sp.get('accountId') || undefined;
    const q = sp.get('q') || undefined;
    const adAccounts = await listMetaAdAccounts(auth!.organizationId, {
      metaAccountId,
      q,
    });
    return metaJson({ adAccounts });
  } catch (err) {
    return metaErrorResponse(err, 'Unable to load Meta ad accounts');
  }
}
