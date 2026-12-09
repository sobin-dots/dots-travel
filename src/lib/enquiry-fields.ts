import { z } from 'zod';
import { contactFields } from '@/lib/contact-fields';

export const ENQUIRY_STATUSES = [
  'new_inquiry',
  'contacted',
  'call_unanswered',
  'whatsapp_sent',
  'quote_prep',
  'quote_sent',
  'confirmed',
  'warm',
  'cold',
] as const;
export const ALL_ENQUIRY_STATUSES = ['warm', 'cold', 'call_unanswered', 'whatsapp_sent', 'new_inquiry', 'contacted', 'quote_prep', 'quote_sent', 'negotiation', 'confirmed', 'lost'] as const;
export const ENQUIRY_TAGS = ['hot', 'warm', 'cold'] as const;
export type EnquiryStatus = typeof ENQUIRY_STATUSES[number];
export type EnquiryTag = typeof ENQUIRY_TAGS[number];

export const ENQUIRY_STATUS_LABELS: Record<string, string> = {
  warm: 'Warm',
  cold: 'Cold',
  call_unanswered: 'Call Unanswered',
  whatsapp_sent: 'WhatsApp Message Sent',
  new_inquiry: 'New Enquiry',
  contacted: 'Contact Attempted',
  quote_prep: 'Waiting for Supplier Quote',
  quote_sent: 'Quote Sent',
  negotiation: 'Negotiation',
  confirmed: 'Booking Confirmed',
  lost: 'Lost',
};
export const ENQUIRY_TAG_LABELS: Record<EnquiryTag, string> = { hot: 'Hot', warm: 'Warm', cold: 'Cold' };

export const STANDARD_LEAD_SOURCES = [
  'Website Form',
  'Instagram',
  'Facebook',
  'WhatsApp',
  'Google Ads',
  'Meta Ads',
  'YouTube',
  'LinkedIn',
  'Twitter',
  'Referral',
  'Walk-in',
  'Direct',
  'Bulk upload',
] as const;

export const LEAD_SOURCES = [
  'Instagram',
  'Facebook',
  'YouTube',
  'LinkedIn',
  'Twitter',
  'Google Ads',
  'Website',
  'Referral',
  'Walk-in',
  'manual',
] as const;
export type LeadSource = typeof LEAD_SOURCES[number];
export const LEAD_SOURCE_LABELS: Record<string, string> = {
  Instagram: 'Instagram',
  Facebook: 'Facebook',
  YouTube: 'YouTube',
  LinkedIn: 'LinkedIn',
  Twitter: 'Twitter',
  'Google Ads': 'Google Ads',
  Website: 'Website',
  Referral: 'Referral',
  'Walk-in': 'Walk-in',
  manual: 'Other / Manual',
};

/** Roles eligible for new enquiries, follow-up assignments, and incoming calls. */
export const ASSIGNABLE_ROLES = ['sales', 'operator'] as const;

export function isAssignableRole(role?: string | null) {
  return ASSIGNABLE_ROLES.some(candidate => candidate === role);
}

const tagList = z.array(z.string().trim().min(1, 'Tags cannot be empty').max(50)).max(30, 'Use at most 30 tags');
const workflow = {
  enquiryStatus: z.enum(ALL_ENQUIRY_STATUSES),
  enquiryTag: z.string().optional(),
  tags: tagList,
  assignedToId: z.string().uuid('Choose a valid staff member').nullable(),
};

/** Body used to create an enquiry (a contact with ownership, status and tags). */
export const CreateEnquirySchema = contactFields
  .extend({
    enquiryStatus: workflow.enquiryStatus.default('warm'),
    enquiryTag: workflow.enquiryTag.default('warm'),
    tags: workflow.tags.default([]),
    assignedToId: workflow.assignedToId.optional(),
  })
  .strict()
  .refine(value => value.phone || value.email, { message: 'Provide a phone number or email address', path: ['phone'] });

/** Body used to edit an enquiry. Every field is optional. */
export const UpdateEnquirySchema = contactFields
  .partial()
  .extend({
    enquiryStatus: workflow.enquiryStatus.optional(),
    enquiryTag: workflow.enquiryTag.optional(),
    tags: workflow.tags.optional(),
    assignedToId: workflow.assignedToId.optional(),
    expectedUpdatedAt: z.string().datetime().optional(),
  })
  .strict();

