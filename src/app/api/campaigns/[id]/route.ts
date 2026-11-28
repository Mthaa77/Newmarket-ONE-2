import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, ownedOccupancyIds, requireAnyCap } from '@/lib/server/actor'
import { audit, notify, occupancyMemberUserIds } from '@/lib/server/audit'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try
    { const { id } = await params
    const actor = await getActor()
    requireAnyCap(actor, ['campaigns.view.all', 'campaigns.view.own'])
    const campaign = await db.campaign.findUnique({
      where: { id },
      include: {
        invitations: { include: { occupancy: { include: { retailer: true, unit: true } } } },
        submissions: { include: { occupancy: { include: { retailer: true } }, revisions: { orderBy: { version: 'desc' } } } },
      },
    })
    if (!campaign) throw new ApiError(404, 'NOT_FOUND', 'Campaign not found.')
    const canSeeAll = actor.caps.has('campaigns.view.all')
    const ownIds = ownedOccupancyIds(actor, campaign.propertyId)
    if (!canSeeAll && !campaign.invitations.some((i) => ownIds.includes(i.occupancyId))) {
      throw new ApiError(404, 'NOT_FOUND', 'Campaign not found.')
    }

    const invitations = (canSeeAll
      ? campaign.invitations
      : campaign.invitations.filter((i) => ownIds.includes(i.occupancyId)))
      .map((i) => ({
        id: i.id, occupancyId: i.occupancyId, state: i.state, invitedAt: i.invitedAt.toISOString(),
        retailer: i.occupancy.retailer.displayName, category: i.occupancy.retailer.category,
        unitCode: i.occupancy.unit.unitCode,
        hasSubmission: campaign.submissions.some((s) => s.occupancyId === i.occupancyId && s.state !== 'REJECTED'),
      }))

    const submissions = (canSeeAll
      ? campaign.submissions
      : campaign.submissions.filter((s) => ownIds.includes(s.occupancyId)))
      .map((s) => ({
        id: s.id, occupancyId: s.occupancyId, retailer: s.occupancy.retailer.displayName, state: s.state,
        revisions: s.revisions.map((r) => ({
          id: r.id, version: r.version, offerTitle: r.offerTitle, offerDetails: r.offerDetails,
          assetName: r.assetName, assetKind: r.assetKind, consent: r.consent, status: r.status,
          reviewerNote: r.reviewerNote, reviewedAt: r.reviewedAt?.toISOString() ?? null, submittedAt: r.submittedAt.toISOString(),
        })),
      }))

    return ok({
      campaign: {
        id: campaign.id, refCode: campaign.refCode, name: campaign.name, objectives: campaign.objectives,
        startsAt: campaign.startsAt.toISOString(), endsAt: campaign.endsAt.toISOString(),
        submissionDeadline: campaign.submissionDeadline.toISOString(),
        eligibilityCategories: JSON.parse(campaign.eligibilityCategories) as string[],
        channels: JSON.parse(campaign.channels) as string[],
        offerTerms: campaign.offerTerms, state: campaign.state,
      },
      invitations, submissions,
      canManage: actor.caps.has('campaigns.manage'),
      canReview: actor.caps.has('campaigns.review'),
      canSubmit: actor.caps.has('campaigns.submit') && campaign.invitations.some((i) => ownIds.includes(i.occupancyId)),
    })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    const body = await req.json()
    const campaign = await db.campaign.findUnique({ where: { id } })
    if (!campaign) throw new ApiError(404, 'NOT_FOUND', 'Campaign not found.')

    if (body.action === 'invite') {
      if (!actor.caps.has('campaigns.manage')) throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
      const ids: string[] = body.occupancyIds ?? []
      if (!ids.length) throw new ApiError(422, 'VALIDATION', 'Select at least one retailer.')
      const eligible = JSON.parse(campaign.eligibilityCategories) as string[]
      const created: string[] = []
      for (const occId of ids) {
        const occ = await db.occupancy.findUnique({ where: { id: occId }, include: { retailer: true } })
        if (!occ || occ.propertyId !== campaign.propertyId) throw new ApiError(404, 'NOT_FOUND', 'Retailer not in property scope.')
        if (eligible.length && !eligible.includes(occ.retailer.category)) {
          throw new ApiError(422, 'VALIDATION', `${occ.retailer.displayName} (${occ.retailer.category}) is outside the campaign eligibility.`)
        }
        const existing = await db.campaignInvitation.findUnique({
          where: { campaignId_occupancyId: { campaignId: id, occupancyId: occId } },
        })
        if (!existing) {
          await db.campaignInvitation.create({ data: { campaignId: id, occupancyId: occId } })
          created.push(occId)
          const members = await occupancyMemberUserIds(occId)
          await notify({ userIds: members, title: `Campaign invitation — ${campaign.name}`, body: 'You have been invited to participate. Confirm in your store workspace.', kind: 'CAMPAIGN', entityRef: campaign.refCode })
        }
      }
      await audit({ actor, action: 'campaign.invited', resourceType: 'campaign', resourceId: id, propertyId: campaign.propertyId, summary: `${created.length} retailer(s) invited to ${campaign.name}` })
      return ok({ invited: created.length })
    }

    if (body.action === 'respond') {
      const ownIds = ownedOccupancyIds(actor, campaign.propertyId)
      const occId = String(body.occupancyId ?? '')
      if (!actor.caps.has('campaigns.submit')) throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
      if (!ownIds.includes(occId)) throw new ApiError(404, 'NOT_FOUND', 'Invitation not found.')
      const invitation = await db.campaignInvitation.findUnique({ where: { campaignId_occupancyId: { campaignId: id, occupancyId: occId } } })
      if (!invitation) throw new ApiError(404, 'NOT_FOUND', 'Invitation not found.')
      const state = body.state === 'ACCEPTED' ? 'ACCEPTED' : 'DECLINED'
      await db.campaignInvitation.update({ where: { id: invitation.id }, data: { state, respondedAt: actor.scenarioNow } })
      await audit({ actor, action: 'campaign.responded', resourceType: 'campaign', resourceId: id, propertyId: campaign.propertyId, summary: `Invitation ${state.toLowerCase()} for ${campaign.name}` })
      return ok({ ok: true })
    }

    if (body.action === 'submit') {
      if (!actor.caps.has('campaigns.submit')) throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
      const ownIds = ownedOccupancyIds(actor, campaign.propertyId)
      const occId = String(body.occupancyId ?? ownIds[0] ?? '')
      if (!occId || !ownIds.includes(occId)) throw new ApiError(404, 'NOT_FOUND', 'Retailer not in your scope.')
      const invitation = await db.campaignInvitation.findUnique({ where: { campaignId_occupancyId: { campaignId: id, occupancyId: occId } } })
      if (!invitation) throw new ApiError(403, 'FORBIDDEN', 'No invitation exists for your store in this campaign.')
      if (invitation.state !== 'ACCEPTED') throw new ApiError(409, 'INVALID_STATE', 'Accept the campaign invitation before submitting an offer.')
      if (campaign.submissionDeadline < actor.scenarioNow) throw new ApiError(409, 'DEADLINE_PASSED', 'The submission deadline for this campaign has passed.')
      const { offerTitle, offerDetails, assetName, assetKind, consent } = body
      if (!offerTitle || !offerDetails) throw new ApiError(422, 'VALIDATION', 'Offer title and details are required.')
      if (!consent) throw new ApiError(422, 'VALIDATION', 'Confirm rights and consent for the supplied material.')

      const existing = await db.campaignSubmission.findFirst({ where: { campaignId: id, occupancyId: occId } })
      let submission = existing
      if (!submission) {
        submission = await db.campaignSubmission.create({ data: { campaignId: id, occupancyId: occId, state: 'SUBMITTED', latestRevision: 1 } })
      }
      const nextVersion = submission.latestRevision + (existing ? 1 : 0)
      const wasChangesRequested = submission.state === 'CHANGES_REQUESTED' || submission.state === 'REJECTED'
      await db.submissionRevision.create({
        data: {
          submissionId: submission.id, version: nextVersion, offerTitle, offerDetails,
          assetName: assetName ?? null, assetKind: assetKind ?? null, consent: true, status: 'SUBMITTED',
          submittedAt: actor.scenarioNow,
        },
      })
      await db.campaignSubmission.update({
        where: { id: submission.id },
        data: { state: wasChangesRequested ? 'RESUBMITTED' : 'SUBMITTED', latestRevision: nextVersion },
      })
      await audit({ actor, action: 'campaign.submitted', resourceType: 'campaign', resourceId: id, propertyId: campaign.propertyId, summary: `Offer submitted to ${campaign.name}` })
      await notify({ userIds: await db.membership.findMany({ where: { propertyId: campaign.propertyId, active: true, role: 'MARKETING_LEAD' }, select: { userId: true } }).then((r) => r.map((x) => x.userId)), title: `Campaign submission — ${campaign.name}`, body: offerTitle, kind: 'CAMPAIGN', entityRef: campaign.refCode, excludeUserId: actor.id })
      return ok({ ok: true }, 201)
    }

    if (body.action === 'review') {
      if (!actor.caps.has('campaigns.review')) throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
      const submission = await db.campaignSubmission.findUnique({ where: { id: String(body.submissionId ?? '') }, include: { revisions: { orderBy: { version: 'desc' }, take: 1 } } })
      if (!submission || submission.campaignId !== id) throw new ApiError(404, 'NOT_FOUND', 'Submission not found.')
      const revision = submission.revisions[0]
      if (!revision) throw new ApiError(409, 'INVALID_STATE', 'No submitted revision to review.')
      if (!['SUBMITTED', 'RESUBMITTED'].includes(revision.status)) {
        throw new ApiError(409, 'INVALID_STATE', 'The latest revision has already been reviewed.')
      }
      const decision = String(body.decision ?? '')
      if (!['APPROVED', 'REJECTED', 'CHANGES_REQUESTED'].includes(decision)) throw new ApiError(422, 'VALIDATION', 'Unsupported review decision.')
      const note = String(body.note ?? '').trim()
      if (decision !== 'APPROVED' && !note) throw new ApiError(422, 'VALIDATION', 'Give the retailer a reason so they can revise.')
      await db.submissionRevision.update({
        where: { id: revision.id },
        data: { status: decision, reviewerNote: note || null, reviewedBy: actor.id, reviewedAt: actor.scenarioNow },
      })
      await db.campaignSubmission.update({ where: { id: submission.id }, data: { state: decision } })
      const members = await occupancyMemberUserIds(submission.occupancyId)
      await notify({ userIds: members, title: `Campaign update — ${campaign.name}`, body: decision === 'APPROVED' ? 'Your offer was approved.' : `Your offer needs attention: ${note}`, kind: 'CAMPAIGN', entityRef: campaign.refCode, excludeUserId: actor.id })
      await audit({ actor, action: 'campaign.reviewed', resourceType: 'campaign', resourceId: id, propertyId: campaign.propertyId, summary: `Submission from ${submission.id} ${decision.toLowerCase()}${note ? `: ${note}` : ''}` })
      return ok({ ok: true })
    }

    if (body.action === 'publish') {
      if (!actor.caps.has('campaigns.manage')) throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
      if (!['OPEN', 'REVIEW', 'READY'].includes(campaign.state)) throw new ApiError(409, 'INVALID_STATE', 'Only active campaigns can be published.')
      const submissions = await db.campaignSubmission.findMany({ where: { campaignId: id } })
      const approved = submissions.filter((s) => s.state === 'APPROVED').length
      if (!approved) throw new ApiError(409, 'INVALID_STATE', 'Approve at least one retailer submission before publishing.')
      await db.campaign.update({ where: { id }, data: { state: 'PUBLISHED' } })
      await audit({ actor, action: 'campaign.published', resourceType: 'campaign', resourceId: id, propertyId: campaign.propertyId, summary: `${campaign.name} published with ${approved} approved submission(s) (simulated channels)` })
      return ok({ ok: true, approved })
    }

    if (body.action === 'remind') {
      if (!actor.caps.has('campaigns.manage')) throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
      const invitations = await db.campaignInvitation.findMany({ where: { campaignId: id, state: 'ACCEPTED' }, include: { occupancy: { include: { retailer: true } } } })
      const submissions = await db.campaignSubmission.findMany({ where: { campaignId: id } })
      let sent = 0
      for (const inv of invitations) {
        const has = submissions.some((s) => s.occupancyId === inv.occupancyId && ['SUBMITTED', 'RESUBMITTED', 'CHANGES_REQUESTED', 'APPROVED'].includes(s.state))
        if (!has) {
          const members = await occupancyMemberUserIds(inv.occupancyId)
          await notify({ userIds: members, title: `Reminder — ${campaign.name}`, body: 'Your campaign offer has not been submitted yet.', kind: 'CAMPAIGN', entityRef: campaign.refCode })
          sent++
        }
      }
      await audit({ actor, action: 'campaign.reminder', resourceType: 'campaign', resourceId: id, propertyId: campaign.propertyId, summary: `In-app reminders captured for ${sent} store(s)` })
      return ok({ sent })
    }

    throw new ApiError(422, 'VALIDATION', 'Unknown action.')
  } catch (err) {
    return errorResponse(err)
  }
}
