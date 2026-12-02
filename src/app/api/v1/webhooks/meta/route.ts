import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getMetaAppConfig } from '@/lib/meta/config';
import { equalSecret, parseWebhookJson, providerId, validMetaSignature } from '@/lib/lead-intake/normalize';
import { processSubmission, receiveSubmission } from '@/lib/lead-intake/service';

export const runtime = 'nodejs';

const MAX_WEBHOOK_BYTES = 256_000;

export async function GET(req: NextRequest) {
  const config = getMetaAppConfig();
  if (!config.webhookVerifyToken) {
    return new NextResponse('Webhook verification not configured', { status: 403 });
  }
  const mode = req.nextUrl.searchParams.get('hub.mode') || '';
  const token = req.nextUrl.searchParams.get('hub.verify_token') || '';
  const challenge = req.nextUrl.searchParams.get('hub.challenge') || '';

  if (mode !== 'subscribe' || !equalSecret(token, config.webhookVerifyToken)) {
    return new NextResponse('Forbidden', { status: 403 });
  }
  return new NextResponse(challenge, {
    status: 200,
    headers: { 'Content-Type': 'text/plain' },
  });
}

interface MetaEntryChange {
  field?: string;
  value?: Record<string, unknown>;
}

interface MetaEntry {
  id?: string | number;
  changes?: MetaEntryChange[];
}

export async function POST(req: NextRequest) {
  const config = getMetaAppConfig();
  if (!config.appSecret) {
    return NextResponse.json({ error: 'Meta webhook secret is not configured' }, { status: 503 });
  }

  const reader = req.body?.getReader();
  if (!reader) {
    return NextResponse.json({ error: 'Body required' }, { status: 400 });
  }

  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_WEBHOOK_BYTES) {
      await reader.cancel();
      return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
    }
    chunks.push(value);
  }

  const raw = Buffer.concat(chunks).toString('utf8');
  const sigHeader = req.headers.get('x-hub-signature-256') || '';
  if (!validMetaSignature(raw, sigHeader, config.appSecret)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    const parsed = parseWebhookJson(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'Object required' }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  if (body.object !== 'page' || !Array.isArray(body.entry) || body.entry.length > 100) {
    return NextResponse.json({ error: 'Invalid Meta webhook payload' }, { status: 400 });
  }

  let accepted = 0;
  let ignored = 0;
  const deferProcessing = process.env.META_WEBHOOK_DEFER_PROCESS === '1';

  try {
    for (const rawEntry of body.entry as MetaEntry[]) {
      const pageId = rawEntry?.id !== undefined && rawEntry.id !== null ? String(rawEntry.id) : '';
      if (!pageId || !Array.isArray(rawEntry.changes)) continue;

      const connection = await db.leadConnection.findFirst({
        where: { provider: 'meta', externalPageId: pageId, enabled: true },
        select: { id: true, organizationId: true },
      });

      if (!connection) {
        // Acknowledge unknown/paused Pages cleanly with 200 so Meta does not disable the app webhook
        ignored += 1;
        console.warn(`[Meta Webhook] Ignored leadgen event for unconnected or paused page ${pageId}`);
        continue;
      }

      for (const change of rawEntry.changes) {
        if (change?.field !== 'leadgen' || !change.value || typeof change.value !== 'object') {
          continue;
        }
        let externalId: string;
        try {
          externalId = providerId(change.value.leadgen_id);
        } catch {
          continue;
        }

        const submission = await receiveSubmission(connection, externalId, {
          ...change.value,
          page_id: pageId,
        });
        accepted += 1;

        if (!deferProcessing && (submission.status === 'pending' || submission.status === 'failed')) {
          try {
            await processSubmission(submission.id);
          } catch (procErr) {
            console.warn(
              '[Meta Webhook] Immediate submission processing failed; queued for retry:',
              procErr instanceof Error ? procErr.message : procErr
            );
          }
        }
      }
    }

    return NextResponse.json({ accepted, ignored }, { status: 200 });
  } catch {
    return NextResponse.json({ error: 'Unable to store submission; retry delivery' }, { status: 503 });
  }
}
