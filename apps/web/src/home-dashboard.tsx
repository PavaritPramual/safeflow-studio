import { useEffect, useRef, useState } from 'react'
import { Background, ReactFlow, applyNodeChanges, type Node } from '@xyflow/react'
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, ChevronRight, Ellipsis, GripVertical,
  Pencil, Redo2, RotateCw, Undo2, Workflow, X,
} from 'lucide-react'
import type { HomeState } from '../../../packages/contracts/home'
import { devices, preference, remember, type useHome } from './simulator'
import { DraftEditor } from './experimental-home'
import { builtins, readDraft, saveDraft, type Instance, type DeviceType } from './draft-devices'
import { AddDevice, Commands, DeviceIcon } from './device-drawer'
import { StateCode } from './state-code'
import { StateFlow } from './state-flow'
import { BoardZoom, DragGuides, boardFit, minZoom } from './board-tools'

type Tile = Node<{
  index: number
  name: string
  template: DeviceType
  active: boolean
  arrange?: () => void
}, 'device'>
type Snapshot = { positions: Layout; items: Instance[] }
const directions = [
  { key: 'ArrowLeft', icon: ArrowLeft, dx: -1, dy: 0 },
  { key: 'ArrowUp', icon: ArrowUp, dx: 0, dy: -1 },
  { key: 'ArrowDown', icon: ArrowDown, dx: 0, dy: 1 },
  { key: 'ArrowRight', icon: ArrowRight, dx: 1, dy: 0 },
]
const grid = 20
type Layout = { x: number; y: number }[]
const narrow = window.matchMedia('(max-width: 960px)')
function initialLayout(stored: string | null, defaults: Layout): Layout {
  try {
    const layout = JSON.parse(stored ?? 'null')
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

// Tile dimensions in flow coordinates (see .tile). Zoom does not change these bounds.
function overlaps(a: Layout[number], b: Layout[number]) {
  return Math.abs(a.x - b.x) < 292 && Math.abs(a.y - b.y) < 80
}

function freePosition(layout: Layout, compact: boolean) {
  for (let row = 0; ; row++) {
    for (const x of compact ? [40] : [40, 440]) {
      const y = 40 + row * 140
      if (!layout.some((p) => Math.abs(p.x - x) < 320 && Math.abs(p.y - y) < 100)) return { x, y }
    }
  }
}

function DeviceTile({ data }: { data: Tile['data'] }) {
  const { name, template: { icon, on, off } } = data
  return (
    <article className="tile" aria-label={name}>
      {data.arrange && <GripVertical className="grip" />}
      <DeviceIcon icon={icon} active={data.active} />
      <div>
        <strong title={name}>{name}</strong>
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
  setInitialOpen: (value: boolean) => void
}

export function HomeDashboard(props: DashboardProps) {
  const [flow, setFlow] = useState(false)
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

  if (flow && props.home) return <StateFlow close={() => setFlow(false)} />
  return (
    <HomeBoard key={String(compact)} compact={compact} openFlow={() => setFlow(true)} setEditingInitial={(open) => {
      setEditingInitial(open)
      props.setInitialOpen(open)
    }} {...props} />
  )
}

function HomeBoard({ compact, home, edit, setEdit, setEditingInitial, openFlow }: DashboardProps & {
  openFlow: () => void
  compact: boolean
  setEditingInitial: (value: boolean) => void
}) {
  const [draft, setDraft] = useState(() => home ? null : readDraft())
  const prefix = home ? 'standard-home' : 'experimental-home'
  const storage = prefix + (compact ? '.board.narrow.v1' : '.board.v1')
  const size = compact ? 'narrow' : 'wide'
  const [original, setOriginal] = useState(() => preference(storage))
  const types = [...builtins, ...(draft?.types ?? [])]
  const [saved, setSaved] = useState(() => {
    // Reuse F3 positions on the first visit to each screen size.
    const legacy = initialLayout(original, defaultLayout(compact))
    const positions: Layout = []
    const ids = [...devices.map((d) => d.field), ...(draft?.items ?? []).map((d) => d.deviceId)]
    for (const [i, id] of ids.entries()) {
      const pos = draft?.[size].find((p) => p.deviceId === id) ?? legacy[i] ?? freePosition(positions, compact)
      positions.push({ x: pos.x, y: pos.y })
    }
    return positions
  })
  const [origin, setOrigin] = useState<Tile | null>(null)
  const [stack, setStack] = useState<Snapshot[]>([{ positions: saved, items: draft?.items ?? [] }])
  const [index, setIndex] = useState(0)
  const [snap, setSnap] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(0)
  const details = useRef<HTMLDialogElement>(null)
  const items = edit ? stack[index].items : draft?.items ?? []
  const state = home ? home.data : draft?.initial
  function makeTiles(positions: Layout, instances: Instance[]): Tile[] {
    return positions.map((position, i) => {
      const base = devices[i]
      const extra = instances[i - devices.length]
      const template = builtins[i] ?? types.find((t) => t.typeId === extra.typeId)!
      const id = base?.field ?? extra.deviceId
      return {
        id, type: 'device', position,
        data: { index: i, name: base?.name ?? extra.name, template, active: extra?.initial ?? false },
      }
    })
  }
  const [tiles, setTiles] = useState(() => makeTiles(saved, items))
  const collisions = edit ? tiles.filter((tile) =>
    tiles.some((other) => tile !== other && overlaps(tile.position, other.position))) : []
  function restore(positions: Layout, instances = items) {
    if (selected >= positions.length) setSelected(0)
    setTiles((current) => makeTiles(positions, instances).map((tile, i) => ({
      ...tile, measured: current[i]?.measured,
    })))
  }
  function jump(i: number) {
    restore(stack[i].positions, stack[i].items)
    setIndex(i)
  }
  function record(next: Layout, instances = items) {
    const previous = stack[index].positions
    if (next.length === previous.length && next.every((p, i) => p.x === previous[i].x && p.y === previous[i].y)) return
    const history = [...stack.slice(0, index + 1), { positions: next, items: instances }].slice(-60)
    setStack(history)
    setIndex(history.length - 1)
  }
  function add(item: Instance) {
    const next = tiles.map((tile) => tile.position)
    next.push(freePosition(next, compact))
    const instances = [...items, item]
    restore(next, instances)
    record(next, instances)
  }
  function move(i: number, direction?: (typeof directions)[number]) {
    const step = snap ? grid : 1
    const next = tiles.map(({ position }) => position)
    const { x, y } = next[i]
    const offset = (value: number, delta: number) =>
      delta === 0 ? value : (Math.round(value / step) + delta) * step
    if (direction) next[i] = { x: offset(x, direction.dx), y: offset(y, direction.dy) }
    else {
      const others = next.filter((_, n) => n !== i)
      const preferred = defaultLayout(compact)[i]
      next[i] = preferred && !others.some((p) => overlaps(preferred, p))
        ? preferred : freePosition(others, compact)
    }
    restore(next)
    record(next)
  }
  function finish(save: boolean) {
    const next = tiles.map((t) => t.position)
    if (save) {
      if (collisions.length) return
      if (draft) {
        const placements = tiles.map(({ id, position }) => ({ deviceId: id, x: position.x, y: position.y }))
        const updated = saveDraft({ ...draft, items, [size]: placements })
        if (!updated) return setError('Could not save layout. Check browser storage or reload if the draft changed elsewhere.')
        setDraft(updated)
      } else {
        const encoded = JSON.stringify(next)
        const current = preference(storage)
        if (current !== original && current !== encoded)
          return setError('Layout changed in another tab. Cancel to load its layout or keep editing here.')
        if (!remember(storage, encoded)) return setError('Could not save layout. Check browser storage and try again.')
        setOriginal(encoded)
      }
      setSaved(next)
    }
    if (!save && !draft) {
      const current = preference(storage)
      const layout = initialLayout(current, defaultLayout(compact))
      setOriginal(current)
      setSaved(layout)
      restore(layout)
    } else restore(save ? next : saved, save ? items : draft?.items ?? [])
    setEdit(false)
    setError('')
  }
  const showDetails = (i: number) => {
    setSelected(i)
    details.current?.showModal()
  }
  const device = tiles[selected].data
  const base = devices[selected]
  const active = (i: number) => devices[i] ? !!state?.[devices[i].field] : items[i - devices.length].initial
  return (
    <section
      className="dashboard"
      onKeyDownCapture={(event) => {
        if (!edit || (event.target as HTMLElement).closest('dialog') || origin) return
        const target = event.target as HTMLElement
        const direction = directions.find(({ key }) => event.key === key)
        if (direction && target.classList.contains('react-flow__node')) {
          const i = tiles.findIndex((tile) => tile.id === target.dataset.id)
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
            {home && <button className="open-flow" onClick={openFlow}><Workflow />State flow</button>}
            {state && !draft?.invalid && (
              <button
                onClick={() => {
                  setStack([{ positions: saved, items }])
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
            {draft && (
              <AddDevice custom={draft.types} items={items} add={add} saveType={(type) => {
                const updated = saveDraft({ ...draft, types: [...draft.types, type] })
                if (!updated) return false
                setDraft(updated)
                return true
              }} />
            )}
            <button className="plain" disabled={!!origin} onClick={() => finish(false)}>Cancel</button>
            <button className="primary" disabled={!!origin || !!collisions.length} onClick={() => finish(true)}>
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
      {error && <p role="alert">{error}</p>}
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
            <span className="muted">{tiles.length} devices</span>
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
            {!!collisions.length && (
              <p role="alert" className="overlap-warning">
                Move overlapping devices apart to save · {collisions.map((t) => t.data.name).join(', ')}
              </p>
            )}
            <ReactFlow<Tile>
              nodes={tiles.map((t, i) => ({
                ...t,
                className: collisions.includes(t) ? 'overlapping' : undefined,
                ariaLabel: t.data.name,
                ariaRole: edit ? 'group' : 'button',
                domAttributes: {
                  'aria-description': edit
                    ? 'Use arrow keys to move. Tab for arrangement options.'
                    : active(i) ? t.data.template.on : t.data.template.off,
                },
                data: {
                  ...t.data,
                  active: active(i),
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
                const index = tiles.findIndex((tile) => tile.id === id)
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
                {base && (
                  <>
                    <dt>State bit</dt>
                    <dd>{base.letter} · {Number(active(selected))}</dd>
                    <dt>State field</dt>
                    <dd><code>{base.field}</code></dd>
                  </>
                )}
                <dt>{draft ? 'Initial state' : 'State'}</dt>
                <dd>{active(selected) ? device.template.on : device.template.off}</dd>
                {!base && (
                  <>
                    <dt>Device ID</dt>
                    <dd><code>{tiles[selected].id}</code></dd>
                    <dt>Device type</dt>
                    <dd>{device.template.name}</dd>
                    <dt>Supported commands</dt>
                    <dd><Commands type={device.template} /></dd>
                  </>
                )}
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
            {!edit && !base && (
              <section className="device-transitions">
                <h3>Transitions</h3>
                {device.template.transitions.map(({ command, from, to }) => (
                  <div key={command + String(from)}>
                    <code>{command}</code>
                    <span>
                      {from ? device.template.on : device.template.off} → {to ? device.template.on : device.template.off}
                    </span>
                  </div>
                ))}
                <p>Draft only. These commands cannot run in the simulator.</p>
              </section>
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
