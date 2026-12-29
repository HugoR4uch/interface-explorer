import { useRef } from 'react'
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react'
import { cross, dot, mix, poseAngles, poseFrom, rollAxis, turn } from './orientation'
import type { Pose, Vec3 } from './orientation'
import type { Vec2 } from './types'

const WIDTH = 320
const HEIGHT = 296
const CENTER: Vec2 = [160, 132]
const SCALE = 74 // Pixels per Å
const GRAB_RADIUS = 105 // Dragging outside this circle spins the water in the screen plane

const HALF_ANGLE = (104.5 / 2) * (Math.PI / 180)
const OH = 0.96
const O_RADIUS = 0.36
const H_RADIUS = 0.24
const SURFACE = -1.45

// The camera looks slightly down on the surface, and from one side.
const [A, E] = [35, 18].map((angle) => (angle * Math.PI) / 180)
const right: Vec3 = [Math.cos(A), Math.sin(A), 0]
const up: Vec3 = [-Math.sin(A) * Math.sin(E), Math.cos(A) * Math.sin(E), Math.cos(E)]
const toCamera = cross(right, up)
const normal: Vec3 = [0, 0, 1]

const project = (p: Vec3): Vec2 => [
  CENTER[0] + SCALE * dot(p, right),
  CENTER[1] - SCALE * dot(p, up),
]
const path = (points: Vec3[]) =>
  'M' + points.map((p) => project(p).map((value) => value.toFixed(1)).join(' ')).join('L')
const scaled = (v: Vec3, length: number) => mix(v, length, v, 0)

/** Points from `from` to `to`, two unit vectors, on a circle around `center`. */
function arc(center: Vec3, from: Vec3, to: Vec3, radius: number): Vec3[] {
  const angle = Math.acos(Math.min(1, Math.max(-1, dot(from, to))))
  const side = mix(to, 1, from, -Math.cos(angle))
  const length = Math.hypot(...side) || 1
  return Array.from({ length: 25 }, (_, i) => {
    const t = (angle * i) / 24
    const direction = mix(from, Math.cos(t), side, Math.sin(t) / length)
    return mix(center, 1, direction, radius)
  })
}

const planeLines = [-1.5, -0.75, 0, 0.75, 1.5].flatMap((k): Vec3[][] => [
  [[k, -1.5, SURFACE], [k, 1.5, SURFACE]],
  [[-1.5, k, SURFACE], [1.5, k, SURFACE]],
])
const planeEdge: Vec3[] = [
  [-1.5, -1.5, SURFACE], [1.5, -1.5, SURFACE], [1.5, 1.5, SURFACE], [-1.5, 1.5, SURFACE],
]

function region([pitch, roll]: Vec2) {
  if (roll < 45) return pitch < 90 ? '0-leg' : '2-leg'
  return pitch < 90 ? 'H-up' : 'H-down'
}

function Arrow({ from, to, className }: { from: Vec3; to: Vec3; className: string }) {
  const [x1, y1] = project(from)
  const [x2, y2] = project(to)
  const length = Math.hypot(x2 - x1, y2 - y1)
  const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI
  const head = Math.min(10, length)
  return (
    <g className={className} transform={`translate(${x2} ${y2}) rotate(${angle})`}>
      <line x1={-length} x2={-head} />
      <path d={`M0 0L${-head} ${-head * 0.45}V${head * 0.45}Z`} />
    </g>
  )
}

interface Props {
  pose: Pose
  onChange: (pose: Pose) => void
}

