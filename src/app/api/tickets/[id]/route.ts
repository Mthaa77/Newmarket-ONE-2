import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, ownedOccupancyIds, requireAnyCap } from '@/lib/server/actor'
import { audit, notify, occupancyMemberUserIds, propertyRoleUserIds } from '@/lib/server/audit'

const OPEN_TICKET_STATES = ['SUBMITTED', 'TRIAGED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_VERIFICATION', 'REOPENED']

// Authorised state machine — mirrors the proposed maintenance workflow.
const TRANSITIONS: Record<string, { to: string; cap: 'tickets.triage' | 'tickets.assign' | 'tickets.verify' | 'tickets.view.assigned'; needPriority?: boolean; needReason?: boolean; who?: string }[]> = {
  SUBMITTED: [
    { to: 'TRIAGED', cap: 'tickets.triage', needPriority: true },
    { to: 'CANCELLED', cap: 'tickets.triage', needReason: true },
  ],
  TRIAGED: [
    { to: 'ASSIGNED', cap: 'tickets.assign' },
    { to: 'CANCELLED', cap: 'tickets.triage', needReason: true },
  ],
  ASSIGNED: [
    { to: 'IN_PROGRESS', cap: 'tickets.view.assigned', who: 'worker' },
  ],
  IN_PROGRESS: [
    { to: 'AWAITING_VERIFICATION', cap: 'tickets.view.assigned', who: 'worker', needReason: true },
  ],
  AWAITING_VERIFICATION: [
    { to: 'CLOSED', cap: 'tickets.verify' },
    { to: 'IN_PROGRESS', cap: 'tickets.verify', needReason: true },
  ],
  CLOSED: [
    { to: 'REOPENED', cap: 'tickets.verify', needReason: true },
  ],
  REOPENED: [
    { to: 'TRIAGED', cap: 'tickets.triage', needPriority: true },
    { to: 'CANCELLED', cap: 'tickets.triage', needReason: true },
  ],
  CANCELLED: [],
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireAnyCap(actor, ['tickets.view.all', 'tickets.view.own', 'tickets.view.assigned'])
    const ticket = await db.ticket.findUnique({
      where: { id },
      include: {
        occupancy: { include: { retailer: true, unit: true } },
        unit: true,
        events: { orderBy: { occurredAt: 'asc' } },
        workOrders: { include: { contractor: true } },
        reporter: { select: { displayName: true } },
      },
    })
    if (!ticket) throw new ApiError(404, 'NOT_FOUND', 'Ticket not found.')
    const ticketDocuments = await db.documentRecord.findMany({ where: { associatedType: 'TICKET', associatedId: id } })
    const now = actor.scenarioNow

    // Scope check
    const contractorRow = await db.contractor.findFirst({ where: { userId: actor.id } })
    const isAssignedWorker = Boolean(contractorRow && ticket.workOrders.some((w) => w.contractorId === contractorRow.id))
    const ownIds = ownedOccupancyIds(actor, ticket.propertyId)
    const isReporter = ticket.reporterUserId === actor.id
    const canViewAll = actor.caps.has('tickets.view.all') || (actor.caps.has('tickets.view.own') && ownIds.includes(ticket.occupancyId ?? ''))
    if (!canViewAll && !(isAssignedWorker && actor.caps.has('tickets.view.assigned')) && !isReporter) {
      throw new ApiError(404, 'NOT_FOUND', 'Ticket not found.')
    }

    const allowedTargets = (TRANSITIONS[ticket.state] ?? [])
      .filter((t) => (t.who === 'worker' ? isAssignedWorker || actor.caps.has('tickets.assign') : actor.caps.has(t.cap)))
      .map((t) => t.to)

    const wo = ticket.workOrders[0]
    return ok({
      ticket: {
        id: ticket.id, refCode: ticket.refCode, title: ticket.title, description: ticket.description,
        category: ticket.category, state: ticket.state, priority: ticket.priority,
        locationLabel: ticket.locationLabel, createdAt: ticket.createdAt.toISOString(),
        slaDueAt: ticket.slaDueAt?.toISOString() ?? null,
        overdue: Boolean(ticket.slaDueAt && ticket.slaDueAt < now && OPEN_TICKET_STATES.includes(ticket.state)),
        version: ticket.version,
        reporter: ticket.reporter?.displayName ?? 'Management',
        retailer: ticket.occupancy?.retailer.displayName ?? null,
        unitCode: ticket.unit?.unitCode ?? ticket.occupancy?.unit.unitCode ?? null,
      },
      events: ticket.events.map((e) => ({
        id: e.id, kind: e.kind, actorLabel: e.actorLabel, fromState: e.fromState, toState: e.toState,
        note: e.note, occurredAt: e.occurredAt.toISOString(),
      })),
      workOrder: wo ? {
        id: wo.id, status: wo.status, contractor: wo.contractor.company,
        assignedAt: wo.assignedAt.toISOString(), acceptedAt: wo.acceptedAt?.toISOString() ?? null,
        startedAt: wo.startedAt?.toISOString() ?? null, completedAt: wo.completedAt?.toISOString() ?? null,
        evidenceNote: wo.evidenceNote, version: wo.version,
        isMine: Boolean(contractorRow && wo.contractorId === contractorRow.id),
      } : null,
      documents: ticketDocuments.filter((d) => d.scanStatus === 'CLEAN').map((d) => ({ id: d.id, name: d.name, kind: d.kind })),
      allowedTargets,
      canComment: canViewAll || isAssignedWorker,
      canTriage: actor.caps.has('tickets.triage'),
      canAssign: actor.caps.has('tickets.assign'),
      canVerify: actor.caps.has('tickets.verify'),
      contractors: (actor.caps.has('tickets.assign') ? await db.contractor.findMany({ where: { propertyId: ticket.propertyId, status: 'ACTIVE' } }) : []).map((c) => ({ id: c.id, company: c.company, trades: JSON.parse(c.trades) as string[] })),
    })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    const body = await req.json()
    const ticket = await db.ticket.findUnique({ where: { id }, include: { workOrders: { include: { contractor: true } } } })
    if (!ticket) throw new ApiError(404, 'NOT_FOUND', 'Ticket not found.')

    const contractorRow = await db.contractor.findFirst({ where: { userId: actor.id } })
    const isAssignedWorker = Boolean(contractorRow && ticket.workOrders.some((w) => w.contractorId === contractorRow.id))
    const isReporter = ticket.reporterUserId === actor.id
    const ownIds = ownedOccupancyIds(actor, ticket.propertyId)
    const canViewAll = actor.caps.has('tickets.view.all') || (actor.caps.has('tickets.view.own') && ownIds.includes(ticket.occupancyId ?? ''))

    if (body.action === 'comment') {
      if (!canViewAll && !isAssignedWorker) throw new ApiError(404, 'NOT_FOUND', 'Ticket not found.')
      const note = String(body.note ?? '').trim()
      if (!note) throw new ApiError(422, 'VALIDATION', 'Comment text is required.')
      await db.ticketEvent.create({ data: { ticketId: ticket.id, actorUserId: actor.id, actorLabel: actor.displayName, kind: 'COMMENT', note, occurredAt: actor.scenarioNow } })
      return ok({ ok: true })
    }

    if (body.action === 'assign') {
      if (!actor.caps.has('tickets.assign')) throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
      if (!['TRIAGED', 'REOPENED', 'SUBMITTED'].includes(ticket.state) && ticket.state !== 'ASSIGNED') {
        throw new ApiError(409, 'INVALID_STATE', 'This ticket cannot be assigned in its current state.')
      }
      if (ticket.version !== Number(body.version)) throw new ApiError(409, 'VERSION_CONFLICT', 'This ticket changed. Refresh and try again.')
      const { contractorId, team, priority, slaDays } = body
      if (!contractorId && !team) throw new ApiError(422, 'VALIDATION', 'Choose a contractor or internal team.')
      const data: Record<string, unknown> = { version: { increment: 1 } }
      if (priority) data.priority = priority
      if (slaDays) data.slaDueAt = new Date(actor.scenarioNow.getTime() + Number(slaDays) * 86400000)
      if (team) data.assignedTeam = team
      let contractorCompany = ''
      if (contractorId) {
        const c = await db.contractor.findUnique({ where: { id: contractorId } })
        if (!c || c.propertyId !== ticket.propertyId) throw new ApiError(404, 'NOT_FOUND', 'Contractor not found.')
        contractorCompany = c.company
        data.assignedTeam = team ?? 'Contractor'
        if (!ticket.workOrders.length) {
          await db.workOrder.create({ data: { ticketId: ticket.id, contractorId, assignedBy: actor.id } })
        } else {
          await db.workOrder.update({ where: { id: ticket.workOrders[0].id }, data: { contractorId, status: 'ASSIGNED', assignedAt: actor.scenarioNow } })
        }
      }
      const nextState = ticket.state === 'SUBMITTED' ? 'TRIAGED' : 'ASSIGNED'
      if (ticket.state === 'SUBMITTED') await db.ticket.update({ where: { id }, data: { ...data, state: 'TRIAGED' } })
      else await db.ticket.update({ where: { id }, data: { ...data, state: 'ASSIGNED' } })
      await db.ticketEvent.create({
        data: {
          ticketId: ticket.id, actorUserId: actor.id, actorLabel: actor.displayName, kind: 'ASSIGNMENT',
          fromState: ticket.state, toState: contractorId ? 'ASSIGNED' : nextState,
          note: contractorCompany ? `Assigned to ${contractorCompany}` : `Assigned to internal ${team}`,
          occurredAt: actor.scenarioNow,
        },
      })
      if (contractorId) {
        const c = await db.contractor.findUnique({ where: { id: contractorId } })
        if (c?.userId) await notify({ userIds: [c.userId], title: `Job assigned — ${ticket.refCode}`, body: ticket.title, kind: 'WORK_ORDER', entityRef: ticket.refCode })
      }
      await audit({ actor, action: 'ticket.assigned', resourceType: 'ticket', resourceId: ticket.id, propertyId: ticket.propertyId, summary: `${ticket.refCode} assigned${contractorCompany ? ` to ${contractorCompany}` : ` to ${team}`}` })
      return ok({ ok: true })
    }

    if (body.action === 'transition') {
      const toState = String(body.toState ?? '')
      const rule = (TRANSITIONS[ticket.state] ?? []).find((t) => t.to === toState)
      if (!rule) throw new ApiError(409, 'INVALID_STATE', `Cannot move this ticket from ${ticket.state} to ${toState}.`)
      const permitted = rule.who === 'worker' ? (isAssignedWorker || actor.caps.has('tickets.assign')) : actor.caps.has(rule.cap)
      if (!permitted) throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
      if (ticket.version !== Number(body.version)) throw new ApiError(409, 'VERSION_CONFLICT', 'This ticket changed. Refresh and try again.')
      const reason = String(body.reason ?? '').trim()
      if (rule.needReason && !reason) throw new ApiError(422, 'VALIDATION', 'A reason is required for this action.')
      if (rule.needPriority && !body.priority) throw new ApiError(422, 'VALIDATION', 'Set a priority when triaging.')

      const update: Record<string, unknown> = { version: { increment: 1 }, state: toState }
      if (rule.needPriority) {
        update.priority = body.priority
        const slaMap: Record<string, number> = { URGENT: 1, HIGH: 2, MEDIUM: 5, LOW: 10 }
        update.slaDueAt = new Date(actor.scenarioNow.getTime() + (slaMap[body.priority] ?? 7) * 86400000)
        update.assignedTeam = update.assignedTeam ?? 'Facilities'
      }
      if (toState === 'CLOSED') update.closedAt = actor.scenarioNow
      await db.ticket.update({ where: { id }, data: update })

      if (ticket.state === 'ASSIGNED' && toState === 'IN_PROGRESS' && ticket.workOrders[0]) {
        await db.workOrder.update({ where: { id: ticket.workOrders[0].id }, data: { status: 'IN_PROGRESS', startedAt: actor.scenarioNow, acceptedAt: ticket.workOrders[0].acceptedAt ?? actor.scenarioNow } })
      }
      if (toState === 'AWAITING_VERIFICATION' && ticket.workOrders[0]) {
        await db.workOrder.update({ where: { id: ticket.workOrders[0].id }, data: { status: 'EVIDENCE_SUBMITTED', completedAt: actor.scenarioNow, evidenceNote: reason } })
      }
      if (toState === 'IN_PROGRESS' && ticket.state === 'AWAITING_VERIFICATION' && ticket.workOrders[0]) {
        await db.workOrder.update({ where: { id: ticket.workOrders[0].id }, data: { status: 'IN_PROGRESS', completedAt: null } })
      }
      if (toState === 'CLOSED' && ticket.workOrders[0]) {
        await db.workOrder.update({ where: { id: ticket.workOrders[0].id }, data: { status: 'VERIFIED' } })
      }

      await db.ticketEvent.create({
        data: { ticketId: ticket.id, actorUserId: actor.id, actorLabel: actor.displayName, kind: 'TRANSITION', fromState: ticket.state, toState: toState, note: reason || null, occurredAt: actor.scenarioNow },
      })
      await audit({ actor, action: 'ticket.status_changed', resourceType: 'ticket', resourceId: ticket.id, propertyId: ticket.propertyId, summary: `${ticket.refCode}: ${ticket.state} → ${toState}` })

      // Notify stakeholders
      if (ticket.occupancyId) {
        const memberIds = await occupancyMemberUserIds(ticket.occupancyId)
        await notify({ userIds: memberIds, title: `Ticket ${ticket.refCode} updated`, body: `Status: ${toState.replaceAll('_', ' ').toLowerCase()}`, kind: 'TICKET', entityRef: ticket.refCode, excludeUserId: actor.id })
      }
      if (toState === 'AWAITING_VERIFICATION') {
        const facilities = await propertyRoleUserIds(ticket.propertyId, ['FACILITIES_LEAD', 'FACILITIES_STAFF'])
        await notify({ userIds: facilities, title: `Verification needed — ${ticket.refCode}`, body: ticket.title, kind: 'TICKET', entityRef: ticket.refCode })
      }
      return ok({ ok: true })
    }

    if (body.action === 'workorder') {
      if (!isAssignedWorker) throw new ApiError(403, 'FORBIDDEN', 'Only the assigned contractor may update this job.')
      const wo = ticket.workOrders[0]
      if (!wo) throw new ApiError(404, 'NOT_FOUND', 'No work order is attached to this ticket.')
      if (wo.version !== Number(body.version)) throw new ApiError(409, 'VERSION_CONFLICT', 'This job changed. Refresh and try again.')
      const status = String(body.status ?? '')
      if (!['ACCEPTED', 'IN_PROGRESS', 'EVIDENCE_SUBMITTED'].includes(status)) throw new ApiError(422, 'VALIDATION', 'Unsupported work order status.')
      if (status === 'EVIDENCE_SUBMITTED' && !String(body.note ?? '').trim()) {
        throw new ApiError(422, 'VALIDATION', 'Describe the completed work before submitting for verification.')
      }
      const now = actor.scenarioNow
      const data: Record<string, unknown> = { status, version: { increment: 1 } }
      if (status === 'ACCEPTED') data.acceptedAt = now
      if (status === 'IN_PROGRESS') { data.startedAt = wo.startedAt ?? now; data.acceptedAt = wo.acceptedAt ?? now }
      if (status === 'EVIDENCE_SUBMITTED') { data.completedAt = now; data.evidenceNote = String(body.note) }
      await db.workOrder.update({ where: { id: wo.id }, data })
      // Mirror onto ticket workflow
      if (status === 'ACCEPTED' && ticket.state === 'ASSIGNED') {
        await db.ticket.update({ where: { id: ticket.id }, data: { state: 'ASSIGNED' } })
      }
      if (status === 'IN_PROGRESS' && ['ASSIGNED', 'AWAITING_VERIFICATION'].includes(ticket.state)) {
        await db.ticket.update({ where: { id: ticket.id }, data: { state: 'IN_PROGRESS', version: { increment: 1 } } })
        await db.ticketEvent.create({ data: { ticketId: ticket.id, actorUserId: actor.id, actorLabel: actor.displayName, kind: 'TRANSITION', fromState: ticket.state, toState: 'IN_PROGRESS', note: 'Contractor started work.', occurredAt: actor.scenarioNow } })
      }
      if (status === 'EVIDENCE_SUBMITTED') {
        await db.ticket.update({ where: { id: ticket.id }, data: { state: 'AWAITING_VERIFICATION', version: { increment: 1 } } })
        await db.ticketEvent.create({ data: { ticketId: ticket.id, actorUserId: actor.id, actorLabel: actor.displayName, kind: 'TRANSITION', fromState: ticket.state, toState: 'AWAITING_VERIFICATION', note: String(body.note), occurredAt: actor.scenarioNow } })
        const facilities = await propertyRoleUserIds(ticket.propertyId, ['FACILITIES_LEAD', 'FACILITIES_STAFF'])
        await notify({ userIds: facilities, title: `Verification needed — ${ticket.refCode}`, body: 'Contractor submitted completion evidence.', kind: 'TICKET', entityRef: ticket.refCode })
      }
      await audit({ actor, action: 'workorder.updated', resourceType: 'work_order', resourceId: wo.id, propertyId: ticket.propertyId, summary: `${ticket.refCode} work order → ${status}` })
      return ok({ ok: true })
    }

    throw new ApiError(422, 'VALIDATION', 'Unknown action.')
  } catch (err) {
    return errorResponse(err)
  }
}
