import * as $3Dmol from '3dmol'
import type { AtomSpec, GLModel, GLShape, GLViewer } from '3dmol'
import { bondLines, ringColors, selectBonds } from './hbonds'
import type { BondFilter } from './hbonds'
import { frameWindow, Smoother } from './smoothing'
import { dissociatedColor, waterLooks } from './species'
import type { WaterFilter, WaterLook } from './species'
import type { HBonds, Trajectory } from './types'

// Longest O–H bond drawn, in Å. Longer pairs are molecules split by wrapping.
const BOND_MAX = 1.4
const SUBSTRATE_RADIUS: Record<string, number> = { H: 0.3, B: 0.5, C: 0.5, N: 0.5, O: 0.65, F: 0.7 }

const DASH = 0.24
const GAP = 0.17
const bondColor = '#2b9db5'
const faintBondColor = '#b3c9d0'

type Point = [number, number, number]

/** Thin dashed rods, collected into one mesh because there can be hundreds per frame. */
class Dashes {
  private readonly vertices: { x: number; y: number; z: number }[] = []
  private readonly normals: { x: number; y: number; z: number }[] = []
  private readonly faces: number[] = []

  add([x, y, z]: Point, end: Point, radius: number) {
    const [dx, dy, dz] = [end[0] - x, end[1] - y, end[2] - z]
    const length = Math.hypot(dx, dy, dz)
    if (length < 0.05) return
    const along = new $3Dmol.Vector3(dx / length, dy / length, dz / length)
    const other = Math.abs(along.z) < 0.9 ? new $3Dmol.Vector3(0, 0, 1) : new $3Dmol.Vector3(1, 0, 0)
    const side = new $3Dmol.Vector3().crossVectors(along, other).normalize()
    const up = new $3Dmol.Vector3().crossVectors(side, along)
    const corners = [side, up, side.clone().negate(), up.clone().negate()]
    for (let from = 0; from < length; from += DASH + GAP) {
      const first = this.vertices.length
      for (const at of [from, Math.min(length, from + DASH)]) {
        for (const n of corners) {
          this.vertices.push({
            x: x + along.x * at + n.x * radius,
            y: y + along.y * at + n.y * radius,
            z: z + along.z * at + n.z * radius,
          })
          this.normals.push({ x: n.x, y: n.y, z: n.z })
        }
      }
      for (let i = 0; i < 4; i++) {
        const [a, b] = [first + i, first + ((i + 1) % 4)]
        this.faces.push(a, b + 4, b, a, a + 4, b + 4)
      }
    }
  }

  shape(viewer: GLViewer, color: string): GLShape {
    return viewer.addCustom({ vertexArr: this.vertices, normalArr: this.normals, faceArr: this.faces, color })
  }
}

const elementColors = $3Dmol.elementColors.Jmol as Record<string, number>
const hidden = {}

export const elementColor = (element: string) =>
  `#${(elementColors[element] ?? 0x9aa5ab).toString(16).padStart(6, '0')}`

function look(color: string, radius: number, stick: number): AtomSpec['style'] {
  return { sphere: { radius, color }, stick: { radius: stick, color } }
}

/** A 3Dmol scene holding one trajectory. Atoms are updated in place for each frame. */
export class Scene {
  private readonly trajectory: Trajectory
  private readonly viewer: GLViewer
  private readonly model: GLModel
  private readonly atoms: AtomSpec[]
  private readonly substrate: [AtomSpec, AtomSpec['style']][]
  /** Position of each water oxygen in `trajectory.oxygens`, by atom index. */
  private readonly waterOf: Map<number, number>
  private smoother?: Smoother
  private boundary: GLShape[] = []
  private bonds: GLShape[] = []

  constructor(element: HTMLElement, trajectory: Trajectory) {
    this.trajectory = trajectory
    this.viewer = $3Dmol.createViewer(element, { backgroundColor: 'white', antialias: true })
    this.model = this.viewer.addModel()
    this.model.addAtoms(
      trajectory.elements.map((elem, index) => ({ elem, index, serial: index, x: 0, y: 0, z: 0 })),
    )
    this.atoms = this.model.selectedAtoms({})
    this.waterOf = new Map(trajectory.oxygens.map((atom, water) => [atom, water]))
    const liquid = new Set([...trajectory.oxygens, ...trajectory.hydrogens])
    this.substrate = this.atoms.flatMap((atom, index) => {
      if (liquid.has(index)) return []
      const elem = trajectory.elements[index]
      const color = elementColor(elem)
      return [[atom, { sphere: { radius: SUBSTRATE_RADIUS[elem] ?? 1.05, color } }]]
    })
    this.move(0)
    this.drawCell()
    this.resetView()
  }

  /** Place the atoms, averaged over `reach` frames either side. */
  private move(frame: number, reach = 0) {
    if (reach > 0) {
      this.smoother ??= new Smoother(this.trajectory)
      const mean = this.smoother.positions(frame, reach)
      this.atoms.forEach((atom, i) => {
        atom.x = mean[i * 3]
        atom.y = mean[i * 3 + 1]
        atom.z = mean[i * 3 + 2]
      })
      return
    }
    const { positions, resolution } = this.trajectory
    let i = frame * this.atoms.length * 3
    for (const atom of this.atoms) {
      atom.x = positions[i++] * resolution
      atom.y = positions[i++] * resolution
      atom.z = positions[i++] * resolution
    }
  }

