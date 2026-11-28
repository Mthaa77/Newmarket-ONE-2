import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, requireCap } from '@/lib/server/actor'
import { audit, nextRef, notify, propertyRoleUserIds } from '@/lib/server/audit'

const BLOCKING = ['PROVISIONAL_HOLD', 'APPROVED', 'CONFIRMED']

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireCap(actor, 'exhibitions.manage')
    const space = await db.exhibitionSpace.findUnique({ where: { id } })
    if (!space || !space.active) throw new ApiError(404, 'NOT_FOUND', 'Exhibition space not found.')
    const body = await req.json()
    const { startsAt, endsAt, applicantName, applicantEmail, activity } = body
    if (!startsAt || !endsAt || !applicantName || !activity) {
      throw new ApiError(422, 'VALIDATION', 'Dates, applicant and activity are required.')
    }
    const start = new Date(startsAt)
    const end = new Date(endsAt)
    if (end <= start) throw new ApiError(422, 'VALIDATION', 'The end must be after the start.')

    // Transactional overlap prevention: re-check inside the transaction (SQLite serialises writes).
    const booking = await db.$transaction(async (tx) => {
      const overlapping = await tx.exhibitionBooking.findFirst({
        where: {
          spaceId: space.id,
          status: { in: BLOCKING },
          startsAt: { lt: end },
          endsAt: { gt: start },
        },
      })
      if (overlapping) throw new ApiError(409, 'BOOKING_CONFLICT', `${overlapping.refCode} (${overlapping.status.replaceAll('_', ' ').toLowerCase()}) already occupies this space for the selected period.`)
      const blackout = await tx.spaceBlackout.findFirst({
        where: { propertyId: space.propertyId, active: true, OR: [{ spaceId: space.id }, { spaceId: null }], startsAt: { lt: end }, endsAt: { gt: start } },
      })
      if (blackout) throw new ApiError(409, 'BOOKING_CONFLICT', `The space is blacked out: ${blackout.reason}.`)
      const year = actor.scenarioNow.getFullYear()
      const refCode = await nextRef('BK', space.propertyId, year)
      return tx.exhibitionBooking.create({
        data: {
          spaceId: space.id, propertyId: space.propertyId, refCode,
          startsAt: start, endsAt: end, applicantName, applicantEmail: applicantEmail ?? '',
          activity, status: 'REQUESTED', createdBy: actor.id,
        },
      })
    })

    await audit({ actor, action: 'booking.requested', resourceType: 'booking', resourceId: booking.id, propertyId: space.propertyId, summary: `${booking.refCode} requested for ${space.name}` })
    const managers = await propertyRoleUserIds(space.propertyId, ['MARKETING_LEAD', 'CENTRE_MANAGER'])
    await notify({ userIds: managers, title: `Exhibition request — ${booking.refCode}`, body: `${activity} in ${space.name}`, kind: 'CAMPAIGN', entityRef: booking.refCode, excludeUserId: actor.id })
    return ok({ id: booking.id, refCode: booking.refCode }, 201)
  } catch (err) {
    return errorResponse(err)
  }
}
