import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, ownedOccupancyIds, requireCap } from '@/lib/server/actor'
import { audit, notify, occupancyMemberUserIds, propertyRoleUserIds } from '@/lib/server/audit'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    const notice = await db.announcement.findUnique({ where: { id }, include: { recipients: { include: { occupancy: { include: { retailer: true } } } } } })
    if (!notice) throw new ApiError(404, 'NOT_FOUND', 'Notice not found.')
    const canPublish = actor.caps.has('notices.publish')
    const ownIds = ownedOccupancyIds(actor, notice.propertyId)
    const mine = notice.recipients.filter((r) => ownIds.includes(r.occupancyId))
    if (!canPublish && !mine.length) throw new ApiError(404, 'NOT_FOUND', 'Notice not found.')
    return ok({
      notice: {
        id: notice.id, refCode: notice.refCode, version: notice.version, title: notice.title, body: notice.body,
        status: notice.status, requiresAck: notice.requiresAck, ackDeadline: notice.ackDeadline?.toISOString() ?? null,
        audienceType: notice.audienceType, publishedAt: notice.publishedAt?.toISOString() ?? null,
      },
      recipients: canPublish
        ? notice.recipients.map((r) => ({
            retailer: r.occupancy.retailer.displayName, deliveredAt: r.deliveredAt.toISOString(),
            readAt: r.readAt?.toISOString() ?? null, ackAt: r.ackAt?.toISOString() ?? null,
          }))
        : undefined,
      myAck: mine.length ? { ackAt: mine[0].ackAt?.toISOString() ?? null, requiresAck: notice.requiresAck } : null,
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
    const notice = await db.announcement.findUnique({ where: { id } })
    if (!notice) throw new ApiError(404, 'NOT_FOUND', 'Notice not found.')

    if (body.action === 'publish') {
      if (!actor.caps.has('notices.publish')) throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
      if (notice.status !== 'DRAFT' && notice.status !== 'SCHEDULED') throw new ApiError(409, 'INVALID_STATE', 'Only drafts or scheduled notices can be published.')

      // Resolve audience snapshot at publish time
      const activeOccupancies = await db.occupancy.findMany({
        where: { propertyId: notice.propertyId, activeTo: null, tradingStatus: { in: ['TRADING', 'TEMP_CLOSED', 'FIT_OUT'] } },
        select: { id: true },
      })
      let recipients = activeOccupancies.map((o) => o.id)
      if (notice.audienceType === 'CATEGORIES') {
        const cats = notice.audienceCategories ? (JSON.parse(notice.audienceCategories) as string[]) : []
        const filtered = await db.occupancy.findMany({
          where: { id: { in: recipients } },
          include: { retailer: true },
        })
        recipients = filtered.filter((o) => cats.includes(o.retailer.category)).map((o) => o.id)
      } else if (notice.audienceType === 'OCCUPANCIES') {
        recipients = notice.audienceOccupancyIds ? (JSON.parse(notice.audienceOccupancyIds) as string[]) : []
      }
      if (!recipients.length) throw new ApiError(422, 'VALIDATION', 'The selected audience resolves to zero retailers.')

      const existingRecipients = await db.announcementRecipient.findMany({
        where: { announcementId: notice.id, announcementVersion: notice.version },
        select: { occupancyId: true },
      })
      const have = new Set(existingRecipients.map((r) => r.occupancyId))
      const fresh = Array.from(new Set(recipients.filter((r) => !have.has(r))))
      await db.announcementRecipient.createMany({
        data: fresh.map((occId) => ({ announcementId: notice.id, announcementVersion: notice.version, occupancyId: occId })),
      })
      await db.announcement.update({ where: { id }, data: { status: 'PUBLISHED', publishedAt: actor.scenarioNow } })
      await audit({ actor, action: 'notice.published', resourceType: 'notice', resourceId: notice.id, propertyId: notice.propertyId, summary: `${notice.refCode} published to ${recipients.length} retailer(s)` })
      for (const occId of recipients.slice(0, 30)) {
        const members = await occupancyMemberUserIds(occId)
        await notify({ userIds: members, title: `Notice — ${notice.title}`, body: notice.requiresAck ? 'Acknowledgement required.' : 'New notice from centre management.', kind: 'NOTICE', entityRef: notice.refCode, excludeUserId: actor.id })
      }
      return ok({ ok: true, recipients: recipients.length })
    }

    if (body.action === 'ack') {
      const ownIds = ownedOccupancyIds(actor, notice.propertyId)
      const mine = await db.announcementRecipient.findFirst({ where: { announcementId: id, occupancyId: { in: ownIds } } })
      if (!mine) throw new ApiError(404, 'NOT_FOUND', 'This notice was not sent to your store.')
      if (!notice.requiresAck) throw new ApiError(409, 'INVALID_STATE', 'This notice does not require acknowledgement.')
      if (!mine.ackAt) {
        await db.announcementRecipient.update({ where: { id: mine.id }, data: { ackAt: actor.scenarioNow, readAt: mine.readAt ?? actor.scenarioNow } })
        await audit({ actor, action: 'notice.acknowledged', resourceType: 'notice', resourceId: notice.id, propertyId: notice.propertyId, summary: `${notice.refCode} acknowledged` })
      }
      return ok({ ok: true, alreadyAcked: Boolean(mine.ackAt) })
    }

    if (body.action === 'archive') {
      if (!actor.caps.has('notices.publish')) throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
      await db.announcement.update({ where: { id }, data: { status: 'ARCHIVED' } })
      await audit({ actor, action: 'notice.archived', resourceType: 'notice', resourceId: notice.id, propertyId: notice.propertyId, summary: `${notice.refCode} archived` })
      return ok({ ok: true })
    }

    throw new ApiError(422, 'VALIDATION', 'Unknown action.')
  } catch (err) {
    return errorResponse(err)
  }
}
