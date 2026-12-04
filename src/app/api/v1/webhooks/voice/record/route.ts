import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { processIncomingWebhook } from '@/lib/webhook-helper';
import { transcribeAudioFromUrl } from '@/lib/openai-transcribe';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const result = await processIncomingWebhook(req, 'recording', (p) => {
    return p.recording_id || p.RecordingID || p.recording_url || `rec_${Date.now()}`;
  });

  if (!result.valid) return result.errorResponse!;
  if (result.isDuplicate) {
    return NextResponse.json({ status: 'already_processed' }, { status: 200 });
  }

  const { params, webhookEventId } = result;
  const recordingId = params.recording_id || params.RecordingID || params.recordingId;
  const recordingUrl = params.record_url || params.recording_url || params.RecordUrl;
  const rawDurationSec =
    params.recording_duration ??
    params.RecordingDuration ??
    params.rounded_recording_duration ??
    (params.recording_duration_ms ? Math.round(Number(params.recording_duration_ms) / 1000) : undefined);
  const parsedDuration = rawDurationSec !== undefined ? Number(rawDurationSec) : undefined;
  const isNonPositive = parsedDuration !== undefined && Number.isFinite(parsedDuration) && parsedDuration <= 0;
  const duration =
    parsedDuration !== undefined && Number.isFinite(parsedDuration) && parsedDuration > 0
      ? Math.round(parsedDuration)
      : undefined;
  const callId = req.nextUrl.searchParams.get('callId');
  const callUuid = req.nextUrl.searchParams.get('callUuid') || params.call_uuid || params.CallUUID;
  const organizationHint = req.nextUrl.searchParams.get('orgId') || undefined;

  if (!recordingId || !recordingUrl) {
    return NextResponse.json({ status: 'ignored_missing_data' }, { status: 200 });
  }

  try {
    const call = callId || callUuid
      ? await db.call.findFirst({
          where: { organizationId: organizationHint, ...(callId ? { id: callId } : { plivoCallUuid: callUuid }) },
          include: { recordings: true },
        })
      : null;
    if (!call?.recordingEnabled) {
      if (webhookEventId) {
        await db.webhookEvent.update({ where: { id: webhookEventId }, data: { status: 'ignored', processedAt: new Date() } });
      }
      return NextResponse.json({ status: call ? 'ignored_recording_disabled' : 'ignored_unknown_call' });
    }
    const organizationId = call.organizationId;

    const existingRecordings = call.recordings;
    const hasValidRecording = existingRecordings.some(
      (r) => r.plivoRecordingId !== recordingId && (r.durationSeconds ?? 0) > 0
    );

    if (isNonPositive && hasValidRecording) {
      return NextResponse.json({ status: 'ignored_empty_recording' }, { status: 200 });
    }

    // Remove empty session placeholders when usable audio arrives.
    if (!isNonPositive) {
      const emptyRecIds = existingRecordings
        .filter((r) => r.plivoRecordingId !== recordingId && (r.durationSeconds ?? 0) <= 0)
        .map((r) => r.id);
      if (emptyRecIds.length > 0) {
        await db.recording.deleteMany({ where: { id: { in: emptyRecIds } } });
      }
    }

    const recRecord = await db.recording.upsert({
      where: { plivoRecordingId: recordingId },
      update: { recordingUrl, durationSeconds: duration, status: 'completed' },
      create: {
        organizationId,
        callId: call.id,
        plivoRecordingId: recordingId,
        recordingUrl,
        durationSeconds: duration,
        status: 'completed',
      },
    });

    if (call.transcriptionEnabled && !isNonPositive) {
      transcribeAudioFromUrl(recordingUrl, { organizationId })
        .then(async (whisperResult) => {
          if (!whisperResult.text) return;
          const whisperId = `whisper_${recordingId}`;
          const transcript = {
            text: whisperResult.text,
            status: 'completed',
            wordCount: whisperResult.text.split(/\s+/).filter(Boolean).length,
            source: 'openai_whisper',
            rawPayload: whisperResult.rawPayload,
          };
          await db.transcription.upsert({
            where: { plivoTranscriptionId: whisperId },
            update: transcript,
            create: {
              ...transcript,
              organizationId,
              recordingId: recRecord.id,
              callId: call.id,
              plivoTranscriptionId: whisperId,
              recordingSid: recordingId,
            },
          });
        })
        .catch((e) => console.warn('[Auto-Whisper] Notice:', e.message));
    }

    await db.callEvent.create({
      data: {
        organizationId,
        callId: call.id,
        eventType: 'recording',
        payload: params,
        occurredAt: new Date(),
        webhookEventId,
      },
    });

    if (webhookEventId) {
      await db.webhookEvent.update({
        where: { id: webhookEventId },
        data: { status: 'processed', processedAt: new Date() },
      });
    }
  } catch (err) {
    console.error('Error handling recording webhook:', err);
  }

  return NextResponse.json({ status: 'ok' }, { status: 200 });
}
