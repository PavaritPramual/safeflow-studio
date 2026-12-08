import { BaseEdge, Handle, Position, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react'

export const stateRadius = 48

export type State = Node<{
  name: string
  initial?: boolean
  editing?: boolean
  rename?: (name: string) => void
  finishEditing?: () => void
}, 'state'>

export type Transition = Edge<{ reciprocal?: boolean }, 'transition'>

export function StateNode({ data }: NodeProps<State>) {
  return (
    <div className="state-node" aria-label={data.initial ? 'Initial state' : 'State'}>
      {data.initial && <svg className="initial-arrow" width="40" height="16" aria-hidden="true">
        <path d="M 1 8 H 37 M 29 3 L 37 8 L 29 13" />
      </svg>}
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
      ) : <span title={data.name}>{data.name}</span>}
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
  const bend = data?.reciprocal ? 48 : 0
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
  const path = loop
    ? `M ${sx - 30} ${sourceY - 39} C ${sx - 88} ${sourceY - 119}, ${sx + 88} ${sourceY - 119}, ${sx + 30} ${sourceY - 39}`
    : `M ${startX} ${startY} Q ${cx} ${cy} ${endX} ${endY}`
  return <BaseEdge id={id} path={path} markerEnd={markerEnd} label={label}
    labelX={loop ? sx : (startX + 2 * cx + endX) / 4}
    labelY={loop ? sourceY - 104 : (startY + 2 * cy + endY) / 4}
    labelShowBg labelBgPadding={[6, 3]} labelBgBorderRadius={3} />
}
