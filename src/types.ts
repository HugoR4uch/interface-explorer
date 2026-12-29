export type View = 'xy' | 'height' | 'orientation'
/** Every tab: the plots, plus the 3D trajectory viewer. */
export type Tab = View | 'visualisation'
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
  /** Replicas were lined up with the top surface layer before pooling. */
  realigned?: boolean
}

/** Element, x, y and depth below the highest atom, in Å, in the P(x, y) frame. */
export type SurfaceAtom = [element: string, x: number, y: number, depth: number]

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
  | { view: 'xy'; data: XYData; surface: SurfaceAtom[] }
  | { view: 'orientation'; data: OrientationData }

export interface InterfaceEntry {
  id: string
  name: string
  file: string
  /** Contact-layer density of all partially bulk waters together, in waters per nm². */
  partiallyBulk?: number
  /** Upper edge of the contact layer, in Å above the surface. */
  contactTop?: number
  /** Starting surface structure, one primitive cell. Absent if P(x, y) is not shown. */
  surface?: SurfaceAtom[]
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

export interface Trajectory {
  id: string
  replica: number
  frames: number
  /** Saved-frame number of the first frame, and the step between frames. */
  firstFrame: number
  frameStep: number
  /** Time between frames. */
  picoseconds: number
  /** Å per integer step in `positions`. */
  resolution: number
  cell: [number, number, number][]
  /** Height of the contact layer's upper edge in each frame, in cell coordinates (Å). */
  contactTop: number[]
  elements: string[]
  /** Atom indices of the water oxygens, and of every hydrogen from the liquid. */
  oxygens: number[]
  hydrogens: number[]
  /** frames × atoms × 3 */
  positions: Int16Array
  /** frames × oxygens: species code, plus 32 in the contact layer; 255 if dissociated. */
  codes: Uint8Array
  /** frames × hydrogens: atom index of the bonded oxygen, or -1. */
  parents: Int16Array
}

/** H bonds and H-bond rings for one trajectory. The `Start` arrays have one extra entry at the end. */
export interface HBonds {
  /** First bond of each frame. */
  bondStart: Uint32Array
  /** Atom indices of each bond's donor O, hydrogen and acceptor O. */
  donors: Int16Array
  hydrogens: Int16Array
  acceptors: Int16Array
  /** First ring of each frame. */
  ringStart: Uint32Array
  /** First member of each ring. */
  memberStart: Uint32Array
  /** Ring members in order, as positions in `Trajectory.oxygens`. */
  ringMembers: Uint8Array
}
