import { useEffect, useState } from 'react'
import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from '@xyflow/react'
import { StateNode, TransitionEdge, stateRadius, type State, type Transition } from './diagram'

const draftKey = 'safeflow.rule-draft.v2'
const legacyKey = 'safeflow.rule-draft.v1'
const nodeTypes = { state: StateNode }
const edgeTypes = { transition: TransitionEdge }
const edgeDefaults = { markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 } }
type Tool = 'select' | 'state' | 'transition'
type Draft = { nodes: State[]; edges: Transition[]; initial: string | null }

function readDraft(): Draft {
  try {
    const saved = localStorage.getItem(draftKey) ?? localStorage.getItem(legacyKey)
    if (saved) {
      const draft: Draft = JSON.parse(saved)
      if (Array.isArray(draft.nodes) && Array.isArray(draft.edges)) return draft
    }
  } catch {
    // A storage restriction or unreadable draft should leave the editor usable.
  }
  return { nodes: [], edges: [], initial: null }
}

export function RuleEditor() {
  const [draft] = useState(readDraft)
  const [nodes, setNodes, onNodesChange] = useNodesState(draft.nodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(draft.edges)
  const [initial, setInitial] = useState(draft.initial)
  const [editing, setEditing] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool>('select')
  const [source, setSource] = useState<string | null>(null)
  const [timeline, setTimeline] = useState<{ steps: string[]; cursor: number }>({ steps: [], cursor: -1 })
  const [saveFailed, setSaveFailed] = useState(false)
  const { screenToFlowPosition, deleteElements } = useReactFlow<State, Transition>()
  const selectedStates = nodes.filter((node) => node.selected)
  const selectedEdges = edges.filter((edge) => edge.selected)
  const selectedState = selectedStates.length === 1 ? selectedStates[0] : undefined
  const selectedEdge = selectedEdges.length === 1 ? selectedEdges[0] : undefined

  useEffect(() => {
    const saved: Draft = {
      nodes: nodes.map(({ id, position, data }) => ({
        id,
        position,
        type: 'state',
        data: { name: data.name },
      })),
      edges: edges.map(({ id, source, target, label }) => ({
        id,
        source,
        target,
        label,
        type: 'transition',
      })),
      initial,
    }
    try {
      if (nodes.some((n) => n.dragging)) return
      const text = JSON.stringify(saved)
      localStorage.setItem(draftKey, text)
      setTimeline((old) => {
        if (old.steps[old.cursor] === text) return old
        const steps = [...old.steps.slice(0, old.cursor + 1), text].slice(-80)
        return { steps, cursor: steps.length - 1 }
      })
      setSaveFailed(false)
    } catch {
      setSaveFailed(true)
    }
  }, [nodes, edges, initial])

  function restore(cursor: number) {
    const text = timeline.steps[cursor]
    if (!text) return
    const snapshot: Draft = JSON.parse(text)
    setTimeline({ ...timeline, cursor })
    setNodes(snapshot.nodes)
    setEdges(snapshot.edges)
    setInitial(snapshot.initial)
    setEditing(null)
    chooseTool('select')
  }

  function chooseTool(next: Tool) {
    setTool(next)
    setSource(null)
  }

  function addTransition(from: string, to: string) {
    setNodes((current) => current.map((node) => (node.selected ? { ...node, selected: false } : node)))
    setEdges((current) => {
      const existing = current.find((edge) => edge.source === from && edge.target === to)
      const cleared = current.map((edge) => ({ ...edge, selected: edge.id === existing?.id }))
      return existing
        ? cleared
        : [
            ...cleared,
            {
              id: crypto.randomUUID(),
              source: from,
              target: to,
              type: 'transition',
              label: '',
              selected: true,
            },
          ]
    })
    chooseTool('select')
  }

  function renameState(id: string, name: string) {
    setNodes((current) => current.map((node) => (node.id === id ? { ...node, data: { name } } : node)))
  }

  function renameTransition(id: string, label: string) {
    setEdges((current) => current.map((edge) => (edge.id === id ? { ...edge, label } : edge)))
  }

  return (
    <section
      tabIndex={0}
      className={`editor tool-${tool}`}
      aria-label="Automata canvas"
      onKeyDown={(event) => {
        if (
          !(event.target instanceof HTMLInputElement) &&
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === 'z'
        ) {
          event.preventDefault()
          restore(timeline.cursor + (event.shiftKey ? 1 : -1))
        }
        if (event.key === 'Escape') chooseTool('select')
      }}
    >
      <header className="home-header">
        <h1>Rule Editor</h1>
        <span className="muted">{saveFailed ? 'Unsaved' : 'Local draft'}</span>
        <button disabled={timeline.cursor <= 0} onClick={() => restore(timeline.cursor - 1)}>
          Undo
        </button>
        <button
          disabled={timeline.cursor >= timeline.steps.length - 1}
          onClick={() => restore(timeline.cursor + 1)}
        >
          Redo
        </button>
      </header>
      <div className="toolbar" role="group" aria-label="Drawing tools">
        <button aria-pressed={tool === 'select'} onClick={() => chooseTool('select')}>
          Select
        </button>
        <button aria-pressed={tool === 'state'} onClick={() => chooseTool('state')}>
          State
        </button>
        <button aria-pressed={tool === 'transition'} onClick={() => chooseTool('transition')}>
          Transition
        </button>
        {selectedState && tool === 'select' && (
          <button aria-pressed={selectedState.id === initial} onClick={() => setInitial(selectedState.id)}>
            Set initial
          </button>
        )}
        {tool === 'select' && selectedStates.length + selectedEdges.length > 0 && (
          <button onClick={() => void deleteElements({ nodes: selectedStates, edges: selectedEdges })}>
            Delete
          </button>
        )}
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
        {saveFailed && <span role="status">Draft could not be saved</span>}
      </div>
      <div className="canvas">
        <ReactFlow
          nodes={nodes.map((node) => ({
            ...node,
            width: stateRadius * 2,
            height: stateRadius * 2,
            className: node.id === source ? 'transition-source' : undefined,
            ariaLabel:
              node.id === initial
                ? (node.data.name || 'Unnamed state') + ', initial state'
                : node.data.name || 'Unnamed state',
            data: {
              ...node.data,
              initial: node.id === initial,
              editing: node.id === editing,
              rename: (name: string) => renameState(node.id, name),
              finishEditing: () => setEditing(null),
            },
          }))}
          edges={edges.map((edge) => ({
            ...edge,
            ariaLabel: String(edge.label || 'Transition'),
            data: {
              reciprocal:
                edge.source !== edge.target &&
                edges.some((other) => edge.source === other.target && edge.target === other.source),
            },
          }))}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          defaultEdgeOptions={edgeDefaults}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          nodesDraggable={tool === 'select'}
          elementsSelectable={tool === 'select'}
          nodesConnectable={tool === 'select'}
          panOnDrag={tool === 'select' ? [0, 1, 2] : [1, 2]}
          deleteKeyCode={['Delete', 'Backspace']}
          onConnect={(connection) => addTransition(connection.source, connection.target)}
          onNodesDelete={(removed) => {
            if (removed.some((node) => node.id === initial)) setInitial(null)
          }}
          onPaneClick={(event) => {
            if (tool === 'transition') setSource(null)
            if (tool !== 'state') return
            const id = crypto.randomUUID()
            const point = screenToFlowPosition({ x: event.clientX, y: event.clientY })
            setNodes((current) => [
              ...current.map((node) => ({ ...node, selected: false })),
              {
                id,
                type: 'state',
                selected: true,
                data: { name: '' },
                position: { x: point.x - stateRadius, y: point.y - stateRadius },
              },
            ])
            setEdges((current) => current.map((edge) => ({ ...edge, selected: false })))
            chooseTool('select')
            setEditing(id)
          }}
          onNodeClick={(_, node) => {
            if (tool !== 'transition') return
            if (source) addTransition(source, node.id)
            else setSource(node.id)
          }}
          onNodeDoubleClick={(_, node) => {
            if (tool === 'select') setEditing(node.id)
          }}
          minZoom={0.2}
          maxZoom={2}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={20} size={1.15} color="var(--dot)" />
          <Controls showInteractive={false} />
        </ReactFlow>
        {!editing && tool === 'select' && (selectedEdge || selectedState) && (
          <aside className="properties" aria-label="Properties">
            <h2>Properties</h2>
            {selectedEdge ? (
              <>
                <span className="muted">
                  {nodes.find((n) => n.id === selectedEdge.source)?.data.name} →{' '}
                  {nodes.find((n) => n.id === selectedEdge.target)?.data.name}
                </span>
                <label>
                  Transition label
                  <input
                    value={String(selectedEdge.label ?? '')}
                    spellCheck={false}
                    onChange={(event) => renameTransition(selectedEdge.id, event.target.value)}
                  />
                </label>
              </>
            ) : (
              selectedState && (
                <label>
                  State name
                  <input
                    value={selectedState.data.name}
                    onChange={(e) => renameState(selectedState.id, e.target.value)}
                  />
                </label>
              )
            )}
          </aside>
        )}
      </div>
    </section>
  )
}
