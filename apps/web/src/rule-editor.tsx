import { useEffect, useRef, useState } from 'react'
import {
  Background,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from '@xyflow/react'
import { ArrowRight, Circle, ClipboardPaste, Copy, Flag, FolderOpen, MousePointer2, Network, Redo2, Trash2, Undo2, Workflow } from 'lucide-react'
import { StateNode, TransitionEdge, stateRadius, type State, type Transition } from './diagram'
import { BoardZoom, diagramFit } from './board-tools'
import { deviceChoices, draftNotes, RuleProperties } from './rule-properties'
import { fromStorage, loadRule, snapshot, writeRule, type Draft, type Library, type Session } from './rule-draft'
import { RuleLibrary } from './rule-library'
import { arrange, canPaste, copySelection, pasteSelection } from './rule-tools'

const nodeTypes = { state: StateNode }
const edgeTypes = { transition: TransitionEdge }
const edgeDefaults = { markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 } }
type Tool = 'select' | 'state' | 'transition'

type EditorProps = {
  experimental: boolean
  onUnsaved: (value: boolean) => void
}

export function RuleEditor(props: EditorProps) {
  const [session, setSession] = useState(() => loadRule(props.experimental))
  const [generation, setGeneration] = useState(0)
  return (
    <ReactFlowProvider key={generation}>
      <Canvas {...props} session={session} focusDrafts={generation > 0} update={(next, switching) => {
        setSession(next)
        if (switching) setGeneration(generation + 1)
      }} />
    </ReactFlowProvider>
  )
}

