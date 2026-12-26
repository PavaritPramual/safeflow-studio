import { useEffect, useRef, useState } from 'react'
import { Background, ReactFlow, applyNodeChanges, type Node } from '@xyflow/react'
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, ChevronRight, Ellipsis, GripVertical,
  Pencil, Redo2, RotateCw, Undo2, X,
} from 'lucide-react'
import type { HomeState } from '../../../packages/contracts/home'
import { devices, preference, remember, type useHome } from './simulator'
import { DraftEditor, readDraft } from './experimental-home'
import { StateCode } from './state-code'
import { Appliance, BoardZoom, DragGuides, boardFit, minZoom } from './board-tools'

type Tile = Node<{ index: number; active: boolean; arrange?: () => void }, 'device'>
const directions = [
  { key: 'ArrowLeft', icon: ArrowLeft, dx: -1, dy: 0 },
  { key: 'ArrowUp', icon: ArrowUp, dx: 0, dy: -1 },
  { key: 'ArrowDown', icon: ArrowDown, dx: 0, dy: 1 },
  { key: 'ArrowRight', icon: ArrowRight, dx: 1, dy: 0 },
]
const grid = 20
type Layout = { x: number; y: number }[]
const narrow = window.matchMedia('(max-width: 960px)')
function initialLayout(storage: string, defaults: Layout): Layout {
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
  return defaults
}

function defaultLayout(compact: boolean): Layout {
  if (compact)
    return [
      { x: 40, y: 40 },
      { x: 40, y: 180 },
      { x: 40, y: 320 },
    ]
  return [
    { x: 40, y: 40 },
    { x: 440, y: 40 },
    { x: 240, y: 240 },
  ]
}

function DeviceTile({ data }: { data: Tile['data'] }) {
  const { name, field, on, off } = devices[data.index]
  return (
    <article className="tile" aria-label={name}>
      {data.arrange && <GripVertical className="grip" />}
      <Appliance field={field} active={data.active} />
      <div>
        <strong>{name}</strong>
        <span className="device-state" data-active={data.active}>
          {data.active ? on : off}
        </span>
      </div>
      {data.arrange ? (
        <button className="nodrag plain" aria-label={`Arrange ${name}`} onClick={data.arrange}>
          <Ellipsis />
        </button>
      ) : <ChevronRight />}
    </article>
  )
}
const nodeTypes = { device: DeviceTile }

type DashboardProps = {
  home: ReturnType<typeof useHome> | null
  edit: boolean
  setEdit: (value: boolean) => void
}

export function HomeDashboard(props: DashboardProps) {
  const [compact, setCompact] = useState(narrow.matches)
  const [editingInitial, setEditingInitial] = useState(false)
  const { edit } = props

  // Keep the draft and its original storage key until Save or Cancel.
  useEffect(() => {
    if (edit || editingInitial) return
    const sync = () => setCompact(narrow.matches)
    sync()
    narrow.addEventListener('change', sync)
    return () => narrow.removeEventListener('change', sync)
  }, [edit, editingInitial])

  return (
    <HomeBoard key={String(compact)} compact={compact} setEditingInitial={setEditingInitial} {...props} />
  )
}

