import { useId, useMemo } from 'react'
import type { Run, RunEntry } from './run-data'
import { stateCode } from './state-code'

type Point = { x: number; y: number }
type Link = { from: string; to: string; first: number; label: string; count: number }
const name = (step: RunEntry) => step.source === 'external-event' ? step.event : step.command

// This is a projection of confirmed device values, not a reconstruction of Core locations.
// Combine repeated traversals of a directed pair. Every original step stays in the timeline.
function projection(run: Run) {
  const initial = stateCode(run.initialState)
  const states = new Set([initial])
  const blocked = new Map<string, { label: string; count: number }>()
  const links = new Map<string, Link>()
  for (const step of run.entries) {
    const from = stateCode(step.stateBefore)
    if (step.source === 'controlled-command' && step.outcome === 'deny') {
      const previous = blocked.get(from)
      blocked.set(from, {
        label: previous && previous.label !== step.command ? '' : step.command,
        count: (previous?.count ?? 0) + 1,
      })
    }
    if (!step.stateAfter) continue
    const to = stateCode(step.stateAfter)
    states.add(to)
    if (from === to || (step.source === 'controlled-command' && step.outcome !== 'allow')) continue
    const key = from + '-' + to
    const existing = links.get(key)
    if (existing) {
      existing.count++
      if (existing.label !== name(step)) existing.label = ''
    } else links.set(key, { from, to, count: 1, first: step.sequence, label: name(step) })
  }
  return { states: [...states], blocked, links }
}

// Order by first encounter, folding the path back on itself on small screens.
function layout(states: string[], compact: boolean) {
  const columns = Math.min(compact ? 2 : 4, states.length)
  const rows = Math.ceil(states.length / columns)
  const positions = new Map<string, Point>()
  states.forEach((code, i) => {
    const row = Math.floor(i / columns)
    const col = row % 2 ? columns - 1 - i % columns : i % columns
    positions.set(code, { x: 62 + col * 186, y: 74 + row * 164 })
  })
  return { positions, width: 124 + (columns - 1) * 186, height: 144 + 164 * (rows - 1) }
}

function curve(a: Point, b: Point, paired: boolean) {
  const dx = b.x - a.x, dy = b.y - a.y
  const length = Math.hypot(dx, dy)
  const horizontal = dy === 0
  const skip = horizontal ? Math.abs(dx) > 186 : !dx && Math.abs(dy) > 164
  // Route non-neighbour links around intermediate nodes and split opposite directions.
  const bend = skip ? (horizontal ? 112 : 83) : paired ? 44 : 0
  const cx = (a.x + b.x) / 2 + dy / length * bend
  const cy = (a.y + b.y) / 2 - dx / length * bend
  const trim = (p: Point, r: number) => {
    const angle = Math.atan2(cy - p.y, cx - p.x)
    return { x: p.x + r * Math.cos(angle), y: p.y + r * Math.sin(angle) }
  }
  const start = trim(a, 36), end = trim(b, 40)
  return {
    path: 'M ' + start.x + ' ' + start.y + ' Q ' + cx + ' ' + cy + ' ' + end.x + ' ' + end.y,
    x: (start.x + 2 * cx + end.x) / 4,
    y: (start.y + 2 * cy + end.y) / 4,
    wide: horizontal && !skip,
  }
}

export function ObservedGraph({ run, step, compact, speed }: {
  run: Run; step?: RunEntry; compact: boolean; speed: number
}) {
  const marker = useId()
  const { states, blocked, links } = useMemo(() => projection(run), [run])
  const { positions, width, height } = layout(states, compact)
  const from = step ? stateCode(step.stateBefore) : states[0]
  const active = !step ? states[0] : step.stateAfter ? stateCode(step.stateAfter) : null
  const denied = step?.source === 'controlled-command' && step.outcome === 'deny'
  const summary = states.length + ' WAF states. ' + (active ? 'Active ' + active : 'Result unknown') +
    (step ? '. Step ' + step.sequence + ', ' + name(step) + (denied ? ', denied' : '') : '. Initial state')
  return (
    <svg className="observed-graph" role="img" aria-label={summary} viewBox={`0 0 ${width} ${height}`}
      style={{ maxWidth: width * (compact ? 1 : 1.15) }}>
      <defs>
        <marker id={marker} markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9"
          refX="8" refY="4.5" orient="auto">
          <path d="M0 0L9 4.5L0 9Z" fill="var(--muted)" />
        </marker>
        <marker id={marker + '-selected'} markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10"
          refX="9" refY="5" orient="auto">
          <path d="M0 0L10 5L0 10Z" fill="var(--accent)" />
        </marker>
      </defs>
      {[...links].map(([key, edge]) => {
        const selected = from === edge.from && active === edge.to &&
          (step?.source !== 'controlled-command' || step.outcome === 'allow')
        const reverse = links.has(edge.to + '-' + edge.from)
        const { path, x, y, wide } = curve(positions.get(edge.from)!, positions.get(edge.to)!, reverse)
        const text = selected && step ? name(step) : edge.label
        const suffix = edge.count > 1 ? ' ×' + edge.count : ''
        const label = wide && text && text.length + suffix.length <= 14 ? text : '#' + (selected ? step?.sequence : edge.first)
        return (
          <g key={key} data-route={key} data-selected={selected}>
            <title>{edge.from} → {edge.to} · {text || 'Multiple actions'}{suffix}</title>
            <path className="observed-link" d={path} markerEnd={'url(#' + marker + (selected ? '-selected' : '') + ')'} />
            {selected && <path className="observed-motion" key={step?.sequence} d={path} pathLength="100"
              style={{ animationDuration: 800 / speed + 'ms' }} />}
            <text x={x} y={y + (wide ? (reverse && x > positions.get(edge.to)!.x ? 17 : -9) : 4)}>
              {label}{suffix}
            </text>
          </g>
        )
      })}
      {states.map((code, i) => {
        const { x, y } = positions.get(code)!
        const block = blocked.get(code)
        const selected = code === active
        return (
          <g key={code} data-state={code} data-active={selected} transform={`translate(${x} ${y})`}>
            {i === 0 && <path className="observed-start" d="M-54 0H-36" markerEnd={'url(#' + marker + ')'} />}
            <circle r="32" />
            {selected && <circle r="27" />}
            <text className="observed-code" y="6">{code}</text>
            {(selected || i === 0) && <text className="observed-tag" y="51">
              {selected ? 'Active' : 'Initial'}
            </text>}
            {block && <g className="observed-block" data-blocked={code} data-current={denied && from === code}>
              <path d="M0 -36V-46" />
              {denied && from === code && <rect className="observed-stop" x="-7" y="-46" width="14" height="3" rx="1" />}
              <text y="-56">Blocked{block.label && block.label.length <= 8 ? ' · ' + block.label : ''}
                {block.count > 1 ? ' ×' + block.count : ''}</text>
            </g>}
          </g>
        )
      })}
    </svg>
  )
}
