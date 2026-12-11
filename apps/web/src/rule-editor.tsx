import { useEffect, useState } from 'react'
import {
  Background, Controls, MarkerType, ReactFlow, useEdgesState, useNodesState, useReactFlow,
} from '@xyflow/react'
import { StateNode, TransitionEdge, stateRadius, type State, type Transition } from './diagram'

const draftKey = 'safeflow.rule-draft.v1'
const nodeTypes = { state: StateNode }
const edgeTypes = { transition: TransitionEdge }
const edgeDefaults = { markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 } }
type Tool = 'select' | 'state' | 'transition'
type Draft = { nodes: State[]; edges: Transition[]; initial: string | null }

function readDraft(): Draft {
  try {
    const saved = localStorage.getItem(draftKey)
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
  const [saveFailed, setSaveFailed] = useState(false)
  const { screenToFlowPosition, deleteElements } = useReactFlow<State, Transition>()
  const selectedStates = nodes.filter((node) => node.selected)
  const selectedEdges = edges.filter((edge) => edge.selected)
  const selectedState = selectedStates.length === 1 ? selectedStates[0] : undefined
  const selectedEdge = selectedEdges.length === 1 ? selectedEdges[0] : undefined

  useEffect(() => {
    const saved: Draft = {
      nodes: nodes.map(({ id, position, data }) => ({ id, position, type: 'state', data: { name: data.name } })),
      edges: edges.map(({ id, source, target, label }) => ({ id, source, target, label, type: 'transition' })),
      initial,
    }
    try {
      localStorage.setItem(draftKey, JSON.stringify(saved))
      setSaveFailed(false)
    } catch {
      setSaveFailed(true)
    }
  }, [nodes, edges, initial])

  function chooseTool(next: Tool) {
    setTool(next)
    setSource(null)
  }

  function addTransition(from: string, to: string) {
    setNodes((current) => current.map((node) => node.selected ? { ...node, selected: false } : node))
    setEdges((current) => {
      const existing = current.find((edge) => edge.source === from && edge.target === to)
      const cleared = current.map((edge) => ({ ...edge, selected: edge.id === existing?.id }))
      return existing ? cleared : [...cleared, {
        id: crypto.randomUUID(), source: from, target: to, type: 'transition', label: '', selected: true,
      }]
    })
    chooseTool('select')
  }

  function renameState(id: string, name: string) {
    setNodes((current) => current.map((node) =>
      node.id === id ? { ...node, data: { name } } : node))
  }

  function renameTransition(id: string, label: string) {
    setEdges((current) => current.map((edge) => edge.id === id ? { ...edge, label } : edge))
  }

  return (
    <section className={`editor tool-${tool}`} aria-label="Automata canvas"
      onKeyDown={(event) => {
        if (event.key === 'Escape') chooseTool('select')
      }}>
      <div className="toolbar" role="group" aria-label="Drawing tools">
        <button aria-pressed={tool === 'select'} onClick={() => chooseTool('select')}>Select</button>
        <button aria-pressed={tool === 'state'} onClick={() => chooseTool('state')}>State</button>
        <button aria-pressed={tool === 'transition'} onClick={() => chooseTool('transition')}>Transition</button>
        {selectedState && tool === 'select' && (
          <button aria-pressed={selectedState.id === initial}
            onClick={() => setInitial(selectedState.id)}>Set initial</button>
        )}
        {selectedEdge && tool === 'select' && (
          <input key={selectedEdge.id} aria-label="Transition label" placeholder="Transition label"
            value={String(selectedEdge.label ?? '')} spellCheck={false}
            onChange={(event) => renameTransition(selectedEdge.id, event.target.value)} />
        )}
        {tool === 'select' && (selectedStates.length + selectedEdges.length > 0) && (
          <button onClick={() => void deleteElements({ nodes: selectedStates, edges: selectedEdges })}>Delete</button>
        )}
        {tool === 'state' && <span role="status" className="tool-hint">Click the canvas to place a state.</span>}
        {tool === 'transition' && <span role="status" className="tool-hint">
          {source ? 'Choose the target state.' : 'Choose the source state.'}
        </span>}
        {saveFailed && <span role="status">Draft could not be saved</span>}
      </div>
      <div className="canvas">
        <ReactFlow
          colorMode="dark"
          nodes={nodes.map((node) => ({
            ...node,
            width: stateRadius * 2,
            height: stateRadius * 2,
            className: node.id === source ? 'transition-source' : undefined,
            ariaLabel: node.id === initial ? (node.data.name || 'Unnamed state') + ', initial state' : node.data.name || 'Unnamed state',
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
            data: { reciprocal: edge.source !== edge.target && edges.some((other) =>
              edge.source === other.target && edge.target === other.source) },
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
            setNodes((current) => [...current.map((node) => ({ ...node, selected: false })), {
              id, type: 'state', selected: true, data: { name: '' },
              position: { x: point.x - stateRadius, y: point.y - stateRadius },
            }])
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
          proOptions={{ hideAttribution: true }}>
          <Background gap={20} size={1.15} color="#303946" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </section>
  )
}
