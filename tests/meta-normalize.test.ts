import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  formatLeadIntakeError,
  isDummyMetaValue,
  normalizeMeta,
  parseMetaTimestamp,
} from '@/lib/lead-intake/normalize';

describe('Meta lead normalization and human-readable error formatting', () => {
  it('maps custom Meta field keys such as mobile_number, whatsapp_number, work_email, and your_name', () => {
    const result = normalizeMeta(
      {
        id: '10001',
        form_id: '20001',
        field_data: [
          { name: 'your_name', values: ['Aarav Nair'] },
          { name: 'work_email', values: ['aarav@example.test'] },
          { name: 'whatsapp_number', values: ['+919876500001'] },
        ],
      },
      'Custom Keys Form'
    );

    expect(result).toMatchObject({
      submissionId: '10001',
      formId: '20001',
      formName: 'Custom Keys Form',
      name: 'Aarav Nair',
      email: 'aarav@example.test',
      phone: '+919876500001',
    });
  });

  it('detects phone and email by value when custom question keys do not mention phone/email', () => {
    const result = normalizeMeta(
      {
        id: '10002',
        form_id: '20002',
        field_data: [
          { name: 'student_name', values: ['Meera Krishnan'] },
          { name: 'how_can_we_reach_you', values: ['+919876500002'] },
          { name: 'best_way_to_send_brochure', values: ['meera@example.test'] },
          { name: 'course_name', values: ['Full Stack Batch'] },
        ],
      },
      'Custom Question Form'
    );

    expect(result).toMatchObject({
      name: 'Meera Krishnan',
      phone: '+919876500002',
      email: 'meera@example.test',
    });
  });

  it('keeps email-valid leads when Meta sends dummy test phone placeholder and preserves raw answers', () => {
    const result = normalizeMeta(
      {
        id: '10003',
        form_id: '20003',
        field_data: [
          { name: 'full_name', values: ['<test lead: dummy data for full_name>'] },
          { name: 'phone_number', values: ['<test lead: dummy data for phone_number>'] },
          { name: 'email', values: ['test@fb.com'] },
        ],
      },
      'Test Tool Form'
    );

    expect(result).toMatchObject({
      name: 'Test Lead',
      email: 'test@fb.com',
      phone: undefined,
    });
    expect(result.answers?.phone_number).toBe('<test lead: dummy data for phone_number>');
  });

  it('throws clear diagnostic errors for empty field_data and non-contact forms', () => {
    expect(() =>
      normalizeMeta({ id: '10004', form_id: '20004', field_data: [] }, 'Empty Form')
    ).toThrow(/Meta returned no form answers/i);

    expect(() =>
      normalizeMeta(
        {
          id: '10005',
          form_id: '20005',
          field_data: [
            { name: 'full_name', values: ['Rahul'] },
            { name: 'preferred_city', values: ['Kochi'] },
          ],
        },
        'No Contact Form'
      )
    ).toThrow(/fields received: full_name, preferred_city/);
  });

  it('formats ZodError instances and legacy JSON issue strings cleanly', () => {
    const parsed = z.object({ phone: z.string().min(5, 'Phone too short') }).safeParse({ phone: '1' });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(formatLeadIntakeError(parsed.error)).toBe('phone: Phone too short');
    }

    const legacyJson = JSON.stringify([
      { code: 'custom', path: [], message: 'A phone number or email is required' },
    ]);
    expect(formatLeadIntakeError(legacyJson)).toBe('A phone number or email is required');
  });

  it('parses Meta ISO +0000, Unix seconds, and slash timestamps and identifies dummy values', () => {
    expect(parseMetaTimestamp('2026-12-10T15:30:00+0000')?.toISOString()).toBe(
      '2026-12-10T15:30:00.000Z'
    );
    expect(parseMetaTimestamp(1796916600)?.toISOString()).toBe('2026-12-10T15:30:00.000Z');
    const slashDate = parseMetaTimestamp('4/3/2024');
    expect(slashDate).not.toBeNull();
    expect(slashDate?.getFullYear()).toBe(2024);
    expect(parseMetaTimestamp('not-a-date')).toBeNull();

    expect(isDummyMetaValue('<test lead: dummy data for PHONE>')).toBe(true);
    expect(isDummyMetaValue('+919876543210')).toBe(false);
  });
});