function HomeBoard({ compact, home, edit, setEdit, setEditingInitial }: DashboardProps & {
  compact: boolean
  setEditingInitial: (value: boolean) => void
}) {
  const [draft, setDraft] = useState(() => home ? null : readDraft())
  const prefix = home ? 'standard-home' : 'experimental-home'
  const storage = prefix + (compact ? '.board.narrow.v1' : '.board.v1')
  const [saved, setSaved] = useState(() => initialLayout(storage, defaultLayout(compact)))
  const [origin, setOrigin] = useState<Tile | null>(null)
  const [stack, setStack] = useState<Layout[]>([saved])
  const [index, setIndex] = useState(0)
  const [snap, setSnap] = useState(true)
  const [error, setError] = useState(false)
  const [selected, setSelected] = useState(0)
  const details = useRef<HTMLDialogElement>(null)
  const [tiles, setTiles] = useState<Tile[]>(() =>
    devices.map(({ field }, i) => ({
      id: field,
      type: 'device',
      position: saved[i],
      data: { index: i, active: false },
    })),
  )
  function restore(layout: Layout) {
    setTiles((current) => current.map((t, i) => ({ ...t, position: layout[i], selected: false })))
  }
  function jump(i: number) {
    restore(stack[i])
    setIndex(i)
  }
  function record(next: Layout) {
    if (next.every((p, i) => p.x === stack[index][i].x && p.y === stack[index][i].y)) return
    const history = [...stack.slice(0, index + 1), next].slice(-60)
    setStack(history)
    setIndex(history.length - 1)
  }
  function move(i: number, direction?: (typeof directions)[number]) {
    const step = snap ? grid : 1
    const next = tiles.map(({ position }) => position)
    const { x, y } = next[i]
    const offset = (value: number, delta: number) =>
      delta === 0 ? value : (Math.round(value / step) + delta) * step
    next[i] = direction
      ? { x: offset(x, direction.dx), y: offset(y, direction.dy) }
      : defaultLayout(compact)[i]
    restore(next)
    record(next)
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
  const state = home ? home.data : draft?.initial
  return (
    <section
      className="dashboard"
      onKeyDownCapture={(event) => {
        if (!edit || details.current?.open || origin) return
        const target = event.target as HTMLElement
        const direction = directions.find(({ key }) => event.key === key)
        if (direction && target.classList.contains('react-flow__node')) {
          const i = devices.findIndex((device) => device.field === target.dataset.id)
          if (i < 0) return
          event.preventDefault()
          event.stopPropagation()
          move(i, direction)
        }
        const key = event.key.toLowerCase()
        if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
          event.preventDefault()
          const to = index + (event.shiftKey || key === 'y' ? 1 : -1)
          if (stack[to]) jump(to)
        }
      }}
    >
      <header className="home-header">
        <h1>Dashboard</h1>
        {!edit ? (
          <>
            {draft && <DraftEditor draft={draft} onSave={setDraft} onOpenChange={setEditingInitial} />}
            {home && state && (
              <span className="updated">
                {home.isError ? 'Last received' : 'Updated'} {new Date(home.dataUpdatedAt).toLocaleTimeString('en-GB')}
              </span>
            )}
            {home && (
              <button
                className="plain"
                title={home.isError ? 'Retry' : 'Refresh'}
                aria-label={home.isError ? 'Retry' : 'Refresh'}
                disabled={home.isFetching}
                onClick={() => void home.refetch()}
              >
                <RotateCw />
              </button>
            )}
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
            <button className="plain" disabled={!!origin} onClick={() => finish(false)}>Cancel</button>
            <button className="primary" disabled={!!origin} onClick={() => finish(true)}>
              <Check />
              Save layout
            </button>
          </>
        )}
      </header>
      {draft?.invalid && (
        <p role="alert">Could not read the draft. Showing the standard initial values until you save a replacement.</p>
      )}
      {home?.isError && (
        <p className="home-error" role="alert">
          Could not read the simulator. {state && 'Showing the last known state.'}
        </p>
      )}
      {error && <p role="alert">Could not save layout. Check browser storage.</p>}
      <span role="status" className="sr-only">
        {!home
          ? 'Local draft. No simulator commands.'
          : home.isPending
            ? 'Reading simulator…'
            : home.isError
              ? 'Simulator unavailable'
              : 'Simulator connected'}
      </span>
      {state && (
        <div className="board">
          <div className="toolbar">
            <h2>{edit ? 'Edit layout' : draft ? 'Draft board' : 'Device board'}</h2>
            <span className="muted">{devices.length} devices</span>
            {!edit && (
              <StateCode
                state={state}
                label={draft ? 'Draft initial state' : home?.isError ? 'Last known state' : 'State code'}
              />
            )}
            {edit && (
              <>
                <button
                  className="plain ml-auto"
                  title="Undo (Ctrl+Z)"
                  aria-label="Undo"
                  disabled={!index || !!origin}
                  onClick={() => jump(index - 1)}
                >
                  <Undo2 />
                </button>
                <button
                  className="plain"
                  title="Redo (Ctrl+Shift+Z)"
                  aria-label="Redo"
                  disabled={index === stack.length - 1 || !!origin}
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
                  'aria-description': edit
                    ? 'Use arrow keys to move. Tab for arrangement options.'
                    : state[devices[i].field] ? devices[i].on : devices[i].off,
                },
                data: {
                  index: i,
                  active: state[devices[i].field],
                  arrange: edit ? () => showDetails(i) : undefined,
                },
              }))}
              nodeTypes={nodeTypes}
              fitView
              fitViewOptions={boardFit}
              minZoom={minZoom}
              multiSelectionKeyCode={null}
              onNodeDragStart={(_, node) => setOrigin(node)}
              onNodeDragStop={() => setOrigin(null)}
              nodesDraggable={edit}
              nodesConnectable={false}
              elementsSelectable={edit}
              deleteKeyCode={null}
              snapToGrid={snap}
              snapGrid={[grid, grid]}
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
                record(applyNodeChanges(changes, tiles).map((t) => t.position))
              }}
            >
              <Background gap={grid} size={1.35} color="var(--dot)" />
              {origin && <DragGuides origin={origin} nodes={tiles} />}
              <BoardZoom />
            </ReactFlow>
          </div>
          <dialog className={edit ? 'state-key' : 'details'} ref={details} aria-labelledby="device-title">
            <header className="home-header">
              <h2 id="device-title">{edit && 'Arrange '}{device.name}</h2>
              <button className="plain ml-auto" aria-label="Close" onClick={() => details.current?.close()}>
                <X />
              </button>
            </header>
            {edit ? (
              <>
                <p>Move by {snap ? grid : 1} px or use the arrow keys on the board.</p>
                <div className="nudge">
                  {directions.map(({ key, icon: Icon }, i) => (
                    <button key={key} aria-label={`Move ${key.slice(5).toLowerCase()}`}
                      onClick={() => move(selected, directions[i])}>
                      <Icon />
                    </button>
                  ))}
                  <output>
                    X {+tiles[selected].position.x.toFixed(1)} · Y {+tiles[selected].position.y.toFixed(1)}
                  </output>
                </div>
                <button onClick={() => move(selected)}>Reset position</button>
              </>
            ) : (
              <dl>
                <dt>State bit</dt>
                <dd>{device.letter} · {Number(state[device.field])}</dd>
                <dt>{draft ? 'Initial state' : 'State'}</dt>
                <dd>{state[device.field] ? device.on : device.off}</dd>
                <dt>State field</dt>
                <dd>
                  <code>{device.field}</code>
                </dd>
                {home?.data && (
                  <>
                    <dt>Last state write</dt>
                    <dd>{home.data.timeMs} ms</dd>
                  </>
                )}
                {draft && (
                  <>
                    <dt>Source</dt>
                    <dd>Local draft</dd>
                  </>
                )}
              </dl>
            )}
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
