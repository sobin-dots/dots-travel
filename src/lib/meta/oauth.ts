import { SignJWT, jwtVerify } from 'jose';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { getMetaAppConfig, getMetaGraphVersion, META_OAUTH_SCOPES } from './config';
import { graphGet, MetaGraphError } from './graph';

export interface MetaOAuthStatePayload {
  organizationId: string;
  userId: string;
  redirectOrigin: string;
  jti: string;
  purpose: 'meta_oauth_state';
}

function getOAuthStateSecret(): Uint8Array {
  const config = getMetaAppConfig();
  const base =
    config.appSecret ||
    process.env.JWT_ACCESS_SECRET ||
    'fallback-meta-oauth-state-secret-32-chars';
  const digest = createHash('sha256').update(`meta-oauth-state:${base}`).digest();
  return new Uint8Array(digest);
}

export async function signMetaOAuthState(payload: {
  organizationId: string;
  userId: string;
  redirectOrigin: string;
}): Promise<{ token: string; jti: string }> {
  const jti = randomUUID();
  const token = await new SignJWT({
    organizationId: payload.organizationId,
    userId: payload.userId,
    redirectOrigin: payload.redirectOrigin,
    purpose: 'meta_oauth_state',
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(getOAuthStateSecret());
  return { token, jti };
}

export async function verifyMetaOAuthState(token: string): Promise<MetaOAuthStatePayload | null> {
  try {
    const { payload } = await jwtVerify(token, getOAuthStateSecret());
    if (
      payload.purpose !== 'meta_oauth_state' ||
      typeof payload.organizationId !== 'string' ||
      typeof payload.userId !== 'string' ||
      typeof payload.redirectOrigin !== 'string' ||
      typeof payload.jti !== 'string'
    ) {
      return null;
    }
    return {
      organizationId: payload.organizationId,
      userId: payload.userId,
      redirectOrigin: payload.redirectOrigin,
      jti: payload.jti,
      purpose: 'meta_oauth_state',
    };
  } catch {
    return null;
  }
}

export function buildMetaOAuthDialogUrl(options: {
  state: string;
  redirectUri: string;
  scopes?: readonly string[];
  configId?: string;
}): string {
  const { appId, graphVersion, loginConfigId } = getMetaAppConfig();
  if (!appId) {
    throw new Error('META_APP_ID is not configured');
  }
  const url = new URL(`https://www.facebook.com/${graphVersion}/dialog/oauth`);
  url.searchParams.set('client_id', appId);
  url.searchParams.set('redirect_uri', options.redirectUri);
  url.searchParams.set('state', options.state);
  url.searchParams.set('response_type', 'code');

  const effectiveConfigId = (options.configId ?? loginConfigId).trim();
  if (effectiveConfigId) {
    url.searchParams.set('config_id', effectiveConfigId);
    url.searchParams.set('override_default_response_type', 'true');
  } else {
    url.searchParams.set('auth_type', 'rerequest');
    url.searchParams.set('scope', (options.scopes || META_OAUTH_SCOPES).join(','));
  }

  return url.toString();
}

export interface ExchangedMetaIdentity {
  fbUserId: string;
  name: string;
  pictureUrl: string | null;
  userAccessToken: string;
  scopes: string[];
  tokenExpiresAt: Date | null;
}

interface TokenExchangeResponse {
  access_token?: string;
  expires_in?: number;
}

interface DebugTokenResponse {
  data?: {
    is_valid?: boolean;
    user_id?: string;
    scopes?: string[];
    expires_at?: number;
  };
}

interface MeProfileResponse {
  id?: string;
  name?: string;
  picture?: {
    data?: {
      url?: string;
    };
  };
}

export async function exchangeMetaOAuthCode(options: {
  code: string;
  redirectUri: string;
}): Promise<ExchangedMetaIdentity> {
  const config = getMetaAppConfig();
  if (!config.configured) {
    throw new MetaGraphError({
      status: 500,
      message: 'META_APP_ID and META_APP_SECRET must be configured.',
      userMessage: 'Meta platform credentials are missing on the server.',
    });
  }

  // 1. Exchange authorization code for short-lived user access token
  const shortRes = await graphGet<TokenExchangeResponse>('oauth/access_token', '', {
    client_id: config.appId,
    client_secret: config.appSecret,
    redirect_uri: options.redirectUri,
    code: options.code,
  });

  if (!shortRes.access_token) {
    throw new MetaGraphError({
      status: 400,
      message: 'Meta OAuth did not return an access token',
    });
  }

  // 2. Exchange for a 60-day long-lived user access token
  let longToken = shortRes.access_token;
  let expiresIn = shortRes.expires_in;
  try {
    const longRes = await graphGet<TokenExchangeResponse>('oauth/access_token', '', {
      grant_type: 'fb_exchange_token',
      client_id: config.appId,
      client_secret: config.appSecret,
      fb_exchange_token: shortRes.access_token,
    });
    if (longRes.access_token) {
      longToken = longRes.access_token;
      expiresIn = longRes.expires_in ?? expiresIn;
    }
  } catch {
    // Keep short-lived token if long-lived exchange fails in restricted environments
  }

  // 3. Inspect granted scopes & expiry via debug_token using app access token
  let scopes: string[] = [];
  let tokenExpiresAt: Date | null =
    typeof expiresIn === 'number' && expiresIn > 0
      ? new Date(Date.now() + expiresIn * 1000)
      : null;

  try {
    const appAccessToken = `${config.appId}|${config.appSecret}`;
    const debugRes = await graphGet<DebugTokenResponse>(
      'debug_token',
      appAccessToken,
      { input_token: longToken },
      { version: getMetaGraphVersion() }
    );
    if (Array.isArray(debugRes.data?.scopes)) {
      scopes = debugRes.data.scopes;
    }
    if (typeof debugRes.data?.expires_at === 'number' && debugRes.data.expires_at > 0) {
      tokenExpiresAt = new Date(debugRes.data.expires_at * 1000);
    }
  } catch {
    // Best-effort scope inspection
  }

  // 4. Fetch connected user profile
  const profile = await graphGet<MeProfileResponse>('me', longToken, {
    fields: 'id,name,picture.type(normal)',
  });

  if (!profile.id || !profile.name) {
    throw new MetaGraphError({
      status: 400,
      message: 'Unable to resolve Facebook user profile',
    });
  }

  return {
    fbUserId: String(profile.id),
    name: profile.name,
    pictureUrl: profile.picture?.data?.url || null,
    userAccessToken: longToken,
    scopes,
    tokenExpiresAt,
  };
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

export function parseMetaSignedRequest(
  signedRequest: string,
  appSecret: string
): Record<string, unknown> | null {
  if (!signedRequest || !appSecret) return null;
  const parts = signedRequest.split('.');
  if (parts.length !== 2) return null;

  const [encodedSig, encodedPayload] = parts;
  if (!encodedSig || !encodedPayload) return null;

  try {
    const providedSig = base64UrlDecode(encodedSig);
    const expectedSig = createHmac('sha256', appSecret).update(encodedPayload).digest();
    if (providedSig.length !== expectedSig.length || !timingSafeEqual(providedSig, expectedSig)) {
      return null;
    }

    const decoded = JSON.parse(base64UrlDecode(encodedPayload).toString('utf8')) as Record<
      string,
      unknown
    >;
    if (String(decoded.algorithm || '').toUpperCase() !== 'HMAC-SHA256') {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}
