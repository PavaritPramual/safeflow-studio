import type { State, Transition } from './diagram'
import type { Graph } from './rule-draft'

// Traverse from the initial state first. Each disconnected group gets its own rows.
export function arrange({ nodes, edges, initial }: Graph): State[] {
  const outgoing = new Map(nodes.map(node => [node.id, [] as string[]]))
  for (const edge of edges) outgoing.get(edge.source)?.push(edge.target)
  const positions = new Map<string, State['position']>()
  let top = 0
  for (const start of [initial, ...outgoing.keys()]) {
    if (!start || positions.has(start)) continue
    const queue = [start]
    const seen = new Set(queue)
    let depth = 0
    let height = 0
    while (queue.length) {
      const layer = queue.splice(0)
      height = Math.max(height, layer.length)
      layer.forEach((id, index) => {
        positions.set(id, { x: depth * 360, y: top + (index - (layer.length - 1) / 2) * 280 })
        for (const target of outgoing.get(id) ?? []) {
          if (seen.has(target) || positions.has(target)) continue
          seen.add(target)
          queue.push(target)
        }
      })
      depth++
    }
    for (const id of seen) positions.get(id)!.y += (height - 1) * 140
    // Leave room between groups for the curved labels of parallel arrows.
    const lanes = new Map<string, number>()
    for (const id of seen) {
      for (const target of outgoing.get(id) ?? []) {
        const key = JSON.stringify([id, target])
        lanes.set(key, (lanes.get(key) ?? 0) + 1)
      }
    }
    top += height * 280 + (lanes.size ? 104 + (Math.max(...lanes.values()) - 1) * 108 : 0)
  }
  return nodes.map(node => ({ ...node, position: positions.get(node.id)! }))
}

type Selection = { nodes: State[]; edges: Transition[] }

export function copySelection({ nodes, edges }: Graph): Selection {
  const picked = nodes.filter(node => node.selected)
  const ids = new Set(picked.map(node => node.id))
  return {
    nodes: picked,
    edges: edges.filter(edge => edge.selected || (ids.has(edge.source) && ids.has(edge.target))),
  }
}

export function canPaste(clip: Selection | null, nodes: State[]) {
  if (!clip) return false
  const ids = new Set([...nodes, ...clip.nodes].map(node => node.id))
  return clip.edges.every(edge => ids.has(edge.source) && ids.has(edge.target))
}

export function pasteSelection(clip: Selection, graph: Graph): Selection {
  const ids = new Map(clip.nodes.map(node => [node.id, crypto.randomUUID()]))
  const names = new Set(graph.nodes.map(node => node.data.name.trim().toLowerCase()))
  let offset = 160
  while (clip.nodes.some(a => graph.nodes.some(b =>
    Math.hypot(a.position.x + offset - b.position.x, a.position.y + offset - b.position.y) < 120
  ))) offset += 160
  const copies = clip.nodes.map(({ id, position, data, type }) => {
    const base = (data.name.trim() || 'State') + ' copy'
    let name = base
    for (let i = 2; names.has(name.toLowerCase()); i++) name = base + ' ' + i
    names.add(name.toLowerCase())
    return {
      id: ids.get(id)!, type, data: { name, invariant: data.invariant }, selected: true,
      position: { x: position.x + offset, y: position.y + offset },
    }
  })
  const transitions = clip.edges.map(({ type, data, label, source, target }) => ({
    id: crypto.randomUUID(), type, data, label, selected: !copies.length,
    source: ids.get(source) ?? source, target: ids.get(target) ?? target,
  }))
  return {
    nodes: [...graph.nodes.map(node => ({ ...node, selected: false })), ...copies],
    edges: [...graph.edges.map(edge => ({ ...edge, selected: false })), ...transitions],
  }
}