  /** A cell corner, from 0 or 1 along each cell vector. */
  private corner(i: number, j: number, k: number) {
    const [x, y, z] = [0, 1, 2].map((axis) =>
      [i, j, k].reduce((sum, n, v) => sum + n * this.trajectory.cell[v][axis], 0),
    )
    return { x, y, z }
  }

  /** Outline the top of the contact layer, which moves with the surface. */
  private drawBoundary(frame: number, reach: number) {
    for (const shape of this.boundary) this.viewer.removeShape(shape)
    const { contactTop, frames } = this.trajectory
    const heights = contactTop.slice(...frameWindow(frame, reach, frames))
    const z = heights.reduce((sum, height) => sum + height, 0) / heights.length
    const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([i, j]) => ({ ...this.corner(i, j, 0), z }))
    this.boundary = corners.map((start, i) =>
      this.viewer.addCylinder({
        start,
        end: corners[(i + 1) % 4],
        radius: 0.05,
        color: '#263740',
        dashed: true,
        dashLength: 0.5,
        gapLength: 0.35,
      }),
    )
  }

  private drawBonds(frame: number, data: HBonds, filter: BondFilter, looks: WaterLook[], showSubstrate: boolean) {
    const { cell, oxygens } = this.trajectory
    const lookOf = (atom: number) => looks[this.waterOf.get(atom) ?? -1]
    const visible = (atom: number) => (this.waterOf.has(atom) ? lookOf(atom).visible : showSubstrate)
    const point = (atom: number): Point => {
      const { x, y, z } = this.atoms[atom]
      return [x!, y!, z!]
    }
    const dashes = new Map<string, Dashes>()
    for (const bond of selectBonds(data, oxygens, this.waterOf, frame, filter, visible)) {
      // Bonds within the bulk stay in the background.
      const faint = !bond.ring && lookOf(bond.donor)?.faint && lookOf(bond.acceptor)?.faint
      const color = bond.ring ? ringColors[bond.ring] : faint ? faintBondColor : bondColor
      if (!dashes.has(color)) dashes.set(color, new Dashes())
      for (const [start, end] of bondLines(point(bond.hydrogen), point(bond.acceptor), cell)) {
        dashes.get(color)!.add(start, end, bond.ring ? 0.12 : faint ? 0.045 : 0.075)
      }
    }
    this.bonds = Array.from(dashes, ([color, mesh]) => mesh.shape(this.viewer, color))
  }

  private drawCell() {
    const corner = this.corner.bind(this)
    for (const a of [0, 1]) {
      for (const b of [0, 1]) {
        const edges = [
          [corner(0, a, b), corner(1, a, b)],
          [corner(a, 0, b), corner(a, 1, b)],
          [corner(a, b, 0), corner(a, b, 1)],
        ]
        for (const [start, end] of edges) this.viewer.addLine({ start, end, color: '#596e77' })
      }
    }
  }

  /** Show a frame, and return the number of waters of each kind in it. */
  show(
    frame: number,
    filter: WaterFilter & { showSubstrate: boolean },
    hbonds?: { data: HBonds; filter: BondFilter },
    reach = 0,
  ) {
    const { oxygens, hydrogens, parents } = this.trajectory
    this.move(frame, reach)
    // Clears every style and marks the model for redrawing.
    this.model.setStyle({}, hidden)
    if (filter.showSubstrate) {
      for (const [atom, style] of this.substrate) atom.style = style
    }

    const looks = waterLooks(this.trajectory, frame, filter)
    const counts = { contact: 0, bulk: 0, dissociated: 0 }
    looks.forEach(({ kind, color, visible }, water) => {
      counts[kind]++
      const atom = this.atoms[oxygens[water]]
      atom.bonds = []
      atom.bondOrder = []
      if (visible) atom.style = look(color ?? elementColor('O'), 0.4, 0.12)
    })

    const start = frame * hydrogens.length
    hydrogens.forEach((index, i) => {
      const atom = this.atoms[index]
      atom.bonds = []
      atom.bondOrder = []
      const parent = parents[start + i]
      const water = this.waterOf.get(parent)
      // A hydrogen on the surface or on nothing has left its water.
      const { color, visible } =
        water === undefined
          ? { color: dissociatedColor, visible: filter.showDissociated }
          : looks[water]
      if (!visible) return
      atom.style = look(color ?? elementColor('H'), 0.24, 0.12)
      if (water === undefined) return
      const oxygen = this.atoms[parent]
      if (Math.hypot(atom.x! - oxygen.x!, atom.y! - oxygen.y!, atom.z! - oxygen.z!) > BOND_MAX) return
      atom.bonds.push(parent)
      atom.bondOrder.push(1)
      oxygen.bonds!.push(index)
      oxygen.bondOrder!.push(1)
    })
    for (const shape of this.bonds) this.viewer.removeShape(shape)
    this.bonds = []
    if (hbonds) this.drawBonds(frame, hbonds.data, hbonds.filter, looks, filter.showSubstrate)
    this.drawBoundary(frame, reach)
    this.viewer.render()
    return counts
  }

  /** Look at the slab from the side, with the water above it. */
  resetView() {
    this.viewer.setView([0, 0, 0, 0, 0, 0, 0, 1])
    this.viewer.zoomTo({ model: this.model })
    this.viewer.rotate(-82, 'x')
    this.viewer.render()
  }

  destroy() {
    this.viewer.destroy()
  }
}
