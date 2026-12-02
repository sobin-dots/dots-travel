import { parseItineraryDays, normalizeItineraryText } from './itinerary-content';

export type HotelTierCode = 'luxury_5star' | 'boutique_4star' | 'chalet_villa' | 'standard_3star';

export interface RevisionTripContext {
  title?: string | null;
  destination?: string | null;
  durationDays?: number | null;
  departureDate?: string | Date | null;
  returnDate?: string | Date | null;
  headcountAdults?: number | null;
  headcountChildren?: number | null;
  headcountInfants?: number | null;
  hotelTier?: string | null;
  specialRequests?: string | null;
  customerName?: string | null;
  customerEmail?: string | null;
}

export interface RevisionParameterPatch {
  title?: string;
  destination?: string;
  durationDays?: number;
  departureDate?: string; // YYYY-MM-DD
  returnDate?: string; // YYYY-MM-DD
  headcountAdults?: number;
  headcountChildren?: number;
  headcountInfants?: number;
  hotelTier?: HotelTierCode;
}

export interface ResolvedLeadRevisionUpdate {
  data: {
    title?: string;
    destination?: string;
    durationDays?: number;
    departureDate?: Date;
    returnDate?: Date;
    headcountAdults?: number;
    headcountChildren?: number;
    headcountInfants?: number;
    hotelTier?: HotelTierCode;
  };
  updatedFields: string[];
  effectiveDurationDays: number;
  effectiveDestination: string;
}

const WORD_NUMBERS: Record<string, number> = {
  zero: 0,
  no: 0,
  none: 0,
  single: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
};

const NUMBER_TOKEN_PATTERN =
  '\\d+|zero|single|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen';

const NON_DESTINATION_STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'some',
  'somewhere',
  'anywhere',
  'abroad',
  'foreign',
  'same',
  'another',
  'different',
  'new',
  'next',
  'previous',
  'original',
  'current',
  'hotel',
  'hotels',
  'resort',
  'resorts',
  'villa',
  'chalet',
  'accommodation',
  'accommodations',
  'room',
  'rooms',
  'suite',
  'luxury',
  'boutique',
  'standard',
  'budget',
  'family',
  'kid',
  'kids',
  'child',
  'children',
  'adult',
  'adults',
  'infant',
  'infants',
  'day',
  'days',
  'night',
  'nights',
  'single day',
  'date',
  'dates',
  'departure',
  'return',
  'trip',
  'tour',
  'itinerary',
  'package',
  'plan',
  'holiday',
  'vacation',
  'my plan',
  'our trip',
  'a trip',
  'the trip',
  'beachfront',
  'vegetarian',
  'vegan',
  'halal',
  'relaxed',
  'faster',
  'slower',
  'cheaper',
  'better',
  'more',
  'less',
  'include',
  'exclude',
  'breakfast',
  'lunch',
  'dinner',
  'meals',
  'transfers',
  'flight',
  'flights',
]);

const GENERIC_GEO_TOKENS = new Set([
  'india',
  'united',
  'arab',
  'emirates',
  'uae',
  'usa',
  'uk',
  'kingdom',
  'states',
  'republic',
  'island',
  'islands',
  'city',
  'coast',
  'region',
  'and',
  'the',
  'of',
  'to',
  'in',
]);

const MONTH_NAME_MAP: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

function parseNumberWordOrDigits(token?: string | null): number | undefined {
  if (!token) return undefined;
  const trimmed = token.trim().toLowerCase();
  if (/^\d+$/.test(trimmed)) return parseInt(trimmed, 10);
  if (Object.prototype.hasOwnProperty.call(WORD_NUMBERS, trimmed)) {
    return WORD_NUMBERS[trimmed];
  }
  return undefined;
}

export function toIsoDateOnly(value?: string | Date | null): string {
  if (!value) return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  }
  const str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const parsed = new Date(`${str}T00:00:00.000Z`);
    return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== str ? '' : str;
  }
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString().slice(0, 10);
}