/** A water above a surface that can be turned by hand, showing its pitch and roll. */
export function WaterModel({ pose, onChange }: Props) {
  const grabbed = useRef<Vec3>(null)
  const angles = poseAngles(pose)
  const [pitch, roll] = angles
  const { bisector, hh } = pose

  // Point on a virtual ball under the pointer, in surface coordinates.
  function grab(event: PointerEvent<SVGSVGElement>): Vec3 {
    const box = event.currentTarget.getBoundingClientRect()
    let x = ((event.clientX - box.x) * (WIDTH / box.width) - CENTER[0]) / GRAB_RADIUS
    let y = (CENTER[1] - (event.clientY - box.y) * (HEIGHT / box.height)) / GRAB_RADIUS
    const distance = Math.hypot(x, y)
    if (distance > 1) {
      x /= distance
      y /= distance
    }
    const z = Math.sqrt(Math.max(0, 1 - x * x - y * y))
    return mix(mix(right, x, up, y), 1, toCamera, z)
  }

  function press(event: KeyboardEvent) {
    const step = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowDown: [0, -5], ArrowUp: [0, 5] }[event.key]
    if (!step) return
    event.preventDefault()
    onChange(poseFrom(
      Math.min(180, Math.max(0, Math.round(pitch) + step[0])),
      Math.min(90, Math.max(0, Math.round(roll) + step[1])),
    ))
  }

  const middle = scaled(bisector, OH * Math.cos(HALF_ANGLE))
  const half = OH * Math.sin(HALF_ANGLE)
  const hydrogens = [half, -half].map((side) => mix(middle, 1, hh, side))
  const axis = rollAxis(pose)
  const reference = dot(axis, hh) < 0 ? scaled(axis, -1) : axis
  const pitchArc = arc([0, 0, 0], normal, bisector, 1.12)
  const rollArc = arc(middle, reference, hh, 0.5)

  const ball = (center: Vec3, radius: number, fill: string) => {
    const [cx, cy] = project(center)
    return <circle className="atom" cx={cx} cy={cy} r={radius * SCALE} fill={`url(#${fill})`} />
  }
  // Painted from back to front. Lines leaving the oxygen start at its surface.
  const parts: { depth: number; node: ReactNode }[] = [
    { depth: 0, node: ball([0, 0, 0], O_RADIUS, 'oxygen') },
    { depth: -0.01, node: <path className="normal" d={path([[0, 0, SURFACE], [0, 0, 0]])} /> },
    { depth: 0.01, node: <Arrow className="normal" from={[0, 0, O_RADIUS]} to={[0, 0, 1.62]} /> },
    {
      depth: dot(bisector, toCamera),
      node: <Arrow className="bisector" from={scaled(bisector, O_RADIUS)} to={scaled(bisector, 1.62)} />,
    },
    {
      depth: dot(middle, toCamera) - 0.02,
      node: (
        <>
          <path className="roll-area" d={`${path([middle, ...rollArc])}Z`} />
          <path className="roll-axis" d={path([mix(middle, 1, axis, -1), mix(middle, 1, axis, 1)])} />
          <path className="hh" d={path(hydrogens)} />
          <path className="roll-arc" d={path(rollArc)} />
        </>
      ),
    },
    ...hydrogens.flatMap((hydrogen) => {
      const depth = dot(hydrogen, toCamera)
      return [
        { depth, node: ball(hydrogen, H_RADIUS, 'hydrogen') },
        {
          depth: depth / 2,
          node: <path className="bond" d={path([scaled(hydrogen, (O_RADIUS * 0.9) / OH), hydrogen])} />,
        },
      ]
    }),
  ]
  parts.sort((a, b) => a.depth - b.depth)

  const label = (text: string, point: Vec3, className: string, dy = 4) => {
    const [x, y] = project(point)
    return <text className={className} x={x} y={y + dy}>{text}</text>
  }

  // The bisector's label goes past its arrow tip, but stays inside the drawing.
  const [tipX, tipY] = project(scaled(bisector, 1.62))
  const labelX = Math.min(WIDTH - 30, Math.max(30, tipX))
  const labelY = tipY + (dot(bisector, up) > 0 ? -9 : 17)

  return (
    <div className="water-model">
      <p className="angles">
        <span className="pitch">θ = {Math.round(pitch)}°</span>
        <span className="roll">φ = {Math.round(roll)}°</span>
        <span className="region">{region(angles)}</span>
      </p>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        tabIndex={0}
        role="application"
        aria-label={`Water model, pitch ${Math.round(pitch)} degrees, roll ${Math.round(roll)} degrees. Left and right arrows change pitch, up and down change roll.`}
        onKeyDown={press}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          grabbed.current = grab(event)
        }}
        onPointerMove={(event) => {
          if (!grabbed.current) return
          const next = grab(event)
          onChange(turn(pose, grabbed.current, next))
          grabbed.current = next
        }}
        onPointerUp={() => { grabbed.current = null }}
        onPointerCancel={() => { grabbed.current = null }}
      >
        <defs>
          <radialGradient id="oxygen" cx=".35" cy=".3" r=".75">
            <stop offset="0" stopColor="#ff9a8f" />
            <stop offset=".5" stopColor="#ec2f27" />
            <stop offset="1" stopColor="#a90f12" />
          </radialGradient>
          <radialGradient id="hydrogen" cx=".35" cy=".3" r=".8">
            <stop offset="0" stopColor="#fff" />
            <stop offset=".6" stopColor="#eef2f3" />
            <stop offset="1" stopColor="#aebcc1" />
          </radialGradient>
        </defs>
        <path className="plane" d={`${path(planeEdge)}Z`} />
        {planeLines.map((points, i) => <path key={i} className="plane-line" d={path(points)} />)}
        <path className="pitch-area" d={`${path([[0, 0, 0], ...pitchArc])}Z`} />
        <path className="pitch-arc" d={path(pitchArc)} />
        {parts.map(({ node }, i) => <g key={i}>{node}</g>)}
        {label('n', [0, 0, 1.75], 'normal-label')}
        <text className="bisector-label" x={labelX} y={labelY}>bisector</text>
        {pitch > 12 && label('θ', scaled(arc([0, 0, 0], normal, bisector, 1)[12], 1.3), 'pitch-label')}
        {roll > 12 && label('φ', mix(middle, 1, mix(arc([0, 0, 0], reference, hh, 1)[12], 1, middle, 0), 0.68), 'roll-label')}
        <text className="plane-label" x={CENTER[0]} y={HEIGHT - 4}>Surface</text>
      </svg>
      <p className="hint">Drag to turn the water, or click the map</p>
    </div>
  )
}
