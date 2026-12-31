import { BaseEdge, Handle, Position, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react'

export const stateRadius = 48

export type State = Node<{
  name: string
  invariant?: string
  initial?: boolean
  editing?: boolean
  rename?: (name: string) => void
  finishEditing?: () => void
}, 'state'>

export type Transition = Edge<{
  guard?: string
  update?: string
  reset?: string
  deviceId?: string
  lane?: number
}, 'transition'>

export function StateNode({ data }: NodeProps<State>) {
  return (
    <div className="state-node" data-initial={data.initial} aria-label={data.initial ? 'Initial state' : 'State'}>
      {data.initial && (
        <svg className="initial-arrow" viewBox="0 0 32 32" aria-hidden>
          <path d="M3 3L28 28M17 28h11V17" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
      )}
      <Handle type="target" position={Position.Left} />
      {data.editing ? (
        <input className="state-name nodrag nopan" aria-label="State name"
          value={data.name} autoFocus spellCheck={false}
          onChange={(event) => data.rename?.(event.target.value)}
          onBlur={data.finishEditing}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
          }} />
      ) : <span title={data.name}>{data.name || 'Unnamed'}</span>}
      {data.invariant && <small title={data.invariant}>{data.invariant}</small>}
      <Handle type="source" position={Position.Right} />
    </div>
  )
}

export function TransitionEdge(props: EdgeProps<Transition>) {
  const { id, source, target, sourceX, sourceY, targetX, targetY, data, label, markerEnd } = props
  const sx = sourceX - stateRadius
  const tx = targetX + stateRadius
  const dx = tx - sx
  const dy = targetY - sourceY
  const distance = Math.hypot(dx, dy)
  const ux = distance ? dx / distance : 1
  const uy = distance ? dy / distance : 0
  const lane = data?.lane ?? 0
  // A five-line transition label is 96px tall. Quadratic curves reach half
  // the control-point offset at their midpoint.
  const bend = lane * 216
  const cx = (sx + tx) / 2 - uy * bend
  const cy = (sourceY + targetY) / 2 + ux * bend
  const sourceAngle = Math.atan2(cy - sourceY, cx - sx)
  const targetAngle = Math.atan2(cy - targetY, cx - tx)
  const radius = stateRadius + 4
  const startX = sx + Math.cos(sourceAngle) * radius
  const startY = sourceY + Math.sin(sourceAngle) * radius
  const endX = tx + Math.cos(targetAngle) * radius
  const endY = targetY + Math.sin(targetAngle) * radius
  const loop = source === target
  const rise = 126 + lane * 144
  const path = loop
    ? `M ${sx - 30} ${sourceY - 39} C ${sx - 94} ${sourceY - rise}, ${sx + 94} ${sourceY - rise}, ${sx + 30} ${sourceY - 39}`
    : `M ${startX} ${startY} Q ${cx} ${cy} ${endX} ${endY}`
  const x = loop ? sx : (startX + 2 * cx + endX) / 4
  const y = loop ? sourceY - (39 + 3 * rise) / 4 : (startY + 2 * cy + endY) / 4
  const fields = [
    ['device', data?.deviceId ? '@' + data.deviceId : ''],
    ['guard', data?.guard ? '[' + data.guard + ']' : ''],
    ['event', String(label || 'Event?')],
    ['update', data?.update ? '/ ' + data.update : ''],
    ['reset', data?.reset ? '↺ ' + data.reset : ''],
  ].filter(([, value]) => value)
  const max = !loop && Math.abs(dx) > Math.abs(dy)
    ? Math.max(7, Math.min(30, Math.floor((Math.abs(dx) - 128) / 8))) : 20
  const width = Math.min(max, Math.max(...fields.map(([, text]) => text.length))) * 8 + 14
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} />
      <g className="edge-fields" transform={`translate(${x} ${y})`}>
        <rect x={-width / 2} y={-fields.length * 9 - 3} width={width} height={fields.length * 18 + 6} rx={4} />
        {fields.map(([key, value], i) => (
          <text key={key} className={key} textAnchor="middle" y={(i - (fields.length - 1) / 2) * 18 + 4}>
            {value.length > max ? value.slice(0, max - 1) + '…' : value}
          </text>
        ))}
      </g>
    </>
  )
}
