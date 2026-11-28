# BUILD STATUS — Newmarket ONE (experience prototype, R0)

Updated: premium experience pass (R0.2) · Scope: WP00–WP05 of `Newmarket_ONE_Master_Prompt_v2.md` + design system upgrade

## Premium experience pass (R0.2) — verified in-browser

| Upgrade | Detail |
|---|---|
| Premium colour & gradient system | Extended accent spectrum: `--copper`, `--champagne`, `--plum`, `--teal`, `--rose`, `--royal` (+ soft variants, light & dark). New gradient utilities: `.gradient-gold` (champagne-copper blend), `.gradient-royal`, `.mesh-premium` (gold/plum/teal aurora mesh), `.mesh-sunset` (celebration), `.mesh-cool` (creative panels), `.text-aurora` (animated multi-hue gradient text), `.conic-frame` (iridescent spinning conic border), `.spotlight` (pointer-tracked gold spotlight), `.sweep-hover` (shimmer sweep on hover) |
| Typography & fonts | Added JetBrains Mono (`--font-jetbrains`, `font-mono-premium` with zero-style slashed numerals) for data-dense stamps/refs; `.display-xl/.display-lg` display scale; `.eyebrow` label style; swap-friendly font loading |
| Motion & transitions | `AnimatePresence` view transitions (blur + slide) in the router; spring `layoutId` gold active-bar in sidebar nav and active pill in the mobile dock; CSS `.stagger` entrance for card grids (campaigns, compliance, exhibitions, documents); `.glow-breathe`, `.float-slow`, `.pop-in`, `.check-draw`, `.ring-draw`, `.scan-line`, `.confetti-piece`, `.ribbon-wave`, aurora text shift — all reduced-motion safe |
| Premium interactive kit (`src/components/nmo/premium.tsx`) | `AnimatedNumber` (spring count-up, reduced-motion jump), `SpotlightCard`, `ProgressRing` (draw-on), `Stepper` (animated connector fill + draw-on ticks), `UploadDropzone` (armed drag state, validation, preview), `Confetti` (CSS burst), `WizardShell` (sticky stepper header, animated step body, gradient footer rail), `SuccessPanel`, `InfoTile` |
| Upload onboarding (Documents) | Multi-step guided wizard: Add file (dropzone + validation, executable/oversize rejection) → Classify (association radio cards, visibility note) → Register & scan (4-checkpoint animated scan lifecycle wired to real POST + scan-complete API, progress bar) → Live (`SuccessPanel` + confetti + ref chip). `Upload document` gradient CTA in PageHeader; empty state deep-links into onboarding |
| Submission onboarding (Reporting) | Submit-return dialog rebuilt as guided wizard: figure entry with live ZAR formatted preview (gold serif) → Confirm & submit (statement-of-truth summary card, deadline/late info tiles, explicit late-confirmation consent) → animated success with confetti + ref code + version ring |
| Personalisation & polish | Overview greeting is role-aware (store managers greeted by first name); hero band upgraded to `rounded-3xl` + aurora drift + pointer spotlight + count-up KPIs; gate brand lockup uses conic-frame + aurora wordmark; gate adds interactive capability showcase cards; settings scenario clock tile gets gradient-royal + sweep hover; review dialog amount tile gets mesh accent |
| Evidence | `download/v3-01…17`: gate (mesh + showcase), overview light/dark, upload wizard steps 1–4 (file pick, classify, scan checkpoints, done), documents library after registration, submit wizard steps 1–3, success celebration with confetti, dark mode, mobile 390px |

Checks: `bun run lint` clean · `tsc --noEmit` clean (app code) · demo data reset to seed after verification.

## Premium design pass (R0.1) — verified in-browser

| Upgrade | Detail |
|---|---|
| Typography | Added Fraunces variable serif (`--font-fraunces`) for editorial display; serif page titles in every view (`PageHeader`), serif KPI values, gold italic accent in hero headline; Space Grotesk headings + Inter body retained; `tnum` numerals kept for data |
| Geometry | Base radius 0.75rem → 1rem (`rounded-xl`/`2xl`/`3xl` scale remapped in Tailwind theme) — premium rounded corners across cards, inputs, chips, dock |
| Elevation | New layered shadow scale: `.elevated` (default surfaces), `.shadow-premium` (hero cards, gate identities, floating dock), `.hover-glow` (champagne glow bloom on hover) |
| Landing page (WelcomeGate) | Cinematic rebuild: real mall exterior photo backdrop (public reference imagery, graceful gradient fallback chain), navy scrim + aurora drift + film-grain, Fraunces headline, verified centre facts (42,488 m² GLA · 1,803 bays · 22 Oct 2015 · 72 entries), anchor tenant ticker (marquee, pause-on-hover), public contact rail (address, GPS, hours, reception), sticky brand panel on desktop, searchable identity cards |
| Utilities | `.glass`/`.glass-dark`, `.gradient-ring` (animated gold hairline border), `.noise-overlay`, `.aurora` (ambient motion), `.ticker-track` marquee, `.progress-sweep` loading line, `.font-editorial` scale |
| Shell polish | Gold gradient-ring brand mark, elevated property switcher/search/notification controls, rounded active nav with gold glow, floating rounded-3xl mobile dock with safe-area inset |
| Shared bits | Serif page headers, elevated `Section` cards, serif KPI values with hover glow, rounded-2xl empty states |

