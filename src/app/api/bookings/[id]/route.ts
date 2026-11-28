import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, requireCap } from '@/lib/server/actor'
import { audit, notify, propertyRoleUserIds } from '@/lib/server/audit'

const BLOCKING = ['PROVISIONAL_HOLD', 'APPROVED', 'CONFIRMED']

// Permitted booking transitions — requests are reviewed before any commitment.
const TRANSITIONS: Record<string, { to: string; label: string }[]> = {
  REQUESTED: [
    { to: 'PROVISIONAL_HOLD', label: 'Place provisional hold' },
    { to: 'REJECTED', label: 'Reject' },
  ],
  PROVISIONAL_HOLD: [
    { to: 'APPROVED', label: 'Approve' },
    { to: 'REJECTED', label: 'Reject' },
  ],
  APPROVED: [
    { to: 'CONFIRMED', label: 'Confirm booking' },
    { to: 'CANCELLED', label: 'Cancel' },
  ],
  CONFIRMED: [
    { to: 'COMPLETED', label: 'Complete' },
    { to: 'CANCELLED', label: 'Cancel' },
  ],
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireCap(actor, 'exhibitions.manage')
    const booking = await db.exhibitionBooking.findUnique({ where: { id }, include: { space: true } })
    if (!booking) throw new ApiError(404, 'NOT_FOUND', 'Booking not found.')
    const body = await req.json()
    const toState = String(body.toState ?? '')
    const rule = (TRANSITIONS[booking.status] ?? []).find((t) => t.to === toState)
    if (!rule) throw new ApiError(409, 'INVALID_STATE', `Cannot move this booking from ${booking.status} to ${toState}.`)
    if (booking.version !== Number(body.version)) throw new ApiError(409, 'VERSION_CONFLICT', 'This booking changed. Refresh and try again.')
    const reason = String(body.reason ?? '').trim()
    if ((toState === 'REJECTED' || toState === 'CANCELLED') && !reason) {
      throw new ApiError(422, 'VALIDATION', 'A reason is required when rejecting or cancelling.')
    }

    // Confirming must re-verify no blocking overlap appeared in the meantime.
    if (toState === 'CONFIRMED' || toState === 'APPROVED') {
      const overlap = await db.exhibitionBooking.findFirst({
        where: {
          spaceId: booking.spaceId,
          status: { in: BLOCKING },
          id: { not: booking.id },
          startsAt: { lt: booking.endsAt },
          endsAt: { gt: booking.startsAt },
        },
      })
      if (overlap) throw new ApiError(409, 'BOOKING_CONFLICT', `${overlap.refCode} blocks this interval.`)
    }

    const update: Record<string, unknown> = { status: toState, version: { increment: 1 } }
    if (toState === 'PROVISIONAL_HOLD') update.holdUntil = new Date(actor.scenarioNow.getTime() + 2 * 86400000)
    if (toState === 'APPROVED') update.quoteRef = booking.quoteRef ?? `Q-${String(1200 + (await db.exhibitionBooking.count({ where: { propertyId: booking.propertyId } })))}`
    if ((toState === 'COMPLETED' || toState === 'CANCELLED' || toState === 'REJECTED')) update.holdUntil = null
    await db.exhibitionBooking.update({ where: { id }, data: update })
    await audit({
      actor, action: 'booking.status_changed', resourceType: 'booking', resourceId: booking.id, propertyId: booking.propertyId,
      summary: `${booking.refCode}: ${booking.status} → ${toState}${reason ? ` (${reason})` : ''}`,
    })
    if (toState === 'CONFIRMED') {
      await notify({
        userIds: await propertyRoleUserIds(booking.propertyId, ['CENTRE_MANAGER']),
        title: `Booking confirmed — ${booking.refCode}`,
        body: `${booking.applicantName} in ${booking.space.name}`,
        kind: 'CAMPAIGN', entityRef: booking.refCode, excludeUserId: actor.id,
      })
    }
    return ok({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
