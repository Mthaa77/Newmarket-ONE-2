import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, ownedOccupancyIds, requireAnyCap, requireCap } from '@/lib/server/actor'
import { audit, nextRef } from '@/lib/server/audit'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireAnyCap(actor, ['notices.view'])
    const canPublish = actor.caps.has('notices.publish')
    const ownIds = ownedOccupancyIds(actor, id)

    const notices = await db.announcement.findMany({
      where: { propertyId: id },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      include: { recipients: { include: { occupancy: { include: { retailer: true } } } } },
    })

    const items = notices
      .filter((n) => {
        if (canPublish) return true
        if (n.status !== 'PUBLISHED') return false
        return n.recipients.some((r) => ownIds.includes(r.occupancyId))
      })
      .map((n) => {
        const mine = n.recipients.filter((r) => ownIds.includes(r.occupancyId))
        return {
          id: n.id, refCode: n.refCode, version: n.version, title: n.title, body: n.body,
          status: n.status, requiresAck: n.requiresAck, ackDeadline: n.ackDeadline?.toISOString() ?? null,
          audienceType: n.audienceType, publishedAt: n.publishedAt?.toISOString() ?? null, publishAt: n.publishAt?.toISOString() ?? null,
          recipientCount: canPublish ? n.recipients.length : undefined,
          ackedCount: canPublish ? n.recipients.filter((r) => r.ackAt).length : undefined,
          outstanding: canPublish
            ? n.recipients.filter((r) => !r.ackAt).slice(0, 8).map((r) => r.occupancy.retailer.displayName)
            : undefined,
          myStatus: mine.length
            ? { deliveredAt: mine[0].deliveredAt.toISOString(), ackAt: mine[0].ackAt?.toISOString() ?? null }
            : null,
          canAck: Boolean(mine.length && n.requiresAck && n.status === 'PUBLISHED' && !mine[0].ackAt),
        }
      })

    return ok({ canPublish, items })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireCap(actor, 'notices.publish')
    const body = await req.json()
    const { title, body: text, audienceType, audienceCategories, audienceOccupancyIds, requiresAck, ackDeadline, publishAt } = body
    if (!title || !text) throw new ApiError(422, 'VALIDATION', 'Title and message are required.')
    const year = actor.scenarioNow.getFullYear()
    const refCode = await nextRef('NT', id, year)
    const notice = await db.announcement.create({
      data: {
        propertyId: id, refCode, title, body: text,
        audienceType: audienceType ?? 'ALL',
        audienceCategories: audienceCategories ? JSON.stringify(audienceCategories) : null,
        audienceOccupancyIds: audienceOccupancyIds ? JSON.stringify(audienceOccupancyIds) : null,
        requiresAck: Boolean(requiresAck),
        ackDeadline: ackDeadline ? new Date(ackDeadline) : null,
        status: publishAt ? 'SCHEDULED' : 'DRAFT',
        publishAt: publishAt ? new Date(publishAt) : null,
        createdBy: actor.id,
      },
    })
    await audit({ actor, action: 'notice.created', resourceType: 'notice', resourceId: notice.id, propertyId: id, summary: `Draft notice ${refCode}: ${title}` })
    return ok({ id: notice.id, refCode }, 201)
  } catch (err) {
    return errorResponse(err)
  }
}
