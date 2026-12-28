#!/usr/bin/env python3
"""Export compact browser bundles from the Gen IX RDF analysis caches."""

from __future__ import annotations

import argparse
import base64
import csv
import gzip
import hashlib
import json
import os
from pathlib import Path
import sys
from tempfile import NamedTemporaryFile

import numpy as np
from scipy.ndimage import gaussian_filter

REPO = Path(__file__).resolve().parent.parent
# The simulation project holding the RDF dossier and its analysis caches.
PROJECT = Path(os.environ.get(
    "TARTINE_PROJECT",
    "/scratch/hr492/michaelides-share/hr492/Projects/tartine_project",
)).resolve()
PLOTS = PROJECT / "calculations/gen_9_work/RDF_species_analysis/plots"
sys.path.insert(0, str(PLOTS))
import RDF_states_dossier as dossier
import surface_xy


REFERENCE_TOLERANCE = 0.1  # Å. Matches the saved XY analysis.
CUTOFF = 0.1  # Waters per nm². Apply before rounding for display.


def pack(values):
    """Pack a C-order array as little-endian float32 for the browser."""
    return base64.b64encode(np.asarray(values, dtype="<f4").tobytes()).decode("ascii")


def heatmap(total, states, edges, sigma, mode):
    if not np.array_equal(total, np.sum(list(states.values()), axis=0)):
        raise ValueError("State histograms do not sum to the total")
    if not total.sum():
        raise ValueError("No observations")
    return {
        "shape": total.shape,
        "edges": [axis.tolist() for axis in edges],
        "samples": int(total.sum()),
        "total": pack(gaussian_filter(total.astype(float), sigma, mode=mode)),
        "states": {
            code: pack(gaussian_filter(values.astype(float), sigma, mode=mode))
            for code, values in states.items() if values.any()
        },
    }


def load_slab(material):
    """Load the starting structure that the registry dots come from."""
    directory = dossier.TRAJECTORIES / material.metadata["replicas"][0]
    path = directory / f"{material.name}.pdb"
    if not path.is_file():
        path = sorted(directory.glob("*.pdb"))[0]
    return dossier.ase.io.read(path, format="proteindatabank")


def reference_energies(material, states, kbt):
    """Free energies of the entirely contact-layer panels, which set the family color scale."""
    fields = [states[code] for code in dossier.selected_states(material, dossier.CONTACT)]
    fields.append(np.sum([states[code] for code in dossier.CONTACT if code in states], axis=0))
    energies = []
    for counts in fields:
        if counts.sum() <= 0:
            continue
        smooth = gaussian_filter(counts.astype(float), dossier.XY_SMOOTH_SIGMA, mode="wrap")
        energy = kbt * (np.log(smooth.max()) - np.log(np.maximum(smooth, np.finfo(float).tiny)))
        energies.append(energy[energy <= dossier.XY_WHITE_ABOVE_MEV])
    return energies


