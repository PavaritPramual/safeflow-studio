import { useRef, useState } from 'react'
import { Background, Controls, ReactFlow, applyNodeChanges, type Node } from '@xyflow/react'
import { Check, ChevronRight, GripVertical, Pencil, Redo2, RefreshCw, Undo2, X } from 'lucide-react'
import type { HomeState } from '../../../packages/contracts/home'
import { devices, preference, remember, useHome } from './simulator'
import { StateCode } from './state-code'

type Tile = Node<{ index: number; active: boolean; edit: boolean }, 'device'>
type Layout = { x: number; y: number }[]
const narrow = () => window.matchMedia('(max-width: 960px)').matches
const storage = narrow() ? 'standard-home.board.narrow.v1' : 'standard-home.board.v1'
function initialLayout(): Layout {
  try {
    const layout = JSON.parse(preference(storage) ?? 'null')
    if (
      Array.isArray(layout) &&
      layout.length === devices.length &&
      layout.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    )
      return layout
  } catch {
    /* use defaults */
  }
  if (narrow())
    return [
      { x: 40, y: 40 },
      { x: 40, y: 170 },
      { x: 40, y: 300 },
    ]
  return [
    { x: 40, y: 40 },
    { x: 440, y: 40 },
    { x: 240, y: 240 },
  ]
}

function DeviceTile({ data }: { data: Tile['data'] }) {
  const { name, on, off, icon: Icon } = devices[data.index]
  return (
    <article className="tile" data-active={data.active} aria-label={name}>
      {data.edit && <GripVertical className="grip" />}
      {data.index === 0 ? (
        <svg
          className="device-icon"
          viewBox="0 0 32 32"
          fill="none"
          stroke="currentColor"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M3 5h26v22H3zM16 5v22" />
          <path d={data.active ? 'M3 5l9 4v14l-9 4M29 5l-9 4v14l9 4' : 'M6 8h7v16H6zM19 8h7v16h-7z'} />
        </svg>
      ) : (
        <Icon className="device-icon" />
      )}
      <div>
        <strong>{name}</strong>
        <span className="device-state" data-active={data.active}>
          {data.active ? on : off}
        </span>
      </div>
      <code className="tile-bit">{devices[data.index].letter} {Number(data.active)}</code>
      {!data.edit && <ChevronRight />}
    </article>
  )
}
const nodeTypes = { device: DeviceTile }

