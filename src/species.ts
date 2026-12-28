import type { Bundle, Species, Trajectory } from './types'

/** Selection ID standing for every species below the contact-layer density cutoff. */
export const OTHER_SPECIES = -1

/** ID of the group that replaces every partially bulk species. */
export const IN_TRANSIT = 100
const inTransitColor = '#e66100'

/** Partially bulk: at least one atom is bulk, but not all three (state 17). */
const isInTransit = (state: number) => state >= 6 && state <= 16

function groupStates<T extends { total: Float32Array; states: Record<string, Float32Array> }>(data: T): T {
  const states: Record<string, Float32Array> = {}
  for (const [code, field] of Object.entries(data.states)) {
    if (!isInTransit(Number(code))) {
      states[code] = field
      continue
    }
    const sum = (states[IN_TRANSIT] ??= new Float32Array(field.length))
    for (let i = 0; i < field.length; i++) sum[i] += field[i]
  }
  return { ...data, states }
}

/** Merge all in-transit species, including those below the density cutoff, into one. */
export function groupInTransit(bundle: Bundle, density: number | undefined): Bundle {
  const species = bundle.species.filter(({ id }) => !isInTransit(id))
  if (density) {
    species.push({ id: IN_TRANSIT, name: 'In transit', density, color: inTransitColor, dash: [] })
    species.sort((a, b) => b.density - a.density)
  }
  return {
    ...bundle,
    species,
    xy: bundle.xy && groupStates(bundle.xy),
    height: bundle.height && groupStates(bundle.height),
    orientation: bundle.orientation && groupStates(bundle.orientation),
  }
}

export const otherColor = '#8b7f73'
export const bulkColor = '#a9c4d3'
export const dissociatedColor = '#e626a6'

const CONTACT = 32
const DISSOCIATED = 255

export interface WaterFilter {
  species: Species[]
  selected: ReadonlySet<number>
  contactOnly: boolean
}

/** How one water is drawn in one frame. */
export interface WaterLook {
  kind: 'contact' | 'bulk' | 'dissociated'
  color: string
  visible: boolean
}

/** Decide how each water in a frame looks, in the order of `trajectory.oxygens`. */
export function waterLooks(
  { codes, oxygens }: Trajectory,
  frame: number,
  { species, selected, contactOnly }: WaterFilter,
): WaterLook[] {
  const colors = new Map(species.map(({ id, color }) => [id, color]))
  const start = frame * oxygens.length
  return Array.from(codes.subarray(start, start + oxygens.length), (code): WaterLook => {
    if (code === DISSOCIATED) return { kind: 'dissociated', color: dissociatedColor, visible: true }
    if (!(code & CONTACT)) return { kind: 'bulk', color: bulkColor, visible: !contactOnly }
    const saved = code & (CONTACT - 1)
    const state = isInTransit(saved) ? IN_TRANSIT : saved
    const id = colors.has(state) ? state : OTHER_SPECIES
    return {
      kind: 'contact',
      color: colors.get(state) ?? otherColor,
      visible: selected.size === 0 || selected.has(id),
    }
  })
}
