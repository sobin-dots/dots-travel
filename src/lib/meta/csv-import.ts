import { createHash, randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { encryptData } from '@/lib/crypto';
import { logAuditEvent } from '@/lib/api-auth';
import { parseCSVText } from '@/lib/csv-parser';
import { DuplicateTripEnquiryError } from '@/lib/enquiry-duplicates';
import {
  extractMetaContactFields,
  formatLeadIntakeError,
  isDummyMetaValue,
  parseMetaTimestamp,
  type Enquiry,
} from '@/lib/lead-intake/normalize';
import { createEnquiry } from '@/lib/lead-intake/service';
import { normalizeAndValidatePhone } from '@/lib/phone-validation';
import { MetaServiceError } from './service';

const MAX_META_CSV_ROWS = 2000;
const META_ID_PREFIX_RE = /^(?:l|f|c|ag|as):/i;
const META_PHONE_PREFIX_RE = /^p:(?=[+\d(\s])/i;

const META_METADATA_KEYS = new Set([
  'id',
  'lead_id',
  'created_time',
  'date_added',
  'date',
  'created',
  'created_at',
  'form_id',
  'form_name',
  'campaign_id',
  'campaign_name',
  'ad_id',
  'ad_name',
  'adset_id',
  'adset_name',
  'adgroup_id',
  'source',
  'channel',
  'platform',
  'stage',
  'status',
  'lead_status',
  'owner',
  'assigned_to',
  'is_organic',
  'page_id',
  'page_name',
]);

export interface ParsedMetaCsvRow {
  rowIndex: number;
  externalId: string;
  createdAt: Date | null;
  formId: string;
  formName: string;
  campaignId?: string;
  campaignName?: string;
  adId?: string;
  adName?: string;
  adGroupId?: string;
  source?: string;
  channel?: string;
  stage?: string;
  status?: string;
  tags: string[];
  name: string;
  phone?: string;
  email?: string;
  fieldData: Array<{ name: string; values: string[] }>;
  answers: Record<string, string>;
  isValid: boolean;
  error?: string;
}

export interface MetaCsvImportResult {
  totalRows: number;
  imported: number;
  duplicates: number;
  failed: number;
  connectionName: string;
  errors: string[];
}

export function decodeMetaCsvBuffer(buffer: Buffer): string {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le');
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const sliced = Buffer.from(buffer.subarray(2));
    for (let i = 0; i + 1 < sliced.length; i += 2) {
      const hi = sliced[i];
      sliced[i] = sliced[i + 1];
      sliced[i + 1] = hi;
    }
    return sliced.toString('utf16le');
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString('utf8');
  }
  const sampleLen = Math.min(200, buffer.length);
  let hasNullByte = false;
  for (let i = 0; i < sampleLen; i++) {
    if (buffer[i] === 0x00) {
      hasNullByte = true;
      break;
    }
  }
  return buffer.toString(hasNullByte ? 'utf16le' : 'utf8');
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function stripMetaIdPrefix(value: string): string {
  return value.trim().replace(META_ID_PREFIX_RE, '').trim();
}

function stripMetaPhonePrefix(value: string): string {
  return value.trim().replace(META_PHONE_PREFIX_RE, '').trim();
}

function detectDelimiter(csvText: string): string {
  const firstLine = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .find((line) => line.trim().length > 0);
  if (!firstLine) return ',';
  const tabs = (firstLine.match(/\t/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  return tabs > commas ? '\t' : ',';
}

export function parseMetaLeadsCsv(csvText: string): ParsedMetaCsvRow[] {
  const delimiter = detectDelimiter(csvText);
  const matrix = parseCSVText(csvText, delimiter);
  if (matrix.length < 2) return [];

  const rawHeaders = matrix[0];
  const normHeaders = rawHeaders.map(normalizeHeaderKey);
  const dataRows = matrix.slice(1);

  const parsedRows: ParsedMetaCsvRow[] = [];

  dataRows.forEach((cells, idx) => {
    if (!cells.some((c) => c && c.trim().length > 0)) return;

    const byNormKey = new Map<string, string>();
    const fieldData: Array<{ name: string; values: string[] }> = [];

    for (let col = 0; col < rawHeaders.length; col++) {
      const rawHeader = rawHeaders[col]?.trim() || '';
      const normKey = normHeaders[col] || '';
      const rawCell = (cells[col] ?? '').trim();
      if (!rawHeader || !rawCell) continue;

      if (normKey && !byNormKey.has(normKey)) {
        byNormKey.set(normKey, rawCell);
      }

      if (!META_METADATA_KEYS.has(normKey)) {
        const cleanedCell = stripMetaPhonePrefix(rawCell);
        fieldData.push({ name: rawHeader, values: [cleanedCell] });
      }
    }

    const pickMeta = (...keys: string[]) => {
      for (const k of keys) {
        const v = byNormKey.get(k);
        if (v) return v;
      }
      return '';
    };

    const rawId = stripMetaIdPrefix(pickMeta('id', 'lead_id'));
    const rawCreated = pickMeta('created_time', 'date_added', 'created', 'date', 'created_at');
    const createdAt = parseMetaTimestamp(rawCreated);
    const formId = stripMetaIdPrefix(pickMeta('form_id')) || 'meta_csv';
    const formName = pickMeta('form_name') || 'Meta Leads Center CSV';
    const campaignId = stripMetaIdPrefix(pickMeta('campaign_id')) || undefined;
    const campaignName = pickMeta('campaign_name') || undefined;
    const adId = stripMetaIdPrefix(pickMeta('ad_id')) || undefined;
    const adName = pickMeta('ad_name') || undefined;
    const adGroupId = stripMetaIdPrefix(pickMeta('adset_id', 'adgroup_id')) || undefined;
    const csvSource = pickMeta('source', 'is_organic') || undefined;
    const csvChannel = pickMeta('channel', 'platform') || undefined;
    const csvStage = pickMeta('stage') || undefined;
    const csvStatus = pickMeta('status', 'lead_status') || undefined;

    const extracted = extractMetaContactFields(fieldData);

    const tags = Array.from(
      new Set(
        ['meta_csv_import', csvSource, csvChannel]
          .map((t) => (t ? t.trim().slice(0, 50) : ''))
          .filter(Boolean)
      )
    );

    const validEmail =
      extracted.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(extracted.email)
        ? extracted.email.trim().toLowerCase()
        : undefined;
    const validatedPhone =
      extracted.phone ||
      (extracted.rawPhone && !isDummyMetaValue(extracted.rawPhone)
        ? (() => {
            const p = normalizeAndValidatePhone(extracted.rawPhone);
            return p.valid ? p.phone : undefined;
          })()
        : undefined);

    const cleanedName = extracted.name?.trim() || 'New enquiry';
    const hasUsableName = cleanedName !== 'New enquiry' && cleanedName.length >= 2;
    const isValid = Boolean(validatedPhone || validEmail || hasUsableName);

    const externalId =
      rawId ||
      `csv_${createHash('sha256')
        .update(
          [
            cleanedName.toLowerCase(),
            validatedPhone || '',
            validEmail || '',
            createdAt ? createdAt.toISOString() : rawCreated,
            formName.toLowerCase(),
            csvChannel?.toLowerCase() || '',
          ].join('|')
        )
        .digest('hex')
        .slice(0, 20)}`;

    parsedRows.push({
      rowIndex: idx + 2,
      externalId,
      createdAt,
      formId,
      formName,
      campaignId,
      campaignName,
      adId,
      adName,
      adGroupId,
      source: csvSource,
      channel: csvChannel,
      stage: csvStage,
      status: csvStatus,
      tags,
      name: cleanedName,
      phone: validatedPhone,
      email: validEmail,
      fieldData,
      answers: extracted.answers,
      isValid,
      error: isValid ? undefined : 'Row must contain a name (2+ characters), phone, or email.',
    });
  });

  return parsedRows;
}

async function resolveCsvImportConnection(organizationId: string, connectionId?: string) {
  if (connectionId) {
    const conn = await db.leadConnection.findFirst({
      where: { id: connectionId, organizationId, provider: 'meta' },
      select: { id: true, organizationId: true, name: true, pageName: true },
    });
    if (!conn) {
      throw new MetaServiceError('Selected Meta Page connection was not found.', 404);
    }
    return conn;
  }

  const existingActive = await db.leadConnection.findFirst({
    where: { organizationId, provider: 'meta', enabled: true },
    orderBy: [{ externalPageId: 'desc' }, { updatedAt: 'desc' }],
    select: { id: true, organizationId: true, name: true, pageName: true },
  });
  if (existingActive) return existingActive;

  const existingCsv = await db.leadConnection.findFirst({
    where: { organizationId, provider: 'meta', name: 'Meta Leads Center CSV' },
    select: { id: true, organizationId: true, name: true, pageName: true },
  });
  if (existingCsv) return existingCsv;

  return db.leadConnection.create({
    data: {
      organizationId,
      name: 'Meta Leads Center CSV',
      pageName: 'Meta Leads Center CSV',
      provider: 'meta',
      enabled: true,
      externalPageId: null,
      status: 'active',
      credentials: {
        ...encryptData(
          JSON.stringify({
            webhookSecret: randomBytes(24).toString('hex'),
          })
        ),
      },
    },
    select: { id: true, organizationId: true, name: true, pageName: true },
  });
}

export async function importMetaLeadsCsv(input: {
  organizationId: string;
  actorUserId: string;
  connectionId?: string;
  fileName?: string;
  csvText: string;
}): Promise<MetaCsvImportResult> {
  const rows = parseMetaLeadsCsv(input.csvText);
  if (rows.length === 0) {
    throw new MetaServiceError(
      'CSV file has no data rows. Export leads from Meta Leads Center and upload the CSV/TSV file.',
      400,
      'empty_csv'
    );
  }
  if (rows.length > MAX_META_CSV_ROWS) {
    throw new MetaServiceError(
      `CSV exceeds the ${MAX_META_CSV_ROWS}-row limit per upload (${rows.length} rows found). Split the file into smaller batches.`,
      400,
      'csv_too_large'
    );
  }

  const conn = await resolveCsvImportConnection(input.organizationId, input.connectionId);
  const connectionName = conn.pageName || conn.name;

  let imported = 0;
  let duplicates = 0;
  let failed = 0;
  const errors: string[] = [];
  const pushError = (msg: string) => {
    if (errors.length < 10) errors.push(msg);
  };

  for (const row of rows) {
    if (!row.isValid) {
      failed += 1;
      pushError(`Row ${row.rowIndex}: ${row.error}`);
      continue;
    }

    const existing = await db.leadSubmission.findUnique({
      where: {
        connectionId_externalId: {
          connectionId: conn.id,
          externalId: row.externalId,
        },
      },
      select: { id: true },
    });
    if (existing) {
      duplicates += 1;
      continue;
    }

    const receivedAt = row.createdAt ?? new Date();
    const noteParts = [
      row.source ? `Meta Source: ${row.source}` : '',
      row.channel ? `Channel: ${row.channel}` : '',
      row.stage ? `Leads Center Stage: ${row.stage}` : '',
      row.status ? `Leads Center Status: ${row.status}` : '',
    ].filter(Boolean);

    const enquiry: Enquiry = {
      submissionId: row.externalId,
      name: row.name,
      ...(row.phone ? { phone: row.phone } : {}),
      ...(row.email ? { email: row.email } : {}),
      ...(noteParts.length > 0 ? { notes: noteParts.join(' · ') } : {}),
      answers: row.answers,
      formId: row.formId,
      formName: row.formName,
      temperature: 'warm',
      tags: row.tags,
      destination: undefined,
      preferredTravelMonth: null,
      tourType: undefined,
      specialRequirements: undefined,
      city: undefined,
      ...(row.campaignId ? { campaignId: row.campaignId } : {}),
      ...(row.campaignName ? { campaignName: row.campaignName } : {}),
      ...(row.adId ? { adId: row.adId } : {}),
      ...(row.adName ? { adName: row.adName } : {}),
      ...(row.adGroupId ? { adGroupId: row.adGroupId } : {}),
    };

    const payload: Prisma.InputJsonValue = {
      leadgen_id: row.externalId,
      form_id: row.formId,
      form_name: row.formName,
      created_time: receivedAt.toISOString(),
      field_data: row.fieldData,
      import_source: 'meta_csv',
      ...(row.campaignId ? { campaign_id: row.campaignId } : {}),
      ...(row.campaignName ? { campaign_name: row.campaignName } : {}),
      ...(row.adId ? { ad_id: row.adId } : {}),
      ...(row.adName ? { ad_name: row.adName } : {}),
      ...(row.source ? { csv_source: row.source } : {}),
      ...(row.channel ? { csv_channel: row.channel } : {}),
    };

    try {
      await db.$transaction(
        async (tx) => {
          const submission = await tx.leadSubmission.create({
            data: {
              organizationId: input.organizationId,
              connectionId: conn.id,
              externalId: row.externalId,
              status: 'processed',
              attempts: 1,
              payload,
              createdAt: receivedAt,
            },
            select: { id: true },
          });
          const lead = await createEnquiry(tx, input.organizationId, 'meta', enquiry, {
            connectionId: conn.id,
            receivedAt,
          });
          await tx.leadSubmission.update({
            where: { id: submission.id },
            data: { leadId: lead.id },
          });
        },
        { timeout: 15_000 }
      );
      imported += 1;
    } catch (err) {
      if (err instanceof DuplicateTripEnquiryError) {
        duplicates += 1;
      } else {
        failed += 1;
        pushError(`Row ${row.rowIndex}: ${formatLeadIntakeError(err)}`);
      }
    }
  }

  await logAuditEvent({
    organizationId: input.organizationId,
    actorUserId: input.actorUserId,
    action: 'meta.csv_import',
    targetType: 'LeadConnection',
    targetId: conn.id,
    metadata: {
      fileName: input.fileName || null,
      totalRows: rows.length,
      imported,
      duplicates,
      failed,
    },
  });

  return {
    totalRows: rows.length,
    imported,
    duplicates,
    failed,
    connectionName,
    errors,
  };
}
