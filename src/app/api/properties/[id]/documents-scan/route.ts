import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, requireCap } from '@/lib/server/actor'
import { audit } from '@/lib/server/audit'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: propertyId } = await params
    const actor = await getActor()
    const body = await req.json()
    const docId = String(body.docId ?? '')
    const doc = await db.documentRecord.findUnique({ where: { id: docId } })
    if (!doc || doc.propertyId !== propertyId) throw new ApiError(404, 'NOT_FOUND', 'Document not found.')
    const isUploader = doc.uploadedBy === actor.id
    if (!isUploader && !actor.caps.has('documents.upload')) throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
    if (String(body.action ?? '') !== 'complete-scan') throw new ApiError(422, 'VALIDATION', 'Unknown action.')
    if (doc.scanStatus !== 'PENDING_UPLOAD') throw new ApiError(409, 'INVALID_STATE', 'This document has already been processed.')
    // Simulated scan lifecycle for the concept demo (no real file transfer occurs).
    await db.documentRecord.update({ where: { id: docId }, data: { scanStatus: 'CLEAN' } })
    await audit({ actor, action: 'document.scan_completed', resourceType: 'document', resourceId: docId, propertyId, summary: `${doc.name} marked clean (simulated scan)` })
    return ok({ ok: true, scanStatus: 'CLEAN' })
  } catch (err) {
    return errorResponse(err)
  }
}
