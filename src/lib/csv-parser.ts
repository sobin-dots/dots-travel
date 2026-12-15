/**
 * CSV Parser and Contact Normalizer
 * RFC 4180 compliant parsing supporting quotes, escaped quotes, newlines inside cells,
 * flexible header matching, and E.164 phone normalization.
 */

import { ContactTravelFieldsSchema, type ContactTravelFields } from './contact-fields';
import { normalizeAndValidatePhone } from './phone-validation';
import {
  normalizeLeadSource,
  normalizeTourType,
  sanitizeCsvText,
  type CanonicalLeadSource,
} from './enquiry-fields';

export interface ParsedContactRow extends Partial<ContactTravelFields> {
  rowIndex: number;
  rawName: string;
  rawPhone: string;
  rawEmail: string;
  rawCompany: string;
  rawNotes: string;
  rawSource?: string;
  name: string;
  phone: string; // Normalized E.164
  email?: string;
  company?: string;
  notes?: string;
  source?: string;
  normalizedSourceCategory?: CanonicalLeadSource;
  sourceAutoCorrected?: boolean;
  campaign?: string;
  isValid: boolean;
  error?: string;
}

export interface CSVParseResult {
  rows: ParsedContactRow[];
  totalRows: number;
  validRows: ParsedContactRow[];
  invalidRows: ParsedContactRow[];
  headers: string[];
}

/**
 * Normalizes a phone string into E.164 format (+[countryCode][digits]).
 * Strictly enforces country-specific phone lengths (e.g. 10 digits for India).
 */
export function normalizePhoneNumber(raw: string, defaultCountryCode = '+91'): string | null {
  if (!raw) return null;
  const res = normalizeAndValidatePhone(raw, defaultCountryCode.replace('+', ''));
  return res.valid ? res.phone : null;
}

/**
 * Parses raw CSV text into a 2D array of string cells according to RFC 4180.
 * Handles quoted fields with commas, newlines, and escaped quotes ("").
 */
export function parseCSVText(csvContent: string, delimiter = ','): string[][] {
  if (!csvContent) return [];

  // Remove UTF-8 Byte Order Mark (BOM) if present
  const text = csvContent.replace(/^\uFEFF/, '');

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let insideQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"') {
      if (insideQuotes && nextChar === '"') {
        // Escaped double quote
        currentCell += '"';
        i++; // skip escaped quote
      } else {
        // Toggle quote state
        insideQuotes = !insideQuotes;
      }
    } else if (char === delimiter && !insideQuotes) {
      // Cell delimiter
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if ((char === '\r' || char === '\n') && !insideQuotes) {
      // Line delimiter
      if (char === '\r' && nextChar === '\n') {
        i++; // skip \n of \r\n
      }
      currentRow.push(currentCell.trim());
      currentCell = '';
      // Only push non-empty rows
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
    } else {
      currentCell += char;
    }
  }

  // Push final cell and row
  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((cell) => cell.length > 0)) {
      rows.push(currentRow);
    }
  }

  return rows;
}

/**
 * Finds column index by evaluating aliases case-insensitively.
 */
function findColumnIndex(headers: string[], aliases: string[]): number {
  const normalizedHeaders = headers.map((h) => h.toLowerCase().trim().replace(/[^a-z0-9]/g, ''));
  for (const alias of aliases) {
    const normAlias = alias.toLowerCase().replace(/[^a-z0-9]/g, '');
    const idx = normalizedHeaders.findIndex((h) => h === normAlias || h.includes(normAlias));
    if (idx !== -1) return idx;
  }
  return -1;
}

/**
 * Maps parsed CSV rows into typed and validated Contact rows.
 */
