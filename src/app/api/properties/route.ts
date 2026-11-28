import { db } from '@/lib/db'
import { errorResponse, getActor, ok } from '@/lib/server/actor'

export async function GET() {
  try {
    const actor = await getActor()
    const propIds = Array.from(new Set(actor.memberships.map((m) => m.propertyId).filter(Boolean) as string[]))
    const properties = await db.property.findMany({ where: { id: { in: propIds } } })
    const out = await Promise.all(
      properties.map(async (p) => {
        const [unitCount, activeOccupancies] = await Promise.all([
          db.unit.count({ where: { propertyId: p.id } }),
          db.occupancy.count({ where: { propertyId: p.id, activeTo: null } }),
        ])
        return {
          id: p.id, slug: p.slug, name: p.name, brandName: p.brandName,
          timezone: p.timezone, currency: p.currency,
          unitCount, activeOccupancies,
        }
      }),
    )
    return ok({ properties: out })
  } catch (err) {
    return errorResponse(err)
  }
}
