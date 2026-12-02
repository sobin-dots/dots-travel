import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { processIncomingWebhook, resolveRequestBaseUrl } from '@/lib/webhook-helper';
import { PlivoXmlBuilder } from '@/lib/telephony/xml/builder';
import { callRoutingState, dialAttemptUrl, InboundRoutingTimeoutError, reserveInboundCall } from '@/lib/telephony/agent-routing';
import { normalizeDialablePhone } from '@/lib/telephony/call-callback';
import {
  resolveTenantPlivoIntegration,
  resolveOrgWebhookUrls,
} from '@/lib/integrations/credentials-manager';

export const runtime = 'nodejs';

type AnswerTiming = { callUuid?: string; webhookMs?: number; lookupMs?: number; routingMs?: number };

export async function handleAnswer(req: NextRequest) {
  const startedAt = performance.now();
  const timing: AnswerTiming = {};
  let status = 500;
  try {
    const response = await buildAnswer(req, timing);
    status = response.status;
    return response;
  } catch (error) {
    if (!(error instanceof InboundRoutingTimeoutError)) throw error;
    status = 503;
    return NextResponse.json({ error: 'Inbound call routing is temporarily busy' }, { status });
  } finally {
    const totalMs = Math.round(performance.now() - startedAt);
    if (totalMs >= 1000 || status >= 500) {
      console.warn('[Plivo Answer] Slow or failed response', { ...timing, totalMs, status });
    }
  }
}

