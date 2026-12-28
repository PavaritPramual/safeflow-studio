import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, FileJson, GitCompareArrows, X } from 'lucide-react'
import { firstGap, readRun, readRunFile, type Run } from './run-data'
import { compareRuns, describeFact } from './run-diff'

function Comparison({ a, b }: { a: Run; b: Run }) {
  const [timing, setTiming] = useState(false)
  const [onlyChanges, setOnlyChanges] = useState(false)
  const rows = useMemo(() => compareRuns(a, b, timing), [a, b, timing])
  const changed = rows.filter(row => row.changes.length > 0)
  const first = changed[0]
  const firstRow = useRef<HTMLDetailsElement>(null)
  const leftGap = firstGap(a)
  const rightGap = firstGap(b)
  return (
    <>
      <header className="diff-controls">
        <h3 role="status">{first ? 'First difference · ' + first.label : 'No differences in compared fields'}</h3>
        {first && <button onClick={() => {
          const target = firstRow.current
          if (!target) return
          target.open = true
          target.querySelector('summary')?.focus({ preventScroll: true })
          target.scrollIntoView({ block: 'center' })
        }}>Jump to first</button>}
        <label><input type="checkbox" checked={timing} onChange={event => {
          setTiming(event.target.checked)
          setOnlyChanges(false)
        }} /> Include timing</label>
        <label><input type="checkbox" checked={onlyChanges} disabled={!first}
          onChange={event => setOnlyChanges(event.target.checked)} /> Differences only</label>
      </header>
      <p>Aligned by step number. Decisions and execution are compared between commands only.
        Run and request IDs are excluded.</p>
      {(leftGap || rightGap) && <p role="alert">
        State gap · {leftGap && 'A at step ' + leftGap} {rightGap && 'B at step ' + rightGap}. Check the source events.
      </p>}
      <div className="diff-table" key={String(timing)}>
        <div className="diff-grid diff-head"><span>Position</span><span>Run A</span><span>Run B</span></div>
        {(onlyChanges ? changed : rows).map(row => {
          const summary = <>
            <strong>{row.label}{row.changes.length ? <ChevronDown /> : <Check aria-label="Match" />}</strong>
            <code>{row.left}</code><code>{row.right}</code>
          </>
          return row.changes.length ? (
            <details key={row.label} ref={row === first ? firstRow : undefined} open={row === first}>
              <summary className="diff-grid">{summary}</summary>
              {row.changes.map(change => (
                <div className="diff-grid diff-values" key={change.field}>
                  <span>{change.field}</span>
                  <code>{describeFact(change.left)}</code>
                  <code>{describeFact(change.right)}</code>
                </div>
              ))}
            </details>
          ) : <div className="diff-grid same-step" key={row.label}>{summary}</div>
        })}
      </div>
    </>
  )
}

export function RunCompare({ run, other, setOther }: {
  run: Run; other: Run | null; setOther: (run: Run | null) => void
}) {
  const [id, setId] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])

  async function load(selected?: File) {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    setError('')
    try {
      const next = selected ? await readRunFile(selected)
        : await readRun(id.trim(), AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]))
      if (controller.signal.aborted) return
      if (!next) setError('Run B not found. Check the run ID or open a saved file.')
      else setOther(next)
    } catch {
      if (!controller.signal.aborted) setError(selected
        ? 'Invalid run B. Choose a complete run JSON with steps in order.'
        : 'Could not load run B. Check the simulator or open a saved file.')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  return (
    <section className="run-compare" aria-label="Run comparison">
      <div className="compare-sources">
        <div><strong>Run A</strong><code>{run.runId}</code><small>{run.entries.length} steps</small></div>
        {other ? <div>
          <strong>Run B</strong><code>{other.runId}</code><small>{other.entries.length} steps</small>
          <button className="plain" aria-label="Change run B" title="Change run B"
            onClick={() => { setOther(null); setId('') }}><X /></button>
        </div> : <form onSubmit={event => { event.preventDefault(); if (id.trim()) void load() }}>
          <label htmlFor="compare-id">Run B</label>
          <input id="compare-id" value={id} placeholder="Enter a run ID" spellCheck={false}
            disabled={loading} onChange={event => setId(event.target.value)} />
          <button className="primary" disabled={loading || !id.trim()}><GitCompareArrows /> Compare runs</button>
          <input type="file" hidden ref={file} aria-label="Comparison file" accept=".json,application/json"
            onChange={event => {
              const selected = event.target.files?.[0]
              event.target.value = ''
              if (selected) void load(selected)
            }} />
          <button type="button" disabled={loading} onClick={() => file.current?.click()}><FileJson /> Open second JSON</button>
        </form>}
      </div>
      {loading && <p role="status">Reading run B…</p>}
      {error && <p role="alert">{error}</p>}
      {other ? <Comparison a={run} b={other} /> :
        <p>Choose a second run by ID or file. Local files stay in this browser.</p>}
    </section>
  )
}
