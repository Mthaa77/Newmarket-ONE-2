import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, requireCap } from '@/lib/server/actor'

const OPEN_TICKET_STATES = ['SUBMITTED', 'TRIAGED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_VERIFICATION', 'REOPENED']
const RENTABLE = ['ANCHOR', 'INLINE', 'KIOSK']

function median(nums: number[]): number | null {
  if (!nums.length) return null
  const s = [...nums].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return Math.round(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2)
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireCap(actor, 'overview.view')
    const propIds = Array.from(new Set(actor.memberships.map((m) => m.propertyId).filter(Boolean) as string[]))
    if (!propIds.includes(id)) throw new ApiError(404, 'NOT_FOUND', 'Property not found in your authorised scope.')
    const property = await db.property.findUnique({ where: { id } })
    if (!property) throw new ApiError(404, 'NOT_FOUND', 'Property not found.')
    const now = actor.scenarioNow

    // ---- Occupancy (units vs area, distinctly) ----
    // Vacant units are rentable stock awaiting a tenant — include them in the denominator.
    const rentableUnits = await db.unit.findMany({ where: { propertyId: id, unitType: { in: RENTABLE }, status: { in: ['ACTIVE', 'VACANT'] } } })
    const occupancies = await db.occupancy.findMany({
      where: { propertyId: id, activeTo: null },
      include: { retailer: true, unit: true },
    })
    const occByUnit = new Map(occupancies.map((o) => [o.unitId, o]))
    const occupiedUnits = rentableUnits.filter((u) => occByUnit.has(u.id))
    const rentableArea = rentableUnits.reduce((s, u) => s + u.areaSqm, 0)
    const occupiedArea = occupiedUnits.reduce((s, u) => s + u.areaSqm, 0)
    const activeStores = occupancies.filter((o) => o.tradingStatus === 'TRADING').length

    // ---- Category occupancy chart ----
    const categoryMap = new Map<string, { occupied: number; vacant: number }>()
    for (const u of rentableUnits) {
      const o = occByUnit.get(u.id)
      const cat = o?.retailer.category ?? 'Vacant'
      const entry = categoryMap.get(cat) ?? { occupied: 0, vacant: 0 }
      if (o && o.tradingStatus !== 'VACANT') entry.occupied += 1
      else entry.vacant += 1
      categoryMap.set(cat, entry)
    }
    const categoryOccupancy = Array.from(categoryMap.entries()).map(([category, v]) => ({ category, ...v }))

    // ---- Maintenance ----
    const tickets = await db.ticket.findMany({
      where: { propertyId: id },
      include: { events: { orderBy: { occurredAt: 'asc' } } },
    })
    const openTickets = tickets.filter((t) => OPEN_TICKET_STATES.includes(t.state))
    const overdue = openTickets.filter((t) => t.slaDueAt && t.slaDueAt.getTime() < now.getTime())
    const openByState: Record<string, number> = {}
    for (const t of openTickets) openByState[t.state] = (openByState[t.state] ?? 0) + 1

    const ackTimes: number[] = []
    const resTimes: number[] = []
    for (const t of tickets) {
      const triaged = t.events.find((e) => e.toState === 'TRIAGED')
      if (triaged) ackTimes.push((triaged.occurredAt.getTime() - t.createdAt.getTime()) / 3600000)
      if (t.state === 'CLOSED' && t.closedAt) resTimes.push((t.closedAt.getTime() - t.createdAt.getTime()) / 3600000)
    }
    const medianAckHours = median(ackTimes)
    const medianResolutionHours = median(resTimes)

    // ---- Notice acknowledgement (latest published requiring ack) ----
    const publishedNotices = await db.announcement.findMany({
      where: { propertyId: id, status: 'PUBLISHED', requiresAck: true },
      orderBy: { publishedAt: 'desc' },
      include: { recipients: true },
      take: 1,
    })
    let noticeAck: { title: string; acked: number; total: number; rate: number | null } | null = null
    if (publishedNotices.length) {
      const n = publishedNotices[0]
      const acked = n.recipients.filter((r) => r.ackAt).length
      noticeAck = { title: n.title, acked, total: n.recipients.length, rate: n.recipients.length ? Math.round((acked / n.recipients.length) * 100) : null }
    }

    // ---- Campaign participation (active campaign) ----
    const activeCampaign = await db.campaign.findFirst({
      where: { propertyId: id, state: 'OPEN' },
      orderBy: { startsAt: 'desc' },
    })
    let campaignParticipation: { name: string; invited: number; accepted: number; declined: number; submitted: number; approved: number } | null = null
    if (activeCampaign) {
      const [invitations, submissions] = await Promise.all([
        db.campaignInvitation.findMany({ where: { campaignId: activeCampaign.id } }),
        db.campaignSubmission.findMany({ where: { campaignId: activeCampaign.id }, include: { revisions: true } }),
      ])
      campaignParticipation = {
        name: activeCampaign.name,
        invited: invitations.length,
        accepted: invitations.filter((i) => i.state === 'ACCEPTED').length,
        declined: invitations.filter((i) => i.state === 'DECLINED').length,
        submitted: submissions.filter((s) => ['SUBMITTED', 'RESUBMITTED', 'CHANGES_REQUESTED', 'APPROVED'].includes(s.state)).length,
        approved: submissions.filter((s) => s.state === 'APPROVED').length,
      }
    }

    // ---- Reporting period ----
    const openPeriod = await db.reportingPeriod.findFirst({
      where: { propertyId: id, state: { in: ['OPEN', 'REOPENED'] } },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    })
    let reporting: {
      label: string; deadline: string; expected: number; approved: number; submitted: number;
      changesRequested: number; missing: number; completion: number | null; canSeeAggregate: boolean;
    } | null = null
    const canSeeAggregate = actor.caps.has('reporting.view.aggregate') || actor.caps.has('reporting.view.raw')
    if (openPeriod && canSeeAggregate) {
      const returns = await db.salesReturn.findMany({ where: { periodId: openPeriod.id } })
      const approved = returns.filter((r) => r.state === 'APPROVED').length
      const submitted = returns.filter((r) => ['SUBMITTED', 'RESUBMITTED'].includes(r.state)).length
      const changesRequested = returns.filter((r) => ['CHANGES_REQUESTED', 'REJECTED'].includes(r.state)).length
      const missing = returns.filter((r) => r.state === 'MISSING').length
      reporting = {
        label: openPeriod.label,
        deadline: openPeriod.deadline.toISOString(),
        expected: returns.length,
        approved, submitted, changesRequested, missing,
        completion: returns.length ? Math.round((approved / returns.length) * 100) : null,
        canSeeAggregate,
      }
    }

    // ---- Turnover trend (approved returns, closed periods) ----
    let turnoverTrend: { month: string; totalCents: string; approved: number; expected: number; coverage: number | null }[] = []
    if (canSeeAggregate) {
      const periods = await db.reportingPeriod.findMany({
        where: { propertyId: id, state: 'CLOSED' },
        orderBy: [{ year: 'asc' }, { month: 'asc' }],
      })
      for (const p of periods.slice(-6)) {
        const returns = await db.salesReturn.findMany({ where: { periodId: p.id, state: 'APPROVED' }, include: { versions: true } })
        let total = 0n
        for (const r of returns) {
          const v = r.approvedVersionId ? r.versions.find((x) => x.id === r.approvedVersionId) : null
          if (v) total += v.amountCents
        }
        const expected = await db.expectedReturn.count({ where: { periodId: p.id } })
        turnoverTrend.push({
          month: p.label, totalCents: total.toString(), approved: returns.length, expected,
          coverage: expected ? Math.round((returns.length / expected) * 100) : null,
        })
      }
    }

    // ---- Lease milestones & certificates ----
    const leases = await db.leaseRef.findMany({
      where: { occupancy: { propertyId: id, activeTo: null } },
      include: { occupancy: { include: { retailer: true, unit: true } } },
    })
    const horizon120 = now.getTime() + 120 * 86400000
    const milestones = leases
      .filter((l) => l.renewalMilestone && l.renewalMilestone.getTime() >= now.getTime() && l.renewalMilestone.getTime() <= horizon120)
      .sort((a, b) => (a.renewalMilestone?.getTime() ?? 0) - (b.renewalMilestone?.getTime() ?? 0))
      .slice(0, 5)
      .map((l) => ({
        retailer: l.occupancy.retailer.displayName, unit: l.occupancy.unit.unitCode,
        date: l.renewalMilestone?.toISOString() ?? null, expiry: l.leaseExpiry.toISOString(),
      }))
    const certificates = await db.complianceCertificate.findMany({ where: { propertyId: id } })
    const certsExpiring = certificates.filter(
      (c) => c.status === 'EXPIRED' || c.status === 'EXPIRING' ||
        (c.status === 'VALID' && c.expiryDate.getTime() - now.getTime() < 30 * 86400000),
    ).length
    const certsPending = certificates.filter((c) => c.status === 'PENDING_REVIEW').length

    // ---- Exhibitions ----
    const upcomingBookings = await db.exhibitionBooking.findMany({
      where: { propertyId: id, status: { in: ['REQUESTED', 'PROVISIONAL_HOLD', 'APPROVED', 'CONFIRMED'] }, startsAt: { gte: now } },
      orderBy: { startsAt: 'asc' },
      take: 5,
      include: { space: true },
    })

    // ---- Ticket activity (14 days) ----
    const days: { day: string; opened: number; closed: number }[] = []
    for (let i = 13; i >= 0; i--) {
      const day = new Date(now.getTime() - i * 86400000)
      const key = day.toISOString().slice(0, 10)
      const opened = tickets.filter((t) => t.createdAt.toISOString().slice(0, 10) === key).length
      const closed = tickets.filter((t) => t.closedAt?.toISOString().slice(0, 10) === key).length
      days.push({ day: key, opened, closed })
    }

    // ---- Recent activity (scoped audit) ----
    const activity = await db.auditEvent.findMany({
      where: { propertyId: id },
      orderBy: { createdAt: 'desc' },
      take: 10,
    })

    return ok({
      property: { id: property.id, name: property.name, brandName: property.brandName, slug: property.slug },
      asOf: now.toISOString(),
      occupancy: {
        rentableUnits: rentableUnits.length,
        occupiedUnits: occupiedUnits.length,
        occupancyRate: rentableUnits.length ? Math.round((occupiedUnits.length / rentableUnits.length) * 100) : null,
        rentableArea: Math.round(rentableArea),
        occupiedArea: Math.round(occupiedArea),
        areaRate: rentableArea ? Math.round((occupiedArea / rentableArea) * 100) : null,
        activeStores,
        vacantUnits: rentableUnits.filter((u) => !occByUnit.has(u.id)).map((u) => ({ unitCode: u.unitCode, zone: u.zone, areaSqm: u.areaSqm })),
      },
      maintenance: { open: openTickets.length, byState: openByState, overdue: overdue.length, medianAckHours, medianResolutionHours },
      noticeAck,
      campaignParticipation,
      reporting,
      turnoverTrend,
      leaseMilestones: milestones,
      certificates: { expiring: certsExpiring, pending: certsPending },
      upcomingBookings: upcomingBookings.map((b) => ({
        id: b.id, refCode: b.refCode, space: b.space.name, status: b.status,
        startsAt: b.startsAt.toISOString(), endsAt: b.endsAt.toISOString(), applicant: b.applicantName,
      })),
      ticketActivity: days,
      categoryOccupancy,
      activity: activity.map((a) => ({
        id: a.id, action: a.action, actorLabel: a.actorLabel, summary: a.summary, createdAt: a.createdAt.toISOString(),
      })),
    })
  } catch (err) {
    return errorResponse(err)
  }
}
