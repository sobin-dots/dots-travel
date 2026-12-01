import { getTenantIntegration } from './integrations/credentials-manager';
import { db } from './db';
import { assertItineraryReady, ItineraryError, parseItineraryDays, declaredItineraryDuration, assertTripInput } from './itinerary-content';
import {
  type RevisionTripContext,
  computeReturnDateIsoFromDep,
  extractItineraryHeaderMetadata,
  extractRevisionChangesFromNotes,
  formatHotelTierLabel,
  isSameDestination,
  itineraryReflectsDestination,
  normalizeHotelTierCode,
  syncItineraryHeaderWithParameters,
  toIsoDateOnly,
} from './itinerary-revision';

export interface ItineraryResult {
  title: string;
  destination: string;
  itinerary: string;
  durationDays?: number;
  departureDate?: string;
  returnDate?: string;
  headcountAdults?: number;
  headcountChildren?: number;
  headcountInfants?: number;
  hotelTier?: string;
  specialRequests?: string;
  customerName?: string;
  customerEmail?: string;
}

interface LlmCallOptions {
  messages: Array<{ role: string; content: string }>;
  temperature?: number;
  timeoutMs?: number;
  organizationId?: string;
  required?: boolean;
  validate?: (result: any) => void;
}

interface ResolvedAiConfig {
  deepseekKey?: string;
  deepseekBaseUrl: string;
  deepseekModel: string;
  openaiKey?: string;
  openaiModel: string;
  openaiBaseUrl: string;
}

function normalizeDeepSeekChatModel(model?: string): string {
  if (!model || !model.trim()) return 'deepseek-chat';
  const m = model.trim().toLowerCase();
  if (m === 'deepseek-chat' || m === 'deepseek-reasoner') return m;
  return 'deepseek-chat';
}

function normalizeOpenAiChatModel(model?: string): string {
  if (!model || !model.trim()) return 'gpt-4o-mini';
  const m = model.trim().toLowerCase();
  // Audio transcription / TTS models cannot be used on /v1/chat/completions
  if (
    m.includes('transcribe') ||
    m.includes('whisper') ||
    m.includes('tts') ||
    m.includes('audio') ||
    m.includes('realtime')
  ) {
    return 'gpt-4o-mini';
  }
  return model.trim();
}

async function resolveTenantAiConfig(organizationId?: string): Promise<ResolvedAiConfig> {
  let deepseekKey = process.env.DEEPSEEK_API_KEY;
  let deepseekBaseUrl = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
  let deepseekModel = normalizeDeepSeekChatModel(process.env.DEEPSEEK_MODEL || 'deepseek-chat');

  let openaiBaseUrl = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  let openaiKey = process.env.OPENAI_API_KEY;
  let openaiModel = normalizeOpenAiChatModel(process.env.OPENAI_MODEL || 'gpt-4o-mini');

  if (organizationId) {
    // 1. Fetch tenant's DeepSeek BYOK integration
    const deepseekInteg = await getTenantIntegration(organizationId, 'deepseek');
    if (deepseekInteg?.credentials?.apiKey) {
      deepseekKey = deepseekInteg.credentials.apiKey;
      if (deepseekInteg.metadata?.baseUrl) {
        deepseekBaseUrl = deepseekInteg.metadata.baseUrl.replace(/\/+$/, '');
      }
      if (deepseekInteg.metadata?.model) {
        deepseekModel = normalizeDeepSeekChatModel(deepseekInteg.metadata.model);
      }
    } else {
      // If tenant hasn't configured DeepSeek, don't silently use platform key in production
      if (process.env.NODE_ENV === 'production') {
        deepseekKey = undefined;
      }
    }

    // 2. Fetch tenant's OpenAI BYOK integration
    const openaiInteg = await getTenantIntegration(organizationId, 'openai');
    if (openaiInteg?.credentials?.apiKey) {
      openaiKey = openaiInteg.credentials.apiKey;
      if (openaiInteg.metadata?.baseUrl) openaiBaseUrl = openaiInteg.metadata.baseUrl.replace(/\/+$/, '');
      const candidateModel = openaiInteg.metadata?.chatModel || openaiInteg.metadata?.model;
      if (candidateModel) {
        openaiModel = normalizeOpenAiChatModel(candidateModel);
      }
    } else {
      if (process.env.NODE_ENV === 'production') {
        openaiKey = undefined;
      }
    }
  }

  return {
    deepseekKey,
    deepseekBaseUrl,
    deepseekModel,
    openaiKey,
    openaiModel,
    openaiBaseUrl,
  };
}

/** Provider failover uses real completions only. A failed generation never becomes a blank success. */
async function callCompletion<T>(options: LlmCallOptions, json: boolean): Promise<T | null> {
  const config = await resolveTenantAiConfig(options.organizationId);
  const providers = [
    { key: config.deepseekKey, baseUrl: config.deepseekBaseUrl, model: config.deepseekModel },
    { key: config.openaiKey, baseUrl: config.openaiBaseUrl, model: config.openaiModel },
  ].filter(provider => provider.key?.trim());
  if (!providers.length && options.required) {
    throw new ItineraryError('No itinerary AI provider is configured. Add valid DeepSeek or OpenAI credentials in Settings.', 503, 'ai_not_configured');
  }
  let lastError: unknown;
  const deadline = Date.now() + (options.required ? 180000 : (options.timeoutMs ?? 35000) * providers.length);
  for (const provider of providers) {
    for (let attempt = 0; attempt < (options.required ? 2 : 1); attempt++) {
      if (Date.now() >= deadline) break;
      try {
        const response = await fetch(`${provider.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.key}` },
          signal: AbortSignal.timeout(Math.min(options.timeoutMs ?? 35000, Math.max(1, deadline - Date.now()))),
          body: JSON.stringify({
            model: provider.model,
            ...(json ? { response_format: { type: 'json_object' } } : {}),
            messages: options.messages,
            temperature: options.temperature ?? 0.5,
            ...(options.required ? { max_tokens: 8192 } : {}),
          }),
        });
        if (!response.ok) {
          const reason = response.status === 401 || response.status === 403 ? 'Check the provider credentials and model permissions in Settings.'
            : response.status === 429 ? 'Check the provider quota or rate limit, then retry.'
            : response.status === 400 ? 'Check the configured chat model and provider settings.' : 'The provider is unavailable; please retry.';
          lastError = new ItineraryError(`The itinerary AI provider returned HTTP ${response.status}. ${reason}`, 502);
          // Retry transient failures once, then try the next configured provider.
          if ((response.status === 429 || response.status >= 500) && attempt === 0) continue;
          break;
        }
        const data = await response.json();
        const choice = data.choices?.[0];
        if (choice?.finish_reason === 'length') throw new Error('AI response was truncated');
        const content = choice?.message?.content;
        if (typeof content !== 'string' || !content.trim()) throw new Error('AI response was empty');
        const result = json ? JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, '')) : content.trim();
        options.validate?.(result);
        return result as T;
      } catch (error) {
        lastError = error;
        if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)) break;
      }
    }
  }
  if (options.required) {
    throw new ItineraryError(
      lastError instanceof ItineraryError ? lastError.message
        : 'The AI provider could not produce a complete itinerary. Check provider credentials, availability and quota, then retry. Your previous itinerary has been preserved.',
      502, 'itinerary_generation_failed'
    );
  }
  return null;
}

async function callLlmJson<T>(options: LlmCallOptions): Promise<T | null> {
  return callCompletion<T>(options, true);
}

async function callLlmText(options: LlmCallOptions): Promise<string | null> {
  return callCompletion<string>(options, false);
}

export interface TripParameters {
  destination?: string;
  departureDate?: string;
  returnDate?: string;
  durationDays?: number;
  headcountAdults?: number;
  headcountChildren?: number;
  headcountInfants?: number;
  targetBudget?: number;
  hotelTier?: string; // luxury_5star | boutique_4star | chalet_villa | standard_3star
  specialRequests?: string;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
}

function computeReturnDateIso(departureDate?: string, durationDays?: number): string {
  return computeReturnDateIsoFromDep(departureDate, durationDays);
}

const MONTH_ALIASES: Array<{ month: number; patterns: string[] }> = [
  { month: 1, patterns: ['january', 'jan', 'ஜனவரி', 'ஜான்வரி', 'ஜன'] },
  { month: 2, patterns: ['february', 'feb', 'பிப்ரவரி', 'பெப்ரவரி', 'பிப்'] },
  { month: 3, patterns: ['march', 'மார்ச்', 'மார்ச்சு'] },
  { month: 4, patterns: ['april', 'ஏப்ரல்', 'ஏப்பரல்'] },
  { month: 5, patterns: ['may', 'மே'] },
  { month: 6, patterns: ['june', 'ஜூன்', 'சூன்'] },
  { month: 7, patterns: ['july', 'ஜூலை', 'சூலை'] },
  { month: 8, patterns: ['august', 'ஆகஸ்ட்', 'ஆகஸ்டு'] },
  { month: 9, patterns: ['september', 'செப்டம்பர்', 'செப்டெம்பர்'] },
  { month: 10, patterns: ['october', 'அக்டோபர்', 'ஒக்டோபர்'] },
  { month: 11, patterns: ['november', 'நவம்பர்', 'நவம்பேர்'] },
  { month: 12, patterns: ['december', 'டிசம்பர்', 'டிசெம்பர்'] },
];

/**
 * Extracts a spoken email address from raw call transcription text.
 * Matches standard email addresses as well as spoken forms:
 * e.g. "gokilakarnan2003 at gmail.com", "user at example dot com"
 */
export function extractEmailFromTranscript(transcriptText: string): string | null {
  if (!transcriptText) return null;

  // 1. Direct standard email match: user@domain.com
  const directMatch = transcriptText.match(/\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,10})\b/);
  if (directMatch) {
    return directMatch[1].toLowerCase().replace(/\.+$/, '');
  }

  // 2. Spoken email pattern with common TLD: "something at domain dot com" or "something at domain.com"
  const spokenWithDot = transcriptText.match(
    /\b([a-zA-Z0-9._%+-]{2,40})\s*(?:@|\bat\b)\s*([a-zA-Z0-9-]+)\s*(?:\.|\bdot\b)\s*(com|in|org|net|co|io|ai|edu|gov|me|info)\b/i
  );
  if (spokenWithDot) {
    const user = spokenWithDot[1].trim().toLowerCase();
    const domain = spokenWithDot[2].trim().toLowerCase();
    const tld = spokenWithDot[3].trim().toLowerCase();
    return `${user}@${domain}.${tld}`;
  }

  // 3. Spoken email with explicit dot and word boundary
  const spokenGeneral = transcriptText.match(
    /\b([a-zA-Z0-9._%+-]{2,40})\s*(?:@|\bat\b)\s*([a-zA-Z0-9-]+)\.(com|in|org|net|co|io|ai|[a-z]{2,8})\b/i
  );
  if (spokenGeneral) {
    const user = spokenGeneral[1].trim().toLowerCase();
    const domain = spokenGeneral[2].trim().toLowerCase();
    const tld = spokenGeneral[3].trim().toLowerCase();
    return `${user}@${domain}.${tld}`;
  }

  return null;
}

