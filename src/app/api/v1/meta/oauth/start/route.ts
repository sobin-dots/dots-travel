import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api-auth';
import { getMetaAppConfig, resolveMetaPublicBaseUrl } from '@/lib/meta/config';
import { buildMetaOAuthDialogUrl, signMetaOAuthState } from '@/lib/meta/oauth';
import { metaErrorResponse, metaJson } from '@/lib/meta/api-helper';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const { auth, errorResponse } = await authenticateRequest(req, 'admin');
  if (errorResponse) return errorResponse;

  const config = getMetaAppConfig();
  if (!config.configured) {
    return metaJson(
      {
        error:
          'Meta platform OAuth is not configured on this server (META_APP_ID and META_APP_SECRET required).',
        code: 'meta_app_unconfigured',
      },
      400
    );
  }

  try {
    const baseUrl = resolveMetaPublicBaseUrl(req);
    const redirectUri = `${baseUrl}/api/v1/meta/oauth/callback`;
    const { token } = await signMetaOAuthState({
      organizationId: auth!.organizationId,
      userId: auth!.userId,
      redirectOrigin: baseUrl,
    });
    const url = buildMetaOAuthDialogUrl({ state: token, redirectUri });
    return metaJson({ url, redirectUri });
  } catch (err) {
    return metaErrorResponse(err, 'Failed to initiate Facebook login');
  }
}
