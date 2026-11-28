import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, ownedOccupancyIds, requireAnyCap, requireCap } from '@/lib/server/actor'
import { audit } from '@/lib/server/audit'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireCap(actor, 'compliance.manage')
    const cert = await db.complianceCertificate.findUnique({ where: { id } })
    if (!cert || cert.propertyId !== id) throw new ApiError(404, 'NOT_FOUND', 'Certificate not found.')
    const body = await req.json()
    const action = String(body.action ?? '')

    if (action === 'review') {
      const decision = body.decision === 'approve' ? 'VALID' : 'REJECTED'
      if (decision === 'REJECTED' && !String(body.note ?? '').trim()) {
        throw new ApiError(422, 'VALIDATION', 'A rejection reason is required.')
      }
      await db.complianceCertificate.update({
        where: { id },
        data: { status: decision, reviewerNote: String(body.note ?? '') || null, version: { increment: 1 }, updatedBy: actor.id },
      })
      await audit({ actor, action: 'certificate.reviewed', resourceType: 'certificate', resourceId: id, propertyId: id, summary: `${cert.docType} for ${cert.holder} ${decision.toLowerCase()}` })
      return ok({ ok: true })
    }

    if (action === 'renew') {
      const effective = body.effectiveDate ? new Date(body.effectiveDate) : actor.scenarioNow
      const expiry = body.expiryDate ? new Date(body.expiryDate) : null
      if (!expiry || expiry <= effective) throw new ApiError(422, 'VALIDATION', 'Provide a new expiry date after the effective date.')
      await db.complianceCertificate.update({
        where: { id },
        data: {
          effectiveDate: effective, expiryDate: expiry,
          status: 'PENDING_REVIEW', version: { increment: 1 }, reviewerNote: null, updatedBy: actor.id,
        },
      })
      await audit({ actor, action: 'certificate.renewed', resourceType: 'certificate', resourceId: id, propertyId: id, summary: `${cert.docType} for ${cert.holder} renewal submitted for review` })
      return ok({ ok: true })
    }

    throw new ApiError(422, 'VALIDATION', 'Unknown action.')
  } catch (err) {
    return errorResponse(err)
  }
}
