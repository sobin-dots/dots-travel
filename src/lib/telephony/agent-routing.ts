import { db } from '@/lib/db';
import { Prisma, type Call, type Membership } from '@prisma/client';
import { decryptData } from '@/lib/crypto';
import { lockAgency } from '@/lib/lead-intake/service';
import { ASSIGNABLE_ROLES } from '@/lib/enquiry-fields';
import { phoneUnavailableReason } from './phone-readiness';

export interface AgentEndpoint { username: string; password: string; sipUri: string; authId: string; endpointId: string; }
export function decryptAgentEndpoint(value: unknown): AgentEndpoint {
  return JSON.parse(decryptData(value as { ciphertext: string; iv: string; authTag: string }));
}

export function callRoutingState(value: unknown) {
  const data = value && typeof value === 'object' && !Array.isArray(value) ? value as Prisma.JsonObject : {};
  return {
    ...data,
    routedSip: typeof data.routedSip === 'string' ? data.routedSip : null,
    route: typeof data.route === 'string' ? data.route : null,
    responsibleUserId: typeof data.responsibleUserId === 'string' ? data.responsibleUserId : null,
    attemptedUserIds: Array.isArray(data.attemptedUserIds) ? data.attemptedUserIds.filter((id): id is string => typeof id === 'string') : [],
    dialAttempt: typeof data.dialAttempt === 'number' ? data.dialAttempt : 0,
    browserReservationExpiredAt: typeof data.browserReservationExpiredAt === 'string' ? data.browserReservationExpiredAt : null,
  };
}

export function dialAttemptUrl(url: string, attempt: number) {
  const result = new URL(url);
  result.searchParams.set('attempt', String(attempt));
  return result.toString();
}

function availableAgentWhere(organizationId: string): Prisma.MembershipWhereInput {
  return { organizationId, receivesLeads: true, voiceBusy: false,
    voiceEndpoint: { not: Prisma.DbNull }, voicePresenceAt: { gte: new Date(Date.now() - 60_000) },
    user: { status: 'active' }, role: { in: [...ASSIGNABLE_ROLES] } };
}

async function responsibleSalesperson(tx: Prisma.TransactionClient, organizationId: string, phone: string) {
  // Compare the full international number, including country code. Do not match suffixes
  // across countries. Older manually entered contacts may contain spaces or omit '+'.
  const digits = phone.trim().replace(/[\s().+-]/g, '').replace(/^00/, '');
  if (!/^[1-9]\d{6,14}$/.test(digits)) return null;
  const contacts = await tx.$queryRaw<{ id: string; assignedToId: string | null }[]>`
    SELECT id, "assignedToId" FROM contacts WHERE "organizationId" = ${organizationId}
      AND regexp_replace(regexp_replace(phone, '[^0-9]', '', 'g'), '^00', '') = ${digits}
    ORDER BY "assignedAt" DESC NULLS LAST, "createdAt" DESC, id ASC`;
  if (!contacts.length) return null;
  // The enquiry owner recorded on the contact is the authoritative responsible salesperson.
  const owner = contacts.find(c => c.assignedToId);
  if (owner?.assignedToId) return owner.assignedToId;
  // Assignments belong to enquiries. Keep the most recently assigned enquiry's
  // salesperson for returning callers, including completed bookings.
  const lead = await tx.lead.findFirst({ where: { organizationId, contactId: { in: contacts.map(c => c.id) }, assignedToId: { not: null } },
    orderBy: [{ assignedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'asc' }], select: { assignedToId: true } });
  return lead?.assignedToId || null;
}

async function pickNextCallAgent(
  tx: Prisma.TransactionClient,
  organizationId: string,
  excludeUserIds: string[] = []
) {
  const baseWhere: Prisma.MembershipWhereInput = {
    ...availableAgentWhere(organizationId),
    ...(excludeUserIds.length ? { userId: { notIn: excludeUserIds } } : {}),
  };
  const orderBy: Prisma.MembershipOrderByWithRelationInput[] = [
    { lastCallAssignedAt: { sort: 'asc', nulls: 'first' } },
    { id: 'asc' },
  ];
  return tx.membership.findFirst({ where: baseWhere, orderBy });
}

async function reserveAgent(tx: Prisma.TransactionClient, organizationId: string, agent: Membership | null) {
  if (!agent?.voiceEndpoint) return null;
  const sipUri = decryptAgentEndpoint(agent.voiceEndpoint).sipUri;
  const latest = await tx.membership.findFirst({ where: { organizationId, lastCallAssignedAt: { not: null } }, orderBy: { lastCallAssignedAt: 'desc' }, select: { lastCallAssignedAt: true } });
  await tx.membership.update({ where: { id: agent.id }, data: { voiceBusy: true, lastCallAssignedAt: new Date(Math.max(Date.now(), (latest?.lastCallAssignedAt?.getTime() || 0) + 1)) } });
  return sipUri;
}

