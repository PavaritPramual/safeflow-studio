import { useCallback, useEffect } from 'react'
import { getViewportForBounds, Panel, ViewportPortal, useReactFlow, useStore, useViewport, type Node } from '@xyflow/react'
import { Maximize, Minus, Plus } from 'lucide-react'
import type { devices } from './simulator'

export const boardFit = { padding: 0.16, maxZoom: 1.1 }
export const diagramFit = { padding: 0.28, maxZoom: 1.1 }
export const minZoom = 0.15

export function BoardZoom({ diagram = false, reframe = 0 }: { diagram?: boolean; reframe?: number }) {
  const { fitView, getNodes, getNodesBounds, setViewport, zoomIn, zoomOut, zoomTo } = useReactFlow()
  const root = useStore((state) => state.domNode)
  const { zoom } = useViewport()
  const width = useStore((state) => state.width)
  const height = useStore((state) => state.height)
  const count = useStore((state) => state.nodes.length)
  // The same board can span tablet and phone sizes without remounting.
  useEffect(() => {
    if (!diagram && width && height) void fitView(boardFit)
  }, [width, height, count, fitView, diagram])
  const frameDiagram = useCallback(() => {
    const nodes = getNodes()
    if (!root || !width || !height || !nodes.length) return
    const bounds = getNodesBounds(nodes)
    // SVG edge groups share flow coordinates. Their bounding boxes include curved paths and labels.
    let left = bounds.x - 24, top = bounds.y - 24
    let right = bounds.x + bounds.width + 24, bottom = bounds.y + bounds.height + 36
    for (const edge of root.querySelectorAll<SVGGElement>('g.react-flow__edge')) {
      const box = edge.getBBox()
      left = Math.min(left, box.x)
      top = Math.min(top, box.y)
      right = Math.max(right, box.x + box.width)
      bottom = Math.max(bottom, box.y + box.height)
    }
    const area = { x: left, y: top, width: right - left, height: bottom - top }
    void setViewport(getViewportForBounds(area, width, height, 0.2, diagramFit.maxZoom, diagramFit.padding))
  }, [root, width, height, getNodes, getNodesBounds, setViewport])
  // Wait for the SVG edges after mounting or resizing. Don't move the view while editing labels.
  useEffect(() => {
    if (!diagram) return
    const frame = requestAnimationFrame(frameDiagram)
    return () => cancelAnimationFrame(frame)
  }, [diagram, frameDiagram, reframe])

  return (
    <Panel position="bottom-left" className="board-zoom" role="group" aria-label={diagram ? 'Diagram zoom' : 'Board zoom'}>
      <button title="Fit view" aria-label="Fit view" disabled={!count}
        onClick={() => diagram ? frameDiagram() : void fitView(boardFit)}>
        <Maximize />
      </button>
      <button aria-label="Zoom out" disabled={zoom <= (diagram ? 0.2 : minZoom)} onClick={() => void zoomOut()}>
        <Minus />
      </button>
      <button title="Reset zoom" aria-label="Reset zoom" onClick={() => void zoomTo(1)}>
        {Math.round(zoom * 100)}%
      </button>
      <button aria-label="Zoom in" disabled={zoom >= 2} onClick={() => void zoomIn()}>
        <Plus />
      </button>
    </Panel>
  )
}

export function DragGuides({ origin, nodes }: { origin: Node; nodes: Node[] }) {
  const current = nodes.find((node) => node.id === origin.id)
  if (!current?.measured?.width || !current.measured.height) return null
  const { width, height } = current.measured
  const { x, y } = current.position
  const peers = nodes.filter((node) => node !== current)
  // Device tiles have identical dimensions. Also mark the midpoint between two peers.
  function aligned(axis: 'x' | 'y') {
    const positions = peers.map((peer) => peer.position[axis])
    if (positions.length === 2) positions.push((positions[0] + positions[1]) / 2)
    return positions.some((pos) => Math.abs((axis === 'x' ? x : y) - pos) < 1)
  }
  return (
    <ViewportPortal>
      <div className="drag-guides" aria-hidden>
        <div className="tile-origin" style={{ left: origin.position.x, top: origin.position.y, width, height }} />
        {aligned('x') && <div className="guide-x" style={{ left: x + width / 2 }} />}
        {aligned('y') && <div className="guide-y" style={{ top: y + height / 2 }} />}
      </div>
    </ViewportPortal>
  )
}

export function Appliance({ field, active }: { field: (typeof devices)[number]['field']; active: boolean }) {
  return (
    <svg className="device-icon" viewBox="0 0 48 48" fill="none" stroke="currentColor"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {field === 'windowOpen' && (active ? (
        <path d="M3 5l14 5v28L3 43zM45 5l-14 5v28l14 5zM17 10h14M17 38h14M6 10l8 3v22l-8 3zM42 10l-8 3v22l8 3zM6 24h8m20 0h8" />
      ) : (
        <path d="M4 6h40v36H4zM8 10h14v28H8zM26 10h14v28H26zM8 24h14m4 0h14" />
      ))}
      {field === 'acOn' && (
        <>
          <rect x="1.5" y="9" width="45" height="20" rx="3.5" />
          <path d="M6 29v-4h36v4M20 22h8" />
          {active && <path d="M15 33c-4 4 4 5 0 9m9-9c-4 4 4 5 0 9m9-9c-4 4 4 5 0 9" />}
        </>
      )}
      {field === 'fanOn' && (
        <>
          <circle cx="24" cy="19" r="17.5" />
          <circle cx="24" cy="19" r="2.8" />
          {[0, 120, 240].map((angle) => (
            <path key={angle} transform={`rotate(${angle} 24 19)`} d="M23 16C9 1 38 1 25 16" />
          ))}
          <path d="M22 37v6h-4q-2 0-2 3h16q0-3-2-3h-4v-6" />
        </>
      )}
    </svg>
  )
}
