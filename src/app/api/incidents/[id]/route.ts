import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, requireCap } from '@/lib/server/actor'
import { audit } from '@/lib/server/audit'

const TRANSITIONS: Record<string, string[]> = {
  OPEN: ['ESCALATED', 'RESOLVED'],
  ESCALATED: ['RESOLVED'],
  RESOLVED: ['CLOSED'],
  CLOSED: [],
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireCap(actor, 'security.manage')
    const incident = await db.incidentReport.findUnique({ where: { id } })
    if (!incident) throw new ApiError(404, 'NOT_FOUND', 'Incident not found.')
    const body = await req.json()
    const toState = String(body.toState ?? '')
    if (!(TRANSITIONS[incident.status] ?? []).includes(toState)) {
      throw new ApiError(409, 'INVALID_STATE', `Cannot move this incident from ${incident.status} to ${toState}.`)
    }
    await db.incidentReport.update({
      where: { id },
      data: { status: toState, closedAt: toState === 'CLOSED' ? actor.scenarioNow : null },
    })
    await audit({ actor, action: 'incident.status_changed', resourceType: 'incident', resourceId: id, propertyId: incident.propertyId, summary: `${incident.refCode}: ${incident.status} → ${toState}` })
    return ok({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
