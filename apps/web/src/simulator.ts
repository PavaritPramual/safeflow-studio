import { useQuery } from '@tanstack/react-query'
import { AirVent, AppWindow, Fan } from 'lucide-react'
import { isHomeState } from './home-state.ts'

export const devices = [
  { letter: 'W', name: 'Window', field: 'windowOpen', on: 'Open', off: 'Closed', icon: AppWindow },
  { letter: 'A', name: 'Air conditioner', field: 'acOn', on: 'On', off: 'Off', icon: AirVent },
  { letter: 'F', name: 'Fan', field: 'fanOn', on: 'On', off: 'Off', icon: Fan },
] as const

export function preference(key: string) {
  try {
    return localStorage.getItem('safeflow.' + key)
  } catch {
    return null
  }
}

export function remember(key: string, value: string) {
  try {
    localStorage.setItem('safeflow.' + key, value)
    return true
  } catch {
    return false
  }
}

export function useHome(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['standard-home'],
    // Probe the local simulator even when the browser reports no Internet.
    // A paused query would otherwise leave the last successful badge on screen.
    networkMode: 'always',
    refetchOnReconnect: true,
    queryFn: async ({ signal }) => {
      const response = await fetch('/api/v1/home/state', {
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        cache: 'no-store',
      })
      if (!response.ok) throw new Error('Simulator unavailable')
      const data: unknown = await response.json()
      if (!isHomeState(data)) throw new Error('Invalid simulator state')
      return data
    },
    retry: false,
    refetchInterval: 3000,
    refetchIntervalInBackground: false,
  })
}

// Compare parsed JSON without discarding extra evidence or reordering arrays.
export function sameEvidence(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b))
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
      a.every((value, index) => sameEvidence(value, b[index]))
  return Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([key, value]) =>
      Object.hasOwn(b, key) && sameEvidence(value, (b as Record<string, unknown>)[key]),
    )
}

export async function readSnapshot(signal: AbortSignal) {
  const response = await fetch('/api/v1/home/snapshot', { signal, cache: 'no-store' })
  if (!response.ok) throw new Error('Snapshot unavailable')
  const data: unknown = await response.json()
  if (!data || typeof data !== 'object' ||
      !('currentRunId' in data && typeof data.currentRunId === 'string' && data.currentRunId.trim()) ||
      !('state' in data && isHomeState(data.state)))
    throw new Error('Invalid snapshot')
  return { runId: data.currentRunId, home: data.state }
}
