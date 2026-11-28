import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, requireAnyCap, requireCap } from '@/lib/server/actor'
import { audit, nextRef } from '@/lib/server/audit'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireAnyCap(actor, ['security.view'])
    const now = actor.scenarioNow
    const incidents = await db.incidentReport.findMany({ where: { propertyId: id }, orderBy: { occurredAt: 'desc' } })
    return ok({
      items: incidents.map((i) => ({
        id: i.id, refCode: i.refCode, category: i.category, severity: i.severity, status: i.status,
        location: i.location, summary: i.summary, restrictedNote: i.restrictedNote,
        assignedRole: i.assignedRole, occurredAt: i.occurredAt.toISOString(), closedAt: i.closedAt?.toISOString() ?? null,
      })),
      openCount: incidents.filter((i) => ['OPEN', 'ESCALATED'].includes(i.status)).length,
      canManage: actor.caps.has('security.manage'),
      emergencyNote: 'Active threats and emergencies must go through the established security control-room channels. This platform is not an emergency dispatch system.',
    })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireAnyCap(actor, ['security.manage', 'tickets.triage'])
    const body = await req.json()
    const { category, severity, location, summary } = body
    if (!category || !location || !summary) throw new ApiError(422, 'VALIDATION', 'Category, location and summary are required.')
    const year = actor.scenarioNow.getFullYear()
    const refCode = await nextRef('INC', id, year)
    const incident = await db.incidentReport.create({
      data: {
        propertyId: id, refCode, category,
        severity: severity ?? 'LOW', location, summary,
        restrictedNote: body.restrictedNote ?? null,
        status: 'OPEN', assignedRole: 'Security',
        reportedBy: actor.id,
      },
    })
    await audit({ actor, action: 'incident.recorded', resourceType: 'incident', resourceId: incident.id, propertyId: id, summary: `${refCode} recorded (${category})` })
    return ok({ id: incident.id, refCode }, 201)
  } catch (err) {
    return errorResponse(err)
  }
}