export type CreateEnquiryInput = z.infer<typeof CreateEnquirySchema>;
export type UpdateEnquiryInput = z.infer<typeof UpdateEnquirySchema>;

export function dedupeTags(tags: string[]) {
  return [...new Set(tags.map(tag => tag.trim()).filter(Boolean))];
}

export function parseTagInput(value: string) {
  return dedupeTags(value.split(',').map(tag => tag.trim()));
}

// ─── Staff dropdown role filtering (exclude owner & admin from UI dropdowns) ──

const EXCLUDED_DROPDOWN_ROLES = new Set(['owner', 'admin']);

export interface StaffDropdownCandidate {
  id?: string | null;
  role?: string | null;
  status?: string | null;
  user?: {
    status?: string | null;
  } | null;
}

export function isOwnerOrAdminRole(role?: string | null): boolean {
  return EXCLUDED_DROPDOWN_ROLES.has(String(role || '').trim().toLowerCase());
}

export function isStaffDropdownMember(member?: StaffDropdownCandidate | null): boolean {
  if (!member) return false;
  const role = String(member.role || '').trim().toLowerCase();
  if (EXCLUDED_DROPDOWN_ROLES.has(role) || role === 'viewer') return false;
  const status = member.status ?? member.user?.status;
  if (status && String(status).toLowerCase() !== 'active') return false;
  return true;
}

export function filterStaffForDropdown<T extends StaffDropdownCandidate>(members?: T[] | null): T[] {
  return (members || []).filter(isStaffDropdownMember);
}

// ─── Lead source normalization, typo/case correction & CSV sanitization ───────

export type StandardLeadSource = (typeof STANDARD_LEAD_SOURCES)[number];
export type CanonicalLeadSource = StandardLeadSource | 'Other';

export interface NormalizedSourceResult {
  canonical: CanonicalLeadSource;
  isStandard: boolean;
  displayLabel: string;
  customLabel: string;
  tag: string | null;
  wasCorrected: boolean;
}

const OTHER_SYNONYMS = new Set([
  'other',
  'others',
  'misc',
  'miscellaneous',
  'unknown',
  'na',
  'none',
  'nil',
  'othersource',
  'custom',
]);