def xy_distribution(material):
    if material.xy_path is None:
        raise ValueError(material.note)
    with np.load(material.xy_path, allow_pickle=False) as data:
        states = {
            code: data[f"contact_xy_counts__state_{code}"].sum(axis=0)
            for code in material.counts
        }
        edges = (data["u_bins"], data["v_bins"])
        cell = data["primitive_cell"][:2, :2]
        origin = data["origin_shift"]
        temperature = float(data["temperature"])
        contact_bounds = data["contact_z_bounds"].tolist()
    sliding = material.name in surface_xy.SLIDING
    slab = load_slab(material)
    if sliding:
        rebuilt = surface_xy.realigned_counts(
            material, slab, PLOTS.parent / "visualisation/new_rdf_species_ovito_trajectories",
            REFERENCE_TOLERANCE)
        states = {code: rebuilt[int(code)] for code in states}
    rotation = dossier.XY_ROTATIONS.get(material.name, 0.0)
    x, y = dossier.rotate_xy(cell[:, 0], cell[:, 1], rotation)
    geometry = dossier.xy_fields(material, dossier.CONTACT,
                                  dossier.selected_states(material, dossier.CONTACT))
    kbt = 1000 * dossier.KB_EV_PER_K * temperature
    if sliding:
        reference = reference_energies(material, states, kbt)
    else:
        reference = [field.compressed() for field in geometry["fields"].values()
                     if field is not None]
    result = heatmap(np.sum(list(states.values()), axis=0), states, edges,
                     dossier.XY_SMOOTH_SIGMA, "wrap")
    result.update(
        axes=np.column_stack((x, y)).tolist(),
        registry=geometry["registry"].tolist(),
        shifts=dossier.xy_tile_shifts(geometry),
        area=float(abs(np.linalg.det(cell))),
        kbt=kbt,
        limit=dossier.XY_LIMIT,
        maskAbove=dossier.XY_WHITE_ABOVE_MEV,
        contactBounds=contact_bounds,
        source=str(material.xy_path.relative_to(PROJECT)),
    )
    if sliding:
        result["realigned"] = True
    surface = surface_xy.surface_atoms(
        slab, cell, origin, lambda x, y: dossier.rotate_xy(x, y, rotation))
    return result, reference, surface


def orientation_distribution(material, kbt):
    with np.load(material.path / "state_euler.npz", allow_pickle=False) as data:
        states = {int(panel[6:]): values for panel, values in zip(data["panels"], data["counts"])
                  if panel.startswith("state_")}
        total = data["counts"][list(data["panels"]).index("total")]
        edges = (data["pitch_edges_deg"], data["roll_edges_deg"])
    sigma = float(material.metadata.get("settings", {}).get("euler_smooth_sigma", 6))
    result = heatmap(total, states, edges, sigma, "reflect")
    result["kbt"] = kbt
    return result


def height_distribution(material):
    with np.load(material.path / "state_density.npz", allow_pickle=False) as data:
        z = data["z_A"]
        profiles = dict(zip(data["curves"], np.moveaxis(data["density_g_cm3"], 1, 0)))
    total = profiles.pop("total")
    if not np.allclose(total, np.sum(list(profiles.values()), axis=0), atol=1e-10):
        raise ValueError("Species height profiles do not sum to the total")
    return ({
        "z": z.tolist(),
        "total": pack(total),
        "states": {int(label[6:]): pack(profile) for label, profile in profiles.items()
                   if profile.any()},
    }, float(total[:, (z >= 0) & (z <= 6)].max()))


def contact_densities(material):
    """Contact-layer waters per nm² for every state, including those below the cutoff."""
    area_sum = 0.0
    for replica in material.metadata["replicas"]:
        with np.load(material.path / f"{replica}_geometry.npz", allow_pickle=False) as data:
            area_sum += float(data["area_A2"].sum())
    with (material.path / "state_distribution.csv").open(newline="") as handle:
        return {int(row["state"]): 100 * int(row["count"]) / area_sum
                for row in csv.DictReader(handle) if row["population"] == "contact"}


def contact_species(material):
    densities = contact_densities(material)
    return [
        {
            "id": code,
            "name": dossier.state_label(material, code),
            "density": density,
            "color": dossier.PROFILE_COLORS[code] if code < len(dossier.PROFILE_COLORS) else "#536273",
            "dash": ([], [7, 4], [8, 3, 2, 3])[code % 3],
        }
        for code, density in sorted(densities.items(), key=lambda pair: (-pair[1], pair[0]))
        if density > CUTOFF
    ]


