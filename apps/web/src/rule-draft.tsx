import type { State, Transition } from './diagram'

export type Graph = { name: string; nodes: State[]; edges: Transition[]; initial: string | null }

// Positions and transient React Flow flags never form part of a rule definition.
export function snapshot({ name, nodes, edges, initial }: Graph) {
  return {
    definition: {
      name,
      initial,
      states: nodes.map(({ id, data }) => ({ id, name: data.name, invariant: data.invariant ?? '' })),
      transitions: edges.map(({ id, source, target, label, data }) => ({
        id, source, target, event: String(label ?? ''), guard: data?.guard ?? '',
        update: data?.update ?? '', reset: data?.reset ?? '', deviceId: data?.deviceId ?? '',
      })),
    },
    layout: nodes.map(({ id, position }) => ({ id, x: position.x, y: position.y })),
  }
}

const empty: Graph = { name: 'Untitled rule', nodes: [], edges: [], initial: null }
const v1 = 'safeflow.rule-draft.v1'
const v2 = 'safeflow.rule-draft.v2'

function requireValue(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid rule draft')
}

export function fromStorage({ definition, layout }: ReturnType<typeof snapshot>): Graph {
  const { name, states, transitions, initial } = definition
  requireValue(typeof name === 'string' && Array.isArray(states) && Array.isArray(transitions))
  requireValue(Array.isArray(layout) && states.length === layout.length)
  const ids = new Set<string>()
  const positions = new Map(layout.map((pos) => [pos.id, pos]))
  const nodes: State[] = states.map(({ id, name, invariant }) => {
    const pos = positions.get(id)
    requireValue(typeof id === 'string' && id && !ids.has(id))
    requireValue(pos && Number.isFinite(pos.x) && Number.isFinite(pos.y))
    requireValue(typeof name === 'string' && typeof invariant === 'string')
    ids.add(id)
    return { id, type: 'state', data: { name, invariant }, position: { x: pos.x, y: pos.y } }
  })
  requireValue(initial === null || ids.has(initial))
  const edgeIds = new Set<string>()
  const edges: Transition[] = transitions.map(({ id, source, target, event, guard, update, reset, deviceId }) => {
    requireValue(typeof id === 'string' && id && !edgeIds.has(id) && ids.has(source) && ids.has(target))
    requireValue([event, guard, update, reset, deviceId].every((value) => typeof value === 'string'))
    edgeIds.add(id)
    return { id, source, target, type: 'transition', label: event, data: { guard, update, reset, deviceId } }
  })
  return { name, nodes, edges, initial }
}

export function loadRule(experimental: boolean) {
  const key = experimental ? 'safeflow.experimental-home.rule-draft.v3' : 'safeflow.rule-draft.v3'
  let original: string | null = null
  try {
    original = localStorage.getItem(key)
    if (original !== null) return { key, original, graph: fromStorage(JSON.parse(original)) }
    if (!experimental) {
      const previous = localStorage.getItem(v2)
      const legacy = previous ?? localStorage.getItem(v1)
      if (legacy !== null) {
        const old = JSON.parse(legacy)
        requireValue(Array.isArray(old.nodes) && Array.isArray(old.edges))
        const graph = fromStorage(snapshot({ ...empty, ...old }))
        return { key, original, graph, backup: previous === null ? legacy : null }
      }
    }
    return { key, original, graph: empty }
  } catch {
    return { key, original, graph: empty, blocked: true }
  }
}

export function writeRule(session: ReturnType<typeof loadRule>, text: string) {
  if (session.blocked) return 'Could not read the draft. Storage is unchanged.'
  try {
    const current = localStorage.getItem(session.key)
    if (current !== session.original && current !== text) return 'Draft changed in another tab. Reload to see that version.'
    if (session.backup && localStorage.getItem(v2) === null) localStorage.setItem(v2, session.backup)
    if (current !== text) localStorage.setItem(session.key, text)
    session.original = text
    return ''
  } catch {
    return 'Draft could not be saved. Check browser storage.'
  }
}
