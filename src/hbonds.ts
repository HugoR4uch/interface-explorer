import type { HBonds, Trajectory } from './types'

/** Which bonds to draw. Only one kind is shown at a time. */
export type BondKind = 'hbonds' | 'rings' | 'surface'

export const ringColors: Record<number, string> = {
  3: '#c4703f',
  4: '#37b24d',
  5: '#fa3e54',
  6: '#339af0',
  7: '#9b6be0',
  8: '#f0a800',
  9: '#15bdbd',
  10: '#84919b',
}
export const ringSizes = Object.keys(ringColors).map(Number)

export interface BondFilter {
  kind: BondKind
  /** Ring sizes to show. Empty means all. */
  sizes: ReadonlySet<number>
}

export interface Bond {
  donor: number
  hydrogen: number
  acceptor: number
  /** Smallest ring drawn through this bond, in the ring view. */
  ring?: number
}

/**
 * List a frame's bonds. A bond needs both ends visible, and a ring needs every water in it
 * visible, so nothing is left pointing at a hidden atom.
 */
export function selectBonds(
  data: HBonds,
  oxygens: number[],
  waters: ReadonlyMap<number, number>,
  frame: number,
  { kind, sizes }: BondFilter,
  visible: (atom: number) => boolean,
): Bond[] {
  const rings = new Map<string, number>()
  const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`)
  if (kind === 'rings') {
    for (let ring = data.ringStart[frame]; ring < data.ringStart[frame + 1]; ring++) {
      const members = Array.from(
        data.ringMembers.subarray(data.memberStart[ring], data.memberStart[ring + 1]),
        (water) => oxygens[water],
      )
      const size = members.length
      if ((sizes.size && !sizes.has(size)) || !members.every(visible)) continue
      members.forEach((atom, i) => {
        const edge = key(atom, members[(i + 1) % size])
        rings.set(edge, Math.min(size, rings.get(edge) ?? size))
      })
    }
  }
  const bonds: Bond[] = []
  for (let i = data.bondStart[frame]; i < data.bondStart[frame + 1]; i++) {
    const donor = data.donors[i]
    const acceptor = data.acceptors[i]
    if (!visible(donor) || !visible(acceptor)) continue
    const ring = rings.get(key(donor, acceptor))
    if (kind === 'rings' && !ring) continue
    if (kind === 'surface' && waters.has(donor) && waters.has(acceptor)) continue
    bonds.push({ donor, hydrogen: data.hydrogens[i], acceptor, ring })
  }
  return bonds
}

type Point = [number, number, number]

/** Follow a line from a point inside the cell, stopping where it leaves through a side. */
function clip(from: Point, step: Point, start: number[], change: number[]): [Point, Point] {
  let reach = 1
  for (const axis of [0, 1]) {
    const end = start[axis] + change[axis]
    if (end > 1) reach = Math.min(reach, (1 - start[axis]) / change[axis])
    if (end < 0) reach = Math.min(reach, -start[axis] / change[axis])
  }
  reach = Math.max(0, reach)
  return [from, [from[0] + step[0] * reach, from[1] + step[1] * reach, from[2] + step[2] * reach]]
}

/**
 * The line between two wrapped atoms, along the shortest periodic path. A bond that crosses
 * the cell's side becomes two stubs, one from each atom.
 */
export function bondLines(from: Point, to: Point, cell: Trajectory['cell']): [Point, Point][] {
  const [[ax, ay], [bx, by]] = cell
  const area = ax * by - ay * bx
  const fractional = ([x, y]: Point) => [(x * by - y * bx) / area, (y * ax - x * ay) / area]
  const [start, end] = [fractional(from), fractional(to)]
  const jump = [0, 1].map((axis) => Math.round(end[axis] - start[axis]))
  if (!jump[0] && !jump[1]) return [[from, to]]
  const change = [0, 1].map((axis) => end[axis] - start[axis] - jump[axis])
  const step: Point = [
    to[0] - from[0] - jump[0] * ax - jump[1] * bx,
    to[1] - from[1] - jump[0] * ay - jump[1] * by,
    to[2] - from[2],
  ]
  return [
    clip(from, step, start, change),
    clip(to, [-step[0], -step[1], -step[2]], end, change.map((value) => -value)),
  ]
}
