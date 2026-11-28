import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, requireCap } from '@/lib/server/actor'
import { audit, notify, occupancyMemberUserIds } from '@/lib/server/audit'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireCap(actor, 'reporting.review')
    const salesReturn = await db.salesReturn.findUnique({
      where: { id },
      include: { versions: { orderBy: { version: 'desc' } }, period: true, occupancy: { include: { retailer: true } } },
    })
    if (!salesReturn) throw new ApiError(404, 'NOT_FOUND', 'Return not found.')
    const body = await req.json()
    const decision = String(body.decision ?? '')
    if (!['APPROVED', 'REJECTED', 'CHANGES_REQUESTED'].includes(decision)) throw new ApiError(422, 'VALIDATION', 'Unsupported review decision.')
    const latest = salesReturn.versions[0]
    if (!latest) throw new ApiError(409, 'INVALID_STATE', 'No submitted version to review.')
    if (!['SUBMITTED', 'RESUBMITTED'].includes(latest.status)) {
      throw new ApiError(409, 'INVALID_STATE', 'The latest version has already been reviewed.')
    }
    const note = String(body.note ?? '').trim()
    if (decision !== 'APPROVED' && !note) throw new ApiError(422, 'VALIDATION', 'Record a review note so the store can correct the return.')

    await db.salesReturnVersion.update({
      where: { id: latest.id },
      data: { status: decision, reviewerUserId: actor.id, reviewNote: note || null, reviewedAt: actor.scenarioNow },
    })
    if (decision === 'APPROVED') {
      await db.salesReturn.update({ where: { id }, data: { state: 'APPROVED', approvedVersionId: latest.id } })
    } else {
      await db.salesReturn.update({ where: { id }, data: { state: decision } })
    }
    await audit({ actor, action: 'return.reviewed', resourceType: 'sales_return', resourceId: id, propertyId: salesReturn.period.propertyId, summary: `${salesReturn.occupancy.retailer.displayName} — ${salesReturn.period.label} return ${decision.toLowerCase()} (v${latest.version})` })
    const members = await occupancyMemberUserIds(salesReturn.occupancyId)
    await notify({
      userIds: members,
      title: `Return ${decision.toLowerCase()} — ${salesReturn.period.label}`,
      body: decision === 'APPROVED' ? 'Your turnover return was approved.' : `Finance requests changes: ${note}`,
      kind: 'REPORTING', entityRef: salesReturn.period.label, excludeUserId: actor.id,
    })
    return ok({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