const SOURCE_ALIASES: Record<string, StandardLeadSource> = {
  bulkupload: 'Bulk upload',
  bulkimport: 'Bulk upload',
  csvimport: 'Bulk upload',
  websiteform: 'Website Form',
  website: 'Website Form',
  webform: 'Website Form',
  hostedform: 'Website Form',
  hostedpublicform: 'Website Form',
  publicform: 'Website Form',
  web: 'Website Form',
  site: 'Website Form',
  webenquiry: 'Website Form',
  websiteenquiry: 'Website Form',
  onlineform: 'Website Form',
  portal: 'Website Form',
  homepage: 'Website Form',
  webiste: 'Website Form',
  wesbite: 'Website Form',
  wbesite: 'Website Form',
  websitefrom: 'Website Form',
  instagram: 'Instagram',
  insta: 'Instagram',
  ig: 'Instagram',
  instgram: 'Instagram',
  instagarm: 'Instagram',
  instragram: 'Instagram',
  instagrm: 'Instagram',
  instagra: 'Instagram',
  istagram: 'Instagram',
  instagramads: 'Instagram',
  igads: 'Instagram',
  facebook: 'Facebook',
  fb: 'Facebook',
  facebok: 'Facebook',
  facbook: 'Facebook',
  fcebook: 'Facebook',
  faceboook: 'Facebook',
  facebbok: 'Facebook',
  fbook: 'Facebook',
  whatsapp: 'WhatsApp',
  wa: 'WhatsApp',
  wp: 'WhatsApp',
  watsapp: 'WhatsApp',
  whatsap: 'WhatsApp',
  whatapp: 'WhatsApp',
  whatssapp: 'WhatsApp',
  whastapp: 'WhatsApp',
  whtsapp: 'WhatsApp',
  whatsup: 'WhatsApp',
  wtsapp: 'WhatsApp',
  whatsappchat: 'WhatsApp',
  whatsappbusiness: 'WhatsApp',
  googleads: 'Google Ads',
  googlead: 'Google Ads',
  google: 'Google Ads',
  gads: 'Google Ads',
  adwords: 'Google Ads',
  googleadwords: 'Google Ads',
  googlesearch: 'Google Ads',
  googleppc: 'Google Ads',
  gogleads: 'Google Ads',
  googelads: 'Google Ads',
  googlads: 'Google Ads',
  metaads: 'Meta Ads',
  metaad: 'Meta Ads',
  meta: 'Meta Ads',
  facebookads: 'Meta Ads',
  fbads: 'Meta Ads',
  metaadvertising: 'Meta Ads',
  mtaads: 'Meta Ads',
  metads: 'Meta Ads',
  youtube: 'YouTube',
  yt: 'YouTube',
  utube: 'YouTube',
  youtbe: 'YouTube',
  yotube: 'YouTube',
  youtub: 'YouTube',
  youutbe: 'YouTube',
  youtueb: 'YouTube',
  ytube: 'YouTube',
  youtubeads: 'YouTube',
  linkedin: 'LinkedIn',
  linkdin: 'LinkedIn',
  linkeidn: 'LinkedIn',
  linkden: 'LinkedIn',
  linkdein: 'LinkedIn',
  linkedln: 'LinkedIn',
  linkin: 'LinkedIn',
  linked: 'LinkedIn',
  linkedinads: 'LinkedIn',
  twitter: 'Twitter',
  x: 'Twitter',
  xcom: 'Twitter',
  twitterx: 'Twitter',
  xtwitter: 'Twitter',
  twiter: 'Twitter',
  twtter: 'Twitter',
  twittter: 'Twitter',
  twittr: 'Twitter',
  twter: 'Twitter',
  tweet: 'Twitter',
  twitterads: 'Twitter',
  referral: 'Referral',
  referal: 'Referral',
  refferal: 'Referral',
  refral: 'Referral',
  refarral: 'Referral',
  refer: 'Referral',
  ref: 'Referral',
  referred: 'Referral',
  wordofmouth: 'Referral',
  wom: 'Referral',
  friend: 'Referral',
  friendreferral: 'Referral',
  clientreferral: 'Referral',
  customerreferral: 'Referral',
  walkin: 'Walk-in',
  walkins: 'Walk-in',
  walk: 'Walk-in',
  walin: 'Walk-in',
  wlakin: 'Walk-in',
  walkinn: 'Walk-in',
  officevisit: 'Walk-in',
  inperson: 'Walk-in',
  storevisit: 'Walk-in',
  direct: 'Direct',
  manual: 'Direct',
  direkt: 'Direct',
  drct: 'Direct',
  dirct: 'Direct',
  phone: 'Direct',
  call: 'Direct',
  phonecall: 'Direct',
  inboundcall: 'Direct',
  coldcall: 'Direct',
  self: 'Direct',
};

const COMPACT_STANDARD_TARGETS: Array<{ compact: string; canonical: StandardLeadSource }> =
  STANDARD_LEAD_SOURCES.map((source) => ({
    compact: source.toLowerCase().replace(/[^a-z0-9]/g, ''),
    canonical: source,
  }));

const CANONICAL_TOUR_TYPES: Record<string, string> = {
  family: 'Family',
  famly: 'Family',
  honeymoon: 'Honeymoon',
  honeymon: 'Honeymoon',
  honeymonn: 'Honeymoon',
  solo: 'Solo',
  couple: 'Couple',
  couples: 'Couple',
  group: 'Group',
  groups: 'Group',
  corporate: 'Corporate',
  business: 'Corporate',
  adventure: 'Adventure',
  luxury: 'Luxury',
  pilgrimage: 'Pilgrimage',
  friends: 'Friends',
};

export function sanitizeCsvText(raw?: string | null, maxLength = 200): string {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/^[=+\-@]+(?=\s*[A-Za-z0-9(])/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, maxLength).trim();
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[b.length];
}

