import type { Species, Trajectory } from './types'

/** Selection ID standing for every species below the contact-layer density cutoff. */
export const OTHER_SPECIES = -1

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
    const state = code & (CONTACT - 1)
    const id = colors.has(state) ? state : OTHER_SPECIES
    return {
      kind: 'contact',
      color: colors.get(state) ?? otherColor,
      visible: selected.size === 0 || selected.has(id),
    }
  })
}
