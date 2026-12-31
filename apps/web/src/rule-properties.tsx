import { ArrowRight, Circle, ListChecks, TriangleAlert, X } from 'lucide-react'
import type { State, Transition } from './diagram'
import { builtins, readDraft } from './draft-devices'
import type { Graph } from './rule-draft'

export function deviceChoices(experimental: boolean) {
  const draft = experimental ? readDraft() : null
  const types = [...builtins, ...(draft?.types ?? [])]
  return [
    ...builtins.map((type) => ({ id: type.typeId, name: type.name, type })),
    ...(draft?.items ?? []).map((item) => ({
      id: item.deviceId, name: item.name, type: types.find((type) => type.typeId === item.typeId)!,
    })),
  ]
}

// Free-form synchronization events are valid drafts. Only flag command-shaped labels.
function commandWarning(label: string, target?: ReturnType<typeof deviceChoices>[number]) {
  const event = label.trim()
  if (target && /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/.test(event) &&
    !target.type.transitions.some((t) => t.command === event))
    return event + ' is not listed for ' + target.name + '. Check the device or choose a suggested command.'
}

type Finding = { message: string; kind: 'state' | 'transition'; ids: string[] }

export function draftNotes(graph: Graph, targets: ReturnType<typeof deviceChoices>) {
  const groups = new Map<string, Finding>()
  function add(message: string, kind: Finding['kind'], id?: string) {
    const item = groups.get(message) ?? { message, kind, ids: [] as string[] }
    if (id) item.ids.push(id)
    groups.set(message, item)
  }
  const { nodes, edges, initial } = graph
  if (!initial) add('Choose an initial state.', 'state')
  const names = new Map<string, string[]>()
  const outgoing = new Map(nodes.map(node => [node.id, [] as string[]]))
  for (const node of nodes) {
    const name = node.data.name.trim().toLowerCase()
    if (!name) add('Name each state.', 'state', node.id)
    else names.set(name, [...(names.get(name) ?? []), node.id])
  }
  for (const ids of names.values())
    if (ids.length > 1) for (const id of ids) add('Use distinct state names.', 'state', id)

  const triggers = new Map<string, string[]>()
  for (const edge of edges) {
    outgoing.get(edge.source)?.push(edge.target)
    const event = String(edge.label ?? '').trim()
    if (!event) add('Add an event to each transition.', 'transition', edge.id)
    const deviceId = edge.data?.deviceId ?? ''
    const target = targets.find(t => t.id === deviceId)
    if (deviceId && !target) add('A referenced device is missing.', 'transition', edge.id)
    const warning = commandWarning(event, target)
    if (warning) add(warning, 'transition', edge.id)
    const key = JSON.stringify([edge.source, deviceId, event, edge.data?.guard?.trim() ?? ''])
    triggers.set(key, [...(triggers.get(key) ?? []), edge.id])
  }
  for (const ids of triggers.values()) {
    if (ids.length > 1) for (const id of ids)
      add('Review transitions with the same source, device, event and guard.', 'transition', id)
  }

  // Structural paths only. A drawn edge says nothing about guard satisfiability.
  if (initial) {
    const reached = new Set([initial])
    for (const id of reached)
      for (const target of outgoing.get(id) ?? []) reached.add(target)
    for (const node of nodes)
      if (!reached.has(node.id)) add('No path from the initial state.', 'state', node.id)
  }
  const issues = [...groups.values()]
  const marked = (kind: Finding['kind']) => new Set(issues.filter(i => i.kind === kind).flatMap(i => i.ids))
  return { issues, states: marked('state'), transitions: marked('transition') }
}

type Props = {
  graph: Graph
  state?: State
  edge?: Transition
  targets: ReturnType<typeof deviceChoices>
  setName: (name: string) => void
  changeState: (data: Partial<State['data']>) => void
  changeEdge: (patch: Partial<Transition>) => void
  select: (kind: 'state' | 'transition', id: string) => void
  clear: () => void
  notes: ReturnType<typeof draftNotes>
  inspect: (kind: Finding['kind'], id: string) => void
}

