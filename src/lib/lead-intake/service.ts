import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { db } from '@/lib/db';
import { decryptData } from '@/lib/crypto';
import { ASSIGNABLE_ROLES } from '@/lib/enquiry-fields';
import { DuplicateTripEnquiryError, findCustomerContacts, findDuplicateTripEnquiry } from '@/lib/enquiry-duplicates';
import { getMetaGraphVersion } from '@/lib/meta/config';
import { enquirySchema, formatLeadIntakeError, normalizeGoogle, normalizeMeta, parseMetaTimestamp, type Enquiry } from './normalize';

export type ConnectionSecrets = { webhookSecret: string; appSecret?: string; pageAccessToken?: string; pageId?: string; graphVersion?: string };
export function connectionSecrets(credentials: unknown): ConnectionSecrets {
  return JSON.parse(decryptData(credentials as { ciphertext: string; iv: string; authTag: string }));
}

export async function lockAgency(tx: Prisma.TransactionClient, organizationId: string) {
  await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId} FOR NO KEY UPDATE`;
}

export async function pickAssignee(tx: Prisma.TransactionClient, organizationId: string) {
  const member = await tx.membership.findFirst({
    where: { organizationId, receivesLeads: true, role: { in: [...ASSIGNABLE_ROLES] }, user: { status: 'active' } },
    orderBy: [{ lastLeadAssignedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
  });
  if (!member) return null;
  const latest = await tx.membership.findFirst({ where: { organizationId, lastLeadAssignedAt: { not: null } }, orderBy: { lastLeadAssignedAt: 'desc' }, select: { lastLeadAssignedAt: true } });
  const assignedAt = new Date(Math.max(Date.now(), (latest?.lastLeadAssignedAt?.getTime() || 0) + 1));
  await tx.membership.update({ where: { id: member.id }, data: { lastLeadAssignedAt: assignedAt } });
  return member.userId;
}

const RESUBMISSION_WINDOW_MS = 24 * 60 * 60 * 1000;
const IDENTITY_ANSWERS = new Set(['name', 'full_name', 'first_name', 'last_name', 'phone', 'phone_number', 'email']);

function comparableText(value: unknown) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

function jsonObject(value: Prisma.JsonValue | undefined): Prisma.JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function submissionMatchKey(input: Record<string, unknown>) {
  const phone = comparableText(input.phone);
  const email = comparableText(input.email);
  const answers = Object.entries(jsonObject(input.answers as Prisma.JsonValue | undefined))
    .map(([key, value]) => [comparableText(key).replace(/ /g, '_'), comparableText(value)])
    .filter(([key, value]) => value && !IDENTITY_ANSWERS.has(key))
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([
    phone, email, phone && email ? '' : comparableText(input.name),
    comparableText(input.destination), comparableText(input.preferredTravelMonth), comparableText(input.tourType),
    input.numberOfAdults ?? null, input.numberOfChildren ?? 0,
    comparableText(input.specialRequirements), comparableText(input.city), comparableText(input.notes), answers,
  ]);
}

export async function createEnquiry(
  tx: Prisma.TransactionClient,
  organizationId: string,
  source: string,
  input: Enquiry,
  { receivedAt = new Date(), connectionId }: { receivedAt?: Date; connectionId?: string } = {},
) {
  // The organization lock serializes matching and assignment across all app instances.
  await lockAgency(tx, organizationId);
  const matchingContacts = await findCustomerContacts(tx, organizationId, { phone: input.phone, email: input.email });
  const phoneMatch = matchingContacts.find(contact => contact.phone === input.phone) || null;
  const emailMatches = input.email
    ? matchingContacts.filter(contact => contact.email?.toLowerCase() === input.email?.toLowerCase())
    : [];
  const ambiguous = emailMatches.length > 1 || (!!phoneMatch && emailMatches.some(c => c.id !== phoneMatch.id));
  let contact = phoneMatch || (!ambiguous ? emailMatches[0] : null);
  const duplicate = await findDuplicateTripEnquiry(tx, organizationId, matchingContacts, input);
  if (duplicate) throw new DuplicateTripEnquiryError(duplicate);
  const repeat = contact ? await tx.lead.count({ where: { organizationId, contactId: contact.id } }) > 0 : false;
  const { destination, numberOfAdults, preferredTravelMonth, tourType, numberOfChildren, specialRequirements, city } = input;
  // A returning customer stays with the team member who already owns the enquiry, even if a
  // different salesperson is next in rotation. Inactive or ineligible assignees are skipped.
  let ownerId = contact?.assignedToId ?? null;
  if (ownerId && !await tx.membership.findFirst({ where: { organizationId, userId: ownerId, role: { in: [...ASSIGNABLE_ROLES] }, user: { status: 'active' } }, select: { id: true } })) ownerId = null;
  const assignedToId = ownerId || await pickAssignee(tx, organizationId);
  if (!contact && !ambiguous) {
    contact = await tx.contact.create({ data: { organizationId, name: input.name, phone: input.phone, email: input.email,
      destination, numberOfAdults,
      preferredTravelMonth, tourType, numberOfChildren, specialRequirements, city,
      enquiryTag: input.temperature, tags: [...new Set(input.tags)], assignedToId, assignedAt: assignedToId ? new Date() : null } });
  } else if (contact && contact.assignedToId !== assignedToId && assignedToId) {
    contact = await tx.contact.update({ where: { id: contact.id }, data: { assignedToId, assignedAt: new Date() } });
  }
  const organization = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { firstContactMinutes: true } });
  const { submissionId: _submissionId, name, phone, email, notes, title, answers,
    destination: _dest, numberOfAdults: _adults,
    preferredTravelMonth: _month, tourType: _tour, numberOfChildren: _children, specialRequirements: _requirements, city: _city, ...fields } = input;
  return tx.lead.create({ data: {
    ...fields, organizationId, source, title: title || `${name} — ${destination || 'Travel enquiry'}`,
    destination: destination || undefined,
    headcountAdults: numberOfAdults ?? 1,
    contactId: contact?.id, customerEmail: email || contact?.email, itinerary: '', status: 'draft', createdAt: receivedAt,
    headcountChildren: numberOfChildren ?? 0,
    specialRequests: specialRequirements,
    assignedToId, assignedAt: assignedToId ? new Date() : null,
    firstContactDueAt: new Date(receivedAt.getTime() + organization.firstContactMinutes * 60_000),
    duplicateContactFlag: ambiguous || repeat,
    metadata: { customerName: name, customerPhone: phone || null, submittedEmail: email || null, enquiryNotes: notes || null, formAnswers: answers || {}, contactMatchNeedsReview: ambiguous,
      contactTravelPreferences: { destination: destination ?? null, numberOfAdults: numberOfAdults ?? null, preferredTravelMonth: preferredTravelMonth ?? null, tourType: tourType ?? null, numberOfChildren: numberOfChildren ?? null, specialRequirements: specialRequirements ?? null, city: city ?? null } },
  } });
}

class MetaRetrievalError extends Error {
  status: number;
  isAuthError: boolean;
  constructor(message: string, status: number, isAuthError: boolean) {
    super(message);
    this.status = status;
    this.isAuthError = isAuthError;
  }
}

async function metaGet(id: string, fields: string, secrets: ConnectionSecrets) {
  const graphVersion = secrets.graphVersion || getMetaGraphVersion();
  if (!secrets.pageAccessToken || !graphVersion) throw new Error('Configure the Meta page token and Graph API version');
  const url = new URL(`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(id)}`);
  url.searchParams.set('fields', fields);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${secrets.pageAccessToken}` }, signal: AbortSignal.timeout(15_000), cache: 'no-store' });
  if (!res.ok) {
    let errorCode: number | undefined;
    try {
      const errBody = await res.clone().json() as { error?: { code?: number } };
      errorCode = errBody?.error?.code;
    } catch {}
    const isAuthError = res.status === 401 || errorCode === 190;
    throw new MetaRetrievalError(
      `Meta retrieval failed (HTTP ${res.status}); check page access and lead retrieval permissions`,
      res.status,
      isAuthError
    );
  }
  return res.json();
}

