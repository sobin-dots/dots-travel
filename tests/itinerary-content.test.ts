import { describe, expect, it } from 'vitest';
import {
  parseItineraryDays,
  validateItinerary,
  assertTripInput,
  leadItineraryIssue,
  extractItinerarySection,
  replaceItinerarySection,
} from '@/lib/itinerary-content';
import {
  extractItineraryHeaderMetadata,
  extractRevisionChangesFromNotes,
  itineraryReflectsDestination,
  normalizeHotelTierCode,
  resolveRevisedLeadParameters,
  syncItineraryHeaderWithParameters,
} from '@/lib/itinerary-revision';
import { parseItinerary } from '@/components/VisualItinerary';
import { parseItineraryContent } from '@/lib/pdf-generator';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { VisualItinerary } from '@/components/VisualItinerary';

const programme = 'Visit the heritage district on foot, stopping at the local museum before returning to the hotel in the evening.';
const options = { title: 'Trip', recipientName: 'Client', recipientType: 'customer' as const, itineraryText: '' };

describe('Shared itinerary interpretation', () => {
  it('renders real programme text in the dashboard and shows an honest empty state', () => {
    const rendered = renderToStaticMarkup(createElement(VisualItinerary, { itineraryText: `Day 1: Heritage\n${programme}`, durationDays: 1 }));
    expect(rendered).toContain(programme);
    expect(rendered).not.toContain('No timeline activities specified');
    const empty = renderToStaticMarkup(createElement(VisualItinerary, { itineraryText: '', durationDays: 5 }));
    expect(empty).toContain('No itinerary has been generated');
    expect(empty).toContain('Needs attention');
    expect(empty).not.toContain('AI Formatted');
  });
  it.each(['### Day 1: Heritage', 'Day 1 — Heritage', '**Day 1:** Heritage', '## **Day 1: Heritage**', 'DAY 1 - Heritage', 'Day 1\nHeritage'])('reads %s consistently in the dashboard and PDF', heading => {
    const text = `${heading}\n${programme}\nMeals: Not confirmed\n## Package Includes\n- Museum admission proposed`;
    const shared = parseItineraryDays(text);
    expect(shared).toHaveLength(1);
    expect(shared[0].paragraphs).toEqual([programme]);
    expect(parseItinerary(text).days[0].generalActivities).toContain(programme);
    expect(parseItineraryContent(text, options).days[0].paragraphs).toEqual([programme]);
    expect(validateItinerary(text, 1)).toBeNull();
  });

  it('retains time-of-day subheadings and multi-line content', () => {
    const text = `### Day 1: Heritage\n#### Morning\n${programme}\n#### Afternoon: Museum visit\nExplore the gallery.\n**Evening:** Return to the hotel.\n**Transfers:** Not confirmed\n## Package Excludes\n- Flights`;
    const day = parseItineraryDays(text)[0];
    expect(day.paragraphs.join(' ')).toContain('Explore the gallery.');
    expect(day.paragraphs.join(' ')).toContain('Evening: Return to the hotel.');
    expect(day.paragraphs.join(' ')).not.toContain('Flights');
    expect(day.transfers).toBe('Not confirmed');
  });

  it.each([null, '', '   ', '# Proposal\nNo days', 'Day 1: Arrival', `Day 2: Arrival\n${programme}`, `Day 1: Arrival\n${programme}\nDay 1: Again\n${programme}`])('rejects empty, heading-only or invalid day sequences: %s', text => {
    expect(validateItinerary(text)).toBeTruthy();
  });

  it('rejects incomplete duration and marks parameter changes as stale', () => {
    const text = `Day 1: Heritage\n${programme}`;
    expect(validateItinerary(text, 5)).toContain('Day 5');
    expect(leadItineraryIssue({ itinerary: text, durationDays: 1, metadata: { itineraryNeedsRegeneration: true } })).toContain('parameters have changed');
  });

  it('never creates activities, meals, transfers, hotels, inclusions or dates from missing text', () => {
    const parsed = parseItineraryContent('', { ...options, destination: 'Malaysia and Singapore', durationDays: 5 });
    expect(parsed.days).toEqual([]);
    expect(parsed.overviewParagraph).toBe('');
    expect(parsed.recordedRequirements).toEqual([]);
    expect(parsed.inclusions).toEqual([]);
    expect(parsed.exclusions).toEqual([]);
    expect(parsed.accommodationRows.find(([key]) => key === 'Hotel name')?.[1]).toBe('');
    expect(parsed.overviewTableRows.find(([key]) => key === 'Meal plan')?.[1]).toBe('');
    expect(parsed.validUntilDateStr).toBe('Not specified');
    expect(parseItineraryDays(`Day 1: Heritage\n${programme}`)[0]).toMatchObject({ meals: '', transfers: '', overnight: '' });
  });

  it.each([
    { durationDays: 0 }, { durationDays: 2.5 }, { durationDays: -1 }, { durationDays: 61 },
    { headcountChildren: -1 }, { headcountAdults: 'abc' }, { destination: {} },
    { departureDate: '2027-02-30' }, { returnDate: 'invalid' },
    { departureDate: '2027-02-20', returnDate: '2027-02-19' },
    { departureDate: '2027-02-20', returnDate: '2027-02-24', durationDays: 4 },
  ])('rejects invalid trip parameters: %j', input => expect(() => assertTripInput(input)).toThrow());

  it('accepts the reported Malaysia/Singapore dates and a single-day trip', () => {
    expect(() => assertTripInput({ destination: 'Malaysia and Singapore', departureDate: '2027-02-20', returnDate: '2027-02-24', durationDays: 5, headcountAdults: 2, headcountChildren: 1 })).not.toThrow();
    expect(() => assertTripInput({ departureDate: '2027-02-20', returnDate: '2027-02-20', durationDays: 1 })).not.toThrow();
  });
});

