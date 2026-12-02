import { getMetaGraphVersion } from './config';

export interface MetaGraphErrorPayload {
  message?: string;
  type?: string;
  code?: number;
  error_subcode?: number;
  error_user_title?: string;
  error_user_msg?: string;
  fbtrace_id?: string;
}

export class MetaGraphError extends Error {
  status: number;
  code?: number;
  subcode?: number;
  isAuthError: boolean;
  isPermissionError: boolean;
  isRateLimit: boolean;
  userMessage: string;

  constructor(options: {
    status: number;
    message: string;
    code?: number;
    subcode?: number;
    userMessage?: string;
  }) {
    super(options.message);
    this.name = 'MetaGraphError';
    this.status = options.status;
    this.code = options.code;
    this.subcode = options.subcode;
    this.isAuthError = options.code === 190 || options.status === 401;
    this.isPermissionError = options.code === 10 || options.code === 200 || options.status === 403;
    this.isRateLimit = [4, 17, 32, 613].includes(options.code ?? -1) || options.status === 429;
    this.userMessage =
      options.userMessage || mapMetaErrorToUserMessage(options.status, options.code, options.message);
  }
}

export function mapMetaErrorToUserMessage(
  status: number,
  code: number | undefined,
  rawMessage: string
): string {
  if (code === 190 || status === 401) {
    return 'Your Facebook session has expired or been revoked. Click Reconnect Facebook to refresh access.';
  }
  if (code === 10 || code === 200 || status === 403) {
    return 'Meta denied permission. Ensure you are an admin of the Page, have accepted Meta Lead Ads Terms, and granted CRM Lead Access in Meta Business Suite.';
  }
  if ([4, 17, 32, 613].includes(code ?? -1) || status === 429) {
    return 'Meta Graph API rate limit reached. Please wait a minute and retry.';
  }
  return rawMessage || `Meta Graph API request failed (HTTP ${status})`;
}

export interface GraphRequestOptions {
  version?: string;
  timeoutMs?: number;
}

function buildGraphUrl(
  path: string,
  params?: Record<string, string | number | boolean | undefined>,
  version?: string
): URL {
  const graphVersion = version && /^v\d+\.\d+$/.test(version) ? version : getMetaGraphVersion();
  const url =
    path.startsWith('https://') || path.startsWith('http://')
      ? new URL(path)
      : new URL(`https://graph.facebook.com/${graphVersion}/${path.replace(/^\/+/, '')}`);

  if (url.origin !== 'https://graph.facebook.com') {
    throw new MetaGraphError({
      status: 400,
      message: 'Refusing non-Meta Graph API pagination URL',
      userMessage: 'Invalid Meta API pagination URL received.',
    });
  }

  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return url;
}

async function executeGraphRequest<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  accessToken: string,
  params?: Record<string, string | number | boolean | undefined>,
  bodyParams?: Record<string, string | number | boolean | undefined>,
  options?: GraphRequestOptions
): Promise<T> {
  const url = buildGraphUrl(path, params, options?.version);
  const headers: Record<string, string> = {};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  let body: URLSearchParams | undefined;
  if (method === 'POST' && bodyParams) {
    body = new URLSearchParams();
    for (const [key, value] of Object.entries(bodyParams)) {
      if (value !== undefined) {
        body.set(key, String(value));
      }
    }
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
  }

  const res = await fetch(url, {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(options?.timeoutMs ?? 15_000),
    cache: 'no-store',
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  }

  const errObj =
    parsed.error && typeof parsed.error === 'object'
      ? (parsed.error as MetaGraphErrorPayload)
      : null;

  if (!res.ok || errObj) {
    const rawMsg =
      errObj?.error_user_msg ||
      errObj?.message ||
      (typeof parsed.error === 'string' ? parsed.error : '') ||
      `Meta Graph API error (HTTP ${res.status})`;
    throw new MetaGraphError({
      status: res.status || 400,
      message: rawMsg,
      code: errObj?.code,
      subcode: errObj?.error_subcode,
    });
  }

  return parsed as T;
}

export async function graphGet<T = Record<string, unknown>>(
  path: string,
  accessToken: string,
  params?: Record<string, string | number | boolean | undefined>,
  options?: GraphRequestOptions
): Promise<T> {
  return executeGraphRequest<T>('GET', path, accessToken, params, undefined, options);
}

export async function graphPost<T = Record<string, unknown>>(
  path: string,
  accessToken: string,
  bodyParams?: Record<string, string | number | boolean | undefined>,
  options?: GraphRequestOptions
): Promise<T> {
  return executeGraphRequest<T>('POST', path, accessToken, undefined, bodyParams, options);
}

export async function graphDelete<T = Record<string, unknown>>(
  path: string,
  accessToken: string,
  params?: Record<string, string | number | boolean | undefined>,
  options?: GraphRequestOptions
): Promise<T> {
  return executeGraphRequest<T>('DELETE', path, accessToken, params, undefined, options);
}

export interface GraphListResponse<T> {
  data?: T[];
  paging?: {
    next?: string;
    cursors?: {
      after?: string;
      before?: string;
    };
  };
}

export async function graphPaginate<T>(
  path: string,
  accessToken: string,
  params?: Record<string, string | number | boolean | undefined>,
  maxPages = 5,
  options?: GraphRequestOptions
): Promise<T[]> {
  const items: T[] = [];
  let nextUrl: string | null = path;
  let firstRequest = true;

  for (let page = 0; page < maxPages && nextUrl; page++) {
    const res: GraphListResponse<T> = await graphGet<GraphListResponse<T>>(
      nextUrl,
      accessToken,
      firstRequest ? params : undefined,
      options
    );
    firstRequest = false;
    if (Array.isArray(res.data)) {
      items.push(...res.data);
    }
    const next = res.paging?.next;
    if (next && typeof next === 'string') {
      try {
        const parsedNext = new URL(next);
        nextUrl = parsedNext.origin === 'https://graph.facebook.com' ? next : null;
      } catch {
        nextUrl = null;
      }
    } else {
      nextUrl = null;
    }
  }

  return items;
}
