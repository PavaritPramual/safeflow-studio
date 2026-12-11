import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import { RuleEditor } from './rule-editor'
import { HomeDashboard } from './home-dashboard'
import { Experiments } from './experiments'
import { RunHistoryPage } from './run-history'
import '@xyflow/react/dist/style.css'
import './studio.css'

const pages = [
  { path: '/dashboard', label: 'Home Dashboard' },
  { path: '/devices', label: 'Devices' },
  { path: '/rules', label: 'Rule Editor' },
  { path: '/experiments', label: 'Experiments' },
  { path: '/run-history', label: 'Run History' },
  { path: '/ai-log', label: 'AI Log' },
]

function Studio() {
  const [path, setPath] = useState(location.pathname)
  const page = pages.find((item) => item.path === path) ?? pages[0]

  useEffect(() => {
    if (location.pathname === '/') history.replaceState(null, '', '/dashboard')
    const onNavigation = () => setPath(location.pathname)
    window.addEventListener('popstate', onNavigation)
    return () => window.removeEventListener('popstate', onNavigation)
  }, [])

  return (
    <div className="studio">
      <aside className="sidebar">
        <div className="brand">SafeFlow Studio</div>
        <nav aria-label="Studio">
          {pages.map((item) => (
            <a key={item.path} href={item.path}
              aria-current={item === page ? 'page' : undefined}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                event.preventDefault()
                if (location.pathname !== item.path) history.pushState(null, '', item.path)
                setPath(item.path)
              }}>
              {item.label}
            </a>
          ))}
        </nav>
      </aside>
      <main aria-label={page.label}>
        {page.path === '/dashboard' && <HomeDashboard />}
        {page.path === '/experiments' && <Experiments />}
        {page.path === '/run-history' && <RunHistoryPage />}
        {page.path === '/rules' && <ReactFlowProvider><RuleEditor /></ReactFlowProvider>}
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Studio />)