export function parseContactsCSV(csvText: string, defaultCountryCode = '+91'): CSVParseResult {
  const matrix = parseCSVText(csvText);

  if (matrix.length === 0) {
    return { rows: [], totalRows: 0, validRows: [], invalidRows: [], headers: [] };
  }

  const rawHeaders = matrix[0];
  const dataRows = matrix.slice(1);

  // Identify column indices using flexible aliases
  const phoneIdx = findColumnIndex(rawHeaders, [
    'phone',
    'phonenumber',
    'mobile',
    'mobilenumber',
    'cell',
    'contactnumber',
    'tel',
    'telephone',
  ]);

  const nameIdx = findColumnIndex(rawHeaders, [
    'fullname',
    'contactname',
    'customername',
    'clientname',
    'leadname',
    'person',
    'name',
  ]);

  const emailIdx = findColumnIndex(rawHeaders, ['email', 'emailaddress', 'mail']);
  const companyIdx = findColumnIndex(rawHeaders, ['company', 'organization', 'agency', 'business', 'corp']);
  const notesIdx = findColumnIndex(rawHeaders, ['notes', 'remarks', 'comment', 'comments', 'description']);
  const destinationIdx = findColumnIndex(rawHeaders, ['destination', 'traveldestination', 'destinationcity']);
  const monthIdx = findColumnIndex(rawHeaders, ['preferredtravelmonth', 'preferredmonthoftravel', 'travelmonth']);
  const tourIdx = findColumnIndex(rawHeaders, ['tourtype', 'typeoftour']);
  const adultsIdx = findColumnIndex(rawHeaders, ['numberofadults', 'adults', 'adultscount', 'noofadults']);
  const childrenIdx = findColumnIndex(rawHeaders, ['numberofchildren', 'children', 'childrencount', 'noofchildren']);
  const requirementsIdx = findColumnIndex(rawHeaders, ['specialrequirements', 'specialrequests']);
  const cityIdx = findColumnIndex(rawHeaders, ['city', 'cityofresidence']);
  const sourceIdx = findColumnIndex(rawHeaders, ['source', 'platform', 'leadsource', 'channel', 'origin']);
  const campaignIdx = findColumnIndex(rawHeaders, ['campaign', 'campaignname', 'adcampaign', 'utmcampaign', 'utm_campaign']);

  const rows: ParsedContactRow[] = [];

  dataRows.forEach((row, index) => {
    // If entire row is blank, skip it
    if (!row.some((cell) => cell && cell.trim().length > 0)) {
      return;
    }

    const rawName = nameIdx !== -1 && row[nameIdx] ? sanitizeCsvText(row[nameIdx], 100) : '';
    const rawPhone = phoneIdx !== -1 && row[phoneIdx] ? row[phoneIdx].trim() : '';
    const rawEmail = emailIdx !== -1 && row[emailIdx] ? row[emailIdx].trim().toLowerCase() : '';
    const rawCompany = companyIdx !== -1 && row[companyIdx] ? sanitizeCsvText(row[companyIdx], 100) : '';
    const rawNotes = notesIdx !== -1 && row[notesIdx] ? sanitizeCsvText(row[notesIdx], 500) : '';

    const normalizedPhone = normalizePhoneNumber(rawPhone, defaultCountryCode);
    const cell = (column: number) => column < 0 ? undefined : row[column]?.trim() || '';
    const rawSource = cell(sourceIdx) || '';
    const normalizedSource = normalizeLeadSource(rawSource);
    const rawCampaign = sanitizeCsvText(cell(campaignIdx) || '', 100);
    const adults = cell(adultsIdx);
    const children = cell(childrenIdx);
    const rawTourType = cell(tourIdx);
    const travel = ContactTravelFieldsSchema.safeParse({
      destination: sanitizeCsvText(cell(destinationIdx), 150) || undefined,
      preferredTravelMonth: cell(monthIdx),
      tourType: normalizeTourType(rawTourType) ?? undefined,
      numberOfAdults: adults == null ? undefined : adults === '' ? null : Number(adults),
      numberOfChildren: children == null ? undefined : children === '' ? null : Number(children),
      specialRequirements: sanitizeCsvText(cell(requirementsIdx), 5000) || undefined,
      city: sanitizeCsvText(cell(cityIdx), 100) || undefined,
    });

    let isValid = true;
    let error: string | undefined = undefined;

    if (!rawName || rawName.length < 2) {
      isValid = false;
      error = 'Name must be at least 2 characters';
    } else if (!/[a-zA-Z]/.test(rawName)) {
      isValid = false;
      error = 'Name must contain letters';
    } else if (!rawPhone) {
      isValid = false;
      error = 'Phone number is required';
    } else if (!normalizedPhone) {
      isValid = false;
      error = `Invalid phone number format: "${rawPhone}"`;
    } else if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      isValid = false;
      error = `Invalid email address: "${rawEmail}"`;
    } else if (rawSource.length > 50) {
      isValid = false;
      error = 'Source must be 50 characters or fewer';
    } else if (!travel.success) {
      isValid = false;
      error = travel.error.issues[0]?.message || 'Invalid travel preferences';
    }

    rows.push({
      rowIndex: index + 2, // 1-indexed including header row
      rawName,
      rawPhone,
      rawEmail,
      rawCompany,
      rawNotes,
      rawSource: rawSource || undefined,
      name: rawName,
      phone: normalizedPhone || rawPhone,
      email: rawEmail || undefined,
      company: rawCompany || undefined,
      notes: rawNotes || undefined,
      source: rawSource ? normalizedSource.displayLabel : undefined,
      normalizedSourceCategory: rawSource ? normalizedSource.canonical : 'Direct',
      sourceAutoCorrected: rawSource ? normalizedSource.wasCorrected : false,
      campaign: rawCampaign || undefined,
      ...(travel.success ? travel.data : {}),
      isValid,
      error,
    });
  });

  const validRows = rows.filter((r) => r.isValid);
  const invalidRows = rows.filter((r) => !r.isValid);

  return {
    rows,
    totalRows: rows.length,
    validRows,
    invalidRows,
    headers: rawHeaders,
  };
}

/**
 * Returns a downloadable sample CSV content template.
 */
export function getSampleContactsCSV(): string {
  return [
    'Name,Phone,Email,Company,Notes,Destination,Preferred month of travel,Tour type,Number of children,Special requirements,City,Source,Campaign',
    'Aarav Sharma,+919876543210,aarav.sharma@example.com,Sharma Tours,Maldives enquiry,Maldives,2027-04,Family,2,Vegetarian meals,Chennai,Instagram,Summer Holiday 2027',
    'Priya Patel,9823456789,priya.patel@outlook.com,Patel & Co,Singapore enquiry,Singapore,2027-05,Honeymoon,0,Private transfers,Ahmedabad,Facebook,Honeymoon Special',
    'Vikram Malhotra,+919123456780,,Malhotra Enterprises,Family holiday,Switzerland,2027-01,Family,1,Accessible room,Delhi,YouTube,Europe Group Tours',
    'Sneha Menon,09447123456,sneha.menon@gmail.com,,Boutique hotels,Malaysia,,Solo,0,,Kochi,LinkedIn,Corporate Getaway',
  ].join('\r\n');
}

