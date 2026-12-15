import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '@/lib/db';
import { encryptData } from '@/lib/crypto';
import { graphPaginate, MetaGraphError } from '@/lib/meta/graph';
import {
  connectMetaPage,
  disconnectMetaPage,
  encryptMetaAccountSecret,
  listMetaAdAccounts,
  listMetaPages,
} from '@/lib/meta/service';
import { processSubmission, receiveSubmission } from '@/lib/lead-intake/service';

describe('Meta Graph client & service layer', () => {
  let orgId = '';
  let userId = '';
  let metaAccountId = '';
  const slug = `meta-svc-test-${Date.now()}`;
  const origAppId = process.env.META_APP_ID;
  const origAppSecret = process.env.META_APP_SECRET;

  beforeAll(async () => {
    process.env.META_APP_ID = 'meta-app-test-id';
    process.env.META_APP_SECRET = 'meta-app-test-secret-0123456789';

    const org = await db.organization.create({
      data: { name: 'Meta Service Org', slug },
    });
    orgId = org.id;

    const user = await db.user.create({
      data: {
        email: `${slug}@example.test`,
        name: 'Meta Admin',
        passwordHash: 'unused-test-hash',
        status: 'active',
      },
    });
    userId = user.id;

    await db.membership.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        role: 'owner',
        receivesLeads: false,
      },
    });

    const sales = await db.user.create({
      data: {
        email: `sales-${slug}@example.test`,
        name: 'Meta Salesperson',
        passwordHash: 'unused-test-hash',
        status: 'active',
      },
    });
    await db.membership.create({
      data: {
        organizationId: org.id,
        userId: sales.id,
        role: 'sales',
        receivesLeads: true,
        availableForLeads: true,
      },
    });

    const account = await db.metaAccount.create({
      data: {
        organizationId: org.id,
        fbUserId: `fb_${Date.now()}`,
        name: 'Adhil Iman Test',
        credentials: encryptMetaAccountSecret({ userAccessToken: 'USER_SECRET_TOKEN_ABC' }),
        scopes: ['pages_show_list', 'leads_retrieval', 'ads_read'],
        status: 'active',
        connectedById: user.id,
      },
    });
    metaAccountId = account.id;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    process.env.META_APP_ID = origAppId;
    process.env.META_APP_SECRET = origAppSecret;
    if (orgId) {
      await db.organization.deleteMany({ where: { id: orgId } });
    }
    await db.user.deleteMany({ where: { email: { contains: slug } } });
    await db.$disconnect();
  });

  it('paginates Meta Graph lists and rejects non-Meta pagination URLs', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          data: [{ id: '1' }],
          paging: { next: 'https://graph.facebook.com/v22.0/me/adaccounts?after=c1' },
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          data: [{ id: '2' }],
          paging: { next: 'https://evil.example.com/steal-token' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const rows = await graphPaginate<{ id: string }>('me/adaccounts', 'TOKEN_123');
    expect(rows).toEqual([{ id: '1' }, { id: '2' }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('marks MetaAccount needs_reauth when Meta Graph returns OAuth error code 190', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        Response.json(
          { error: { message: 'Session has expired', code: 190 } },
          { status: 400 }
        )
      )
    );

    await expect(listMetaAdAccounts(orgId, { metaAccountId })).rejects.toBeInstanceOf(
      MetaGraphError
    );
    const acc = await db.metaAccount.findUniqueOrThrow({ where: { id: metaAccountId } });
    expect(acc.status).toBe('needs_reauth');

    // Restore active status for remaining tests
    await db.metaAccount.update({
      where: { id: metaAccountId },
      data: { status: 'active', lastError: null },
    });
  });

  it('lists Pages without leaking page access tokens and connects/disconnects a Page cleanly', async () => {
    const pageId = String(Math.floor(1000000000 + Math.random() * 900000000));

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        // 1. listMetaPages -> GET /me/accounts
        .mockResolvedValueOnce(
          Response.json({
            data: [
              {
                id: pageId,
                name: 'Zowiz Holidays Page',
                category: 'Travel Agency',
                tasks: ['MANAGE', 'ADVERTISE'],
              },
            ],
          })
        )
        // 2. connectMetaPage -> GET /me/accounts (with access_token)
        .mockResolvedValueOnce(
          Response.json({
            data: [
              {
                id: pageId,
                name: 'Zowiz Holidays Page',
                access_token: 'SECRET_PAGE_TOKEN_XYZ',
                tasks: ['MANAGE', 'ADVERTISE'],
              },
            ],
          })
        )
        // 3. connectMetaPage -> POST /{pageId}/subscribed_apps
        .mockResolvedValueOnce(Response.json({ success: true }))
        // 4. connectMetaPage -> GET /{pageId}/leadgen_forms
        .mockResolvedValueOnce(Response.json({ data: [{ id: '9001', name: 'Kerala Holiday Form' }] }))
        // 5. disconnectMetaPage -> DELETE /{pageId}/subscribed_apps
        .mockResolvedValueOnce(Response.json({ success: true }))
    );

    const listed = await listMetaPages(orgId, { metaAccountId });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: pageId, name: 'Zowiz Holidays Page', connected: false });
    expect(JSON.stringify(listed)).not.toContain('SECRET_PAGE_TOKEN');
    expect(JSON.stringify(listed)).not.toContain('USER_SECRET_TOKEN');

    const conn = await connectMetaPage({
      organizationId: orgId,
      actorUserId: userId,
      pageId,
      metaAccountId,
      adAccountId: 'act_555666',
      adAccountName: 'Zowiz Ads',
      syncAllCampaigns: false,
      campaignIds: ['777'],
    });
    expect(conn.externalPageId).toBe(pageId);
    expect(conn.campaignIds).toEqual(['777']);

    const dbConn = await db.leadConnection.findUniqueOrThrow({ where: { id: conn.id } });
    expect(JSON.stringify(dbConn.credentials)).not.toContain('SECRET_PAGE_TOKEN_XYZ');

    await disconnectMetaPage({ organizationId: orgId, actorUserId: userId, pageId });
    const afterDisconnect = await db.leadConnection.findUniqueOrThrow({ where: { id: conn.id } });
    expect(afterDisconnect.enabled).toBe(false);
    expect(afterDisconnect.externalPageId).toBeNull();
  });

  it('applies campaign filtering inside processSubmission when syncAllCampaigns is false', async () => {
    const conn = await db.leadConnection.create({
      data: {
        organizationId: orgId,
        name: 'Filtered Page',
        provider: 'meta',
        enabled: true,
        externalPageId: String(Math.floor(2000000000 + Math.random() * 900000000)),
        pageName: 'Filtered Page',
        syncAllCampaigns: false,
        campaignIds: ['111'],
        formNames: { '500': 'Maldives Luxury Form' },
        credentials: {
          ...encryptData(
            JSON.stringify({
              webhookSecret: randomUUID() + randomUUID(),
              pageAccessToken: 'PAGE_TOK_FILTER',
              pageId: '2000000001',
              graphVersion: 'v22.0',
            })
          ),
        },
      },
    });

    const skippedSub = await receiveSubmission(conn, `lead_skip_${Date.now()}`, {
      leadgen_id: 'lead_skip',
    });
    const matchedSub = await receiveSubmission(conn, `lead_keep_${Date.now()}`, {
      leadgen_id: 'lead_keep',
    });

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        // Unselected campaign 999 -> ignored
        .mockResolvedValueOnce(
          Response.json({
            id: skippedSub.externalId,
            form_id: '500',
            campaign_id: '999',
            ad_id: '444',
            field_data: [
              { name: 'full_name', values: ['Skipped User'] },
              { name: 'email', values: ['skip@example.test'] },
            ],
          })
        )
        // Selected campaign 111 -> processed into Lead & Contact
        .mockResolvedValueOnce(
          Response.json({
            id: matchedSub.externalId,
            form_id: '500',
            campaign_id: '111',
            campaign_name: 'Maldives Summer Campaign',
            ad_id: '445',
            ad_name: 'Maldives Video Ad',
            field_data: [
              { name: 'full_name', values: ['Matched Traveller'] },
              { name: 'phone_number', values: ['+919876540001'] },
              { name: 'email', values: ['matched@example.test'] },
            ],
          })
        )
    );

    await processSubmission(skippedSub.id);
    await processSubmission(matchedSub.id);

    const skippedRow = await db.leadSubmission.findUniqueOrThrow({ where: { id: skippedSub.id } });
    expect(skippedRow.status).toBe('ignored');
    expect(skippedRow.error).toContain('Campaign not selected');

    const matchedRow = await db.leadSubmission.findUniqueOrThrow({
      where: { id: matchedSub.id },
      include: { lead: true },
    });
    expect(matchedRow.status).toBe('processed');
    expect(matchedRow.lead).toMatchObject({
      source: 'meta',
      formName: 'Maldives Luxury Form',
      campaignId: '111',
      campaignName: 'Maldives Summer Campaign',
      adName: 'Maldives Video Ad',
    });
  });

  it('persists fetched Meta field_data onto LeadSubmission.payload and formats errors cleanly on failure', async () => {
    const conn = await db.leadConnection.create({
      data: {
        organizationId: orgId,
        name: 'Failed Validation Page',
        provider: 'meta',
        enabled: true,
        externalPageId: String(Math.floor(2100000000 + Math.random() * 900000000)),
        pageName: 'Failed Validation Page',
        formNames: { '600': 'Custom Academy Form' },
        credentials: {
          ...encryptData(
            JSON.stringify({
              webhookSecret: randomUUID() + randomUUID(),
              pageAccessToken: 'PAGE_TOK_FAIL_PERSIST',
              pageId: '2100000001',
              graphVersion: 'v22.0',
            })
          ),
        },
      },
    });

    const sub = await receiveSubmission(conn, `lead_fail_persist_${Date.now()}`, {
      leadgen_id: 'lead_fail_persist',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        Response.json({
          id: sub.externalId,
          form_id: '600',
          field_data: [
            { name: 'full_name', values: ['Riya Sen'] },
            { name: 'preferred_course', values: ['React Bootcamp'] },
          ],
        })
      )
    );

    await processSubmission(sub.id);

    const saved = await db.leadSubmission.findUniqueOrThrow({ where: { id: sub.id } });
    expect(saved.status).toBe('failed');
    expect(saved.error).toContain('fields received: full_name, preferred_course');
    expect(saved.error?.trim().startsWith('[')).toBe(false);
    expect(saved.payload).toMatchObject({
      form_id: '600',
      form_name: 'Custom Academy Form',
      field_data: [
        { name: 'full_name', values: ['Riya Sen'] },
        { name: 'preferred_course', values: ['React Bootcamp'] },
      ],
    });
  });
});
