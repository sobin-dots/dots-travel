import { z } from 'zod';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ContactTravelFieldsSchema } from '@/lib/contact-fields';
import { normalizeAndValidatePhone } from '@/lib/phone-validation';

export const providers = ['meta', 'google_ads', 'google_forms', 'website', 'hosted_form', 'generic'] as const;
export type LeadProvider = typeof providers[number];
export const enquirySchema = z.object({
  submissionId: z.string().trim().min(1).max(200),
  name: z.string().trim().min(1).max(150),
  phone: z.string().superRefine((val, ctx) => {
    if (!val) return;
    const res = normalizeAndValidatePhone(val);
    if (!res.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: res.error || 'Invalid phone number format with country code',
      });
    }
  }).transform(v => {
    if (!v) return undefined;
    const res = normalizeAndValidatePhone(v);
    return res.valid ? res.phone : undefined;
  }).optional(),
  email: z.string().trim().toLowerCase().email().max(254).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  notes: z.string().max(10000).optional(),
  answers: z.record(z.string().max(200), z.string().max(10000)).refine(v => Object.keys(v).length <= 100, 'Maximum 100 form answers').optional(),
  formId: z.string().trim().min(1).max(200),
  formName: z.string().trim().min(1).max(200),
  temperature: z.enum(['hot', 'warm', 'cold']).default('warm'),
  tags: z.array(z.string().trim().min(1).max(50)).max(30).default([]),
  campaignId: z.string().max(200).optional(), campaignName: z.string().max(200).optional(),
  adId: z.string().max(200).optional(), adName: z.string().max(200).optional(),
  adGroupId: z.string().max(200).optional(), clickId: z.string().max(500).optional(),
  utmSource: z.string().max(200).optional(), utmMedium: z.string().max(200).optional(), utmCampaign: z.string().max(200).optional(),
  ...ContactTravelFieldsSchema.shape,
}).refine(v => v.phone || v.email, { message: 'A phone number or email is required' });
export type Enquiry = z.infer<typeof enquirySchema>;

export function equalSecret(a: string, b: string) {
  const left = Buffer.from(a); const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
export function validMetaSignature(body: string, signature: string, secret: string) {
  return equalSecret(signature, `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`);
}

// Provider IDs may exceed JavaScript's safe integer range. Require lossless strings in that case.
export function providerId(value: unknown): string {
  if (typeof value === 'string' && value.trim()) return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  throw new Error('Missing or unsafe provider identifier; send identifiers as strings');
}

// Google sends int64 identifiers as JSON numbers. Preserve their original digits
// before JSON.parse can round them; never rewrite numbers inside quoted answers.
export function parseWebhookJson(raw: string) {
  const parts: string[] = [];
  for (let i = 0; i < raw.length;) {
    const start = i;
    if (raw[i] === '"') {
      i++;
      while (i < raw.length) {
        if (raw[i] === '\\') { i += 2; continue; }
        if (raw[i++] === '"') break;
      }
      parts.push(raw.slice(start, i));
    } else if (/[0-9-]/.test(raw[i])) {
      while (i < raw.length && /[0-9eE+.\-]/.test(raw[i])) i++;
      const token = raw.slice(start, i);
      parts.push(/^-?(0|[1-9]\d{15,})$/.test(token) && (BigInt(token) > BigInt(Number.MAX_SAFE_INTEGER) || BigInt(token) < BigInt(Number.MIN_SAFE_INTEGER)) ? JSON.stringify(token) : token);
    } else parts.push(raw[i++]);
  }
  return JSON.parse(parts.join(''));
}

export function normalizeGoogle(payload: Record<string, unknown>, formNames: Record<string, string>): Enquiry {
  const fields = Object.fromEntries((Array.isArray(payload.user_column_data) ? payload.user_column_data : []).map((f: { column_id: string; string_value: string }) => [f.column_id, f.string_value]));
  const formId = providerId(payload.form_id);
  return enquirySchema.parse({
    submissionId: providerId(payload.lead_id), formId, formName: formNames[formId],
    name: fields.FULL_NAME || [fields.FIRST_NAME, fields.LAST_NAME].filter(Boolean).join(' ') || 'New enquiry',
    phone: fields.PHONE_NUMBER || undefined, email: fields.EMAIL || undefined,
    answers: fields,
    campaignId: payload.campaign_id == null ? undefined : providerId(payload.campaign_id),
    adGroupId: payload.adgroup_id == null ? undefined : providerId(payload.adgroup_id),
    adId: payload.creative_id == null ? undefined : providerId(payload.creative_id),
    clickId: payload.gcl_id,
  });
}

const DUMMY_TEST_LEAD_RE = /^<test lead:/i;

export function isDummyMetaValue(value: string): boolean {
  return DUMMY_TEST_LEAD_RE.test(value.trim());
}

export function parseMetaTimestamp(raw: unknown): Date | null {
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw > 1e12 ? raw : raw > 1e8 ? raw * 1000 : Number.NaN;
    if (!Number.isFinite(ms)) return null;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^\d{9,13}$/.test(trimmed)) {
      const num = Number(trimmed);
      const ms = num > 1e12 ? num : num * 1000;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const normalizedIso = trimmed.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
    const d = new Date(normalizedIso);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function formatLeadIntakeError(error: unknown): string {
  if (error instanceof z.ZodError) {
    const messages = Array.from(
      new Set(
        error.issues.map((issue) =>
          issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message
        )
      )
    );
    return messages.join('; ') || 'Validation failed';
  }

  const raw =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? error.message
        : 'Import failed';
  const trimmed = raw.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        const messages = Array.from(
          new Set(
            parsed
              .map((item) => {
                if (!item || typeof item !== 'object') return '';
                const rec = item as { message?: unknown; path?: unknown };
                if (typeof rec.message !== 'string' || !rec.message.trim()) return '';
                const pathParts = Array.isArray(rec.path)
                  ? rec.path.filter((p): p is string | number => typeof p === 'string' || typeof p === 'number')
                  : [];
                return pathParts.length > 0
                  ? `${pathParts.join('.')}: ${rec.message.trim()}`
                  : rec.message.trim();
              })
              .filter(Boolean)
          )
        );
        if (messages.length > 0) return messages.join('; ');
      }
    } catch {
      // Not a JSON issue list; fall through to raw message
    }
  }

  return trimmed || 'Import failed';
}