function resolveSpokenDateFromTranscript(transcript: string, referenceDate?: Date | string): string {
  const ref = referenceDate ? new Date(referenceDate) : new Date();
  const baseDate = isNaN(ref.getTime()) ? new Date() : ref;

  // 1. Explicit YYYY-MM-DD
  const isoMatch = transcript.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];

  const lower = transcript.toLowerCase();

  // 3. Spoken Month + Day (+ optional Year) or Day + Month (+ optional Year) in English or Tamil
  for (const { month, patterns } of MONTH_ALIASES) {
    for (const pat of patterns) {
      const isAscii = /^[a-z]+$/i.test(pat);
      // For ASCII tokens, use word boundaries to avoid false positives (e.g. "dec" matching inside "decisions")
      const patRegexStr = isAscii ? `\\b${pat}\\b` : pat;

      // e.g. "டிசம்பர் 20", "December 20, 2026", "டிசம்பர் 20ஆம் தேதி"
      const monthFirstRegex = new RegExp(
        `(?:${patRegexStr})\\s*(\\d{1,2})(?!\\d)(?:st|nd|rd|th|ஆம்)?(?:[\\s,]+(20\\d{2}))?`,
        'i'
      );
      const m1 = transcript.match(monthFirstRegex);
      if (m1) {
        const day = parseInt(m1[1], 10);
        if (day >= 1 && day <= 31) {
          let year = m1[2] ? parseInt(m1[2], 10) : baseDate.getUTCFullYear();
          const candidate = new Date(Date.UTC(year, month - 1, day));
          if (!m1[2] && candidate.getTime() + 86400000 < baseDate.getTime()) {
            year += 1;
          }
          return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
      }

      // e.g. "28 டிசம்பர் 2026", "20th December"
      const dayFirstRegex = new RegExp(
        `(?<!\\d)(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?\\s+(?:${patRegexStr})(?:[\\s,]+(20\\d{2}))?`,
        'i'
      );
      const m2 = transcript.match(dayFirstRegex);
      if (m2) {
        const day = parseInt(m2[1], 10);
        if (day >= 1 && day <= 31) {
          let year = m2[2] ? parseInt(m2[2], 10) : baseDate.getUTCFullYear();
          const candidate = new Date(Date.UTC(year, month - 1, day));
          if (!m2[2] && candidate.getTime() + 86400000 < baseDate.getTime()) {
            year += 1;
          }
          return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
      }
    }
  }

  // 5. Relative weekday (e.g. "coming Sunday", "next Sunday", "சண்டே", "ஞாயிற்றுக்கிழமை")
  const weekdayMap: Array<{ dayOfWeek: number; tokens: string[] }> = [
    { dayOfWeek: 0, tokens: ['sunday', 'சண்டே', 'ஞாயிறு', 'ஞாயிற்றுக்கிழமை'] },
    { dayOfWeek: 1, tokens: ['monday', 'மண்டே', 'திங்கள்', 'திங்கட்கிழமை'] },
    { dayOfWeek: 2, tokens: ['tuesday', 'டியூஸ்டே', 'செவ்வாய்'] },
    { dayOfWeek: 3, tokens: ['wednesday', 'வெட்னஸ்டே', 'புதன்'] },
    { dayOfWeek: 4, tokens: ['thursday', 'தர்ஸ்டே', 'வியாழன்'] },
    { dayOfWeek: 5, tokens: ['friday', 'ஃபிரைடே', 'வெள்ளி'] },
    { dayOfWeek: 6, tokens: ['saturday', 'சாட்டர்டே', 'சனி', 'சனிக்கிழமை'] },
  ];
  for (const { dayOfWeek, tokens } of weekdayMap) {
    if (tokens.some((tok) => lower.includes(tok))) {
      const currentDow = baseDate.getUTCDay();
      let daysAhead = (dayOfWeek - currentDow + 7) % 7;
      if (daysAhead === 0) daysAhead = 7;
      const target = new Date(baseDate.getTime());
      target.setUTCDate(target.getUTCDate() + daysAhead);
      return target.toISOString().split('T')[0];
    }
  }

  return '';
}

function parseTamilOrEnglishNumber(wordOrDigits?: string): number | undefined {
  if (!wordOrDigits) return undefined;
  const trimmed = wordOrDigits.trim().toLowerCase();
  if (/^\d+$/.test(trimmed)) return parseInt(trimmed, 10);
  const wordMap: Record<string, number> = {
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
    ஒரு: 1,
    ஒன்னு: 1,
    ஒன்று: 1,
    இரண்டு: 2,
    ரெண்டு: 2,
    மூன்று: 3,
    மூணு: 3,
    நான்கு: 4,
    நாலு: 4,
    ஐந்து: 5,
    அஞ்சு: 5,
    ஆறு: 6,
    ஏழு: 7,
    எட்டு: 8,
    ஒன்பது: 9,
    பத்து: 10,
  };
  return wordMap[trimmed];
}

export async function extractTripParametersFromTranscript(
  transcriptText: string,
  contactInfo?: {
    name?: string;
    phone?: string;
    email?: string;
    company?: string;
    referenceDate?: Date | string;
  },
  organizationId?: string
): Promise<TripParameters> {
  const cleanContactName =
    contactInfo?.name &&
    contactInfo.name.toLowerCase() !== 'valued client' &&
    contactInfo.name.toLowerCase() !== 'customer' &&
    contactInfo.name.toLowerCase() !== 'guest'
      ? contactInfo.name
      : '';

  if (!transcriptText || !transcriptText.trim()) {
    return {
      destination: '',
      departureDate: '',
      returnDate: '',
      durationDays: undefined,
      headcountAdults: undefined,
      headcountChildren: undefined,
      headcountInfants: undefined,
      targetBudget: undefined,
      hotelTier: '',
      specialRequests: '',
      customerName: cleanContactName,
      customerEmail: contactInfo?.email || '',
      customerPhone: contactInfo?.phone || '',
    };
  }

  const refDateObj = contactInfo?.referenceDate ? new Date(contactInfo.referenceDate) : new Date();
  const referenceDateIso = (isNaN(refDateObj.getTime()) ? new Date() : refDateObj).toISOString().split('T')[0];
  const spokenEmail = extractEmailFromTranscript(transcriptText);

  // Strict transcript-only extractor supporting both English and Tamil/phonetic transcripts
  const extractStrictlyFromTranscript = (): TripParameters => {
    const text = transcriptText.toLowerCase();

    // 1. Destination (clean English)
    let destination = '';
    if (text.includes('singapore') || text.includes('sentosa') || text.includes('சிங்கப்பூர்') || text.includes('சிங்கபூர்') || text.includes('சென்டோசா')) {
      destination = 'Singapore';
    }
    if (
      text.includes('malaysia') ||
      text.includes('kuala lumpur') ||
      text.includes('langkawi') ||
      text.includes('genting') ||
      text.includes('மலேசியா') ||
      text.includes('மலேஷியா') ||
      text.includes('மலேசிய') ||
      text.includes('கோலாலம்பூர்') ||
      text.includes('லங்காவி') ||
      text.includes('ஜெண்டிங்') ||
      text.includes('மலேயா')
    ) {
      destination = destination ? 'Malaysia and Singapore' : 'Malaysia';
    }
    if (!destination) {
    if (text.includes('maldives') || text.includes('மால்தீவ்ஸ்') || text.includes('மாலத்தீவு') || text.includes('மாலத்தீவுகள்')) {
      destination = 'Maldives';
    } else if (
      text.includes('dubai') ||
      text.includes('uae') ||
      text.includes('united arab emirates') ||
      text.includes('துபை') ||
      text.includes('துபாய்') ||
      text.includes('அபுதாபி')
    ) {
      destination = text.includes('dubai') || text.includes('துபை') || text.includes('துபாய்') ? 'Dubai, United Arab Emirates' : 'United Arab Emirates';
    } else if (
      text.includes('rome') ||
      text.includes('italy') ||
      text.includes('amalfi') ||
      text.includes('florence') ||
      text.includes('venice') ||
      text.includes('ரோம்') ||
      text.includes('இத்தாலி')
    ) {
      destination = 'Italy';
    } else if (text.includes('europe') || text.includes('யூரோப்') || text.includes('ஐரோப்பா')) {
      destination = 'Europe';
    } else if (text.includes('paris') || text.includes('france') || text.includes('பாரிஸ்') || text.includes('பிரான்ஸ்')) {
      destination = text.includes('paris') || text.includes('பாரிஸ்') ? 'Paris, France' : 'France';
    } else if (
      text.includes('swiss') ||
      text.includes('alps') ||
      text.includes('switzerland') ||
      text.includes('zurich') ||
      text.includes('zermatt') ||
      text.includes('சுவிட்சர்லாந்து') ||
      text.includes('சுவிஸர்லாந்து') ||
      text.includes('சுவிஸ்')
    ) {
      destination = 'Switzerland';
    } else if (text.includes('bali') || text.includes('indonesia') || text.includes('ubud') || text.includes('பாலி') || text.includes('இந்தோனேஷியா')) {
      destination = text.includes('bali') || text.includes('பாலி') ? 'Bali, Indonesia' : 'Indonesia';
    } else if (
      text.includes('thailand') ||
      text.includes('phuket') ||
      text.includes('bangkok') ||
      text.includes('krabi') ||
      text.includes('pattaya') ||
      text.includes('தாய்லாந்து') ||
      text.includes('தாய்லாண்டு') ||
      text.includes('பூகெட்') ||
      text.includes('பாங்காக்') ||
      text.includes('பட்டாயா')
    ) {
      destination = 'Thailand';
    } else if (
      text.includes('sri lanka') ||
      text.includes('colombo') ||
      text.includes('இலங்கை') ||
      text.includes('ஸ்ரீலங்கா')
    ) {
      destination = 'Sri Lanka';
    } else if (
      text.includes('vietnam') ||
      text.includes('hanoi') ||
      text.includes('da nang') ||
      text.includes('halong') ||
      text.includes('வியட்நாம்')
    ) {
      destination = 'Vietnam';
    } else if (
      text.includes('tokyo') ||
      text.includes('kyoto') ||
      text.includes('japan') ||
      text.includes('டோக்கியோ') ||
      text.includes('ஜப்பான்')
    ) {
      destination = 'Japan';
    } else if (
      text.includes('london') ||
      text.includes('uk') ||
      text.includes('england') ||
      text.includes('லண்டன்') ||
      text.includes('இங்கிலாந்து')
    ) {
      destination = text.includes('london') || text.includes('லண்டன்') ? 'London, United Kingdom' : 'United Kingdom';
    } else if (
      text.includes('kerala') ||
      text.includes('munnar') ||
      text.includes('alleppey') ||
      text.includes('கேரளா') ||
      text.includes('மூணாறு')
    ) {
      destination = 'Kerala, India';
    } else if (text.includes('kashmir') || text.includes('srinagar') || text.includes('gulmarg') || text.includes('காஷ்மீர்')) {
      destination = 'Kashmir, India';
    } else if (text.includes('goa') || text.includes('கோவா')) {
      destination = 'Goa, India';
    } else if (text.includes('andaman') || text.includes('அந்தமான்')) {
      destination = 'Andaman Islands, India';
    } else if (text.includes('manali') || text.includes('shimla') || text.includes('மனாலி') || text.includes('சிம்லா')) {
      destination = text.includes('manali') || text.includes('மனாலி') ? 'Manali, India' : 'Shimla, India';
    } else if (text.includes('ooty') || text.includes('kodaikanal') || text.includes('ஊட்டி') || text.includes('கொடைக்கானல்')) {
      destination = text.includes('ooty') || text.includes('ஊட்டி') ? 'Ooty, India' : 'Kodaikanal, India';
    } else if (
      text.includes('greece') ||
      text.includes('santorini') ||
      text.includes('athens') ||
      text.includes('mykonos') ||
      text.includes('கிரீஸ்')
    ) {
      destination = 'Greece';
    } else if (text.includes('new york') || text.includes('nyc') || text.includes('நியூயார்க்')) {
      destination = 'New York City, USA';
    } else if (
      text.includes('new zealand') ||
      text.includes('newzealand') ||
      text.includes('auckland') ||
      text.includes('queenstown') ||
      text.includes('christchurch') ||
      text.includes('rotorua') ||
      text.includes('wellington') ||
      text.includes('நியூசிலாந்து') ||
      text.includes('நியூசிலாந்த்')
    ) {
      destination = 'New Zealand';
    } else if (
      text.includes('australia') ||
      text.includes('sydney') ||
      text.includes('melbourne') ||
      text.includes('brisbane') ||
      text.includes('gold coast') ||
      text.includes('perth') ||
      text.includes('ஆஸ்திரேலியா')
    ) {
      destination = 'Australia';
    } else if (text.includes('mauritius') || text.includes('மொரிஷியஸ்')) {
      destination = 'Mauritius';
    } else if (text.includes('seychelles') || text.includes('சீஷெல்ஸ்')) {
      destination = 'Seychelles';
    } else if (text.includes('fiji') || text.includes('பிஜி')) {
      destination = 'Fiji';
    } else if (text.includes('turkey') || text.includes('istanbul') || text.includes('cappadocia') || text.includes('துருக்கி')) {
      destination = 'Turkey';
    } else if (text.includes('egypt') || text.includes('cairo') || text.includes('எகிப்து')) {
      destination = 'Egypt';
    } else if (text.includes('south africa') || text.includes('cape town') || text.includes('தென் ஆப்பிரிக்கா')) {
      destination = 'South Africa';
    } else if (text.includes('georgia') || text.includes('tbilisi') || text.includes('azerbaijan') || text.includes('baku') || text.includes('ஜார்ஜியா')) {
      destination = text.includes('azerbaijan') || text.includes('baku') ? 'Azerbaijan' : 'Georgia';
    } else if (text.includes('canada') || text.includes('toronto') || text.includes('vancouver') || text.includes('கனடா')) {
      destination = 'Canada';
    }

    }
    // Generic travel destination phrasing regex if destination is still unset
    if (!destination) {
      const genericDestMatch = transcriptText.match(
        /(?:planning\s+for\s+(?:a\s+)?trip\s+to|trip\s+to|travel\s+to|tour\s+(?:to|package\s+for|plan\s+for)?|holiday\s+(?:to|in)|vacation\s+(?:to|in)|visit(?:ing)?\s+to|places\s+in)\s+([A-Z][a-zA-Z\s]{2,30}?)(?=[.,\n\r]|(?:\s+and\s+)|\s+to\s+visit|\s+for|\s+with|\s+in\s+two|\s+where|\s+like|$)/i
      );
      if (genericDestMatch && genericDestMatch[1]) {
        const candidate = genericDestMatch[1].trim();
        const stopWords = ['some', 'somewhere', 'abroad', 'foreign', 'any', 'my plan', 'our trip', 'a trip', 'the trip'];
        if (!stopWords.includes(candidate.toLowerCase()) && candidate.length >= 3) {
          destination = candidate
            .split(/\s+/)
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
            .join(' ');
        }
      }
    }

    // 2. Duration (Days)
    let durationDays: number | undefined = undefined;
    // Check "<X> nights <Y> days" / "<X> நைட்ஸ் <Y> டேஸ்" first so we pick the days count
    const nightsDaysMatch = transcriptText.match(
      /(\d+|ஒரு|இரண்டு|ரெண்டு|மூன்று|மூணு|நான்கு|நாலு|ஐந்து|அஞ்சு|ஆறு|ஏழு|எட்டு|ஒன்பது|பத்து)\s*(?:நைட்ஸ்|nights?|இரவு)\s*(?:,|\s)*(\d+|ஒரு|இரண்டு|ரெண்டு|மூன்று|மூணு|நான்கு|நாலு|ஐந்து|அஞ்சு|ஆறு|ஏழு|எட்டு|ஒன்பது|பத்து)\s*(?:டேஸ்|days?|நாட்கள்|நாள்)/i
    );
    if (nightsDaysMatch) {
      const parsedDays = parseTamilOrEnglishNumber(nightsDaysMatch[2]);
      if (parsedDays) durationDays = Math.max(1, Math.min(60, parsedDays));
    }
    if (!durationDays) {
      const daysMatch = transcriptText.match(
        /(\d+|ஒரு|இரண்டு|ரெண்டு|மூன்று|மூணு|நான்கு|நாலு|ஐந்து|அஞ்சு|ஆறு|ஏழு|எட்டு|ஒன்பது|பத்து)\s*(?:டேஸ்|days?|நாட்கள்|நாள்)/i
      );
      if (daysMatch) {
        const parsedDays = parseTamilOrEnglishNumber(daysMatch[1]);
        if (parsedDays) durationDays = Math.max(1, Math.min(60, parsedDays));
      }
    }
    if (!durationDays) {
      const nightsOnlyMatch = transcriptText.match(
        /(\d+|ஒரு|இரண்டு|ரெண்டு|மூன்று|மூணு|நான்கு|நாலு|ஐந்து|அஞ்சு|ஆறு|ஏழு|எட்டு|ஒன்பது|பத்து)\s*(?:நைட்ஸ்|nights?|இரவு)/i
      );
      if (nightsOnlyMatch) {
        const parsedNights = parseTamilOrEnglishNumber(nightsOnlyMatch[1]);
        if (parsedNights) durationDays = Math.max(1, Math.min(60, parsedNights + 1));
      } else if (text.includes('a week') || text.includes('one week') || text.includes('ஒரு வாரம்')) {
        durationDays = 7;

      }
    }
    // 3. Departure Date & Return Date
    const departureDate = resolveSpokenDateFromTranscript(transcriptText, contactInfo?.referenceDate);
    const returnDate = computeReturnDateIso(departureDate, durationDays);

    // 4. Headcount (Adults, Children, Infants)
    let headcountAdults: number | undefined = undefined;
    let headcountChildren: number | undefined = undefined;
    let headcountInfants: number | undefined = undefined;

    // Check Tamil/English "myself and wife" ("நானும், வைப்பும்" / "நானும் என் மனைவியும்" / "my wife and i")
    if (
      text.includes('நானும், வைப்பும்') ||
      text.includes('நான், வைஃப்பும்') ||
      text.includes('நானும் வைப்பும்') ||
      text.includes('நானும் என் மனைவியும்') ||
      text.includes('my wife and i') ||
      text.includes('my husband and i')
    ) {
      headcountAdults = 2;
    }

    // Explicit adults match in English or Tamil ("இரண்டு அடல்ஸ்", "2 adults", "6 பீபுள்", "ஐந்து பேர்")
    const adultTokenMatch = transcriptText.match(
      /(\d+|ஒரு|இரண்டு|ரெண்டு|மூன்று|மூணு|நான்கு|நாலு|ஐந்து|அஞ்சு|ஆறு|ஏழு|எட்டு|ஒன்பது|பத்து)\s*(?:அடல்ஸ்|அடல்ட்ஸ்|அடல்ட்|adults?|guests?|passengers?)/i
    );
    if (adultTokenMatch) {
      const n = parseTamilOrEnglishNumber(adultTokenMatch[1]);
      if (n) headcountAdults = Math.max(1, Math.min(50, n));
    }

    // Explicit children match in English or Tamil ("ரெண்டு கிட்ஸும்", "ஒரு சைல்டு", "2 kids")
    const childTokenMatch = transcriptText.match(
      /(\d+|ஒரு|இரண்டு|ரெண்டு|மூன்று|மூணு|நான்கு|நாலு|ஐந்து|அஞ்சு|ஆறு)\s*(?:கிட்ஸும்|கிட்ஸ்|கிட்|சைல்டு|சைல்ட்|குழந்தைகள்|குழந்தை|kids?|children|child)/i
    );
    if (childTokenMatch) {
      const n = parseTamilOrEnglishNumber(childTokenMatch[1]);
      if (n != null) headcountChildren = Math.max(0, Math.min(20, n));
    }

    // Explicit infants match
    const infantTokenMatch = transcriptText.match(
      /(\d+|ஒரு|இரண்டு|ரெண்டு)\s*(?:இன்ஃபன்ட்|கைக்குழந்தை|infants?|babies|baby)/i
    );
    if (infantTokenMatch) {
      const n = parseTamilOrEnglishNumber(infantTokenMatch[1]);
      if (n != null) headcountInfants = Math.max(0, Math.min(10, n));
    }

    // Total people/group count when adults wasn't explicitly separated
    if (headcountAdults === undefined) {
      const peopleMatch = transcriptText.match(
        /(\d+|ஒரு|இரண்டு|ரெண்டு|மூன்று|மூணு|நான்கு|நாலு|ஐந்து|அஞ்சு|ஆறு|ஏழு|எட்டு|ஒன்பது|பத்து)\s*(?:பீபுள்|பேர்|மெம்பர்ஸ்|people|persons?|pax|members?)/i
      );
      if (peopleMatch) {
        const total = parseTamilOrEnglishNumber(peopleMatch[1]);
        if (total) {
          headcountAdults = Math.max(1, Math.min(50, total));
        }
      } else if (text.includes('couple') || text.includes('two of us')) {
        headcountAdults = 2;
      } else if (text.includes('solo') || text.includes('single traveller') || text.includes('just me')) {
        headcountAdults = 1;
      }
    }

    // 5. Budget
    let targetBudget: number | undefined = undefined;

    // A. Word-based Lakhs: e.g. "one lakh", "two lakhs", "1 lakh", "1.5 lakh", "ஒன்று லாக்"
    const wordLakhMatch = transcriptText.match(
      /(?:budget\s+(?:is|of|around|about|வந்து)?\s*)?(?:₹|rs\.?|inr|\$)?\s*(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|ஒரு|ஒன்று|இரண்டு|ரெண்டு|மூன்று|மூணு|நான்கு|நாலு|ஐந்து|அஞ்சு)\s*(?:lakhs?|lakh|lacs?|lac|லாக்|லட்சம்)/i
    );
    if (wordLakhMatch) {
      const numPart = wordLakhMatch[1].toLowerCase();
      const parsedNum = parseTamilOrEnglishNumber(numPart);
      const multiplier = parsedNum != null ? parsedNum : (!isNaN(parseFloat(numPart)) ? parseFloat(numPart) : 1);
      targetBudget = Math.round(multiplier * 100000);
    }

    // B. Word-based Thousands: e.g. "fifty thousand", "50 thousand", "50k"
    if (!targetBudget) {
      const wordThousandMatch = transcriptText.match(
        /(?:budget\s+(?:is|of|around|about|வந்து)?\s*)?(?:₹|rs\.?|inr|\$)?\s*(\d+|fifty|sixty|seventy|eighty|ninety|twenty|thirty|forty)\s*(?:thousand|k|ஆயிரம்)/i
      );
      if (wordThousandMatch) {
        const thousandMap: Record<string, number> = {
          twenty: 20000,
          thirty: 30000,
          forty: 40000,
          fifty: 50000,
          sixty: 60000,
          seventy: 70000,
          eighty: 80000,
          ninety: 90000,
        };
        const raw = wordThousandMatch[1].toLowerCase();
        if (thousandMap[raw]) {
          targetBudget = thousandMap[raw];
        } else if (/^\d+$/.test(raw)) {
          targetBudget = parseInt(raw, 10) * 1000;
        }
      }
    }

    // C. Range Lakh: "75 to 1 லாக்"
    if (!targetBudget) {
      const rangeLakhMatch = transcriptText.match(/(\d+)\s*(?:to|டூ|-)\s*(\d+)\s*(?:லாக்|லட்சம்|lakhs?|lakh)/i);
      if (rangeLakhMatch) {
        const high = parseInt(rangeLakhMatch[2], 10);
        if (high > 0 && high < 100) targetBudget = high * 100000;
      }
    }

    // D. Digits budget: "₹50,000", "50000 rupees"
    if (!targetBudget) {
      const budgetMatch =
        transcriptText.match(
          /(?:₹|rs\.?|inr|\$)?\s*(\d{1,3}(?:,\d{2,3})+|\d+)\s*(?:dollars?|usd|inr|rupees?|ரூபீஸ்|ரூபாய்|lakhs?|lakh|லாக்|லட்சம்|budget|\$|₹)/i
        ) ||
        transcriptText.match(
          /(?:budget|பட்ஜெட்|around|under|maximum)\s*(?:வந்து|of)?\s*(?:₹|rs\.?|inr|\$)?\s*(\d[\d,]*)(?:\s*(?:k|lakh|லாக்|லட்சம்|ரூபீஸ்|ரூபாய்))?/i
        );
      if (budgetMatch) {
        const bStr = budgetMatch[1].replace(/,/g, '');
        let bVal = parseInt(bStr, 10);
        const fullMatch = budgetMatch[0].toLowerCase();
        if ((fullMatch.includes('lakh') || fullMatch.includes('லாக்') || fullMatch.includes('லட்சம்')) && bVal < 1000) {
          bVal *= 100000;
        } else if (fullMatch.includes('k') && bVal < 1000) {
          bVal *= 1000;
        }
        if (bVal >= 500 && bVal <= 50000000) targetBudget = bVal;
      }
    }

    // 6. Hotel Tier
    let hotelTier = '';
    const hasBoth3And4Star =
      (text.includes('3 star') || text.includes('3 ஸ்டார்')) &&
      (text.includes('4 star') || text.includes('4 ஸ்டார்')) &&
      (text.includes('இரண்டு') || text.includes('ரெண்டு') || text.includes('both') || text.includes('ஆப்சன்'));

    if (text.includes('chalet') || text.includes('villa') || text.includes('வில்லா')) {
      hotelTier = 'chalet_villa';
    } else if (
      text.includes('5 star') ||
      text.includes('5-star') ||
      text.includes('five star') ||
      text.includes('5 ஸ்டார்') ||
      text.includes('பைசா ஹோட்டல்') ||
      text.includes('luxury') ||
      text.includes('லக்ஸரி')
    ) {
      hotelTier = 'luxury_5star';
    } else if (hasBoth3And4Star) {
      hotelTier = 'standard_3star'; // Default to standard 3-star when comparing 3-star & 4-star options
    } else if (
      text.includes('boutique') ||
      text.includes('4 star') ||
      text.includes('4-star') ||
      text.includes('four star') ||
      text.includes('4 ஸ்டார்') ||
      text.includes('ஃபோர் ஸ்டார்')
    ) {
      hotelTier = 'boutique_4star';
    } else if (
      text.includes('standard') ||
      text.includes('3 star') ||
      text.includes('3-star') ||
      text.includes('three star') ||
      text.includes('3 ஸ்டார்') ||
      text.includes('த்ரீ ஸ்டார்')
    ) {
      hotelTier = 'standard_3star';
    }

    // 7. Special Requests & Inclusions (clean English)
    const reqParts: string[] = [];

    // Famous places / attractions to visit
    if (text.includes('famous places') || text.includes('places to visit') || text.includes('places where we are')) {
      reqParts.push(destination ? `Requested itinerary covering famous places to visit in ${destination}` : 'Requested itinerary covering famous sightseeing places');
    }

    // Flights
    if (text.includes('five flights') || text.includes('5 flights')) {
      reqParts.push('Planning for 5 flights');
    }

    // Turnaround time / timeline
    if (text.includes('two hours') || text.includes('2 hours')) {
      reqParts.push('Itinerary details requested via email within 2 hours');
    }

    // Festival / Holidays
    if (text.includes('பொங்கல்') || text.includes('pongal')) {
      reqParts.push('Pongal travel period mentioned; confirm exact dates');
    } else if (text.includes('தீபாவளி') || text.includes('diwali')) {
      reqParts.push('Travel planned during Diwali holidays');
    }

    // Departure flight cities
    const depCities: string[] = [];
    if (text.includes('சென்னை') || text.includes('chennai') || text.includes('மெட்ராஸ்')) depCities.push('Chennai');
    if (text.includes('ரவாண்டரம்') || text.includes('திரிவேந்திரம்') || text.includes('trivandrum') || text.includes('திருவனந்தபுரம்')) depCities.push('Trivandrum');
    if (text.includes('மதுரை') || text.includes('madurai')) depCities.push('Madurai');
    if (text.includes('கொச்சி') || text.includes('cochin') || text.includes('kochi')) depCities.push('Kochi');
    if (text.includes('பெங்களூர்') || text.includes('bangalore') || text.includes('bengaluru')) depCities.push('Bangalore');
    if (depCities.length > 0) {
      reqParts.push(`Flight options requested from ${depCities.join(' & ')}`);
    }

    // Room sharing / occupancy
    if (text.includes('ட்ரிபில்') || text.includes('triple') || (text.includes('ஒரு ரூம்') && text.includes('மூன்று')) || (text.includes('ஒரே ரூம்') && text.includes('மூன்று'))) {
      reqParts.push('Triple occupancy room requested (single room for 3 adults)');
    }

    // Both 3-star and 4-star options
    if (hasBoth3And4Star) {
      reqParts.push('Provide quotes for both 3-Star and 4-Star hotel options to discuss with family');
    }

    // Thrilling rides / theme parks / resort
    if (text.includes('திரில்லிங்') || text.includes('ரைட்ஸ்') || text.includes('rides') || text.includes('resort') || text.includes('ரஸாட்')) {
      reqParts.push('Resort or attraction preferences discussed; confirm the requested experiences');
    }

    // Land package & pricing breakdown
    if (text.includes('லான்ட் பாக்கேஜ்') || text.includes('land package')) {
      reqParts.push('Land package requested; confirm airfare scope');
    }

    // Budget
    if (targetBudget) {
      const bFormatted =
        targetBudget >= 100000
          ? `₹${targetBudget.toLocaleString('en-IN')} (${targetBudget / 100000} Lakh)`
          : `₹${targetBudget.toLocaleString('en-IN')}`;
      reqParts.push(`Budget: ${bFormatted}`);
    }

    // Meals & Amenities
    if (text.includes('பிரேக்ஃபாஸ்ட்') || text.includes('breakfast')) {
      if (text.includes('டின்னர்') || text.includes('dinner')) {
        reqParts.push('Breakfast and dinner included');
      } else {
        reqParts.push('Daily breakfast included');
      }
    } else if (text.includes('ஃபுட்') || text.includes('சாப்பாடு') || text.includes('food')) {
      reqParts.push('Meal preferences discussed; confirm included meals');
    }

    // Transfers & Driver
    if (text.includes('தனியா கேப்') || text.includes('private cab') || (text.includes('சைட்சீயிங்') && text.includes('கேப்'))) {
      reqParts.push('Private sightseeing cab');
    }
    if ((text.includes('தமிழ்') || text.includes('tamil')) && (text.includes('டிரைவர்') || text.includes('driver') || text.includes('கைடு') || text.includes('guide'))) {
      reqParts.push('Tamil-speaking driver/guide');
    }
    if (text.includes('ஃபேமிலி') || text.includes('family hotel')) {
      reqParts.push('Family-friendly hotel');
    }
    if (text.includes('vegetarian') || text.includes('vegan') || text.includes('halal') || text.includes('kosher')) {
      reqParts.push('Dietary preference noted in call');
    }
    if (text.includes('anniversary') || text.includes('honeymoon') || text.includes('birthday')) {
      reqParts.push('Special occasion mentioned; confirm requested arrangements');
    }

    // 8. Spoken Customer Email & Name
    let extractedName = '';
    const nameMatch = transcriptText.match(
      /(?:my\s+name\s+is|i\s+am|this\s+is)\s+([A-Z][a-zA-Z]{2,25})(?:\s+[A-Z][a-zA-Z]{1,25})?(?=[.,;\s]|$)/i
    );
    if (nameMatch && nameMatch[1]) {
      const candidate = nameMatch[1].trim();
      const stopWords = new Set(['calling', 'looking', 'planning', 'interested', 'travelling', 'traveling', 'going', 'from', 'ljd', 'holidays', 'operator']);
      if (!stopWords.has(candidate.toLowerCase())) {
        extractedName = candidate.charAt(0).toUpperCase() + candidate.slice(1);
      }
    }

    // An email address does not establish a person's name.
    const resolvedName = extractedName || cleanContactName || '';

    const resolvedEmail = spokenEmail || contactInfo?.email || '';

    return {
      destination,
      departureDate,
      returnDate,
      durationDays,
      headcountAdults,
      headcountChildren,
      headcountInfants,
      targetBudget,
      hotelTier,
      specialRequests: reqParts.join(', '),
      customerName: resolvedName,
      customerEmail: resolvedEmail,
      customerPhone: contactInfo?.phone || '',
    };
  };

  const strictFallback = extractStrictlyFromTranscript();

  const messages = [
    {
      role: 'system',
      content: `You are an elite multilingual travel concierge assistant. Extract structured travel inquiry parameters ONLY if they are explicitly mentioned or clearly implied in the customer call transcript.
The transcript may be in Tamil, Tanglish (English words written phonetically in Tamil script such as "சிங்கப்பூர்" = Singapore, "மால்தீவ்ஸ்" = Maldives, "துபை" = Dubai, "யூரோப்" = Europe, "ரோம்" = Rome, "3 நைட்ஸ் 4 டேஸ்" = 4 days, "10 டேஸ்" = 10 days, "நானும் வைப்பும் ரெண்டு கிட்ஸும்" = 2 adults and 2 children, "இரண்டு அடல்ஸ் ஒரு சைல்டு" = 2 adults and 1 child, "6 பீபுள்" / "ஐந்து பேர்" = 6 / 5 adults, "4 ஸ்டார்" = boutique_4star, "பைசா ஹோட்டல்" / "5 ஸ்டார்" = luxury_5star, "50,000 ரூபீஸ்" / "75 to 1 லாக்" = budget), Hindi, or English.

CRITICAL RULES:
1. Translate ALL extracted text fields ("destination", "specialRequests", "customerName") into clean, natural English.
2. Do NOT invent, guess, or provide default values for any field not mentioned in the transcript. If a parameter is not mentioned at all, return null for that key. Do NOT guess or hallucinate a departure date. If no travel month or date is explicitly mentioned by the caller, return null for "departureDate".
3. Reference Call Date: ${referenceDateIso}.
   - If the caller mentions a partial or relative travel date (e.g. "December 20", "டிசம்பர் 20", "28 டிசம்பர் 2026", "coming Sunday"), resolve it relative to ${referenceDateIso} into "YYYY-MM-DD" for "departureDate".
   - If the caller mentions "Pongal holidays" / "பொங்கல்" / "ஜான்வரி பொங்கல்" (Tamil harvest festival), Pongal is always January 14th! Resolve to the upcoming January 14 (e.g. 2027-01-14).
   - If both "departureDate" and "durationDays" are known, calculate "returnDate" in "YYYY-MM-DD" (departureDate + durationDays - 1).
4. Distinguish the CUSTOMER's name from the travel agency staff/agent's name (for example, if the agent says "Hi, this is LJD Holidays", "LJD Holidays" is the agency). Only put the customer's name in "customerName".
5. If the caller provides or spells out an email address (e.g. "gokilakarnan2003 at gmail.com"), extract it as a valid email in "customerEmail".
6. If the caller mentions a budget in words like "one lakh", "two lakhs", "50 thousand", convert it to the numeric integer value in "targetBudget" (e.g. 100000, 200000, 50000).
7. Map "hotelTier" strictly to one of: ["luxury_5star", "boutique_4star", "chalet_villa", "standard_3star"] if hotel category/star rating is mentioned, otherwise null.
8. In "specialRequests", summarize all mentioned preferences, highlights, attractions, turnaround time (e.g. within 2 hours), and stated budget in clean English.

Return a strictly valid JSON object with these keys:
- "destination": Clean English destination city/country if mentioned, otherwise null
- "departureDate": Target departure date in YYYY-MM-DD format if mentioned, otherwise null
- "returnDate": Target return date in YYYY-MM-DD format if mentioned or calculable from departureDate + durationDays, otherwise null
- "durationDays": Trip duration in integer days if mentioned (e.g. "3 nights 4 days" -> 4), otherwise null
- "headcountAdults": Number of adults (integer) if mentioned, otherwise null
- "headcountChildren": Number of children (integer) if mentioned, otherwise null
- "headcountInfants": Number of infants (integer) if mentioned, otherwise null
- "targetBudget": Approximate total budget as a number if stated, otherwise null
- "hotelTier": One of ["luxury_5star", "boutique_4star", "chalet_villa", "standard_3star"] if mentioned, otherwise null
- "specialRequests": Clean English summary of special requests, inclusions, meals, cab, guide, and budget if mentioned, otherwise null
- "customerName": Clean English customer name if mentioned, otherwise null
- "customerEmail": Clean customer email address if mentioned, otherwise null`,
    },
    {
      role: 'user',
      content: `Call Reference Date: ${referenceDateIso}
Known Contact Name: ${cleanContactName || 'Unknown'}
Transcript:
${transcriptText}

Extract the mentioned trip parameters into JSON (with all text values translated to English).`,
    },
  ];

  try {
    const result = await callLlmJson<TripParameters>({
      messages,
      temperature: 0.1,
      timeoutMs: 20000,
      organizationId,
    });

    if (result) {
      const destination = (result.destination ? String(result.destination).trim() : '') || strictFallback.destination || '';
      const departureDate =
        (result.departureDate && /^\d{4}-\d{2}-\d{2}$/.test(String(result.departureDate).trim())
          ? String(result.departureDate).trim()
          : '') ||
        strictFallback.departureDate ||
        '';
      const durationDays =
        result.durationDays != null && Number(result.durationDays) > 0
          ? Number(result.durationDays)
          : strictFallback.durationDays;
      const returnDate =
        (result.returnDate && /^\d{4}-\d{2}-\d{2}$/.test(String(result.returnDate).trim())
          ? String(result.returnDate).trim()
          : '') ||
        computeReturnDateIso(departureDate, durationDays) ||
        strictFallback.returnDate ||
        '';
      const headcountAdults =
        result.headcountAdults != null && Number(result.headcountAdults) > 0
          ? Number(result.headcountAdults)
          : strictFallback.headcountAdults;
      const headcountChildren =
        result.headcountChildren != null && Number(result.headcountChildren) >= 0
          ? Number(result.headcountChildren)
          : strictFallback.headcountChildren;
      const headcountInfants =
        result.headcountInfants != null && Number(result.headcountInfants) >= 0
          ? Number(result.headcountInfants)
          : strictFallback.headcountInfants;
      const targetBudget =
        result.targetBudget != null && Number(result.targetBudget) > 0
          ? Number(result.targetBudget)
          : strictFallback.targetBudget;
      const hotelTier = normalizeHotelTierCode(result.hotelTier) || strictFallback.hotelTier || '';
      let specialRequests =
        (result.specialRequests ? String(result.specialRequests).trim() : '') ||
        strictFallback.specialRequests ||
        '';
      if (targetBudget && !specialRequests.toLowerCase().includes('budget')) {
        specialRequests += (specialRequests ? '; ' : '') + `Budget: ₹${targetBudget.toLocaleString('en-IN')}`;
      }
      const customerEmail =
        (result.customerEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(result.customerEmail).trim())
          ? String(result.customerEmail).trim()
          : '') ||
        strictFallback.customerEmail ||
        contactInfo?.email ||
        '';
      const customerName =
        (spokenEmail && spokenEmail !== contactInfo?.email && strictFallback.customerName
          ? strictFallback.customerName
          : '') ||
        (result.customerName &&
        result.customerName.toLowerCase() !== 'unknown' &&
        result.customerName.toLowerCase() !== 'valued client'
          ? String(result.customerName).trim()
          : '') ||
        strictFallback.customerName ||
        cleanContactName ||
        '';

      return {
        destination,
        departureDate,
        returnDate,
        durationDays,
        headcountAdults,
        headcountChildren,
        headcountInfants,
        targetBudget,
        hotelTier,
        specialRequests,
        customerName,
        customerEmail,
        customerPhone: contactInfo?.phone || '',
      };
    }
  } catch (err: any) {
    console.warn('Parameter extraction LLM failed, using strict transcript extraction:', err?.message || err);
  }

  return strictFallback;
}