async function buildAnswer(req: NextRequest, timing: AnswerTiming) {
  const webhookStartedAt = performance.now();
  const result = await processIncomingWebhook(req, 'voice', (p) => {
    return `${p.CallUUID || p.call_uuid || 'unknown'}_answer`;
  });
  timing.webhookMs = Math.round(performance.now() - webhookStartedAt);

  if (!result.valid) return result.errorResponse!;

  const { params, isDuplicate, webhookEventId } = result;
  const callUuid = params.CallUUID || params.call_uuid;
  timing.callUuid = typeof callUuid === 'string' ? callUuid : undefined;
  const lookupStartedAt = performance.now();

  const urlObj = new URL(req.url);
  const mode = urlObj.searchParams.get('mode') || params.mode || 'default';
  const forwardTo = urlObj.searchParams.get('forwardTo') || params.forwardTo;

  const requestBase = resolveRequestBaseUrl(req, urlObj.host);

  const queryOrgId = urlObj.searchParams.get('orgId') || params.orgId;
  const destinationNumber = params.To || params.to;
  const rawFrom = String(params.From || params.from || '');
  const parentAuthId = params.ParentAuthID || params.authId || params.AuthId;
  const customCallerIdHeader = params['X-PH-callerId'] || params['x-ph-callerid'];

  // Resolve tenant Plivo integration strictly from the database (Settings -> Platform & BYOK)
  const scopedIntegration = result.scopedPlivoIntegration;
  const tenantPlivo = scopedIntegration?.credentials.authId && scopedIntegration.credentials.authToken
    ? { organizationId: scopedIntegration.organizationId, integration: scopedIntegration }
    : await resolveTenantPlivoIntegration({
        organizationId: queryOrgId,
        parentAuthId,
        phoneNumber: customCallerIdHeader || destinationNumber,
      });

  let resolvedOrgId = tenantPlivo?.organizationId;
  if (!resolvedOrgId && queryOrgId) {
    const org = await db.organization.findFirst({
      where: { OR: [{ id: queryOrgId }, { slug: queryOrgId }] },
      select: { id: true },
    });
    resolvedOrgId = org?.id;
  }

  const lookupNumber = customCallerIdHeader || destinationNumber;
  const cleanNumber = String(lookupNumber || '').replace(/\D/g, '');
  const phoneRecord = lookupNumber
    ? await db.phoneNumber.findFirst({
      where: {
        organizationId: resolvedOrgId,
        OR: [
          { e164: lookupNumber },
          ...(cleanNumber ? [{ e164: `+${cleanNumber}` }, { e164: cleanNumber }] : []),
        ],
      },
      select: { id: true, organizationId: true, e164: true, forwardTo: true },
    })
    : null;
  timing.lookupMs = Math.round(performance.now() - lookupStartedAt);

  const effectiveOrgId = resolvedOrgId || phoneRecord?.organizationId;
  if (!effectiveOrgId) return NextResponse.json({ error: 'No organization matched this call' }, { status: 404 });
  const plivoCreds = tenantPlivo?.integration?.credentials || {};
  const plivoMeta = tenantPlivo?.integration?.metadata || {};

  // Resolve live request origin over stale DB webhook URLs (e.g. old local/ngrok tunnels)
  const resolved = effectiveOrgId
    ? resolveOrgWebhookUrls(effectiveOrgId, requestBase, plivoMeta)
    : null;
  const effectiveBaseUrl = resolved?.effectiveBaseUrl || requestBase.trim().replace(/\/+$/, '');
  const orgWebhookUrls = resolved?.webhookUrls || null;

  const recordActionUrl = new URL(
    orgWebhookUrls?.voiceRecord ||
    `${effectiveBaseUrl}/api/v1/webhooks/voice/record?orgId=${effectiveOrgId}`
  );
  const dialActionUrl =
    orgWebhookUrls?.voiceFallback ||
    `${effectiveBaseUrl}/api/v1/webhooks/voice/fallback${effectiveOrgId ? `?orgId=${effectiveOrgId}` : ''}`;

  const builder = new PlivoXmlBuilder();
  let inboundCallHandled = false;
  const dialCallbackUrl = `${effectiveBaseUrl}/api/v1/webhooks/voice/dial?orgId=${effectiveOrgId}`;

  const isBridgeCall = mode === 'bridge';
  // Plivo also marks the PSTN staff leg of a mobile bridge as outbound.
  const isSipEndpointCall = !isBridgeCall && Boolean(
    rawFrom.startsWith('sip:') ||
      /^(?:agent_|a[0-9a-f]{16})/i.test(rawFrom) ||
      params.Direction === 'outbound' ||
      params.direction === 'outbound' ||
      params.CallDirection === 'outbound' ||
      params.callDirection === 'outbound' ||
      customCallerIdHeader
  );
  const outboundCallId = urlObj.searchParams.get('callId');
  const isOutboundCall = isSipEndpointCall || isBridgeCall || !!outboundCallId || mode === 'forward';
  const outboundCall = isOutboundCall && (outboundCallId || callUuid)
    ? await db.call.findFirst({
        where: { organizationId: effectiveOrgId, direction: 'outbound', ...(outboundCallId ? { id: outboundCallId } : { plivoCallUuid: callUuid }) },
      })
    : null;
  const enabledSipOption = (name: string) => Object.entries(params)
    .some(([key, value]) => key.toLowerCase() === `x-ph-${name}` && value === '1');
  const browserRecordingRequested = isSipEndpointCall && !outboundCallId && enabledSipOption('recordcall');
  const recordingEnabled = outboundCall?.recordingEnabled ?? (!isOutboundCall || browserRecordingRequested);
  const transcriptionEnabled = recordingEnabled && (outboundCall?.transcriptionEnabled ?? enabledSipOption('transcribecall'));

  if (outboundCall) recordActionUrl.searchParams.set('callId', outboundCall.id);
  else if (callUuid) recordActionUrl.searchParams.set('callUuid', callUuid);
  const recordConversation = () => {
    if (recordingEnabled) builder.record({
      action: recordActionUrl.toString(),
      startOnDialAnswer: true,
      redirect: false,
      maxLength: 3600,
      recordSession: true,
      recordChannelType: 'mono',
      playBeep: false,
    });
  };

  const resolvedCallerId =
    customCallerIdHeader ||
    plivoCreds.callerId ||
    phoneRecord?.e164 ||
    '';

  if (isSipEndpointCall && destinationNumber) {
    // Outbound call originating from in-browser WebRTC Web Phone
    recordConversation();
    builder.dial(destinationNumber, {
      ...(resolvedCallerId ? { callerId: resolvedCallerId } : {}),
      dialMusic: 'real',
      callbackUrl: dialCallbackUrl,
      callbackMethod: 'POST',
    });
  } else if (isBridgeCall) {
    // Mobile Phone Bridge mode: Plivo called the Staff / Agent's mobile phone first.
    // Now that the agent answered, play a brief whisper and dial the recipient customer (connectTo).
    const targetCustomer = normalizeDialablePhone(urlObj.searchParams.get('connectTo') || params.connectTo);
    if (!targetCustomer || targetCustomer === normalizeDialablePhone(destinationNumber) || targetCustomer === normalizeDialablePhone(forwardTo)) {
      console.warn('[Plivo Answer] Missing or repeated customer number for mobile bridge', { callUuid: timing.callUuid });
      return new NextResponse(builder.hangup().toXml(), { headers: { 'content-type': 'application/xml; charset=utf-8' } });
    }
    const callerId = resolvedCallerId || params.From || params.from || '';
    builder.speak(recordingEnabled ? 'Connecting you to the customer now. This call is recorded.' : 'Connecting you to the customer now.', {
      voice: 'WOMAN',
      language: 'en-US',
    });
    recordConversation();
    builder.dial(targetCustomer, {
      ...(callerId ? { callerId } : {}),
    });
  } else if (mode === 'forward' && forwardTo) {
    const callerId = params.From || params.from || resolvedCallerId;
    builder.speak(recordingEnabled ? 'Connecting you to your live conversation. This call is recorded.' : 'Connecting you to your live conversation.', {
      voice: 'WOMAN',
      language: 'en-US',
    });
    recordConversation();
    builder.dial(forwardTo, { callerId });
  } else if (mode === 'voicemail') {
    if (!recordingEnabled) {
      return new NextResponse(builder.hangup().toXml(), { headers: { 'content-type': 'application/xml; charset=utf-8' } });
    }
    builder
      .speak('Please leave your message after the tone. Press pound when finished.', {
        voice: 'WOMAN',
        language: 'en-US',
      })
      .record({
        maxLength: 120,
        action: recordActionUrl.toString(),
        playBeep: true,
      });
  } else {
    // Inbound call from customer/client to the tenant's Plivo connected number
    const callerPhone = params.From || params.from || resolvedCallerId;
    const targetForward = forwardTo || phoneRecord?.forwardTo;
    if (!callUuid) return NextResponse.json({ error: 'Call UUID required' }, { status: 400 });
    const routingStartedAt = performance.now();
    const reservation = await reserveInboundCall({ organizationId: effectiveOrgId, callUuid, from: callerPhone,
      to: destinationNumber || phoneRecord?.e164 || 'Unknown', phoneNumberId: phoneRecord?.id,
      forwarded: !!targetForward }).finally(() => {
      timing.routingMs = Math.round(performance.now() - routingStartedAt);
    });
    if (reservation.call.endedAt) return new NextResponse(new PlivoXmlBuilder().hangup().toXml(), { headers: { 'content-type': 'application/xml; charset=utf-8' } });
    inboundCallHandled = true;

    if (targetForward) {
      recordConversation();
      builder.dial(targetForward, {
        callerId: callerPhone,
        timeLimit: 3600,
        timeout: 25,
        action: dialActionUrl,
        method: 'POST',
        redirect: true,
        callbackUrl: dialCallbackUrl,
        callbackMethod: 'POST',
      });
    } else {
      const sipEndpoint = reservation.sipUri;

      if (sipEndpoint) {
        // Ring the responsible salesperson first. The Dial action retries available
        // round-robin backups only after this attempt fails.
        recordConversation();
        builder.dial(sipEndpoint, {
          callerId: callerPhone,
          timeLimit: 3600,
          timeout: 15,
          dialMusic: 'real',
          action: dialAttemptUrl(dialActionUrl, callRoutingState(reservation.call.requestedParams).dialAttempt),
          method: 'POST',
          redirect: true,
          callbackUrl: dialAttemptUrl(dialCallbackUrl, callRoutingState(reservation.call.requestedParams).dialAttempt),
          callbackMethod: 'POST',
        });
      } else {
        // No WebRTC SIP endpoint configured -> connect to AI agent voicemail
        builder
          .speak(
            'Hello! Welcome to 3dots AI Travel Concierge. Our travel specialists are currently assisting other travelers. Please describe your dream vacation, destination, dates, and budget after the beep, and we will prepare a personalized itinerary for you.',
            {
              voice: 'WOMAN',
              language: 'en-US',
            }
          )
          .record({
            maxLength: 180,
            action: recordActionUrl.toString(),
            playBeep: true,
          })
          .wait(5);
      }
    }
  }

  const xmlResponse = builder.toXml();

  if (inboundCallHandled && callUuid) {
    // A retry may complete routing after the original request recorded the event and timed out.
    await db.webhookEvent.updateMany({
      where: { provider: 'plivo', kind: 'voice', dedupeKey: `${callUuid}_answer`, signatureValid: true, status: 'received' },
      data: { status: 'processed', processedAt: new Date() },
    });
    return new NextResponse(xmlResponse, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
  }

  // If already processed, return XML without duplicate DB updates
  if (isDuplicate || !callUuid) {
    return new NextResponse(xmlResponse, {
      status: 200,
      headers: { 'content-type': 'application/xml; charset=utf-8' },
    });
  }

  // Update Call state in DB
  try {
    const existingCall = outboundCall ?? await db.call.findFirst({
      where: { plivoCallUuid: callUuid, organizationId: effectiveOrgId },
    });

    if (existingCall) {
      const isOutboundBrowserCall = isSipEndpointCall || existingCall.requestedMode === 'browser';
      const nextStatus = isOutboundBrowserCall
        ? existingCall.answeredAt || existingCall.status === 'in-progress'
          ? 'in-progress'
          : existingCall.endedAt
            ? existingCall.status
            : 'ringing'
        : 'in-progress';
      await db.call.update({
        where: { id: existingCall.id },
        data: {
          status: nextStatus,
          ...(isOutboundBrowserCall ? {} : { answeredAt: existingCall.answeredAt || new Date() }),
        },
      });

      await db.callEvent.create({
        data: {
          organizationId: existingCall.organizationId,
          callId: existingCall.id,
          eventType: 'answer',
          status: nextStatus,
          payload: params,
          occurredAt: new Date(),
          webhookEventId,
        },
      });
    } else if (isSipEndpointCall && !outboundCallId) {
      if (effectiveOrgId) {
        const actorUserId = params['X-PH-actorUserId'] || params['x-ph-actoruserid'] || undefined;
        const actorName = params['X-PH-actorName'] || params['x-ph-actorname'] || undefined;
        const actorEmail = params['X-PH-actorEmail'] || params['x-ph-actoremail'] || undefined;
        await db.call.createMany({
          data: [
            {
              organizationId: effectiveOrgId,
              phoneNumberId: phoneRecord?.id || null,
              plivoCallUuid: callUuid,
              from: resolvedCallerId || 'Unknown',
              to: destinationNumber || 'Unknown',
              direction: 'outbound',
              status: 'ringing',
              recordingEnabled,
              transcriptionEnabled,
              transcriptionLanguage: 'en-US',
              answeredAt: null,
              requestedMode: 'browser',
              requestedParams: actorUserId || actorName || actorEmail
                ? { actorUserId, actorName, actorEmail }
                : undefined,
            },
          ],
          skipDuplicates: true,
        });
        const savedCall = await db.call.findUnique({ where: { plivoCallUuid: callUuid } });
        if (savedCall) {
          await db.callEvent.create({
            data: {
              organizationId: effectiveOrgId,
              callId: savedCall.id,
              eventType: 'answer',
              status: 'ringing',
              payload: params,
              occurredAt: new Date(),
              webhookEventId,
            },
          });
        }
      }
    } else if (!isOutboundCall) {
      // Inbound call from customer to virtual number
      if (effectiveOrgId) {
        const callerPhone = params.From || params.from || 'Unknown Caller';
        const calledNumber = destinationNumber || phoneRecord?.e164 || resolvedCallerId || 'Unknown';
        await db.call.createMany({
          data: [
            {
              organizationId: effectiveOrgId,
              phoneNumberId: phoneRecord?.id || null,
              plivoCallUuid: callUuid,
              from: callerPhone,
              to: calledNumber,
              direction: 'inbound',
              status: 'in-progress',
              recordingEnabled: true,
              transcriptionEnabled: true,
              transcriptionLanguage: 'en-US',
              answeredAt: new Date(),
            },
          ],
          skipDuplicates: true,
        });
        const savedCall = await db.call.findUnique({ where: { plivoCallUuid: callUuid } });
        if (savedCall) {
          await db.callEvent.create({
            data: {
              organizationId: effectiveOrgId,
              callId: savedCall.id,
              eventType: 'answer',
              status: 'in-progress',
              payload: params,
              occurredAt: new Date(),
              webhookEventId,
            },
          });
        }
      }
    }

    if (webhookEventId) {
      await db.webhookEvent.update({
        where: { id: webhookEventId },
        data: { status: 'processed', processedAt: new Date() },
      });
    }
  } catch (err) {
    console.error('Error updating call answer state:', err);
  }

  return new NextResponse(xmlResponse, {
    status: 200,
    headers: { 'content-type': 'application/xml; charset=utf-8' },
  });
}

export async function GET(req: NextRequest) {
  return handleAnswer(req);
}

export async function POST(req: NextRequest) {
  return handleAnswer(req);
}
