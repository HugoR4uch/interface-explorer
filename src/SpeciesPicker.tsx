import type { CSSProperties } from 'react'
import type { Species } from './types'

interface Props {
  species: Species[]
  selected: ReadonlySet<number>
  onToggle: (id: number) => void
  onClear: () => void
}

const swatch = (color: string) => ({ '--swatch': color }) as CSSProperties

export function SpeciesPicker({ species, selected, onToggle, onClear }: Props) {
  return (
    <>
      <button type="button" aria-pressed={selected.size === 0} onClick={onClear}>
        <span className="swatch" style={swatch('#263740')} aria-hidden="true" />
        Total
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
    </>
  )
}
