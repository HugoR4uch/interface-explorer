import { elementStyle } from './elements'
import type {
  HeatmapSource,
  HeightData,
  Mode,
  RGB,
  SurfaceAtom,
  Values,
  Vec2,
  XYData,
} from './types'

const ink = '#263740'
const muted = '#596e77'
const line = '#b2c2c6'
const numberFont = '11px "DejaVu Sans", sans-serif'
const labelFont = '13px "DejaVu Sans", sans-serif'

interface Box {
  x: number
  y: number
  w: number
  h: number
}

type Scale = (value: number) => number

/** Values ready to colour: `max` ends the colour scale and `mask` hides anything above it. */
export interface HeatmapField {
  values: Float64Array
  max: number
  mask: number
}

export interface Curve {
  field: Values
  color: string
  dash: number[]
  width?: number
}

function sumFields(fields: Values[], size: number): Float64Array {
  const sum = new Float64Array(size)
  for (const field of fields) {
    for (let i = 0; i < size; i++) sum[i] += field[i]
  }
  return sum
}

function peak(values: Values): number {
  let maximum = 0
  for (const value of values) maximum = Math.max(maximum, value)
  return maximum
}

/** Combine the selected species (or the total, if none) into the displayed quantity. */
export function heatmapValues(
  { view, data }: HeatmapSource,
  selected: Values[],
  mode: Mode,
  xyMax: number,
): HeatmapField | null {
  const [nx, ny] = data.shape
  const values = selected.length ? sumFields(selected, nx * ny) : data.total
  const maximum = peak(values)
  if (!maximum) return null

  if (mode === 'probability') {
    const area =
      view === 'xy'
        ? data.area
        : data.edges.reduce((extent, axis) => extent * (axis.at(-1)! - axis[0]), 1)
    const denominator = (data.samples * area) / (nx * ny)
    return {
      values: Float64Array.from(values, (value) => value / denominator),
      max: peak(data.total) / denominator,
      mask: Infinity,
    }
  }

  const floor = view === 'xy' ? 0 : Math.exp(-10)
  return {
    values: Float64Array.from(
      values,
      (value) => -data.kbt * Math.log(Math.max(floor, value / maximum)),
    ),
    max: view === 'xy' ? xyMax : 5 * data.kbt,
    mask: view === 'xy' ? data.maskAbove : Infinity,
  }
}

function prepare(canvas: HTMLCanvasElement) {
  const { width, height } = canvas.getBoundingClientRect()
  const scale = window.devicePixelRatio || 1
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)
  ctx.font = numberFont
  ctx.lineJoin = 'round'
  return { ctx, width, height }
}

function text(
  ctx: CanvasRenderingContext2D,
  value: string | number,
  x: number,
  y: number,
  align: CanvasTextAlign = 'center',
  color = muted,
) {
  ctx.textAlign = align
  ctx.fillStyle = color
  ctx.fillText(String(value), x, y)
}

function strokeLine(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.stroke()
}

function clipPlot(ctx: CanvasRenderingContext2D, box: Box) {
  ctx.beginPath()
  ctx.rect(box.x, box.y, box.w, box.h)
  ctx.clip()
}

function axes(
  ctx: CanvasRenderingContext2D,
  box: Box,
  xTicks: number[],
  yTicks: number[],
  xLabel: string,
  yLabel: string,
  mapX: Scale,
  mapY: Scale,
) {
  ctx.font = numberFont
  ctx.strokeStyle = line
  ctx.lineWidth = 1
  strokeLine(ctx, box.x, box.y, box.x, box.y + box.h)
  strokeLine(ctx, box.x, box.y + box.h, box.x + box.w, box.y + box.h)
  for (const tick of xTicks) {
    const x = mapX(tick)
    strokeLine(ctx, x, box.y + box.h, x, box.y + box.h + 4)
    text(ctx, tick, x, box.y + box.h + 17)
  }
  for (const tick of yTicks) {
    const y = mapY(tick)
    strokeLine(ctx, box.x - 4, y, box.x, y)
    text(ctx, tick, box.x - 8, y + 4, 'right')
  }
  ctx.font = labelFont
  text(ctx, xLabel, box.x + box.w / 2, box.y + box.h + 36, 'center', ink)
  ctx.save()
  ctx.translate(box.x - 40, box.y + box.h / 2)
  ctx.rotate(-Math.PI / 2)
  text(ctx, yLabel, 0, 0, 'center', ink)
  ctx.restore()
}

