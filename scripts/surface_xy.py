"""Surface geometry in the P(x, y) frame, and P(x, y) maps realigned to that surface."""

from concurrent.futures import ProcessPoolExecutor
import re

import numpy as np

# These surfaces slide as a whole, by a different amount in each replica. The saved maps
# pool the replicas without lining them up, so they are rebuilt here.
SLIDING = ("graphene_", "BN_", "MoS2_", "MoSe2_", "WS2_", "WSe2_", "Au_111")
# No single surface cell describes these, so no map or surface is exported.
RECONSTRUCTED = ("Al2O3_0001", "Au_110")
RECONSTRUCTED_NOTE = (
    "P(x, y) is not available for this interface, because its surface reconstructs during the simulation."
)

SURFACE_DEPTH = 5.5  # Å below the highest atom
SAME_SITE = 0.05  # Å
TOP_LAYER = 0.35  # Å, as in the project's surface maps


def fold(positions, cell, origin):
    return (positions[..., :2] - origin[:2]) @ np.linalg.inv(cell)


def surface_atoms(slab, cell, origin, rotate):
    """Return [element, x, y, depth] for each distinct site in one primitive cell."""
    depth = slab.positions[:, 2].max() - slab.positions[:, 2]
    fractional = fold(slab.positions, cell, origin)
    copies = round(abs(np.linalg.det(slab.cell[:2, :2]) / np.linalg.det(cell)))
    symbols = slab.get_chemical_symbols()
    sites = []
    for atom in np.flatnonzero(depth <= SURFACE_DEPTH):
        for site in sites:
            offset = fractional[atom] - site["uv"]
            offset -= np.round(offset)
            if (symbols[atom] == site["element"] and abs(depth[atom] - site["depth"]) < SAME_SITE
                    and np.linalg.norm(offset @ cell) < SAME_SITE):
                site["count"] += 1
                break
        else:
            sites.append({"element": symbols[atom], "uv": fractional[atom],
                          "depth": depth[atom], "count": 1})
    if any(site["count"] != copies for site in sites):
        raise ValueError("The starting surface does not repeat with the primitive cell")
    result = []
    for site in sorted(sites, key=lambda item: item["depth"]):
        x, y = rotate(*((site["uv"] % 1) @ cell))
        result.append([site["element"], round(float(x), 3), round(float(y), 3),
                       round(float(site["depth"]), 3)])
    return result


def read_positions(path):
    """Read every frame's positions from an extxyz file."""
    frames = []
    with path.open() as handle:
        while count := handle.readline():
            names = re.search(r"Properties=(\S+)", handle.readline())[1].split(":")
            start = sum(int(width) for width in names[2:3 * names[::3].index("pos"):3])
            frames.append([handle.readline().split()[start:start + 3] for _ in range(int(count))])
    return np.array(frames, dtype=float)


def replica_counts(job):
    """Bin one replica as the saved analysis did, and again aligned to the starting surface."""
    trajectory, states_path, slab_positions, simulation_cell, saved, was_aligned = job
    positions = read_positions(trajectory)
    with np.load(states_path, allow_pickle=False) as data:
        oxygens, states, valid = data["water_O_indices"], data["state"].T, data["valid_water"].T
    size = len(slab_positions)
    depth = slab_positions[:, 2].max() - slab_positions[:, 2]
    height = positions[:, oxygens, 2] - positions[:, :size][:, depth <= 0.1, 2].mean(axis=1)[:, None]

    centres = 0.5 * (saved["z_bins"][:-1] + saved["z_bins"][1:])
    low, high = saved["contact_z_bounds"]
    inside = np.flatnonzero((centres >= low) & (centres <= high))
    bins = np.digitize(height, saved["z_bins"]) - 1
    keep = valid & (bins >= inside[0]) & (bins <= inside[-1])

    # The saved 2D maps hold one surface atom at its position in that replica's first frame.
    reference = np.flatnonzero(depth <= saved["reference_tolerance"])[0]
    old = positions[0, reference, :2] - positions[:, reference, :2] if was_aligned else np.zeros((len(positions), 2))

    # Realign using the mean displacement of the whole top layer from the starting structure.
    top = depth <= TOP_LAYER
    moved = positions[:, :size][:, top, :2] - slab_positions[top, :2]
    relative = (moved - moved[:, :1]) @ np.linalg.inv(simulation_cell)
    moved = moved[:, :1] + (relative - np.round(relative)) @ simulation_cell
    new = -moved.mean(axis=1)

    cell, origin = saved["primitive_cell"][:2, :2], saved["origin_shift"]
    results = []
    for shift in (old, new):
        uv = fold(positions[:, oxygens, :2] + shift[:, None], cell, origin) % 1
        results.append(np.array([
            np.histogram2d(*uv[keep & (states == code)].T, bins=(saved["u_bins"], saved["v_bins"]))[0]
            for code in saved["state_codes"]
        ]))
    return results


def realigned_counts(material, slab, trajectories, reference_tolerance):
    """Rebuild a map aligned to the surface, after reproducing the saved one."""
    keys = ("z_bins", "u_bins", "v_bins", "contact_z_bounds", "primitive_cell", "origin_shift", "state_codes")
    with np.load(material.xy_path, allow_pickle=False) as data:
        saved = {key: data[key] for key in keys}
        was_aligned = bool(data["account_for_substrate_xy_motion"])
        expected = np.array([data[f"contact_xy_counts__state_{code}"] for code in saved["state_codes"]])
    saved["reference_tolerance"] = reference_tolerance
    jobs = [(trajectories / f"{replica}_rdf_species_v3_coloured.extxyz",
             material.path / f"{replica}_discrete_states.npz", slab.positions,
             np.array(slab.cell)[:2, :2], saved, was_aligned)
            for replica in material.metadata["replicas"]]
    with ProcessPoolExecutor(len(jobs)) as pool:
        old, new = (np.array(part) for part in zip(*pool.map(replica_counts, jobs)))
    # Coordinates are stored to 8 decimals, so a rare water may fall across a bin edge.
    moved = np.abs(old.swapaxes(0, 1) - expected).sum() / 2
    if moved > 1e-4 * expected.sum() or not np.array_equal(old.sum(axis=(0, 2, 3)), expected.sum(axis=(1, 2, 3))):
        raise ValueError(f"{material.name}: could not reproduce the saved map ({moved:.0f} waters differ)")
    print(f"{material.label}: saved map reproduced ({moved:.0f} of {expected.sum():.0f} waters differ)")
    return dict(zip((int(code) for code in saved["state_codes"]), new.sum(axis=0)))
