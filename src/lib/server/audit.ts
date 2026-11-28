// Newmarket ONE — audit trail, notifications and shared server utilities.

import { db } from '@/lib/db'
import type { Actor } from './actor'
import { getScenarioNow } from './actor'

export async function audit(input: {
  actor: Actor | { id: string | null; displayName: string }
  action: string
  resourceType: string
  resourceId?: string
  propertyId?: string | null
  orgId?: string | null
  summary: string
}) {
  const scenarioNow = await getScenarioNow()
  await db.auditEvent.create({
    data: {
      actorUserId: input.actor.id,
      actorLabel: input.actor.displayName,
      orgId: input.orgId ?? null,
      propertyId: input.propertyId ?? null,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      summary: input.summary,
      createdAt: scenarioNow,
    },
  })
}

export async function notify(input: {
  userIds: string[]
  title: string
  body: string
  kind: string
  entityRef?: string
  excludeUserId?: string
}) {
  const ids = Array.from(new Set(input.userIds)).filter((u) => u && u !== input.excludeUserId)
  if (!ids.length) return
  const scenarioNow = await getScenarioNow()
  await db.notification.createMany({
    data: ids.map((userId) => ({
      userId,
      title: input.title,
      body: input.body,
      kind: input.kind,
      entityRef: input.entityRef ?? null,
      createdAt: scenarioNow,
    })),
  })
}

/** User ids holding an active membership bound to a specific occupancy. */
export async function occupancyMemberUserIds(occupancyId: string): Promise<string[]> {
  const rows = await db.membership.findMany({
    where: { occupancyId, active: true },
    select: { userId: true },
  })
  return rows.map((r) => r.userId)
}

/** User ids holding a role on a property (e.g. notify all facilities roles). */
export async function propertyRoleUserIds(propertyId: string, roles: string[]): Promise<string[]> {
  const rows = await db.membership.findMany({
    where: { propertyId, active: true, role: { in: roles } },
    select: { userId: true },
  })
  return rows.map((r) => r.userId)
}

/** Deterministic reference code: PREFIX-YYYY-NNNN based on existing rows. */
export async function nextRef(prefix: 'TKT' | 'NT' | 'CMP' | 'BK' | 'INC', propertyId: string, year: number): Promise<string> {
  let count = 0
  if (prefix === 'TKT') count = await db.ticket.count({ where: { propertyId } })
  else if (prefix === 'NT') count = await db.announcement.count({ where: { propertyId } })
  else if (prefix === 'CMP') count = await db.campaign.count({ where: { propertyId } })
  else if (prefix === 'BK') count = await db.exhibitionBooking.count({ where: { propertyId } })
  else if (prefix === 'INC') count = await db.incidentReport.count({ where: { propertyId } })
  return `${prefix}-${year}-${String(count + 1).padStart(3, '0')}`
}

/** Lightweight demo idempotency: same actor+key replays the stored result ref; different body → conflict. */
export async function idempotentReplay(actorId: string, key: string, bodyHash: string): Promise<{ replay: string | null; conflict: boolean }> {
  if (!key) return { replay: null, conflict: false }
  const row = await db.setting.findUnique({ where: { key: `idem:${actorId}:${key}` } })
  if (!row) return { replay: null, conflict: false }
  const [hash, ref] = row.value.split('|')
  if (hash !== bodyHash) return { replay: null, conflict: true }
  return { replay: ref, conflict: false }
}

export async function idempotentStore(actorId: string, key: string, bodyHash: string, resultRef: string) {
  if (!key) return
  await db.setting.upsert({
    where: { key: `idem:${actorId}:${key}` },
    create: { key: `idem:${actorId}:${key}`, value: `${bodyHash}|${resultRef}` },
    update: { value: `${bodyHash}|${resultRef}` },
  })
}

export function simpleHash(input: string): string {
  let h = 5381
  for (let i = 0; i < input.length; i++) h = ((h << 5) + h + input.charCodeAt(i)) | 0
  return String(h)
}
