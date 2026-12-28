export type View = 'xy' | 'height' | 'orientation'
export type Mode = 'energy' | 'probability'
export type Vec2 = [number, number]
export type RGB = [number, number, number]
export type Values = Float32Array | Float64Array

export interface Species {
  id: number
  name: string
  /** Contact-layer density in waters per nm². */
  density: number
  color: string
  dash: number[]
}

/** `Field` is a base64 string in the data files and a Float32Array once decoded. */
interface Distribution<Field> {
  total: Field
  states: Record<string, Field>
}

interface Heatmap<Field> extends Distribution<Field> {
  shape: Vec2
  edges: [number[], number[]]
  samples: number
  /** Thermal energy in meV. */
  kbt: number
}

interface XY<Field> extends Heatmap<Field> {
  axes: [Vec2, Vec2]
  registry: Vec2[]
  shifts: Vec2[]
  area: number
  limit: number
  maskAbove: number
  contactBounds: Vec2
  source: string
}

interface Height<Field> extends Distribution<Field> {
  z: number[]
}

export interface Bundle<Field = Float32Array> {
  id: string
  species: Species[]
  errors: Partial<Record<View, string>>
  source?: string
  replicas?: string[]
  xy?: XY<Field>
  height?: Height<Field>
  orientation?: Heatmap<Field>
}

export type XYData = XY<Float32Array>
export type HeightData = Height<Float32Array>
export type OrientationData = Heatmap<Float32Array>

/** Heatmap data tagged with its geometry. */
export type HeatmapSource =
  | { view: 'xy'; data: XYData }
  | { view: 'orientation'; data: OrientationData }

export interface InterfaceEntry {
  id: string
  name: string
  file: string
}

export interface Family {
  id: string
  name: string
  interfaces: InterfaceEntry[]
  /** Shared colour-scale maximum for lateral free energy, in meV. */
  xyMax: number
  /** Shared height-profile maximum, in g cm⁻³. */
  zMax: number
}

export interface Manifest {
  version: number
  cutoff: number
  palette: RGB[]
  families: Family[]
}
