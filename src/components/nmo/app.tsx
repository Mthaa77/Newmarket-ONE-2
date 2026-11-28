'use client'

import { useEffect, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from 'next-themes'
import { AnimatePresence, motion } from 'framer-motion'
import { AppShell } from './shell'
import { LoadingSplash, WelcomeGate } from './gate'
import { apiGet } from './api'
import { useApp, type Session } from './store'
import { OverviewView } from './views/overview'
import { TenantsView } from './views/tenants'
import { MapView } from './views/map'
import { OperationsView } from './views/operations'
import { ContractorView } from './views/contractor'
import { StoreView } from './views/store'
import { NoticesView } from './views/notices'
import { CampaignsView } from './views/campaigns'
import { ExhibitionsView } from './views/exhibitions'
import { ReportingView } from './views/reporting'
import { ComplianceView } from './views/compliance'
import { SecurityView } from './views/security'
import { DocumentsView } from './views/documents'
import { AuditView } from './views/audit'
import { SettingsView } from './views/settings'
import { Building2 } from 'lucide-react'

function Router() {
  const view = useApp((s) => s.view)
  const body = (() => {
    switch (view.name) {
      case 'overview': return <OverviewView />
      case 'store': return <StoreView />
      case 'contractor': return <ContractorView />
      case 'tenants': return <TenantsView />
      case 'map': return <MapView />
      case 'operations': return <OperationsView />
      case 'notices': return <NoticesView />
      case 'campaigns': return <CampaignsView />
      case 'exhibitions': return <ExhibitionsView />
      case 'reporting': return <ReportingView />
      case 'compliance': return <ComplianceView />
      case 'security': return <SecurityView />
      case 'documents': return <DocumentsView />
      case 'audit': return <AuditView />
      case 'settings': return <SettingsView />
      default: return <OverviewView />
    }
  })()
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={view.name}
        initial={{ opacity: 0, y: 10, filter: 'blur(2px)' }}
        animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
        exit={{ opacity: 0, y: -6, filter: 'blur(2px)' }}
        transition={{ duration: 0.26, ease: [0.2, 0.8, 0.2, 1] }}
      >
        {body}
      </motion.div>
    </AnimatePresence>
  )
}

type EntryState = 'loading' | 'gate' | 'workspace' | 'error'

export function NewmarketOneApp() {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: { queries: { retry: 1, staleTime: 15_000, refetchOnWindowFocus: false } },
  }))
  const session = useApp((s) => s.session)
  const [entry, setEntry] = useState<EntryState>('loading')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    apiGet<Session>('/api/me')
      .then((s) => {
        useApp.getState().setSession(s)
        let entered = false
        try { entered = sessionStorage.getItem('nmo_entered') === '1' } catch {}
        setEntry(entered ? 'workspace' : 'gate')
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : 'Failed to load session')
        setEntry('error')
      })
  }, [])

  const content = (() => {
    if (entry === 'loading') return <LoadingSplash message="Preparing the concept workspace…" />
    if (entry === 'error' || !session) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background px-6 text-center">
          <Building2 className="size-8 text-muted-foreground" />
          <p className="text-lg font-semibold">Workspace unavailable</p>
          <p className="max-w-sm text-sm text-muted-foreground">{error ?? 'The demo session could not be established.'}</p>
          <button className="mt-2 rounded-lg border px-4 py-2 text-sm hover:bg-accent" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      )
    }
    if (entry === 'gate') return <WelcomeGate onEntered={() => setEntry('workspace')} />
    return (
      <AppShell>
        <Router />
      </AppShell>
    )
  })()

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} disableTransitionOnChange>
        {content}
      </ThemeProvider>
    </QueryClientProvider>
  )
}
