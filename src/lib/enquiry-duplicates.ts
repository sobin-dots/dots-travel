import type { Prisma } from '@prisma/client';

export type TripDetails = {
  destination?: string | null;
  preferredTravelMonth?: string | null;
};

export type CustomerIdentity = {
  phone?: string | null;
  email?: string | null;
};

export type DuplicateTripMatch = {
  contactId: string;
  leadId: string | null;
  customerName: string;
  destination: string;
  preferredTravelMonth: string;
};

export class DuplicateTripEnquiryError extends Error {
  constructor(readonly duplicate: DuplicateTripMatch) {
    super(`An enquiry for ${duplicate.destination} in ${duplicate.preferredTravelMonth} already exists for ${duplicate.customerName}.`);
    this.name = 'DuplicateTripEnquiryError';
  }
}

export function normalizeDestination(value?: string | null) {
  const normalized = value?.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  return normalized || null;
}

export function normalizeTravelMonth(value?: string | null) {
  const normalized = value?.trim();
  if (!normalized) return null;
  const monthYear = normalized.match(/^(0[1-9]|1[0-2])\/([1-9]\d{3})$/);
  if (monthYear) return `${monthYear[2]}-${monthYear[1]}`;
  return /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(normalized) ? normalized : null;
}

export async function findCustomerContacts(
  tx: Prisma.TransactionClient,
  organizationId: string,
  identity: CustomerIdentity
) {
  const conditions: Prisma.ContactWhereInput[] = [];
  if (identity.phone) conditions.push({ phone: identity.phone });
  if (identity.email) conditions.push({ email: { equals: identity.email.trim(), mode: 'insensitive' } });
  if (!conditions.length) return [];
  return tx.contact.findMany({ where: { organizationId, OR: conditions } });
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function matchesTrip(destination: unknown, month: unknown, trip: TripDetails) {
  return normalizeDestination(typeof destination === 'string' ? destination : null) === normalizeDestination(trip.destination)
    && normalizeTravelMonth(typeof month === 'string' ? month : null) === normalizeTravelMonth(trip.preferredTravelMonth);
}

export async function findDuplicateTripEnquiry(
  tx: Prisma.TransactionClient,
  organizationId: string,
  contacts: Array<{
    id: string;
    name: string;
    destination: string | null;
    preferredTravelMonth: string | null;
  }>,
  trip: TripDetails
): Promise<DuplicateTripMatch | null> {
  const destination = normalizeDestination(trip.destination);
  const preferredTravelMonth = normalizeTravelMonth(trip.preferredTravelMonth);
  if (!destination || !preferredTravelMonth || contacts.length === 0) return null;

  const contactById = new Map(contacts.map(contact => [contact.id, contact]));
  const leads = await tx.lead.findMany({
    where: { organizationId, contactId: { in: contacts.map(contact => contact.id) } },
    select: { id: true, contactId: true, destination: true, metadata: true },
    orderBy: { createdAt: 'desc' },
  });

  for (const lead of leads) {
    if (!lead.contactId) continue;
    const contact = contactById.get(lead.contactId);
    if (!contact) continue;
    const metadata = objectValue(lead.metadata);
    const preferences = objectValue(metadata.contactTravelPreferences);
    const leadDestination = Object.prototype.hasOwnProperty.call(preferences, 'destination')
      ? preferences.destination
      : lead.destination;
    const leadMonth = Object.prototype.hasOwnProperty.call(preferences, 'preferredTravelMonth')
      ? preferences.preferredTravelMonth
      : null;
    if (matchesTrip(leadDestination, leadMonth, trip)) {
      return { contactId: contact.id, leadId: lead.id, customerName: contact.name, destination: trip.destination!.trim(), preferredTravelMonth };
    }
  }

  for (const contact of contacts) {
    if (matchesTrip(contact.destination, contact.preferredTravelMonth, trip)) {
      return { contactId: contact.id, leadId: null, customerName: contact.name, destination: trip.destination!.trim(), preferredTravelMonth };
    }
  }

  return null;
}
