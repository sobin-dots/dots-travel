import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import type { AuthContext } from '@/lib/api-auth';
import { managesLeads } from '@/lib/lead-access';
import { lockAgency, pickAssignee } from '@/lib/lead-intake/service';
import { findCustomerContacts, findDuplicateTripEnquiry } from '@/lib/enquiry-duplicates';
import { ASSIGNABLE_ROLES, dedupeTags, normalizeLeadSource, normalizeSourceTags, type CreateEnquiryInput } from '@/lib/enquiry-fields';

export class EnquiryError extends Error {
  constructor(message: string, public status: number, public code: string) {
    super(message);
  }
}

export const enquiryInclude = { assignedTo: { select: { id: true, name: true } } } satisfies Prisma.ContactInclude;

export function enquiryErrorResponse(error: unknown) {
  if (error instanceof EnquiryError) return NextResponse.json({ api_id: error.code, error: error.message }, { status: error.status });
  if ((error as { code?: string })?.code === 'P2002') return NextResponse.json({ api_id: 'conflict', error: 'Another enquiry already uses this phone number' }, { status: 409 });
  console.error('Enquiry request failed:', error);
  return NextResponse.json({ api_id: 'server_err', error: 'Could not complete the enquiry request' }, { status: 500 });
}

/** Only active staff enrolled in lead distribution may be assigned a new enquiry. */
export async function isAssignable(tx: Prisma.TransactionClient, organizationId: string, userId: string) {
  const member = await tx.membership.findFirst({
    where: { organizationId, userId, receivesLeads: true, role: { in: [...ASSIGNABLE_ROLES] }, user: { status: 'active' } },
    select: { id: true },
  });
  return !!member;
}

export async function assertAssignable(tx: Prisma.TransactionClient, organizationId: string, userId: string) {
  if (!(await isAssignable(tx, organizationId, userId))) {
    throw new EnquiryError('Choose an active Sales or Operator staff member with Receives Leads enabled', 400, 'invalid_assignee');
  }
}

/**
 * Decide who owns a new enquiry.
 * - an explicit staff member (validated);
 * - admins that leave it blank get the next available salesperson (round robin);
 * - an explicit null from an admin leaves it unassigned;
 * - other staff default to themselves.
 */
export async function resolveNewOwner(tx: Prisma.TransactionClient, auth: AuthContext, requested: string | null | undefined) {
  if (requested) {
    await assertAssignable(tx, auth.organizationId, requested);
    return requested;
  }
  if (managesLeads(auth)) return requested === null ? null : pickAssignee(tx, auth.organizationId);
  await assertAssignable(tx, auth.organizationId, auth.userId);
  return auth.userId;
}

/** Create an enquiry contact and corresponding CRM lead. Call inside a transaction that already holds the agency lock. */
export async function createEnquiryContact(tx: Prisma.TransactionClient, organizationId: string, input: CreateEnquiryInput, assignedToId: string | null) {
  const matchingContacts = await findCustomerContacts(tx, organizationId, { phone: input.phone, email: input.email });
  const duplicate = await findDuplicateTripEnquiry(tx, organizationId, matchingContacts, input);
  if (duplicate) {
    throw new EnquiryError(
      `An enquiry for ${duplicate.destination} in ${duplicate.preferredTravelMonth} already exists for ${duplicate.customerName}.`,
      409,
      'duplicate_enquiry'
    );
  }
  if (matchingContacts.length > 1) {
    throw new EnquiryError('The phone number and email match different customers. Resolve the contact details before adding this enquiry.', 409, 'conflict');
  }

  const existing = matchingContacts[0] || null;
  const now = new Date();
  const effectiveAssignedToId = existing?.assignedToId || assignedToId;
  const tags = normalizeSourceTags(dedupeTags([...(existing?.tags || []), ...input.tags]));
  const contactData = {
    name: input.name,
    phone: input.phone ?? existing?.phone ?? null,
    email: input.email ?? existing?.email ?? null,
    company: input.company ?? existing?.company ?? null,
    notes: input.notes ?? existing?.notes ?? null,
    destination: input.destination ?? existing?.destination ?? null,
    preferredTravelMonth: input.preferredTravelMonth ?? existing?.preferredTravelMonth ?? null,
    tourType: input.tourType ?? existing?.tourType ?? null,
    numberOfAdults: input.numberOfAdults ?? existing?.numberOfAdults ?? null,
    numberOfChildren: input.numberOfChildren ?? existing?.numberOfChildren ?? null,
    specialRequirements: input.specialRequirements ?? existing?.specialRequirements ?? null,
    city: input.city ?? existing?.city ?? null,
    enquiryStatus: input.enquiryStatus,
    enquiryTag: input.enquiryTag && ['hot', 'warm', 'cold'].includes(input.enquiryTag) ? input.enquiryTag : 'warm',
    tags,
    assignedToId: effectiveAssignedToId,
    assignedAt: effectiveAssignedToId ? existing?.assignedAt || now : null,
  };
  const contact = existing
    ? await tx.contact.update({ where: { id: existing.id }, data: contactData, include: enquiryInclude })
    : await tx.contact.create({ data: { organizationId, ...contactData }, include: enquiryInclude });

  const organization = await tx.organization.findUnique({
    where: { id: organizationId },
    select: { firstContactMinutes: true },
  });
  const firstContactMinutes = organization?.firstContactMinutes ?? 30;

  const leadTags = normalizeSourceTags(dedupeTags(input.tags));
  const sourceTag = leadTags.find(t => t.toLowerCase().startsWith('source:'));
  const sourceName = sourceTag ? normalizeLeadSource(sourceTag.slice(7)).displayLabel : 'Direct';

  await tx.lead.create({
    data: {
      organizationId,
      contactId: contact.id,
      title: `${contact.name} — ${input.destination || input.city || input.tourType || 'Travel enquiry'}`,
      destination: input.destination || input.city || null,
      source: sourceName,
      formName: sourceName,
      stage: input.enquiryStatus || 'new_inquiry',
      temperature: input.enquiryTag || 'warm',
      tags: leadTags,
      assignedToId: effectiveAssignedToId,
      assignedAt: effectiveAssignedToId ? now : null,
      customerEmail: input.email || contact.email || null,
      itinerary: '',
      status: 'draft',
      createdAt: now,
      headcountAdults: input.numberOfAdults ?? 2,
      headcountChildren: input.numberOfChildren ?? 0,
      specialRequests: input.specialRequirements || null,
      firstContactDueAt: new Date(now.getTime() + firstContactMinutes * 60_000),
      metadata: {
        customerName: input.name,
        customerPhone: input.phone || null,
        enquiryNotes: input.notes || null,
        contactTravelPreferences: {
          destination: input.destination ?? null,
          preferredTravelMonth: input.preferredTravelMonth ?? null,
          tourType: input.tourType ?? null,
          numberOfChildren: input.numberOfChildren ?? null,
          specialRequirements: input.specialRequirements ?? null,
          city: input.city ?? null,
        },
      },
    },
  });

  return contact;
}

export { lockAgency };
