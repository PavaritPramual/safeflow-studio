import { devices, preference, remember } from './simulator.ts'

export const icons = ['Lamp', 'Lightbulb', 'Plug', 'Lock', 'Door', 'Window', 'Air conditioner', 'Fan'] as const
export type SymbolName = (typeof icons)[number]
export type Transition = { command: string; from: boolean; to: boolean }
export type DeviceType = {
  typeId: string
  name: string
  icon: SymbolName
  off: string
  on: string
  initial: boolean
  transitions: Transition[]
}
export type Instance = { deviceId: string; name: string; typeId: string; initial: boolean }
type Placement = { deviceId: string; x: number; y: number }
type Contents = {
  initial: { windowOpen: boolean; acOn: boolean; fanOn: boolean }
  types: DeviceType[]
  items: Instance[]
  wide: Placement[]
  narrow: Placement[]
}
export type Draft = Contents & { invalid: boolean; original: string | null }
const storageKey = 'experimental-home.draft.v2'

export const builtins: DeviceType[] = devices.map(({ name, field, off, on }, index) => {
  const typeId = ['window', 'ac', 'fan'][index]
  return {
    typeId, name, icon: name, off, on, initial: field === 'acOn',
    transitions: [
      { command: typeId + (index === 0 ? '.open' : '.on'), from: false, to: true },
      { command: typeId + (index === 0 ? '.close' : '.off'), from: true, to: false },
    ],
  }
})

export function slug(value: string) {
  return value.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
}

function normalized(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

function validName(value: string, limit: number) {
  return typeof value === 'string' && value.trim() && value.length <= limit && !/[<>\p{Cc}]/u.test(value)
}

export function commandError(command: string) {
  if (typeof command === 'string' && command.length > 64) return 'Enter a shorter command (64 characters maximum).'
  if (typeof command !== 'string' || !/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/.test(command))
    return 'Use a command like lamp.on with lowercase letters, numbers or underscores.'
}

export function typeError(type: DeviceType, existing: DeviceType[]) {
  if (!validName(type.name, 40)) return 'Enter a type name of up to 40 characters.'
  if (existing.some((other) => normalized(other.name) === normalized(type.name))) return 'Type name already exists.'
  if (!type.typeId || existing.some((other) => other.typeId === type.typeId)) return 'Type ID already exists.'
  if (!icons.includes(type.icon)) return 'Choose an icon.'
  if (![type.off, type.on].every((s) => validName(s, 24)) || normalized(type.off) === normalized(type.on))
    return 'Enter two different state names of up to 24 characters.'
  if (typeof type.initial !== 'boolean') return 'Choose one default state.'
  if (!Array.isArray(type.transitions) || !type.transitions.length) return 'Add at least one transition.'
  const seen = new Set<string>()
  for (const { command, from, to } of type.transitions) {
    const issue = commandError(command)
    if (issue) return issue
    if (typeof from !== 'boolean' || typeof to !== 'boolean') return 'Choose both transition states.'
    const key = command + ':' + from
    if (seen.has(key)) return 'Use only one transition per command and starting state.'
    seen.add(key)
  }
}

export function deviceError(item: Instance, existing: Instance[], types: DeviceType[]) {
  if (!types.some((type) => type.typeId === item.typeId)) return 'Choose an existing device type.'
  if (!validName(item.name, 48)) return 'Enter a device name of up to 48 characters.'
  if ([...devices, ...existing].some((d) => normalized(d.name) === normalized(item.name)))
    return 'Device name already exists.'
  if (typeof item.deviceId !== 'string' || !/^[a-z][a-z0-9_]{0,47}$/.test(item.deviceId))
    return 'Start the ID with a lowercase letter. Use up to 48 lowercase letters, digits or underscores.'
  const ids = [...builtins.map((t) => t.typeId), ...devices.map((d) => d.field.toLowerCase()),
    ...existing.map((d) => d.deviceId)]
  if (ids.includes(item.deviceId)) return 'Device ID already exists.'
  if (typeof item.initial !== 'boolean') return 'Choose an initial state.'
}

function validContents(data: Contents) {
  if (!Array.isArray(data.types) || !Array.isArray(data.items)) return false
  const types = [...builtins]
  for (const type of data.types) {
    if (typeof type.typeId !== 'string' || typeError(type, types)) return false
    types.push(type)
  }
  const items: Instance[] = []
  for (const item of data.items) {
    if (deviceError(item, items, types)) return false
    items.push(item)
  }
  const ids = new Set([...devices.map((d) => d.field), ...items.map((item) => item.deviceId)])
  return [data.wide, data.narrow].every((list) => Array.isArray(list) &&
    new Set(list.map((pos) => pos.deviceId)).size === list.length &&
    list.every(({ deviceId, x, y }) => ids.has(deviceId) && Number.isFinite(x) && Number.isFinite(y)))
}

export function readDraft(): Draft {
  const original = preference(storageKey)
  const empty: Draft = {
    initial: { windowOpen: false, acOn: true, fanOn: false },
    types: [], items: [], wide: [], narrow: [], invalid: false, original,
  }
  const stored = original ?? preference('experimental-home.initial.v1')
  if (stored === null) return empty
  try {
    const data = JSON.parse(stored)
    const initial = original === null ? data : data.initial
    if (Object.keys(initial).length === devices.length &&
        devices.every(({ field }) => typeof initial[field] === 'boolean')) {
      if (original === null) return { ...empty, initial }
      if (validContents(data)) {
        const { types, items, wide, narrow } = data
        return { ...empty, initial, types, items, wide, narrow }
      }
    }
  } catch {
    // Require explicit replacement before overwriting an unreadable draft.
  }
  return { ...empty, invalid: true }
}

// One write keeps device definitions, references and layout in sync.
export function saveDraft({ original, invalid, ...contents }: Draft): Draft | null {
  if (preference(storageKey) !== original) return null
  if (!validContents(contents)) return null
  const encoded = JSON.stringify(contents)
  return remember(storageKey, encoded) ? { ...contents, original: encoded, invalid: false } : null
}
