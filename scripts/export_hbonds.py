#!/usr/bin/env python3
"""Export the saved Gen IX H bonds and H-bond rings for the 3D view.

Nothing is recalculated. Each saved bond is matched to its hydrogen, and every bond and
ring is checked against the source trajectory. Any disagreement stops the export.
"""

import argparse
import base64
import csv
import gzip
import hashlib
import json
import os
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

# One thread per worker. Set before NumPy loads.
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")
import numpy as np  # noqa: E402

from export_trajectories import PROJECT, RDF, REPO, SOURCE, STATES, read_extxyz, write  # noqa: E402

WORK = PROJECT / "calculations/gen_9_work"
HBONDS = WORK / "analysing_simulations/analysis_outputs/Gen IX/hbond_data"
RINGS = WORK / "H_bond_ring_analysis/analysis/outputs/Gen IX/full_network_3-10_9c7f16175e"

# The analysis criterion: donor O to acceptor O, H to acceptor O, and the H-O-O angle.
OO_MAX, HO_MAX, ANGLE_MAX = 3.5, 2.5, 30
TOLERANCE = 1e-4  # Å. The source coordinates are rounded in the text files.


def pack(values, dtype="<i2"):
    values = np.asarray(values)
    info = np.iinfo(dtype)
    if values.size and (values.min() < info.min or values.max() > info.max):
        raise ValueError(f"Values do not fit in {dtype}")
    return base64.b64encode(values.astype(dtype).tobytes()).decode("ascii")


def nearest_image(vectors, cell):
    """Shortest periodic vector in x and y, exact below half the cell's narrowest width."""
    fractional = vectors @ np.linalg.inv(cell)
    fractional[..., :2] -= np.round(fractional[..., :2])
    return fractional @ cell


def bonding_hydrogens(positions, cell, hydrogens, donors, acceptors):
    """Find the hydrogen in each bond, as the analysis does, and check the criterion."""
    to_donor = np.linalg.norm(nearest_image(positions[hydrogens][None] - positions[donors][:, None], cell), axis=-1)
    to_acceptor = np.linalg.norm(nearest_image(positions[hydrogens][None] - positions[acceptors][:, None], cell), axis=-1)
    reach = HO_MAX + TOLERANCE
    length = np.where((to_donor < reach) & (to_acceptor < reach), to_donor + to_acceptor, np.inf)
    best = length.argmin(axis=1)
    rows = np.arange(len(donors))
    chosen = hydrogens[best]
    oo = nearest_image(positions[acceptors] - positions[donors], cell)
    oh = nearest_image(positions[chosen] - positions[donors], cell)
    distance = np.linalg.norm(oo, axis=1)
    cosine = (oo * oh).sum(axis=1) / distance / np.linalg.norm(oh, axis=1)
    if (not np.isfinite(length[rows, best]).all() or (distance > OO_MAX + TOLERANCE).any()
            or (cosine < np.cos(np.radians(ANGLE_MAX + 0.01))).any()
            or (to_acceptor[rows, best] < to_donor[rows, best] - TOLERANCE).any()):
        raise ValueError("A saved bond does not meet the H-bond criterion in this trajectory")
    return chosen


def load_rings(name, replica, raw):
    """Read one replica's rings, grouped by frame."""
    folder = RINGS / name
    metadata = json.loads((folder / "metadata.json").read_text())
    if metadata["status"] != "complete" or metadata["sampling"][replica]["original_frames"] != raw.tolist():
        raise ValueError(f"{name}: the ring analysis covers different frames")
    with (folder / "frame_audit.csv").open() as handle:
        expected = {int(row["original_frame_index"]): int(row["retained_count"])
                    for row in csv.DictReader(handle) if row["replica"] == replica}
    rings = {int(frame): [] for frame in raw}
    with gzip.open(folder / "rings.jsonl.gz", "rt") as handle:
        for line in handle:
            ring = json.loads(line)
            if ring["replica"] == replica:
                rings[ring["original_frame_index"]].append(ring)
    if {frame: len(found) for frame, found in rings.items()} != expected:
        raise ValueError(f"{name}: ring counts disagree with the ring analysis")
    return [rings[int(frame)] for frame in raw]


