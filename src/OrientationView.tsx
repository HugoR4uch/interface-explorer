import { useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { Chart } from './Chart'
import type { Draw } from './Chart'
import { heatmapBox } from './charts'
import { poseAngles, poseTween } from './orientation'
import type { Pose } from './orientation'
import type { Vec2 } from './types'
import { WaterModel } from './WaterModel'

const TURN_MS = 350

interface Props {
  draw: Draw
  label: string
  pose: Pose
  onPose: (pose: Pose) => void
}

/** The orientation map beside a water model. Each one moves the other. */
export function OrientationView({ draw, label, pose, onPose }: Props) {
  const map = useRef<HTMLDivElement>(null)
  const animation = useRef(0)
  const [size, setSize] = useState<Vec2>()

  useEffect(() => {
    const observer = new ResizeObserver(([{ contentRect }]) =>
      setSize([contentRect.width, contentRect.height]),
    )
    observer.observe(map.current!)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(animation.current)
    }
  }, [])

  function change(next: Pose) {
    cancelAnimationFrame(animation.current)
    onPose(next)
  }

  function pick(event: PointerEvent<HTMLDivElement>, animate: boolean) {
    const area = event.currentTarget.getBoundingClientRect()
    const box = heatmapBox(area.width, area.height, 'orientation')
    const x = (event.clientX - area.x - box.x) / box.w
    const y = (event.clientY - area.y - box.y) / box.h
    // A press must start on the map, but a drag may run past its edge.
    if (animate && (x < 0 || x > 1 || y < 0 || y > 1)) return false
    const limit = (value: number) => Math.min(1, Math.max(0, value))
    const tween = poseTween(pose, 180 * limit(x), 90 * (1 - limit(y)))
    cancelAnimationFrame(animation.current)
    if (!animate || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onPose(tween(1))
      return true
    }
    const start = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / TURN_MS))
      onPose(tween(t * t * (3 - 2 * t)))
      if (t < 1) animation.current = requestAnimationFrame(step)
    }
    animation.current = requestAnimationFrame(step)
    return true
  }

  const [pitch, roll] = poseAngles(pose)
  const box = size && heatmapBox(size[0], size[1], 'orientation')
  return (
    <div className="orientation">
      <div
        className="orientation-map"
        ref={map}
        onPointerDown={(event) => {
          if (pick(event, true)) event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          const moved = event.movementX !== 0 || event.movementY !== 0
          if (moved && event.currentTarget.hasPointerCapture(event.pointerId)) pick(event, false)
        }}
      >
        <Chart draw={draw} label={label} />
        {box && (
          <span
            className="marker"
            style={{ left: box.x + (box.w * pitch) / 180, top: box.y + box.h * (1 - roll / 90) }}
          />
        )}
      </div>
      <WaterModel pose={pose} onChange={change} />
    </div>
  )
}
