// Newmarket ONE — demo session + scoping helpers (server-only).
// In demo mode the simulated actor is stored in an httpOnly cookie.
// All authorization is enforced here on every request; the UI merely mirrors it.

import { cookies } from 'next/headers'
import { db } from '@/lib/db'
import { capsForRoles, hasCap, type Capability } from '@/lib/caps'

export const ACTOR_COOKIE = 'nmo_actor'
export const SCENARIO_BASE = '2026-11-26T07:00:00.000Z'

export class ApiError extends Error {
  status: number
  code: string
  fields?: Record<string, string>
  constructor(status: number, code: string, message: string, fields?: Record<string, string>) {
    super(message)
    this.status = status
    this.code = code
    this.fields = fields
  }
}

export type ActorMembership = {
  id: string
  role: string
  propertyId: string | null
  occupancyId: string | null
}

export type Actor = {
  id: string
  displayName: string
  email: string
  color: string
  memberships: ActorMembership[]
  roles: string[]
  caps: Set<Capability>
  scenarioNow: Date
}

export async function getScenarioNow(): Promise<Date> {
  const s = await db.setting.findUnique({ where: { key: 'scenarioNow' } })
  return s ? new Date(s.value) : new Date(SCENARIO_BASE)
}

export async function getActor(): Promise<Actor> {
  const store = await cookies()
  const cookieId = store.get(ACTOR_COOKIE)?.value
  const user = (cookieId
    ? await db.user.findUnique({
        where: { id: cookieId },
        include: {
          memberships: {
            where: { active: true },
            include: { property: { select: { id: true, name: true, slug: true, brandName: true } } },
          },
        },
      })
    : null) ??
    await db.user.findUnique({
      where: { subject: 'demo-thandi' },
      include: {
        memberships: {
          where: { active: true },
          include: { property: { select: { id: true, name: true, slug: true, brandName: true } } },
        },
      },
    })
  if (!user) throw new ApiError(401, 'UNAUTHENTICATED', 'No active session. Reload the demo.')
  const memberships: ActorMembership[] = user.memberships.map((m) => ({
    id: m.id,
    role: m.role,
    propertyId: m.propertyId,
    occupancyId: m.occupancyId,
  }))
  // Contractor-panel users hold no membership; their capability comes from the contractor link.
  const contractorLink = await db.contractor.findFirst({ where: { userId: user.id }, select: { propertyId: true } })
  if (contractorLink) {
    memberships.push({ id: `contractor:${user.id}`, role: 'CONTRACTOR', propertyId: contractorLink.propertyId, occupancyId: null })
  }
  const roles = Array.from(new Set(memberships.map((m) => m.role)))
  return {
    id: user.id,
    displayName: user.displayName,
    email: user.email,
    color: user.color,
    memberships,
    roles,
    caps: capsForRoles(roles),
    scenarioNow: await getScenarioNow(),
  }
}

export function requireCap(actor: Actor, cap: Capability) {
  if (!hasCap(actor.caps, cap)) {
    throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
  }
}

export function requireAnyCap(actor: Actor, caps: Capability[]) {
  if (!caps.some((c) => hasCap(actor.caps, c))) {
    throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
  }
}

/** Occupancy ids the actor may act for, within a property. Empty for staff roles. */
export function ownedOccupancyIds(actor: Actor, propertyId: string): string[] {
  return actor.memberships
    .filter((m) => m.propertyId === propertyId && m.occupancyId)
    .map((m) => m.occupancyId as string)
}

export function actorRoleIn(actor: Actor, propertyId: string): string | null {
  const m = actor.memberships.find((mm) => mm.propertyId === propertyId)
  return m?.role ?? null
}

/** Properties the actor holds any membership on. */
export function actorPropertyIds(actor: Actor): string[] {
  return Array.from(new Set(actor.memberships.map((m) => m.propertyId).filter(Boolean) as string[]))
}

/** Standard JSON error envelope. Never leaks internals. */
export function errorResponse(err: unknown) {
  if (err instanceof ApiError) {
    return Response.json(
      { error: { code: err.code, message: err.message, fields: err.fields ?? {} } },
      { status: err.status },
    )
  }
  console.error('[api]', err)
  return Response.json(
    { error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } },
    { status: 500 },
  )
}

export function ok<T>(data: T, status = 200) {
  return Response.json(data as unknown as Record<string, unknown>, { status })
}
