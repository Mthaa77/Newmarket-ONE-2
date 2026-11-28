// Newmarket ONE — capability model (shared by demo UI gating and server enforcement).
// Deny by default: a capability must be granted by an explicit role membership.

export type Capability =
  | 'overview.view'
  | 'directory.view.all'
  | 'directory.view.own'
  | 'directory.manage'
  | 'map.view'
  | 'tickets.view.all'
  | 'tickets.view.own'
  | 'tickets.view.assigned'
  | 'tickets.create'
  | 'tickets.triage'
  | 'tickets.assign'
  | 'tickets.verify'
  | 'notices.view'
  | 'notices.publish'
  | 'notices.ack'
  | 'campaigns.view.all'
  | 'campaigns.view.own'
  | 'campaigns.manage'
  | 'campaigns.review'
  | 'campaigns.submit'
  | 'exhibitions.view'
  | 'exhibitions.manage'
  | 'reporting.view.aggregate'
  | 'reporting.view.raw'
  | 'reporting.submit'
  | 'reporting.review'
  | 'compliance.view'
  | 'compliance.manage'
  | 'security.view'
  | 'security.manage'
  | 'documents.view'
  | 'documents.upload'
  | 'audit.view'
  | 'settings.view'

const V = <const T extends readonly Capability[]>(caps: T) => caps

export const ROLE_CAPABILITIES: Record<string, readonly Capability[]> = {
  CENTRE_MANAGER: V([
    'overview.view', 'directory.view.all', 'directory.manage', 'map.view',
    'tickets.view.all', 'tickets.create', 'tickets.triage', 'tickets.assign', 'tickets.verify',
    'notices.view', 'notices.publish',
    'campaigns.view.all', 'exhibitions.view',
    'reporting.view.aggregate', 'compliance.view',
    'security.view', 'documents.view', 'audit.view', 'settings.view',
  ]),
  GENERAL_MANAGER: V([
    'overview.view', 'directory.view.all', 'directory.manage', 'map.view',
    'tickets.view.all', 'tickets.triage', 'tickets.assign', 'tickets.verify',
    'notices.view', 'notices.publish',
    'campaigns.view.all', 'exhibitions.view', 'exhibitions.manage',
    'reporting.view.aggregate', 'compliance.view', 'compliance.manage',
    'security.view', 'documents.view', 'audit.view', 'settings.view',
  ]),
  FACILITIES_LEAD: V([
    'overview.view', 'directory.view.all', 'map.view',
    'tickets.view.all', 'tickets.triage', 'tickets.assign', 'tickets.verify', 'tickets.create',
    'notices.view', 'documents.view', 'documents.upload',
  ]),
  FACILITIES_STAFF: V([
    'overview.view', 'directory.view.all', 'map.view',
    'tickets.view.all', 'tickets.create', 'tickets.assign', 'tickets.verify',
    'notices.view', 'documents.view', 'documents.upload',
  ]),
  MARKETING_LEAD: V([
    'overview.view', 'directory.view.all', 'map.view',
    'notices.view', 'notices.publish',
    'campaigns.view.all', 'campaigns.manage', 'campaigns.review',
    'exhibitions.view', 'exhibitions.manage',
    'documents.view', 'documents.upload',
  ]),
  FINANCE_REVIEWER: V([
    'overview.view', 'directory.view.all', 'map.view',
    'reporting.view.aggregate', 'reporting.view.raw', 'reporting.review',
    'audit.view', 'settings.view',
  ]),
  LEASING_OFFICER: V([
    'overview.view', 'directory.view.all', 'directory.manage', 'map.view',
    'compliance.view', 'compliance.manage',
    'exhibitions.view', 'documents.view',
  ]),
  SECURITY_OFFICER: V([
    'overview.view', 'map.view', 'security.view', 'security.manage',
  ]),
  AUDITOR: V([
    'overview.view', 'directory.view.all', 'map.view',
    'tickets.view.all', 'notices.view', 'campaigns.view.all',
    'exhibitions.view', 'reporting.view.aggregate', 'compliance.view',
    'security.view', 'audit.view', 'settings.view',
  ]),
  STORE_MANAGER: V([
    'overview.view', 'directory.view.own',
    'tickets.view.own', 'tickets.create',
    'notices.view', 'notices.ack',
    'campaigns.view.own', 'campaigns.submit',
    'reporting.submit',
    'compliance.view', 'documents.view', 'documents.upload',
  ]),
  REGIONAL_MANAGER: V([
    'overview.view', 'directory.view.own',
    'tickets.view.own', 'tickets.create',
    'notices.view', 'notices.ack',
    'campaigns.view.own', 'campaigns.submit',
    'reporting.submit',
    'compliance.view', 'documents.view', 'documents.upload',
  ]),
  STORE_STAFF: V([
    'overview.view', 'directory.view.own',
    'tickets.view.own', 'tickets.create',
    'notices.view', 'notices.ack',
  ]),
  CONTRACTOR: V([
    'overview.view', 'tickets.view.assigned', 'map.view',
  ]),
}

export const ROLE_LABELS: Record<string, string> = {
  CENTRE_MANAGER: 'Centre manager',
  GENERAL_MANAGER: 'General manager',
  FACILITIES_LEAD: 'Facilities lead',
  FACILITIES_STAFF: 'Facilities staff',
  MARKETING_LEAD: 'Marketing lead',
  FINANCE_REVIEWER: 'Finance reviewer',
  LEASING_OFFICER: 'Leasing officer',
  SECURITY_OFFICER: 'Security officer',
  AUDITOR: 'Auditor',
  STORE_MANAGER: 'Store manager',
  REGIONAL_MANAGER: 'Regional retail manager',
  STORE_STAFF: 'Store staff',
  CONTRACTOR: 'Contractor',
}

export function capsForRoles(roles: string[]): Set<Capability> {
  const out = new Set<Capability>()
  for (const r of roles) {
    const caps = ROLE_CAPABILITIES[r]
    if (caps) for (const c of caps) out.add(c)
  }
  return out
}

export function hasCap(caps: Set<Capability>, cap: Capability): boolean {
  return caps.has(cap)
}
