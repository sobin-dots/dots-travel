import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { authenticateRequest, logAuditEvent } from '@/lib/api-auth';

export const runtime = 'nodejs';

const UpdateStaffSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100).optional(),
  email: z.string().trim().email('Please enter a valid email address').max(254).transform((value) => value.toLowerCase()).optional(),
  role: z.enum(['admin', 'sales']).optional(),
}).refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update');

type Context = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, context: Context) {
  const { auth, errorResponse } = await authenticateRequest(req, 'admin');
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  const parsed = UpdateStaffSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Invalid staff details' }, { status: 400 });
  }

  const membership = await db.membership.findFirst({
    where: { organizationId: auth!.organizationId, userId: id, role: { not: 'removed' } },
    include: { user: true },
  });
  if (!membership) return NextResponse.json({ error: 'Staff member not found' }, { status: 404 });
  if (membership.role === 'owner' && auth!.role !== 'owner') {
    return NextResponse.json({ error: 'Only an owner can update another owner' }, { status: 403 });
  }
  if (membership.role === 'owner' && parsed.data.role) {
    return NextResponse.json({ error: 'Owner role cannot be changed here' }, { status: 400 });
  }
  if (id === auth!.userId && parsed.data.role && parsed.data.role !== auth!.role) {
    return NextResponse.json({ error: 'You cannot change your own role' }, { status: 400 });
  }

  try {
    const updated = await db.$transaction(async (tx) => {
      if (parsed.data.email && parsed.data.email !== membership.user.email) {
        const duplicate = await tx.user.findUnique({ where: { email: parsed.data.email }, select: { id: true } });
        if (duplicate && duplicate.id !== id) {
          throw new Error('A user with this email address already exists');
        }
      }

      const user = await tx.user.update({
        where: { id },
        data: { ...(parsed.data.name ? { name: parsed.data.name } : {}), ...(parsed.data.email ? { email: parsed.data.email } : {}) },
        select: { id: true, name: true, email: true, status: true, createdAt: true, lastLoginAt: true },
      });
      const updatedMembership = parsed.data.role
        ? await tx.membership.update({
            where: { id: membership.id },
            data: {
              role: parsed.data.role,
              receivesLeads: parsed.data.role === 'sales',
              availableForLeads: parsed.data.role === 'sales',
            },
          })
        : membership;

      await logAuditEvent({
        organizationId: auth!.organizationId,
        actorUserId: auth!.userId,
        action: 'user.update',
        targetType: 'User',
        targetId: id,
        metadata: { fields: Object.keys(parsed.data) },
      });

      return { user, membership: updatedMembership };
    });

    return NextResponse.json({
      user: {
        id: updated.user.id,
        membershipId: updated.membership.id,
        name: updated.user.name,
        email: updated.user.email,
        role: updated.membership.role,
        receivesLeads: updated.membership.receivesLeads,
        status: updated.user.status,
        createdAt: updated.user.createdAt,
        lastLoginAt: updated.user.lastLoginAt,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('email address already exists') || (error as { code?: string })?.code === 'P2002') {
      return NextResponse.json({ error: 'A user with this email address already exists' }, { status: 409 });
    }
    console.error('Update staff error:', error);
    return NextResponse.json({ error: 'Could not update staff member' }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, context: Context) {
  const { auth, errorResponse } = await authenticateRequest(_req, 'admin');
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (id === auth!.userId) return NextResponse.json({ error: 'You cannot remove your own account' }, { status: 400 });

  const membership = await db.membership.findFirst({
    where: { organizationId: auth!.organizationId, userId: id, role: { not: 'removed' } },
  });
  if (!membership) return NextResponse.json({ error: 'Staff member not found' }, { status: 404 });
  if (membership.role === 'owner') {
    return NextResponse.json({ error: 'Owner accounts cannot be removed from the staff team' }, { status: 403 });
  }

  await db.$transaction(async (tx) => {
    await tx.membership.update({
      where: { id: membership.id },
      data: { role: 'removed', receivesLeads: false, availableForLeads: false, voiceEndpoint: Prisma.DbNull, voicePresenceAt: null, voiceBusy: false },
    });
    await logAuditEvent({
      organizationId: auth!.organizationId,
      actorUserId: auth!.userId,
      action: 'user.remove',
      targetType: 'User',
      targetId: id,
      metadata: { previousRole: membership.role },
    });
  });

  return NextResponse.json({ success: true });
}
