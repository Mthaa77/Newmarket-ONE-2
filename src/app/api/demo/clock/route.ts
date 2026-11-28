import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { SCENARIO_BASE, errorResponse, getActor, ok, requireCap } from '@/lib/server/actor'

export async function POST(req: NextRequest) {
  try {
    const actor = await getActor()
    requireCap(actor, 'settings.view')
    const body = await req.json().catch(() => ({}))
    let next: Date
    if (body.reset === true) {
      next = new Date(SCENARIO_BASE)
    } else {
      const days = Math.min(Math.max(Number(body.days) || 0, -30), 60)
      next = new Date(actor.scenarioNow.getTime() + days * 86_400_000)
    }
    await db.setting.upsert({
      where: { key: 'scenarioNow' },
      create: { key: 'scenarioNow', value: next.toISOString() },
      update: { value: next.toISOString() },
    })
    return ok({ ok: true, scenarioNow: next.toISOString() })
  } catch (err) {
    return errorResponse(err)
  }
}
