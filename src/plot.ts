import { drawHeatmap, drawHeight, heatmapValues } from './charts'
import type { Draw } from './Chart'
import type { Bundle, Family, HeatmapSource, InterfaceEntry, Manifest, Mode, Tab, View } from './types'

export const views: Record<Tab, { formula: string; tab: string; title: string; population: string }> = {
  xy: {
    formula: 'P(x, y)',
    tab: 'Lateral position',
    title: 'Lateral position',
    population: 'Water oxygen in the saved XY contact window',
  },
  height: {
    formula: 'P(z)',
    tab: 'O / H height',
    title: 'Oxygen and hydrogen height',
    population: 'All intact water · Water-equivalent mass density',
  },
  orientation: {
    formula: 'P(θ, φ)',
    tab: 'Orientation',
    title: 'Water orientation',
    population: 'Interfacial water with valid pitch and roll · Includes partially bulk species',
  },
  visualisation: {
    formula: '3D',
    tab: 'Visualisation',
    title: 'Trajectory',
    population: 'Atoms wrapped into the unit cell',
  },
}

const realignedNote =
  'This surface slides during the simulation, so every frame was lined up with its top layer.'

/** Either something to draw, or a message explaining why there is nothing. */
export type Plot =
  | { draw: Draw; label: string; note: string }
  | { message: string }

export function buildPlot(
  bundle: Bundle,
  { name, contactTop, surface }: InterfaceEntry,
  family: Family,
  palette: Manifest['palette'],
  view: View,
  mode: Mode,
  selected: ReadonlySet<number>,
): Plot {
  const data = bundle[view]
  if (!data) return { message: bundle.errors[view] || 'This distribution is unavailable.' }

  const species = bundle.species.filter(({ id }) => selected.has(id))
  const contributing = species.filter(({ id }) => data.states[id])
  if (view !== 'height' && species.length && !contributing.length) {
    return { message: 'No observations for the selected species in this analysis.' }
  }
  const missing =
    contributing.length < species.length
      ? 'Some selected species have no observations in this analysis.'
      : ''
  const description = species.length && view !== 'height' ? species.map((item) => item.name).join('; ') : 'Total'
  const label = `${name} — ${views[view].title}, ${description}`

  if (view === 'height') {
    const height = bundle.height!
    const edge = contactTop
      ? `Dashed line: top of the contact layer, ${contactTop.toFixed(2)} Å above the surface.`
      : ''
    const curves = contributing.map(({ id, color, dash }) => ({
      field: height.states[id],
      color,
      dash,
    }))
    return {
      draw: (canvas) => drawHeight(canvas, height, curves, family.zMax, contactTop),
      label: [label, ...contributing.map((item) => item.name)].join('; '),
      note: missing || edge,
    }
  }

  const source: HeatmapSource =
    view === 'xy'
      ? { view, data: bundle.xy!, surface: surface ?? [] }
      : { view, data: bundle.orientation! }
  const field = heatmapValues(
    source,
    contributing.map(({ id }) => data.states[id]),
    mode,
    family.xyMax,
  )
  if (!field) return { message: 'No observations for this distribution.' }
  return {
    draw: (canvas) => drawHeatmap(canvas, source, field, palette, mode),
    label: `${label}, ${mode === 'energy' ? 'relative free energy' : 'probability density'}`,
    note: missing || (view === 'xy' && bundle.xy!.realigned ? realignedNote : ''),
  }
}
