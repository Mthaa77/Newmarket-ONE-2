import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, ownedOccupancyIds, requireCap } from '@/lib/server/actor'
import { audit, notify, occupancyMemberUserIds, propertyRoleUserIds } from '@/lib/server/audit'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireCap(actor, 'reporting.submit')
    const period = await db.reportingPeriod.findUnique({ where: { id } })
    if (!period) throw new ApiError(404, 'NOT_FOUND', 'Reporting period not found.')
    if (!['OPEN', 'REOPENED'].includes(period.state)) throw new ApiError(409, 'INVALID_STATE', 'This reporting period is closed.')
    const body = await req.json()
    const ownIds = ownedOccupancyIds(actor, period.propertyId)
    const occupancyId = String(body.occupancyId ?? ownIds[0] ?? '')
    if (!occupancyId || !ownIds.includes(occupancyId)) throw new ApiError(404, 'NOT_FOUND', 'Reporting obligation not found in your scope.')
    const expectation = await db.expectedReturn.findUnique({ where: { periodId_occupancyId: { periodId: id, occupancyId } } })
    if (!expectation) throw new ApiError(403, 'FORBIDDEN', 'Your store is not required to report for this period.')
    if (period.deadline < actor.scenarioNow && !body.lateConfirmed) {
      throw new ApiError(409, 'DEADLINE_PASSED', 'The deadline has passed. Confirm the late submission to continue.')
    }

    const amountStr = String(body.amountCents ?? '').trim()
    if (!/^\d+$/.test(amountStr)) throw new ApiError(422, 'VALIDATION', 'Enter the turnover amount in cents as a non-negative number.')
    const amountCents = BigInt(amountStr)
    const vatBasis = body.vatBasis === 'INCL_VAT' ? 'INCL_VAT' : 'EXCL_VAT'

    const existing = await db.salesReturn.findUnique({ where: { expectedReturnId: expectation.id }, include: { versions: true } })
    const wasChangesRequested = existing ? ['CHANGES_REQUESTED', 'REJECTED'].includes(existing.state) : false
    const salesReturnId = existing?.id ?? (await db.salesReturn.create({ data: { expectedReturnId: expectation.id, periodId: id, occupancyId, state: 'SUBMITTED' } })).id
    const nextVersion = (existing?.versions.length ?? 0) + 1
    const version = await db.salesReturnVersion.create({
      data: {
        salesReturnId, version: nextVersion, amountCents, vatBasis,
        status: 'SUBMITTED', submittedBy: actor.id, submittedAt: actor.scenarioNow,
      },
    })
    await db.salesReturn.update({ where: { id: salesReturnId }, data: { state: wasChangesRequested ? 'RESUBMITTED' : 'SUBMITTED' } })
    await audit({ actor, action: 'return.submitted', resourceType: 'sales_return', resourceId: salesReturnId, propertyId: period.propertyId, summary: `Return submitted for ${period.label} (v${nextVersion}, ${vatBasis === 'EXCL_VAT' ? 'excl VAT' : 'incl VAT'})` })
    const finance = await propertyRoleUserIds(period.propertyId, ['FINANCE_REVIEWER'])
    await notify({ userIds: finance, title: `Turnover return submitted — ${period.label}`, body: `Awaiting review (v${nextVersion}).`, kind: 'REPORTING', entityRef: period.label, excludeUserId: actor.id })
    const members = await occupancyMemberUserIds(occupancyId)
    await notify({ userIds: members, title: `Return received — ${period.label}`, body: 'Finance will review your submission.', kind: 'REPORTING', entityRef: period.label, excludeUserId: actor.id })
    return ok({ id: salesReturnId, version: version.version }, 201)
  } catch (err) {
    return errorResponse(err)
  }
}
