import type { Trajectory } from './types'

/** Averages atom positions over a window of frames, following atoms across the cell's sides. */
export class Smoother {
  private readonly trajectory: Trajectory
  /** Running totals of the unwrapped coordinates, with a row of zeros first. */
  private readonly totals: Float64Array

  constructor(trajectory: Trajectory) {
    this.trajectory = trajectory
    const { positions, resolution, frames, elements, cell } = trajectory
    const [[ax, ay], [bx, by]] = cell
    const area = ax * by - ay * bx
    const size = elements.length * 3
    const totals = new Float64Array((frames + 1) * size)
    const last = new Float64Array(size)
    for (let frame = 0; frame < frames; frame++) {
      const row = frame * size
      for (let i = 0; i < size; i += 3) {
        let x = positions[row + i] * resolution
        let y = positions[row + i + 1] * resolution
        if (frame > 0) {
          // Atoms move far less than half a cell between frames, so a bigger jump is a wrap.
          const dx = x - last[i]
          const dy = y - last[i + 1]
          const u = Math.round((dx * by - dy * bx) / area)
          const v = Math.round((dy * ax - dx * ay) / area)
          x -= u * ax + v * bx
          y -= u * ay + v * by
        }
        last[i] = x
        last[i + 1] = y
        last[i + 2] = positions[row + i + 2] * resolution
      }
      for (let i = 0; i < size; i++) totals[row + size + i] = totals[row + i] + last[i]
    }
    this.totals = totals
  }

  /** Mean positions within `reach` frames either side of `frame`, wrapped into the cell. */
  positions(frame: number, reach: number): Float64Array {
    const { frames, elements, cell } = this.trajectory
    const [[ax, ay], [bx, by]] = cell
    const area = ax * by - ay * bx
    const size = elements.length * 3
    const [first, end] = frameWindow(frame, reach, frames)
    const mean = new Float64Array(size)
    for (let i = 0; i < size; i++) {
      mean[i] = (this.totals[end * size + i] - this.totals[first * size + i]) / (end - first)
    }
    for (let i = 0; i < size; i += 3) {
      const [x, y] = [mean[i], mean[i + 1]]
      const u = Math.floor((x * by - y * bx) / area)
      const v = Math.floor((y * ax - x * ay) / area)
      mean[i] = x - u * ax - v * bx
      mean[i + 1] = y - u * ay - v * by
    }
    return mean
  }
}

/** First frame of a centred window, and the one after its last. It is cut short at the ends. */
export function frameWindow(frame: number, reach: number, frames: number): [number, number] {
  return [Math.max(0, frame - reach), Math.min(frames, frame + reach + 1)]
}
