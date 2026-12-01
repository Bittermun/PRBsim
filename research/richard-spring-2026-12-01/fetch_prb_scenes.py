"""Add unused Landsat dates to the archived Richard Spring matches."""

import argparse
import hashlib
import importlib.util
import json
from pathlib import Path

import numpy as np
import rasterio
from rasterio.transform import from_origin


ROOT = Path(__file__).resolve().parent
PROTOCOL = ROOT / "protocol.json"
BANDS = ("lwir11", "qa", "qa_pixel")


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_temperature_reader(path):
    spec = importlib.util.spec_from_file_location("prbsim_landsat_temperature", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--archive", type=Path, default=ROOT / "inputs" / "matched-pixels.csv")
    parser.add_argument("--ledger", type=Path, default=ROOT / "inputs" / "matched-landsat.json")
    parser.add_argument(
        "--reader", type=Path,
        default=ROOT / "inputs" / "prbsim_landsat_reader.py",
    )
    args = parser.parse_args()
    config = json.loads(PROTOCOL.read_text(encoding="utf-8"))["prb"]
    archived = args.archive
    ledger = args.ledger
    pairs = np.genfromtxt(archived, delimiter=",", names=True, encoding="utf-8", ndmin=1)
    grid_config = json.loads(ledger.read_text(encoding="utf-8"))["method"]
    west, south, east, north = grid_config["grid_bounds"]
    pixel = grid_config["pixel_m"]
    grid = {
        "crs": grid_config["crs"], "transform": from_origin(west, north, pixel, pixel),
        "width": round((east - west) / pixel), "height": round((north - south) / pixel),
    }

    reader = load_temperature_reader(args.reader)
    excluded_bits = sum(1 << bit for bit in config["qa_excluded_bits"])
    if (reader.QA_EXCLUDE != excluded_bits
            or reader.MAX_TEMPERATURE_UNCERTAINTY_K != config["max_temperature_uncertainty_k"]):
        raise ValueError("PRBsim reader quality gates differ from the frozen protocol.")

    grid_indexes = {}
    for side in ("inside", "reference"):
        row = np.floor((north - pairs[f"{side}_northing_m"]) / pixel).astype(int)
        col = np.floor((pairs[f"{side}_easting_m"] - west) / pixel).astype(int)
        if (np.any(row < 0) or np.any(row >= grid["height"])
                or np.any(col < 0) or np.any(col >= grid["width"])):
            raise ValueError(f"An archived {side} point is outside the original grid.")
        if not np.allclose(west + (col + 0.5) * pixel, pairs[f"{side}_easting_m"], rtol=0):
            raise ValueError("Archived eastings are not original grid centers.")
        if not np.allclose(north - (row + 0.5) * pixel, pairs[f"{side}_northing_m"], rtol=0):
            raise ValueError("Archived northings are not original grid centers.")
        grid_indexes[side] = (row, col)

    args.out.mkdir(parents=True, exist_ok=True)
    columns = [np.arange(len(pairs))]
    names = ["archived_row"]
    scenes = {}
    with rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
        GDAL_HTTP_TIMEOUT="25",
        GDAL_HTTP_MAX_RETRY="1",
    ):
        for key, scene_id in config["scene_ids"].items():
            scene = reader.item("landsat-c2-l2", scene_id)
            if scene["id"] != scene_id:
                raise ValueError(f"Catalog returned a different scene for {scene_id}.")
            surface, uncertainty, usable = reader.temperature(scene, grid)
            common = usable[grid_indexes["inside"]] & usable[grid_indexes["reference"]]
            for side, indexes in grid_indexes.items():
                columns.extend((surface[indexes], uncertainty[indexes], usable[indexes]))
                names.extend(f"{key}_{side}_{suffix}" for suffix in ("c", "st_qa_k", "ok"))
            scenes[key] = {
                "id": scene_id, "datetime": scene["properties"]["datetime"],
                "catalog_cloud_percent": scene["properties"].get("eo:cloud_cover"),
                "assets": {
                    band: {
                        "href": scene["assets"][band]["href"].split("?")[0],
                        "raster_bands": scene["assets"][band].get("raster:bands"),
                    } for band in BANDS
                },
                "usable_pairs": int(common.sum()),
            }
            print(f"{scene_id} sampled successfully, {common.sum()} usable pairs", flush=True)

    data_path = args.out / "prb-extra-scenes.csv"
    np.savetxt(data_path, np.column_stack(columns), delimiter=",",
               header=",".join(names), comments="", fmt="%.10g")
    receipt = {
        "protocol_sha256": sha256(PROTOCOL), "archive_csv_sha256": sha256(archived),
        "archive_ledger_sha256": sha256(ledger), "reader_sha256": sha256(args.reader),
        "extra_scenes_csv_sha256": sha256(data_path), "pairs": len(pairs),
        "grid": {key: grid_config[key] for key in ("crs", "grid_bounds", "pixel_m")},
        "rasterio_version": rasterio.__version__, "gdal_version": rasterio.__gdal_version__,
        "scenes": scenes,
    }
    (args.out / "prb-sampling.json").write_text(
        json.dumps(receipt, indent=2, allow_nan=False) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
