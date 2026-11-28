import { NextRequest } from 'next/server'
import { db } from '@/lib/db'
import { ApiError, errorResponse, getActor, ok, ownedOccupancyIds, requireCap } from '@/lib/server/actor'
import { audit, nextRef, notify, occupancyMemberUserIds } from '@/lib/server/audit'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    const canSeeAll = actor.caps.has('campaigns.view.all')
    const canSubmit = actor.caps.has('campaigns.view.own')
    if (!canSeeAll && !canSubmit) throw new ApiError(403, 'FORBIDDEN', 'Your role does not permit this action.')
    const ownIds = ownedOccupancyIds(actor, id)

    const campaigns = await db.campaign.findMany({
      where: { propertyId: id },
      orderBy: { startsAt: 'desc' },
      include: { invitations: true, submissions: { include: { revisions: { orderBy: { version: 'desc' } } } } },
    })

    const items = campaigns
      .filter((c) => canSeeAll || c.invitations.some((i) => ownIds.includes(i.occupancyId)))
      .map((c) => {
        const approved = c.submissions.filter((s) => s.state === 'APPROVED').length
        const responded = c.submissions.filter((s) => ['SUBMITTED', 'RESUBMITTED', 'CHANGES_REQUESTED', 'APPROVED'].includes(s.state)).length
        const accepted = c.invitations.filter((i) => i.state === 'ACCEPTED').length
        return {
          id: c.id, refCode: c.refCode, name: c.name, objectives: c.objectives,
          startsAt: c.startsAt.toISOString(), endsAt: c.endsAt.toISOString(),
          submissionDeadline: c.submissionDeadline.toISOString(),
          channels: JSON.parse(c.channels) as string[],
          state: c.state,
          invited: c.invitations.length,
          accepted, declined: c.invitations.filter((i) => i.state === 'DECLINED').length,
          responded, approved,
          participation: accepted ? Math.round((approved / accepted) * 100) : null,
          myInvitation: canSubmit
            ? c.invitations.filter((i) => ownIds.includes(i.occupancyId)).map((i) => ({ state: i.state, occupancyId: i.occupancyId }))[0] ?? null
            : null,
          mySubmissions: canSubmit
            ? c.submissions.filter((s) => ownIds.includes(s.occupancyId)).map((s) => ({ id: s.id, state: s.state, offer: s.revisions[0]?.offerTitle ?? null }))
            : undefined,
        }
      })
    return ok({ items, canManage: actor.caps.has('campaigns.manage') })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const actor = await getActor()
    requireCap(actor, 'campaigns.manage')
    const body = await req.json()
    const { name, objectives, startsAt, endsAt, submissionDeadline, eligibilityCategories, channels, offerTerms } = body
    if (!name || !startsAt || !endsAt || !submissionDeadline) {
      throw new ApiError(422, 'VALIDATION', 'Name, dates and submission deadline are required.')
    }
    const year = actor.scenarioNow.getFullYear()
    const refCode = await nextRef('CMP', id, year)
    const campaign = await db.campaign.create({
      data: {
        propertyId: id, refCode, name, objectives: objectives ?? '',
        startsAt: new Date(startsAt), endsAt: new Date(endsAt), submissionDeadline: new Date(submissionDeadline),
        eligibilityCategories: JSON.stringify(eligibilityCategories ?? []),
        channels: JSON.stringify(channels ?? []),
        offerTerms: offerTerms ?? null,
        state: 'OPEN',
        createdBy: actor.id,
      },
    })
    await audit({ actor, action: 'campaign.created', resourceType: 'campaign', resourceId: campaign.id, propertyId: id, summary: `Campaign ${refCode} created: ${name}` })
    return ok({ id: campaign.id, refCode }, 201)
  } catch (err) {
    return errorResponse(err)
  }
}
