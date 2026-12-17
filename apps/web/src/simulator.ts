import { useQuery } from '@tanstack/react-query'
import { AirVent, AppWindow, Fan } from 'lucide-react'
import { isHomeState } from './home-state.ts'

export const devices = [
  { name: 'Window', field: 'windowOpen', on: 'Open', off: 'Closed', icon: AppWindow },
  { name: 'Air conditioner', field: 'acOn', on: 'On', off: 'Off', icon: AirVent },
  { name: 'Fan', field: 'fanOn', on: 'On', off: 'Off', icon: Fan },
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

export function useHome() {
  return useQuery({
    queryKey: ['standard-home'],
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
