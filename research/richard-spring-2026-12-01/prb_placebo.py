"""Recheck the Richard Spring surface signal on the same matched coordinates."""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np


ROOT = Path(__file__).resolve().parent
PROTOCOL = ROOT / "protocol.json"


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_table(path):
    return np.genfromtxt(path, delimiter=",", names=True, encoding="utf-8", ndmin=1)


def block_summary(values, coordinates, width, shift, config):
    cells = np.floor((coordinates + shift) / width).astype(int)
    _, index, counts = np.unique(cells, axis=0, return_inverse=True, return_counts=True)
    sums = np.bincount(index, weights=values)
    means = sums / counts
    rng = np.random.default_rng(config["bootstrap_seed"] + width + shift)
    draws = rng.integers(0, len(counts), (config["bootstrap_replicates"], len(counts)))
    resampled = sums[draws].sum(axis=1) / counts[draws].sum(axis=1)
    omitted = None
    if len(counts) > 1:
        omitted = (sums.sum() - sums) / (counts.sum() - counts)
        omitted = [float(omitted.min()), float(omitted.max())]
    return {
        "width_m": width, "grid_shift_m": shift, "blocks": len(counts),
        "median_block_pairs": float(np.median(counts)), "largest_block_pairs": int(counts.max()),
        "equal_weight_block_mean_c": float(means.mean()),
        "positive_block_fraction": float(np.mean(means > 0)),
        "pair_weighted_block_resampling_95_c": np.quantile(resampled, (0.025, 0.975)).tolist(),
        "leave_one_block_out_range_c": omitted,
    }


