import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, requireCap } from '@/lib/server/actor'

const OPEN_TICKET_STATES = ['SUBMITTED', 'TRIAGED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_VERIFICATION', 'REOPENED']

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireCap(actor, 'map.view')
    const propIds = Array.from(new Set(actor.memberships.map((m) => m.propertyId).filter(Boolean) as string[]))
    if (!propIds.includes(id)) throw new ApiError(404, 'NOT_FOUND', 'Property not found.')
    const now = actor.scenarioNow
    const horizon90 = new Date(now.getTime() + 90 * 86400000)

    const [units, occupancies, openTickets, leases, spaces, activeBookings, blackouts] = await Promise.all([
      db.unit.findMany({ where: { propertyId: id }, orderBy: { unitCode: 'asc' } }),
      db.occupancy.findMany({ where: { propertyId: id, activeTo: null }, include: { retailer: true, unit: true } }),
      db.ticket.findMany({ where: { propertyId: id, state: { in: OPEN_TICKET_STATES } }, select: { unitId: true, occupancyId: true } }),
      db.leaseRef.findMany({ where: { occupancy: { propertyId: id, activeTo: null } }, include: { occupancy: true } }),
      db.exhibitionSpace.findMany({ where: { propertyId: id } }),
      db.exhibitionBooking.findMany({
        where: { propertyId: id, status: { in: ['PROVISIONAL_HOLD', 'APPROVED', 'CONFIRMED'] } },
      }),
      db.spaceBlackout.findMany({ where: { propertyId: id, active: true } }),
    ])

    const occByUnit = new Map(occupancies.map((o) => [o.unitId, o]))
    const ticketsByUnit = new Map<string, number>()
    for (const t of openTickets) {
      if (t.unitId) ticketsByUnit.set(t.unitId, (ticketsByUnit.get(t.unitId) ?? 0) + 1)
      else if (t.occupancyId) {
        const occ = occupancies.find((o) => o.id === t.occupancyId)
        if (occ) ticketsByUnit.set(occ.unitId, (ticketsByUnit.get(occ.unitId) ?? 0) + 1)
      }
    }
    const leaseByUnit = new Map<string, { expiry: string; milestone: string | null; review: boolean }>()
    for (const l of leases) {
      const review = Boolean(
        (l.renewalMilestone && l.renewalMilestone <= horizon90) || (l.leaseExpiry <= horizon90),
      )
      leaseByUnit.set(l.occupancy.unitId, {
        expiry: l.leaseExpiry.toISOString(),
        milestone: l.renewalMilestone?.toISOString() ?? null,
        review,
      })
    }

    const spaceByShape = new Map(spaces.map((s) => [s.mapShapeId, s]))
    const spaceStatus = new Map<string, { status: 'available' | 'booked' | 'blackout'; bookingRef?: string; applicant?: string }>()
    for (const s of spaces) {
      const blackout = blackouts.find((b) => (b.spaceId === s.id || b.spaceId === null) && b.startsAt <= now && b.endsAt >= now)
      const booking = activeBookings
        .filter((b) => b.spaceId === s.id)
        .sort((a, b) => {
          const rank = { CONFIRMED: 0, APPROVED: 1, PROVISIONAL_HOLD: 2 } as Record<string, number>
          return (rank[a.status] ?? 3) - (rank[b.status] ?? 3)
        })[0]
      if (booking) spaceStatus.set(s.mapShapeId, { status: 'booked', bookingRef: booking.refCode, applicant: booking.applicantName })
      else if (blackout) spaceStatus.set(s.mapShapeId, { status: 'blackout' })
      else spaceStatus.set(s.mapShapeId, { status: 'available' })
    }

    return ok({
      units: units.map((u) => {
        const occ = occByUnit.get(u.id)
        const lease = leaseByUnit.get(u.id)
        const space = spaceByShape.get(u.unitCode)
        return {
          shapeId: u.unitCode,
          unitId: u.id,
          label: u.unitCode,
          kind: u.unitType.toLowerCase() as string,
          zone: u.zone,
          areaSqm: u.areaSqm,
          occupancy: occ ? {
            id: occ.id,
            retailer: occ.retailer.displayName,
            category: occ.retailer.category,
            categoryColor: occ.retailer.color,
            tradingStatus: occ.tradingStatus,
          } : null,
          openTickets: ticketsByUnit.get(u.id) ?? 0,
          lease: lease ?? null,
          exhibition: space ? spaceStatus.get(u.unitCode) ?? null : null,
        }
      }),
      asOf: now.toISOString(),
    })
  } catch (err) {
    return errorResponse(err)
  }
}
