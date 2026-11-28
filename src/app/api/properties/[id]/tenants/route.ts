import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, ownedOccupancyIds, requireAnyCap, requireCap } from '@/lib/server/actor'
import { audit } from '@/lib/server/audit'

const OPEN_TICKET_STATES = ['SUBMITTED', 'TRIAGED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_VERIFICATION', 'REOPENED']

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireAnyCap(actor, ['directory.view.all', 'directory.view.own'])
    const url = new URL(req.url)
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const category = url.searchParams.get('category') ?? ''
    const status = url.searchParams.get('status') ?? ''
    const zone = url.searchParams.get('zone') ?? ''

    const canSeeAll = actor.caps.has('directory.view.all')
    const ownIds = ownedOccupancyIds(actor, id)

    const occupancies = await db.occupancy.findMany({
      where: { propertyId: id, activeTo: null },
      include: { retailer: true, unit: true, tickets: { where: { state: { in: OPEN_TICKET_STATES } }, select: { id: true } } },
      orderBy: { unit: { unitCode: 'asc' } },
    })
    const ended = await db.occupancy.count({ where: { propertyId: id, activeTo: { not: null } } })

    let rows = occupancies
    if (!canSeeAll) rows = rows.filter((o) => ownIds.includes(o.id))
    if (q) rows = rows.filter((o) =>
      o.retailer.displayName.toLowerCase().includes(q) ||
      o.retailer.legalName.toLowerCase().includes(q) ||
      o.unit.unitCode.toLowerCase().includes(q))
    if (category) rows = rows.filter((o) => o.retailer.category === category)
    if (status) rows = rows.filter((o) => o.tradingStatus === status)
    if (zone) rows = rows.filter((o) => o.unit.zone === zone)

    const zones = Array.from(new Set(occupancies.map((o) => o.unit.zone))).sort()
    const categories = Array.from(new Set(occupancies.map((o) => o.retailer.category))).sort()

    return ok({
      scopedToOwn: !canSeeAll,
      zones, categories,
      endedOccupancies: canSeeAll ? ended : undefined,
      items: rows.map((o) => ({
        id: o.id,
        unitCode: o.unit.unitCode,
        unitType: o.unit.unitType,
        zone: o.unit.zone,
        areaSqm: o.unit.areaSqm,
        retailer: { id: o.retailer.id, displayName: o.retailer.displayName, legalName: o.retailer.legalName, category: o.retailer.category, color: o.retailer.color },
        contactName: o.retailer.contactName,
        contactEmail: o.retailer.contactEmail,
        tradingStatus: o.tradingStatus,
        reportingObligation: o.reportingObligation,
        activeFrom: o.activeFrom.toISOString(),
        openTickets: o.tickets.length,
      })),
    })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireCap(actor, 'directory.manage')
    const body = await req.json()
    const { unitCode, retailerName, category, tradingStatus } = body
    if (!unitCode || !retailerName || !category) throw new ApiError(422, 'VALIDATION', 'Unit, retailer name and category are required.')

    const unit = await db.unit.findUnique({ where: { propertyId_unitCode: { propertyId: id, unitCode } } })
    if (!unit) throw new ApiError(404, 'NOT_FOUND', 'Unit not found.')
    const existing = await db.occupancy.findFirst({ where: { unitId: unit.id, activeTo: null } })
    if (existing) throw new ApiError(409, 'OCCUPANCY_CONFLICT', 'That unit already has an active occupancy.')

    const retailer = await db.retailer.findFirst({
      where: { orgId: (await db.property.findUniqueOrThrow({ where: { id } })).orgId, displayName: retailerName },
    })
    const retailerRow = retailer ?? await db.retailer.create({
      data: {
        orgId: (await db.property.findUniqueOrThrow({ where: { id } })).orgId,
        legalName: `${retailerName} (Pty) Ltd`,
        displayName: retailerName,
        category,
        contactName: body.contactName ?? '',
        contactEmail: body.contactEmail ?? `info@${retailerName.toLowerCase().replace(/[^a-z0-9]+/g, '')}.example.com`,
        contactPhone: body.contactPhone ?? '',
        color: '#AD8551',
      },
    })

    const occupancy = await db.occupancy.create({
      data: {
        propertyId: id,
        unitId: unit.id,
        retailerId: retailerRow.id,
        activeFrom: body.activeFrom ? new Date(body.activeFrom) : actor.scenarioNow,
        tradingStatus: tradingStatus ?? 'FIT_OUT',
        reportingObligation: Boolean(body.reportingObligation),
      },
    })
    await audit({
      actor, action: 'occupancy.created', resourceType: 'occupancy', resourceId: occupancy.id, propertyId: id,
      summary: `Occupancy created: ${retailerRow.displayName} at unit ${unit.unitCode}`,
    })
    return ok({ id: occupancy.id }, 201)
  } catch (err) {
    return errorResponse(err)
  }
}
