import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { errorResponse, getActor, ok } from '@/lib/server/actor'

export async function GET() {
  try {
    const actor = await getActor()
    const notifications = await db.notification.findMany({
      where: { userId: actor.id },
      orderBy: { createdAt: 'desc' },
      take: 30,
    })
    return ok({
      unread: notifications.filter((n) => n.state === 'UNREAD').length,
      items: notifications.map((n) => ({
        id: n.id, title: n.title, body: n.body, kind: n.kind, entityRef: n.entityRef,
        state: n.state, createdAt: n.createdAt.toISOString(),
      })),
    })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await getActor()
    const body = await req.json().catch(() => ({}))
    if (body.action === 'readAll') {
      await db.notification.updateMany({ where: { userId: actor.id, state: 'UNREAD' }, data: { state: 'READ' } })
      return ok({ ok: true })
    }
    if (body.action === 'read' && typeof body.id === 'string') {
      const n = await db.notification.findUnique({ where: { id: body.id } })
      if (!n || n.userId !== actor.id) {
        return Response.json({ error: { code: 'NOT_FOUND', message: 'Notification not found.' } }, { status: 404 })
      }
      await db.notification.update({ where: { id: body.id }, data: { state: 'READ' } })
      return ok({ ok: true })
    }
    return Response.json({ error: { code: 'VALIDATION', message: 'Unknown action.' } }, { status: 422 })
  } catch (err) {
    return errorResponse(err)
  }
}
