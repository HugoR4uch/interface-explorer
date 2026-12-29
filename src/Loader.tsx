import { useLayoutEffect, useRef } from 'react'

// One cycle, in seconds: waters land, the slab tips, they slide off and fade, it levels again.
const CYCLE = 4.8
const FALL = 0.42
const TIP = [2.05, 2.5]
const LEVEL = [4.05, 4.55]
const FADE = 0.85

const TILT = 27 * (Math.PI / 180)
const SLIDE = 260 // Acceleration along the tipped slab, in px s⁻²
const GRAVITY = 420
const EDGE = 58 // Half the length of the slab

// Position along the slab, landing time and resting angle of each water.
const waters = [
  { at: -45, lands: 1.05, angle: -14 },
  { at: -27, lands: 0.45, angle: 160 },
  { at: -9, lands: 1.4, angle: 12 },
  { at: 9, lands: 0.75, angle: -165 },
  { at: 27, lands: 1.7, angle: 18 },
  { at: 45, lands: 1.2, angle: 172 },
]
const PIVOT = [90, 84]
const REST = -17 // Height of a resting water relative to the pivot
const slab = [0, 1].flatMap((row) =>
  Array.from({ length: 7 - row }, (_, i) => ({ x: (i - (6 - row) / 2) * 18, y: row * 14 })),
)

const ease = (t: number, [start, end]: number[]) => {
  const p = Math.min(1, Math.max(0, (t - start) / (end - start)))
  return p * p * (3 - 2 * p)
}

/** Position, angle in degrees and opacity of a water at time `t`. */
function place({ at, lands, angle }: (typeof waters)[number], t: number, tilt: number) {
  const before = lands - t
  if (before > 0) {
    const fallen = 1 - Math.min(1, before / FALL)
    return { x: at, y: REST - 72 * (1 - fallen * fallen), angle: angle + 50 * (1 - fallen), opacity: Math.min(1, fallen * 2.5) }
  }
  const onSlab = (s: number) => ({
    x: s * Math.cos(tilt) - REST * Math.sin(tilt),
    y: s * Math.sin(tilt) + REST * Math.cos(tilt),
  })
  const sliding = t - TIP[1]
  const toEdge = Math.sqrt((2 * (EDGE - at)) / SLIDE)
  if (sliding < toEdge) {
    // A small hop on landing.
    const hop = before > -0.22 ? 4 * Math.sin((-before / 0.22) * Math.PI) : 0
    const { x, y } = onSlab(at + (SLIDE / 2) * Math.max(0, sliding) ** 2)
    return { x, y: y - hop, angle: angle + (tilt * 180) / Math.PI, opacity: 1 }
  }
  // Past the edge it falls freely, tumbling and fading.
  const free = sliding - toEdge
  const speed = SLIDE * toEdge
  const start = { x: EDGE * Math.cos(TILT) - REST * Math.sin(TILT), y: EDGE * Math.sin(TILT) + REST * Math.cos(TILT) }
  return {
    x: start.x + speed * Math.cos(TILT) * free * 0.55,
    y: start.y + speed * Math.sin(TILT) * free * 0.55 + (GRAVITY / 5) * free * free,
    angle: angle + 27 + 150 * free,
    opacity: Math.max(0, 1 - free / FADE),
  }
}

/** Waters covering a surface, being tipped off, and covering it again. */
export function Loader({ label }: { label: string }) {
  const svg = useRef<SVGSVGElement>(null)

  useLayoutEffect(() => {
    const [tray, ...molecules] = svg.current!.querySelectorAll<SVGGElement>('[data-part]')
    const draw = (t: number) => {
      const tilt = TILT * (ease(t, TIP) - ease(t, LEVEL))
      tray.setAttribute('transform', `rotate(${(tilt * 180) / Math.PI})`)
      molecules.forEach((node, i) => {
        const { x, y, angle, opacity } = place(waters[i], t, tilt)
        node.setAttribute('transform', `translate(${x} ${y}) rotate(${angle})`)
        node.setAttribute('opacity', String(opacity))
      })
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      draw(TIP[0])
      return
    }
    const begin = performance.now()
    let request = 0
    const step = (now: number) => {
      draw((Math.max(0, now - begin) / 1000) % CYCLE)
      request = requestAnimationFrame(step)
    }
    draw(0)
    request = requestAnimationFrame(step)
    return () => cancelAnimationFrame(request)
  }, [])

  return (
    <div className="loader" role="status" aria-label={label}>
      <svg ref={svg} viewBox="0 0 200 150" aria-hidden="true">
        <g transform={`translate(${PIVOT.join(' ')})`}>
          <g data-part="slab">
            {slab.map(({ x, y }) => <circle key={`${x},${y}`} className="slab-atom" cx={x} cy={y} r="9" />)}
          </g>
          {waters.map(({ at }) => (
            <g key={at} data-part="water" opacity="0">
              <circle className="loader-h" cx="-5.6" cy="4.3" r="3.7" />
              <circle className="loader-h" cx="5.6" cy="4.3" r="3.7" />
              <circle className="loader-o" r="5.4" />
            </g>
          ))}
        </g>
      </svg>
    </div>
  )
}
