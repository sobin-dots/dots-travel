type PhoneMember = {
  role: string; receivesLeads: boolean; availableForLeads: boolean; voiceBusy: boolean;
  voiceEndpoint: unknown; voicePresenceAt: Date | null; user: { status: string };
};

export function phoneUnavailableReason(member: PhoneMember | null) {
  if (!member) return 'Staff membership not found';
  if (member.user.status !== 'active') return 'Staff account is disabled';
  if (!['owner', 'admin', 'operator', 'sales'].includes(member.role)) return 'Staff role cannot receive calls';
  if (!member.receivesLeads) return 'Receives Leads is switched off in lead and call rotation';
  if (!member.voiceEndpoint) return 'Browser phone has not been configured';
  if (!member.voicePresenceAt || member.voicePresenceAt.getTime() < Date.now() - 60_000) return 'Browser phone is offline or its presence has expired';
  if (member.voiceBusy) return 'Staff browser is busy or has a reserved incoming call';
  return null;
}

export function phoneReadiness(member: PhoneMember) {
  const reason = phoneUnavailableReason(member);
  return {
    canReceiveAssignedCalls: !reason,
    canReceiveNewCalls: !reason,
    reason: reason || 'Ready for incoming calls',
    available: member.receivesLeads,
    receivesLeads: member.receivesLeads,
    busy: member.voiceBusy,
  };
}
