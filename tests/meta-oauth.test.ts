import { afterEach, describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { SignJWT } from 'jose';
import {
  buildMetaOAuthDialogUrl,
  parseMetaSignedRequest,
  signMetaOAuthState,
  verifyMetaOAuthState,
} from '@/lib/meta/oauth';
import { META_OAUTH_SCOPES } from '@/lib/meta/config';

const ORIGINAL_ENV = {
  META_APP_ID: process.env.META_APP_ID,
  META_APP_SECRET: process.env.META_APP_SECRET,
  META_GRAPH_VERSION: process.env.META_GRAPH_VERSION,
  META_LOGIN_CONFIG_ID: process.env.META_LOGIN_CONFIG_ID,
};

afterEach(() => {
  process.env.META_APP_ID = ORIGINAL_ENV.META_APP_ID;
  process.env.META_APP_SECRET = ORIGINAL_ENV.META_APP_SECRET;
  process.env.META_GRAPH_VERSION = ORIGINAL_ENV.META_GRAPH_VERSION;
  process.env.META_LOGIN_CONFIG_ID = ORIGINAL_ENV.META_LOGIN_CONFIG_ID;
});

function createSignedRequest(payload: Record<string, unknown>, secret: string): string {
  const b64Payload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(b64Payload).digest('base64url');
  return `${sig}.${b64Payload}`;
}

describe('Meta OAuth state, dialog URL, and signed_request verification', () => {
  it('signs and verifies short-lived OAuth state JWTs and rejects tampering', async () => {
    process.env.META_APP_SECRET = 'meta-test-secret-0123456789abcdef';

    const { token, jti } = await signMetaOAuthState({
      organizationId: 'org-1',
      userId: 'user-1',
      redirectOrigin: 'https://ta.zowiz.ai',
    });

    const verified = await verifyMetaOAuthState(token);
    expect(verified).toEqual({
      organizationId: 'org-1',
      userId: 'user-1',
      redirectOrigin: 'https://ta.zowiz.ai',
      jti,
      purpose: 'meta_oauth_state',
    });

    const tampered = `${token.slice(0, -4)}xxxx`;
    expect(await verifyMetaOAuthState(tampered)).toBeNull();

    const wrongPurpose = await new SignJWT({
      organizationId: 'org-1',
      userId: 'user-1',
      redirectOrigin: 'https://ta.zowiz.ai',
      purpose: 'other',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('10m')
      .sign(new TextEncoder().encode('wrong-secret'));
    expect(await verifyMetaOAuthState(wrongPurpose)).toBeNull();
  });

  it('builds Facebook Login OAuth URL with expected redirect URI, state, and scopes', () => {
    process.env.META_APP_ID = '1234567890';
    process.env.META_GRAPH_VERSION = 'v22.0';
    delete process.env.META_LOGIN_CONFIG_ID;

    const url = new URL(
      buildMetaOAuthDialogUrl({
        state: 'state_token_abc',
        redirectUri: 'https://ta.zowiz.ai/api/v1/meta/oauth/callback',
      })
    );

    expect(url.origin).toBe('https://www.facebook.com');
    expect(url.pathname).toBe('/v22.0/dialog/oauth');
    expect(url.searchParams.get('client_id')).toBe('1234567890');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://ta.zowiz.ai/api/v1/meta/oauth/callback'
    );
    expect(url.searchParams.get('state')).toBe('state_token_abc');
    expect(url.searchParams.get('scope')).toBe(META_OAUTH_SCOPES.join(','));
    expect(META_OAUTH_SCOPES).toEqual([
      'pages_show_list',
      'pages_manage_metadata',
      'pages_read_engagement',
      'leads_retrieval',
      'ads_management',
    ]);
  });

  it('uses config_id and override_default_response_type when META_LOGIN_CONFIG_ID is configured', () => {
    process.env.META_APP_ID = '1234567890';
    process.env.META_GRAPH_VERSION = 'v22.0';
    process.env.META_LOGIN_CONFIG_ID = '987654321098765';

    const url = new URL(
      buildMetaOAuthDialogUrl({
        state: 'state_token_cfg',
        redirectUri: 'https://ta.zowiz.ai/api/v1/meta/oauth/callback',
      })
    );

    expect(url.searchParams.get('config_id')).toBe('987654321098765');
    expect(url.searchParams.get('override_default_response_type')).toBe('true');
    expect(url.searchParams.get('scope')).toBeNull();
  });

  it('verifies Meta signed_request HMAC-SHA256 and rejects tampered/invalid requests', () => {
    const secret = 'app-secret-for-signed-req';
    const valid = createSignedRequest(
      { algorithm: 'HMAC-SHA256', user_id: '987654321', issued_at: 1700000000 },
      secret
    );

    expect(parseMetaSignedRequest(valid, secret)).toMatchObject({
      algorithm: 'HMAC-SHA256',
      user_id: '987654321',
    });

    expect(parseMetaSignedRequest(valid, 'wrong-secret')).toBeNull();

    const wrongAlg = createSignedRequest({ algorithm: 'MD5', user_id: '987654321' }, secret);
    expect(parseMetaSignedRequest(wrongAlg, secret)).toBeNull();
    expect(parseMetaSignedRequest('malformed', secret)).toBeNull();
  });
});
