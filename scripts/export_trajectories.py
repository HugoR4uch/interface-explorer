#!/usr/bin/env python3
"""Export compact browser trajectories from the species-labelled Gen IX extxyz files.

Every atom is wrapped into the cell in x and y. Species and contact-layer labels are
checked against the saved RDF analysis, and any disagreement stops the export.
"""

import argparse
import base64
from concurrent.futures import ProcessPoolExecutor, as_completed
import gzip
import hashlib
import json
import os
from pathlib import Path
import re

import numpy as np

REPO = Path(__file__).resolve().parent.parent
PROJECT = Path(os.environ.get(
    "TARTINE_PROJECT",
    "/scratch/hr492/michaelides-share/hr492/Projects/tartine_project",
)).resolve()
RDF = PROJECT / "calculations/gen_9_work/RDF_species_analysis"
SOURCE = RDF / "visualisation/new_rdf_species_ovito_trajectories"
STATES = "analysis_outputs/Gen IX/{0}/start_4000_stop_end_stride_10_replicas_all/atom_states_v3"

RESOLUTION = 0.01  # Å per integer step
SAVED_FRAME_PS = 0.1  # Time between consecutive original saved frames
BOND_MAX = 1.35  # Å, for O-H pairs outside intact water only
CONTACT = 32  # Added to a species code when the water is in the contact layer
DISSOCIATED = 255


def pack(values, dtype):
    """Pack frame-to-frame differences, which compress far better than raw values."""
    values = np.asarray(values, dtype=dtype)
    delta = values.copy()
    delta[1:] = values[1:] - values[:-1]  # Wraps modulo the integer size, as does the decoder
    return base64.b64encode(delta.astype(np.dtype(dtype).newbyteorder("<")).tobytes()).decode("ascii")


def read_extxyz(path):
    """Return elements, liquid mask, cell, raw frame numbers, positions and per-atom labels."""
    elements, liquid, cell, raw, positions, labels = None, None, None, [], [], []
    with path.open() as handle:
        while count := handle.readline():
            header = handle.readline()
            lattice = np.array(re.search(r'Lattice="([^"]+)"', header)[1].split(), float).reshape(3, 3)
            names = re.search(r"Properties=(\S+)", header)[1].split(":")
            column, offset = {}, 0
            for name, width in zip(names[::3], names[2::3]):
                column[name] = offset
                offset += int(width)
            rows = [handle.readline().split() for _ in range(int(count))]
            found = [row[column["species"]] for row in rows]
            if elements is None:
                elements, cell = found, lattice
                liquid = np.array([row[column["tags"]] == "1" for row in rows])
            if found != elements or not np.allclose(lattice, cell):
                raise ValueError(f"{path.name}: atoms or cell change during the trajectory")
            start = column["pos"]
            positions.append(np.array([row[start:start + 3] for row in rows], float))
            labels.append([(int(row[column["RDFWaterState"]]), int(row[column["ContactWater"]])) for row in rows])
            raw.append(int(re.search(r"RawFrame=(\d+)", header)[1]))
    return np.array(elements), liquid, cell, np.array(raw), np.array(positions), np.array(labels)


def wrap(positions, cell):
    """Wrap every atom into the cell in x and y. The slab direction is left alone."""
    fractional = positions @ np.linalg.inv(cell)
    fractional[..., :2] %= 1
    return fractional @ cell


def nearest_oxygen(positions, cell, hydrogens, oxygens):
    """Bond each hydrogen to its nearest oxygen (minimum image), or -1 if none is close."""
    delta = positions[hydrogens][:, None] - positions[oxygens][None]
    fractional = delta @ np.linalg.inv(cell)
    fractional[..., :2] -= np.round(fractional[..., :2])
    distance = np.linalg.norm(fractional @ cell, axis=-1)
    nearest = distance.argmin(axis=1)
    return np.where(distance.min(axis=1) < BOND_MAX, oxygens[nearest], -1)


