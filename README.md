# NEWMARKET ONE — Connected Retail Intelligence

A concept digital operations workspace for **Mall at Newmarket** (Alberton, Gauteng): tenant engagement, mall operations and commercial intelligence in one connected platform. Built as the first branded configuration of the reusable **Carter Retail OS** foundation.

**Proposed product partnership:** Kabelo Kadiaka × Sihle Makama · **Delivery studio:** Carter Digitals (Pty) Ltd
**Status:** Experience prototype (R0) — concept demonstration with wholly fictional, deterministic data. No client approval, live data or cloud provisioning is implied.

> This build runs entirely locally. No external services, no real notifications, no real tenant data, no payments. Every figure in the UI is derived from the seeded operating record.

---

## Quick start

```bash
bun install
bun run db:push      # apply the Prisma schema to SQLite (db/custom.db)
bun run db:seed      # load the deterministic demo dataset
bun run dev          # Next.js dev server on http://localhost:3000
bun run lint         # ESLint
```

Open the Preview Panel (or `http://localhost:3000`) — the workspace boots straight into the Command centre as **Thandi Mokoena (Centre manager)**.

## Demo identities

Use the role switcher (top-right avatar) to simulate any of the seeded identities. Switching resets authorisation server-side — every request is re-checked against the new role's capabilities.

| Identity | Role | Workspace |
|---|---|---|
| Thandi Mokoena | Centre manager | Command centre, directory, triage/assign/verify, notices |
| Priya Naidoo | General manager | All views, exhibitions manage, compliance manage |
| Sipho Radebe | Facilities lead | Ticket queue, assignment, verification |
| Johan van Wyk | Facilities staff | Ticket queue, assignment, verification |
| Lerato Dlamini | Marketing lead | Campaign studio, notices, exhibitions |
| Nomvula Sithole | Finance reviewer | Turnover review, aggregates |
| Daniel Kruger | Leasing officer | Compliance & certificates |
| Zanele Mthembu | Security officer | Restricted incident log |
| Anele Khumalo | Store manager (Craft Lane Coffee) | My store, requests, notices, campaigns, own return |
| Fatima Patel | Store manager (Veda Wellness) + regional manager (Bela Beads) | Multi-store scope |
| Thabo Mahlangu | Store staff (Craft Lane Coffee) | Delegated limited actions |
| Michael Botha | Contractor (AC Mechanical) | My jobs only |
| Kabelo Kadiaka / Sihle Makama | Auditors | Read-only approved records |
| Bongi Mbatha | Centre manager (Riverside Crossing) | Isolation test property |

## Showcase journey (≈10 minutes)

1. **Command centre** (Thandi) — KPIs derived from the record: occupancy 96% (22/23 units, 99% by area), 11 open tickets (1 SLA overdue), notice acknowledgement 6/22, November reporting at 50%.
2. **Property map** — switch layers (Occupancy / Maintenance / Lease review / Category / Exhibitions); select unit G08 → store drawer → open profile.
3. **Switch to Anele (store manager)** — My store: acknowledge the two pending notices; submit the November turnover return (Reporting).
4. **Switch to Sipho (facilities)** — Maintenance: triage TKT-2026-018 (High) → assign AC Mechanical → SLA set.
5. **Switch to Michael (contractor)** — My jobs: accept → start → submit completion evidence.
6. **Back to Sipho** — verify & close the ticket; the overview KPI drops 11 → 10.
7. **Lerato (marketing)** — Campaign studio: review the changes-requested submission history, approve the resubmitted revision, publish (simulation). Exhibitions: attempt to approve the clashing hold BK-2026-005 — the server rejects it ("BK-2026-004 blocks this interval").
8. **Nomvula (finance)** — Reporting: review the submitted return, approve it, watch the aggregate trend reconcile.
9. **Settings** — advance the scenario clock (+1/+7 days) and watch overdue/expiring states recalculate; reset clock or dataset at any time.

## Negative access tests (all enforced server-side)

- Store A cannot read Store B's ticket/return — consistent `404`, no metadata leak.
- Property B manager cannot reach Newmarket data — `404`.
- A store cannot approve its own return — `403 FORBIDDEN`.
- Contractor sees only assigned jobs; cannot close own job or browse stores.
- Marketing has no raw turnover; individual figures never shown to peers.
- Overlapping exhibition confirmations are blocked transactionally.

## Scenario clock

All time-based states (SLA overdue, expiring certificates, deadlines) are computed against a fixed scenario clock — **26 Nov 2026, 09:00 SAST** — stored in the `Setting` table. Advance it from Settings; `bun run db:seed` restores it. Wall-clock time never enters demo state transitions.

## Architecture notes

- **Next.js 16 App Router + TypeScript**, Tailwind CSS 4, shadcn/ui (New York), TanStack Query, Zustand, Recharts, sonner.
- **Prisma + SQLite** (`db/custom.db`) as the local adaptation of the proposed PostgreSQL domain model (money stored as integer cents; BigInt serialized as strings).
- **API routes under `/api`** implement the scoped contract: every handler authenticates the demo actor (httpOnly cookie), resolves capabilities (`src/lib/caps.ts`), authorises the resource, executes the workflow, and appends audit events (`src/lib/server/`).
- **Enforced state machines:** maintenance (Submitted → Triaged → Assigned → In progress → Awaiting verification → Closed/Reopened/Cancelled), campaign invitations & revision reviews, booking pipeline with overlap prevention, sales-return versioning.
- **Demo-only role simulation** is a visible switcher backed by the same `can(actor, action, resource)` policy a production build would enforce; production builds must reject demo identity adapters (see master prompt §4).
- **POPIA/production boundary:** this prototype contains no personal data, no external sends, no file transfers (documents are metadata with a simulated scan lifecycle). Production requires the AWS regional architecture, security review and client acceptance described in `Newmarket_ONE_Master_Prompt_v2.md`.

## Key source paths

```
src/app/page.tsx                     single user-visible route (SPA)
src/components/nmo/                  app shell, views, store, API client, mall map
src/app/api/                         versioned demo API (me, properties, tickets, notices,
                                     campaigns, exhibitions, reporting, compliance,
                                     incidents, documents, notifications, audit, search)
src/lib/caps.ts                      capability model (role → capabilities)
src/lib/server/actor.ts              demo session, scoping, error envelope
src/lib/server/audit.ts              audit + notification helpers, ref codes, idempotency
prisma/schema.prisma                 full domain model (28 tables)
prisma/seed.ts                       deterministic dataset (run: bun run db:seed)
```

## Known limitations

- SQLite stands in for PostgreSQL; RLS, exclusion constraints and full concurrency tests are deferred to the R1 pilot work packages.
- Attachments are metadata-only with a simulated scan lifecycle — no file storage in the prototype.
- Notifications are in-app only (captured, never sent externally).
- The AI assistant, portfolio data lake, integrations and public forms are future phases per the master prompt release gates.