const revisionProgramme =
  'Morning: Explore Munnar tea estates and Eravikulam viewpoints with a private chauffeured AC vehicle. Afternoon: Enjoy traditional Kerala lunch and a scenic lakeside walk. Evening: Relax at the hill resort with cultural performances.';

const buildRevisionItinerary = (days: number, destination: string, title: string, extraHeader = '') => {
  const header = [
    `# ${title}`,
    `- Destination: ${destination}`,
    `- Duration: ${days} Days / ${Math.max(0, days - 1)} Nights`,
    extraHeader,
  ]
    .filter(Boolean)
    .join('\n');
  const body = Array.from({ length: days }, (_, i) => `### Day ${i + 1}: ${destination} Exploration\n${revisionProgramme}`).join('\n\n');
  return `${header}\n\n## 3. Day-by-Day Journey Itinerary\n\n${body}`;
};

describe('Itinerary revision parameter extraction and synchronization (BUG-076 & BUG-077)', () => {
  it('normalizes hotel tiers prioritizing explicit star ratings over generic adjectives', () => {
    expect(normalizeHotelTierCode('4-star luxury boutique hotel')).toBe('boutique_4star');
    expect(normalizeHotelTierCode('5-star luxury hotel')).toBe('luxury_5star');
    expect(normalizeHotelTierCode('3-star standard hotel')).toBe('standard_3star');
    expect(normalizeHotelTierCode('private beachfront villa')).toBe('chalet_villa');
    expect(normalizeHotelTierCode('luxury_5star')).toBe('luxury_5star');
  });

  it('extracts simultaneous destination, duration, children count, adults count, and hotel category changes', () => {
    const patch = extractRevisionChangesFromNotes(
      'Change destination to Kerala, 4 days, 3 adults, 2 children, and upgrade hotel to 5-star luxury',
      { destination: 'Dubai', durationDays: 5, headcountAdults: 2, headcountChildren: 0, hotelTier: 'boutique_4star' }
    );
    expect(patch).toMatchObject({
      destination: 'Kerala',
      durationDays: 4,
      headcountAdults: 3,
      headcountChildren: 2,
      hotelTier: 'luxury_5star',
    });
  });

  it('prefers the target value in "from X to Y" phrasing for destination, duration, children, and hotel tier', () => {
    const patch = extractRevisionChangesFromNotes(
      'Change destination from Dubai to Kerala, reduce duration from 5 days to 3 days, update children count from 1 to 3, and upgrade hotel category from 3-star to 5-star luxury',
      { destination: 'Dubai', durationDays: 5, headcountChildren: 1, hotelTier: 'standard_3star' }
    );
    expect(patch).toMatchObject({
      destination: 'Kerala',
      durationDays: 3,
      headcountChildren: 3,
      hotelTier: 'luxury_5star',
    });
  });

  it('handles zero/removal of children and relative additions cleanly', () => {
    const removed = extractRevisionChangesFromNotes('Remove children and downgrade to 3-star standard hotel', {
      headcountChildren: 2,
      hotelTier: 'luxury_5star',
    });
    expect(removed.headcountChildren).toBe(0);
    expect(removed.hotelTier).toBe('standard_3star');

    const added = extractRevisionChangesFromNotes('Add 2 children to the trip', { headcountChildren: 1 });
    expect(added.headcountChildren).toBe(3);
  });

  it('handles departure date, return date, and date-range changes cleanly', () => {
    const patch = extractRevisionChangesFromNotes('Change departure date to 2027-04-10 for 4 days', {
      departureDate: '2027-02-20',
      returnDate: '2027-02-24',
      durationDays: 5,
    });
    expect(patch).toMatchObject({ departureDate: '2027-04-10', durationDays: 4, returnDate: '2027-04-13' });

    const rangePatch = extractRevisionChangesFromNotes('Change travel dates to 2027-05-01 to 2027-05-04', { durationDays: 5 });
    expect(rangePatch).toMatchObject({ departureDate: '2027-05-01', returnDate: '2027-05-04', durationDays: 4 });
  });

  it.each([
    ['change days to 3', 5, 3],
    ['change the days from 5 to 3', 5, 3],
    ['change duration to 7', 5, 7],
    ['change duration from 5 days to 3', 5, 3],
    ['change from 5 days to 3', 5, 3],
    ['change 5 days to 3', 5, 3],
    ['duration 15 to 20', 15, 20],
    ['days 15 to 20', 15, 20],
    ['update no of days to 6', 5, 6],
    ['days 4, 3 adults, 2 children', 5, 4],
    ['duration (days): 3', 5, 3],
    ['make it 3 days', 5, 3],
    ['extend 2 days', 5, 7],
    ['reduce 2 days', 5, 3],
    ['3N/4D package', 5, 4],
    ['4D/3N trip', 5, 4],
  ])('extracts duration from "%s" (current=%i -> expected=%i)', (note, currentDays, expectedDays) => {
    const patch = extractRevisionChangesFromNotes(note, { durationDays: currentDays });
    expect(patch.durationDays).toBe(expectedDays);
  });

  it('parses multi-line "<field> <old> to <new>" prompts without leaking numbers across newlines', () => {
    const multilinePrompt = 'change destination name Bali to New York and duration 15 to 20\nadults 3 to 5 and children 1 to 0';
    expect(
      extractRevisionChangesFromNotes(multilinePrompt, {
        destination: 'Bali',
        durationDays: 15,
        headcountAdults: 3,
        headcountChildren: 1,
      })
    ).toEqual({ destination: 'New York', durationDays: 20, headcountAdults: 5, headcountChildren: 0 });

    const singleLine = 'change destination name Bali to New York and duration 15 to 20 adults 3 to 5 and children 0 to 2 hotel 3 star to 5 star';
    expect(extractRevisionChangesFromNotes(singleLine, { destination: 'Bali', durationDays: 15 })).toEqual({
      destination: 'New York',
      durationDays: 20,
      headcountAdults: 5,
      headcountChildren: 2,
      hotelTier: 'luxury_5star',
    });
  });

  it('does not invent parameter changes for activity-only revision notes', () => {
    expect(
      extractRevisionChangesFromNotes(
        'Swap Day 2 museum visit for a sunset boat cruise and include vegetarian dinner options',
        { destination: 'Dubai', durationDays: 5, headcountAdults: 2, headcountChildren: 1, hotelTier: 'boutique_4star' }
      )
    ).toEqual({});
  });

  it('syncs canonical Markdown header lines without duplicating metadata or losing days', () => {
    const raw = buildRevisionItinerary(
      4,
      'Dubai',
      '5-Day Dubai Highlights',
      '- Party Size: 2 Adults\n- Accommodation Category: 4-star Boutique Hotel'
    );
    const synced = syncItineraryHeaderWithParameters(raw, {
      title: 'Bespoke 4-Day Kerala Backwaters & Hills Journey',
      destination: 'Kerala',
      durationDays: 4,
      headcountAdults: 2,
      headcountChildren: 2,
      hotelTier: 'luxury_5star',
      departureDate: '2027-03-01',
      returnDate: '2027-03-04',
    });
    expect(extractItineraryHeaderMetadata(synced)).toMatchObject({
      title: 'Bespoke 4-Day Kerala Backwaters & Hills Journey',
      destination: 'Kerala',
      durationDays: 4,
      headcountAdults: 2,
      headcountChildren: 2,
      hotelTier: 'luxury_5star',
      departureDate: '2027-03-01',
      returnDate: '2027-03-04',
    });
    expect(synced.match(/- Destination:/gi)).toHaveLength(1);
    expect(synced).toContain('### Day 4:');
  });

  it('resolves all changed lead fields and detects stale destinations on revision', () => {
    const revisedMd = buildRevisionItinerary(
      4,
      'Kerala',
      '4-Day Kerala Luxury Escape',
      '- Party Size: 2 Adults, 2 Children\n- Accommodation Category: 5-star Luxury Hotel'
    );
    const resolved = resolveRevisedLeadParameters(
      {
        title: '5-Day Dubai Extravaganza',
        destination: 'Dubai',
        durationDays: 5,
        departureDate: new Date('2027-02-20T00:00:00.000Z'),
        returnDate: new Date('2027-02-24T00:00:00.000Z'),
        headcountAdults: 2,
        headcountChildren: 0,
        hotelTier: 'boutique_4star',
      },
      'Change destination to Kerala, 4 days, 2 children, 5-star luxury hotel',
      revisedMd
    );
    expect(resolved.data).toMatchObject({
      destination: 'Kerala',
      title: '4-Day Kerala Luxury Escape',
      durationDays: 4,
      headcountChildren: 2,
      hotelTier: 'luxury_5star',
    });
    expect(resolved.data.returnDate?.toISOString().slice(0, 10)).toBe('2027-02-23');
    expect(itineraryReflectsDestination(buildRevisionItinerary(5, 'Dubai', '5-Day Dubai'), 'Kerala', 'Dubai')).toBe(false);
    expect(itineraryReflectsDestination(buildRevisionItinerary(5, 'Kerala', '5-Day Kerala'), 'Kerala', 'Dubai')).toBe(true);
  });
});