function colorIndex(value: number, max: number, reversed: boolean): number {
  const index = Math.round(255 * Math.min(1, Math.max(0, value / max)))
  return reversed ? 255 - index : index
}

/** Paint one pixel per bin; the caller stretches it over the plotted cell. */
function texture([nx, ny]: Vec2, field: HeatmapField, colors: RGB[], reversed: boolean) {
  const bitmap = document.createElement('canvas')
  bitmap.width = nx
  bitmap.height = ny
  const context = bitmap.getContext('2d')!
  const pixels = context.createImageData(nx, ny)
  for (let x = 0; x < nx; x++) {
    for (let y = 0; y < ny; y++) {
      const value = field.values[x * ny + y]
      if (!Number.isFinite(value) || value > field.mask) continue
      const [r, g, b] = colors[colorIndex(value, field.max, reversed)]
      pixels.data.set([r, g, b, 255], 4 * (y * nx + x))
    }
  }
  context.putImageData(pixels, 0, 0)
  return bitmap
}

const cellEdges = [[0, 1], [1, 2], [2, 3], [3, 0]]

/**
 * Trace isolines through bin centres. For periodic maps the last row and column
 * connect to the first, so the same path can be repeated with the primitive cell.
 */
function contours([nx, ny]: Vec2, field: HeatmapField, levels: number[], periodic: boolean): Path2D {
  const path = new Path2D()
  const open = Number(!periodic)
  for (let x = 0; x < nx - open; x++) {
    for (let y = 0; y < ny - open; y++) {
      const nextX = (x + 1) % nx
      const nextY = (y + 1) % ny
      const values = [
        field.values[x * ny + y],
        field.values[nextX * ny + y],
        field.values[nextX * ny + nextY],
        field.values[x * ny + nextY],
      ]
      const min = Math.min(...values)
      const max = Math.max(...values)
      if (min === max || max > field.mask || max < levels[0] || min >= levels.at(-1)!) continue
      const corners = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]]
      for (const level of levels) {
        if (level <= min || level > max) continue
        const crossings: Vec2[] = []
        for (const [i, j] of cellEdges) {
          if (values[i] < level === values[j] < level) continue
          const t = (level - values[i]) / (values[j] - values[i])
          crossings.push([
            (corners[i][0] + t * (corners[j][0] - corners[i][0]) + 0.5) / nx,
            (corners[i][1] + t * (corners[j][1] - corners[i][1]) + 0.5) / ny,
          ])
        }
        // Resolve saddles using the value at the centre of the square.
        const centre = values.reduce((sum, value) => sum + value, 0) / 4
        if (crossings.length === 4 && centre < level !== values[0] < level) {
          crossings.push(crossings.shift()!)
        }
        for (let i = 0; i < crossings.length; i += 2) {
          path.moveTo(...crossings[i])
          path.lineTo(...crossings[i + 1])
        }
      }
    }
  }
  return path
}

function colorbar(
  ctx: CanvasRenderingContext2D,
  box: Box,
  colors: RGB[],
  field: HeatmapField,
  mode: Mode,
  isXY: boolean,
  kbt: number,
  reversed: boolean,
) {
  const x = box.x + box.w + 19
  const gradient = ctx.createLinearGradient(x, box.y + box.h, x, box.y)
  for (let i = 0; i <= 255; i++) {
    gradient.addColorStop(i / 255, `rgb(${colors[reversed ? 255 - i : i].join(',')})`)
  }
  ctx.fillStyle = gradient
  ctx.fillRect(x, box.y, 10, box.h)
  const ticks =
    mode === 'energy' && !isXY
      ? Array.from({ length: 6 }, (_, i) => i * kbt)
      : Array.from({ length: 5 }, (_, i) => (i * field.max) / 4)
  ctx.font = numberFont
  ctx.strokeStyle = line
  ctx.lineWidth = 1
  for (const tick of ticks) {
    const y = box.y + box.h * (1 - tick / field.max)
    strokeLine(ctx, x + 10, y, x + 14, y)
    const label =
      mode === 'energy' ? Number(tick.toFixed(isXY ? 0 : 1)) : Number(tick.toPrecision(2))
    text(ctx, label, x + 17, y + 4, 'left')
  }
  const label = mode === 'energy' ? 'ΔF (meV)' : isXY ? 'P (Å⁻²)' : 'P (deg⁻²)'
  text(ctx, label, x, box.y - 12, 'left', ink)
}