def describe(values, coordinates, config):
    if not len(values):
        return {"pairs": 0}
    return {
        "pairs": len(values), "mean_c": float(values.mean()),
        "quartiles_c": np.quantile(values, (0.25, 0.5, 0.75)).tolist(),
        "pair_fraction_positive": float(np.mean(values > 0)),
        "blocks": [
            block_summary(values, coordinates, width, shift, config)
            for width in config["block_sizes_m"]
            for shift in (0, width // 2)
        ],
    }


def block_5km(record):
    return next(row for row in record["blocks"] if row["width_m"] == 5000 and row["grid_shift_m"] == 0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--archive", type=Path, default=ROOT / "inputs" / "matched-pixels.csv")
    parser.add_argument("--scenes", type=Path, default=ROOT / "prb-extra-scenes.csv")
    parser.add_argument("--spatial-only", action="store_true")
    args = parser.parse_args()
    config = json.loads(PROTOCOL.read_text(encoding="utf-8"))["prb"]
    archive_path = args.archive
    pairs = read_table(archive_path)

    def inside_minus_reference(field):
        return pairs[f"inside_{field}"] - pairs[f"reference_{field}"]

    midpoints = np.column_stack([
        (pairs[f"inside_{axis}_m"] + pairs[f"reference_{axis}_m"]) / 2
        for axis in ("easting", "northing")
    ])
    archived_change = (
        inside_minus_reference("post_temperature_c") - inside_minus_reference("pre_temperature_c")
    )
    np.testing.assert_allclose(archived_change, pairs["difference_in_change_c"], rtol=0, atol=1e-9)
    limits = config["tight_matching_max"]
    tight_balance = (
        (np.hypot(inside_minus_reference("easting_m"), inside_minus_reference("northing_m"))
         <= limits["distance_m"])
        & (np.abs(inside_minus_reference("elevation_m")) <= limits["elevation_m"])
        & (np.abs(inside_minus_reference("slope_deg")) <= limits["slope_deg"])
        & (np.abs(inside_minus_reference("pre_ndvi")) <= limits["ndvi"])
        & (np.abs(inside_minus_reference("pre_temperature_c")) <= limits["prefire_temperature_c"])
    )
    receipt = {
        "protocol_sha256": sha256(PROTOCOL), "archive_csv_sha256": sha256(archive_path),
        "archive_august_all": describe(archived_change, midpoints, config),
        "archive_august_tighter_matches": describe(archived_change[tight_balance],
                                                  midpoints[tight_balance], config),
        "scope": "Surface-temperature contrasts for one incident. Midpoint-block resampling "
                 "describes spatial sensitivity in the selected matches. Local weather, surface "
                 "changes and subsurface ignition are unresolved.",
    }
    if not args.spatial_only:
        sampling = json.loads(args.scenes.with_name("prb-sampling.json").read_text(encoding="utf-8"))
        if (sampling["archive_csv_sha256"] != receipt["archive_csv_sha256"]
                or sampling["extra_scenes_csv_sha256"] != sha256(args.scenes)
                or sampling["protocol_sha256"] != receipt["protocol_sha256"]):
            raise ValueError("Scene or archive bytes differ from the sampling receipt.")
        extra = read_table(args.scenes)
        np.testing.assert_array_equal(extra["archived_row"], np.arange(len(pairs)))
        day_ok = {}
        day_gap = {}
        for key in config["scene_ids"]:
            valid = (extra[f"{key}_inside_ok"] == 1) & (extra[f"{key}_reference_ok"] == 1)
            gap = extra[f"{key}_inside_c"] - extra[f"{key}_reference_c"]
            if not np.all(np.isfinite(gap[valid])) or int(valid.sum()) != sampling["scenes"][key]["usable_pairs"]:
                raise ValueError(f"Scene samples contradict the retrieval count for {key}.")
            day_ok[key] = valid
            day_gap[key] = gap
        july_mask = day_ok["july03"] & day_ok["july19"]
        sept_mask = day_ok["september21"]
        common = july_mask & sept_mask
        placebo = day_gap["july19"] - day_gap["july03"]
        september = day_gap["september21"] - inside_minus_reference("pre_temperature_c")
        contrasts = {"july03_to_july19": placebo, "aug04_to_aug29": archived_change,
                     "aug04_to_sep21": september}
        common_estimates = {name: describe(values[common], midpoints[common], config)
                            for name, values in contrasts.items()}
        pairs_fraction = float(common.mean())
        passes_coverage = (pairs_fraction >= config["min_common_fraction"]
                           and block_5km(common_estimates["aug04_to_aug29"])["blocks"]
                           >= config["min_common_5km_blocks"])
        gates = {"common_coverage": passes_coverage}
        if passes_coverage:
            august = common_estimates["aug04_to_aug29"]
            late = common_estimates["aug04_to_sep21"]
            background = common_estimates["july03_to_july19"]
            gates.update({
                "positive_august_at_5km": block_5km(august)["pair_weighted_block_resampling_95_c"][0] > 0,
                "positive_september_at_5km": block_5km(late)["pair_weighted_block_resampling_95_c"][0] > 0,
                "smaller_prefire_contrast": (
                    abs(background["mean_c"])
                    < config["max_prefire_fraction_of_august_contrast"] * abs(august["mean_c"])
                ),
            })
        receipt.update({
            "scene_sampling_sha256": sha256(args.scenes.with_name("prb-sampling.json")),
            "scene_individual_pair_counts": {key: int(mask.sum()) for key, mask in day_ok.items()},
            "common_fraction": pairs_fraction, "common_pairs": int(common.sum()),
            "common_estimates": common_estimates,
            "jul03_to_jul19_own_coverage": describe(placebo[july_mask], midpoints[july_mask], config),
            "aug04_to_sep21_own_coverage": describe(september[sept_mask], midpoints[sept_mask], config),
            "screen_gates": gates, "full_screen_passed": passes_coverage and all(gates.values()),
        })
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "prb-results.json").write_text(
        json.dumps(receipt, indent=2, allow_nan=False) + "\n", encoding="utf-8"
    )
    print(f"August archived mean {archived_change.mean():.4f} C over {len(pairs)} pairs")
    tight = receipt["archive_august_tighter_matches"]
    print(f"Tighter archive selection {tight.get('mean_c', float('nan')):.4f} C over {tight['pairs']} pairs")
    for name, record in receipt.get("common_estimates", {}).items():
        print(f"{name}: {record.get('mean_c', float('nan')):.4f} C over {record['pairs']} common pairs")
    print(f"Screen gates: {receipt.get('screen_gates', 'spatial-only')}")


if __name__ == "__main__":
    main()
