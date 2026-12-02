import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHmac, randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { encryptData } from '@/lib/crypto';
import { signAccessToken } from '@/lib/auth-tokens';
import { encryptMetaAccountSecret } from '@/lib/meta/service';
import { GET as verifyWebhook, POST as receiveWebhook } from '@/app/api/v1/webhooks/meta/route';
import { POST as deauthorizeWebhook } from '@/app/api/v1/webhooks/meta/deauthorize/route';
import {
  GET as deletionStatusGet,
  POST as deletionWebhook,
} from '@/app/api/v1/webhooks/meta/data-deletion/route';
import { GET as metaStatusGet } from '@/app/api/v1/meta/status/route';
import { GET as metaLeadsGet } from '@/app/api/v1/meta/leads/route';
import { POST as metaOAuthStart } from '@/app/api/v1/meta/oauth/start/route';

function signWebhookBody(rawBody: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

function createSignedRequest(payload: Record<string, unknown>, secret: string): string {
  const b64Payload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(b64Payload).digest('base64url');
  return `${sig}.${b64Payload}`;
}

describe('Meta shared webhook, deauthorize/data-deletion, RBAC & leads API', () => {
  const slug = `meta-api-test-${Date.now()}`;
  const appSecret = 'meta-webhook-secret-9988776655';
  const verifyToken = 'meta-verify-token-abc-123';

  const origEnv = {
    META_APP_ID: process.env.META_APP_ID,
    META_APP_SECRET: process.env.META_APP_SECRET,
    META_WEBHOOK_VERIFY_TOKEN: process.env.META_WEBHOOK_VERIFY_TOKEN,
    META_WEBHOOK_DEFER_PROCESS: process.env.META_WEBHOOK_DEFER_PROCESS,
  };

  let orgAId = '';
  let orgBId = '';
  let adminAToken = '';
  let salesAToken = '';
  let adminBToken = '';
  let pageAId = '';
  let pageBId = '';
  let fbUserId = '';

  beforeAll(async () => {
    process.env.META_APP_ID = 'meta-test-app-123';
    process.env.META_APP_SECRET = appSecret;
    process.env.META_WEBHOOK_VERIFY_TOKEN = verifyToken;
    process.env.META_WEBHOOK_DEFER_PROCESS = '1';

    pageAId = String(Math.floor(3000000000 + Math.random() * 900000000));
    pageBId = String(Math.floor(4000000000 + Math.random() * 900000000));
    fbUserId = String(Math.floor(5000000000 + Math.random() * 900000000));

    const [orgA, orgB] = await Promise.all([
      db.organization.create({ data: { name: 'Meta Org A', slug: `${slug}-a` } }),
      db.organization.create({ data: { name: 'Meta Org B', slug: `${slug}-b` } }),
    ]);
    orgAId = orgA.id;
    orgBId = orgB.id;

    const [adminA, salesA, adminB] = await Promise.all([
      db.user.create({
        data: { email: `admin-a-${slug}@example.test`, name: 'Admin A', passwordHash: 'x' },
      }),
      db.user.create({
        data: { email: `sales-a-${slug}@example.test`, name: 'Sales A', passwordHash: 'x' },
      }),
      db.user.create({
        data: { email: `admin-b-${slug}@example.test`, name: 'Admin B', passwordHash: 'x' },
      }),
    ]);

    await db.membership.createMany({
      data: [
        { organizationId: orgAId, userId: adminA.id, role: 'admin', receivesLeads: false },
        { organizationId: orgAId, userId: salesA.id, role: 'sales', receivesLeads: true },
        { organizationId: orgBId, userId: adminB.id, role: 'owner', receivesLeads: false },
      ],
    });

    [adminAToken, salesAToken, adminBToken] = await Promise.all([
      signAccessToken({
        userId: adminA.id,
        email: adminA.email,
        organizationId: orgAId,
        role: 'admin',
      }),
      signAccessToken({
        userId: salesA.id,
        email: salesA.email,
        organizationId: orgAId,
        role: 'sales',
      }),
      signAccessToken({
        userId: adminB.id,
        email: adminB.email,
        organizationId: orgBId,
        role: 'owner',
      }),
    ]);

    const metaAccA = await db.metaAccount.create({
      data: {
        organizationId: orgAId,
        fbUserId,
        name: 'Org A Connector',
        credentials: encryptMetaAccountSecret({ userAccessToken: 'SENSITIVE_USER_TOKEN_A' }),
        scopes: ['pages_show_list', 'leads_retrieval'],
        status: 'active',
      },
    });

    await db.leadConnection.create({
      data: {
        organizationId: orgAId,
        metaAccountId: metaAccA.id,
        name: 'Page A',
        provider: 'meta',
        enabled: true,
        externalPageId: pageAId,
        pageName: 'Page A',
        formNames: { '910': 'Goa Package Ad Form' },
        credentials: {
          ...encryptData(
            JSON.stringify({
              webhookSecret: randomUUID() + randomUUID(),
              pageAccessToken: 'SENSITIVE_PAGE_TOKEN_A',
              pageId: pageAId,
              graphVersion: 'v22.0',
            })
          ),
        },
      },
    });

    await db.leadConnection.create({
      data: {
        organizationId: orgBId,
        name: 'Page B',
        provider: 'meta',
        enabled: true,
        externalPageId: pageBId,
        pageName: 'Page B',
        formNames: { '920': 'Bali Package Ad Form' },
        credentials: {
          ...encryptData(
            JSON.stringify({
              webhookSecret: randomUUID() + randomUUID(),
              pageAccessToken: 'SENSITIVE_PAGE_TOKEN_B',
              pageId: pageBId,
              graphVersion: 'v22.0',
            })
          ),
        },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    process.env.META_APP_ID = origEnv.META_APP_ID;
    process.env.META_APP_SECRET = origEnv.META_APP_SECRET;
    process.env.META_WEBHOOK_VERIFY_TOKEN = origEnv.META_WEBHOOK_VERIFY_TOKEN;
    process.env.META_WEBHOOK_DEFER_PROCESS = origEnv.META_WEBHOOK_DEFER_PROCESS;

    await db.organization.deleteMany({ where: { id: { in: [orgAId, orgBId].filter(Boolean) } } });
    await db.user.deleteMany({ where: { email: { contains: slug } } });
    await db.$disconnect();
  });

  it('verifies GET webhook challenge token and rejects wrong tokens', async () => {
    const okReq = new NextRequest(
      `http://localhost/api/v1/webhooks/meta?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=chal_999`
    );
    const okRes = await verifyWebhook(okReq);
    expect(okRes.status).toBe(200);
    expect(await okRes.text()).toBe('chal_999');

    const badReq = new NextRequest(
      `http://localhost/api/v1/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=chal_999`
    );
    expect((await verifyWebhook(badReq)).status).toBe(403);
  });

  it('routes shared POST webhooks by page_id, deduplicates leadgen_id, acks unknown pages, and rejects oversized or unsigned payloads', async () => {
    const leadgenId = `lg_${Date.now()}`;
    const payload = {
      object: 'page',
      entry: [
        {
          id: pageAId,
          changes: [{ field: 'leadgen', value: { leadgen_id: leadgenId, form_id: '910' } }],
        },
        {
          id: '999999999999', // unconnected page
          changes: [{ field: 'leadgen', value: { leadgen_id: 'ignored_lg' } }],
        },
      ],
    };
    const raw = JSON.stringify(payload);

    // 1. Unsigned -> 401
    expect(
      (
        await receiveWebhook(
          new NextRequest('http://localhost/api/v1/webhooks/meta', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: raw,
          })
        )
      ).status
    ).toBe(401);

    // 2. Oversized > 256 KB -> 413
    const hugeBody = JSON.stringify({ pad: 'a'.repeat(260_000) });
    expect(
      (
        await receiveWebhook(
          new NextRequest('http://localhost/api/v1/webhooks/meta', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-hub-signature-256': signWebhookBody(hugeBody, appSecret),
            },
            body: hugeBody,
          })
        )
      ).status
    ).toBe(413);

    // 3. Valid signed webhook + duplicate replay
    for (let i = 0; i < 2; i++) {
      const res = await receiveWebhook(
        new NextRequest('http://localhost/api/v1/webhooks/meta', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-hub-signature-256': signWebhookBody(raw, appSecret),
          },
          body: raw,
        })
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ accepted: 1, ignored: 1 });
    }

    expect(await db.leadSubmission.count({ where: { organizationId: orgAId } })).toBe(1);
    expect(await db.leadSubmission.count({ where: { organizationId: orgBId } })).toBe(0);
  });

  it('enforces admin RBAC, tenant isolation, and zero token exposure on Meta API routes', async () => {
    // Sales user must get 403 on status, leads, and OAuth start
    expect(
      (
        await metaStatusGet(
          new NextRequest('http://localhost/api/v1/meta/status', {
            headers: { Authorization: `Bearer ${salesAToken}` },
          })
        )
      ).status
    ).toBe(403);

    expect(
      (
        await metaLeadsGet(
          new NextRequest('http://localhost/api/v1/meta/leads', {
            headers: { Authorization: `Bearer ${salesAToken}` },
          })
        )
      ).status
    ).toBe(403);

    expect(
      (
        await metaOAuthStart(
          new NextRequest('http://localhost/api/v1/meta/oauth/start', {
            method: 'POST',
            headers: { Authorization: `Bearer ${salesAToken}` },
          })
        )
      ).status
    ).toBe(403);

    // Admin A sees Page A + its lead without any secrets
    const statusRes = await metaStatusGet(
      new NextRequest('http://localhost/api/v1/meta/status', {
        headers: { Authorization: `Bearer ${adminAToken}` },
      })
    );
    expect(statusRes.status).toBe(200);
    const statusJson = await statusRes.json();
    expect(statusJson.accounts).toHaveLength(1);
    expect(statusJson.connections).toHaveLength(1);
    const statusText = JSON.stringify(statusJson);
    expect(statusText).not.toContain('SENSITIVE_USER_TOKEN_A');
    expect(statusText).not.toContain('SENSITIVE_PAGE_TOKEN_A');
    expect(statusText).not.toContain('credentials');

    const leadsARes = await metaLeadsGet(
      new NextRequest('http://localhost/api/v1/meta/leads?page=1&pageSize=25', {
        headers: { Authorization: `Bearer ${adminAToken}` },
      })
    );
    expect(leadsARes.status).toBe(200);
    const leadsAData = await leadsARes.json();
    expect(leadsAData.items.length).toBeGreaterThanOrEqual(1);
    expect(leadsAData.items[0].formName).toBe('Goa Package Ad Form');

    // Admin B cannot see Org A's Meta leads or accounts
    const leadsBRes = await metaLeadsGet(
      new NextRequest('http://localhost/api/v1/meta/leads?page=1&pageSize=25', {
        headers: { Authorization: `Bearer ${adminBToken}` },
      })
    );
    expect(leadsBRes.status).toBe(200);
    expect((await leadsBRes.json()).items).toHaveLength(0);
  });

  it('handles Meta deauthorize and data-deletion signed_request callbacks cleanly', async () => {
    const signed = createSignedRequest({ algorithm: 'HMAC-SHA256', user_id: fbUserId }, appSecret);

    const deauthRes = await deauthorizeWebhook(
      new NextRequest('http://localhost/api/v1/webhooks/meta/deauthorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signed_request: signed }),
      })
    );
    expect(deauthRes.status).toBe(200);

    const revokedAcc = await db.metaAccount.findFirstOrThrow({
      where: { organizationId: orgAId, fbUserId },
    });
    expect(revokedAcc.status).toBe('revoked');

    const delRes = await deletionWebhook(
      new NextRequest('http://localhost/api/v1/webhooks/meta/data-deletion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signed_request: signed }),
      })
    );
    expect(delRes.status).toBe(200);
    const delBody = await delRes.json();
    expect(delBody.confirmation_code).toMatch(/^del_/);
    expect(delBody.url).toContain(`/api/v1/webhooks/meta/data-deletion?code=${delBody.confirmation_code}`);

    expect(
      await db.metaAccount.count({ where: { organizationId: orgAId, fbUserId } })
    ).toBe(0);

    const statusCheck = await deletionStatusGet(
      new NextRequest(delBody.url, { method: 'GET' })
    );
    expect(statusCheck.status).toBe(200);
    expect(await statusCheck.json()).toMatchObject({
      confirmation_code: delBody.confirmation_code,
      status: 'completed',
    });
  });
});