export function HomeDashboard() {
  const home = useHome()
  const [saved, setSaved] = useState(initialLayout)
  const [stack, setStack] = useState<Layout[]>([saved])
  const [index, setIndex] = useState(0)
  const [edit, setEdit] = useState(false)
  const [snap, setSnap] = useState(true)
  const [error, setError] = useState(false)
  const [selected, setSelected] = useState(0)
  const details = useRef<HTMLDialogElement>(null)
  const [tiles, setTiles] = useState<Tile[]>(() =>
    devices.map(({ field }, i) => ({
      id: field,
      type: 'device',
      position: saved[i],
      data: { index: i, active: false, edit: false },
    })),
  )
  function restore(layout: Layout) {
    setTiles((current) => current.map((t, i) => ({ ...t, position: layout[i], selected: false })))
  }
  function jump(i: number) {
    restore(stack[i])
    setIndex(i)
  }
  function finish(save: boolean) {
    const next = tiles.map((t) => t.position)
    if (save && !remember(storage, JSON.stringify(next))) {
      setError(true)
      return
    }
    if (save) setSaved(next)
    restore(save ? next : saved)
    setEdit(false)
    setError(false)
  }
  const showDetails = (i: number) => {
    setSelected(i)
    details.current?.showModal()
  }
  const device = devices[selected]
  const state = home.data
  return (
    <section className="dashboard">
      <header className="home-header">
        <h1>Dashboard</h1>
        {!edit ? (
          <>
            {state && (
              <span className="updated">
                {home.isError ? 'Last received' : 'Updated'} {new Date(home.dataUpdatedAt).toLocaleTimeString('en-GB')}
              </span>
            )}
            <button
              className="plain"
              title={home.isError ? 'Retry' : 'Refresh'}
              aria-label={home.isError ? 'Retry' : 'Refresh'}
              disabled={home.isFetching}
              onClick={() => void home.refetch()}
            >
              <RefreshCw />
            </button>
            {state && (
              <button
                onClick={() => {
                  setStack([saved])
                  setIndex(0)
                  setEdit(true)
                }}
              >
                <Pencil />
                Edit layout
              </button>
            )}
          </>
        ) : (
          <>
            <button onClick={() => finish(false)}>Cancel</button>
            <button className="primary" onClick={() => finish(true)}>
              <Check />
              Save layout
            </button>
          </>
        )}
      </header>
      {home.isError && (
        <p className="home-error" role="alert">
          Could not read the simulator. {state && 'Showing the last known state.'}
        </p>
      )}
      {error && <p role="alert">Could not save layout. Check browser storage.</p>}
      <span role="status" className="sr-only">
        {home.isPending
          ? 'Reading simulator…'
          : home.isError
            ? 'Simulator unavailable'
            : 'Simulator connected'}
      </span>
      {state && (
        <div className="board">
          <div className="toolbar">
            <h2>{edit ? 'Edit layout' : 'Device board'}</h2>
            <span className="muted">{devices.length} devices</span>
            {!edit && <StateCode state={state} label={home.isError ? 'Last known state' : 'State code'} />}
            {edit && (
              <>
                <button
                  className="plain ml-auto"
                  aria-label="Undo"
                  disabled={!index}
                  onClick={() => jump(index - 1)}
                >
                  <Undo2 />
                </button>
                <button
                  className="plain"
                  aria-label="Redo"
                  disabled={index === stack.length - 1}
                  onClick={() => jump(index + 1)}
                >
                  <Redo2 />
                </button>
                <label>
                  <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Snap
                  to grid
                </label>
              </>
            )}
          </div>
          <div className="canvas">
            <ReactFlow<Tile>
              nodes={tiles.map((t, i) => ({
                ...t,
                ariaLabel: devices[i].name,
                ariaRole: edit ? 'group' : 'button',
                domAttributes: {
                  'aria-description': state[devices[i].field] ? devices[i].on : devices[i].off,
                },
                data: { index: i, active: state[devices[i].field], edit },
              }))}
              nodeTypes={nodeTypes}
              fitView
              fitViewOptions={{ padding: 0.14, maxZoom: 1.28 }}
              minZoom={0.15}
              nodesDraggable={edit}
              nodesConnectable={false}
              elementsSelectable={edit}
              deleteKeyCode={null}
              snapToGrid={snap}
              snapGrid={[20, 20]}
              proOptions={{ hideAttribution: true }}
              onNodeClick={(_, t) => {
                if (!edit) showDetails(t.data.index)
              }}
              onKeyDown={(event) => {
                if (edit || (event.key !== 'Enter' && event.key !== ' ')) return
                const id = (event.target as HTMLElement)
                  .closest('.react-flow__node')
                  ?.getAttribute('data-id')
                const index = devices.findIndex((d) => d.field === id)
                if (index >= 0) {
                  event.preventDefault()
                  showDetails(index)
                }
              }}
              onNodesChange={(changes) => {
                setTiles((old) => applyNodeChanges(changes, old))
                if (!edit || !changes.some((c) => c.type === 'position' && !c.dragging)) return
                const next = applyNodeChanges(changes, tiles).map((t) => t.position)
                if (JSON.stringify(next) === JSON.stringify(stack[index])) return
                const history = [...stack.slice(0, index + 1), next].slice(-60)
                setStack(history)
                setIndex(history.length - 1)
              }}
            >
              <Background gap={20} color="var(--dot)" />
              <Controls showInteractive={false} />
            </ReactFlow>
          </div>
          <dialog className="details" ref={details} aria-labelledby="device-title">
            <header className="home-header">
              <h2 id="device-title">{device.name}</h2>
              <button className="plain ml-auto" aria-label="Close" onClick={() => details.current?.close()}>
                <X />
              </button>
            </header>
            <dl>
              <dt>State bit</dt>
              <dd>{device.letter} · {Number(state[device.field])}</dd>
              <dt>State</dt>
              <dd>{state[device.field] ? device.on : device.off}</dd>
              <dt>State field</dt>
              <dd>
                <code>{device.field}</code>
              </dd>
              <dt>Last state write</dt>
              <dd>{state.timeMs} ms</dd>
            </dl>
          </dialog>
        </div>
      )}
    </section>
  )
}

export function DeviceMonitor({
  home,
  windowControl,
}: {
  home: HomeState
  windowControl?: React.ReactNode
}) {
  return (
    <section className="home-monitor">
      <div className="monitor-header">
        <h2>Simulator state</h2>
        <StateCode state={home} />
      </div>
      <p className="monitor-time">Last state write · {home.timeMs} ms</p>
      {devices.map(({ name, field, on, off, icon: Icon }) => (
        <article key={field} aria-label={name} className="device-row">
          <Icon />
          {name}
          <span className="device-state ml-auto" data-active={home[field]}>
            {home[field] ? on : off}
          </span>
        </article>
      ))}
      {windowControl && (
        <div className="event">
          <h3>External event</h3>
          {windowControl}
        </div>
      )}
    </section>
  )
}
