import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Chart } from './Chart'
import { loadBundle, loadManifest } from './data'
import { Loader } from './Loader'
import { poseFrom } from './orientation'
import { OrientationView } from './OrientationView'
import { buildPlot, views } from './plot'
import type { Plot } from './plot'
import { SpeciesPicker } from './SpeciesPicker'
import { OTHER_SPECIES } from './species'
import type { Bundle, Manifest, Mode, Tab } from './types'

// Loads 3Dmol.js only when the tab is first opened.
const TrajectoryView = lazy(() => import('./TrajectoryView'))

const viewOrder: Tab[] = ['xy', 'height', 'orientation', 'visualisation']
const modes: { id: Mode; label: string }[] = [
  { id: 'energy', label: 'Free energy' },
  { id: 'probability', label: 'Probability' },
]
const noSpecies: ReadonlySet<number> = new Set()
const startingPose = poseFrom(55, 35)

function App() {
  const [manifest, setManifest] = useState<Manifest>()
  const [catalogError, setCatalogError] = useState('')
  const [interfaceId, setInterfaceId] = useState('')
  // Tagged with the interface it belongs to, so a stale result is never shown.
  const [result, setResult] = useState<{ id: string; bundle?: Bundle; error?: string }>()
  const [view, setView] = useState<Tab>('xy')
  const [mode, setMode] = useState<Mode>('energy')
  const [selected, setSelected] = useState(noSpecies)
  // P(z) starts with every species drawn, so it keeps track of the ones switched off.
  const [hiddenCurves, setHiddenCurves] = useState(noSpecies)
  // In the 3D view, waters are coloured by element until species are switched on.
  const [allIn3D, setAllIn3D] = useState(false)
  const [pose, setPose] = useState(startingPose)
  const tabs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({})

  useEffect(() => {
    const request = new AbortController()
    loadManifest(request.signal).then(
      (loaded) => {
        if (request.signal.aborted) return
        setManifest(loaded)
        setInterfaceId(loaded.families[0]?.interfaces[0]?.id ?? '')
      },
      (error) => {
        if (request.signal.aborted) return
        console.error(error)
        setCatalogError('Could not load the interface catalog. Check public/data/manifest.json.')
      },
    )
    return () => request.abort()
  }, [])

  const family = manifest?.families.find(({ interfaces }) =>
    interfaces.some(({ id }) => id === interfaceId),
  )
  const entry = family?.interfaces.find(({ id }) => id === interfaceId)

  useEffect(() => {
    if (!entry) return
    const request = new AbortController()
    loadBundle(entry, request.signal).then(
      (bundle) => {
        if (!request.signal.aborted) setResult({ id: entry.id, bundle })
      },
      (error) => {
        if (request.signal.aborted) return
        console.error(error)
        setResult({ id: entry.id, error: `Could not load the data for ${entry.name}.` })
      },
    )
    return () => request.abort()
  }, [entry])

  const current = result?.id === interfaceId ? result : undefined
  const bundle = current?.bundle
  const error = catalogError || current?.error
  const curves = useMemo(
    () => new Set(bundle?.species.map(({ id }) => id).filter((id) => !hiddenCurves.has(id))),
    [bundle, hiddenCurves],
  )
  const active = view === 'height' ? curves : selected
  const plot = useMemo<Plot | undefined>(
    () =>
      manifest && bundle && family && entry && view !== 'visualisation'
        ? buildPlot(bundle, entry, family, manifest.palette, view, mode, active)
        : undefined,
    [manifest, bundle, family, entry, view, mode, active],
  )

  const is3D = view === 'visualisation'
  // Rare species can only be picked in the 3D view, so the plots ignore that choice.
  const shown = is3D ? selected : new Set([...active].filter((id) => id !== OTHER_SPECIES))

  let population = views[view].population
  if (view === 'xy' && plot && 'draw' in plot && bundle?.xy) {
    const [min, max] = bundle.xy.contactBounds.map((value) => Number(value.toFixed(2)))
    population += ` (${min}–${max} Å) · Surface: starting structure`
  }

  function chooseInterface(id: string) {
    setInterfaceId(id)
    setSelected(noSpecies)
    setHiddenCurves(noSpecies)
  }

  function toggleSpecies(id: number) {
    const [current, update] = view === 'height' ? [hiddenCurves, setHiddenCurves] : [selected, setSelected]
    const next = new Set(current)
    if (!next.delete(id)) next.add(id)
    update(next)
    if (is3D) setAllIn3D(false)
  }

  /**
   * Show only the total. In P(z), pressing it again brings every species back. In the 3D
   * view, it colours every species, and pressing it again goes back to element colours.
   */
  function toggleAll() {
    if (is3D) {
      setAllIn3D(selected.size > 0 || !allIn3D)
      setSelected(noSpecies)
    } else if (view === 'height') setHiddenCurves(curves.size ? new Set(bundle?.species.map(({ id }) => id)) : noSpecies)
    else setSelected(noSpecies)
  }

  function moveTab(event: KeyboardEvent) {
    const index = viewOrder.indexOf(view)
    const count = viewOrder.length
    const target = {
      ArrowRight: (index + 1) % count,
      ArrowDown: (index + 1) % count,
      ArrowLeft: (index - 1 + count) % count,
      ArrowUp: (index - 1 + count) % count,
      Home: 0,
      End: count - 1,
    }[event.key]
    if (target === undefined) return
    event.preventDefault()
    const next = viewOrder[target]
    setView(next)
    tabs.current[next]?.focus()
  }

  return (
    <main className="shell">
      <header className="masthead">
        <div>
          <p className="collection">Gen IX · Water interfaces</p>
          <h1>Interface Explorer</h1>
        </div>
        <label className="interface-picker" htmlFor="interface">
          Interface
          <select
            id="interface"
            disabled={!manifest}
            value={interfaceId}
            onChange={(event) => chooseInterface(event.target.value)}
          >
            {manifest?.families.map((group) => (
              <optgroup key={group.id} label={group.name}>
                {group.interfaces.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      </header>

      <div className="workspace">
        <nav className="analyses" aria-label="Analysis">
          <div
            role="tablist"
            aria-label="Distributions"
            aria-orientation="vertical"
            onKeyDown={moveTab}
          >
            {viewOrder.map((id) => (
              <button
                key={id}
                id={`tab-${id}`}
                ref={(node) => {
                  tabs.current[id] = node
                }}
                type="button"
                role="tab"
                aria-selected={view === id}
                aria-controls="plot-panel"
                tabIndex={view === id ? 0 : -1}
                onClick={() => setView(id)}
              >
                <span className="formula">{views[id].formula}</span>
                <span>{views[id].tab}</span>
              </button>
            ))}
          </div>
        </nav>

        <section
          className="card"
          id="plot-panel"
          role="tabpanel"
          aria-labelledby={`tab-${view}`}
          tabIndex={0}
        >
          <div className="plot-header">
            <div>
              <h2>{views[view].title}</h2>
              <p className="population">{population}</p>
            </div>
            {view !== 'height' && !is3D && (
              <div className="segmented" role="group" aria-label="Heatmap quantity">
                {modes.map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={mode === id}
                    onClick={() => setMode(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="chart-stage" data-view={view} aria-busy={!plot && !error && !(is3D && bundle)}>
            {is3D && bundle && !error ? (
              <Suspense fallback={<Loader />}>
                <TrajectoryView
                  key={interfaceId}
                  id={interfaceId}
                  species={bundle.species}
                  selected={selected}
                  byElement={!allIn3D && selected.size === 0}
                />
              </Suspense>
            ) : plot && 'draw' in plot && view === 'orientation' ? (
              <OrientationView draw={plot.draw} label={plot.label} pose={pose} onPose={setPose} />
            ) : plot && 'draw' in plot ? (
              <Chart draw={plot.draw} label={plot.label} />
            ) : error || plot ? (
              <p className="plot-status" role="status">
                {error || (plot && 'message' in plot && plot.message)}
              </p>
            ) : (
              <Loader />
            )}
          </div>
          <section className="species-section" aria-labelledby="species-title">
            <div className="species-heading">
              <h3 id="species-title">Water species</h3>
              <span className="cutoff">
                {manifest && `Contact-layer density > ${manifest.cutoff} waters nm⁻²`}
              </span>
            </div>
            <div className="species" role="group" aria-labelledby="species-title">
              {bundle && (
                <SpeciesPicker
                  species={bundle.species}
                  selected={shown}
                  all={
                    is3D
                      ? { label: 'All', pressed: allIn3D && selected.size === 0 }
                      : { label: 'Total', pressed: view === 'height' || shown.size === 0 }
                  }
                  showOther={is3D}
                  onToggle={toggleSpecies}
                  onAll={toggleAll}
                />
              )}
            </div>
            <p className="selection" aria-live="polite">
              {plot && 'note' in plot ? plot.note : ''}
            </p>
          </section>
        </section>
      </div>
    </main>
  )
}

export default App
