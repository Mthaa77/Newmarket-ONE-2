import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, requireCap } from '@/lib/server/actor'

export async function GET(req: NextRequest) {
  try {
    const actor = await getActor()
    requireCap(actor, 'audit.view')
    const url = new URL(req.url)
    const propertyId = url.searchParams.get('propertyId') ?? undefined
    const events = await db.auditEvent.findMany({
      where: propertyId ? { propertyId } : { propertyId: { in: Array.from(new Set(actor.memberships.map((m) => m.propertyId).filter(Boolean) as string[])) } },
      orderBy: { createdAt: 'desc' },
      take: 60,
    })
    return ok({
      items: events.map((e) => ({
        id: e.id, action: e.action, actorLabel: e.actorLabel, resourceType: e.resourceType,
        summary: e.summary, createdAt: e.createdAt.toISOString(),
      })),
    })
  } catch (err) {
    return errorResponse(err)
  }
}