export function computeReturnDateIsoFromDep(departureDate?: string | Date | null, durationDays?: number | null): string {
  const depIso = toIsoDateOnly(departureDate);
  if (!depIso || !durationDays || durationDays < 1) return '';
  const d = new Date(`${depIso}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + Math.max(0, Math.round(durationDays) - 1));
  return d.toISOString().slice(0, 10);
}

/**
 * Canonical hotel tier code normalizer.
 * Checks explicit enum codes, villa/chalet, then explicit star ratings (5/4/3-star)
 * BEFORE generic adjectives (luxury/boutique/standard) so phrases like
 * "4-star luxury boutique hotel" map to boutique_4star rather than luxury_5star.
 */
export function normalizeHotelTierCode(raw?: string | null): HotelTierCode | '' {
  if (!raw) return '';
  const s = String(raw).trim().toLowerCase();
  if (s === 'luxury_5star' || s === 'boutique_4star' || s === 'chalet_villa' || s === 'standard_3star') {
    return s;
  }
  if (/\b(?:villa|chalet)s?\b/i.test(s) || s.includes('வில்லா')) {
    return 'chalet_villa';
  }
  if (
    /(?:^|[\s,(/-])(?:5\s*[-]?\s*(?:star|★|\*)|five\s*[-]?\s*star)\b/i.test(s) ||
    s.includes('5 ஸ்டார்') ||
    s.includes('பைசா ஹோட்டல்')
  ) {
    return 'luxury_5star';
  }
  if (
    /(?:^|[\s,(/-])(?:4\s*[-]?\s*(?:star|★|\*)|four\s*[-]?\s*star)\b/i.test(s) ||
    s.includes('4 ஸ்டார்') ||
    s.includes('ஃபோர் ஸ்டார்')
  ) {
    return 'boutique_4star';
  }
  if (
    /(?:^|[\s,(/-])(?:3\s*[-]?\s*(?:star|★|\*)|three\s*[-]?\s*star)\b/i.test(s) ||
    s.includes('3 ஸ்டார்') ||
    s.includes('த்ரீ ஸ்டார்')
  ) {
    return 'standard_3star';
  }
  if (s.includes('luxury') || s.includes('பைசா') || s.includes('லக்ஸரி')) {
    return 'luxury_5star';
  }
  if (s.includes('boutique')) {
    return 'boutique_4star';
  }
  if (s.includes('standard') || /\bbudget\b/i.test(s)) {
    return 'standard_3star';
  }
  return '';
}

export function formatHotelTierLabel(code?: string | null): string {
  const normalized = normalizeHotelTierCode(code);
  switch (normalized) {
    case 'luxury_5star':
      return '5-star Luxury Hotel';
    case 'boutique_4star':
      return '4-star Boutique Hotel';
    case 'chalet_villa':
      return 'Private Villa & Chalet';
    case 'standard_3star':
      return '3-star Standard Hotel';
    default:
      return '';
  }
}

function cleanDestinationCandidate(raw?: string | null): string {
  if (!raw) return '';
  let cleaned = raw
    .replace(/\*\*|__/g, '')
    .replace(/^[\s:–—-]+/, '')
    .replace(/[\s,.;:!?]+$/, '')
    .replace(/^(?:the|a|an)\s+/i, '')
    .replace(/\s+(?:trip|tour|itinerary|package|holiday|vacation|destination|instead|please)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned.length < 2 || cleaned.length > 60) return '';
  if (/^\d/.test(cleaned)) return '';
  if (/\b(?:star|stars|hotel|resort|villa|chalet|adult|adults|child|children|kid|kids|infant|infants|day|days|night|nights|budget|usd|inr|rupees?)\b/i.test(cleaned)) {
    return '';
  }
  if (NON_DESTINATION_STOP_WORDS.has(cleaned.toLowerCase())) return '';
  if (normalizeHotelTierCode(cleaned)) return '';

  // Title-case all-lowercase entries while preserving intentional uppercase acronyms like UAE / USA / UK
  const smallWords = new Set(['and', 'of', 'the', 'in', 'on', 'de', 'da', 'la']);
  if (cleaned === cleaned.toLowerCase()) {
    cleaned = cleaned
      .split(' ')
      .map((word, idx) => {
        if (idx > 0 && smallWords.has(word)) return word;
        return word.charAt(0).toUpperCase() + word.slice(1);
      })
      .join(' ');
  }

  return cleaned;
}

export function isSameDestination(a?: string | null, b?: string | null): boolean {
  const norm = (s?: string | null) =>
    (s || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb) return false;
  return na === nb;
}

export function extractPrimaryDestinationTokens(destination?: string | null): string[] {
  if (!destination) return [];
  const rawTokens = destination
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 3);

  const primary = rawTokens.filter((tok) => !GENERIC_GEO_TOKENS.has(tok));
  return primary.length > 0 ? primary : rawTokens;
}

/**
 * Checks that a revised itinerary for a newly requested destination actually reflects
 * the new destination and does not retain the old destination in its Destination: header.
 */
export function itineraryReflectsDestination(
  itinerary: string,
  targetDestination: string,
  previousDestination?: string | null
): boolean {
  if (!itinerary?.trim() || !targetDestination?.trim()) return false;
  const lower = itinerary.toLowerCase();
  const targetTokens = extractPrimaryDestinationTokens(targetDestination);
  if (targetTokens.length === 0) return true;

  const mentionsTarget = targetTokens.some((token) => lower.includes(token));
  if (!mentionsTarget) return false;

  const headerMeta = extractItineraryHeaderMetadata(itinerary);
  if (headerMeta.destination) {
    const headerLower = headerMeta.destination.toLowerCase();
    const headerHasTarget = targetTokens.some((token) => headerLower.includes(token));
    if (!headerHasTarget) {
      // Header explicitly declares a different destination (e.g. still the old destination)
      return false;
    }
    if (previousDestination && !isSameDestination(targetDestination, previousDestination)) {
      const prevTokens = extractPrimaryDestinationTokens(previousDestination).filter(
        (tok) => !targetTokens.includes(tok)
      );
      if (prevTokens.length > 0 && prevTokens.every((tok) => headerLower.includes(tok)) && !headerHasTarget) {
        return false;
      }
    }
  }

  return true;
}

function parseSpokenOrIsoDate(raw: string, referenceYear?: number): string {
  const iso = raw.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso) return toIsoDateOnly(iso[1]);

  const monthKeys = Object.keys(MONTH_NAME_MAP).join('|');
  const monthFirst = raw.match(new RegExp(`\\b(${monthKeys})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:[\\s,]+(20\\d{2}))?\\b`, 'i'));
  if (monthFirst) {
    const month = MONTH_NAME_MAP[monthFirst[1].toLowerCase()];
    const day = parseInt(monthFirst[2], 10);
    const year = monthFirst[3] ? parseInt(monthFirst[3], 10) : referenceYear || new Date().getUTCFullYear();
    if (month && day >= 1 && day <= 31) {
      return toIsoDateOnly(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
    }
  }

  const dayFirst = raw.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthKeys})(?:[\\s,]+(20\\d{2}))?\\b`, 'i'));
  if (dayFirst) {
    const day = parseInt(dayFirst[1], 10);
    const month = MONTH_NAME_MAP[dayFirst[2].toLowerCase()];
    const year = dayFirst[3] ? parseInt(dayFirst[3], 10) : referenceYear || new Date().getUTCFullYear();
    if (month && day >= 1 && day <= 31) {
      return toIsoDateOnly(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
    }
  }

  return '';
}

/**
 * Deterministically extracts explicitly requested trip-parameter updates from
 * free-form AI revision notes (P2-08), prioritizing target values in "from X to Y" phrasing.
 */
