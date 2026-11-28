// Newmarket ONE — shared client-safe formatting helpers (en-ZA, Africa/Johannesburg).

const zar = new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR', maximumFractionDigits: 0 })
const zar2 = new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR', minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function zarFromCents(cents: string | number | bigint, precise = false): string {
  const n = typeof cents === 'bigint' ? Number(cents) : Number(cents)
  return precise ? zar2.format(n / 100) : zar.format(Math.round(n / 100))
}

export function zarCompactFromCents(cents: string | number | bigint): string {
  const n = typeof cents === 'bigint' ? Number(cents) : Number(cents)
  const r = n / 100
  if (Math.abs(r) >= 1_000_000) return `R${(r / 1_000_000).toFixed(2)}m`
  if (Math.abs(r) >= 1_000) return `R${(r / 1_000).toFixed(0)}k`
  return `R${r.toFixed(0)}`
}

export function fmtDate(input: string | Date | null | undefined): string {
  if (!input) return '—'
  const d = new Date(input)
  return new Intl.DateTimeFormat('en-ZA', { day: '2-digit', month: 'short', year: 'numeric' }).format(d)
}

export function fmtDateTime(input: string | Date | null | undefined): string {
  if (!input) return '—'
  const d = new Date(input)
  return new Intl.DateTimeFormat('en-ZA', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
}

export function fmtTime(input: string | Date | null | undefined): string {
  if (!input) return '—'
  return new Intl.DateTimeFormat('en-ZA', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(input))
}

export function fmtMonth(input: string | Date | null | undefined): string {
  if (!input) return '—'
  return new Intl.DateTimeFormat('en-ZA', { month: 'long', year: 'numeric' }).format(new Date(input))
}

/** Relative to the scenario clock, not wall-clock — deterministic demo behaviour. */
export function fmtRelative(input: string | Date | null | undefined, scenarioNow: string | Date): string {
  if (!input) return '—'
  const t = new Date(input).getTime()
  const now = new Date(scenarioNow).getTime()
  const diff = t - now
  const mins = Math.round(diff / 60000)
  if (Math.abs(mins) < 60) return mins >= 0 ? `in ${Math.max(mins, 0)} min` : `${Math.abs(mins)} min ago`
  const hours = Math.round(mins / 60)
  if (Math.abs(hours) < 24) return hours >= 0 ? `in ${hours} h` : `${Math.abs(hours)} h ago`
  const days = Math.round(hours / 24)
  if (Math.abs(days) < 14) return days >= 0 ? `in ${days} d` : `${Math.abs(days)} d ago`
  return fmtDate(input)
}

export function daysUntil(input: string | Date | null | undefined, scenarioNow: string | Date): number | null {
  if (!input) return null
  return Math.round((new Date(input).getTime() - new Date(scenarioNow).getTime()) / 86400000)
}

// ---------------- status vocabularies ----------------

export const TICKET_STATES = ['SUBMITTED', 'TRIAGED', 'ASSIGNED', 'IN_PROGRESS', 'AWAITING_VERIFICATION', 'CLOSED', 'REOPENED', 'CANCELLED'] as const
export type TicketState = (typeof TICKET_STATES)[number]

export const TICKET_STATE_LABEL: Record<string, string> = {
  SUBMITTED: 'Submitted', TRIAGED: 'Triaged', ASSIGNED: 'Assigned', IN_PROGRESS: 'In progress',
  AWAITING_VERIFICATION: 'Awaiting verification', CLOSED: 'Closed', REOPENED: 'Reopened', CANCELLED: 'Cancelled',
}
export const TICKET_STATE_TONE: Record<string, 'info' | 'warn' | 'danger' | 'success' | 'muted' | 'gold'> = {
  SUBMITTED: 'info', TRIAGED: 'gold', ASSIGNED: 'gold', IN_PROGRESS: 'warn',
  AWAITING_VERIFICATION: 'warn', CLOSED: 'success', REOPENED: 'danger', CANCELLED: 'muted',
}

export const PRIORITY_LABEL: Record<string, string> = {
  UNTRIAGED: 'Untriaged', LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', URGENT: 'Urgent',
}
export const PRIORITY_TONE: Record<string, 'info' | 'warn' | 'danger' | 'muted' | 'gold'> = {
  UNTRIAGED: 'muted', LOW: 'info', MEDIUM: 'gold', HIGH: 'warn', URGENT: 'danger',
}

export const TICKET_CATEGORIES = ['PLUMBING', 'ELECTRICAL', 'HVAC', 'REFRIGERATION', 'STRUCTURAL', 'MECHANICAL', 'CLEANING', 'SECURITY', 'SIGNAGE', 'OTHER'] as const
export const TICKET_CATEGORY_LABEL: Record<string, string> = {
  PLUMBING: 'Plumbing', ELECTRICAL: 'Electrical', HVAC: 'Air-conditioning', REFRIGERATION: 'Refrigeration',
  STRUCTURAL: 'Structural', MECHANICAL: 'Mechanical', CLEANING: 'Cleaning', SECURITY: 'Security', SIGNAGE: 'Signage', OTHER: 'Other',
}

export const NOTICE_STATES = ['DRAFT', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED'] as const
export const NOTICE_STATE_LABEL: Record<string, string> = { DRAFT: 'Draft', SCHEDULED: 'Scheduled', PUBLISHED: 'Published', ARCHIVED: 'Archived' }

export const CAMPAIGN_STATES = ['DRAFT', 'OPEN', 'REVIEW', 'READY', 'PUBLISHED', 'COMPLETED', 'CANCELLED'] as const
export const CAMPAIGN_STATE_LABEL: Record<string, string> = {
  DRAFT: 'Draft', OPEN: 'Open', REVIEW: 'In review', READY: 'Ready', PUBLISHED: 'Published', COMPLETED: 'Completed', CANCELLED: 'Cancelled',
}

export const REVISION_STATE_LABEL: Record<string, string> = {
  DRAFT: 'Draft', SUBMITTED: 'Submitted', CHANGES_REQUESTED: 'Changes requested', RESUBMITTED: 'Resubmitted', APPROVED: 'Approved', REJECTED: 'Rejected',
}

export const BOOKING_STATES = ['REQUESTED', 'PROVISIONAL_HOLD', 'APPROVED', 'CONFIRMED', 'COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED'] as const
export const BOOKING_STATE_LABEL: Record<string, string> = {
  REQUESTED: 'Requested', PROVISIONAL_HOLD: 'Provisional hold', APPROVED: 'Approved', CONFIRMED: 'Confirmed',
  COMPLETED: 'Completed', REJECTED: 'Rejected', CANCELLED: 'Cancelled', EXPIRED: 'Expired',
}

export const RETURN_STATE_LABEL: Record<string, string> = {
  MISSING: 'Missing', DRAFT: 'Draft', SUBMITTED: 'Submitted', CHANGES_REQUESTED: 'Changes requested', RESUBMITTED: 'Resubmitted', APPROVED: 'Approved', REJECTED: 'Rejected',
}

export const CERT_STATE_LABEL: Record<string, string> = {
  VALID: 'Valid', EXPIRING: 'Expiring soon', EXPIRED: 'Expired', PENDING_REVIEW: 'Pending review', REJECTED: 'Rejected',
}

export const INCIDENT_STATE_LABEL: Record<string, string> = { OPEN: 'Open', ESCALATED: 'Escalated', RESOLVED: 'Resolved', CLOSED: 'Closed' }

export const RETAIL_CATEGORIES = ['Anchor', 'Supermarket', 'Fashion', 'Food & Beverage', 'Health & Beauty', 'Electronics', 'Banking', 'Services', 'Homeware', 'Leisure'] as const

export const TRADING_STATUS_LABEL: Record<string, string> = {
  TRADING: 'Trading', FIT_OUT: 'Fit-out', TEMP_CLOSED: 'Temporarily closed', VACANT: 'Vacant',
}

export function pct(part: number, whole: number): number | null {
  if (!whole) return null
  return Math.round((part / whole) * 1000) / 10
}
