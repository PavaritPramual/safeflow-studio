import { useState } from 'react'
import { ArrowUpRight, History } from 'lucide-react'

const storageKey = 'safeflow.recentRuns.v1'
const limit = 5

export function runHistoryUrl(runId: string) {
  return `/run-history?runId=${encodeURIComponent(runId)}`
}

function readIds(): string[] {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]')
    if (!Array.isArray(ids)) return []
    const valid = ids.filter(id => typeof id === 'string' && id.trim())
    return [...new Set(valid)].slice(0, limit)
  } catch {
    return []
  }
}

// Only confirmed run IDs, never reset tokens, file contents or command payloads.
export function rememberRun(id: string) {
  try {
    const recent = [id, ...readIds().filter(old => old !== id)].slice(0, limit)
    sessionStorage.setItem(storageKey, JSON.stringify(recent))
  } catch {
    // History by ID and file export still work without session storage.
  }
}

export function RecentRuns() {
  const [ids, setIds] = useState(readIds)
  const [error, setError] = useState(false)
  if (!ids.length) return null
  function clear() {
    try {
      sessionStorage.removeItem(storageKey)
      setIds([])
    } catch {
      setError(true)
    }
  }
  return (
    <section className="recent-runs home-monitor" aria-label="Recent runs">
      <header className="monitor-header">
        <h2>Recent runs <span>In this tab</span></h2>
        <button className="plain" onClick={clear}>Clear list</button>
      </header>
      {error && <p role="alert">Could not clear the list. Check browser storage.</p>}
      {ids.map(id => (
        <a key={id} href={runHistoryUrl(id)}>
          <History aria-hidden /><code>{id}</code><ArrowUpRight className="ml-auto" aria-hidden />
        </a>
      ))}
      <p>Links require the same simulator session. Export JSON to keep a copy.</p>
    </section>
  )
}
