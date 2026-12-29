# Interface Explorer

A web app for exploring water structure at 38 Gen IX aqueous interfaces. Built with React, TypeScript and Vite; the plots are drawn on canvas.

```sh
npm install
npm run dev      # development server
npm run build    # type-check and build the static site into dist/
npm run lint
```

Pushing does not publish the site. `.github/workflows/publish.yml` deploys it to GitHub Pages, and only when run by hand from the Actions tab.

`dist/` can be served by any static web server. The browser loads one interface at a time from `public/data/`.

## Layout

- `src/App.tsx`: page, controls and state
- `src/plot.ts`: turns the current selection into a plot or a message
- `src/charts.ts`: canvas drawing
- `src/OrientationView.tsx`, `src/WaterModel.tsx`, `src/orientation.ts`: the orientation map and its water model
- `src/Loader.tsx`: the loading animation
- `src/data.ts`: loading, decoding and caching the data bundles
- `src/TrajectoryView.tsx`, `src/molecules.ts`: the 3D trajectory viewer, built on 3Dmol.js
- `scripts/export_data.py`: builds `public/data/` from the simulation analysis

## Reading the plots

- **Water species** uses the saved RDF `contact` counts divided by the sum of sampled surface areas, converted to waters per nm². The cutoff is strictly greater than 0.1. The controls display the density rounded for readability.
- **Species names** list only the atoms bound to the surface, so a water with one bound hydrogen is "1 H bound" and one with none is "Unbound".
- **Partially bulk** groups every partially bulk species: waters with at least one bulk atom, but not all three (states 6–16). It includes species below the 0.1 cutoff.
- **P(x, y)** uses water oxygen in the XY cache's saved contact window. The lateral map uses the dossier's fractional-coordinate smoothing, primitive-cell geometry, surface registry, rotations and family color scale. The lateral color scale uses the dossier's entirely contact-layer panels as its reference.
- **Surface** shows the starting structure from above, in the same frame as P(x, y), with the same cell outlines and rings on the topmost atoms. Deeper layers fade out.
- **Realigned maps:** graphene, BN, MoS2, MoSe2, WS2, WSe2 and Au(111) slide by a different amount in each replica, and the saved maps pool the replicas without lining them up. The export rebuilds these seven maps with every frame aligned to the top layer of the starting structure, after first reproducing the saved map.
- **Not shown:** P(x, y) is left out for Al2O3(0001) and Au(110), whose surfaces reconstruct.
- **P(z)** uses the saved all-intact-water profiles for O and H, in water-equivalent g cm⁻³. The dark total curve is always drawn. Every species contribution starts switched on, and the buttons switch them off and on. This choice is separate from the one shared by the other tabs. The dashed line marks the top of the contact layer. The total includes fully bulk water, so the contributions do not add up to it. Both panels share the dossier's family scale.
- **P(θ, φ)** uses valid pitch and folded roll for waters with at least one atom in the RDF contact shell. Fully bulk waters are excluded from the orientation cache. The four orientation regions and the 1 kBT contours follow the dossier.
- **Water model:** θ is the angle between the surface normal and the bisector, which points from O to the midpoint of the hydrogens. φ is the angle between the H–H line and the horizontal axis perpendicular to the bisector, folded into 0–90°. These match `_water_pitch_roll_z` in the analysis. Turning the model moves the marker on the map, and clicking or dragging on the map turns the model.
- **Total** includes every contributing observation for that plot. Multiple selected species add at the histogram or profile level. The heatmap probability view uses the total sample count and bin area for its normalization. The free-energy view uses the displayed map's own peak as zero and keeps the color scale fixed as the selection changes. Free-energy colors therefore show relative shape, while the probability view retains the magnitude of the contribution.

## Refreshing the data

Use a Python environment with NumPy, SciPy, Matplotlib and ASE:

```sh
python scripts/export_data.py
```

The export reads the RDF dossier and its caches from the tartine project. Set `TARTINE_PROJECT` if that project has moved. To try it on three interfaces without touching the app's data, add `--pilot --output /tmp/interface-explorer-pilot`. Files from earlier exports are not deleted.

## Trajectories

The Visualisation tab reads compact trajectories from `public/data/trajectories/`. These are in git, about 35 MB for all 38 interfaces. To export them again:

```sh
python scripts/export_trajectories.py
```

Add interface IDs, such as `Pt_111 MgO_001`, to export only those. Every changed export stays in the git history, so avoid committing new versions needlessly. Files from earlier exports are not deleted.

Each file holds all 601 frames of replica 1, 0.05 ps apart (30 ps in total), at about 1 MB per interface. Every atom is wrapped into the cell in x and y, so a molecule crossing an edge is split and that O–H bond is not drawn. The export checks the species and contact-layer labels against the saved RDF analysis. The dashed outline marks the top of the contact layer and follows the surface from frame to frame. Interfaces without a file show a message instead.

## H bonds and rings

The H-bond buttons in the 3D view read `public/data/hbonds/`, about 10 MB for all 38 interfaces. Each file is downloaded when a button is first pressed. To export them again:

```sh
python scripts/export_hbonds.py
```

- **Nothing is recalculated.** Bonds come from the saved donor and acceptor lists (O–O below 3.5 Å, H···O below 2.5 Å, H–O–O angle below 30°). Rings come from the saved ring analysis: shortest-path rings of 3–10 intact waters that do not wrap around the cell. The export checks every bond and ring against the trajectory.
- **H-bonds** shows every bond involving a water. **Rings** shows only bonds that belong to a ring, coloured by the smallest ring drawn through them. **Surface H-bonds** shows only bonds between water and surface oxygens. Bonds within the surface are left out, and halides are not counted as acceptors.
- **Hidden atoms:** a bond is drawn only if both ends are visible, and a ring only if all its waters are. Bonds that cross the side of the cell are drawn as two stubs.

## Water colours in the 3D view

Waters start coloured by element. **All** colours every water by species, and pressing it again goes back to element colours. Choosing species shows only those. Dissociated water keeps its own colour.

## Smoothing

The Smoothing slider in the 3D view draws each atom at its mean position over a window centred on the current frame, up to 2 ps. Atoms are followed across the sides of the cell before averaging, and the window is cut short at the ends of the trajectory. The top of the contact layer is averaged too. Species, H-bonds and rings stay those of the current frame. O–H bonds look shorter with long windows, because waters rotate while they are averaged.