function fuzzyMatchStandardSource(compactKey: string): StandardLeadSource | null {
  if (compactKey.length < 5) return null;
  let best: { canonical: StandardLeadSource; dist: number } | null = null;

  for (const target of COMPACT_STANDARD_TARGETS) {
    const maxDist = target.compact.length >= 7 ? 2 : 1;
    if (Math.abs(compactKey.length - target.compact.length) > maxDist) continue;
    const dist = levenshteinDistance(compactKey, target.compact);
    const maxLen = Math.max(compactKey.length, target.compact.length);
    const similarity = 1 - dist / maxLen;
    if (dist <= maxDist && similarity >= 0.72) {
      if (!best || dist < best.dist) {
        best = { canonical: target.canonical, dist };
      }
    }
  }

  return best ? best.canonical : null;
}

export function normalizeLeadSource(raw?: string | null): NormalizedSourceResult {
  const stripped = sanitizeCsvText(raw, 60).replace(/^source\s*:\s*/i, '').trim();
  if (!stripped) {
    return {
      canonical: 'Direct',
      isStandard: true,
      displayLabel: 'Direct',
      customLabel: '',
      tag: null,
      wasCorrected: false,
    };
  }

  const compactKey = stripped.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!compactKey || !/[a-z]/i.test(stripped)) {
    return {
      canonical: 'Other',
      isStandard: false,
      displayLabel: 'Other',
      customLabel: '',
      tag: 'source:other',
      wasCorrected: true,
    };
  }

  if (OTHER_SYNONYMS.has(compactKey)) {
    return {
      canonical: 'Other',
      isStandard: false,
      displayLabel: 'Other',
      customLabel: '',
      tag: 'source:other',
      wasCorrected: stripped !== 'Other',
    };
  }

  const exactOrAlias = SOURCE_ALIASES[compactKey];
  if (exactOrAlias) {
    return {
      canonical: exactOrAlias,
      isStandard: true,
      displayLabel: exactOrAlias,
      customLabel: '',
      tag: exactOrAlias === 'Direct' ? null : `source:${exactOrAlias.toLowerCase()}`,
      wasCorrected: stripped !== exactOrAlias,
    };
  }

  const fuzzy = fuzzyMatchStandardSource(compactKey);
  if (fuzzy) {
    return {
      canonical: fuzzy,
      isStandard: true,
      displayLabel: fuzzy,
      customLabel: '',
      tag: fuzzy === 'Direct' ? null : `source:${fuzzy.toLowerCase()}`,
      wasCorrected: true,
    };
  }

  return {
    canonical: 'Other',
    isStandard: false,
    displayLabel: 'Other',
    customLabel: '',
    tag: 'source:other',
    wasCorrected: stripped !== 'Other',
  };
}

export function normalizeSourceTags(tags: string[]): string[] {
  const nonSourceTags: string[] = [];
  let resolvedSourceTag: string | null | undefined = undefined;

  for (const rawTag of tags) {
    const trimmed = sanitizeCsvText(rawTag, 50);
    if (!trimmed) continue;
    if (trimmed.toLowerCase().startsWith('source:')) {
      const normalized = normalizeLeadSource(trimmed.slice(7));
      resolvedSourceTag = normalized.tag;
    } else {
      nonSourceTags.push(trimmed);
    }
  }

  const combined = [
    ...(resolvedSourceTag ? [resolvedSourceTag] : []),
    ...nonSourceTags,
  ];
  return [...new Set(combined)];
}

export function resolveContactSource(item: Record<string, any>): NormalizedSourceResult {
  if (item?.source && typeof item.source === 'string' && item.source.trim()) {
    return normalizeLeadSource(item.source);
  }
  const tags: string[] = Array.isArray(item?.tags) ? item.tags : [];
  const sourceTag = tags.find((t: string) => typeof t === 'string' && t.toLowerCase().startsWith('source:'));
  if (sourceTag) {
    return normalizeLeadSource(sourceTag.slice(7));
  }
  const leadSource = Array.isArray(item?.leads) ? item.leads[0]?.source : undefined;
  if (leadSource && typeof leadSource === 'string' && leadSource.trim()) {
    return normalizeLeadSource(leadSource);
  }
  return normalizeLeadSource('');
}

export function normalizeTourType(raw?: string | null): string | null {
  const cleaned = sanitizeCsvText(raw, 100);
  if (!cleaned) return null;
  const compact = cleaned.toLowerCase().replace(/[^a-z]/g, '');
  if (CANONICAL_TOUR_TYPES[compact]) return CANONICAL_TOUR_TYPES[compact];
  return cleaned;
}