export function RuleProperties({
  graph, state, edge, targets, setName, changeState, changeEdge, select, clear, notes, inspect,
}: Props) {
  const { nodes, edges, name, initial } = graph
  const deviceId = edge?.data?.deviceId ?? ''
  const target = targets.find((device) => device.id === deviceId)
  const commands = [...new Set(target?.type.transitions.map((t) => t.command))]
  const label = String(edge?.label ?? '')
  const warning = commandWarning(label, target)
  const stateName = (id: string) => nodes.find((n) => n.id === id)?.data.name || 'Unnamed'
  return (
    <aside className="rule-properties" aria-label="Properties">
      <header>
        <h2>{edge ? 'Transition' : state ? 'State' : 'Properties'}</h2>
        {(edge || state) && (
          <button className="plain" aria-label="Clear selection" onClick={clear}><X /></button>
        )}
      </header>
      {edge ? (
        <>
          <div className="edge-endpoints">
            {(['source', 'target'] as const).map((key) => (
              <label key={key}>{key === 'source' ? 'From' : 'To'}
                <select value={edge[key]} onChange={(e) => changeEdge({ [key]: e.target.value })}>
                  {nodes.map((node, i) => (
                    <option key={node.id} value={node.id}>{node.data.name || 'State ' + (i + 1)}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <label>Device
            <select value={deviceId} onChange={(e) => changeEdge({ data: { deviceId: e.target.value } })}>
              <option value="">Unbound event</option>
              {deviceId && !target && <option value={deviceId}>Missing · {deviceId}</option>}
              {targets.map((device) => (
                <option key={device.id} value={device.id}>{device.name} · {device.id}</option>
              ))}
            </select>
          </label>
          <label>Guard
            <input value={edge.data?.guard ?? ''} placeholder="e.g. !windowOpen" spellCheck={false}
              onChange={(e) => changeEdge({ data: { guard: e.target.value } })} />
          </label>
          <label>Synchronization
            <input aria-label="Transition label" value={label} placeholder="Event or command" spellCheck={false}
              onChange={(e) => changeEdge({ label: e.target.value })} />
          </label>
          {warning && <p role="alert">{warning}</p>}
          {target && (
            <div className="command-suggestions" role="group" aria-label="Insert command">
              {commands.map((command) => (
                <button key={command} aria-pressed={label === command} onClick={() => changeEdge({ label: command })}>
                  <code>{command}</code>
                </button>
              ))}
            </div>
          )}
          <label>Update
            <input value={edge.data?.update ?? ''} placeholder="e.g. acOn = false" spellCheck={false}
              onChange={(e) => changeEdge({ data: { update: e.target.value } })} />
          </label>
          <label>Reset clocks
            <input value={edge.data?.reset ?? ''} placeholder="Clock names" spellCheck={false}
              onChange={(e) => changeEdge({ data: { reset: e.target.value } })} />
          </label>
          <small>Transition ID <code>{edge.id}</code></small>
        </>
      ) : state ? (
        <>
          <label>State name
            <input value={state.data.name} onChange={(e) => changeState({ name: e.target.value })} />
          </label>
          <label>Invariant
            <input value={state.data.invariant ?? ''} placeholder="Optional condition" spellCheck={false}
              onChange={(e) => changeState({ invariant: e.target.value })} />
          </label>
          <p>{state.id === initial ? 'Initial state' : 'Use Set initial to start here.'}</p>
          <small>State ID <code>{state.id}</code></small>
        </>
      ) : (
        <>
          <label>Rule name
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          {!!nodes.length && (
            <section className="draft-notes">
              <h3><ListChecks /> Draft checks · {notes.issues.length}</h3>
              {notes.issues.map(({ message, kind, ids }) => (
                <div className="finding" key={message}>
                  <p><TriangleAlert aria-hidden /> {message}</p>
                  {ids.map(id => {
                    const i = (kind === 'state' ? nodes : edges).findIndex(item => item.id === id)
                    const text = kind === 'state' ? stateName(id)
                      : stateName(edges[i].source) + ' → ' + stateName(edges[i].target) + ' · ' + (edges[i].label || 'Event?')
                    return <button key={id} title={id} onClick={() => inspect(kind, id)}>
                      <span>{kind === 'state' ? 'State' : 'Edge'} {i + 1}</span> {text}
                    </button>
                  })}
                </div>
              ))}
              {!notes.issues.length && <p>No structural issues found.</p>}
              <small>Paths follow arrows only. Guards are not evaluated.</small>
            </section>
          )}
          <div className="diagram-index">
            <h3>States · {nodes.length}</h3>
            {nodes.map((node, i) => (
              <button className="plain" key={node.id} onClick={() => select('state', node.id)}>
                <Circle />{i + 1}. {node.data.name || 'Unnamed'}{node.id === initial && <small>Initial</small>}
              </button>
            ))}
            <h3>Transitions · {edges.length}</h3>
            {edges.map((item) => (
              <button className="plain" key={item.id} onClick={() => select('transition', item.id)}>
                <ArrowRight />
                <span>
                  {stateName(item.source)} → {stateName(item.target)} · {String(item.label || 'Event?')}
                  {item.data?.deviceId && <code> @{item.data.deviceId}</code>}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      <p className="draft-scope">Local draft only. The Core does not verify or run these edits.</p>
    </aside>
  )
}
