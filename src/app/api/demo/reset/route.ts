import { db } from '@/lib/db'
import { seedDatabase } from '../../../../../prisma/seed'
import { errorResponse, getActor, ok, requireCap } from '@/lib/server/actor'

export async function POST() {
  try {
    const actor = await getActor()
    requireCap(actor, 'settings.view')
    await seedDatabase()
    return ok({ ok: true, scenarioNow: actor.scenarioNow.toISOString() })
  } catch (err) {
    return errorResponse(err)
  }
}
