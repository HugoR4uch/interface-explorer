import { useLayoutEffect, useRef } from 'react'

export type Draw = (canvas: HTMLCanvasElement) => void

/** A canvas that redraws whenever `draw` or its own size changes. */
export function Chart({ draw, label }: { draw: Draw; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useLayoutEffect(() => {
    const canvas = ref.current!
    draw(canvas)
    let { width, height } = canvas.getBoundingClientRect()
    const observer = new ResizeObserver(() => {
      const size = canvas.getBoundingClientRect()
      if (size.width === width && size.height === height) return
      ;({ width, height } = size)
      draw(canvas)
    })
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [draw])

  return <canvas id="chart" ref={ref} role="img" aria-label={label} />
}
