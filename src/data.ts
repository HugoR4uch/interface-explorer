import { prepareSpecies } from './species'
import type { Bundle, HBonds, InterfaceEntry, Manifest, Trajectory } from './types'

const CACHE_SIZE = 4
const cache = new Map<string, Bundle>()

async function getJSON(filename: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(`${import.meta.env.BASE_URL}data/${filename}`, { signal })
  if (!response.ok) throw new Error(`Data request failed (HTTP ${response.status})`)
  const buffer = await response.arrayBuffer()
  // Some servers (including Vite's) label .gz files with Content-Encoding, so the
  // browser has already inflated them. Check the gzip magic bytes, not the filename.
  const [first, second] = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength))
  if (first !== 0x1f || second !== 0x8b) return JSON.parse(new TextDecoder().decode(buffer))
  const body = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(body).json()
}

function decodeBase64(encoded: string) {
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Decode a base64 string of little-endian float32 values. */
function unpack(encoded: string): Float32Array {
  const bytes = decodeBase64(encoded)
  const source = new DataView(bytes.buffer)
  const values = new Float32Array(bytes.length / 4)
  for (let i = 0; i < values.length; i++) values[i] = source.getFloat32(i * 4, true)
  return values
}

function decode<T extends { total: string; states: Record<string, string> }>(data: T) {
  return {
    ...data,
    total: unpack(data.total),
    states: Object.fromEntries(
      Object.entries(data.states).map(([code, field]) => [code, unpack(field)]),
    ),
  }
}

export async function loadManifest(signal: AbortSignal): Promise<Manifest> {
  const manifest = (await getJSON('manifest.json', signal)) as Manifest
  if (manifest.version !== 1) throw new Error('Unsupported interface catalog version')
  return manifest
}

export async function loadBundle(entry: InterfaceEntry, signal: AbortSignal): Promise<Bundle> {
  let bundle = cache.get(entry.id)
  if (!bundle) {
    const raw = (await getJSON(entry.file, signal)) as Bundle<string>
    if (raw.id !== entry.id) throw new Error('Interface bundle ID does not match the catalog')
    const decoded = {
      ...raw,
      xy: raw.xy && decode(raw.xy),
      height: raw.height && decode(raw.height),
      orientation: raw.orientation && decode(raw.orientation),
    }
    bundle = prepareSpecies(decoded, entry.partiallyBulk)
  }
  // Re-insert so the map stays ordered from least to most recently used.
  cache.delete(entry.id)
  cache.set(entry.id, bundle)
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!)
  return bundle
}

/** Undo the frame-to-frame differences. Typed arrays wrap on overflow, as the exporter did. */
function accumulate<T extends Int16Array | Uint8Array>(values: T, frames: number): T {
  const size = values.length / frames
  for (let i = size; i < values.length; i++) values[i] += values[i - size]
  return values
}

const int16 = (encoded: string) => new Int16Array(decodeBase64(encoded).buffer)

// The simulations saved every fifth 1 fs step.
const SAVED_FRAME_PS = 0.005

type PackedTrajectory = Omit<Trajectory, 'positions' | 'codes' | 'parents'> &
  Record<'positions' | 'codes' | 'parents', string>

let recent: Trajectory | undefined

/** Load an interface's trajectory, or null if none has been exported. */
export async function loadTrajectory(id: string, signal: AbortSignal): Promise<Trajectory | null> {
  if (recent?.id === id) return recent
  let index: Record<string, string>
  try {
    index = (await getJSON('trajectories/index.json', signal)) as Record<string, string>
  } catch (error) {
    // Trajectories are optional, so a copy of the site without any is not an error.
    if (signal.aborted) throw error
    return null
  }
  if (!index[id]) return null
  const raw = (await getJSON(`trajectories/${index[id]}`, signal)) as PackedTrajectory
  if (raw.id !== id) throw new Error('Trajectory ID does not match the index')
  recent = {
    ...raw,
    // Replaces the value in the files, which is 20 times too long.
    picoseconds: raw.frameStep * SAVED_FRAME_PS,
    positions: accumulate(int16(raw.positions), raw.frames),
    codes: accumulate(decodeBase64(raw.codes), raw.frames),
    parents: accumulate(int16(raw.parents), raw.frames),
  }
  return recent
}

export interface HBondEntry {
  file: string
  /** Whether water bonds to this surface in any frame. */
  surface: boolean
}

/** Find an interface's H-bond file, or null if none has been exported. */
export async function findHBonds(id: string, signal: AbortSignal): Promise<HBondEntry | null> {
  const index = (await getJSON('hbonds/index.json', signal)) as Record<string, HBondEntry>
  return index[id] ?? null
}

/** Turn a list of counts into the position where each group starts. */
function starts(counts: ArrayLike<number>): Uint32Array {
  const result = new Uint32Array(counts.length + 1)
  for (let i = 0; i < counts.length; i++) result[i + 1] = result[i] + counts[i]
  return result
}

interface PackedHBonds {
  id: string
  atoms: number
  bondCounts: number[]
  donors: string
  hydrogens: string
  acceptors: string
  ringCounts: number[]
  ringSizes: string
  ringMembers: string
}

export async function loadHBonds(
  { file }: HBondEntry,
  { id, elements, frames }: Trajectory,
  signal: AbortSignal,
): Promise<HBonds> {
  const raw = (await getJSON(`hbonds/${file}`, signal)) as PackedHBonds
  if (raw.id !== id || raw.atoms !== elements.length || raw.bondCounts.length !== frames) {
    throw new Error('H bonds do not match the trajectory')
  }
  // Donors are stored as differences, and hydrogens relative to their donor.
  const donors = int16(raw.donors)
  const hydrogens = int16(raw.hydrogens)
  for (let i = 1; i < donors.length; i++) donors[i] += donors[i - 1]
  for (let i = 0; i < donors.length; i++) hydrogens[i] += donors[i]
  return {
    bondStart: starts(raw.bondCounts),
    donors,
    hydrogens,
    acceptors: int16(raw.acceptors),
    ringStart: starts(raw.ringCounts),
    memberStart: starts(decodeBase64(raw.ringSizes)),
    ringMembers: decodeBase64(raw.ringMembers),
  }
}