export function extractRevisionChangesFromNotes(
  notes: string,
  current?: RevisionTripContext
): RevisionParameterPatch {
  const patch: RevisionParameterPatch = {};
  if (!notes || typeof notes !== 'string' || !notes.trim()) return patch;
  const text = notes.trim();

  // 1. Destination changes
  const destinationStopLookahead =
    '(?=\\s*(?:[,.;\\n]|\\b(?:for\\s+\\d|with\\s+(?:\\d|no|zero|one|two|three|four|five|six|seven|eight|nine|ten|my|our|the|a|family|kids?|children|adults?|5|4|3)|and\\s+(?:add|change|update|upgrade|downgrade|make|set|include|remove|switch|reduce|extend|keep|also|\\d+|no|zero|one|two|three|four|five|children|kids?|adults?|hotel|accommodation|duration|departure|return|dates?|5|4|3)|instead\\s+of|on\\s+\\d|starting|from\\s+\\d|in\\s+\\d|\\d+\\s*[-\\s]?(?:days?|nights?|star|adults?|children|kids?)|hotel|resort|adults?|children|kids?|days?|nights?|duration|please)\\b|$))';

  const destinationPatterns: RegExp[] = [
    // "change/switch/update/move/replace destination [name] [from X | X] to Y"
    new RegExp(
      `(?:(?:change|switch|update|move|replace|set|modify|revise|convert)\\s+)?(?:the\\s+)?(?:destination(?:\\s+name)?|location|place)\\s+(?:(?:from\\s+)?[^,.;\\n]{1,40}?\\s+)?(?:to|into|as)\\s+([A-Za-z][A-Za-z\\s&'-]{1,50}?)${destinationStopLookahead}`,
      'i'
    ),
    // "destination: Kerala" / "destination - Kerala"
    new RegExp(
      `(?:^|[\\n,;])\\s*destination(?:\\s+name)?\\s*[:=\\-–—]\\s*([A-Za-z][A-Za-z\\s&'-]{1,50}?)${destinationStopLookahead}`,
      'i'
    ),
    // "change/switch/move trip/itinerary/tour/package [from X] to Y"
    new RegExp(
      `(?:change|switch|move|convert|revise|update|replace)\\s+(?:the\\s+|this\\s+|entire\\s+|whole\\s+)?(?:trip|itinerary|tour|package|holiday|vacation|plan)\\s*(?:(?:from\\s+)?[^,.;\\n]{1,40}?\\s+)?(?:to|into)\\s+([A-Za-z][A-Za-z\\s&'-]{1,50}?)${destinationStopLookahead}`,
      'i'
    ),
    // "instead of Dubai, make it Kerala" / "switch to Kerala instead" / "regenerate for Kerala"
    new RegExp(
      `(?:switch\\s+to|move\\s+to|change\\s+to|regenerate\\s+(?:the\\s+itinerary\\s+)?for|new\\s+itinerary\\s+for|make\\s+it\\s+(?:a\\s+)?)([A-Za-z][A-Za-z\\s&'-]{1,40}?)${destinationStopLookahead}`,
      'i'
    ),
  ];

  for (const pattern of destinationPatterns) {
    const match = text.match(pattern);
    if (match?.[1]) {
      const candidate = cleanDestinationCandidate(match[1]);
      if (candidate) {
        patch.destination = candidate;
        break;
      }
    }
  }

  // 2. Duration (Days)
  // 2a. Explicit target with duration/days BEFORE "to":
  // e.g. "duration 15 to 20", "days 15 to 20", "change days to 3", "change duration from 5 days to 3", "update no of days to 7"
  const durationBeforeToMatch = text.match(
    new RegExp(
      `(?:(?:change|update|extend|reduce|shorten|make|set|increase|decrease|revise|modify)[ \\t]+)?(?:the[ \\t]+)?(?:(?:no\\.?|number)[ \\t]+of[ \\t]+|trip[ \\t]+|total[ \\t]+)?(?:duration(?:[ \\t]*\\([ \\t]*days?[ \\t]*\\))?|days?)[ \\t]*(?:(?:from[ \\t]+)?(?:${NUMBER_TOKEN_PATTERN})(?:[ \\t-]*?(?:days?|nights?))?[ \\t]+)?(?:to|into|as|=)[ \\t]*(?:a[ \\t]+)?(${NUMBER_TOKEN_PATTERN})(?:[ \\t-]*?days?)?\\b`,
      'i'
    )
  );
  if (durationBeforeToMatch) {
    const n = parseNumberWordOrDigits(durationBeforeToMatch[1]);
    if (n && n >= 1 && n <= 60) patch.durationDays = n;
  }

  // 2b. "from 5 days to 3" / "change 5 days to 3" / "5 days to 3 days" / "change to 3 days" / "make it 4 days"
  if (patch.durationDays === undefined) {
    const fromDaysToMatch =
      text.match(
        new RegExp(
          `\\b(?:from[ \\t]+)?(?:${NUMBER_TOKEN_PATTERN})[ \\t-]*days?[ \\t]+(?:to|into)[ \\t]+(?:a[ \\t]+)?(${NUMBER_TOKEN_PATTERN})(?:[ \\t-]*days?)?\\b`,
          'i'
        )
      ) ||
      text.match(
        new RegExp(
          `(?:change|update|extend|reduce|shorten|make|set|increase|decrease|revise|modify)[ \\t]+(?:the[ \\t]+|this[ \\t]+|it[ \\t]+)?(?:(?:duration|trip|itinerary|stay|package|tour|days?)[ \\t]+)?(?:to|into)[ \\t]+(?:a[ \\t]+)?(${NUMBER_TOKEN_PATTERN})[ \\t-]*days?\\b`,
          'i'
        )
      ) ||
      text.match(
        new RegExp(
          `\\bmake[ \\t]+(?:it|this|the[ \\t]+trip|the[ \\t]+itinerary)[ \\t]+(?:a[ \\t]+)?(${NUMBER_TOKEN_PATTERN})[ \\t-]*days?\\b`,
          'i'
        )
      );
    if (fromDaysToMatch) {
      const n = parseNumberWordOrDigits(fromDaysToMatch[1]);
      if (n && n >= 1 && n <= 60) patch.durationDays = n;
    }
  }

  // 2c. Travel shorthand & nights+days: "3N/4D", "4D/3N", "3 nights 4 days", "4 days 3 nights"
  if (patch.durationDays === undefined) {
    const compactND = text.match(/\b(\d{1,2})[ \t]*n[ \t/,-]*(\d{1,2})[ \t]*d\b/i);
    const compactDN = text.match(/\b(\d{1,2})[ \t]*d[ \t/,-]*(\d{1,2})[ \t]*n\b/i);
    const nightsDaysMatch = text.match(
      new RegExp(`\\b(${NUMBER_TOKEN_PATTERN})[ \\t-]*nights?[ \\t]*(?:and|,|/|[ \\t])*[ \\t]*(${NUMBER_TOKEN_PATTERN})[ \\t-]*days?\\b`, 'i')
    );
    const daysNightsMatch = text.match(
      new RegExp(`\\b(${NUMBER_TOKEN_PATTERN})[ \\t-]*days?[ \\t]*(?:and|,|/|[ \\t])*[ \\t]*(${NUMBER_TOKEN_PATTERN})[ \\t-]*nights?\\b`, 'i')
    );
    const rawDays = compactND?.[2] ?? compactDN?.[1] ?? nightsDaysMatch?.[2] ?? daysNightsMatch?.[1];
    if (rawDays) {
      const n = parseNumberWordOrDigits(rawDays);
      if (n && n >= 1 && n <= 60) patch.durationDays = n;
    }
  }

  // 2d. Relative duration adjustments: "add 2 days", "extend 2 days", "extend by 2 days", "reduce 2 days", "remove 2 days"
  if (patch.durationDays === undefined && current?.durationDays) {
    const addDaysMatch = text.match(
      new RegExp(`(?:add|extend(?:[ \\t]+by)?|increase(?:[ \\t]+by)?)[ \\t]+(${NUMBER_TOKEN_PATTERN})[ \\t]+(?:more[ \\t]+|extra[ \\t]+)?days?\\b`, 'i')
    );
    if (addDaysMatch) {
      const delta = parseNumberWordOrDigits(addDaysMatch[1]);
      if (delta && delta > 0) {
        patch.durationDays = Math.min(60, current.durationDays + delta);
      }
    } else {
      const removeDaysMatch = text.match(
        new RegExp(`(?:remove|cut|reduce(?:[ \\t]+by)?|shorten(?:[ \\t]+by)?|decrease(?:[ \\t]+by)?)[ \\t]+(${NUMBER_TOKEN_PATTERN})[ \\t]+days?\\b`, 'i')
      );
      if (removeDaysMatch) {
        const delta = parseNumberWordOrDigits(removeDaysMatch[1]);
        if (delta && delta > 0) {
          patch.durationDays = Math.max(1, current.durationDays - delta);
        }
      }
    }
  }

  // 2e. Key-value or space-separated: "days: 4", "days 4", "duration: 4", "duration 4", "duration (days): 4"
  if (patch.durationDays === undefined) {
    const durationKvMatch = text.match(
      new RegExp(
        `\\b(?:duration(?:[ \\t]*\\([ \\t]*days?[ \\t]*\\))?|(?:(?:no\\.?|number)[ \\t]+of[ \\t]+|trip[ \\t]+|total[ \\t]+)?days)[ \\t]*(?:[:=\\-–—]|[ \\t]+)[ \\t]*(${NUMBER_TOKEN_PATTERN})(?:[ \\t-]*days?)?\\b(?![ \\t]+(?:to|into)\\b)`,
        'i'
      )
    );
    if (durationKvMatch) {
      const n = parseNumberWordOrDigits(durationKvMatch[1]);
      if (n && n >= 1 && n <= 60) patch.durationDays = n;
    } else {
      const explicitDaysMatch = text.match(
        new RegExp(`(?<!\\bfrom[ \\t]+)\\b(${NUMBER_TOKEN_PATTERN})[ \\t-]*days?\\b`, 'i')
      );
      if (explicitDaysMatch) {
        const n = parseNumberWordOrDigits(explicitDaysMatch[1]);
        if (n && n >= 1 && n <= 60) patch.durationDays = n;
      } else {
        const weeksMatch = text.match(new RegExp(`\\b(${NUMBER_TOKEN_PATTERN}|a)[ \\t]+weeks?\\b`, 'i'));
        if (weeksMatch) {
          const w = weeksMatch[1].toLowerCase() === 'a' ? 1 : parseNumberWordOrDigits(weeksMatch[1]);
          if (w && w >= 1 && w <= 8) patch.durationDays = Math.min(60, w * 7);
        } else {
          const nightsOnlyMatch = text.match(
            new RegExp(`\\b(${NUMBER_TOKEN_PATTERN})[ \\t-]*nights?\\b`, 'i')
          );
          if (nightsOnlyMatch) {
            const nights = parseNumberWordOrDigits(nightsOnlyMatch[1]);
            if (nights && nights >= 1 && nights < 60) patch.durationDays = nights + 1;
          }
        }
      }
    }
  }

  // 3. Children Count
  // 3a. Target-after-"to" FIRST (handles "children 1 to 0", "children 0 to 2", "change children from 1 to 3", "change 0 children to 2")
  const childTargetMatch =
    text.match(
      new RegExp(
        `(?:(?:change|update|set|modify|make|increase|decrease)[ \\t]+)?(?:the[ \\t]+)?(?:(?:no\\.?|number)[ \\t]+of[ \\t]+)?(?:children|kids?|child)(?:[ \\t]+count)?[ \\t]*(?:(?:from[ \\t]+)?(?:${NUMBER_TOKEN_PATTERN})[ \\t]+)?(?:to|into|as|=)[ \\t]*(${NUMBER_TOKEN_PATTERN})\\b`,
        'i'
      )
    ) ||
    text.match(
      new RegExp(
        `\\b(?:from[ \\t]+)?(?:${NUMBER_TOKEN_PATTERN})[ \\t]+(?:children|kids?|child)[ \\t]+(?:to|into)[ \\t]+(${NUMBER_TOKEN_PATTERN})\\b`,
        'i'
      )
    );
  if (childTargetMatch) {
    const n = parseNumberWordOrDigits(childTargetMatch[1]);
    if (n !== undefined && n >= 0 && n <= 1000) patch.headcountChildren = n;
  }

  // 3b. Explicit zero/removal ("no children", "without kids", "remove children", "0 children")
  if (
    patch.headcountChildren === undefined &&
    /\b(?:no[ \t]+(?:children|kids)|without[ \t]+(?:children|kids)|remove[ \t]+(?:all[ \t]+)?(?:children|kids)|(?:0|zero)[ \t]+(?:children|kids|child|kid)|(?:children|kids)(?:[ \t]+count)?[ \t]*(?:is|are|=|:)[ \t]*(?:0|zero|none))\b/i.test(
      text
    )
  ) {
    patch.headcountChildren = 0;
  }

  // 3c. Relative add/remove ("add 2 children", "remove 1 child")
  if (patch.headcountChildren === undefined) {
    const addChildMatch = text.match(
      new RegExp(`\\badd[ \\t]+(${NUMBER_TOKEN_PATTERN})[ \\t]+(?:more[ \\t]+|extra[ \\t]+)?(?:children|kids?|child)\\b`, 'i')
    );
    if (addChildMatch) {
      const delta = parseNumberWordOrDigits(addChildMatch[1]);
      if (delta !== undefined && delta >= 0) {
        patch.headcountChildren = Math.min(1000, (current?.headcountChildren ?? 0) + delta);
      }
    } else {
      const removeChildMatch = text.match(
        new RegExp(`\\bremove[ \\t]+(${NUMBER_TOKEN_PATTERN})[ \\t]+(?:children|kids?|child)\\b`, 'i')
      );
      if (removeChildMatch) {
        const delta = parseNumberWordOrDigits(removeChildMatch[1]);
        if (delta !== undefined && delta >= 0) {
          patch.headcountChildren = Math.max(0, (current?.headcountChildren ?? 0) - delta);
        }
      }
    }
  }

  // 3d. Key-value or standalone "<N> children" (horizontal space only; never steals "to <N>" from another field)
  if (patch.headcountChildren === undefined) {
    const childKvMatch = text.match(
      new RegExp(`\\b(?:children|kids?)(?:[ \\t]+count)?[ \\t]*(?:[:=\\-–—]|[ \\t]+)[ \\t]*(${NUMBER_TOKEN_PATTERN})\\b(?![ \\t]+(?:to|into)\\b)`, 'i')
    );
    if (childKvMatch) {
      const n = parseNumberWordOrDigits(childKvMatch[1]);
      if (n !== undefined && n >= 0 && n <= 1000) patch.headcountChildren = n;
    } else {
      const childExplicitMatch = text.match(
        new RegExp(`(?<!\\b(?:from|to|into)[ \\t]+)\\b(${NUMBER_TOKEN_PATTERN})[ \\t]+(?:children|kids?|child)\\b`, 'i')
      );
      if (childExplicitMatch) {
        const n = parseNumberWordOrDigits(childExplicitMatch[1]);
        if (n !== undefined && n >= 0 && n <= 1000) patch.headcountChildren = n;
      }
    }
  }

  // 4. Adults Count
  // 4a. Target-after-"to" FIRST (handles "adults 3 to 5", "adults from 3 to 5", "change adults to 5", "3 adults to 5")
  const adultTargetMatch =
    text.match(
      new RegExp(
        `(?:(?:change|update|set|modify|make|increase|decrease)[ \\t]+)?(?:the[ \\t]+)?(?:(?:no\\.?|number)[ \\t]+of[ \\t]+)?adults?(?:[ \\t]+count)?[ \\t]*(?:(?:from[ \\t]+)?(?:${NUMBER_TOKEN_PATTERN})[ \\t]+)?(?:to|into|as|=)[ \\t]*(${NUMBER_TOKEN_PATTERN})\\b`,
        'i'
      )
    ) ||
    text.match(
      new RegExp(
        `\\b(?:from[ \\t]+)?(?:${NUMBER_TOKEN_PATTERN})[ \\t]+adults?[ \\t]+(?:to|into)[ \\t]+(${NUMBER_TOKEN_PATTERN})\\b`,
        'i'
      )
    );
  if (adultTargetMatch) {
    const n = parseNumberWordOrDigits(adultTargetMatch[1]);
    if (n !== undefined && n >= 1 && n <= 1000) patch.headcountAdults = n;
  }

  if (patch.headcountAdults === undefined) {
    const addAdultMatch = text.match(
      new RegExp(`\\badd[ \\t]+(${NUMBER_TOKEN_PATTERN})[ \\t]+(?:more[ \\t]+|extra[ \\t]+)?adults?\\b`, 'i')
    );
    if (addAdultMatch) {
      const delta = parseNumberWordOrDigits(addAdultMatch[1]);
      if (delta !== undefined && delta > 0) {
        patch.headcountAdults = Math.min(1000, (current?.headcountAdults ?? 0) + delta);
      }
    } else {
      const removeAdultMatch = text.match(
        new RegExp(`\\bremove[ \\t]+(${NUMBER_TOKEN_PATTERN})[ \\t]+adults?\\b`, 'i')
      );
      if (removeAdultMatch) {
        const delta = parseNumberWordOrDigits(removeAdultMatch[1]);
        if (delta !== undefined && delta > 0) {
          patch.headcountAdults = Math.max(1, (current?.headcountAdults ?? 1) - delta);
        }
      }
    }
  }

  if (patch.headcountAdults === undefined) {
    const adultKvMatch = text.match(
      new RegExp(`\\badults?(?:[ \\t]+count)?[ \\t]*(?:[:=\\-–—]|[ \\t]+)[ \\t]*(${NUMBER_TOKEN_PATTERN})\\b(?![ \\t]+(?:to|into)\\b)`, 'i')
    );
    if (adultKvMatch) {
      const n = parseNumberWordOrDigits(adultKvMatch[1]);
      if (n !== undefined && n >= 1 && n <= 1000) patch.headcountAdults = n;
    } else {
      const adultExplicitMatch = text.match(
        new RegExp(`(?<!\\b(?:from|to|into)[ \\t]+)\\b(${NUMBER_TOKEN_PATTERN})[ \\t]+adults?\\b`, 'i')
      );
      if (adultExplicitMatch) {
        const n = parseNumberWordOrDigits(adultExplicitMatch[1]);
        if (n !== undefined && n >= 1 && n <= 1000) patch.headcountAdults = n;
      }
    }
  }

  // 5. Infants Count
  const infantTargetMatch =
    text.match(
      new RegExp(
        `(?:(?:change|update|set|modify|make|increase|decrease)[ \\t]+)?(?:the[ \\t]+)?(?:(?:no\\.?|number)[ \\t]+of[ \\t]+)?(?:infants?|babies)(?:[ \\t]+count)?[ \\t]*(?:(?:from[ \\t]+)?(?:${NUMBER_TOKEN_PATTERN})[ \\t]+)?(?:to|into|as|=)[ \\t]*(${NUMBER_TOKEN_PATTERN})\\b`,
        'i'
      )
    ) ||
    text.match(
      new RegExp(
        `\\b(?:from[ \\t]+)?(?:${NUMBER_TOKEN_PATTERN})[ \\t]+(?:infants?|babies|baby)[ \\t]+(?:to|into)[ \\t]+(${NUMBER_TOKEN_PATTERN})\\b`,
        'i'
      )
    );
  if (infantTargetMatch) {
    const n = parseNumberWordOrDigits(infantTargetMatch[1]);
    if (n !== undefined && n >= 0 && n <= 1000) patch.headcountInfants = n;
  } else if (
    /\b(?:no[ \t]+(?:infants?|babies)|without[ \t]+(?:infants?|babies)|remove[ \t]+(?:all[ \t]+)?(?:infants?|babies)|(?:0|zero)[ \t]+(?:infants?|babies|baby))\b/i.test(
      text
    )
  ) {
    patch.headcountInfants = 0;
  } else {
    const infantExplicitMatch = text.match(
      new RegExp(`(?<!\\b(?:from|to|into)[ \\t]+)\\b(${NUMBER_TOKEN_PATTERN})[ \\t]+(?:infants?|babies|baby)\\b`, 'i')
    );
    if (infantExplicitMatch) {
      const n = parseNumberWordOrDigits(infantExplicitMatch[1]);
      if (n !== undefined && n >= 0 && n <= 1000) patch.headcountInfants = n;
    }
  }

  // 6. Hotel Category / Tier (check "<old> to <new>" targets BEFORE general mentions)
  const hotelTargetMatch = text.match(
    /(?:(?:upgrade|downgrade|change|switch|update|set|modify)[ \t]+)?(?:the[ \t]+)?(?:hotel(?:[ \t]+category|[ \t]+tier)?|accommodation(?:[ \t]+category|[ \t]+tier)?|stay|resort|rooms?)[ \t]*(?:(?:from[ \t]+)?[^,.;\n]{1,35}?[ \t]+)?(?:to|into|as)[ \t]+([^,.;\n]+)/i
  );
  if (hotelTargetMatch?.[1]) {
    const tier = normalizeHotelTierCode(hotelTargetMatch[1]);
    if (tier) patch.hotelTier = tier;
  }

  if (!patch.hotelTier) {
    const hotelKvMatch = text.match(
      /(?:hotel(?:[ \t]+category|[ \t]+tier)?|accommodation(?:[ \t]+category|[ \t]+tier)?)[ \t]*[:=\-–—][ \t]*([^,.;\n]+)/i
    );
    if (hotelKvMatch?.[1]) {
      const tier = normalizeHotelTierCode(hotelKvMatch[1]);
      if (tier) patch.hotelTier = tier;
    }
  }

  if (!patch.hotelTier) {
    const hotelExplicitMatch = text.match(
      /(?:\b(?:5|4|3|five|four|three)\s*[-\s]?\s*(?:star|★|\*)(?:\s+(?:luxury|boutique|standard))?(?:\s+(?:hotel|resort|accommodation|stay|property|category|tier))?|\b(?:private\s+)?(?:luxury\s+)?(?:villa|chalet)s?\b|\bluxury\s+(?:hotel|resort|accommodation|category|tier)\b|\bboutique\s+(?:hotel|resort|accommodation|category|tier)\b|\bstandard\s+(?:hotel|resort|accommodation|category|tier)\b)/i
    );
    if (hotelExplicitMatch?.[0]) {
      const tier = normalizeHotelTierCode(hotelExplicitMatch[0]);
      if (tier) patch.hotelTier = tier;
    }
  }

  // 7. Departure & Return Dates
  const refYear = (() => {
    const existingDep = toIsoDateOnly(current?.departureDate);
    return existingDep ? parseInt(existingDep.slice(0, 4), 10) : new Date().getUTCFullYear();
  })();

  const dateAtom =
    '(?:20\\d{2}-\\d{2}-\\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\s+\\d{1,2}(?:st|nd|rd|th)?(?:[\\s,]+20\\d{2})?|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*(?:[\\s,]+20\\d{2})?)';

  // Date range: e.g. "dates from 2027-03-01 to 2027-03-04", "travel dates 10 March 2027 to 14 March 2027"
  const dateRangeMatch = text.match(
    new RegExp(`(?:dates?|trip|travel|stay|from)\\s*(?:to|:|=|from)?\\s*(${dateAtom})\\s*(?:to|until|through|–|—|-)\\s*(${dateAtom})`, 'i')
  );
  if (dateRangeMatch?.[1] && dateRangeMatch?.[2]) {
    const parsedDep = parseSpokenOrIsoDate(dateRangeMatch[1], refYear);
    const parsedRet = parseSpokenOrIsoDate(dateRangeMatch[2], refYear);
    if (parsedDep && parsedRet && Date.parse(parsedRet) >= Date.parse(parsedDep)) {
      patch.departureDate = parsedDep;
      patch.returnDate = parsedRet;
    }
  }

  if (!patch.departureDate) {
    const depMatch = text.match(
      new RegExp(`(?:departure(?:\\s+date)?|start(?:ing)?(?:\\s+date)?|travel(?:\\s+date)?|check[-\\s]?in)\\s*(?:from\\s+[^,.;\\n]+?\\s+)?(?:to|on|:|=|is)?\\s*(${dateAtom})`, 'i')
    );
    if (depMatch?.[1]) {
      const parsedDep = parseSpokenOrIsoDate(depMatch[1], refYear);
      if (parsedDep) patch.departureDate = parsedDep;
    }
  }

  if (!patch.returnDate) {
    const retMatch = text.match(
      new RegExp(`(?:return(?:\\s+date)?|end(?:\\s+date)?|check[-\\s]?out)\\s*(?:from\\s+[^,.;\\n]+?\\s+)?(?:to|on|:|=|is)?\\s*(${dateAtom})`, 'i')
    );
    if (retMatch?.[1]) {
      const parsedRet = parseSpokenOrIsoDate(retMatch[1], refYear);
      if (parsedRet) patch.returnDate = parsedRet;
    }
  }

  // If both dates are present and durationDays wasn't explicitly stated, infer durationDays if valid
  const effDep = patch.departureDate || toIsoDateOnly(current?.departureDate);
  if (effDep && patch.returnDate && patch.durationDays === undefined) {
    const diff = Math.round((Date.parse(patch.returnDate) - Date.parse(effDep)) / 86400000) + 1;
    if (diff >= 1 && diff <= 60) {
      patch.durationDays = diff;
    }
  } else if (patch.departureDate && !patch.returnDate) {
    const effDur = patch.durationDays ?? current?.durationDays;
    const computedRet = computeReturnDateIsoFromDep(patch.departureDate, effDur);
    if (computedRet) patch.returnDate = computedRet;
  }

  return patch;
}

