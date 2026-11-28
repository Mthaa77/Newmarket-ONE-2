import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, ownedOccupancyIds, requireAnyCap, requireCap } from '@/lib/server/actor'
import { audit } from '@/lib/server/audit'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireAnyCap(actor, ['documents.view'])
    const ownIds = ownedOccupancyIds(actor, id)
    const roles = actor.roles
    const docs = await db.documentRecord.findMany({ where: { propertyId: id }, orderBy: { createdAt: 'desc' } })
    const visible = docs.filter((d) => {
      const allowedRoles = JSON.parse(d.visibilityRoles) as string[]
      const roleOk = allowedRoles.some((r) => roles.includes(r))
      if (!roleOk) return false
      // Occupancy-scoped documents are only visible to that store's members or staff.
      if (d.associatedType === 'OCCUPANCY' && d.associatedId) {
        return actor.caps.has('directory.view.all') || ownIds.includes(d.associatedId)
      }
      return true
    })
    return ok({
      canUpload: actor.caps.has('documents.upload'),
      items: visible.map((d) => ({
        id: d.id, name: d.name, kind: d.kind, sizeKb: d.sizeKb, version: d.version,
        scanStatus: d.scanStatus, associatedType: d.associatedType,
        uploadedBy: d.uploadedBy, createdAt: d.createdAt.toISOString(),
      })),
      note: 'Concept demonstration — documents are represented as metadata with a simulated scan lifecycle; no files are stored or transferred.',
    })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireCap(actor, 'documents.upload')
    const body = await req.json()
    const { name, kind, sizeKb, associatedType, associatedId } = body
    if (!name || !kind) throw new ApiError(422, 'VALIDATION', 'Document name and type are required.')
    if (sizeKb && Number(sizeKb) > 10240) throw new ApiError(422, 'VALIDATION', 'Demo limit is 10 MB per file.')
    if (/\.(svg|html?|exe|sh|bat|js)$/i.test(name)) throw new ApiError(422, 'VALIDATION', 'Executable and script files are not permitted.')
    const doc = await db.documentRecord.create({
      data: {
        propertyId: id, name, kind, sizeKb: Number(sizeKb) || 128,
        associatedType: associatedType ?? 'GENERAL', associatedId: associatedId ?? null,
        scanStatus: 'PENDING_UPLOAD', visibilityRoles: JSON.stringify(actor.roles.includes('STORE_MANAGER') || actor.roles.includes('REGIONAL_MANAGER') ? [...actor.roles, 'CENTRE_MANAGER', 'FACILITIES_LEAD'] : actor.roles),
        uploadedBy: actor.id,
      },
    })
    await audit({ actor, action: 'document.registered', resourceType: 'document', resourceId: doc.id, propertyId: id, summary: `${name} registered (pending scan)` })
    return ok({ id: doc.id }, 201)
  } catch (err) {
    return errorResponse(err)
  }
}