def build(name, replica):
    elements, liquid, cell, raw, positions, labels = read_extxyz(
        SOURCE / f"{name}_{replica}_rdf_species_v3_coloured.extxyz")
    folder = RDF / STATES.format(name)
    with np.load(folder / f"{name}_{replica}_discrete_states.npz", allow_pickle=False) as data:
        saved = {key: data[key] for key in ("state", "contact", "original_frame_indices",
                                            "water_O_indices", "water_H_indices")}
    water = saved["water_O_indices"]
    state, contact = saved["state"].T, saved["contact"].T
    if not (np.array_equal(raw, saved["original_frame_indices"])
            and np.array_equal(labels[:, water, 0], state)
            and np.array_equal(labels[:, water, 1].astype(bool), contact)):
        raise ValueError(f"{name}: labels disagree with the saved analysis")

    # Hydrogens from the liquid, including any that left their water before the first frame,
    # and the oxygen each is bonded to per frame. Surface hydroxyls stay with the substrate.
    pairs = saved["water_H_indices"].transpose(1, 0, 2)
    intact = state >= 0
    hydrogens = np.union1d(pairs[intact], np.flatnonzero(liquid & (elements == "H")))
    if (elements[hydrogens] != "H").any() or (elements[water] != "O").any():
        raise ValueError(f"{name}: water indices do not point to O and H atoms")
    oxygens = np.flatnonzero(elements == "O")
    parents = np.full((len(raw), len(hydrogens)), -1)
    slot = np.full(len(elements), -1)
    slot[hydrogens] = np.arange(len(hydrogens))
    for frame in range(len(raw)):
        rows = intact[frame]
        parents[frame, slot[pairs[frame][rows]]] = water[rows][:, None]
        loose = np.flatnonzero(parents[frame] < 0)
        if loose.size:
            parents[frame, loose] = nearest_oxygen(positions[frame], cell, hydrogens[loose], oxygens)

    # Saved oxygen heights are relative to a surface that moves from frame to frame.
    with np.load(folder / f"{name}_{replica}_geometry.npz", allow_pickle=False) as data:
        heights = data["O_z_A"]
    surface = positions[:, water, 2] - heights
    low, high = json.loads((folder / "metadata.json").read_text())["contact_bounds_A"]
    within = (heights >= low) & (heights <= high)
    if np.nanmax(np.ptp(surface, axis=1)) > 0.001 or not np.array_equal(within[intact], contact[intact]):
        raise ValueError(f"{name}: contact-layer limits disagree with the saved flags")

    wrapped = wrap(positions, cell)
    steps = np.round(wrapped / RESOLUTION)
    if np.abs(steps).max() > 32767:
        raise ValueError(f"{name}: coordinates do not fit in 16 bits")
    codes = np.where(intact, state + CONTACT * contact, DISSOCIATED)
    interval = np.unique(np.diff(raw))
    if len(interval) != 1:
        raise ValueError(f"{name}: frames are not evenly spaced")
    return {
        "id": name,
        "replica": replica,
        "frames": len(raw),
        "firstFrame": int(raw[0]),
        "frameStep": int(interval[0]),
        "picoseconds": round(float(interval[0] * SAVED_FRAME_PS), 6),
        "resolution": RESOLUTION,
        "cell": cell.tolist(),
        "contactTop": np.round(surface.mean(axis=1) + high, 3).tolist(),
        "elements": elements.tolist(),
        "oxygens": water.tolist(),
        "hydrogens": hydrogens.tolist(),
        "positions": pack(steps, np.int16),
        "codes": pack(codes, np.uint8),
        "parents": pack(parents, np.int16),
    }


def write(path, data):
    staged = path.with_name(path.name + ".tmp")
    staged.write_bytes(data)
    staged.replace(path)


def export(name, replica, output):
    """Write one trajectory and return its filename and size."""
    raw = json.dumps(build(name, replica), separators=(",", ":")).encode()
    filename = f"{name}.{hashlib.sha256(raw).hexdigest()[:12]}.json.gz"
    packed = gzip.compress(raw, compresslevel=9, mtime=0)
    write(output / filename, packed)
    return filename, len(packed)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("interfaces", nargs="*", help="Interface IDs, such as Pt_111. Default: all")
    parser.add_argument("--replica", type=int, default=1)
    parser.add_argument("--jobs", type=int, default=6, help="Interfaces to export at once")
    parser.add_argument("--output", type=Path, default=REPO / "public/data/trajectories")
    args = parser.parse_args()
    if not args.interfaces:
        manifest = json.loads((REPO / "public/data/manifest.json").read_text())
        args.interfaces = [entry["id"] for family in manifest["families"] for entry in family["interfaces"]]
    args.output.mkdir(parents=True, exist_ok=True)
    index_path = args.output / "index.json"
    index = json.loads(index_path.read_text()) if index_path.is_file() else {}
    failed = []
    with ProcessPoolExecutor(args.jobs) as pool:
        jobs = {pool.submit(export, name, args.replica, args.output): name for name in args.interfaces}
        for job in as_completed(jobs):
            name = jobs[job]
            try:
                index[name], size = job.result()
                print(f"{name}: {size / 1e6:.1f} MB", flush=True)
            except Exception as error:
                failed.append(name)
                print(f"{name}: FAILED, {error}", flush=True)
    write(index_path, json.dumps(index, indent=1, sort_keys=True).encode() + b"\n")
    if failed:
        raise SystemExit(f"Not exported: {', '.join(sorted(failed))}")


if __name__ == "__main__":
    main()