def export_interface(material):
    bundle = {"id": material.name, "errors": {}, "species": []}
    xy_reference, z_reference, surface = [], 0.0, None
    if material.counts is None:
        bundle["errors"] = dict.fromkeys(("xy", "height", "orientation"), material.note)
        return bundle, xy_reference, z_reference, surface

    bundle["species"] = contact_species(material)
    bundle["source"] = str(material.path.relative_to(PROJECT))
    bundle["replicas"] = material.metadata["replicas"]
    try:
        bundle["xy"], xy_reference, surface = xy_distribution(material)
    except (ValueError, OSError, KeyError) as error:
        bundle["errors"]["xy"] = str(error)
    try:
        bundle["height"], z_reference = height_distribution(material)
    except (ValueError, OSError, KeyError) as error:
        bundle["errors"]["height"] = str(error)
    try:
        # The dossier uses 330 K for orientation families without matching XY metadata.
        kbt = bundle.get("xy", {}).get("kbt", 1000 * dossier.KB_EV_PER_K * 330)
        bundle["orientation"] = orientation_distribution(material, kbt)
    except (ValueError, OSError, KeyError) as error:
        bundle["errors"]["orientation"] = str(error)
    if material.name in surface_xy.RECONSTRUCTED:
        # The map still counts towards the family color scale, but is never exported.
        bundle.pop("xy", None)
        bundle["errors"]["xy"] = surface_xy.RECONSTRUCTED_NOTE
        surface = None
    return bundle, xy_reference, z_reference, surface


def save(path, data):
    """Publish complete files so a local server can safely read during an export."""
    with NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        staged = Path(handle.name)
        try:
            handle.write(data)
            handle.close()
            staged.chmod(0o644)
            staged.replace(path)
        finally:
            staged.unlink(missing_ok=True)


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def export(output, pilot):
    output.mkdir(parents=True, exist_ok=True)
    palette = np.round(dossier.matplotlib.colormaps["inferno"](np.linspace(0, 1, 256))[:, :3] * 255)
    manifest = {"version": 1, "cutoff": CUTOFF, "palette": palette.astype(int).tolist(), "families": []}
    for family_id, family_name, names in dossier.GROUPS:
        entries, xy_references = [], []
        z_reference = 0.0
        # Au(110) has a complete Gen IX RDF run but was not plotted in the dossier.
        explorer_names = ("Au_110", *names) if family_id == "metal_110" else names
        for name in explorer_names:
            if pilot and name not in ("graphene_", "Pt_111", "NaCl_"):
                continue
            material = dossier.load_material(name)
            bundle, xy_reference, z_max, surface = export_interface(material)
            raw = encode(bundle)
            revision = hashlib.sha256(raw).hexdigest()[:12]
            filename = f"{name}.{revision}.json.gz"
            if not (output / filename).is_file():
                save(output / filename, gzip.compress(raw, compresslevel=6, mtime=0))
            entry = {"id": name, "name": material.label, "file": filename}
            if material.counts is not None:
                densities = contact_densities(material)
                entry["partiallyBulk"] = sum(densities.get(code, 0.0) for code in dossier.PARTIAL)
                entry["contactTop"] = material.metadata["contact_bounds_A"][1]
            if surface:
                entry["surface"] = surface
            entries.append(entry)
            if name in names:
                xy_references.extend(xy_reference)
            z_reference = max(z_reference, z_max)
            print(f"{material.label}: {', '.join(bundle['errors']) + ' unavailable' if bundle['errors'] else 'ready'}",
                  flush=True)
        if entries:
            finite = np.concatenate(xy_references) if xy_references else np.array([])
            xy_max = float(np.clip(np.percentile(finite, 97), 50, 200)) if finite.size else 200
            manifest["families"].append({
                "id": family_id,
                "name": family_name,
                "interfaces": entries,
                "xyMax": xy_max,
                "zMax": float(np.ceil(1.08 * z_reference * 2) / 2) if z_reference else 1.0,
            })
    save(output / "manifest.json", encode(manifest) + b"\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=REPO / "public/data")
    parser.add_argument("--pilot", action="store_true", help="Export graphene, Pt(111) and NaCl only")
    args = parser.parse_args()
    export(args.output, args.pilot)


if __name__ == "__main__":
    main()
