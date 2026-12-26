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

export const empty: Graph = { name: 'Untitled rule', nodes: [], edges: [], initial: null }
export type Draft = ReturnType<typeof snapshot>
export type Revision = { savedAt: number; draft: Draft }
export type Entry = { draft: Draft; versions: Revision[] }
// The open draft stays at the v3 root. A switch swaps it with a stored entry in one write.
export type Library = { format: 1; versions: Revision[]; others: Entry[] }
export type Session = {
  key: string
  workspaceKey: string
  original: string | null
  graph: Graph
  library?: Library
  backup?: string | null
  blocked?: boolean
}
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

export const versionLimit = 10

function readLibrary(library: Library): Library {
  requireValue(library.format === 1 && Array.isArray(library.others))
  function validate(versions: Revision[]) {
    requireValue(Array.isArray(versions) && versions.length <= versionLimit)
    for (const version of versions) {
      requireValue(Number.isFinite(new Date(version.savedAt).getTime()) && typeof version.savedAt === 'number')
      fromStorage(version.draft)
    }
  }
  validate(library.versions)
  for (const entry of library.others) {
    fromStorage(entry.draft)
    validate(entry.versions)
  }
  return library
}

export function importDraft(text: string): Draft {
  const parsed = JSON.parse(text)
  const graph = fromStorage(parsed)
  // Accept a single export, never a storage bundle or React Flow runtime objects.
  requireValue(Object.keys(parsed).every(key => key === 'definition' || key === 'layout'))
  requireValue(graph.nodes.length <= 500 && graph.edges.length <= 1000)
  for (const item of [...graph.nodes, ...graph.edges]) {
    requireValue(/^[\w.-]{1,128}$/.test(item.id))
  }
  for (const { position } of graph.nodes)
    requireValue(Math.max(Math.abs(position.x), Math.abs(position.y)) <= 1_000_000)
  return snapshot(graph)
}

export function loadRule(experimental: boolean): Session {
  const key = experimental ? 'safeflow.experimental-home.rule-draft.v3' : 'safeflow.rule-draft.v3'
  const workspaceKey = key.replace('rule-draft.v3', 'rule-workspace.v1')
  let original: string | null = null
  try {
    original = localStorage.getItem(workspaceKey)
    if (original !== null) {
      const stored = JSON.parse(original)
      return { key, workspaceKey, original, graph: fromStorage(stored), library: readLibrary(stored.workspace) }
    }
    original = localStorage.getItem(key)
    if (original !== null) {
      return { key, workspaceKey, original, graph: fromStorage(JSON.parse(original)) }
    }
    if (!experimental) {
      const previous = localStorage.getItem(v2)
      const legacy = previous ?? localStorage.getItem(v1)
      if (legacy !== null) {
        const old = JSON.parse(legacy)
        requireValue(Array.isArray(old.nodes) && Array.isArray(old.edges))
        const graph = fromStorage(snapshot({ ...empty, ...old }))
        return { key, workspaceKey, original, graph, backup: previous === null ? legacy : null }
      }
    }
    return { key, workspaceKey, original, graph: empty }
  } catch {
    return { key, workspaceKey, original, graph: empty, blocked: true }
  }
}

export function writeRule(session: Session, serialized: string, workspace = session.library) {
  if (session.blocked) return 'Could not read the draft. Storage is unchanged.'
  try {
    const text = workspace ? JSON.stringify({ ...JSON.parse(serialized), workspace }) : serialized
    // On first use leave v3 intact. Older builds cannot accidentally erase the library.
    const bundle = localStorage.getItem(session.workspaceKey)
    const current = session.library ? bundle : localStorage.getItem(session.key)
    if ((!session.library && bundle !== null) || (current !== session.original && current !== text))
      return 'Draft changed in another tab. Reload to see that version.'
    if (session.backup && localStorage.getItem(v2) === null) localStorage.setItem(v2, session.backup)
    if (current !== text) localStorage.setItem(workspace ? session.workspaceKey : session.key, text)
    session.original = text
    return ''
  } catch {
    return 'Draft could not be saved. Check browser storage.'
  }
}