/** Cell outlines and rings on the topmost atoms, shared by the map and the surface. */
function drawRegistry(
  ctx: CanvasRenderingContext2D,
  xy: XYData,
  matrices: DOMMatrix[],
  mapX: Scale,
  mapY: Scale,
  cellColor: string,
  ringColor: string,
) {
  const cell = new Path2D()
  cell.rect(0, 0, 1, 1)
  const outlines = new Path2D()
  for (const matrix of matrices) outlines.addPath(cell, matrix)
  ctx.strokeStyle = cellColor
  ctx.lineWidth = 0.6
  ctx.stroke(outlines)
  ctx.strokeStyle = ringColor
  for (const [sx, sy] of xy.shifts) {
    for (const [x, y] of xy.registry) {
      ctx.beginPath()
      ctx.arc(mapX(x + sx), mapY(y + sy), 2.2, 0, 2 * Math.PI)
      ctx.stroke()
    }
  }
}

// Drawn atom size relative to the covalent radius, as in the project's surface maps.
const ATOM_SCALE = 0.78
// Atoms this close to the top, in Å, are drawn at full strength. Deeper ones fade.
const TOP_LAYER = 0.35
const FADE_LENGTH = 1.7
const FAINTEST = 0.16

function blend([r, g, b]: RGB, target: number, amount: number): string {
  const mix = (value: number) => Math.round(value + (target - value) * amount)
  return `rgb(${mix(r)},${mix(g)},${mix(b)})`
}

/** Draw the surface from above, with deeper layers fading into the background. */
function drawSurface(
  ctx: CanvasRenderingContext2D,
  box: Box,
  xy: XYData,
  surface: SurfaceAtom[],
  matrices: DOMMatrix[],
  mapX: Scale,
  mapY: Scale,
  scale: number,
) {
  const [u, v] = xy.axes
  const atoms = surface.flatMap(([element, x, y, depth]) => {
    const style = elementStyle(element)
    const radius = ATOM_SCALE * style.radius
    const copies = []
    // Include atoms centred outside the plot that still reach into it.
    const reach = xy.limit + radius
    for (let i = -6; i <= 6; i++) {
      for (let j = -6; j <= 6; j++) {
        const cx = x + i * u[0] + j * v[0]
        const cy = y + i * u[1] + j * v[1]
        if (Math.abs(cx) > reach || Math.abs(cy) > reach) continue
        copies.push({ x: cx, y: cy, depth, radius, color: style.color })
      }
    }
    return copies
  })
  // Deepest first; within a layer, large atoms first so small ones stay visible.
  const layer = (depth: number) => Math.round(depth / 0.3)
  atoms.sort((a, b) => layer(b.depth) - layer(a.depth) || b.radius - a.radius)

  ctx.save()
  clipPlot(ctx, box)
  ctx.fillStyle = '#fbfcfc'
  ctx.fillRect(box.x, box.y, box.w, box.h)
  for (const { x, y, depth, radius, color } of atoms) {
    const strength = Math.max(FAINTEST, Math.exp(-Math.max(0, depth - TOP_LAYER) / FADE_LENGTH))
    const cx = mapX(x)
    const cy = mapY(y)
    const r = radius * scale
    // Blend towards white rather than using opacity, so covered atoms do not show through.
    const fade = (rgb: RGB, target: number, amount: number): string => {
      const shaded = rgb.map((value) => value + (target - value) * amount) as RGB
      return blend(shaded, 251, 1 - strength)
    }
    const shading = ctx.createRadialGradient(cx - 0.35 * r, cy - 0.4 * r, 0.05 * r, cx, cy, r)
    shading.addColorStop(0, fade(color, 255, 0.6))
    shading.addColorStop(0.45, fade(color, 255, 0.08))
    shading.addColorStop(1, fade(color, 0, 0.2))
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, 2 * Math.PI)
    ctx.fillStyle = shading
    ctx.fill()
    ctx.strokeStyle = fade(color, 0, 0.55)
    ctx.lineWidth = 0.8
    ctx.stroke()
  }
  drawRegistry(ctx, xy, matrices, mapX, mapY, '#26374070', '#263740')
  ctx.restore()

  // Element key, from the top layer down.
  ctx.font = numberFont
  let x = box.x + box.w
  for (const element of [...new Set(surface.map(([name]) => name))].reverse()) {
    text(ctx, element, x, box.y - 12, 'right', ink)
    x -= ctx.measureText(element).width + 10
    ctx.beginPath()
    ctx.arc(x, box.y - 16, 4, 0, 2 * Math.PI)
    ctx.fillStyle = blend(elementStyle(element).color, 255, 0.05)
    ctx.fill()
    ctx.strokeStyle = muted
    ctx.lineWidth = 0.8
    ctx.stroke()
    x -= 13
  }
  text(ctx, 'Surface', box.x, box.y - 12, 'left', ink)
}

