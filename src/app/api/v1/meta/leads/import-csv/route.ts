import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticateRequest } from '@/lib/api-auth';
import { metaErrorResponse, metaJson } from '@/lib/meta/api-helper';
import { decodeMetaCsvBuffer, importMetaLeadsCsv } from '@/lib/meta/csv-import';

export const runtime = 'nodejs';

const MAX_CSV_BYTES = 5 * 1024 * 1024; // 5 MB

const jsonImportSchema = z.object({
  csvText: z.string().min(1, 'CSV content is required'),
  fileName: z.string().max(255).optional(),
  connectionId: z.string().uuid().optional(),
});

export async function POST(req: NextRequest) {
  const { auth, errorResponse } = await authenticateRequest(req, 'admin');
  if (errorResponse) return errorResponse;

  try {
    const contentType = req.headers.get('content-type') || '';
    let csvText = '';
    let fileName: string | undefined;
    let connectionId: string | undefined;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        return metaJson({ error: 'Please select a CSV or TSV file to upload.' }, 400);
      }
      if (file.size > MAX_CSV_BYTES) {
        return metaJson({ error: 'CSV file must be 5 MB or smaller.' }, 400);
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      csvText = decodeMetaCsvBuffer(buffer);
      fileName = file.name;
      const rawConnId = formData.get('connectionId');
      if (typeof rawConnId === 'string' && rawConnId.trim()) {
        if (!z.string().uuid().safeParse(rawConnId.trim()).success) {
          return metaJson({ error: 'Invalid Meta Page connection ID.' }, 400);
        }
        connectionId = rawConnId.trim();
      }
    } else {
      const parsed = jsonImportSchema.safeParse(await req.json().catch(() => ({})));
      if (!parsed.success) {
        return metaJson(
          { error: parsed.error.issues[0]?.message || 'Invalid CSV upload payload.' },
          400
        );
      }
      if (Buffer.byteLength(parsed.data.csvText, 'utf8') > MAX_CSV_BYTES) {
        return metaJson({ error: 'CSV content must be 5 MB or smaller.' }, 400);
      }
      csvText = parsed.data.csvText;
      fileName = parsed.data.fileName;
      connectionId = parsed.data.connectionId;
    }

    const result = await importMetaLeadsCsv({
      organizationId: auth!.organizationId,
      actorUserId: auth!.userId,
      connectionId,
      fileName,
      csvText,
    });

    return metaJson(result);
  } catch (err) {
    return metaErrorResponse(err, 'Unable to import Meta CSV leads');
  }
}
