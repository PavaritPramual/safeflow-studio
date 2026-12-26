import type { HomeState } from '../../../packages/contracts/home.ts'

export function isHomeState(value: unknown): value is HomeState {
  return typeof value === 'object' && value !== null &&
    'windowOpen' in value && typeof value.windowOpen === 'boolean' &&
    'acOn' in value && typeof value.acOn === 'boolean' &&
    'fanOn' in value && typeof value.fanOn === 'boolean' &&
    'timeMs' in value && typeof value.timeMs === 'number' &&
    Number.isSafeInteger(value.timeMs) && value.timeMs >= 0
}