/**
 * Where a heatmap sits in its canvas. The surface goes beside the map, or below it
 * when the canvas is taller than wide.
 */
export function heatmapBox(width: number, height: number, view: 'xy' | 'orientation', surface = false) {
  const aspect = view === 'xy' ? 1 : 1.65
  const stack = surface && height > width
  const beside = surface && !stack
  const w = beside
    ? Math.min((width - 200) / 2, height - 72)
    : Math.min(width - 136, ((stack ? height / 2 : height) - 72) * aspect)
  const h = w / aspect
  return {
    x: beside ? (width - 2 * w - 200) / 2 + 54 : (width - w) / 2 - 14,
    y: ((stack ? height / 2 : height) - h) / 2 - 7,
    w,
    h,
    stack,
  }
}

export function drawHeatmap(
  canvas: HTMLCanvasElement,
  source: HeatmapSource,
  field: HeatmapField,
  colors: RGB[],
  mode: Mode,
) {
  const { ctx, width, height } = prepare(canvas)
  const { shape, kbt } = source.data
  const xy = source.view === 'xy' ? source.data : null
  const surface = source.view === 'xy' && source.surface.length ? source.surface : null
  const isXY = xy !== null
  const { stack, ...box } = heatmapBox(width, height, source.view, surface !== null)
  const { w, h } = box
  const [xmin, xmax] = xy ? [-xy.limit, xy.limit] : [0, 180]
  const [ymin, ymax] = xy ? [-xy.limit, xy.limit] : [0, 90]
  const scaleX = w / (xmax - xmin)
  const scaleY = -h / (ymax - ymin)
  const [u, v] = xy ? xy.axes : [[180, 0], [0, 90]]
  const shifts = xy ? xy.shifts : [[0, 0]]
  const place = (area: Box) => {
    const mapX: Scale = (value) => area.x + (value - xmin) * scaleX
    const mapY: Scale = (value) => area.y + h + (value - ymin) * scaleY
    // Each matrix maps the unit cell onto one periodic image in the plot.
    const matrices = shifts.map(
      ([sx, sy]) =>
        new DOMMatrix([
          u[0] * scaleX, u[1] * scaleY, v[0] * scaleX, v[1] * scaleY, mapX(sx), mapY(sy),
        ]),
    )
    return { mapX, mapY, matrices }
  }
  const { mapX, mapY, matrices } = place(box)
  const reversed = mode === 'energy' && !isXY
  const bitmap = texture(shape, field, colors, reversed)

  ctx.save()
  clipPlot(ctx, box)
  ctx.fillStyle = '#fff'
  ctx.fillRect(box.x, box.y, w, h)
  ctx.imageSmoothingEnabled = false
  for (const { a, b, c, d, e, f } of matrices) {
    ctx.save()
    ctx.transform(a, b, c, d, e, f)
    ctx.drawImage(bitmap, 0, 0, 1, 1)
    ctx.restore()
  }

  if (mode === 'energy') {
    const top = isXY ? Math.min(field.max, field.mask) : field.max
    const count = Math.floor((top + 0.5 * kbt) / kbt)
    const levels = Array.from({ length: count }, (_, i) => kbt * (i + 1))
    const paths = new Path2D()
    const tile = contours(shape, field, levels, isXY)
    for (const matrix of matrices) paths.addPath(tile, matrix)
    ctx.strokeStyle = '#ffffffa8'
    ctx.lineWidth = 0.7
    ctx.stroke(paths)
  }

  if (xy) {
    drawRegistry(ctx, xy, matrices, mapX, mapY, '#ffffff55', '#ffffffb0')
  } else {
    ctx.strokeStyle = '#ffffffd9'
    ctx.lineWidth = 0.9
    ctx.setLineDash([4, 3])
    strokeLine(ctx, mapX(90), box.y, mapX(90), box.y + h)
    strokeLine(ctx, box.x, mapY(45), box.x + w, mapY(45))
    ctx.setLineDash([])
    ctx.shadowColor = '#000b'
    ctx.shadowBlur = 3
    ctx.font = numberFont
    const regions = [
      { pitch: 45, roll: 22.5, label: '0-leg' },
      { pitch: 135, roll: 22.5, label: '2-leg' },
      { pitch: 45, roll: 67.5, label: 'H-up' },
      { pitch: 135, roll: 67.5, label: 'H-down' },
    ]
    for (const { pitch, roll, label } of regions) {
      text(ctx, label, mapX(pitch), mapY(roll) + 4, 'center', '#fff')
    }
  }
  ctx.restore()

  const xTicks = xy ? [-xy.limit, 0, xy.limit] : [0, 90, 180]
  const yTicks = xy ? [-xy.limit, 0, xy.limit] : [0, 45, 90]
  const xLabel = xy ? 'x (Å)' : 'Pitch θ (°)'
  const yLabel = xy ? 'y (Å)' : 'Roll φ (°)'
  axes(ctx, box, xTicks, yTicks, xLabel, yLabel, mapX, mapY)
  colorbar(ctx, box, colors, field, mode, isXY, kbt, reversed)

  if (xy && surface) {
    const panel = stack ? { ...box, y: box.y + height / 2 } : { ...box, x: box.x + w + 136 }
    const view = place(panel)
    drawSurface(ctx, panel, xy, surface, view.matrices, view.mapX, view.mapY, scaleX)
    axes(ctx, panel, xTicks, yTicks, xLabel, yLabel, view.mapX, view.mapY)
  }
}

