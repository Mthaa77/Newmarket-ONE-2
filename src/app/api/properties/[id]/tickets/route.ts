import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, ownedOccupancyIds, requireCap } from '@/lib/server/actor'
import { audit, idempotentReplay, idempotentStore, nextRef, notify, occupancyMemberUserIds, propertyRoleUserIds, simpleHash } from '@/lib/server/audit'

const OPEN_TICKET_STATES = ['SUBMITTED', 'TRIAGED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_VERIFICATION', 'REOPENED']

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    const canSeeAll = actor.caps.has('tickets.view.all')
    const canSeeOwn = actor.caps.has('tickets.view.own')
    const canSeeAssigned = actor.caps.has('tickets.view.assigned')
    if (!canSeeAll && !canSeeOwn && !canSeeAssigned) {
      throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
    }
    const url = new URL(req.url)
    const state = url.searchParams.get('state') ?? ''
    const priority = url.searchParams.get('priority') ?? ''
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const overdueOnly = url.searchParams.get('overdue') === '1'
    const mineOnly = url.searchParams.get('mine') === '1'
    const now = actor.scenarioNow

    let tickets = await db.ticket.findMany({
      where: { propertyId: id },
      include: {
        occupancy: { include: { retailer: true } },
        unit: true,
        workOrders: { include: { contractor: true } },
        reporter: { select: { displayName: true } },
      },
      orderBy: { createdAt: 'desc' },
    })

    if (!canSeeAll) {
      const ownIds = canSeeOwn ? ownedOccupancyIds(actor, id) : []
      const contractorRow = await db.contractor.findFirst({ where: { userId: actor.id } })
      tickets = tickets.filter((t) => {
        if (canSeeOwn && ownIds.includes(t.occupancyId ?? '')) return true
        if (t.reporterUserId === actor.id) return true
        if (canSeeAssigned && contractorRow && t.workOrders.some((w) => w.contractorId === contractorRow.id)) return true
        return false
      })
    }
    // 'mine' narrows to reported-by-me for store-side roles only; contractor scoping already handles assignment.
    if (mineOnly && canSeeOwn && !canSeeAssigned) tickets = tickets.filter((t) => t.reporterUserId === actor.id)
    if (state) tickets = tickets.filter((t) => t.state === state)
    if (priority) tickets = tickets.filter((t) => t.priority === priority)
    if (overdueOnly) tickets = tickets.filter((t) => t.slaDueAt && t.slaDueAt < now && OPEN_TICKET_STATES.includes(t.state))
    if (q) tickets = tickets.filter((t) => t.title.toLowerCase().includes(q) || t.refCode.toLowerCase().includes(q) || t.locationLabel.toLowerCase().includes(q))

    const canTriage = actor.caps.has('tickets.triage')
    return ok({
      canTriage, canVerify: actor.caps.has('tickets.verify'), canAssign: actor.caps.has('tickets.assign'), canCreate: actor.caps.has('tickets.create'),
      openCount: tickets.filter((t) => OPEN_TICKET_STATES.includes(t.state)).length,
      overdueCount: tickets.filter((t) => t.slaDueAt && t.slaDueAt < now && OPEN_TICKET_STATES.includes(t.state)).length,
      items: tickets.slice(0, 60).map((t) => ({
        id: t.id,
        refCode: t.refCode,
        title: t.title,
        category: t.category,
        state: t.state,
        priority: t.priority,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
        slaDueAt: t.slaDueAt?.toISOString() ?? null,
        overdue: Boolean(t.slaDueAt && t.slaDueAt < now && OPEN_TICKET_STATES.includes(t.state)),
        locationLabel: t.locationLabel,
        retailer: t.occupancy?.retailer.displayName ?? null,
        unitCode: t.unit?.unitCode ?? null,
        reporter: t.reporter?.displayName ?? 'Management',
        assignedTeam: t.assignedTeam,
        contractor: t.workOrders[0]?.contractor.company ?? null,
      })),
    })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireCap(actor, 'tickets.create')
    const body = await req.json()
    const { title, description, category, occupancyId, locationLabel } = body
    if (!title || !description || !category) {
      throw new ApiError(422, 'VALIDATION', 'Title, description and category are required.', {
        ...(!title ? { title: 'Required' } : {}),
        ...(!description ? { description: 'Required' } : {}),
      })
    }

    // Idempotency (demo-grade, scoped to actor + key)
    const idemKey = req.headers.get('idempotency-key') ?? ''
    const bodyHash = simpleHash(JSON.stringify({ title, description, category, occupancyId: occupancyId ?? null }))
    const { replay, conflict } = await idempotentReplay(actor.id, idemKey, bodyHash)
    if (conflict) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'This request key was already used with different content.')
    if (replay) return ok({ id: replay, refCode: (await db.ticket.findUnique({ where: { id: replay } }))?.refCode ?? replay, replayed: true })

    // Scope validation: reporter must own the occupancy (or be staff raising a common-area ticket)
    let occupancyIdResolved: string | null = null
    let unitId: string | null = null
    let location = locationLabel ?? ''
    if (occupancyId) {
      const own = ownedOccupancyIds(actor, id)
      const occupancy = await db.occupancy.findUnique({ where: { id: occupancyId }, include: { unit: true } })
      if (!occupancy || occupancy.propertyId !== id) throw new ApiError(404, 'NOT_FOUND', 'Occupancy not found.')
      if (occupancyId && !own.includes(occupancyId) && !actor.caps.has('tickets.triage')) {
        throw new ApiError(404, 'NOT_FOUND', 'Occupancy not found.')
      }
      occupancyIdResolved = occupancyId
      unitId = occupancy.unitId
      location = location || `${occupancy.unit.unitCode}`
    }

    const year = actor.scenarioNow.getFullYear()
    const refCode = await nextRef('TKT', id, year)
    const ticket = await db.ticket.create({
      data: {
        propertyId: id,
        refCode,
        occupancyId: occupancyIdResolved,
        unitId,
        locationLabel: location || 'Common area',
        title,
        description,
        category,
        priority: 'UNTRIAGED',
        state: 'SUBMITTED',
        reporterUserId: actor.id,
      },
    })
    await db.ticketEvent.create({
      data: { ticketId: ticket.id, actorUserId: actor.id, actorLabel: actor.displayName, kind: 'TRANSITION', toState: 'SUBMITTED', note: 'Request submitted.', occurredAt: actor.scenarioNow },
    })
    await idempotentStore(actor.id, idemKey, bodyHash, ticket.id)
    await audit({ actor, action: 'ticket.created', resourceType: 'ticket', resourceId: ticket.id, propertyId: id, summary: `Ticket ${refCode} submitted: ${title}` })
    const facilitiesUsers = await propertyRoleUserIds(id, ['FACILITIES_LEAD', 'FACILITIES_STAFF'])
    await notify({ userIds: facilitiesUsers, title: `New maintenance request — ${refCode}`, body: `${title} (${location || 'Common area'})`, kind: 'TICKET', entityRef: refCode, excludeUserId: actor.id })
    if (occupancyIdResolved) {
      const memberIds = await occupancyMemberUserIds(occupancyIdResolved)
      await notify({ userIds: memberIds, title: `Maintenance request received — ${refCode}`, body: title, kind: 'TICKET', entityRef: refCode })
    }
    return ok({ id: ticket.id, refCode }, 201)
  } catch (err) {
    return errorResponse(err)
  }
}
