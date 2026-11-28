'use client'

import { create } from 'zustand'

export type ViewName =
  | 'overview' | 'store' | 'contractor' | 'tenants' | 'map' | 'operations'
  | 'notices' | 'campaigns' | 'exhibitions' | 'reporting' | 'compliance'
  | 'security' | 'documents' | 'audit' | 'settings'

export type AppView = { name: ViewName; id?: string; tab?: string }

export type Session = {
  demo: boolean
  scenarioNow: string
  user: { id: string; displayName: string; email: string; color: string }
  roles: { role: string; label: string }[]
  caps: string[]
  memberships: { role: string; roleLabel: string; propertyId: string | null; occupancyId: string | null }[]
  properties: { id: string; slug: string; name: string; brandName: string }[]
  defaultPropertyId: string | null
  demoUsers: { id: string; displayName: string; email: string; color: string; role: string; roleLabel: string; propertyName: string }[]
}

type AppState = {
  session: Session | null
  propertyId: string | null
  view: AppView
  sidebarOpen: boolean
  mobileMoreOpen: boolean
  searchOpen: boolean
  notifOpen: boolean
  setSession: (s: Session) => void
  setProperty: (id: string) => void
  navigate: (v: AppView) => void
  setUI: (patch: Partial<Pick<AppState, 'sidebarOpen' | 'mobileMoreOpen' | 'searchOpen' | 'notifOpen'>>) => void
}

export const useApp = create<AppState>((set, get) => ({
  session: null,
  propertyId: null,
  view: { name: 'overview' },
  sidebarOpen: true,
  mobileMoreOpen: false,
  searchOpen: false,
  notifOpen: false,
  setSession: (s) => {
    const current = get().propertyId
    const valid = s.properties.some((p) => p.id === current)
    set({
      session: s,
      propertyId: valid ? current : (s.properties[0]?.id ?? s.defaultPropertyId),
      // Route store-side roles to their workspace home on sign-in-as
      view: get().view.name !== 'overview' ? get().view : defaultViewFor(s),
    })
  },
  setProperty: (id) => set({ propertyId: id }),
  navigate: (v) => set({ view: v, mobileMoreOpen: false, searchOpen: false, notifOpen: false }),
  setUI: (patch) => set(patch),
}))

function defaultViewFor(s: Session): AppView {
  const caps = s.caps
  if (caps.includes('overview.view')) return { name: 'overview' }
  if (caps.includes('tickets.view.assigned')) return { name: 'contractor' }
  if (caps.includes('directory.view.own')) return { name: 'store' }
  return { name: 'settings' }
}

export function can(session: Session | null, cap: string): boolean {
  return Boolean(session?.caps.includes(cap))
}

export function activeMemberships(session: Session | null, propertyId: string | null) {
  if (!session) return []
  return session.memberships.filter((m) => !propertyId || m.propertyId === propertyId)
}
