import { useEffect, useState } from 'react'
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react'

// A null cursor follows the live tip. Step 0 is the recorded initial state.
// Capture a finite end when playing so incoming events cannot extend a replay.
export function usePlayback(total: number) {
  const [cursor, setCursor] = useState<number | null>(null)
  const [end, setEnd] = useState<number | null>(null)
  const [speed, setSpeed] = useState(1)
  const index = Math.min(cursor ?? total, total)
  function seek(value: number | null) {
    setEnd(null)
    setCursor(value === null ? null : Math.min(total, Math.max(0, value)))
  }
  function toggle() {
    if (end !== null) setEnd(null)
    else if (total) {
      setCursor(index === total ? 0 : index)
      setEnd(total)
    }
  }
  const limit = end === null ? null : Math.min(total, end)
  useEffect(() => {
    if (limit === null) return
    if (index >= limit) {
      setEnd(null)
      return
    }
    const timer = window.setTimeout(() => setCursor(index + 1), 1800 / speed)
    return () => window.clearTimeout(timer)
  }, [index, limit, speed])
  return { index, total, following: cursor === null, playing: end !== null, speed, setSpeed, seek, toggle }
}

export function Playback({ player }: { player: ReturnType<typeof usePlayback> }) {
  const { index, total, speed, setSpeed, playing, toggle, seek } = player
  return (
    <div className="flow-playback" role="group" aria-label="Replay controls">
      <button title="Previous step" aria-label="Previous step" disabled={!index} onClick={() => seek(index - 1)}>
        <SkipBack />
      </button>
      <button className="primary" disabled={!total} onClick={toggle}>
        {playing ? <Pause /> : <Play />}
        {playing ? 'Pause' : index === total ? 'Replay' : 'Play'}
      </button>
      <button title="Next step" aria-label="Next step" disabled={index === total} onClick={() => seek(index + 1)}>
        <SkipForward />
      </button>
      <input type="range" aria-label="Timeline" min={0} max={total} value={index} disabled={!total}
        aria-valuetext={index ? 'Step ' + index + ' of ' + total : 'Initial state'}
        onChange={event => seek(event.currentTarget.valueAsNumber)} />
      <output aria-label="Step position">{index} / {total}</output>
      <select aria-label="Playback speed" value={speed} onChange={event => setSpeed(Number(event.target.value))}>
        {[0.5, 1, 2].map(value => <option key={value} value={value}>{value}×</option>)}
      </select>
    </div>
  )
}