const cardSampleItinerary = `# Enchanting Bali: A 2-Day Adventure
- Destination: Bali
- Duration: 2 Days / 1 Night

## 1. Executive Summary
Experience the paradise of Bali with serene beaches, private villa hospitality, and curated island excursions.

## 3. Day-by-Day Journey Itinerary

### Day 1: Arrival in Bali
- Morning: Private airport pickup from Denpasar and transfer to Seminyak villa with refreshing welcome drinks.
- Afternoon: Relax by your private pool or explore Seminyak boutiques and beachfront cafes at a comfortable pace.
- Evening: Sunset dinner overlooking the Indian Ocean with freshly grilled seafood.
Overnight: Villa Seminyak Estate & Spa
Meals: Dinner
Transfers: Private AC vehicle
Included experience: Sunset beachfront welcome dinner
Notes: Light resort attire recommended.

### Day 2: Ubud Cultural Immersion
- Morning: Drive to Ubud to visit Tegalalang Rice Terraces and the Sacred Monkey Forest Sanctuary with a private guide.
- Afternoon: Traditional Balinese lunch followed by Tirta Empul temple and local artisan workshops.
- Evening: Airport transfer for onward departure after shopping in Ubud market.
Meals: Breakfast, Lunch
Transfers: Private AC vehicle
Included experience: Guided Ubud temples and rice terrace tour
Notes: Modest attire required for temple entry.

## 4. Curated Accommodations
- Villa Seminyak Estate & Spa: Private Pool Villa with daily breakfast

## 5. Package Includes
- 1 night private luxury villa stay in Seminyak
- Private chauffeured AC transfers and guided excursions`;