export async function releaseCallAgentInTransaction(tx: Prisma.TransactionClient, call: Pick<Call, 'organizationId' | 'assignedToId' | 'id'>) {
  if (!call.assignedToId) return;
  const another = await tx.call.count({ where: { organizationId: call.organizationId, assignedToId: call.assignedToId, id: { not: call.id }, endedAt: null, status: { in: ['ringing', 'in-progress'] } } });
  if (!another) await tx.membership.updateMany({ where: { organizationId: call.organizationId, userId: call.assignedToId }, data: { voiceBusy: false } });
}

function isRetryableLockError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: string } | null)?.code;
  return code === 'P2034' || /deadlock detected|40P01|40001/i.test(message);
}

export class InboundRoutingTimeoutError extends Error {}

function isRoutingTimeout(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  return error.code === 'P2024' || error.code === 'P2028' ||
    (error.code === 'P2010' && ['55P03', '57014'].includes(String(error.meta?.code)));
}

export async function reserveInboundCall(input: { organizationId: string; callUuid: string; from: string; to: string; phoneNumberId?: string; forwarded?: boolean }) {
  const deadline = performance.now() + 3000;
  for (let attempt = 0; attempt < 2; attempt++) {
    const remainingMs = Math.floor(deadline - performance.now());
    if (remainingMs <= 500) throw new InboundRoutingTimeoutError('Inbound routing deadline elapsed');
    try {
      return await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT set_config('lock_timeout', '750ms', true), set_config('statement_timeout', '1500ms', true)`;
        // Serialize inbound reservations without waiting on the organization row lock
        // used by lead intake and other CRM updates. Those unrelated writes must not
        // delay Plivo's Answer URL past its short response window.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${input.organizationId}), 1229870412)`;
        const existing = await tx.call.findUnique({ where: { plivoCallUuid: input.callUuid } });
        if (existing) {
          if (existing.organizationId !== input.organizationId) throw new Error('Call organization mismatch');
          return { call: existing, sipUri: callRoutingState(existing.requestedParams).routedSip };
        }
        const responsibleUserId = input.forwarded ? null : await responsibleSalesperson(tx, input.organizationId, input.from);
        const eligible = availableAgentWhere(input.organizationId);
        // Opting out of NEW lead rotation does not remove responsibility for existing contacts.
        const owner = responsibleUserId ? await tx.membership.findFirst({ where: { ...eligible, userId: responsibleUserId } }) : null;
        const agent = input.forwarded
          ? null
          : owner || (await pickNextCallAgent(tx, input.organizationId, responsibleUserId ? [responsibleUserId] : []));
        const sipUri = await reserveAgent(tx, input.organizationId, agent);
        const responsibleMember = responsibleUserId && !owner ? await tx.membership.findFirst({ where: { organizationId: input.organizationId, userId: responsibleUserId }, include: { user: { select: { status: true } } } }) : null;
        const ownerUnavailableReason = responsibleUserId && !owner ? phoneUnavailableReason(responsibleMember) : null;
        let routingReason = input.forwarded ? 'Number forwarding is configured' : owner ? 'Ringing the assigned enquiry owner' : sipUri ? 'Ringing an available team member in rotation' : 'No eligible staff browser was available';
        if (ownerUnavailableReason) routingReason += `. Assigned owner: ${ownerUnavailableReason}`;
        if (!agent && !input.forwarded) routingReason += '. Check staff availability, browser phone readiness and active calls';
        const attemptedUserIds = [...new Set([responsibleUserId, agent?.userId].filter((id): id is string => !!id))];
        const call = await tx.call.create({ data: { organizationId: input.organizationId, phoneNumberId: input.phoneNumberId, plivoCallUuid: input.callUuid,
          from: input.from, to: input.to, direction: 'inbound', assignedToId: sipUri ? agent?.userId : null, status: sipUri || input.forwarded ? 'ringing' : 'missed',
          agentOutcome: sipUri || input.forwarded ? 'ringing' : 'missed', requestedParams: { routedSip: sipUri, responsibleUserId, attemptedUserIds, dialAttempt: 0, routingReason, initialRoutingReason: routingReason,
            route: input.forwarded ? 'forwarded' : owner ? 'assigned_contact' : sipUri ? 'round_robin' : 'no_available_agent' }, recordingEnabled: true, transcriptionEnabled: true } });
        return { call, sipUri };
      }, { maxWait: 500, timeout: remainingMs - 500 });
    } catch (error) {
      if (attempt === 0 && isRetryableLockError(error)) continue;
      if (isRoutingTimeout(error) || isRetryableLockError(error)) {
        throw new InboundRoutingTimeoutError('Unable to reserve an inbound call within the routing budget', { cause: error });
      }
      throw error;
    }
  }
  throw new Error('Failed to reserve inbound call');
}