const EXACT_NAME_KEYS = [
  'full_name',
  'name',
  'your_name',
  'student_name',
  'customer_name',
  'contact_name',
  'applicant_name',
  'lead_name',
] as const;

const EXACT_EMAIL_KEYS = [
  'email',
  'email_address',
  'work_email',
  'e_mail',
  'your_email',
  'contact_email',
  'personal_email',
] as const;

const EXACT_PHONE_KEYS = [
  'phone_number',
  'work_phone_number',
  'mobile_number',
  'phone',
  'mobile',
  'whatsapp_number',
  'whatsapp',
  'contact_number',
  'contact_no',
  'telephone',
  'tel',
  'cell_phone',
  'cell',
] as const;

const NON_PERSON_NAME_KEY_RE = /(form|campaign|ad|page|company|business|college|school|course|destination|city|country|hotel)/i;
const NON_PHONE_KEY_RE = /(date|dob|year|zip|pin|postal|budget|price|amount|age|id)$/i;
const EMAIL_VALUE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeFieldKey(key: string): string {
  return key.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function findExactNonDummy(
  entries: Array<{ rawKey: string; normKey: string; value: string }>,
  keys: readonly string[]
): { value?: string; sawDummy: boolean } {
  let sawDummy = false;
  for (const key of keys) {
    const match = entries.find((e) => e.normKey === key);
    if (!match) continue;
    if (isDummyMetaValue(match.value)) {
      sawDummy = true;
      continue;
    }
    return { value: match.value, sawDummy };
  }
  return { sawDummy };
}

export interface ExtractedMetaFields {
  answers: Record<string, string>;
  name?: string;
  email?: string;
  phone?: string;
  rawPhone?: string;
}

export function extractMetaContactFields(rawFieldData: unknown): ExtractedMetaFields {
  const items = Array.isArray(rawFieldData) ? rawFieldData : [];
  const answers: Record<string, string> = {};
  const entries: Array<{ rawKey: string; normKey: string; value: string }> = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { name?: unknown; values?: unknown };
    const rawKey = typeof rec.name === 'string' ? rec.name.trim() : '';
    if (!rawKey) continue;
    const values = Array.isArray(rec.values)
      ? rec.values.map((v) => String(v ?? '').trim()).filter(Boolean)
      : [];
    const joined = values.join('; ');
    answers[rawKey] = joined;
    if (joined) {
      entries.push({ rawKey, normKey: normalizeFieldKey(rawKey), value: joined });
    }
  }

  // Name resolution
  let sawDummyName = false;
  let name: string | undefined;
  const fullMatch = findExactNonDummy(entries, ['full_name']);
  if (fullMatch.sawDummy) sawDummyName = true;
  if (fullMatch.value) {
    name = fullMatch.value;
  } else {
    const first = findExactNonDummy(entries, ['first_name']);
    const last = findExactNonDummy(entries, ['last_name']);
    if (first.sawDummy || last.sawDummy) sawDummyName = true;
    const combined = [first.value, last.value].filter(Boolean).join(' ').trim();
    if (combined) {
      name = combined;
    } else {
      const exactAlias = findExactNonDummy(entries, EXACT_NAME_KEYS.slice(1));
      if (exactAlias.sawDummy) sawDummyName = true;
      if (exactAlias.value) {
        name = exactAlias.value;
      } else {
        const fuzzy = entries.find(
          (e) =>
            !isDummyMetaValue(e.value) &&
            /(^|_)name($|_)/.test(e.normKey) &&
            !NON_PERSON_NAME_KEY_RE.test(e.normKey)
        );
        if (fuzzy) name = fuzzy.value;
      }
    }
  }
  if (!name && sawDummyName) {
    name = 'Test Lead';
  }

  // Email resolution
  const exactEmail = findExactNonDummy(entries, EXACT_EMAIL_KEYS);
  let email = exactEmail.value;
  if (!email) {
    const fuzzyEmail = entries.find(
      (e) => !isDummyMetaValue(e.value) && /(email|e_mail)/.test(e.normKey)
    );
    if (fuzzyEmail) {
      email = fuzzyEmail.value;
    } else {
      const valueEmail = entries.find(
        (e) => !isDummyMetaValue(e.value) && EMAIL_VALUE_RE.test(e.value)
      );
      if (valueEmail) email = valueEmail.value;
    }
  }

  // Phone resolution
  let rawPhone: string | undefined;
  let phone: string | undefined;
  for (const key of EXACT_PHONE_KEYS) {
    const match = entries.find((e) => e.normKey === key);
    if (match) {
      rawPhone = match.value;
      break;
    }
  }
  if (!rawPhone) {
    const fuzzyPhone = entries.find((e) =>
      /(phone|mobile|whatsapp|contact_no|contact_num|cell|\btel\b)/.test(e.normKey)
    );
    if (fuzzyPhone) rawPhone = fuzzyPhone.value;
  }
  if (!rawPhone) {
    const valuePhone = entries.find(
      (e) =>
        !isDummyMetaValue(e.value) &&
        !NON_PHONE_KEY_RE.test(e.normKey) &&
        !e.value.includes('/') &&
        normalizeAndValidatePhone(e.value).valid
    );
    if (valuePhone) rawPhone = valuePhone.value;
  }

  if (rawPhone) {
    if (!isDummyMetaValue(rawPhone)) {
      const validated = normalizeAndValidatePhone(rawPhone);
      if (validated.valid) {
        phone = validated.phone;
      }
    }
  }

  return { answers, name, email, phone, rawPhone };
}

export function normalizeMeta(payload: Record<string, unknown>, formName: string): Enquiry {
  const { answers, name, email, phone, rawPhone } = extractMetaContactFields(payload.field_data);
  if (Object.keys(answers).length === 0) {
    throw new Error(
      'Meta returned no form answers for this lead. Check that the form collects contact details and the app has leads_retrieval / Lead Access Manager permission.'
    );
  }
  if (!phone && !email && !rawPhone) {
    throw new Error(
      `A phone number or email is required (fields received: ${Object.keys(answers).join(', ')})`
    );
  }
  const phoneForSchema = phone ?? (email ? undefined : rawPhone && !isDummyMetaValue(rawPhone) ? rawPhone : undefined);
  return enquirySchema.parse({
    submissionId: providerId(payload.id),
    formId: providerId(payload.form_id),
    formName,
    name: name || 'New enquiry',
    phone: phoneForSchema,
    email,
    answers,
    campaignId: payload.campaign_id,
    campaignName: payload.campaign_name,
    adId: payload.ad_id,
    adName: payload.ad_name,
    adGroupId: payload.adset_id,
  });
}
