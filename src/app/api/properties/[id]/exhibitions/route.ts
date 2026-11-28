import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, requireCap } from '@/lib/server/actor'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireCap(actor, 'exhibitions.view')
    const now = actor.scenarioNow
    const [spaces, bookings, blackouts] = await Promise.all([
      db.exhibitionSpace.findMany({ where: { propertyId: id, active: true } }),
      db.exhibitionBooking.findMany({ where: { propertyId: id }, orderBy: { startsAt: 'asc' }, include: { space: true } }),
      db.spaceBlackout.findMany({ where: { propertyId: id, active: true }, include: { space: true } }),
    ])
    return ok({
      canManage: actor.caps.has('exhibitions.manage'),
      spaces: spaces.map((s) => ({
        id: s.id, name: s.name, mapShapeId: s.mapShapeId, widthM: s.widthM, depthM: s.depthM,
        areaSqm: Math.round(s.widthM * s.depthM * 10) / 10, permittedUse: s.permittedUse, rateNote: s.rateNote,
      })),
      bookings: bookings.map((b) => ({
        id: b.id, refCode: b.refCode, space: b.space.name, spaceId: b.spaceId,
        startsAt: b.startsAt.toISOString(), endsAt: b.endsAt.toISOString(),
        applicant: b.applicantName, applicantEmail: b.applicantEmail, activity: b.activity,
        status: b.status, quoteRef: b.quoteRef, holdUntil: b.holdUntil?.toISOString() ?? null,
        version: b.version,
        isPast: b.endsAt < now,
        conflictHint: null as string | null,
      })),
      blackouts: blackouts.map((b) => ({
        id: b.id, space: b.space?.name ?? 'All spaces', startsAt: b.startsAt.toISOString(), endsAt: b.endsAt.toISOString(), reason: b.reason,
      })),
    })
  } catch (err) {
    return errorResponse(err)
  }
}
