import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, getActor, ok, ownedOccupancyIds } from '@/lib/server/actor'

const OPEN_TICKET_STATES = ['SUBMITTED', 'TRIAGED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_VERIFICATION', 'REOPENED']

export async function GET(req: NextRequest) {
  try {
    const actor = await getActor()
    const q = (new URL(req.url).searchParams.get('q') ?? '').trim().toLowerCase()
    if (q.length < 2) return ok({ groups: [] })
    const propertyId = new URL(req.url).searchParams.get('propertyId') ?? ''
    const groups: { type: string; label: string; items: { id: string; title: string; sub: string }[] }[] = []
    const ownIds = ownedOccupancyIds(actor, propertyId)

    // Tenants
    if (actor.caps.has('directory.view.all') || actor.caps.has('directory.view.own')) {
      const occs = await db.occupancy.findMany({
        where: { propertyId, activeTo: null },
        include: { retailer: true, unit: true },
      })
      const scoped = actor.caps.has('directory.view.all') ? occs : occs.filter((o) => ownIds.includes(o.id))
      const hits = scoped.filter((o) => o.retailer.displayName.toLowerCase().includes(q) || o.unit.unitCode.toLowerCase().includes(q)).slice(0, 4)
      if (hits.length) groups.push({ type: 'tenants', label: 'Retailers', items: hits.map((o) => ({ id: o.id, title: o.retailer.displayName, sub: `Unit ${o.unit.unitCode} — ${o.retailer.category}` })) })
    }

    // Tickets
    if (actor.caps.has('tickets.view.all') || actor.caps.has('tickets.view.own') || actor.caps.has('tickets.view.assigned')) {
      let tickets = await db.ticket.findMany({ where: { propertyId }, include: { occupancy: { include: { retailer: true } } }, take: 200, orderBy: { createdAt: 'desc' } })
      const contractorRow = await db.contractor.findFirst({ where: { userId: actor.id } })
      tickets = tickets.filter((t) => {
        if (actor.caps.has('tickets.view.all')) return true
        if (ownIds.includes(t.occupancyId ?? '') || t.reporterUserId === actor.id) return true
        if (contractorRow && t.refCode) return false // contractor scoping applied below via work orders
        return false
      })
      if (actor.caps.has('tickets.view.assigned') && contractorRow && !actor.caps.has('tickets.view.all')) {
        const wos = await db.workOrder.findMany({ where: { contractorId: contractorRow.id }, include: { ticket: { include: { occupancy: { include: { retailer: true } } } } } })
        tickets = wos.map((w) => w.ticket)
      }
      const hits = tickets.filter((t) => t.title.toLowerCase().includes(q) || t.refCode.toLowerCase().includes(q)).slice(0, 4)
      if (hits.length) groups.push({ type: 'tickets', label: 'Maintenance', items: hits.map((t) => ({ id: t.id, title: `${t.refCode} — ${t.title}`, sub: t.state.replaceAll('_', ' ').toLowerCase() })) })
    }

    // Notices
    if (actor.caps.has('notices.view')) {
      const notices = await db.announcement.findMany({ where: { propertyId, status: actor.caps.has('notices.publish') ? { in: ['PUBLISHED', 'SCHEDULED', 'DRAFT'] } : 'PUBLISHED' }, orderBy: { publishedAt: 'desc' }, take: 40 })
      const hits = notices.filter((n) => n.title.toLowerCase().includes(q) || n.refCode.toLowerCase().includes(q)).slice(0, 3)
      if (hits.length) groups.push({ type: 'notices', label: 'Notices', items: hits.map((n) => ({ id: n.id, title: n.title, sub: n.refCode })) })
    }

    // Campaigns
    if (actor.caps.has('campaigns.view.all') || actor.caps.has('campaigns.view.own')) {
      const campaigns = await db.campaign.findMany({ where: { propertyId }, orderBy: { startsAt: 'desc' }, take: 20 })
      const hits = campaigns.filter((c) => c.name.toLowerCase().includes(q) || c.refCode.toLowerCase().includes(q)).slice(0, 3)
      if (hits.length) groups.push({ type: 'campaigns', label: 'Campaigns', items: hits.map((c) => ({ id: c.id, title: c.name, sub: `${c.refCode} — ${c.state}` })) })
    }

    // Exhibitions
    if (actor.caps.has('exhibitions.view')) {
      const bookings = await db.exhibitionBooking.findMany({ where: { propertyId }, include: { space: true }, orderBy: { startsAt: 'desc' }, take: 30 })
      const hits = bookings.filter((b) => b.applicantName.toLowerCase().includes(q) || b.refCode.toLowerCase().includes(q) || b.space.name.toLowerCase().includes(q)).slice(0, 3)
      if (hits.length) groups.push({ type: 'exhibitions', label: 'Exhibitions', items: hits.map((b) => ({ id: b.id, title: `${b.refCode} — ${b.applicantName}`, sub: b.space.name })) })
    }

    // Reporting periods
    if (actor.caps.has('reporting.view.aggregate') || actor.caps.has('reporting.submit') || actor.caps.has('reporting.review')) {
      const periods = await db.reportingPeriod.findMany({ where: { propertyId }, orderBy: [{ year: 'desc' }, { month: 'desc' }], take: 14 })
      const hits = periods.filter((p) => p.label.toLowerCase().includes(q)).slice(0, 3)
      if (hits.length) groups.push({ type: 'reporting', label: 'Reporting', items: hits.map((p) => ({ id: p.id, title: p.label, sub: `${p.state.toLowerCase()} — due ${p.deadline.toISOString().slice(0, 10)}` })) })
    }

    // Incidents
    if (actor.caps.has('security.view')) {
      const incidents = await db.incidentReport.findMany({ where: { propertyId }, orderBy: { occurredAt: 'desc' }, take: 30 })
      const hits = incidents.filter((i) => i.refCode.toLowerCase().includes(q) || i.summary.toLowerCase().includes(q)).slice(0, 3)
      if (hits.length) groups.push({ type: 'incidents', label: 'Security', items: hits.map((i) => ({ id: i.id, title: `${i.refCode} — ${i.category.replaceAll('_', ' ').toLowerCase()}`, sub: i.location })) })
    }

    return ok({ groups })
  } catch (err) {
    return errorResponse(err)
  }
}
