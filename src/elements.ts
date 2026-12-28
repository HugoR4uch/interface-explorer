import type { RGB } from './types'

/** Jmol colours, as in the 3D view, and covalent radii in Å (Cordero et al. 2008). */
const elements: Record<string, { color: RGB; radius: number }> = {
  H: { color: [255, 255, 255], radius: 0.31 },
  B: { color: [255, 181, 181], radius: 0.84 },
  C: { color: [144, 144, 144], radius: 0.76 },
  N: { color: [48, 80, 248], radius: 0.71 },
  O: { color: [255, 13, 13], radius: 0.66 },
  F: { color: [144, 224, 80], radius: 0.57 },
  Na: { color: [171, 92, 242], radius: 1.66 },
  Mg: { color: [138, 255, 0], radius: 1.41 },
  Al: { color: [191, 166, 166], radius: 1.21 },
  Si: { color: [240, 200, 160], radius: 1.11 },
  S: { color: [255, 255, 48], radius: 1.05 },
  Cl: { color: [31, 240, 31], radius: 1.02 },
  K: { color: [143, 64, 212], radius: 2.03 },
  Ca: { color: [61, 255, 0], radius: 1.76 },
  Ti: { color: [191, 194, 199], radius: 1.6 },
  Cu: { color: [200, 128, 51], radius: 1.32 },
  Se: { color: [255, 161, 0], radius: 1.2 },
  Br: { color: [166, 41, 41], radius: 1.2 },
  Mo: { color: [84, 181, 181], radius: 1.54 },
  Ru: { color: [36, 143, 143], radius: 1.46 },
  Pd: { color: [0, 105, 133], radius: 1.39 },
  Ag: { color: [192, 192, 192], radius: 1.45 },
  I: { color: [148, 0, 148], radius: 1.39 },
  W: { color: [33, 148, 214], radius: 1.62 },
  Pt: { color: [208, 208, 224], radius: 1.36 },
  Au: { color: [255, 209, 35], radius: 1.36 },
}

export const elementStyle = (element: string) =>
  elements[element] ?? { color: [154, 165, 171] as RGB, radius: 1.2 }
