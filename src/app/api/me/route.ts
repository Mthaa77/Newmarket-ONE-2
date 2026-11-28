import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ACTOR_COOKIE, errorResponse, getActor, ok } from '@/lib/server/actor'
import { ROLE_LABELS } from '@/lib/caps'

export async function GET() {
  try {
    const actor = await getActor()
    const demoUsers = await db.user.findMany({
      select: {
        id: true, displayName: true, email: true, color: true,
        memberships: { where: { active: true }, select: { role: true, property: { select: { name: true } } } },
      },
      orderBy: { displayName: 'asc' },
    })
    const propIds = Array.from(new Set(actor.memberships.map((m) => m.propertyId).filter(Boolean) as string[]))
    const properties = await db.property.findMany({
      where: { id: { in: propIds } },
      select: { id: true, slug: true, name: true, brandName: true },
    })
    return ok({
      demo: true,
      scenarioNow: actor.scenarioNow.toISOString(),
      user: { id: actor.id, displayName: actor.displayName, email: actor.email, color: actor.color },
      roles: actor.roles.map((r) => ({ role: r, label: ROLE_LABELS[r] ?? r })),
      caps: Array.from(actor.caps),
      memberships: actor.memberships.map((m) => ({
        role: m.role,
        roleLabel: ROLE_LABELS[m.role] ?? m.role,
        propertyId: m.propertyId,
        occupancyId: m.occupancyId,
      })),
      properties,
      defaultPropertyId: properties[0]?.id ?? null,
      demoUsers: demoUsers.map((u) => ({
        id: u.id,
        displayName: u.displayName,
        email: u.email,
        color: u.color,
        role: u.memberships[0]?.role ?? 'CONTRACTOR',
        roleLabel: ROLE_LABELS[u.memberships[0]?.role ?? 'CONTRACTOR'] ?? 'Contractor',
        propertyName: u.memberships[0]?.property?.name ?? 'Contractor panel',
      })),
    })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}))
    const userId = typeof body.userId === 'string' ? body.userId : ''
    const user = await db.user.findUnique({ where: { id: userId } })
    if (!user) return Response.json({ error: { code: 'NOT_FOUND', message: 'Unknown demo identity.' } }, { status: 404 })
    const res = NextResponse.json({ ok: true })
    res.cookies.set(ACTOR_COOKIE, user.id, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    })
    return res
  } catch (err) {
    return errorResponse(err)
  }
}