/**
 * Extracts structured metadata fields declared in the top header block of an itinerary Markdown document.
 */
export function extractItineraryHeaderMetadata(itineraryText?: string | null): RevisionParameterPatch {
  const meta: RevisionParameterPatch = {};
  if (!itineraryText || typeof itineraryText !== 'string' || !itineraryText.trim()) return meta;

  const lines = normalizeItineraryText(itineraryText).split('\n');
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line === '---') continue;

    // Stop once we enter the numbered body sections or Day 1
    if (/^#{2,6}\s+/.test(line)) {
      const heading = line.replace(/^#{2,6}\s+/, '').trim();
      if (/^(?:\d+\.\s*)?(?:day\s*1|executive summary|guest preferences|day-by-day|curated accommodations)/i.test(heading)) {
        break;
      }
    }

    if (line.startsWith('# ') && !meta.title) {
      const title = line.replace(/^#\s+/, '').replace(/\*\*|__/g, '').trim();
      if (title) meta.title = title;
      continue;
    }

    const clean = line.replace(/^[-*•]\s+/, '').replace(/\*\*|__/g, '').trim();

    if (/^destination\s*:/i.test(clean) && !meta.destination) {
      const val = clean.replace(/^destination\s*:\s*/i, '').trim();
      if (val && !/^(?:to be confirmed|tbd|tbc|n\/a|none|not specified)$/i.test(val)) {
        meta.destination = val;
      }
      continue;
    }

    if (/^duration\s*:/i.test(clean) && meta.durationDays === undefined) {
      const m = clean.match(/(\d+)\s*days?\b/i);
      if (m) {
        const d = parseInt(m[1], 10);
        if (d >= 1 && d <= 60) meta.durationDays = d;
      }
      continue;
    }

    if (/^(?:party\s+size|travellers?|travelers?|guests?)\s*:/i.test(clean)) {
      const adultsMatch = clean.match(/(\d+)\s*adults?\b/i);
      if (adultsMatch) meta.headcountAdults = parseInt(adultsMatch[1], 10);

      const childrenMatch = clean.match(/(\d+)\s*(?:children|child|kids?)\b/i);
      if (childrenMatch) meta.headcountChildren = parseInt(childrenMatch[1], 10);

      const infantsMatch = clean.match(/(\d+)\s*(?:infants?|babies|baby)\b/i);
      if (infantsMatch) meta.headcountInfants = parseInt(infantsMatch[1], 10);
      continue;
    }

    if (/^(?:accommodation(?:\s+category|\s+tier)?|hotel(?:\s+category|\s+tier|\s+plan)?)\s*:/i.test(clean) && !meta.hotelTier) {
      const val = clean.replace(/^[^:]+:\s*/, '').trim();
      const tier = normalizeHotelTierCode(val);
      if (tier) meta.hotelTier = tier;
      continue;
    }

    if (/^travel\s+dates?\s*:/i.test(clean)) {
      const isoDates = clean.match(/\b20\d{2}-\d{2}-\d{2}\b/g);
      if (isoDates?.[0]) {
        const dep = toIsoDateOnly(isoDates[0]);
        if (dep) meta.departureDate = dep;
      }
      if (isoDates?.[1]) {
        const ret = toIsoDateOnly(isoDates[1]);
        if (ret) meta.returnDate = ret;
      }
    }
  }

  return meta;
}

