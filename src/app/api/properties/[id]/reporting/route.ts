import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, ownedOccupancyIds, requireAnyCap } from '@/lib/server/actor'
import { audit } from '@/lib/server/audit'

type PeriodOut = {
  id: string; label: string; year: number; month: number; deadline: string; state: string;
  expected?: number; approved?: number; submitted?: number; missing?: number;
  returns: { id: string; state: string; occupancyId: string; retailer: string; unitCode: string; amountCents: string | null; versionCount: number; latestVersion: { id: string; version: number; status: string; vatBasis: string; reviewNote: string | null } | null }[]
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    const canAggregate = actor.caps.has('reporting.view.aggregate')
    const canReview = actor.caps.has('reporting.review')
    const canSubmit = actor.caps.has('reporting.submit')
    if (!canAggregate && !canReview && !canSubmit) throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
    const ownIds = ownedOccupancyIds(actor, id)
    const now = actor.scenarioNow

    const periods = await db.reportingPeriod.findMany({
      where: { propertyId: id },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    })

    const periodOut: PeriodOut[] = []
    for (const p of periods.slice(0, 8)) {
      const returns = await db.salesReturn.findMany({
        where: { periodId: p.id },
        include: { occupancy: { include: { retailer: true, unit: true } }, versions: { orderBy: { version: 'desc' } } },
      })
      const visibleReturns = canAggregate || canReview
        ? returns
        : returns.filter((r) => ownIds.includes(r.occupancyId))
      periodOut.push({
        id: p.id, label: p.label, year: p.year, month: p.month,
        deadline: p.deadline.toISOString(), state: p.state,
        expected: canAggregate || canReview ? returns.length : undefined,
        approved: canAggregate || canReview ? returns.filter((r) => r.state === 'APPROVED').length : undefined,
        submitted: canAggregate || canReview ? returns.filter((r) => ['SUBMITTED', 'RESUBMITTED'].includes(r.state)).length : undefined,
        missing: canAggregate || canReview ? returns.filter((r) => r.state === 'MISSING').length : undefined,
        returns: visibleReturns.map((r) => {
          const latest = r.versions[0]
          return {
            id: r.id, state: r.state, occupancyId: r.occupancyId,
            retailer: r.occupancy.retailer.displayName, unitCode: r.occupancy.unit.unitCode,
            amountCents: latest ? latest.amountCents.toString() : null,
            versionCount: r.versions.length,
            latestVersion: latest ? { id: latest.id, version: latest.version, status: latest.status, vatBasis: latest.vatBasis, reviewNote: latest.reviewNote } : null,
          }
        }),
      })
    }

    // Aggregate trend for viewers with aggregate rights
    let trend: { month: string; totalCents: string }[] | null = null
    if (canAggregate || canReview) {
      const closed = periods.filter((p) => p.state === 'CLOSED').slice(-6).reverse()
      const trendRows: { month: string; totalCents: string }[] = []
      for (const p of closed) {
        const approved = await db.salesReturn.findMany({ where: { periodId: p.id, state: 'APPROVED' }, include: { versions: true } })
        let total = 0n
        for (const r of approved) {
          const v = r.approvedVersionId ? r.versions.find((x) => x.id === r.approvedVersionId) : null
          if (v) total += v.amountCents
        }
        trendRows.push({ month: p.label, totalCents: total.toString() })
      }
      trend = trendRows
    }

    return ok({
      canReview, canSubmit, canAggregate,
      openPeriod: periodOut.find((p) => ['OPEN', 'REOPENED'].includes(p.state)) ?? null,
      periods: periodOut,
      trend,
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

    if (body.action === 'open') {
      if (!actor.caps.has('reporting.review')) throw new ApiError(403, 'FORBIDDEN', 'Only finance may open a reporting period.')
      const year = Number(body.year)
      const month = Number(body.month)
      if (!year || !month || month < 1 || month > 12) throw new ApiError(422, 'VALIDATION', 'A valid year and month are required.')
      const exists = await db.reportingPeriod.findUnique({ where: { propertyId_year_month: { propertyId: id, year, month } } })
      if (exists) throw new ApiError(409, 'INVALID_STATE', 'That reporting period already exists.')
      const label = new Intl.DateTimeFormat('en-ZA', { month: 'long', year: 'numeric' }).format(new Date(Date.UTC(year, month - 1, 1)))
      const deadline = new Date(Date.UTC(year, month - 1 + 1, 7, 15, 0))
      const period = await db.reportingPeriod.create({ data: { propertyId: id, year, month, label, deadline, state: 'OPEN', openedBy: actor.id } })
      const obligated = await db.occupancy.findMany({ where: { propertyId: id, activeTo: null, reportingObligation: true }, select: { id: true } })
      for (const o of obligated) {
        const expectation = await db.expectedReturn.create({ data: { periodId: period.id, occupancyId: o.id } })
        await db.salesReturn.create({ data: { expectedReturnId: expectation.id, periodId: period.id, occupancyId: o.id, state: 'MISSING' } })
      }
      await audit({ actor, action: 'reporting.period_opened', resourceType: 'reporting_period', resourceId: period.id, propertyId: id, summary: `${label} reporting period opened (${obligated.length} obligated stores)` })
      return ok({ id: period.id }, 201)
    }

    throw new ApiError(422, 'VALIDATION', 'Unknown action.')
  } catch (err) {
    return errorResponse(err)
  }
}
