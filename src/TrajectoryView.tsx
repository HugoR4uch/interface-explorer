import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { findHBonds, loadHBonds, loadTrajectory } from './data'
import type { HBondEntry } from './data'
import { ringColors, ringSizes } from './hbonds'
import type { BondKind } from './hbonds'
import { Loader } from './Loader'
import { elementColor, Scene } from './molecules'
import { bulkColor, dissociatedColor, hasDissociation } from './species'
import type { HBonds, Species, Trajectory } from './types'

const FRAME_MS = 80
const MAX_SMOOTHING_PS = 2
const allSizes: ReadonlySet<number> = new Set()
const bondButtons: { kind: BondKind; label: string }[] = [
  { kind: 'hbonds', label: 'H-bonds' },
  { kind: 'rings', label: 'Rings' },
  { kind: 'surface', label: 'Surface H-bonds' },
]

interface Props {
  id: string
  species: Species[]
  selected: ReadonlySet<number>
  /** Colour waters by element instead of species. */
  byElement: boolean
}

function hasWebGL(): boolean {
  const context = document.createElement('canvas').getContext('webgl2')
  context?.getExtension('WEBGL_lose_context')?.loseContext()
  return context !== null
}

/** Load one interface's trajectory. Remount with a new `key` to change interface. */
export default function TrajectoryView({ id, species, selected, byElement }: Props) {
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
    <Player trajectory={trajectory} species={species} selected={selected} byElement={byElement} />
  ) : message ? (
    <p className="plot-status" role="status">
      {message}
    </p>
  ) : (
    <Loader />
  )
}

/** In-plane area of the simulation cell in nm². */
function cellArea({ cell: [[ax, ay], [bx, by]] }: Trajectory) {
  return Math.abs(ax * by - ay * bx) / 100
}

function Player({ trajectory, species, selected, byElement }: Omit<Props, 'id'> & { trajectory: Trajectory }) {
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
  const [entry, setEntry] = useState<HBondEntry | null>(null)
  const [hbonds, setHBonds] = useState<HBonds>()
  const [bondError, setBondError] = useState(false)
  const [kind, setKind] = useState<BondKind>()
  const [sizes, setSizes] = useState(allSizes)
  // Frames averaged either side of the current one.
  const [reach, setReach] = useState(0)
  const wanted = kind !== undefined

  useEffect(() => {
    const request = new AbortController()
    findHBonds(trajectory.id, request.signal).then(
      (found) => {
        if (!request.signal.aborted) setEntry(found)
      },
      // H bonds are optional, so without an index the buttons are simply not offered.
      () => {},
    )
    return () => request.abort()
  }, [trajectory])

  // Download the bonds only once they are asked for.
  useEffect(() => {
    if (!wanted || !entry || hbonds) return
    const request = new AbortController()
    loadHBonds(entry, trajectory, request.signal).then(
      (loaded) => {
        if (!request.signal.aborted) setHBonds(loaded)
      },
      (error) => {
        if (request.signal.aborted) return
        console.error(error)
        setBondError(true)
        setKind(undefined)
      },
    )
    return () => request.abort()
  }, [wanted, entry, hbonds, trajectory])

  useLayoutEffect(() => {
    if (!container.current) return
    scene.current = new Scene(container.current, trajectory)
    return () => {
      scene.current?.destroy()
      scene.current = null
    }
  }, [trajectory])

  useLayoutEffect(() => {
    const counts = scene.current?.show(
      frame,
      { species, selected, contactOnly, showSubstrate, showDissociated, byElement },
      kind && hbonds && { data: hbonds, filter: { kind, sizes } },
      reach,
    )
    if (!counts || !summary.current) return
    const parts = [`${counts.contact} contact-layer waters`, `${counts.bulk} beyond it`]
    if (counts.dissociated) parts.push(`${counts.dissociated} dissociated`)
    summary.current.textContent = `This frame: ${parts.join(', ')} · Cell area: ${cellArea(trajectory).toFixed(2)} nm²`
  }, [trajectory, frame, species, selected, contactOnly, showSubstrate, showDissociated, byElement, hbonds, kind, sizes, reach])

  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => setFrame((now) => (now + 1) % trajectory.frames), FRAME_MS)
    return () => clearInterval(timer)
  }, [playing, trajectory])

  function toggleSize(size: number) {
    const next = new Set(sizes)
    if (!next.delete(size)) next.add(size)
    setSizes(next)
  }

  const time = (index: number) => `${Number((index * trajectory.picoseconds).toFixed(2))} ps`

  const span = `${(2 * reach * trajectory.picoseconds).toFixed(1)} ps`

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
      <div className="player bond-row">
        {entry && (
          <div className="bond-kinds" role="group" aria-label="Hydrogen bonds">
            {bondButtons
              .filter((button) => button.kind !== 'surface' || entry.surface)
              .map((button) => (
                <button
                  key={button.kind}
                  type="button"
                  aria-pressed={kind === button.kind}
                  onClick={() => {
                    setBondError(false)
                    setKind(kind === button.kind ? undefined : button.kind)
                  }}
                >
                  {button.label}
                </button>
              ))}
          </div>
        )}
        <span className="bond-status" role="status">
          {bondError ? 'Could not load the H-bonds.' : kind && !hbonds ? 'Loading H-bonds…' : ''}
        </span>
        <label className="smoothing">
          Smoothing
          <input
            type="range"
            min={0}
            max={Math.round(MAX_SMOOTHING_PS / 2 / trajectory.picoseconds)}
            value={reach}
            aria-valuetext={reach ? span : 'Off'}
            onChange={(event) => setReach(Number(event.target.value))}
          />
          <output>{reach ? span : 'Off'}</output>
        </label>
        {kind === 'rings' && (
          <div className="ring-sizes" role="group" aria-label="Waters in the ring">
            <span>Waters in ring</span>
            <button type="button" aria-pressed={sizes.size === 0} onClick={() => setSizes(allSizes)}>
              All
            </button>
            {ringSizes.map((size) => (
              <button
                key={size}
                type="button"
                aria-pressed={sizes.has(size)}
                onClick={() => toggleSize(size)}
              >
                <span className="swatch" style={{ background: ringColors[size] }} aria-hidden="true" />
                {size}
              </button>
            ))}
          </div>
        )}
      </div>
      <p className="trajectory-key">
        {byElement ? (
          ['O', 'H'].map((element) => (
            <Fragment key={element}>
              <span className="swatch outlined" style={{ background: elementColor(element) }} /> {element}
            </Fragment>
          ))
        ) : (
          <>
            <span className="swatch" style={{ background: bulkColor }} /> Bulk
          </>
        )}
        <span className="dash" /> Top of contact layer
        <span className="counts" ref={summary} />
      </p>
      {reach > 0 && (
        <p className="smoothing-note">
          Positions are averaged over {span}. Colours, H-bonds and rings are those of the current frame.
        </p>
      )}
    </div>
  )
}