export interface FormattedRulesContext {
  promptText: string;
  ruleCount: number;
  rules: Array<{
    id: string;
    title: string;
    category: string;
    priority: number;
    rulePrompt: string;
    condition?: string | null;
  }>;
}

/**
 * Loads active itinerary preparation rules for the tenant organization from the database,
 * evaluates applicable conditions against trip parameters, and formats them as strict LLM context.
 */
export async function getActiveItineraryRulesForOrg(
  organizationId?: string,
  params?: TripParameters
): Promise<FormattedRulesContext> {
  if (!organizationId) {
    return { promptText: '', ruleCount: 0, rules: [] };
  }

  try {
    const rules = await db.itineraryRule.findMany({
      where: {
        organizationId,
        isActive: true,
      },
      orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
    });

    if (!rules || rules.length === 0) {
      return { promptText: '', ruleCount: 0, rules: [] };
    }

    // Filter rules based on condition if specified
    const applicableRules = rules.filter((r) => {
      if (!r.condition || r.condition.trim().toLowerCase() === 'all') return true;
      const cond = r.condition.toLowerCase();

      // Check condition keywords against trip params
      if (cond.includes('children') || cond.includes('family') || cond.includes('kids')) {
        return (params?.headcountChildren ?? 0) > 0 || (params?.headcountInfants ?? 0) > 0;
      }
      if (cond.includes('luxury') || cond.includes('5star') || cond.includes('5-star')) {
        return params?.hotelTier === 'luxury_5star' || params?.hotelTier === 'chalet_villa';
      }
      if (cond.includes('budget') || cond.includes('standard')) {
        return params?.hotelTier === 'standard_3star' || (params?.targetBudget ? params.targetBudget < 3000 : false);
      }
      if (cond.startsWith('destination:')) {
        const destTarget = cond.replace('destination:', '').trim();
        return (params?.destination || '').toLowerCase().includes(destTarget);
      }

      return true;
    });

    if (applicableRules.length === 0) {
      return { promptText: '', ruleCount: 0, rules: [] };
    }

    const lines = applicableRules.map((r, i) => {
      const priorityLabel = r.priority >= 3 ? 'STRICT / MANDATORY' : r.priority === 2 ? 'HIGH PRIORITY' : 'STANDARD';
      const condLabel = r.condition && r.condition !== 'all' ? ` [Applies when: ${r.condition}]` : '';
      return `${i + 1}. [${r.title.toUpperCase()}] (Category: ${r.category.toUpperCase()} | Priority: ${priorityLabel}${condLabel}):\n   Rule Directive: ${r.rulePrompt}`;
    });

    const promptText = `### MANDATORY AGENCY ITINERARY PREPARATION RULES:
The travel agency has established ${applicableRules.length} mandatory operational rule(s) that you MUST strictly abide by when synthesizing this itinerary:

${lines.join('\n\n')}

CRITICAL INSTRUCTION: You MUST incorporate all the active rules above into the final schedule, pacing, accommodation descriptions, dining recommendations, and quotation scope. Do not violate any of the specified rules under any circumstances.`;

    return {
      promptText,
      ruleCount: applicableRules.length,
      rules: applicableRules,
    };
  } catch (err: any) {
    throw new ItineraryError('Agency itinerary rules could not be loaded. Please retry without changing the saved itinerary.', 503, 'itinerary_rules_unavailable');
  }
}