// The organization lock serializes retries with new calls and presence updates.
// A retry of an older Dial action returns the current reservation without advancing it.
export async function retryInboundCall(input: { organizationId: string; callUuid: string; attempt: number; outcome: 'missed' | 'declined'; callerEnded?: boolean; dialStatus?: string; hangupCause?: string }) {
  return db.$transaction(async tx => {
    await lockAgency(tx, input.organizationId);
    const call = await tx.call.findUnique({ where: { plivoCallUuid: input.callUuid } });
    if (!call || call.organizationId !== input.organizationId) return null;
    const state = callRoutingState(call.requestedParams);
    if (call.endedAt || call.agentAnsweredAt || state.browserReservationExpiredAt || input.attempt > state.dialAttempt) return { call, sipUri: null, hangup: true };
    if (input.attempt < state.dialAttempt) return { call, sipUri: state.routedSip, hangup: false };
    if (input.callerEnded) {
      await tx.call.update({ where: { id: call.id }, data: { status: 'missed', agentOutcome: input.outcome, endedAt: new Date() } });
      await releaseCallAgentInTransaction(tx, call);
      return { call, sipUri: null, hangup: true };
    }
    if (state.route === 'forwarded' || (!state.routedSip && call.agentOutcome !== 'ringing')) return { call, sipUri: null, hangup: false };
    const attempted = [...new Set([...state.attemptedUserIds, ...(call.assignedToId ? [call.assignedToId] : [])])];
    // Retry next available active member across all call-capable roles in round-robin order for both assigned and unassigned calls.
    const next = await pickNextCallAgent(tx, input.organizationId, attempted);
    const sipUri = await reserveAgent(tx, input.organizationId, next);
    const updated = await tx.call.update({ where: { id: call.id }, data: {
      ...(sipUri ? { assignedToId: next!.userId } : {}),
      status: sipUri ? 'ringing' : 'missed', agentOutcome: sipUri ? 'ringing' : input.outcome,
      requestedParams: { ...state, routedSip: sipUri, dialAttempt: state.dialAttempt + 1,
        routingReason: sipUri ? 'Previous browser attempt did not connect; ringing an available backup in rotation' : 'No staff browser connected; voicemail offered',
        lastDialStatus: input.dialStatus || input.outcome, lastDialHangupCause: input.hangupCause || null,
        attemptedUserIds: [...attempted, ...(next ? [next.userId] : [])], route: sipUri ? 'round_robin' : 'no_available_agent' },
    } });
    await releaseCallAgentInTransaction(tx, call);
    return { call: updated, sipUri, hangup: false };
  }, { timeout: 15_000 });
}

export async function recordInboundAnswer(input: { organizationId: string; callUuid: string; attempt: number; completed?: boolean; durationSeconds?: number }) {
  return db.$transaction(async tx => {
    await lockAgency(tx, input.organizationId);
    const call = await tx.call.findUnique({ where: { plivoCallUuid: input.callUuid } });
    if (!call || call.organizationId !== input.organizationId || input.attempt !== callRoutingState(call.requestedParams).dialAttempt) return;
    const endedAt = call.endedAt || (input.completed || callRoutingState(call.requestedParams).browserReservationExpiredAt ? new Date() : null);
    await tx.call.update({ where: { id: call.id }, data: { status: endedAt ? 'completed' : 'in-progress',
      agentOutcome: 'answered', agentAnsweredAt: call.agentAnsweredAt || new Date(), answeredAt: call.answeredAt || new Date(),
      requestedParams: { ...callRoutingState(call.requestedParams), routingReason: endedAt ? 'Browser conversation completed' : 'Salesperson connected in the browser' },
      endedAt, ...(input.durationSeconds !== undefined ? { durationSeconds: input.durationSeconds } : {}) } });
    // Also release calls already marked completed by a status callback.
    if (endedAt) await releaseCallAgentInTransaction(tx, call);
  }, { timeout: 15_000 });
}

export function inboundFinalStatus(call: { direction: string; agentOutcome?: string | null; agentAnsweredAt?: Date | null; status: string }) {
  if (call.direction !== 'inbound') return ['busy', 'failed', 'no-answer', 'timeout', 'canceled'].includes(call.status) ? call.status : 'completed';
  if (!call.agentOutcome) return 'completed';
  return call.agentAnsweredAt || call.agentOutcome === 'answered' ? 'completed' : 'missed';
}
export async function releaseCallAgent(call: { organizationId: string; assignedToId: string | null; id: string }) {
  if (!call.assignedToId) return;
  await db.$transaction(async tx => { await lockAgency(tx, call.organizationId); await releaseCallAgentInTransaction(tx, call); }, { timeout: 15_000 });
}
