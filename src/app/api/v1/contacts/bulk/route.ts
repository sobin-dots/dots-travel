import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { db } from '@/lib/db';
import { authenticateRequest, logAuditEvent } from '@/lib/api-auth';
import { normalizePhoneNumber } from '@/lib/csv-parser';
import { ContactTravelFieldsSchema, type ContactTravelFields } from '@/lib/contact-fields';
import { DuplicateTripEnquiryError, findCustomerContacts, normalizeDestination, normalizeTravelMonth } from '@/lib/enquiry-duplicates';
import { createEnquiry, lockAgency } from '@/lib/lead-intake/service';
import { enquirySchema } from '@/lib/lead-intake/normalize';
import {
  normalizeLeadSource,
  normalizeSourceTags,
  normalizeTourType,
  sanitizeCsvText,
} from '@/lib/enquiry-fields';

export const runtime = 'nodejs';

interface IncomingBulkContact extends ContactTravelFields {
  name: string;
  phone: string;
  email?: string;
  company?: string;
  notes?: string;
  source?: string;
  campaign?: string;
}

export async function POST(req: NextRequest) {
  const { auth, errorResponse } = await authenticateRequest(req, 'operator');
  if (errorResponse) return errorResponse;

  try {
    const body = await req.json();
    const rawContacts: IncomingBulkContact[] = Array.isArray(body?.contacts) ? body.contacts : [];
    const defaultCountryCode: string = typeof body?.defaultCountryCode === 'string' ? body.defaultCountryCode : '+91';

    if (rawContacts.length === 0) {
      return NextResponse.json(
        { api_id: 'val_err', error: 'No contacts provided in payload' },
        { status: 400 }
      );
    }

    if (rawContacts.length > 1000) {
      return NextResponse.json(
        { api_id: 'limit_exceeded', error: 'Maximum batch size is 1,000 contacts per upload' },
        { status: 400 }
      );
    }

    const batchDuplicates: Array<{ name: string; phone: string; reason: string }> = [];
    const normalizedBatch: Array<ContactTravelFields & {
      name: string;
      phone: string;
      email: string | null;
      company: string | null;
      notes: string | null;
      source: string | null;
      campaign: string | null;
    }> = [];

    // Step 1: Normalize, sanitize, and strictly validate the incoming batch on the backend.
    for (const item of rawContacts) {
      const trimmedName = sanitizeCsvText(item.name || '', 100);
      if (!trimmedName || trimmedName.length < 2) {
        batchDuplicates.push({
          name: trimmedName || 'Unknown',
          phone: item.phone || '',
          reason: 'Invalid or missing name (minimum 2 characters required)',
        });
        continue;
      }
      if (!/[a-zA-Z]/.test(trimmedName)) {
        batchDuplicates.push({
          name: trimmedName,
          phone: item.phone || '',
          reason: 'Invalid name (must contain letters)',
        });
        continue;
      }

      const normalizedPhone = normalizePhoneNumber(item.phone || '', defaultCountryCode);
      if (!normalizedPhone) {
        batchDuplicates.push({
          name: trimmedName,
          phone: item.phone || '',
          reason: 'Invalid phone number format',
        });
        continue;
      }

      // Strictly reject malformed non-empty email addresses and normalize valid emails to lowercase
      const trimmedEmail = (item.email || '').trim().toLowerCase();
      if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        batchDuplicates.push({
          name: trimmedName,
          phone: normalizedPhone,
          reason: `Invalid email address format: "${trimmedEmail}"`,
        });
        continue;
      }
      const validEmail = trimmedEmail || null;

      // Enforce source length & canonicalization (case, spaces, hyphens, typos, and unknown -> Other)
      const rawSource = typeof item.source === 'string' ? item.source.trim() : '';
      if (rawSource.length > 50) {
        batchDuplicates.push({
          name: trimmedName,
          phone: normalizedPhone,
          reason: 'Source exceeds 50 characters',
        });
        continue;
      }
      const normalizedSource = normalizeLeadSource(rawSource);

      const sanitizedTravelInput = {
        ...item,
        destination: sanitizeCsvText(item.destination, 150) || null,
        tourType: normalizeTourType(item.tourType),
        specialRequirements: sanitizeCsvText(item.specialRequirements, 5000) || null,
        city: sanitizeCsvText(item.city, 100) || null,
      };
      const travel = ContactTravelFieldsSchema.safeParse(sanitizedTravelInput);
      if (!travel.success) {
        batchDuplicates.push({
          name: trimmedName,
          phone: normalizedPhone,
          reason: travel.error.issues[0]?.message || 'Invalid travel preferences',
        });
        continue;
      }

      normalizedBatch.push({
        name: trimmedName,
        phone: normalizedPhone,
        email: validEmail,
        company: sanitizeCsvText(item.company || '', 100) || null,
        notes: sanitizeCsvText(item.notes || '', 500) || null,
        source: normalizedSource.tag ? normalizedSource.tag.slice(7) : null,
        campaign: sanitizeCsvText(item.campaign || '', 100) || null,
        ...travel.data,
      });
    }

    const skipped: Array<{ name: string; phone: string; reason: string }> = [...batchDuplicates];

    let importedCount = 0;
    await db.$transaction(async tx => {
      await lockAgency(tx, auth!.organizationId);
      for (const contact of normalizedBatch) {
        const matchingContacts = await findCustomerContacts(tx, auth!.organizationId, { phone: contact.phone, email: contact.email });
        const hasTripDetails = !!normalizeDestination(contact.destination) && !!normalizeTravelMonth(contact.preferredTravelMonth);
        if (matchingContacts.length > 1) {
          skipped.push({
            name: contact.name,
            phone: contact.phone,
            reason: 'Phone number and email match different customers',
          });
          continue;
        }
        if (matchingContacts.length && !hasTripDetails) {
          skipped.push({
            name: contact.name,
            phone: contact.phone,
            reason: `Already exists in directory (${matchingContacts[0].name})`,
          });
          continue;
        }

        const tags = normalizeSourceTags([
          ...(contact.source ? [`source:${contact.source}`] : []),
          ...(contact.campaign ? [`campaign:${contact.campaign}`] : []),
        ]);
        const enquiry = enquirySchema.parse({
          submissionId: `bulk_${crypto.randomUUID()}`,
          name: contact.name,
          phone: contact.phone,
          email: contact.email || undefined,
          notes: contact.notes || undefined,
          formId: 'bulk-upload',
          formName: 'Bulk upload',
          temperature: 'warm',
          tags,
          destination: contact.destination || undefined,
          preferredTravelMonth: contact.preferredTravelMonth || undefined,
          tourType: contact.tourType || undefined,
          numberOfAdults: contact.numberOfAdults ?? undefined,
          numberOfChildren: contact.numberOfChildren ?? undefined,
          specialRequirements: contact.specialRequirements || undefined,
          city: contact.city || undefined,
        });

        try {
          const lead = await createEnquiry(tx, auth!.organizationId, 'bulk_upload', enquiry);
          if (lead.contactId && (contact.company || contact.notes)) {
            await tx.contact.update({
              where: { id: lead.contactId },
              data: {
                ...(contact.company ? { company: contact.company } : {}),
                ...(contact.notes ? { notes: contact.notes } : {}),
              },
            });
          }
          importedCount++;
        } catch (error) {
          if (!(error instanceof DuplicateTripEnquiryError)) throw error;
          skipped.push({ name: contact.name, phone: contact.phone, reason: error.message });
        }
      }
    }, { timeout: 60_000 });

    // Step 5: Audit log
    await logAuditEvent({
      organizationId: auth!.organizationId,
      actorUserId: auth!.userId,
      action: 'contact.bulk_import',
      targetType: 'Contact',
      metadata: {
        totalSubmitted: rawContacts.length,
        importedCount,
        skippedCount: skipped.length,
      },
    });

    return NextResponse.json({
      api_id: `api_${crypto.randomBytes(8).toString('hex')}`,
      success: true,
      importedCount,
      skippedCount: skipped.length,
      totalSubmitted: rawContacts.length,
      skippedDetails: skipped.slice(0, 50), // Return sample of skipped reasons
      message: `Successfully imported ${importedCount} enquiries (${skipped.length} skipped).`,
    });
  } catch (err) {
    console.error('Bulk contacts import error:', err);
    return NextResponse.json(
      { api_id: 'server_err', error: err instanceof Error ? err.message : 'Internal server error processing bulk contacts' },
      { status: 500 }
    );
  }
}

