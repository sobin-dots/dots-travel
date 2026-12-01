import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { db } from '@/lib/db';
import { authenticateRequest, logAuditEvent } from '@/lib/api-auth';
import { reviseItineraryWithDeepSeek } from '@/lib/deepseek';

import { ItineraryError, parseItineraryDays, assertItineraryReady, assertTripInput } from '@/lib/itinerary-content';
import { resolveRevisedLeadParameters, toIsoDateOnly } from '@/lib/itinerary-revision';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { auth, errorResponse } = await authenticateRequest(req, 'operator');
  if (errorResponse) return errorResponse;

  const { id } = await params;
  const lead = await db.lead.findFirst({
    where: { id, organizationId: auth!.organizationId },
    include: {
      contact: true,
      call: {
        include: {
          recordings: true,
          transcriptions: true,
        },
      },
    },
  });

  if (!lead) {
    return NextResponse.json({ api_id: 'not_found', error: 'Lead not found' }, { status: 404 });
  }

  try {
    const body = await req.json();
    const notes = body.correctionNotes || body.revisionNotes;

    if (typeof notes !== 'string' || !notes.trim()) {
      return NextResponse.json(
        { api_id: 'val_err', error: 'Please enter revision or correction notes' },
        { status: 400 }
      );
    }

    if ((lead.metadata as any)?.itineraryNeedsRegeneration) throw new ItineraryError('Regenerate the itinerary using the updated trip parameters before revising it.');

    const existingMeta = (lead.metadata as Record<string, any>) || {};
    const leadContext = {
      title: lead.title,
      destination: lead.destination,
      durationDays: lead.durationDays,
      departureDate: lead.departureDate,
      returnDate: lead.returnDate,
      headcountAdults: lead.headcountAdults,
      headcountChildren: lead.headcountChildren,
      headcountInfants: lead.headcountInfants,
      hotelTier: lead.hotelTier,
      specialRequests: lead.specialRequests,
      customerName: lead.contact?.name || existingMeta.customerName || undefined,
      customerEmail: lead.customerEmail || lead.contact?.email || undefined,
    };

    const revisedItinerary = await reviseItineraryWithDeepSeek(
      lead.itinerary,
      notes,
      auth!.organizationId,
      null,
      leadContext
    );

    // Use the shared day parser, including plain/bold headings and single-day revisions.
    const detectedDays = parseItineraryDays(revisedItinerary).length;
    assertItineraryReady(revisedItinerary, detectedDays);

    const resolvedParams = resolveRevisedLeadParameters(leadContext, notes, revisedItinerary);

    const effectiveDeparture = resolvedParams.data.departureDate ?? lead.departureDate;
    const effectiveReturn = resolvedParams.data.returnDate ?? lead.returnDate;
    assertTripInput({
      destination: resolvedParams.data.destination ?? lead.destination ?? undefined,
      durationDays: resolvedParams.data.durationDays ?? lead.durationDays ?? detectedDays,
      departureDate: toIsoDateOnly(effectiveDeparture) || undefined,
      returnDate: toIsoDateOnly(effectiveReturn) || undefined,
      headcountAdults: resolvedParams.data.headcountAdults ?? lead.headcountAdults,
      headcountChildren: resolvedParams.data.headcountChildren ?? lead.headcountChildren,
      headcountInfants: resolvedParams.data.headcountInfants ?? lead.headcountInfants,
      hotelTier: resolvedParams.data.hotelTier ?? lead.hotelTier ?? undefined,
    });

    const reviseData: any = {
      itinerary: revisedItinerary,
      revisionNotes: lead.revisionNotes
        ? `${lead.revisionNotes}\n---\n${notes}`
        : notes,
      ...resolvedParams.data,
      metadata: {
        ...existingMeta,
        itineraryNeedsRegeneration: false,
      },
    };

    const updated = await db.lead.update({
      where: { id: lead.id, updatedAt: lead.updatedAt },
      data: reviseData,
      include: {
        contact: true,
        supplier: true,
        quotations: {
          orderBy: { version: 'desc' },
        },
        supplierQuotations: {
          include: { supplier: true },
          orderBy: { createdAt: 'desc' },
        },
        call: {
          include: {
            recordings: true,
            transcriptions: true,
          },
        },
      },
    });

    await logAuditEvent({
      organizationId: auth!.organizationId,
      actorUserId: auth!.userId,
      action: 'lead.revise_itinerary',
      targetType: 'Lead',
      targetId: lead.id,
      metadata: { notes, updatedFields: resolvedParams.updatedFields },
    });

    return NextResponse.json({
      api_id: `api_${crypto.randomBytes(8).toString('hex')}`,
      lead: updated,
      itinerary: updated.itinerary,
      revisionNotes: updated.revisionNotes,
      message: 'Itinerary revised successfully',
    });
  } catch (err: any) {
    if (err?.code === 'P2025') return NextResponse.json({ error: 'This lead changed while the itinerary was being revised. Reload it and retry.' }, { status: 409 });
    console.error('Error revising itinerary:', err);
    return NextResponse.json(
      { api_id: err instanceof ItineraryError ? err.code : 'server_err', error: err.message || 'Internal error revising itinerary' },
      { status: err instanceof ItineraryError ? err.status : 500 }
    );
  }
}
