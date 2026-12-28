import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CircleAlert, CircleCheck, Clock, FilePenLine, FlaskConical, History, House, LayoutGrid, Moon, Menu, Sun, Workflow, X } from 'lucide-react'
import { draftPath, HomePicker } from './experimental-home'
import { RuleEditor } from './rule-editor'
import { HomeDashboard } from './home-dashboard'
import { Experiments } from './experiments'
import { RunHistoryPage } from './run-history'
import { useHome, preference, remember } from './simulator'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import '@xyflow/react/dist/style.css'
import './studio.css'
import './workspace.css'
import './experimental-home.css'
import './rule-editor.css'

const pages = [
  { path: '/dashboard', label: 'Dashboard', icon: LayoutGrid },
  { path: '/rules', label: 'Rule Editor', icon: Workflow },
  { path: '/experiments', label: 'Experiments', icon: FlaskConical },
  { path: '/run-history', label: 'Run History', icon: History },
]
const client = new QueryClient()

function Studio() {
  const [url, setUrl] = useState(location.href)
  const [dark, setDark] = useState(() => preference('theme') === 'dark')
  const [compact, setCompact] = useState(() => preference('nav') === 'compact')
  const drawer = useRef<HTMLDialogElement>(null)
  const route = new URL(url)
  const page = pages.find((item) => item.path === route.pathname) ?? pages[0]
  const draft = ['/dashboard', '/rules'].includes(route.pathname) && route.searchParams.get('home') === 'experimental'
  const [edit, setEdit] = useState(false)
  const [unsavedRule, setUnsavedRule] = useState(false)
  const [initialOpen, setInitialOpen] = useState(false)
  const warning = unsavedRule ? 'Leave without saving your rule changes? Stay to retry or export the draft.'
    : edit || initialOpen ? 'Discard the current board edits and leave?' : ''
  const position = useRef<number>(history.state?.studioIndex ?? 0)
  const home = useHome(!draft)
  const status = home.isError ? 'API offline' : home.data ? 'API connected' : 'Connecting…'
  const statusHint = home.dataUpdatedAt
    ? status + ' · Last valid home state ' + new Date(home.dataUpdatedAt).toLocaleTimeString('en-GB')
    : status
  const StatusIcon = home.isError ? CircleAlert : home.data ? CircleCheck : Clock

  function enterPage() {
    setEdit(false)
    setInitialOpen(false)
    setUnsavedRule(false)
    setUrl(location.href)
    drawer.current?.close()
  }

  function navigate(path: string) {
    drawer.current?.close()
    if (location.pathname + location.search === path) return
    if (warning && !window.confirm(warning)) return
    history.pushState({ studioIndex: ++position.current }, '', path)
    enterPage()
  }

  useEffect(() => {
    const valid = pages.some((item) => item.path === location.pathname)
    history.replaceState({ ...history.state, studioIndex: position.current }, '', valid ? location.href : '/dashboard')
    if (!valid) setUrl(location.href)
  }, [])
  useEffect(() => {
    const changed = (event: PopStateEvent) => {
      const next = event.state?.studioIndex
      // popstate fires after traversal. Return to the original entry without remounting the editor.
      if (location.href === url) {
        position.current = next ?? position.current
        return
      }
      if (warning && !window.confirm(warning)) {
        if (Number.isInteger(next) && next !== position.current) history.go(position.current - next)
        else history.replaceState({ studioIndex: position.current }, '', url)
        return
      }
      position.current = next ?? 0
      enterPage()
    }
    const leaving = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('popstate', changed)
    if (warning) window.addEventListener('beforeunload', leaving)
    return () => {
      window.removeEventListener('popstate', changed)
      window.removeEventListener('beforeunload', leaving)
    }
  }, [warning, url])
  useEffect(() => {
    document.title = page.label + (draft ? ' · Experimental Home' : '') + ' · SafeFlow Studio'
    document.querySelector('main')?.scrollTo(0, 0)
  }, [url, page, draft])
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    remember('theme', dark ? 'dark' : 'light')
  }, [dark])
  const connection = draft ? (
    <div className="connection draft-status" title="Local draft · No simulator">
      <FilePenLine /><span>Local draft</span>
    </div>
  ) : (
    <div className="connection" role="img" title={statusHint} aria-label={status} tabIndex={compact ? 0 : undefined}>
      <StatusIcon aria-hidden data-status={home.isError ? 'error' : home.data ? 'ok' : 'pending'} />
      <span>{status}</span>
    </div>
  )
  const nav = (
    <>
      <div className="brand">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
          <path d="M11 6 5 17M13 6l6 11M7 19h10" />
          <circle cx="12" cy="5" r="2.7" />
          <circle cx="4" cy="19" r="2.7" />
          <circle cx="20" cy="19" r="2.7" />
        </svg>
        <span>SafeFlow Studio</span>
      </div>
      <nav aria-label="Studio">
        {pages.map(({ label, icon: Icon, path }) => {
          const standard = draft && (path === '/experiments' || path === '/run-history')
          const target = !draft || standard ? path : path === '/dashboard' ? draftPath : '/rules?home=experimental'
          return (
            <div key={path}>
              {draft && path === '/experiments' && <span className="standard-links">Standard Home</span>}
              <a
                href={target}
                title={standard ? label + ' · Standard Home' : label}
                aria-label={label}
                aria-description={standard ? 'Opens Standard Home' : undefined}
                aria-current={page.path === path ? 'page' : undefined}
                onClick={(event) => {
                  if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return
                  event.preventDefault()
                  navigate(target)
                }}
              >
                <Icon />
                <span>{label}</span>
              </a>
            </div>
          )
        })}
      </nav>
    </>
  )
  return (
    <div className="studio" data-compact={compact}>
      <aside className="sidebar desktop">
        {nav}
        {connection}
      </aside>
      <dialog
        ref={drawer}
        className="mobile-nav"
        aria-label="Menu"
        onClick={(e) => {
          if (e.target === drawer.current) drawer.current.close()
        }}
      >
        <div className="sidebar">
          {nav}
          <button className="drawer-close" aria-label="Close menu" onClick={() => drawer.current?.close()}>
            <X />
          </button>
        </div>
      </dialog>
      <div className="work">
        <header className="topbar">
          <button
            className="plain"
            aria-label="Toggle navigation"
            onClick={() => {
              if (matchMedia('(max-width: 760px)').matches) drawer.current?.showModal()
              else {
                remember('nav', compact ? 'full' : 'compact')
                setCompact(!compact)
              }
            }}
          >
            <Menu />
          </button>
          {page.path === '/dashboard' || page.path === '/rules' ? (
            <HomePicker draft={draft} navigate={(path) => navigate(path.replace('/dashboard', page.path))} />
          ) : (
            <span className="home-name"><House /> Standard Home</span>
          )}
          {connection}
          <button
            className="plain theme-toggle"
            aria-label={dark ? 'Light mode' : 'Dark mode'}
            onClick={() => setDark(!dark)}
          >
            {dark ? <Moon /> : <Sun />}
          </button>
        </header>
        <main aria-label={page.label}>
          {page.path === '/dashboard' && (
            <HomeDashboard
              key={draft ? 'draft' : 'standard'}
              home={draft ? null : home}
              edit={edit}
              setEdit={setEdit}
              setInitialOpen={setInitialOpen}
            />
          )}
          {page.path === '/experiments' && <Experiments />}
          {page.path === '/run-history' && <RunHistoryPage />}
          {page.path === '/rules' && (
            <RuleEditor key={String(draft)} experimental={draft} onUnsaved={setUnsavedRule} />
          )}
        </main>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <Studio />
  </QueryClientProvider>,
)