export async function generateItineraryFromTranscript(
  transcriptText: string,
  contactInfo?: { name?: string; phone?: string; company?: string; email?: string; referenceDate?: Date | string },
  organizationId?: string,
  customParams?: TripParameters
): Promise<ItineraryResult> {
  // Extract strictly from transcript (no fallback defaults) and merge with user-supplied customParams
  const extracted = transcriptText?.trim()
    ? await extractTripParametersFromTranscript(transcriptText, contactInfo, organizationId)
    : {};

  const destination = customParams?.destination?.trim() || extracted.destination?.trim() || '';
  const duration = customParams?.durationDays ?? extracted.durationDays;
  const adults = customParams?.headcountAdults ?? extracted.headcountAdults;
  const children = customParams?.headcountChildren ?? extracted.headcountChildren;
  const infants = customParams?.headcountInfants ?? extracted.headcountInfants;
  const budgetVal = customParams?.targetBudget ?? extracted.targetBudget;
  const budget = budgetVal ? `₹${Number(budgetVal).toLocaleString('en-IN')}` : '';
  const hotelTier = customParams?.hotelTier?.trim() || extracted.hotelTier?.trim() || '';
  const departureDate = customParams?.departureDate?.trim() || extracted.departureDate?.trim() || '';
  const returnDate = customParams?.returnDate?.trim() || computeReturnDateIso(departureDate, duration) || extracted.returnDate || '';
  assertTripInput({ destination, durationDays: duration, departureDate, returnDate, headcountAdults: adults, headcountChildren: children, headcountInfants: infants, targetBudget: budgetVal });
  const specialRequests = customParams?.specialRequests?.trim() || extracted.specialRequests?.trim() || '';
  const customerName =
    (customParams?.customerName && customParams.customerName !== 'Valued Client' ? customParams.customerName.trim() : '') ||
    (contactInfo?.name && contactInfo.name !== 'Valued Client' ? contactInfo.name.trim() : '') ||
    extracted.customerName?.trim() ||
    '';
  const customerEmail = customParams?.customerEmail?.trim() || contactInfo?.email?.trim() || extracted.customerEmail?.trim() || '';

  // 1. Fetch organization's active itinerary preparation rules from Settings
  const rulesContext = await getActiveItineraryRulesForOrg(organizationId, {
    ...extracted,
    ...customParams,
    destination: destination || undefined,
    durationDays: duration,
    headcountAdults: adults,
    headcountChildren: children,
    hotelTier: hotelTier || undefined,
  });

  if (!destination || !duration || !Number.isInteger(duration) || duration < 1 || duration > 60) {
    throw new ItineraryError('Confirm a destination and a duration between 1 and 60 days before generating the itinerary.', 400, 'missing_trip_parameters');
  }

  const messages = [
    {
      role: 'system',
      content:
        `You are an elite FIT travel proposal specialist. Analyze the customer conversation transcript, confirmed travel parameters, and the travel agency's strict itinerary preparation rules, and generate a comprehensive, destination-specific FIT travel proposal.${
          rulesContext.ruleCount > 0 ? `\n\n${rulesContext.promptText}` : ''
        }\n\nCRITICAL REQUIREMENT — NO STATIC, FALLBACK, OR PLACEHOLDER DATA:
- Never output "None", "None.", "Not applicable", "To be confirmed", "TBD", "TBC", "(to be confirmed)", or "to be decided".
- Every day programme, accommodation, inclusion, exclusion, and preference must be 100% dynamic and tailored to the guest's actual destination (${destination || 'as stated in transcript'}), duration (${duration ? `${duration} days` : 'as stated in transcript'}), and transcript.
- Do NOT use USD currency or include estimated budget disclaimers before supplier quotation; always use INR (₹) if currency is referenced, and use clean bullet points (- ...) instead of pipe tables (| ... |) for lists.
- Use confirmed inputs as authoritative. Cover every requested destination, including intercity or cross-border travel when relevant.

Return a strictly valid JSON object with the following keys:
- "title": A compelling title for the itinerary
- "destination": The target destination
- "itinerary": The complete Markdown travel proposal following this exact structure:
  1. "# <Title>" with key details (only include fields that are confirmed; omit lines for unknown fields — never write "Guest: Guest" or "Travel Dates: To be confirmed"):
     - Destination: <Destination>
     - Duration: <Duration in Days & Nights>
     - Party Size: <Party Size>
     - Accommodation Category: <Tier>
${customerName ? `     - Guest: ${customerName}\n` : ''}${departureDate ? `     - Travel Dates: ${departureDate}${returnDate ? ` to ${returnDate}` : ''}\n` : ''}  2. "## 1. Executive Summary" (Overview paragraph + structured Trip Overview bullets: Destination, Duration, Hotel plan, Meal plan, Transfers, Flights, Pace)
  3. "## 2. Guest Preferences" with "### Recorded requirements" capturing the guest's authentic trip goals, interests, preferences, and dietary/logistical needs stated in the transcript. Do NOT create generic doubts or a "To confirm before booking" questionnaire section.
  4. "## 3. Day-by-Day Journey Itinerary" with "### Day 1: <Title>" through the final day. Each day MUST include a comprehensive, data-rich, and vividly detailed programme (about 160-260 words per day) structured with practical time segments:
     - Morning: (e.g. 09:00 AM private pickup, primary sightseeing, architectural & cultural highlights, scenic vantage points, photo stops)
     - Afternoon: (e.g. authentic culinary & dining recommendations with cuisine highlights, immersive guided touring or leisure, family-friendly considerations)
     - Evening: (e.g. sunset spots, curated dinner venue recommendations, evening entertainment, night illuminations or relaxed waterfront strolls)
     Explain the sequence of visits, vehicle logistics (private chauffeured AC vehicle, estimated transit times), entry tickets included, and tailored touches for the traveling party. Arrival/departure days may be shorter but must describe actual logistics. Do not pad with generic repeated sentences. Follow each day with:
     Overnight: <Specific city and proposed luxury hotel/resort name matching the tier, without '(to be confirmed)' tags> (omit on final departure day)
     Meals: <Exact meal inclusions: Breakfast, Lunch, Dinner>
     Transfers: <Transfer type, private vehicle specification>
     Included experience: <Specific attraction, tour, admission tickets, or safari included on this day — NEVER 'None'>
     Notes: <Operational guidance, dress codes, recommended footwear, camera tips>
  5. "## 4. Curated Accommodations" (Provide a detailed, itemized breakdown with concrete luxury property names for the destination: Hotel category, Stay duration & locations, Room category & bed configurations suitable for the guest count, Meal plan, Proposed luxury hotel/resort names — never write 'To be confirmed')
  6. "## 5. Package Includes" (comprehensive numbered list of 10-15 exact included services matching the daily itinerary: luxury accommodation, private airport transfers, dedicated private AC vehicle for all tours, specific destination excursions such as desert safari with BBQ dinner or harbor cruises, entry passes to all featured attractions, all specified meals, guide services, and taxes)
  7. "## 6. Package Excludes" (clear, professional numbered list of excluded items: international airfare, visa fees, personal expenses, travel insurance, unmentioned meals/beverages)
  8. "## 7. Before Travel" (clean, comprehensive bullet list of essential pre-departure checklist items, travel etiquette, weather expectations, and currency advice — never a pipe table)
  (Do NOT include a Sample Quotation section in the itinerary before supplier quotation)`,
    },
    {
      role: 'user',
      content: `Customer Name: ${customerName || '(Not provided)'}
Phone: ${contactInfo?.phone || customParams?.customerPhone || '(Not provided)'}
Email: ${customerEmail || '(Not provided)'}

Confirmed Trip Parameters:
- Target Destination: ${destination || 'Extract from transcript'}
- Duration: ${duration ? `${duration} Days / ${Math.max(0, duration - 1)} Nights` : 'Extract from transcript'}
- Departure Date: ${departureDate || 'Not specified'}
- Return Date: ${returnDate || 'Not specified'}
- Party Size: ${adults != null ? `${adults} Adults` : 'Not specified'}${children != null ? `, ${children} Children` : ''}${infants != null ? `, ${infants} Infants` : ''}
- Target Budget: ${budget || 'Not specified'}
- Preferred Hotel Tier: ${hotelTier || 'Not specified'}
- Special Requests & Inclusions: ${specialRequests || 'Standard premium bespoke inclusions according to destination'}
${rulesContext.promptText ? `\nEnforced Agency Preparation Rules (${rulesContext.ruleCount} active):\n${rulesContext.promptText}\n` : ''}
Verbatim Call Transcript:
${transcriptText || '(No call transcript available)'}

Synthesize the travel proposal adhering strictly to the confirmed parameters and all active agency itinerary preparation rules. Return the JSON object with "title", "destination", and "itinerary".`,
    },
  ];

  const result = await callLlmJson<{ title?: string; destination?: string; itinerary?: string }>({
    messages,
    temperature: 0.6,
    timeoutMs: 90000,
    organizationId,
    required: true,
    validate: value => assertItineraryReady(value?.itinerary, duration, 160),
  });

  if (result?.itinerary) {
    const finalItinerary = result.itinerary;
    const resolvedDestination = destination;
    const resolvedTitle =
      (typeof result.title === 'string' ? result.title.trim().replace(/\b\d+-Day\b/gi, `${duration}-Day`) : '') ||
      (resolvedDestination
        ? duration
          ? `Bespoke ${duration}-Day Journey to ${resolvedDestination}`
          : `${resolvedDestination} Itinerary`
        : '');
    const effectiveDuration = duration;

    return {
      title: resolvedTitle,
      destination: resolvedDestination,
      itinerary: finalItinerary,
      durationDays: effectiveDuration,
      departureDate: departureDate || undefined,
      returnDate: returnDate || undefined,
      headcountAdults: adults,
      headcountChildren: children,
      headcountInfants: infants,
      hotelTier: hotelTier || undefined,
      specialRequests: specialRequests || undefined,
      customerName: customerName || undefined,
      customerEmail: customerEmail || undefined,
    };
  }

  throw new ItineraryError('The AI returned no complete itinerary. Please retry.', 502, 'itinerary_generation_failed');
}

