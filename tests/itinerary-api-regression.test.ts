import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PDFDocument, PDFRawStream, PDFArray, decodePDFRawStream } from 'pdf-lib';

vi.mock('@/lib/db', () => ({ db: {
  lead: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  call: { findFirst: vi.fn() }, contact: { findFirst: vi.fn(), update: vi.fn() },
  user: { findUnique: vi.fn() }, customerQuotation: { findFirst: vi.fn() },
} }));
vi.mock('@/lib/api-auth', () => ({ authenticateRequest: vi.fn().mockResolvedValue({ auth: { organizationId: 'org-a', userId: 'user-a', role: 'operator' } }), logAuditEvent: vi.fn() }));
vi.mock('@/lib/deepseek', () => ({ generateItineraryFromTranscript: vi.fn(), reviseItineraryWithDeepSeek: vi.fn() }));
vi.mock('@/lib/email', () => ({ sendCustomerItineraryEmail: vi.fn(), sendSupplierRfqEmail: vi.fn() }));

import { db } from '@/lib/db';
import { generateItineraryFromTranscript, reviseItineraryWithDeepSeek } from '@/lib/deepseek';
import { sendCustomerItineraryEmail, sendSupplierRfqEmail } from '@/lib/email';
import { ItineraryError } from '@/lib/itinerary-content';
import { POST as generate } from '@/app/api/v1/leads/generate/route';
import { PATCH as update } from '@/app/api/v1/leads/[id]/route';
import { POST as revise } from '@/app/api/v1/leads/[id]/revise/route';
import { GET as pdf } from '@/app/api/v1/leads/[id]/pdf/route';
import { POST as send } from '@/app/api/v1/leads/[id]/send/route';
import { GET as quotePdf } from '@/app/api/v1/leads/[id]/quotation-pdf/route';
import { POST as sendQuote } from '@/app/api/v1/leads/[id]/send-quotation/route';

const programme = 'Morning: Explore the proposed heritage route at a relaxed pace with time for the museum. Afternoon: Continue to the waterfront and pause for photographs before returning to the accommodation. Evening: Free time for independent dining; services remain subject to confirmation.';
const itinerary = Array.from({ length: 5 }, (_, i) => `Day ${i + 1}: Proposed programme\n${programme}`).join('\n');
const result = { title: 'Malaysia and Singapore', destination: 'Malaysia and Singapore', itinerary, durationDays: 5 };
const call = { id: 'call-a', direction: 'outbound', to: '+910000000000', transcriptions: [{ status: 'completed', text: 'Malaysia and Singapore for 5 days', createdAt: new Date() }] };
const lead = { id: 'lead-a', organizationId: 'org-a', assignedToId: 'user-a', callId: 'call-a', title: result.title, destination: result.destination, itinerary, durationDays: 5, metadata: { currency: 'INR', custom: 'retained' }, headcountAdults: 2, headcountChildren: 1, headcountInfants: 0, departureDate: new Date('2027-02-20'), returnDate: new Date('2027-02-24'), organization: { name: 'Agency' } };
const context = { params: Promise.resolve({ id: lead.id }) };
const req = (path: string, body?: object, method = 'POST') => new NextRequest(`http://localhost:3000/api/v1/leads/${path}`, { method: body ? method : 'GET', ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(db.lead.findFirst).mockResolvedValue(lead as any);
  vi.mocked(db.lead.update).mockImplementation((({ data }: any) => Promise.resolve({ ...lead, ...data })) as any);
  vi.mocked(db.lead.create).mockImplementation((({ data }: any) => Promise.resolve({ id: 'lead-new', ...data })) as any);
  vi.mocked(db.call.findFirst).mockResolvedValue(call as any);
  vi.mocked(db.contact.findFirst).mockResolvedValue(null);
  vi.mocked(db.user.findUnique).mockResolvedValue({ name: 'Agent' } as any);
  vi.mocked(generateItineraryFromTranscript).mockResolvedValue(result);
  vi.mocked(reviseItineraryWithDeepSeek).mockResolvedValue(itinerary);
});

