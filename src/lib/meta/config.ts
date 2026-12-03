import { type NextRequest } from 'next/server';
import { resolveRequestBaseUrl } from '@/lib/webhook-helper';

export const META_OAUTH_SCOPES = [
  'pages_show_list',
  'pages_manage_metadata',
  'pages_read_engagement',
  'pages_manage_ads',
  'leads_retrieval',
  'ads_management',
  'ads_read',
  'business_management',
] as const;

export const DEFAULT_META_GRAPH_VERSION = 'v22.0';

export function getMetaGraphVersion(): string {
  const raw = process.env.META_GRAPH_VERSION?.trim();
  if (raw && /^v\d+\.\d+$/.test(raw)) {
    return raw;
  }
  return DEFAULT_META_GRAPH_VERSION;
}

export interface MetaAppConfig {
  appId: string;
  appSecret: string;
  webhookVerifyToken: string;
  graphVersion: string;
  loginConfigId: string;
  configured: boolean;
}

export function getMetaAppConfig(): MetaAppConfig {
  const appId = (process.env.META_APP_ID || '').trim();
  const appSecret = (process.env.META_APP_SECRET || '').trim();
  const webhookVerifyToken = (process.env.META_WEBHOOK_VERIFY_TOKEN || '').trim();
  const loginConfigId = (process.env.META_LOGIN_CONFIG_ID || '').trim();
  return {
    appId,
    appSecret,
    webhookVerifyToken,
    graphVersion: getMetaGraphVersion(),
    loginConfigId,
    configured: Boolean(appId && appSecret),
  };
}

function isLocalOrigin(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1'
    );
  } catch {
    return true;
  }
}

export function resolveMetaPublicBaseUrl(req: NextRequest): string {
  const requestBase = resolveRequestBaseUrl(req).trim().replace(/\/+$/, '');
  const configuredBase = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (configuredBase && (!isLocalOrigin(configuredBase) || isLocalOrigin(requestBase))) {
    return configuredBase;
  }
  return requestBase;
}
