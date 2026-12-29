import type { Vec2 } from './types'

export type Vec3 = [number, number, number]

/** A water's orientation, as unit vectors. The surface normal is +z. */
export interface Pose {
  /** From O towards the midpoint of the two hydrogens. */
  bisector: Vec3
  /** From one hydrogen to the other, perpendicular to the bisector. */
  hh: Vec3
}

const RADIANS = Math.PI / 180
// Roll is undefined when the bisector is exactly along the normal.
const POLE = 0.5

export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
/** a·i + b·j */
export const mix = (a: Vec3, i: number, b: Vec3, j: number): Vec3 => [
  a[0] * i + b[0] * j,
  a[1] * i + b[1] * j,
  a[2] * i + b[2] * j,
]
const unit = (a: Vec3): Vec3 => mix(a, 1 / Math.hypot(...a), a, 0)
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** The horizontal direction that roll is measured from: normal × bisector. */
export function rollAxis({ bisector: [x, y] }: Pose): Vec3 {
  return Math.hypot(x, y) < 1e-6 ? [0, 1, 0] : unit([-y, x, 0])
}

/** Pitch θ and folded roll φ in degrees, defined as in the saved analysis. */
export function poseAngles(pose: Pose): Vec2 {
  const pitch = Math.acos(clamp(pose.bisector[2], -1, 1))
  const roll = Math.acos(clamp(Math.abs(dot(rollAxis(pose), pose.hh)), 0, 1))
  return [pitch / RADIANS, roll / RADIANS]
}

/** Build a pose from pitch, roll and the direction the bisector leans in, in degrees. */
export function poseFrom(pitch: number, roll: number, azimuth = 0): Pose {
  const [t, p, a] = [clamp(pitch, POLE, 180 - POLE), roll, azimuth].map((angle) => angle * RADIANS)
  const bisector: Vec3 = [Math.sin(t) * Math.cos(a), Math.sin(t) * Math.sin(a), Math.cos(t)]
  const axis: Vec3 = [-Math.sin(a), Math.cos(a), 0]
  return { bisector, hh: mix(axis, Math.cos(p), cross(bisector, axis), Math.sin(p)) }
}

/** Turn a pose by the rotation that carries unit vector `from` onto `to`. */
export function turn(pose: Pose, from: Vec3, to: Vec3): Pose {
  const axis = cross(from, to)
  const cos = dot(from, to)
  if (cos < -0.999) return pose
  const apply = (v: Vec3): Vec3 =>
    mix(mix(v, cos, cross(axis, v), 1), 1, axis, dot(axis, v) / (1 + cos))
  const bisector = unit(apply(pose.bisector))
  const hh = apply(pose.hh)
  // Remove rounding drift, so the two stay perpendicular.
  return { bisector, hh: unit(mix(hh, 1, bisector, -dot(hh, bisector))) }
}

/** Return the poses between `start` and the given angles, for `progress` from 0 to 1. */
export function poseTween(start: Pose, pitch: number, roll: number): (progress: number) => Pose {
  const [pitch0] = poseAngles(start)
  const axis = rollAxis(start)
  const azimuth0 = Math.atan2(-axis[0], axis[1]) / RADIANS
  // The hydrogens are identical, so flipping H–H gives the same water.
  const cos = dot(start.hh, axis)
  const sin = dot(start.hh, cross(start.bisector, axis)) * (cos < 0 ? -1 : 1)
  const roll0 = Math.atan2(sin, Math.abs(cos)) / RADIANS
  const target = roll0 < 0 ? -roll : roll
  return (progress) =>
    poseFrom(
      pitch0 + (pitch - pitch0) * progress,
      roll0 + (target - roll0) * progress,
      azimuth0 * (1 - progress),
    )
}