function Canvas({ experimental, onUnsaved, session, focusDrafts, update }: EditorProps & {
  session: Session
  focusDrafts: boolean
  update: (next: Session, switching: boolean) => void
}) {
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [clipboard, setClipboard] = useState<ReturnType<typeof copySelection> | null>(null)
  const [frame, setFrame] = useState(0)
  const drafts = useRef<HTMLButtonElement>(null)
  const draft = session.graph
  const lastSaved = useRef<string | null>(null)
  const [name, setName] = useState(draft.name)
  const [targets] = useState(() => deviceChoices(experimental))
  const canvas = useRef<HTMLDivElement>(null)
  const [nodes, setNodes, onNodesChange] = useNodesState(draft.nodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(draft.edges)
  const [initial, setInitial] = useState(draft.initial)
  const [editing, setEditing] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool>('select')
  const [source, setSource] = useState<string | null>(null)
  const [timeline, setTimeline] = useState<{ steps: string[]; cursor: number }>({ steps: [], cursor: -1 })
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const { screenToFlowPosition, deleteElements, fitView } = useReactFlow<State, Transition>()
  const selectedStates = nodes.filter((node) => node.selected)
  const selectedEdges = edges.filter((edge) => edge.selected)
  const single = selectedStates.length + selectedEdges.length === 1 && tool === 'select' && !editing
  const selectedState = single ? selectedStates[0] : undefined
  const selectedEdge = single ? selectedEdges[0] : undefined
  const graph = { name, nodes, edges, initial }
  const notes = draftNotes(graph, targets)
  const serialized = nodes.some((node) => node.dragging) ? null : JSON.stringify(snapshot(graph))
  const copyEnabled = tool === 'select' && !editing && !!(selectedStates.length + selectedEdges.length)
  const pasteEnabled = canPaste(clipboard, nodes)

  function paste() {
    if (!clipboard || !pasteEnabled) return
    const next = pasteSelection(clipboard, graph)
    setEditing(null)
    chooseTool('select')
    setNodes(next.nodes)
    setEdges(next.edges)
    setFrame(frame + 1)
  }

  useEffect(() => {
    if (serialized === null) return
    setTimeline((old) => {
      if (old.steps[old.cursor] === serialized) return old
      const steps = [...old.steps.slice(0, old.cursor + 1), serialized].slice(-80)
      return { steps, cursor: steps.length - 1 }
    })
    lastSaved.current ??= JSON.stringify(snapshot(draft))
    const issue = writeRule(session, serialized)
    if (!issue) lastSaved.current = serialized
    setError(issue)
    onUnsaved(lastSaved.current !== serialized)
  }, [session, draft, serialized, retry, onUnsaved])

  function exportDraft() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot(graph), null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = experimental ? 'experimental-rule-draft.json' : 'standard-rule-draft.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function restore(cursor: number) {
    const text = timeline.steps[cursor]
    if (!text) return
    setTimeline({ ...timeline, cursor })
    applyDraft(JSON.parse(text))
  }

  function applyDraft(value: Draft) {
    const next = fromStorage(value)
    setName(next.name)
    setNodes(next.nodes)
    setEdges(next.edges)
    setInitial(next.initial)
    setFrame(frame + 1)
    setEditing(null)
    chooseTool('select')
  }

  function chooseTool(next: Tool) {
    setTool(next)
    setSource(null)
    if (next !== 'select') {
      setNodes((list) => list.map((node) => ({ ...node, selected: false })))
      setEdges((list) => list.map((edge) => ({ ...edge, selected: false })))
    }
  }

  function select(kind?: 'state' | 'transition', id?: string) {
    chooseTool('select')
    setEditing(null)
    setNodes((list) => list.map((node) => ({ ...node, selected: kind === 'state' && node.id === id })))
    setEdges((list) => list.map((edge) => ({ ...edge, selected: kind === 'transition' && edge.id === id })))
  }

  function addTransition(from: string, to: string) {
    const id = crypto.randomUUID()
    select()
    setEdges((list) => [...list, {
      id, source: from, target: to, type: 'transition', label: '', selected: true,
    }])
  }

  function addState(x: number, y: number, autoPlace = false) {
    const id = crypto.randomUUID()
    const point = screenToFlowPosition({ x, y })
    if (autoPlace) {
      const center = point.x
      let offset = 0
      while (nodes.some((node) =>
        Math.hypot(node.position.x + stateRadius - point.x, node.position.y + stateRadius - point.y) < 120
      )) {
        offset++
        point.x = center + Math.ceil(offset / 2) * (offset % 2 ? 200 : -200)
      }
    }
    select()
    setNodes((list) => [...list, {
      id, type: 'state', selected: true, data: { name: '' },
      position: { x: point.x - stateRadius, y: point.y - stateRadius },
    }])
    setEditing(id)
  }

  function changeState(id: string, patch: Partial<State['data']>) {
    setNodes((list) => list.map((node) => node.id === id
      ? { ...node, data: { ...node.data, ...patch } } : node))
  }

  function connect(id: string) {
    if (source) addTransition(source, id)
    else setSource(id)
  }

  return (
    <section
      tabIndex={0}
      className={`editor tool-${tool}`}
      aria-label="Automata canvas"
      onKeyDown={(event) => {
        if (libraryOpen) return
        if (
          !(event.target as HTMLElement).closest('input, select, textarea, [contenteditable]') &&
          (event.ctrlKey || event.metaKey)
        ) {
          const key = event.key.toLowerCase()
          if (key === 'z') {
            event.preventDefault()
            restore(timeline.cursor + (event.shiftKey ? 1 : -1))
          } else if (key === 'c' && copyEnabled) {
            event.preventDefault()
            setClipboard(copySelection(graph))
          } else if (key === 'v' && pasteEnabled) {
            event.preventDefault()
            paste()
          }
        }
        if (event.key === 'Escape') select()
        if (event.key === 'Enter' && tool === 'state' &&
          (event.target as HTMLElement).matches('[aria-pressed="true"], .editor')) {
          const rect = canvas.current!.getBoundingClientRect()
          event.preventDefault()
          addState(rect.x + rect.width / 2, rect.y + rect.height / 2, true)
        }
        if (event.key === 'Enter' && tool === 'transition') {
          const id = (event.target as HTMLElement).closest<HTMLElement>('.react-flow__node')?.dataset.id
          if (id) {
            event.preventDefault()
            connect(id)
          }
        }
      }}
    >
      <header className="home-header">
        <h1>Rule Editor</h1>
        <span className="muted draft-name" title={name}>{error ? 'Unsaved' : name || 'Unnamed rule'}</span>
        <button ref={drafts} autoFocus={focusDrafts} disabled={!!error || !serialized} aria-haspopup="dialog" onClick={() => setLibraryOpen(true)}>
          <FolderOpen /> Drafts
        </button>
        <button aria-label="Undo" title="Undo" disabled={timeline.cursor <= 0} onClick={() => restore(timeline.cursor - 1)}>
          <Undo2 />
        </button>
        <button
          aria-label="Redo" title="Redo"
          disabled={timeline.cursor >= timeline.steps.length - 1}
          onClick={() => restore(timeline.cursor + 1)}
        >
          <Redo2 />
        </button>
      </header>
      {libraryOpen && <RuleLibrary
        current={snapshot(graph)}
        experimental={experimental}
        library={session.library}
        exportDraft={exportDraft}
        close={() => {
          setLibraryOpen(false)
          requestAnimationFrame(() => drafts.current?.focus())
        }}
        edit={applyDraft}
        store={({ draft, versions }, others, switching) => {
          const library: Library = { format: 1, versions, others }
          const issue = writeRule(session, JSON.stringify(draft), library)
          if (!issue) update({ ...session, graph: fromStorage(draft), library }, switching)
          return issue
        }}
      />}
      {error && (
        <p role="alert">{error} {!session.blocked && <button onClick={() => setRetry(retry + 1)}>Retry</button>}{' '}
          <button onClick={exportDraft}>Export draft</button>
        </p>
      )}
      <div className="rule-workspace">
        <div className="diagram">
          <div className="toolbar" role="group" aria-label="Drawing tools">
            <button aria-pressed={tool === 'select'} onClick={() => chooseTool('select')}>
              <MousePointer2 /> Select
            </button>
            <button aria-pressed={tool === 'state'} onClick={() => chooseTool('state')}>
              <Circle /> State
            </button>
            <button aria-pressed={tool === 'transition'} onClick={() => chooseTool('transition')}>
              <ArrowRight /> Transition
            </button>
            {selectedState && tool === 'select' && (
              <button aria-pressed={selectedState.id === initial} onClick={() => setInitial(selectedState.id)}>
                <Flag /> Set initial
              </button>
            )}
            {tool === 'select' && selectedStates.length + selectedEdges.length > 0 && (
              <button onClick={() => void deleteElements({ nodes: selectedStates, edges: selectedEdges })}>
                <Trash2 /> Delete
              </button>
            )}
            <div className="diagram-actions">
              <button title="Copy selection" aria-label="Copy selection" disabled={!copyEnabled}
                onClick={() => setClipboard(copySelection(graph))}><Copy /></button>
              <button title="Paste" aria-label="Paste" disabled={!pasteEnabled} onClick={paste}><ClipboardPaste /></button>
              <button title="Auto layout" aria-label="Auto layout" disabled={!nodes.length} onClick={() => {
                chooseTool('select')
                setNodes(arrange(graph))
                setFrame(frame + 1)
              }}><Network /><span>Auto layout</span></button>
            </div>
          </div>
          <div className="canvas" ref={canvas}>
            {tool === 'state' && (
              <span role="status" className="tool-hint">
                Click the canvas to place a state.
              </span>
            )}
            {tool === 'transition' && (
              <span role="status" className="tool-hint">
                {source ? 'Choose the target state.' : 'Choose the source state.'}
              </span>
            )}
            {!nodes.length && tool === 'select' && (
              <div className="empty-diagram">
                <Workflow />
                <h2>Draw your first state</h2>
                <p>Choose State, then click the canvas to place it.</p>
              </div>
            )}
            <ReactFlow
              nodes={nodes.map((node) => ({
                ...node,
                width: stateRadius * 2,
                height: stateRadius * 2,
                className: [node.id === source && 'transition-source', notes.states.has(node.id) && 'has-issue']
                  .filter(Boolean).join(' '),
                ariaLabel:
                  node.id === initial
                    ? (node.data.name || 'Unnamed state') + ', initial state'
                    : node.data.name || 'Unnamed state',
                data: {
                  ...node.data,
                  initial: node.id === initial,
                  editing: node.id === editing,
                  rename: (name: string) => changeState(node.id, { name }),
                  finishEditing: () => setEditing(null),
                },
              }))}
              edges={edges.map((edge) => {
                const parallel = edges.filter((item) => item.source === edge.source && item.target === edge.target)
                const i = parallel.indexOf(edge)
                const loop = edge.source === edge.target
                const pair = !loop && edges.some((item) => item.source === edge.target && item.target === edge.source)
                const lane = loop ? i : pair ? i + 1 : i - (parallel.length - 1) / 2
                return {
                  ...edge,
                  className: notes.transitions.has(edge.id) ? 'has-issue' : undefined,
                  ariaLabel: [edge.data?.deviceId, edge.label || 'Transition'].filter(Boolean).join(' · '),
                  data: { ...edge.data, lane },
                  markerEnd: { ...edgeDefaults.markerEnd, color: edge.selected ? 'var(--accent)' : 'var(--fg)' },
                }
              })}
              fitView={draft.nodes.length > 0}
              fitViewOptions={diagramFit}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              defaultEdgeOptions={edgeDefaults}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              nodesDraggable={tool === 'select'}
              elementsSelectable={tool === 'select'}
              nodesConnectable={tool === 'select'}
              panOnDrag={tool === 'select' ? [0, 1, 2] : [1, 2]}
              deleteKeyCode={!libraryOpen && tool === 'select' ? ['Delete', 'Backspace'] : null}
              onConnect={(connection) => addTransition(connection.source, connection.target)}
              onNodesDelete={(removed) => {
                if (removed.some((node) => node.id === initial)) setInitial(null)
              }}
              onPaneClick={(event) => {
                if (tool === 'transition') setSource(null)
                if (tool === 'state') addState(event.clientX, event.clientY)
              }}
              onNodeClick={(_, node) => {
                if (tool === 'transition') connect(node.id)
              }}
              onNodeDoubleClick={(_, node) => {
                if (tool === 'select') setEditing(node.id)
              }}
              minZoom={0.2}
              maxZoom={2}
              proOptions={{ hideAttribution: true }}
            >
              <Background gap={20} size={1.15} color="var(--dot)" />
              <BoardZoom diagram reframe={frame} />
            </ReactFlow>
          </div>
        </div>
        <RuleProperties
          graph={graph}
          state={selectedState}
          edge={selectedEdge}
          targets={targets}
          notes={notes}
          inspect={(kind, id) => {
            select(kind, id)
            const edge = kind === 'transition' ? edges.find(item => item.id === id) : undefined
            const focus = edge ? [edge.source, edge.target] : [id]
            // Include curved and parallel edge labels in the viewport.
            if (edge && (edge.source === edge.target || edges.some(item =>
              item !== edge && focus.includes(item.source) && focus.includes(item.target)
            ))) setFrame(frame + 1)
            else void fitView({ ...diagramFit, nodes: focus.map(id => ({ id })) })
            requestAnimationFrame(() => {
              const field = canvas.current?.closest('.rule-workspace')?.querySelector<HTMLElement>(
                edge ? '.rule-properties [aria-label="Transition label"]' : '.rule-properties input',
              )
              field?.focus()
            })
          }}
          setName={setName}
          changeState={(data) => selectedState && changeState(selectedState.id, data)}
          changeEdge={(patch) => setEdges((list) => list.map((edge) => edge.id === selectedEdge?.id
            ? { ...edge, ...patch, data: { ...edge.data, ...patch.data } } : edge))}
          select={(kind, id) => tool === 'transition' && kind === 'state' ? connect(id) : select(kind, id)}
          clear={() => select()}
        />
      </div>
    </section>
  )
}
