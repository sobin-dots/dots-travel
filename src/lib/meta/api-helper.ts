import { NextRequest, NextResponse } from 'next/server';
import { MetaGraphError } from './graph';
import { MetaServiceError } from './service';

export const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

export function metaJson(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: NO_STORE_HEADERS });
}

export async function extractSignedRequestParam(req: NextRequest): Promise<string> {
  const ct = (req.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('application/json')) {
    const body = (await req.json().catch(() => null)) as { signed_request?: unknown } | null;
    return typeof body?.signed_request === 'string' ? body.signed_request : '';
  }
  const form = await req.formData().catch(() => null);
  const val = form?.get('signed_request');
  return typeof val === 'string' ? val : '';
}

export function metaErrorResponse(err: unknown, fallbackMessage = 'Meta request failed') {
  if (err instanceof MetaServiceError) {
    return metaJson({ error: err.message, code: err.code || 'meta_error' }, err.status);
  }
  if (err instanceof MetaGraphError) {
    const status = err.isAuthError ? 401 : err.isPermissionError ? 403 : err.isRateLimit ? 429 : 400;
    return metaJson(
      {
        error: err.userMessage,
        code: err.isAuthError ? 'needs_reauth' : err.isPermissionError ? 'permission_denied' : 'meta_graph_error',
      },
      status
    );
  }
  const message = err instanceof Error ? err.message : fallbackMessage;
  return metaJson({ error: message, code: 'meta_error' }, 500);
}
