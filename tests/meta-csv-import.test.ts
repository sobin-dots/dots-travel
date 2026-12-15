import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '@/lib/db';
import { decodeMetaCsvBuffer, importMetaLeadsCsv, parseMetaLeadsCsv } from '@/lib/meta/csv-import';

describe('Meta Leads Center CSV decoder, parser, and idempotent importer', () => {
  const slug = `meta-csv-test-${Date.now()}`;
  let orgId = '';
  let adminUserId = '';

  beforeAll(async () => {
    const org = await db.organization.create({
      data: { name: 'Meta CSV Org', slug },
    });
    orgId = org.id;

    const admin = await db.user.create({
      data: {
        email: `admin-${slug}@example.test`,
        name: 'CSV Admin',
        passwordHash: 'unused-test-hash',
        status: 'active',
      },
    });
    adminUserId = admin.id;

    const sales = await db.user.create({
      data: {
        email: `sales-${slug}@example.test`,
        name: 'CSV Sales',
        passwordHash: 'unused-test-hash',
        status: 'active',
      },
    });

    await db.membership.createMany({
      data: [
        { organizationId: orgId, userId: adminUserId, role: 'owner', receivesLeads: false },
        { organizationId: orgId, userId: sales.id, role: 'sales', receivesLeads: true },
      ],
    });
  });

  afterAll(async () => {
    if (orgId) {
      await db.organization.deleteMany({ where: { id: orgId } });
    }
    await db.user.deleteMany({ where: { email: { contains: slug } } });
    await db.$disconnect();
  });

  it('decodes UTF-16LE BOM tab-delimited Meta exports and strips p:/l: prefixes cleanly', () => {
    const tsv = [
      'id\tcreated_time\tform_id\tform_name\tfull_name\tphone_number\temail\tsource\tchannel',
      'l:111222333\t2026-12-10T10:00:00+0000\tf:444555\tSummer Holiday\tSobin Jm\tp:+919876543210\tjmsobin@gmail.com\tPaid\tFacebook',
      '\t4/3/2024\t\t\tAbinesh\t\t\tOrganic\tInstagram',
    ].join('\n');

    const utf16WithBom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(tsv, 'utf16le')]);
    const decoded = decodeMetaCsvBuffer(utf16WithBom);
    const parsed = parseMetaLeadsCsv(decoded);

    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      externalId: '111222333',
      formId: '444555',
      formName: 'Summer Holiday',
      name: 'Sobin Jm',
      phone: '+919876543210',
      email: 'jmsobin@gmail.com',
      isValid: true,
    });
    expect(parsed[0].tags).toEqual(expect.arrayContaining(['meta_csv_import', 'Paid', 'Facebook']));

    expect(parsed[1]).toMatchObject({
      name: 'Abinesh',
      isValid: true,
      source: 'Organic',
      channel: 'Instagram',
    });
    expect(parsed[1].externalId).toMatch(/^csv_/);
    expect(parsed[1].createdAt?.getFullYear()).toBe(2024);
  });

  it('imports Paid, Direct, and name-only Organic Instagram leads into Enquiries and deduplicates re-uploads', async () => {
    const csv = [
      'id,Date added,Name,Phone,Email,Source,Channel,form_name',
      'l:9001,2026-12-10T12:00:00+0000,Sobin Jm,p:+919876500101,jmsobin@example.test,Paid,Facebook,Travel Enquiry',
      ',2026-11-27T09:00:00+0000,Arun,,arun.direct@example.test,Direct,Email,',
      ',2024-04-03T10:00:00+0000,Abinesh,,,Organic,Instagram,',
    ].join('\n');

    const first = await importMetaLeadsCsv({
      organizationId: orgId,
      actorUserId: adminUserId,
      fileName: 'leads-center-export.csv',
      csvText: csv,
    });

    expect(first).toMatchObject({
      totalRows: 3,
      imported: 3,
      duplicates: 0,
      failed: 0,
    });

    const leads = await db.lead.findMany({
      where: { organizationId: orgId, source: 'meta' },
      include: { contact: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(leads).toHaveLength(3);
    expect(leads[0].contact?.name).toBe('Abinesh');
    expect(leads[0].createdAt.getFullYear()).toBe(2024);
    expect(leads[0].tags).toEqual(expect.arrayContaining(['meta_csv_import', 'Organic', 'Instagram']));
    expect(leads[1].contact?.email).toBe('arun.direct@example.test');
    expect(leads[2].contact?.phone).toBe('+919876500101');
    expect(leads[2].formName).toBe('Travel Enquiry');

    const second = await importMetaLeadsCsv({
      organizationId: orgId,
      actorUserId: adminUserId,
      fileName: 'leads-center-export.csv',
      csvText: csv,
    });

    expect(second).toMatchObject({
      totalRows: 3,
      imported: 0,
      duplicates: 3,
      failed: 0,
    });
  });
});