describe('Itinerary API persistence and dispatch', () => {
  it('saves manual edits exactly without calling AI and preserves metadata', async () => {
    const updatedAt = new Date('2026-11-15T06:00:00.000Z');
    vi.mocked(db.lead.findFirst).mockResolvedValue({ ...lead, updatedAt } as any);
    const edited = itinerary.replace('Day 2: Proposed programme', 'Day 2: Revised heritage route');
    const response = await update(req(lead.id, { itinerary: edited, expectedUpdatedAt: updatedAt.toISOString() }, 'PATCH'), context);
    expect(response.status).toBe(200);
    expect((await response.json()).lead).toMatchObject({ itinerary: edited, metadata: { custom: 'retained', itineraryNeedsRegeneration: false } });
    expect(generateItineraryFromTranscript).not.toHaveBeenCalled();
    expect(db.lead.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: lead.id, updatedAt } }));
  });

  it('rejects manual edits based on an older version without overwriting the current itinerary', async () => {
    vi.mocked(db.lead.findFirst).mockResolvedValue({ ...lead, updatedAt: new Date('2026-11-15T07:00:00.000Z') } as any);
    const response = await update(req(lead.id, { itinerary, expectedUpdatedAt: '2026-11-15T06:00:00.000Z' }, 'PATCH'), context);
    expect(response.status).toBe(409);
    expect(db.lead.update).not.toHaveBeenCalled();
  });

  it('exports the saved manual changes in the proposal PDF without regenerating with AI', async () => {
    const updatedAt = new Date('2026-11-17T06:00:00.000Z');
    vi.mocked(db.lead.findFirst).mockResolvedValue({ ...lead, updatedAt } as any);
    const edited = itinerary.replace('Day 2: Proposed programme', 'Day 2: ManuallyUpdatedDayTwo').replace('the museum', 'ManualMuseumVisit');
    const saved = await update(req(lead.id, { itinerary: edited, expectedUpdatedAt: updatedAt.toISOString() }, 'PATCH'), context);
    expect(saved.status).toBe(200);
    const savedLead = (await saved.json()).lead;
    vi.mocked(db.lead.findFirst).mockResolvedValue({ ...lead, ...savedLead } as any);
    const response = await pdf(req(`${lead.id}/pdf`), context);
    expect(response.status).toBe(200);
    const document = await PDFDocument.load(await response.arrayBuffer());
    let text = '';
    for (const page of document.getPages()) {
      const contents = page.node.Contents();
      for (const reference of contents instanceof PDFArray ? contents.asArray() : [contents]) {
        const stream = document.context.lookup(reference!);
        if (!(stream instanceof PDFRawStream)) continue;
        const operators = Buffer.from(decodePDFRawStream(stream).decode()).toString();
        for (const match of operators.matchAll(/<([0-9a-f]+)>\s*Tj/gi)) text += Buffer.from(match[1], 'hex').toString('latin1') + '\n';
      }
    }
    expect(text).toContain('ManualMuseumVisit');
    expect(text).toContain('ManuallyUpdatedDayTwo');
    expect(generateItineraryFromTranscript).not.toHaveBeenCalled();
  });

  it('rejects incomplete manual edits without changing saved content', async () => {
    const response = await update(req(lead.id, { itinerary: 'Day 1: Arrival\nShort.' }, 'PATCH'), context);
    expect(response.status).toBe(422);
    expect(db.lead.update).not.toHaveBeenCalled();
  });

  it('returns the generation error without creating or overwriting a lead', async () => {
    vi.mocked(generateItineraryFromTranscript).mockRejectedValue(new ItineraryError('AI unavailable', 502));
    const response = await generate(req('generate', { callId: call.id, destination: result.destination, durationDays: 5 }));
    expect(response.status).toBe(502);
    expect(db.lead.create).not.toHaveBeenCalled();
    expect(db.lead.update).not.toHaveBeenCalled();
  });

  it('defensively rejects empty generation output before persistence', async () => {
    vi.mocked(generateItineraryFromTranscript).mockResolvedValue({ ...result, itinerary: '' });
    expect((await generate(req('generate', { callId: call.id }))).status).toBe(422);
    expect(db.lead.update).not.toHaveBeenCalled();
    expect(db.lead.create).not.toHaveBeenCalled();
  });

  it('saves a complete itinerary against the authenticated organization and returns its exact content', async () => {
    const response = await generate(req('generate', { callId: call.id }));
    expect(response.status).toBe(201);
    expect((await response.json()).lead.itinerary).toBe(itinerary);
    expect(db.call.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: call.id, organizationId: 'org-a' } }));
    expect(db.lead.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ itinerary }) }));
  });

  it('coalesces concurrent identical requests before the call lookup finishes', async () => {
    let release!: (value: any) => void;
    vi.mocked(db.call.findFirst).mockReturnValueOnce(new Promise(resolve => { release = resolve; }) as any);
    const first = generate(req('generate', { callId: call.id }));
    await vi.waitFor(() => expect(db.call.findFirst).toHaveBeenCalledTimes(1));
    const second = generate(req('generate', { callId: call.id }));
    const conflict = await generate(req('generate', { callId: call.id, destination: 'Dubai', durationDays: 5 }));
    expect(conflict.status).toBe(409);
    release(call);
    const responses = await Promise.all([first, second]);
    expect(responses.map(response => response.status)).toEqual([201, 201]);
    expect(generateItineraryFromTranscript).toHaveBeenCalledTimes(1);
    expect(db.lead.update).toHaveBeenCalledTimes(1);
  });

  it('marks changed parameters stale when they are saved without regeneration', async () => {
    const response = await update(req(lead.id, { destination: 'Dubai' }, 'PATCH'), context);
    expect(response.status).toBe(200);
    expect((await response.json()).lead.metadata).toMatchObject({ itineraryNeedsRegeneration: true, custom: 'retained' });
  });

  it('regenerates existing empty itineraries and saves content and parameters together', async () => {
    vi.mocked(db.lead.findFirst).mockResolvedValue({ ...lead, itinerary: '' } as any);
    const response = await update(req(lead.id, { destination: lead.destination, durationDays: 5, regenerateItinerary: true }, 'PATCH'), context);
    expect(response.status).toBe(200);
    expect((await response.json()).lead).toMatchObject({ itinerary, metadata: { itineraryNeedsRegeneration: false, custom: 'retained' } });
    expect(generateItineraryFromTranscript).toHaveBeenCalledWith(call.transcriptions[0].text, expect.any(Object), 'org-a', expect.objectContaining({ durationDays: 5, destination: lead.destination }));
  });

  it('preserves both saved parameters and programme if regeneration fails', async () => {
    vi.mocked(generateItineraryFromTranscript).mockRejectedValue(new ItineraryError('AI unavailable', 502));
    const response = await update(req(lead.id, { destination: 'Dubai', regenerateItinerary: true }, 'PATCH'), context);
    expect(response.status).toBe(502);
    expect(db.lead.update).not.toHaveBeenCalled();
  });

  it('preserves the saved programme and notes if revision fails', async () => {
    vi.mocked(reviseItineraryWithDeepSeek).mockRejectedValue(new ItineraryError('AI unavailable', 502));
    expect((await revise(req(`${lead.id}/revise`, { revisionNotes: 'Change day 2' }), context)).status).toBe(502);
    expect(db.lead.update).not.toHaveBeenCalled();
  });

  it('synchronizes duration and return date after a plain-heading single-day revision', async () => {
    vi.mocked(reviseItineraryWithDeepSeek).mockResolvedValue(`Day 1: Proposed programme\n${programme}`);
    const response = await revise(req(`${lead.id}/revise`, { revisionNotes: 'Reduce to a single day' }), context);
    expect(response.status).toBe(200);
    expect((await response.json()).lead).toMatchObject({ durationDays: 1, returnDate: '2027-02-20T00:00:00.000Z' });
  });

  it('updates destination, children count, hotel category, duration, return date, and title on AI revision without auto-sending email (BUG-076 & BUG-077)', async () => {
    const keralaProgramme = 'Morning: Arrive in Kochi and transfer by private AC vehicle to Munnar hills surrounded by lush tea gardens. Afternoon: Visit tea museum and scenic viewpoints with family-friendly stops. Evening: Check into a 5-star luxury hill resort in Munnar.';
    const keralaItinerary = [
      '# 4-Day Kerala Luxury Family Retreat',
      '- Destination: Kerala',
      '- Duration: 4 Days / 3 Nights',
      '- Party Size: 2 Adults, 3 Children',
      '- Accommodation Category: 5-star Luxury Hotel',
      '',
      ...Array.from({ length: 4 }, (_, i) => `### Day ${i + 1}: Kerala Discovery\n${keralaProgramme}`),
    ].join('\n');
    vi.mocked(reviseItineraryWithDeepSeek).mockResolvedValue(keralaItinerary);

    const response = await revise(
      req(`${lead.id}/revise`, {
        revisionNotes: 'Change destination to Kerala, 4 days, 3 children, and upgrade hotel to 5-star luxury',
      }),
      context
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.lead).toMatchObject({
      destination: 'Kerala',
      title: '4-Day Kerala Luxury Family Retreat',
      durationDays: 4,
      headcountChildren: 3,
      hotelTier: 'luxury_5star',
      returnDate: '2027-02-23T00:00:00.000Z',
    });
    expect(reviseItineraryWithDeepSeek).toHaveBeenCalledWith(
      lead.itinerary,
      'Change destination to Kerala, 4 days, 3 children, and upgrade hotel to 5-star luxury',
      'org-a',
      null,
      expect.objectContaining({
        destination: lead.destination,
        durationDays: 5,
        headcountAdults: 2,
        headcountChildren: 1,
      })
    );
    expect(sendCustomerItineraryEmail).not.toHaveBeenCalled();

    // Proposal PDF immediately reflects the revised destination, hotel tier, children count, and Kerala itinerary
    vi.mocked(db.lead.findFirst).mockResolvedValue({ ...lead, ...body.lead } as any);
    const pdfRes = await pdf(req(`${lead.id}/pdf`), context);
    expect(pdfRes.status).toBe(200);
    const doc = await PDFDocument.load(await pdfRes.arrayBuffer());
    let pdfText = '';
    for (const page of doc.getPages()) {
      const contents = page.node.Contents();
      for (const reference of contents instanceof PDFArray ? contents.asArray() : [contents]) {
        const stream = doc.context.lookup(reference!);
        if (!(stream instanceof PDFRawStream)) continue;
        const operators = Buffer.from(decodePDFRawStream(stream).decode()).toString();
        for (const match of operators.matchAll(/<([0-9a-f]+)>\s*Tj/gi)) {
          pdfText += Buffer.from(match[1], 'hex').toString('latin1') + '\n';
        }
      }
    }
    expect(pdfText).toContain('Kerala');
    expect(pdfText).toContain('Munnar');
    expect(pdfText).toContain('5-star luxury hotel');
    expect(pdfText).toContain('3 Children');
  });

  it('uses updated-itinerary wording when manually re-sending a revised lead to the customer', async () => {
    vi.mocked(db.lead.findFirst).mockResolvedValue({
      ...lead,
      revisionNotes: 'Change destination to Kerala',
      customerSentAt: new Date('2026-11-20T10:00:00.000Z'),
    } as any);
    vi.mocked(sendCustomerItineraryEmail).mockResolvedValue({ success: true, id: 'email-rev-1' });

    const response = await send(
      req(`${lead.id}/send`, { target: 'customer', customerEmail: 'client@example.com' }),
      context
    );
    expect(response.status).toBe(200);
    expect(sendCustomerItineraryEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'client@example.com',
        isRevision: true,
      })
    );
  });

  it('rejects stale AI results when another update wins during generation', async () => {
    vi.mocked(db.lead.update).mockRejectedValueOnce({ code: 'P2025' });
    const response = await update(req(lead.id, { regenerateItinerary: true }, 'PATCH'), context);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain('Reload');
  });

  it('never creates a quotation PDF from a target budget when no customer quote exists', async () => {
    vi.mocked(db.customerQuotation.findFirst).mockResolvedValue(null);
    const responses = await Promise.all([quotePdf(req(`${lead.id}/quotation-pdf`), context), sendQuote(req(`${lead.id}/send-quotation`, {}), context)]);
    expect(responses.map(response => response.status)).toEqual([422, 422]);
    expect(sendCustomerItineraryEmail).not.toHaveBeenCalled();
  });

  it.each(['empty', 'incomplete', 'stale'])('blocks every itinerary PDF and email path for %s data before side effects', async state => {
    vi.mocked(db.lead.findFirst).mockResolvedValue({ ...lead, itinerary: state === 'empty' ? '' : state === 'incomplete' ? `Day 1: Programme\n${programme}` : itinerary, metadata: { itineraryNeedsRegeneration: state === 'stale' } } as any);
    const responses = await Promise.all([
      pdf(req(`${lead.id}/pdf`), context),
      send(req(`${lead.id}/send`, { target: 'customer', customerEmail: 'client@example.com' }), context),
      quotePdf(req(`${lead.id}/quotation-pdf`), context),
      sendQuote(req(`${lead.id}/send-quotation`, {}), context),
    ]);
    expect(responses.map(response => response.status)).toEqual([422, 422, 422, 422]);
    expect(sendCustomerItineraryEmail).not.toHaveBeenCalled();
    expect(sendSupplierRfqEmail).not.toHaveBeenCalled();
    expect(db.lead.update).not.toHaveBeenCalled();
  });
});