export async function processSubmission(id: string) {
  const now = new Date(); const stale = new Date(now.getTime() - 5 * 60_000); const claimToken = randomUUID();
  const claim = await db.leadSubmission.updateMany({ where: { id, OR: [
    { status: { in: ['pending', 'failed'] }, nextAttemptAt: { lte: now }, attempts: { lt: 8 } },
    { status: 'processing', claimedAt: { lt: stale } },
  ] }, data: { status: 'processing', claimedAt: now, claimToken, attempts: { increment: 1 } } });
  if (!claim.count) return;
  const submission = await db.leadSubmission.findUniqueOrThrow({ where: { id }, include: { connection: true } });
  try {
    if (!submission.connection.enabled) throw new Error('Connection is paused');
    const payload = submission.payload as Record<string, unknown>;
    const names = submission.connection.formNames as Record<string, string>;
    let enquiry: Enquiry;
    if (submission.connection.provider === 'google_ads' && payload.is_test === true) {
      await db.leadSubmission.updateMany({ where: { id, claimToken }, data: { status: 'ignored', error: null } });
      return;
    }
    let receivedAt = submission.createdAt;
    if (submission.connection.provider === 'meta') {
      const secrets = connectionSecrets(submission.connection.credentials);
      const lead = await metaGet(submission.externalId, 'id,created_time,form_id,field_data,ad_id,ad_name,campaign_id,campaign_name,adset_id', secrets);
      const formId = String(lead.form_id || payload.form_id || '');
      let name = (formId && names[formId]) || '';
      if (!name && formId) {
        try {
          const formMeta = await metaGet(formId, 'name', secrets);
          name = typeof formMeta?.name === 'string' && formMeta.name.trim() ? formMeta.name.trim() : `Form ${formId}`;
        } catch {
          name = `Form ${formId}`;
        }
      }
      if (!name) name = 'Meta Lead Form';

      const metaCreatedAt = parseMetaTimestamp(lead.created_time) ?? parseMetaTimestamp(payload.created_time);
      if (metaCreatedAt) {
        receivedAt = metaCreatedAt;
      }

      const enrichedPayload: Prisma.InputJsonValue = {
        ...payload,
        form_id: formId,
        form_name: name,
        field_data: Array.isArray(lead.field_data) ? lead.field_data : [],
        ...(metaCreatedAt ? { created_time: metaCreatedAt.toISOString() } : {}),
        ...(lead.campaign_id != null ? { campaign_id: String(lead.campaign_id) } : {}),
        ...(lead.campaign_name ? { campaign_name: String(lead.campaign_name) } : {}),
        ...(lead.ad_id != null ? { ad_id: String(lead.ad_id) } : {}),
        ...(lead.ad_name ? { ad_name: String(lead.ad_name) } : {}),
      };
      await db.leadSubmission.updateMany({
        where: { id, status: 'processing', claimToken },
        data: {
          payload: enrichedPayload,
          ...(metaCreatedAt ? { createdAt: metaCreatedAt } : {}),
        },
      });

      const campaignId = lead.campaign_id != null ? String(lead.campaign_id) : null;
      if (
        submission.connection.syncAllCampaigns === false &&
        (!campaignId || !submission.connection.campaignIds.includes(campaignId))
      ) {
        await db.leadSubmission.updateMany({
          where: { id, status: 'processing', claimToken },
          data: { status: 'ignored', error: 'Campaign not selected for sync' },
        });
        return;
      }
      enquiry = normalizeMeta(lead, name);
    } else if (submission.connection.provider === 'google_ads') enquiry = normalizeGoogle(payload, names);
    else enquiry = enquirySchema.parse(payload);
    await db.$transaction(async tx => {
      await lockAgency(tx, submission.organizationId);
      // A recovered worker must never commit after its lease has been replaced.
      const owned = await tx.leadSubmission.updateMany({ where: { id, status: 'processing', claimToken }, data: { status: 'processed', error: null } });
      if (!owned.count) return;
      const lead = await createEnquiry(tx, submission.organizationId, submission.connection.provider, enquiry, {
        connectionId: submission.connectionId, receivedAt,
      });
      await tx.leadSubmission.update({ where: { id }, data: { leadId: lead.id } });
      await tx.auditLog.create({ data: { organizationId: submission.organizationId, actorType: 'webhook', action: 'lead.import', targetType: 'Lead', targetId: lead.id, metadata: { submissionId: id, assignedToId: lead.assignedToId } } });
    }, { timeout: 15_000 });
  } catch (error) {
    const message = formatLeadIntakeError(error);
    if (error instanceof DuplicateTripEnquiryError) {
      await db.leadSubmission.updateMany({ where: { id, status: 'processing', claimToken }, data: {
        status: 'ignored', error: message, leadId: error.duplicate.leadId,
      } });
      return;
    }
    if (error instanceof MetaRetrievalError && error.isAuthError) {
      await db.leadConnection.updateMany({
        where: { id: submission.connectionId },
        data: { status: 'needs_reauth', statusMessage: message.slice(0, 1000) },
      });
    }
    await db.leadSubmission.updateMany({ where: { id, claimToken }, data: {
      status: 'failed', error: message.slice(0, 1000), nextAttemptAt: new Date(Date.now() + Math.min(60, 2 ** submission.attempts) * 60_000),
    } });
  }
}

export async function receiveSubmission(
  connection: { id: string; organizationId: string },
  externalId: string,
  payload: Prisma.InputJsonValue,
  receivedAt?: Date
) {
  return db.$transaction(async tx => {
    // Lock the connection before Prisma's read/create upsert. Empty updates can
    // otherwise race on the unique key rather than using a native SQL upsert.
    await tx.leadConnection.update({ where: { id: connection.id }, data: { lastReceivedAt: new Date() } });
    const row = await tx.leadSubmission.upsert({
      where: { connectionId_externalId: { connectionId: connection.id, externalId } },
      create: {
        organizationId: connection.organizationId,
        connectionId: connection.id,
        externalId,
        payload,
        ...(receivedAt && !Number.isNaN(receivedAt.getTime()) ? { createdAt: receivedAt } : {}),
      },
      update: {},
    });
    return row;
  });
}
