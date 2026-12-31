import { useState } from 'react'
import { ArrowLeft, ArrowLeftRight, Move, Workflow } from 'lucide-react'
import type { Draft, Revision } from './rule-draft'
import './rule-comparison.css'

type Change = { label: string; before?: string; after?: string }
type Item = { kind: string; id?: string; title: string; changes: Change[] }

function changesBetween(before: Draft, after: Draft) {
  const definition: Item[] = []
  const layout: Item[] = []
  const a = before.definition
  const b = after.definition
  const stateLabel = (d: typeof a, id: string | null) => {
    if (id === null) return 'None'
    return (d.states.find(s => s.id === id)?.name || 'Unnamed') + ' · ' + id
  }
  const meta: Change[] = []
  if (a.name !== b.name) meta.push({ label: 'Name', before: a.name, after: b.name })
  if (a.initial !== b.initial) meta.push({
    label: 'Initial state', before: stateLabel(a, a.initial), after: stateLabel(b, b.initial),
  })
  if (meta.length) definition.push({ kind: 'Edited', title: 'Rule', changes: meta })

  function compare<T extends { id: string }>(
    left: T[], right: T[], title: (item: T) => string,
    fields: [keyof T, string][],
  ) {
    const oldItems = new Map(left.map(item => [item.id, item]))
    const newItems = new Map(right.map(item => [item.id, item]))
    for (const id of new Set([...oldItems.keys(), ...newItems.keys()])) {
      const oldItem = oldItems.get(id)
      const newItem = newItems.get(id)
      const changes: Change[] = []
      for (const [key, label] of fields) {
        const previous = oldItem?.[key]
        const current = newItem?.[key]
        if (previous === current) continue
        if ((!oldItem || !newItem) && (previous ?? current) === '') continue
        const display = (data: typeof a, value: unknown) => value === undefined ? undefined
          : key === 'source' || key === 'target' ? stateLabel(data, String(value)) : String(value)
        changes.push({ label, before: display(a, previous), after: display(b, current) })
      }
      if (!changes.length && oldItem && newItem) continue
      definition.push({
        kind: !oldItem ? 'Added' : !newItem ? 'Removed' : 'Edited',
        id, title: title(newItem ?? oldItem!), changes,
      })
    }
  }

  compare(a.states, b.states, s => 'State · ' + (s.name || 'Unnamed'), [
    ['name', 'Name'], ['invariant', 'Invariant'],
  ])
  compare(a.transitions, b.transitions, edge => 'Transition · ' + (edge.event || 'Unnamed'), [
    ['source', 'From'], ['target', 'To'], ['deviceId', 'Device'], ['event', 'Event'],
    ['guard', 'Guard'], ['update', 'Update'], ['reset', 'Reset clocks'],
  ])

  // Added and removed nodes already appear under Definition. Only compare
  // coordinates for IDs present in both snapshots.
  const positions = new Map(before.layout.map(point => [point.id, point]))
  for (const { id, x, y } of after.layout) {
    const previous = positions.get(id)
    if (!previous || (previous.x === x && previous.y === y)) continue
    const changes: Change[] = []
    if (previous.x !== x) changes.push({ label: 'X', before: String(previous.x), after: String(x) })
    if (previous.y !== y) changes.push({ label: 'Y', before: String(previous.y), after: String(y) })
    layout.push({ kind: 'Moved', title: b.states.find(s => s.id === id)?.name || 'Unnamed', id, changes })
  }
  return { definition, layout }
}

function ChangeList({ items }: { items: Item[] }) {
  return items.map(({ kind, id, title, changes }, index) => (
    <article key={index}>
      <h4><span data-kind={kind}>{kind}</span>{title}</h4>
      {id && <small>ID · {id}</small>}
      {changes.map(({ label, before, after }) => (
        <div className="revision-field" key={label}>
          <strong>{label}</strong>
          <code><span>Before</span>{before === undefined ? '—' : before || '(empty)'}</code>
          <code><span>After</span>{after === undefined ? '—' : after || '(empty)'}</code>
        </div>
      ))}
    </article>
  ))
}

export function RuleComparison({ versions, current, start, back }: {
  versions: Revision[]
  current: Draft
  start: number
  back: () => void
}) {
  const [from, setFrom] = useState(start)
  const [to, setTo] = useState(-1)
  const { definition, layout } = changesBetween(versions[from]?.draft ?? current, versions[to]?.draft ?? current)
  const options = <>
    <option value={-1}>Current draft</option>
    {versions.map((version, i) => (
      <option key={i} value={i}>
        {i + 1} · {new Date(version.savedAt).toLocaleString('en-GB')} · {version.draft.definition.name}
      </option>
    ))}
  </>
  return (
    <div className="revision-compare">
      <button autoFocus className="plain" onClick={back}><ArrowLeft /> Back to drafts</button>
      <h2>Compare versions</h2>
      <p>Read-only · Saved versions are listed newest first.</p>
      <div className="revision-pickers">
        <label>Before<select value={from} onChange={e => setFrom(Number(e.target.value))}>{options}</select></label>
        <button aria-label="Swap versions" title="Swap versions" onClick={() => { setFrom(to); setTo(from) }}>
          <ArrowLeftRight />
        </button>
        <label>After<select value={to} onChange={e => setTo(Number(e.target.value))}>{options}</select></label>
      </div>
      <p role="status">{definition.length ? 'Definition changed' : layout.length ? 'Layout only · Definition unchanged' : 'No differences'}</p>
      <section aria-label="Definition changes">
        <h3><Workflow /> Definition · {definition.length}</h3>
        <ChangeList items={definition} />
      </section>
      <section aria-label="Layout changes">
        <h3><Move /> Layout · {layout.length}</h3>
        <ChangeList items={layout} />
      </section>
      <p>Matched by ID. Field changes do not establish whether two rules behave the same.</p>
    </div>
  )
}