def build(name, number):
    replica = f"{name}_{number}"
    elements, _, cell, raw, positions, _ = read_extxyz(SOURCE / f"{replica}_rdf_species_v3_coloured.extxyz")
    path = HBONDS / f"{name}_hbond_donor_acceptor_data_stride_10.json"
    metadata = json.loads(path.with_name(path.name + ".metadata.json").read_text())
    key = next(key for key, entry in metadata["trajectory_index_map"].items() if entry["directory"] == replica)
    if metadata["angle_cut"] != ANGLE_MAX or not metadata["include_substrate"]:
        raise ValueError(f"{name}: unexpected H-bond settings")
    saved = json.loads(path.read_text())[key]
    if len(saved) != len(raw):
        raise ValueError(f"{name}: the H-bond data cover a different number of frames")
    with np.load(RDF / STATES.format(name) / f"{replica}_discrete_states.npz", allow_pickle=False) as data:
        oxygens = data["water_O_indices"].tolist()
    water = set(oxygens)
    slot = {atom: i for i, atom in enumerate(oxygens)}
    hydrogens = np.flatnonzero(elements == "H")
    widths = 1 / np.linalg.norm(np.linalg.inv(cell[:2, :2]), axis=0)
    if widths.min() < 2 * OO_MAX + 0.1:
        raise ValueError(f"{name}: the cell is too narrow for nearest_image")
    inverse = np.linalg.inv(cell)

    counts, bonds, ring_counts, sizes, members = [], [], [], [], []
    surface = 0
    for frame, (index, rings) in enumerate(zip(raw, load_rings(name, replica, raw))):
        found = saved[str(int(index - raw[0]))]
        # The same atoms must be in the same places as in the trajectory.
        donors = np.array([int(atom) for atom in found])
        offset = (positions[frame, donors] - [entry["donor_position"] for entry in found.values()]) @ inverse
        offset[:, :2] -= np.round(offset[:, :2])
        offset = offset @ cell
        if np.abs(offset[:, :2]).max() > TOLERANCE or np.ptp(offset[:, 2]) > TOLERANCE:
            raise ValueError(f"{name}: H-bond positions disagree with the trajectory in frame {index}")
        # Bonds within the surface are left out.
        pairs = np.array(sorted((int(donor), int(acceptor)) for donor, entry in found.items()
                          for acceptor in entry["acceptors"] if int(donor) in water or int(acceptor) in water))
        if (elements[pairs] != "O").any():
            raise ValueError(f"{name}: a bond does not join two oxygens")
        chosen = bonding_hydrogens(positions[frame], cell, hydrogens, pairs[:, 0], pairs[:, 1])
        bonds.append(np.column_stack((pairs[:, 0], chosen, pairs[:, 1])))
        counts.append(len(pairs))
        surface += sum((donor in water) != (acceptor in water) for donor, acceptor in pairs.tolist())

        known = {frozenset(pair) for pair in pairs.tolist()}
        for ring in rings:
            nodes = ring["nodes"]
            edges = zip(nodes, nodes[1:] + nodes[:1])
            if len(nodes) != ring["size"] or not all(frozenset(edge) in known for edge in edges):
                raise ValueError(f"{name}: a ring uses a bond that was not saved")
            sizes.append(len(nodes))
            members.extend(slot[node] for node in nodes)
        ring_counts.append(len(rings))
    donors, chosen, acceptors = np.concatenate(bonds).T
    return {
        "id": name,
        "replica": number,
        "atoms": len(elements),
        "bondCounts": counts,
        # Differences compress better: each donor from the previous one, each hydrogen from its donor.
        "donors": pack(np.diff(donors, prepend=0)),
        "hydrogens": pack(chosen - donors),
        "acceptors": pack(acceptors),
        "ringCounts": ring_counts,
        "ringSizes": pack(sizes, "u1"),
        # Positions in the trajectory's list of water oxygens.
        "ringMembers": pack(members, "u1"),
    }, surface > 0


def export(name, replica, output):
    """Write one interface's bonds and return its index entry and size."""
    content, surface = build(name, replica)
    raw = json.dumps(content, separators=(",", ":")).encode()
    filename = f"{name}.{hashlib.sha256(raw).hexdigest()[:12]}.json.gz"
    packed = gzip.compress(raw, compresslevel=9, mtime=0)
    write(output / filename, packed)
    summary = f"{len(packed) / 1e3:.0f} kB, {sum(content['bondCounts'])} bonds, {sum(content['ringCounts'])} rings"
    return {"file": filename, "surface": surface}, summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("interfaces", nargs="*", help="Interface IDs, such as Pt_111. Default: all")
    parser.add_argument("--replica", type=int, default=1)
    parser.add_argument("--jobs", type=int, default=8, help="Interfaces to export at once")
    parser.add_argument("--output", type=Path, default=REPO / "public/data/hbonds")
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
                index[name], summary = job.result()
                print(f"{name}: {summary}{', surface bonds' if index[name]['surface'] else ''}", flush=True)
            except Exception as error:
                failed.append(name)
                print(f"{name}: FAILED, {error!r}", flush=True)
    write(index_path, json.dumps(index, indent=1, sort_keys=True).encode() + b"\n")
    if failed:
        raise SystemExit(f"Not exported: {', '.join(sorted(failed))}")


if __name__ == "__main__":
    main()
