import type { CSSProperties } from 'react'
import { OTHER_SPECIES, otherColor } from './species'
import type { Species } from './types'

interface Props {
  species: Species[]
  selected: ReadonlySet<number>
  /** The button that stands for every species together. */
  all: { label: string; pressed: boolean }
  /** Offer a button for species below the density cutoff. */
  showOther: boolean
  onToggle: (id: number) => void
  onAll: () => void
}

const swatch = (color: string) => ({ '--swatch': color }) as CSSProperties

export function SpeciesPicker({ species, selected, all, showOther, onToggle, onAll }: Props) {
  return (
    <>
      <button type="button" aria-pressed={all.pressed} onClick={onAll}>
        <span className="swatch" style={swatch('#263740')} aria-hidden="true" />
        {all.label}
      </button>
      {species.map(({ id, name, color, density }) => (
        <button
          key={id}
          type="button"
          aria-pressed={selected.has(id)}
          aria-label={`${name}, ${density.toPrecision(4)} waters per square nanometre`}
          onClick={() => onToggle(id)}
        >
          <span className="swatch" style={swatch(color)} aria-hidden="true" />
          {name}
          <span className="density">{density.toFixed(density < 0.11 ? 3 : 2)}</span>
        </button>
      ))}
      {showOther && (
        <button
          type="button"
          aria-pressed={selected.has(OTHER_SPECIES)}
          onClick={() => onToggle(OTHER_SPECIES)}
        >
          <span className="swatch" style={swatch(otherColor)} aria-hidden="true" />
          Other
        </button>
      )}
    </>
  )
}