Evidence: `download/premium-01…12` (gate light/dark desktop + mobile, workspace overview light/dark, tenants, map, mobile store workspace, search filter interaction).

## Delivered (verified in-browser, R0 base)

| Module | Status | Evidence |
|---|---|---|
| Premium design system (navy/champagne-gold, light+dark, Space Grotesk/Inter, tnum) | verified | screenshots `download/final-01…`, dark `verify-20` |
| Responsive shell: collapsible navy sidebar, sticky topbar, breadcrumbs, mobile bottom nav + More sheet, safe-area, sticky footer | verified | `verify-21/22` (390×844), desktop 1440×900 |
| Demo session + capability model (`can(actor, action, resource)`), role switcher | verified | server-side checks on every route; switcher toast |
| M01 Command centre: derived KPIs, drill-downs, 14-day activity chart, category donut, watchlists, audit-derived activity | verified | `final-01` |
| M02 Tenant directory & occupancy lifecycle: filters, profile drawer, contacts edit, occupancy create, history preserved | verified | `verify-06/07` |
| M03 Interactive map: 5 layers, pan/zoom, keyboard selection, legend, unit drawer, illustrative caption | verified | `verify-04/05` |
| M04 Maintenance: create (idempotency key), triage, assignment (team/contractor + SLA), evidence, verify/close, reopen, comment, append-only history, version conflicts | verified | `verify-09…16` (full store→facilities→contractor→facilities loop) |
| M05 Notices: compose, audience targeting, publish snapshot, acknowledgement tracking, outstanding list | verified | `verify-07` (2→0 acks), KPI 27%→32% cross-role |
| M06 Campaigns: create, invite (eligibility-enforced), respond, submit/revise, review (approve/changes/reject), publish approved-only, reminders | verified | `verify-19`; revision history in detail drawer |
| M07 Exhibitions: spaces, application, hold→approve→confirm, transactional clash prevention, blackouts, quotes | verified | clash banner + rejection toast `verify-18` |
| M08 Reporting: period states, obligated snapshot, submit (deadline check), version history, finance review, aggregates, missing≠zero | verified | store submit `verify-08`; review via finance session |
| M09 Compliance: certificates, expiry tones, renew (new version), accept/reject review | verified | view + actions exercised |
| M10 Security: restricted incident log, escalation note, transitions | verified | view exercised |
| M11 Documents: scoped visibility, scan lifecycle (pending→clean), quarantine examples, type policy | verified | view exercised |
| Audit trail + notifications (bell, mark-read, deep-links) | verified | used throughout |
| Scenario clock (advance/reset), demo dataset restore | verified | Settings exercised via API |
| Global permission-aware search | verified | command dialog (scoped results) |
| Negative tests: cross-store ticket 404, cross-property 404, self-approve 403, booking conflict 409, marketing no-raw-sales (card hidden) | verified | curl + UI |

## Checks actually run

- `bunx tsc --noEmit` — clean (0 errors in `src/`, seed).
- `bun run lint` (ESLint) — clean.
- `bun prisma/seed.ts` — idempotent (ran 3×, incl. post-schema-change).
- Agent Browser E2E — golden paths listed above; console clean after final reload; screenshots in `download/`.

## Adaptations vs. master prompt (documented, least-disruptive)

1. **SQLite + Prisma** instead of PostgreSQL/RDS (sandbox constraint). Money = integer cents; scoping enforced in repository layer; RLS/exclusion constraints deferred to R1 with negative tests already in place.
2. **Single route (`/`) with client-side views** instead of `/p/:id/...` paths (sandbox preview constraint); the route contract is preserved in the view store and API scope checks.
3. **Simulated scan lifecycle** for documents (no object storage in prototype).
4. **Demo identity via httpOnly cookie** instead of Cognito; production must reject this adapter (fail-closed per §4).
5. Docs consolidated into this file + README for the prototype; ADR/API/threat-model docs belong to WP06+ when the real API/DB land.

## Not started (next work packages)

- WP06 real auth + PostgreSQL migrations/RLS, WP07 real operational API, WP08 async/commercial API (outbox→SQS), WP09 SQL metric dictionary + reconciliation tests, WP10 CDK/Wrangler IaC, WP11+ gated on explicit approvals.
- Deferred by design: AI assistant, portfolio lake, public forms/Turnstile, WhatsApp/push, 3D twin (R3/R4 gates).
