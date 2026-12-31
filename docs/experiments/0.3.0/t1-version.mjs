import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// Only the archived T1 comparison (4f6623d) used [] before evaluation.
// The separate checksum test verifies the raw files against this manifest.
const manifest = readFileSync(new URL('core/SHA256SUMS.txt', import.meta.url))
export const archivedT1 = createHash('sha256').update(manifest).digest('hex') ===
  '7c5851edfbd7f5811eee26df003501e0d8238c39bfa27ba9aa8b45ce1180dca3'
