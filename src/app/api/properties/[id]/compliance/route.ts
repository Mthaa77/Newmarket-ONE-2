import { db } from '@/lib/db'
import { errorResponse, getActor, ok, ownedOccupancyIds, requireAnyCap } from '@/lib/server/actor'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireAnyCap(actor, ['compliance.view'])
    const ownIds = ownedOccupancyIds(actor, id)
    const canManage = actor.caps.has('compliance.manage')
    const now = actor.scenarioNow

    const certs = await db.complianceCertificate.findMany({
      where: { propertyId: id },
      include: { occupancy: { include: { retailer: true, unit: true } } },
      orderBy: { expiryDate: 'asc' },
    })
    const visible = canManage ? certs : certs.filter((c) => !c.occupancyId || ownIds.includes(c.occupancyId))
    return ok({
      canManage,
      summary: {
        valid: visible.filter((c) => c.status === 'VALID').length,
        expiring: visible.filter((c) => c.status === 'EXPIRING').length,
        expired: visible.filter((c) => c.status === 'EXPIRED').length,
        pending: visible.filter((c) => c.status === 'PENDING_REVIEW').length,
      },
      items: visible.map((c) => ({
        id: c.id, docType: c.docType, holder: c.holder, status: c.status,
        occupancyId: c.occupancyId,
        retailer: c.occupancy?.retailer.displayName ?? 'Centre',
        unitCode: c.occupancy?.unit.unitCode ?? null,
        effectiveDate: c.effectiveDate.toISOString(), expiryDate: c.expiryDate.toISOString(),
        version: c.version, reviewerNote: c.reviewerNote,
        daysToExpiry: Math.round((c.expiryDate.getTime() - now.getTime()) / 86400000),
      })),
    })
  } catch (err) {
    return errorResponse(err)
  }
}