interface RevisedItineraryJson {
  title?: string;
  destination?: string;
  durationDays?: number | null;
  departureDate?: string | null;
  returnDate?: string | null;
  headcountAdults?: number | null;
  headcountChildren?: number | null;
  headcountInfants?: number | null;
  hotelTier?: string | null;
  itinerary?: string;
}

export async function reviseItineraryWithDeepSeek(
  currentItinerary: string,
  correctionNotes: string,
  organizationId?: string,
  expectedDays?: number | null,
  leadContext?: RevisionTripContext
): Promise<string> {
  if (!currentItinerary?.trim()) throw new ItineraryError('Generate an itinerary before requesting a revision.');

  const headerBaseline = extractItineraryHeaderMetadata(currentItinerary);
  const currentDaysCount = parseItineraryDays(currentItinerary).length;
  const baseline: RevisionTripContext = {
    title: leadContext?.title ?? headerBaseline.title ?? undefined,
    destination: leadContext?.destination ?? headerBaseline.destination ?? undefined,
    durationDays: leadContext?.durationDays ?? headerBaseline.durationDays ?? (currentDaysCount || undefined),
    departureDate: leadContext?.departureDate ?? headerBaseline.departureDate ?? undefined,
    returnDate: leadContext?.returnDate ?? headerBaseline.returnDate ?? undefined,
    headcountAdults: leadContext?.headcountAdults ?? headerBaseline.headcountAdults ?? undefined,
    headcountChildren: leadContext?.headcountChildren ?? headerBaseline.headcountChildren ?? undefined,
    headcountInfants: leadContext?.headcountInfants ?? headerBaseline.headcountInfants ?? undefined,
    hotelTier: leadContext?.hotelTier ?? headerBaseline.hotelTier ?? undefined,
    specialRequests: leadContext?.specialRequests ?? undefined,
    customerName: leadContext?.customerName ?? undefined,
    customerEmail: leadContext?.customerEmail ?? undefined,
  };

  const notesChanges = extractRevisionChangesFromNotes(correctionNotes, baseline);
  const currentDestination = (baseline.destination || '').trim();
  const requestedDestination = (notesChanges.destination || '').trim();
  const isDestinationChange = Boolean(
    requestedDestination && (!currentDestination || !isSameDestination(requestedDestination, currentDestination))
  );

  const effectiveDestination = requestedDestination || currentDestination;
  const effectiveDuration =
    expectedDays ?? notesChanges.durationDays ?? baseline.durationDays ?? (currentDaysCount || undefined);
  const isDurationChange = Boolean(
    effectiveDuration != null &&
      baseline.durationDays != null &&
      effectiveDuration !== baseline.durationDays
  );
  const effectiveAdults = notesChanges.headcountAdults ?? baseline.headcountAdults ?? undefined;
  const effectiveChildren = notesChanges.headcountChildren ?? baseline.headcountChildren ?? undefined;
  const effectiveInfants = notesChanges.headcountInfants ?? baseline.headcountInfants ?? undefined;
  const effectiveHotelTier = notesChanges.hotelTier || normalizeHotelTierCode(baseline.hotelTier) || '';
  const effectiveDepartureDate = notesChanges.departureDate || toIsoDateOnly(baseline.departureDate);
  const effectiveReturnDate =
    notesChanges.returnDate ||
    computeReturnDateIsoFromDep(effectiveDepartureDate, effectiveDuration) ||
    toIsoDateOnly(baseline.returnDate);

  const rulesContext = await getActiveItineraryRulesForOrg(organizationId, {
    destination: effectiveDestination || undefined,
    durationDays: effectiveDuration,
    headcountAdults: effectiveAdults,
    headcountChildren: effectiveChildren,
    headcountInfants: effectiveInfants,
    hotelTier: effectiveHotelTier || undefined,
  });

  const requestedUpdatesSummary: string[] = [];
  if (isDestinationChange) {
    requestedUpdatesSummary.push(
      `Destination: ${currentDestination || 'Unspecified'} -> ${requestedDestination} (FULL DESTINATION REGENERATION REQUIRED)`
    );
  }
  if (notesChanges.durationDays != null && notesChanges.durationDays !== baseline.durationDays) {
    requestedUpdatesSummary.push(`Duration: ${baseline.durationDays ?? 'Unspecified'} -> ${notesChanges.durationDays} Days`);
  }
  if (notesChanges.departureDate && notesChanges.departureDate !== toIsoDateOnly(baseline.departureDate)) {
    requestedUpdatesSummary.push(`Departure Date: ${notesChanges.departureDate}`);
  }
  if (notesChanges.returnDate && notesChanges.returnDate !== toIsoDateOnly(baseline.returnDate)) {
    requestedUpdatesSummary.push(`Return Date: ${notesChanges.returnDate}`);
  }
  if (notesChanges.headcountAdults != null && notesChanges.headcountAdults !== baseline.headcountAdults) {
    requestedUpdatesSummary.push(`Adults: ${notesChanges.headcountAdults}`);
  }
  if (notesChanges.headcountChildren != null && notesChanges.headcountChildren !== baseline.headcountChildren) {
    requestedUpdatesSummary.push(`Children: ${notesChanges.headcountChildren}`);
  }
  if (notesChanges.headcountInfants != null && notesChanges.headcountInfants !== baseline.headcountInfants) {
    requestedUpdatesSummary.push(`Infants: ${notesChanges.headcountInfants}`);
  }
  if (notesChanges.hotelTier && notesChanges.hotelTier !== normalizeHotelTierCode(baseline.hotelTier)) {
    requestedUpdatesSummary.push(`Hotel Category: ${formatHotelTierLabel(notesChanges.hotelTier)} (${notesChanges.hotelTier})`);
  }

  const partySummary =
    effectiveAdults != null
      ? `${effectiveAdults} Adults${effectiveChildren != null ? `, ${effectiveChildren} Children` : ''}${effectiveInfants ? `, ${effectiveInfants} Infants` : ''}`
      : 'Not specified';

  const dayLengthGuidance =
    effectiveDuration && effectiveDuration >= 12
      ? `90-140 words per day (concise yet rich, so all ${effectiveDuration} days fit completely without truncation)`
      : '160-260 words per day';

  const systemPrompt = `You are an expert FIT travel concierge. Apply the user's requested corrections and parameter updates while strictly obeying the agency's itinerary preparation rules.${
    rulesContext.ruleCount > 0 ? `\n\n${rulesContext.promptText}` : ''
  }

CRITICAL BEHAVIOR RULES:
1. DESTINATION CHANGE = FULL REGENERATION:
   - Whenever the user requests changing the destination (for example, changing to Kerala or any other place), you MUST completely regenerate the ENTIRE itinerary from scratch for the new destination.
   - Update "# <Title>", "- Destination:", Executive Summary, Guest Preferences, EVERY Day 1..N heading and Morning/Afternoon/Evening programme, Overnight hotels, Meals, Transfers, Included experiences, Notes, Curated Accommodations, Package Includes, Package Excludes, and Before Travel checklist for the new destination.
   - NEVER retain any cities, landmarks, hotels, airports, transfers, excursions, currencies, or visa notes from the previous destination.
   - Preserve non-destination trip parameters (duration, travel dates, party size, hotel category, pace/dietary preferences) unless also modified in the request.
2. PARAMETER UPDATES (SAME DESTINATION):
   - Whenever duration, travel dates, adults/children/infants count, or hotel category changes, update the top metadata block, Executive Summary, Curated Accommodations (concrete property names matching the requested hotel tier and room configuration for the updated party size), and relevant daily activities (e.g., family/kid-friendly pacing and attractions when children are present).
   - Keep every untouched trip parameter strictly equal to its current value.
3. NO STATIC, FALLBACK, OR PLACEHOLDER DATA:
   - Never output "None", "None.", "Not applicable", "To be confirmed", "TBD", "TBC", "(to be confirmed)", or "to be decided".
   - Every day MUST contain substantial, destination-specific Morning, Afternoon, and Evening details (${dayLengthGuidance}), concrete Overnight property name, Meals, Transfers, Included experience, and Notes.
   - Do NOT use USD currency or estimated budget disclaimers before supplier quotation; always use INR (₹) if currency is referenced, and use clean bullet lists (- ...) instead of pipe tables (| ... |).

Return a strictly valid JSON object with these keys:
- "title": Compelling title matching the final destination and duration
- "destination": Final destination string (updated if changed, otherwise exact current destination)
- "durationDays": Final integer number of days (1-60)
- "departureDate": Final departure date in "YYYY-MM-DD" format or null
- "returnDate": Final return date in "YYYY-MM-DD" format or null
- "headcountAdults": Final integer adults count or null
- "headcountChildren": Final integer children count or null
- "headcountInfants": Final integer infants count or null
- "hotelTier": Strictly one of ["luxury_5star", "boutique_4star", "chalet_villa", "standard_3star"] or null
- "itinerary": Complete Markdown travel proposal starting with:
  # <Title>
  - Destination: <Destination>
  - Duration: <N> Days / <N-1> Nights
  - Party Size: <Party Size>
  - Accommodation Category: <Hotel Tier Label>
  (plus "- Travel Dates: YYYY-MM-DD to YYYY-MM-DD" if dates are known)
  followed by:
  ## 1. Executive Summary
  ## 2. Guest Preferences (with ### Recorded requirements)
  ## 3. Day-by-Day Journey Itinerary (### Day 1: ... through final day)
  ## 4. Curated Accommodations
  ## 5. Package Includes (10-15 exact items)
  ## 6. Package Excludes
  ## 7. Before Travel`;

  const userPrompt = isDestinationChange
    ? `DESTINATION REPLACEMENT MODE:
The traveller has changed the destination from "${currentDestination || 'previous destination'}" to "${requestedDestination}".
Generate a brand-new, complete itinerary from scratch exclusively for ${requestedDestination}. Do NOT carry over any hotels, attractions, cities, transfers, or inclusions from ${currentDestination || 'the previous destination'}.

Confirmed Trip Parameters for the New Itinerary:
- Target Destination: ${effectiveDestination}
- Duration: ${effectiveDuration ? `${effectiveDuration} Days / ${Math.max(0, effectiveDuration - 1)} Nights` : 'Not specified'}
- Departure Date: ${effectiveDepartureDate || 'Not specified'}
- Return Date: ${effectiveReturnDate || 'Not specified'}
- Party Size: ${partySummary}
- Hotel Category / Tier: ${effectiveHotelTier ? `${formatHotelTierLabel(effectiveHotelTier)} (${effectiveHotelTier})` : 'Not specified'}
${baseline.customerName ? `- Guest: ${baseline.customerName}\n` : ''}${requestedUpdatesSummary.length > 0 ? `\nRequested Parameter Changes:\n- ${requestedUpdatesSummary.join('\n- ')}\n` : ''}
Requested Corrections & Instructions:
${correctionNotes}
${rulesContext.promptText ? `\nActive Agency Itinerary Preparation Rules:\n${rulesContext.promptText}\n` : ''}
Return the strict JSON object with the updated parameters and complete brand-new ${requestedDestination} itinerary.`
    : `Target Trip Parameters (AUTHORITATIVE — the final itinerary MUST match every value below):
- Destination: ${effectiveDestination || 'As stated in itinerary'}
- Duration: ${effectiveDuration ? `${effectiveDuration} Days / ${Math.max(0, effectiveDuration - 1)} Nights` : 'As stated in itinerary'}
- Departure Date: ${effectiveDepartureDate || 'Not specified'}
- Return Date: ${effectiveReturnDate || 'Not specified'}
- Party Size: ${partySummary}
- Hotel Category / Tier: ${effectiveHotelTier ? `${formatHotelTierLabel(effectiveHotelTier)} (${effectiveHotelTier})` : 'Not specified'}
${baseline.customerName ? `- Guest: ${baseline.customerName}\n` : ''}${requestedUpdatesSummary.length > 0 ? `\nDetected Requested Parameter Updates:\n- ${requestedUpdatesSummary.join('\n- ')}\n` : ''}${isDurationChange && effectiveDuration && baseline.durationDays ? `\nDURATION CHANGE REQUIRED:\nChange the trip duration from ${baseline.durationDays} days to EXACTLY ${effectiveDuration} days (${effectiveDuration} Days / ${Math.max(0, effectiveDuration - 1)} Nights).\n${effectiveDuration > baseline.durationDays ? `Expand the itinerary to EXACTLY ${effectiveDuration} days (### Day 1: through ### Day ${effectiveDuration}:), adding ${effectiveDuration - baseline.durationDays} new full day(s) with rich Morning, Afternoon, and Evening programmes, Overnight hotel, Meals, Transfers, Included experience, and Notes.` : `Shorten and consolidate the itinerary to EXACTLY ${effectiveDuration} days (### Day 1: through ### Day ${effectiveDuration}:), removing Days ${effectiveDuration + 1} through ${baseline.durationDays} completely.`}\nUpdate the # Title, - Duration: line, Executive Summary, Curated Accommodations stay duration, and Day-by-Day section to ${effectiveDuration} Days / ${Math.max(0, effectiveDuration - 1)} Nights.\n` : ''}
Current Itinerary:
${currentItinerary}

Requested Corrections & Changes:
${correctionNotes}
${rulesContext.promptText ? `\nActive Agency Itinerary Preparation Rules:\n${rulesContext.promptText}\n` : ''}
Return the strict JSON object with updated trip parameters (keeping unchanged parameters identical) and the complete revised Markdown itinerary.`;

  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ];

  const isValidInt = (v: unknown, min: number, max: number): v is number =>
    v != null && v !== '' && Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max;

  const result = await callLlmJson<RevisedItineraryJson>({
    messages,
    temperature: isDestinationChange ? 0.6 : 0.5,
    timeoutMs: 90000,
    organizationId,
    required: true,
    validate: (value) => {
      const md = typeof value?.itinerary === 'string' ? value.itinerary.trim() : '';
      if (!md) throw new Error('AI returned an empty revised itinerary');
      const llmDuration = isValidInt(value?.durationDays, 1, 60) ? Number(value.durationDays) : undefined;
      const targetDays =
        expectedDays ??
        notesChanges.durationDays ??
        llmDuration ??
        declaredItineraryDuration(md) ??
        baseline.durationDays ??
        currentDaysCount;
      // Sync header duration before validation so a valid N-day body isn't rejected just for a stale "# M-Day" or "- Duration:" header line;
      // missing/extra Day sections still fail assertItineraryReady strictly.
      const normalizedMd = syncItineraryHeaderWithParameters(md, {
        title: typeof value?.title === 'string' && value.title.trim()
          ? value.title.trim().replace(/\b\d+-Day\b/gi, `${targetDays}-Day`)
          : undefined,
        durationDays: targetDays,
      });
      assertItineraryReady(normalizedMd, targetDays, 160);

      const llmDest = typeof value?.destination === 'string' ? value.destination.trim() : '';
      const targetDest =
        requestedDestination || (llmDest && !isSameDestination(llmDest, currentDestination) ? llmDest : '');
      if (targetDest && !isSameDestination(targetDest, currentDestination)) {
        if (!itineraryReflectsDestination(md, targetDest, currentDestination)) {
          throw new Error(`Revised itinerary did not update to the requested destination (${targetDest}).`);
        }
      }
    },
  });

  if (!result?.itinerary) {
    throw new ItineraryError('The AI returned no revision.', 502, 'itinerary_generation_failed');
  }

  const finalDuration = parseItineraryDays(result.itinerary).length;
  const llmDest = typeof result.destination === 'string' ? result.destination.trim() : '';
  const notesLower = correctionNotes.toLowerCase();

  let finalDestination = currentDestination;
  if (requestedDestination) {
    finalDestination =
      llmDest && itineraryReflectsDestination(`Destination: ${llmDest}`, requestedDestination)
        ? llmDest
        : requestedDestination;
  } else if (llmDest && !isSameDestination(llmDest, currentDestination)) {
    const llmDestMentionedInNotes = itineraryReflectsDestination(correctionNotes, llmDest);
    const notesAskDestinationSwitch = /\b(?:destination|change\s+to|switch\s+to|move\s+to|instead\s+of)\b/i.test(notesLower);
    if (llmDestMentionedInNotes || notesAskDestinationSwitch) {
      finalDestination = llmDest;
    }
  }

  const notesMentionParty =
    /\b(?:adults?|children|child|kids?|infants?|babies|baby|guests?|pax|people|persons?|family|couple|solo|travellers?|travelers?)\b/i.test(
      correctionNotes
    );
  const finalAdults =
    notesChanges.headcountAdults ??
    (notesMentionParty && isValidInt(result.headcountAdults, 1, 1000)
      ? Number(result.headcountAdults)
      : baseline.headcountAdults ?? undefined);
  const finalChildren =
    notesChanges.headcountChildren ??
    (notesMentionParty && isValidInt(result.headcountChildren, 0, 1000)
      ? Number(result.headcountChildren)
      : baseline.headcountChildren ?? undefined);
  const finalInfants =
    notesChanges.headcountInfants ??
    (notesMentionParty && isValidInt(result.headcountInfants, 0, 1000)
      ? Number(result.headcountInfants)
      : baseline.headcountInfants ?? undefined);

  const notesMentionHotel =
    /\b(?:hotel|resort|villa|chalet|stay|accommodation|star|★|luxury|boutique|standard|budget|category|tier|property|properties|room|rooms|upgrade|downgrade)\b/i.test(
      correctionNotes
    );
  const llmHotelTier = normalizeHotelTierCode(result.hotelTier);
  const finalHotelTier =
    notesChanges.hotelTier ||
    (notesMentionHotel && llmHotelTier ? llmHotelTier : normalizeHotelTierCode(baseline.hotelTier));

  const notesMentionDate =
    /\b(?:date|dates|departure|return|check[-\s]?in|check[-\s]?out|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|20\d{2})\b/i.test(
      correctionNotes
    );
  const llmDepIso = toIsoDateOnly(result.departureDate);
  const finalDepartureDate =
    notesChanges.departureDate ||
    (notesMentionDate && llmDepIso ? llmDepIso : toIsoDateOnly(baseline.departureDate));
  const finalReturnDate =
    computeReturnDateIsoFromDep(finalDepartureDate, finalDuration) ||
    notesChanges.returnDate ||
    toIsoDateOnly(baseline.returnDate);

  const destinationChanged = Boolean(finalDestination && !isSameDestination(finalDestination, currentDestination));
  const rawLlmTitle = typeof result.title === 'string' ? result.title.trim() : '';
  const finalTitle = rawLlmTitle
    ? rawLlmTitle.replace(/\b\d+-Day\b/gi, `${finalDuration}-Day`)
    : destinationChanged
    ? `Bespoke ${finalDuration}-Day Journey to ${finalDestination}`
    : baseline.title
    ? baseline.title.replace(/\b\d+-Day\b/gi, `${finalDuration}-Day`)
    : undefined;

  return syncItineraryHeaderWithParameters(result.itinerary, {
    title: finalTitle,
    destination: finalDestination || undefined,
    durationDays: finalDuration,
    departureDate: finalDepartureDate || undefined,
    returnDate: finalReturnDate || undefined,
    headcountAdults: finalAdults,
    headcountChildren: finalChildren,
    headcountInfants: finalInfants,
    hotelTier: finalHotelTier || undefined,
  });
}

export async function generateBudgetItineraryOption(input: {
  organizationId: string; itinerary: string; destination: string; durationDays: number;
  budget: number; currency: string; instructions: string; transcript?: string;
}): Promise<string> {
  const rules = await getActiveItineraryRulesForOrg(input.organizationId);
  const result = await callLlmText({ organizationId: input.organizationId, required: true, timeoutMs: 90_000, temperature: 0.5,
    messages: [
      { role: 'system', content: `Create one complete alternative travel itinerary for the same destination and dates as the source. Adapt accommodation, pace, activities, and transfers to the requested budget target. The budget is a planning target, not a verified selling price. Never invent supplier rates, availability, confirmed bookings or a cost breakdown. Preserve all traveller requirements, party size, and the exact number of days. Provide a concrete recommended programme for every day. Label recommendations as proposed. Use Markdown headings Day 1: ..., Day 2: ... in sequence, with substantial programme paragraphs and explicit Location:, Overnight:, Meals:, Transfers: lines for each day. Do not use pipe tables: the application renders comparisons from the saved days. Retain inclusions, exclusions and travel notes. ${rules.promptText}` },
      { role: 'user', content: `Destination: ${input.destination}\nDays: ${input.durationDays}\nBudget target for the whole trip: ${input.currency} ${input.budget}\nStaff instructions: ${input.instructions}\nCustomer requirement call transcript:\n${input.transcript || '(No transcript attached)'}\nOriginal itinerary:\n${input.itinerary}` },
    ], validate: value => assertItineraryReady(value, input.durationDays),
  });
  if (!result) throw new ItineraryError('No budget alternative was returned. Please retry.', 502);
  return result;
}


