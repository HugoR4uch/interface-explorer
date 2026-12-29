import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { loadTrajectory } from './data'
import { Loader } from './Loader'
import { Scene } from './molecules'
import { bulkColor, dissociatedColor, hasDissociation } from './species'
import type { Species, Trajectory } from './types'

const FRAME_MS = 80

interface Props {
  id: string
  species: Species[]
  selected: ReadonlySet<number>
}

function hasWebGL(): boolean {
  const context = document.createElement('canvas').getContext('webgl2')
  context?.getExtension('WEBGL_lose_context')?.loseContext()
  return context !== null
}

/** Load one interface's trajectory. Remount with a new `key` to change interface. */
export default function TrajectoryView({ id, species, selected }: Props) {
  const [trajectory, setTrajectory] = useState<Trajectory>()
  const [message, setMessage] = useState('')

  useEffect(() => {
    const request = new AbortController()
    loadTrajectory(id, request.signal).then(
      (loaded) => {
        if (request.signal.aborted) return
        if (loaded) setTrajectory(loaded)
        else setMessage('No trajectory has been exported for this interface yet.')
      },
      (error) => {
        if (request.signal.aborted) return
        console.error(error)
        setMessage('Could not load the trajectory for this interface.')
      },
    )
    return () => request.abort()
  }, [id])

  return trajectory ? (
    <Player trajectory={trajectory} species={species} selected={selected} />
  ) : message ? (
    <p className="plot-status" role="status">
      {message}
    </p>
  ) : (
    <Loader label="Loading trajectory" />
  )
}

/** In-plane area of the simulation cell in nm². */
function cellArea({ cell: [[ax, ay], [bx, by]] }: Trajectory) {
  return Math.abs(ax * by - ay * bx) / 100
}

function Player({ trajectory, species, selected }: Omit<Props, 'id'> & { trajectory: Trajectory }) {
  const container = useRef<HTMLDivElement>(null)
  const scene = useRef<Scene>(null)
  const summary = useRef<HTMLSpanElement>(null)
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [contactOnly, setContactOnly] = useState(false)
  const [showSubstrate, setShowSubstrate] = useState(true)
  const [showDissociated, setShowDissociated] = useState(true)
  const dissociates = useMemo(() => hasDissociation(trajectory), [trajectory])
  const [supported] = useState(hasWebGL)

  useLayoutEffect(() => {
    if (!container.current) return
    scene.current = new Scene(container.current, trajectory)
    return () => {
      scene.current?.destroy()
      scene.current = null
    }
  }, [trajectory])

  useLayoutEffect(() => {
    const counts = scene.current?.show(frame, {
      species,
      selected,
      contactOnly,
      showSubstrate,
      showDissociated,
    })
    if (!counts || !summary.current) return
    const parts = [`${counts.contact} contact-layer waters`, `${counts.bulk} beyond it`]
    if (counts.dissociated) parts.push(`${counts.dissociated} dissociated`)
    summary.current.textContent = `This frame: ${parts.join(', ')} · Cell area: ${cellArea(trajectory).toFixed(2)} nm²`
  }, [trajectory, frame, species, selected, contactOnly, showSubstrate, showDissociated])

  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => setFrame((now) => (now + 1) % trajectory.frames), FRAME_MS)
    return () => clearInterval(timer)
  }, [playing, trajectory])

  const time = (index: number) => `${Number((index * trajectory.picoseconds).toFixed(2))} ps`

  if (!supported) {
    return <p className="plot-status">The 3D viewer needs WebGL, which is not available here.</p>
  }
  return (
    <div className="trajectory">
      <div
        className="molecules"
        ref={container}
        role="img"
        aria-label={`3D view of replica ${trajectory.replica} at ${time(frame)}`}
      />
      <div className="player">
        <button type="button" onClick={() => setPlaying(!playing)}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <input
          type="range"
          aria-label="Frame"
          aria-valuetext={time(frame)}
          min={0}
          max={trajectory.frames - 1}
          value={frame}
          onChange={(event) => {
            setPlaying(false)
            setFrame(Number(event.target.value))
          }}
        />
        <output>
          {time(frame)} / {time(trajectory.frames - 1)}
        </output>
        <button
          type="button"
          aria-pressed={showSubstrate}
          onClick={() => setShowSubstrate(!showSubstrate)}
        >
          Substrate
        </button>
        {dissociates && (
          <button
            type="button"
            aria-pressed={showDissociated}
            onClick={() => setShowDissociated(!showDissociated)}
          >
            <span className="swatch" style={{ background: dissociatedColor }} aria-hidden="true" />
            Dissociated
          </button>
        )}
        <button type="button" aria-pressed={contactOnly} onClick={() => setContactOnly(!contactOnly)}>
          Contact layer only
        </button>
        <button type="button" onClick={() => scene.current?.resetView()}>
          Reset view
        </button>
      </div>
      <p className="trajectory-key">
        <span className="swatch" style={{ background: bulkColor }} /> Bulk
        <span className="dash" /> Top of contact layer
        <span className="counts" ref={summary} />
      </p>
    </div>
  )
}
