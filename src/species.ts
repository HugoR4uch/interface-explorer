import type { Bundle, Species, Trajectory } from './types'

/** Selection ID standing for every species below the contact-layer density cutoff. */
export const OTHER_SPECIES = -1

/** ID of the group that replaces every partially bulk species. */
export const PARTIALLY_BULK = 100
const partiallyBulkColor = '#e66100'

/** Name only the atoms that are bound to the surface. */
const contactNames: Record<number, string> = {
  0: 'Unbound',
  1: '1 H bound',
  2: '2 H bound',
  3: 'O bound',
  4: 'O bound, 1 H bound',
  5: 'O bound, 2 H bound',
}

/** At least one atom is bulk, but not all three (state 17). */
const isPartiallyBulk = (state: number) => state >= 6 && state <= 16

function groupStates<T extends { total: Float32Array; states: Record<string, Float32Array> }>(data: T): T {
  const states: Record<string, Float32Array> = {}
  for (const [code, field] of Object.entries(data.states)) {
    if (!isPartiallyBulk(Number(code))) {
      states[code] = field
      continue
    }
    const sum = (states[PARTIALLY_BULK] ??= new Float32Array(field.length))
    for (let i = 0; i < field.length; i++) sum[i] += field[i]
  }
  return { ...data, states }
}

/** Name the species, and merge all partially bulk ones, including any below the density cutoff. */
export function prepareSpecies(bundle: Bundle, density: number | undefined): Bundle {
  const species = bundle.species
    .filter(({ id }) => !isPartiallyBulk(id))
    .map((item) => ({ ...item, name: contactNames[item.id] ?? item.name }))
  if (density) {
    species.push({ id: PARTIALLY_BULK, name: 'Partially bulk', density, color: partiallyBulkColor, dash: [] })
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
  showDissociated: boolean
  /** Colour intact waters by element instead of species. */
  byElement: boolean
}

/** How one water is drawn in one frame. */
export interface WaterLook {
  kind: 'contact' | 'bulk' | 'dissociated'
  /** Missing if each atom takes its element's colour. */
  color?: string
  visible: boolean
  /** Fully bulk water, whose H bonds are drawn lighter. */
  faint: boolean
}

/** Decide how each water in a frame looks, in the order of `trajectory.oxygens`. */
export function waterLooks(
  { codes, oxygens }: Trajectory,
  frame: number,
  { species, selected, contactOnly, showDissociated, byElement }: WaterFilter,
): WaterLook[] {
  const colors = new Map(species.map(({ id, color }) => [id, color]))
  const start = frame * oxygens.length
  return Array.from(codes.subarray(start, start + oxygens.length), (code): WaterLook => {
    if (code === DISSOCIATED) return { kind: 'dissociated', color: dissociatedColor, visible: showDissociated, faint: false }
    const saved = code & (CONTACT - 1)
    const state = isPartiallyBulk(saved) ? PARTIALLY_BULK : saved
    const contact = (code & CONTACT) !== 0
    // Partially bulk water keeps its colour on both sides of the contact-layer edge.
    if (!contact && state !== PARTIALLY_BULK) {
      return { kind: 'bulk', color: byElement ? undefined : bulkColor, visible: !contactOnly, faint: true }
    }
    const id = colors.has(state) ? state : OTHER_SPECIES
    return {
      kind: contact ? 'contact' : 'bulk',
      color: byElement ? undefined : (colors.get(state) ?? otherColor),
      visible: (contact || !contactOnly) && (selected.size === 0 || selected.has(id)),
      faint: false,
    }
  })
}

/** Whether any water is dissociated in any frame. */
export const hasDissociation = ({ codes }: Trajectory) => codes.includes(DISSOCIATED)