/**
 * Ensures the top metadata lines of the itinerary Markdown stay canonically synchronized
 * with the confirmed/revised trip parameters.
 */
export function syncItineraryHeaderWithParameters(
  itineraryText: string,
  params: RevisionTripContext
): string {
  const normalized = normalizeItineraryText(itineraryText).trim();
  if (!normalized) return normalized;

  const lines = normalized.split('\n');
  let bodyStartIdx = lines.findIndex((raw) => /^#{2,6}\s+/.test(raw.trim()));
  if (bodyStartIdx === -1) {
    // Plain heading format without ## section headers (e.g. "Day 1: ...")
    const dayIdx = lines.findIndex((raw) => /^\s*(?:#{1,6}\s*)?(?:\*\*)?day\s*1\b/i.test(raw.trim()));
    bodyStartIdx = dayIdx === -1 ? lines.length : dayIdx;
  }

  const headerLines = lines.slice(0, bodyStartIdx);
  const bodyLines = lines.slice(bodyStartIdx);

  let existingTitle = '';
  const extraHeaderLines: string[] = [];

  for (const raw of headerLines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('# ') && !existingTitle) {
      existingTitle = trimmed.replace(/^#\s+/, '').trim();
      continue;
    }
    const clean = trimmed.replace(/^[-*•]\s+/, '').replace(/\*\*|__/g, '').trim();
    if (
      /^(?:destination|duration|party\s+size|accommodation(?:\s+category|\s+tier)?|hotel(?:\s+category|\s+tier)?|travel\s+dates?)\s*:/i.test(
        clean
      )
    ) {
      continue;
    }
    extraHeaderLines.push(raw);
  }

  const title = (params.title || existingTitle || '').trim();
  const destination = (params.destination || '').trim();
  const durationDays = params.durationDays && params.durationDays >= 1 ? Math.round(params.durationDays) : undefined;
  const depIso = toIsoDateOnly(params.departureDate);
  const retIso = toIsoDateOnly(params.returnDate) || computeReturnDateIsoFromDep(depIso, durationDays);
  const tierLabel = formatHotelTierLabel(params.hotelTier);

  const partyParts: string[] = [];
  if (params.headcountAdults != null && params.headcountAdults > 0) {
    partyParts.push(`${params.headcountAdults} ${params.headcountAdults === 1 ? 'Adult' : 'Adults'}`);
  }
  if (params.headcountChildren != null && params.headcountChildren >= 0 && (params.headcountChildren > 0 || partyParts.length > 0)) {
    partyParts.push(`${params.headcountChildren} ${params.headcountChildren === 1 ? 'Child' : 'Children'}`);
  }
  if (params.headcountInfants != null && params.headcountInfants > 0) {
    partyParts.push(`${params.headcountInfants} ${params.headcountInfants === 1 ? 'Infant' : 'Infants'}`);
  }

  const rebuiltHeader: string[] = [];
  if (title) rebuiltHeader.push(`# ${title}`);
  if (destination) rebuiltHeader.push(`- Destination: ${destination}`);
  if (durationDays) {
    rebuiltHeader.push(`- Duration: ${durationDays} ${durationDays === 1 ? 'Day' : 'Days'} / ${Math.max(0, durationDays - 1)} ${durationDays - 1 === 1 ? 'Night' : 'Nights'}`);
  }
  if (partyParts.length > 0) rebuiltHeader.push(`- Party Size: ${partyParts.join(', ')}`);
  if (tierLabel) rebuiltHeader.push(`- Accommodation Category: ${tierLabel}`);
  if (depIso) rebuiltHeader.push(`- Travel Dates: ${depIso}${retIso ? ` to ${retIso}` : ''}`);
  for (const extra of extraHeaderLines) {
    rebuiltHeader.push(extra);
  }

  if (rebuiltHeader.length === 0) return normalized;
  return bodyLines.length > 0
    ? `${rebuiltHeader.join('\n')}\n\n${bodyLines.join('\n')}`
    : rebuiltHeader.join('\n');
}

/**
 * Resolves the exact Prisma Lead field updates after an AI revision by combining:
 * 1. Authoritative day count parsed from the revised itinerary (`parseItineraryDays`),
 * 2. Explicitly requested changes parsed from `notes`, and
 * 3. Canonical header metadata embedded in `revisedItinerary`.
 */
export function resolveRevisedLeadParameters(
  lead: RevisionTripContext,
  notes: string,
  revisedItinerary: string
): ResolvedLeadRevisionUpdate {
  const detectedDays = parseItineraryDays(revisedItinerary).length;
  const notesChanges = extractRevisionChangesFromNotes(notes, lead);
  const headerMeta = extractItineraryHeaderMetadata(revisedItinerary);

  const data: ResolvedLeadRevisionUpdate['data'] = {};
  const updatedFields: string[] = [];

  // 1. Duration (always synced with actual day count in the revised itinerary)
  const effectiveDurationDays =
    detectedDays >= 1 && detectedDays <= 60
      ? detectedDays
      : notesChanges.durationDays ?? lead.durationDays ?? 1;

  if (detectedDays >= 1 && detectedDays <= 60 && detectedDays !== lead.durationDays) {
    data.durationDays = detectedDays;
    updatedFields.push('durationDays');
  }

  // 2. Destination
  const notesAskedDestinationChange = Boolean(notesChanges.destination);
  const headerDestChanged = Boolean(
    headerMeta.destination && !isSameDestination(headerMeta.destination, lead.destination)
  );
  let resolvedDestination = lead.destination || '';

  if (notesAskedDestinationChange && notesChanges.destination) {
    // Prefer header destination if it reflects the same requested destination (e.g. refined casing),
    // otherwise use the explicitly requested destination from notes.
    const candidate =
      headerMeta.destination &&
      itineraryReflectsDestination(`Destination: ${headerMeta.destination}`, notesChanges.destination)
        ? headerMeta.destination
        : notesChanges.destination;
    if (!isSameDestination(candidate, lead.destination)) {
      data.destination = candidate;
      resolvedDestination = candidate;
      updatedFields.push('destination');
    }
  } else if (headerDestChanged && headerMeta.destination) {
    data.destination = headerMeta.destination;
    resolvedDestination = headerMeta.destination;
    updatedFields.push('destination');
  }

  // 3. Title (keep synchronized when destination or duration changes)
  const destinationChanged = Boolean(data.destination);
  const durationChanged = data.durationDays !== undefined;
  if (destinationChanged) {
    const oldTokens = extractPrimaryDestinationTokens(lead.destination).filter(
      (tok) => !extractPrimaryDestinationTokens(resolvedDestination).includes(tok)
    );
    const headerTitle = headerMeta.title?.trim() || '';
    const headerTitleHasOldDest =
      oldTokens.length > 0 && oldTokens.some((tok) => headerTitle.toLowerCase().includes(tok));

    if (headerTitle && !headerTitleHasOldDest) {
      data.title = /\b\d+-Day\b/i.test(headerTitle)
        ? headerTitle.replace(/\b\d+-Day\b/i, `${effectiveDurationDays}-Day`)
        : headerTitle;
    } else {
      data.title = `Bespoke ${effectiveDurationDays}-Day Journey to ${resolvedDestination}`;
    }
    updatedFields.push('title');
  } else if (durationChanged) {
    if (lead.title && /\b\d+-Day\b/i.test(lead.title)) {
      data.title = lead.title.replace(/\b\d+-Day\b/i, `${effectiveDurationDays}-Day`);
      updatedFields.push('title');
    } else if (headerMeta.title && headerMeta.title !== lead.title) {
      data.title = headerMeta.title;
      updatedFields.push('title');
    }
  }

  // 4. Headcount (Adults, Children, Infants)
  const nextAdults = notesChanges.headcountAdults ?? headerMeta.headcountAdults;
  if (nextAdults !== undefined && nextAdults >= 1 && nextAdults <= 1000 && nextAdults !== lead.headcountAdults) {
    data.headcountAdults = nextAdults;
    updatedFields.push('headcountAdults');
  }

  const nextChildren = notesChanges.headcountChildren ?? headerMeta.headcountChildren;
  if (nextChildren !== undefined && nextChildren >= 0 && nextChildren <= 1000 && nextChildren !== lead.headcountChildren) {
    data.headcountChildren = nextChildren;
    updatedFields.push('headcountChildren');
  }

  const nextInfants = notesChanges.headcountInfants ?? headerMeta.headcountInfants;
  if (nextInfants !== undefined && nextInfants >= 0 && nextInfants <= 1000 && nextInfants !== lead.headcountInfants) {
    data.headcountInfants = nextInfants;
    updatedFields.push('headcountInfants');
  }

  // 5. Hotel Category / Tier
  const currentTier = normalizeHotelTierCode(lead.hotelTier);
  const nextTier = notesChanges.hotelTier || headerMeta.hotelTier || '';
  if (nextTier && nextTier !== currentTier) {
    data.hotelTier = nextTier;
    updatedFields.push('hotelTier');
  }

  // 6. Departure Date & Return Date
  const currentDepIso = toIsoDateOnly(lead.departureDate);
  const nextDepIso = notesChanges.departureDate || headerMeta.departureDate || '';
  if (nextDepIso && nextDepIso !== currentDepIso) {
    data.departureDate = new Date(`${nextDepIso}T00:00:00.000Z`);
    updatedFields.push('departureDate');
  }

  const effectiveDepIso = nextDepIso || currentDepIso;
  const currentRetIso = toIsoDateOnly(lead.returnDate);
  if (effectiveDepIso) {
    const computedRetIso = computeReturnDateIsoFromDep(effectiveDepIso, effectiveDurationDays);
    if (computedRetIso && (computedRetIso !== currentRetIso || data.departureDate || data.durationDays)) {
      data.returnDate = new Date(`${computedRetIso}T00:00:00.000Z`);
      if (computedRetIso !== currentRetIso) {
        updatedFields.push('returnDate');
      }
    }
  } else if (notesChanges.returnDate && notesChanges.returnDate !== currentRetIso) {
    data.returnDate = new Date(`${notesChanges.returnDate}T00:00:00.000Z`);
    updatedFields.push('returnDate');
  }

  return {
    data,
    updatedFields,
    effectiveDurationDays,
    effectiveDestination: resolvedDestination,
  };
}