export function drawHeight(
  canvas: HTMLCanvasElement,
  data: HeightData,
  selected: Curve[],
  yMax: number,
  contactTop: number | undefined,
) {
  const { ctx, width, height } = prepare(canvas)
  const stack = width < 490
  const w = stack ? width - 77 : (width - 153) / 2
  const h = stack ? (height - 146) / 2 : height - 88
  const xTicks = [0, 1, 2, 3, 4, 5, 6]
  const step = yMax <= 3.5 ? 0.5 : yMax <= 7 ? 1 : 2
  const yTicks = Array.from({ length: Math.floor(yMax / step) + 1 }, (_, i) => i * step)
  const size = data.z.length
  // The total always stays behind the species contributions.
  const curves: Curve[] = [{ field: data.total, color: ink, dash: [], width: 2.5 }, ...selected]

  for (const [atom, element] of ['O', 'H'].entries()) {
    const box = {
      x: 59 + (stack ? 0 : atom * (w + 74)),
      y: 27 + (stack ? atom * (h + 73) : 0),
      w,
      h,
    }
    const mapX: Scale = (z) => box.x + (w * z) / 6
    const mapY: Scale = (density) => box.y + h * (1 - density / yMax)
    ctx.strokeStyle = '#dae3e6'
    ctx.lineWidth = 0.8
    for (const z of xTicks) strokeLine(ctx, mapX(z), box.y, mapX(z), box.y + h)
    for (const density of yTicks) {
      strokeLine(ctx, box.x, mapY(density), box.x + w, mapY(density))
    }
    if (contactTop !== undefined) {
      ctx.strokeStyle = muted
      ctx.lineWidth = 1.2
      ctx.setLineDash([5, 4])
      strokeLine(ctx, mapX(contactTop), box.y, mapX(contactTop), box.y + h)
      ctx.setLineDash([])
    }
    ctx.save()
    clipPlot(ctx, box)
    for (const curve of curves) {
      ctx.strokeStyle = curve.color
      ctx.lineWidth = curve.width ?? 1.8
      ctx.setLineDash(curve.dash)
      ctx.beginPath()
      for (const [i, z] of data.z.entries()) {
        ctx.lineTo(mapX(z), mapY(curve.field[atom * size + i]))
      }
      ctx.stroke()
    }
    ctx.restore()
    ctx.font = '600 14px "DejaVu Sans", sans-serif'
    text(ctx, element, box.x + w / 2, box.y - 9, 'center', ink)
    axes(ctx, box, xTicks, yTicks, 'z above surface (Å)', 'g cm⁻³', mapX, mapY)
  }
}