describe('Per-card itinerary section editing and edit icons', () => {
  it('extracts and replaces individual day and summary/accommodation/experience cards without altering other sections', () => {
    const day1 = extractItinerarySection(cardSampleItinerary, { kind: 'day', dayNumber: 1 });
    expect(day1?.editableText).toContain('### Day 1: Arrival in Bali');
    expect(day1?.editableText).not.toContain('### Day 2:');
    const afterDay1 = replaceItinerarySection(cardSampleItinerary, { kind: 'day', dayNumber: 1 }, day1!.editableText.replace('Seminyak boutiques', 'Canggu beach clubs'));
    expect(afterDay1).toContain('Canggu beach clubs');
    expect(afterDay1).toContain('### Day 2: Ubud Cultural Immersion');
    expect(validateItinerary(afterDay1, 2)).toBeNull();

    const day2 = extractItinerarySection(afterDay1, { kind: 'day', dayNumber: 2 });
    const afterDay2 = replaceItinerarySection(afterDay1, { kind: 'day', dayNumber: 2 }, day2!.editableText.replace('Tirta Empul temple', 'Uluwatu Cliff Temple'));
    expect(afterDay2).toContain('Uluwatu Cliff Temple');
    expect(validateItinerary(afterDay2, 2)).toBeNull();

    const afterOverview = replaceItinerarySection(afterDay2, { kind: 'overview' }, 'Updated Bali luxury family escape.');
    expect(afterOverview).toContain('## 1. Executive Summary\nUpdated Bali luxury family escape.');
    const afterAcc = replaceItinerarySection(afterOverview, { kind: 'accommodations' }, '- Four Seasons Resort Bali at Sayan: Riverfront Villa');
    expect(afterAcc).toContain('Four Seasons Resort Bali at Sayan');
    const afterExp = replaceItinerarySection(afterAcc, { kind: 'experiences' }, '- Private helicopter transfer\n- Luxury villa stay');
    expect(afterExp).toContain('Private helicopter transfer');
    expect(validateItinerary(afterExp, 2)).toBeNull();
  });

  it('renders separate edit icons on every card when editable and none when read-only', () => {
    const editableHtml = renderToStaticMarkup(
      createElement(VisualItinerary, {
        itineraryText: cardSampleItinerary,
        destination: 'Bali',
        leadTitle: 'Enchanting Bali: A 2-Day Adventure',
        durationDays: 2,
        onSaveItinerary: async () => {},
      })
    );
    expect(editableHtml).toContain('aria-label="Edit executive summary"');
    expect(editableHtml).toContain('aria-label="Edit curated accommodations"');
    expect(editableHtml).toContain('aria-label="Edit Day 1"');
    expect(editableHtml).toContain('aria-label="Edit Day 2"');
    expect(editableHtml).toContain('aria-label="Edit featured experiences"');

    const readOnlyHtml = renderToStaticMarkup(
      createElement(VisualItinerary, {
        itineraryText: cardSampleItinerary,
        destination: 'Bali',
        leadTitle: 'Enchanting Bali: A 2-Day Adventure',
        durationDays: 2,
      })
    );
    expect(readOnlyHtml).not.toContain('aria-label="Edit Day 1"');
    expect(readOnlyHtml).not.toContain('aria-label="Edit executive summary"');
  });
});
