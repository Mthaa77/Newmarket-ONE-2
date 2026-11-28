import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, ownedOccupancyIds, requireAnyCap, requireCap } from '@/lib/server/actor'
import { audit } from '@/lib/server/audit'

const OPEN_TICKET_STATES = ['SUBMITTED', 'TRIAGED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_VERIFICATION', 'REOPENED']

async function loadScoped(occupancyId: string, actor: Awaited<ReturnType<typeof getActor>>) {
  const occupancy = await db.occupancy.findUnique({
    where: { id: occupancyId },
    include: { retailer: true, unit: true, property: true },
  })
  if (!occupancy) throw new ApiError(404, 'NOT_FOUND', 'Occupancy not found.')
  const canSeeAll = actor.caps.has('directory.view.all') && actorPropertyIdsHas(actor, occupancy.propertyId)
  const own = ownedOccupancyIds(actor, occupancy.propertyId).includes(occupancyId)
  if (!canSeeAll && !own) throw new ApiError(404, 'NOT_FOUND', 'Occupancy not found.')
  return occupancy
}

function actorPropertyIdsHas(actor: Awaited<ReturnType<typeof getActor>>, propertyId: string) {
  return actor.memberships.some((m) => m.propertyId === propertyId)
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireAnyCap(actor, ['directory.view.all', 'directory.view.own'])
    const occupancy = await loadScoped(id, actor)
    const propertyId = occupancy.propertyId
    const canSeeAll = actor.caps.has('directory.view.all') && actorPropertyIdsHas(actor, propertyId)
    const isOwnOccupancy = ownedOccupancyIds(actor, propertyId).includes(id)
    const now = actor.scenarioNow

    const [tickets, lease, certificates, invitationRows, submissionRows, noticeRecipients, documents, endedHistory] = await Promise.all([
      db.ticket.findMany({
        where: { occupancyId: id },
        orderBy: { createdAt: 'desc' },
        include: { workOrders: { include: { contractor: true } } },
      }),
      db.leaseRef.findFirst({ where: { occupancyId: id } }),
      db.complianceCertificate.findMany({ where: { occupancyId: id }, orderBy: { expiryDate: 'desc' } }),
      db.campaignInvitation.findMany({ where: { occupancyId: id }, include: { campaign: true } }),
      db.campaignSubmission.findMany({ where: { occupancyId: id }, include: { campaign: true, revisions: { orderBy: { version: 'desc' } } } }),
      db.announcementRecipient.findMany({
        where: { occupancyId: id },
        include: { announcement: { select: { id: true, title: true, status: true, requiresAck: true, ackDeadline: true, publishedAt: true, version: true } } },
        orderBy: { deliveredAt: 'desc' },
        take: 12,
      }),
      db.documentRecord.findMany({ where: { associatedType: 'OCCUPANCY', associatedId: id } }),
      db.occupancy.count({ where: { unitId: occupancy.unitId, activeTo: { not: null } } }),
    ])

    const openTickets = tickets.filter((t) => OPEN_TICKET_STATES.includes(t.state))
    const canSeeReturns = (canSeeAll && actor.caps.has('reporting.view.raw')) || (isOwnOccupancy && actor.caps.has('reporting.submit'))
    let returnsSummary: { approvedMonths: number; pending: boolean } | null = null
    if (canSeeReturns) {
      const returns = await db.salesReturn.findMany({ where: { occupancyId: id } })
      returnsSummary = {
        approvedMonths: returns.filter((r) => r.state === 'APPROVED').length,
        pending: returns.some((r) => ['SUBMITTED', 'RESUBMITTED', 'CHANGES_REQUESTED'].includes(r.state)),
      }
    }

    return ok({
      occupancy: {
        id: occupancy.id,
        tradingStatus: occupancy.tradingStatus,
        reportingObligation: occupancy.reportingObligation,
        activeFrom: occupancy.activeFrom.toISOString(),
        activeTo: occupancy.activeTo?.toISOString() ?? null,
      },
      retailer: {
        displayName: occupancy.retailer.displayName,
        legalName: occupancy.retailer.legalName,
        category: occupancy.retailer.category,
        color: occupancy.retailer.color,
        contactName: occupancy.retailer.contactName,
        contactEmail: occupancy.retailer.contactEmail,
        contactPhone: occupancy.retailer.contactPhone,
      },
      unit: { unitCode: occupancy.unit.unitCode, zone: occupancy.unit.zone, areaSqm: occupancy.unit.areaSqm, unitType: occupancy.unit.unitType },
      propertyId,
      lease: lease ? {
        externalRef: lease.externalRef,
        systemName: lease.systemName,
        leaseExpiry: lease.leaseExpiry.toISOString(),
        renewalMilestone: lease.renewalMilestone?.toISOString() ?? null,
        fitOutStatus: lease.fitOutStatus,
      } : null,
      certificates: certificates.map((c) => ({
        id: c.id, docType: c.docType, status: c.status, effectiveDate: c.effectiveDate.toISOString(),
        expiryDate: c.expiryDate.toISOString(), version: c.version, reviewerNote: canSeeAll ? c.reviewerNote : null,
      })),
      tickets: {
        open: openTickets.length,
        items: tickets.slice(0, 12).map((t) => ({
          id: t.id, refCode: t.refCode, title: t.title, state: t.state, priority: t.priority,
          createdAt: t.createdAt.toISOString(), slaDueAt: t.slaDueAt?.toISOString() ?? null,
          overdue: Boolean(t.slaDueAt && t.slaDueAt < now && OPEN_TICKET_STATES.includes(t.state)),
        })),
      },
      campaigns: {
        invitations: invitationRows.map((i) => ({ campaign: i.campaign.name, state: i.state, campaignState: i.campaign.state, refCode: i.campaign.refCode })),
        submissions: submissionRows.map((s) => ({
          campaign: s.campaign.name, state: s.state,
          latestRevision: s.revisions[0] ? { version: s.revisions[0].version, status: s.revisions[0].status, offerTitle: s.revisions[0].offerTitle } : null,
        })),
      },
      notices: canSeeAll || isOwnOccupancy ? noticeRecipients.map((r) => ({
        title: r.announcement.title, status: r.announcement.status, requiresAck: r.announcement.requiresAck,
        publishedAt: r.announcement.publishedAt?.toISOString() ?? null, deliveredAt: r.deliveredAt.toISOString(),
        ackAt: r.ackAt?.toISOString() ?? null,
      })) : [],
      documents: documents.filter((d) => d.scanStatus === 'CLEAN').map((d) => ({ id: d.id, name: d.name, kind: d.kind, createdAt: d.createdAt.toISOString() })),
      priorOccupancies: canSeeAll ? endedHistory : undefined,
      returnsSummary,
      canManage: canSeeAll && actor.caps.has('directory.manage'),
    })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireAnyCap(actor, ['directory.manage', 'directory.view.own'])
    const occupancy = await loadScoped(id, actor)
    const body = await req.json()
    const canSeeAll = actor.caps.has('directory.view.all') && actorPropertyIdsHas(actor, occupancy.propertyId)

    if (canSeeAll && actor.caps.has('directory.manage')) {
      if (typeof body.tradingStatus === 'string') {
        await db.occupancy.update({ where: { id }, data: { tradingStatus: body.tradingStatus } })
        await audit({
          actor, action: 'occupancy.updated', resourceType: 'occupancy', resourceId: id, propertyId: occupancy.propertyId,
          summary: `${occupancy.retailer.displayName} trading status set to ${body.tradingStatus}`,
        })
      }
      if (typeof body.contactName === 'string' || typeof body.contactEmail === 'string' || typeof body.contactPhone === 'string') {
        await db.retailer.update({
          where: { id: occupancy.retailerId },
          data: {
            contactName: body.contactName ?? occupancy.retailer.contactName,
            contactEmail: body.contactEmail ?? occupancy.retailer.contactEmail,
            contactPhone: body.contactPhone ?? occupancy.retailer.contactPhone,
          },
        })
        await audit({
          actor, action: 'occupancy.contacts_updated', resourceType: 'occupancy', resourceId: id, propertyId: occupancy.propertyId,
          summary: `Contacts updated for ${occupancy.retailer.displayName}`,
        })
      }
    } else {
      // Store-side may update own contact people only.
      if (typeof body.contactName === 'string' || typeof body.contactEmail === 'string' || typeof body.contactPhone === 'string') {
        await db.retailer.update({
          where: { id: occupancy.retailerId },
          data: {
            contactName: body.contactName ?? occupancy.retailer.contactName,
            contactEmail: body.contactEmail ?? occupancy.retailer.contactEmail,
            contactPhone: body.contactPhone ?? occupancy.retailer.contactPhone,
          },
        })
        await audit({
          actor, action: 'occupancy.contacts_updated', resourceType: 'occupancy', resourceId: id, propertyId: occupancy.propertyId,
          summary: `Store contacts self-updated for ${occupancy.retailer.displayName}`,
        })
      }
    }
    return ok({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
