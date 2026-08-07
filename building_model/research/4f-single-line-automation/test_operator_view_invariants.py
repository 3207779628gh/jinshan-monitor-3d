from __future__ import annotations

import json
import math
from pathlib import Path


ROOT = Path(__file__).resolve().parent
OUTPUT = ROOT / "output"
VARIANTS = ("precision", "monitor-clean")


def axis_error(a: list[float], b: list[float]) -> float:
    dx = abs(b[0] - a[0])
    dy = abs(b[1] - a[1])
    return min(dx, dy)


def main() -> None:
    failures: list[str] = []
    metrics = json.loads((OUTPUT / "metrics.json").read_text(encoding="utf-8"))
    contract = metrics["coordinate_contract"]

    if contract["camera_count"] != 73:
        failures.append(f'camera_count={contract["camera_count"]}, expected 73')
    if contract["camera_max_abs_delta_mm"] != 0.0:
        failures.append(
            f'camera_max_abs_delta_mm={contract["camera_max_abs_delta_mm"]}, expected 0.0'
        )
    if contract["manual_camera_calibration"]:
        failures.append("manual_camera_calibration must remain false")

    for slug in VARIANTS:
        footprint_path = OUTPUT / f"4f_{slug}_footprint.json"
        footprint = json.loads(footprint_path.read_text(encoding="utf-8"))
        points = footprint["points"]
        diagnostics = footprint["diagnostics"]
        svg = (OUTPUT / f"4f_{slug}.svg").read_text(encoding="utf-8")

        if diagnostics["mode"] != "orthogonal_h":
            failures.append(f"{slug}: outline mode is {diagnostics['mode']}, expected orthogonal_h")
        if len(points) != 12:
            failures.append(f"{slug}: outline has {len(points)} vertices, expected 12")
        if diagnostics["final_outline_source"] != "canonical_three_rectangle_h":
            failures.append(
                f"{slug}: final outline source is "
                f"{diagnostics['final_outline_source']}, expected canonical_three_rectangle_h"
            )
        if diagnostics["camera_outside_count"] != 0:
            failures.append(
                f"{slug}: {diagnostics['camera_outside_count']} camera points are outside"
            )

        errors = [
            axis_error(points[index], points[(index + 1) % len(points)])
            for index in range(len(points))
        ]
        max_axis_error = max(errors, default=0.0)
        if not math.isclose(max_axis_error, 0.0, abs_tol=1.0):
            failures.append(
                f"{slug}: outline contains a non-orthogonal edge "
                f"(axis error {max_axis_error:.1f} mm)"
            )

        if 'id="single-line-network"' in svg:
            failures.append(f"{slug}: internal wall/partition centerlines are still rendered")

    if failures:
        print("FAIL: operator-view invariants")
        for failure in failures:
            print(f"- {failure}")
        raise SystemExit(1)

    print("PASS: operator-view invariants")
    print("- both outlines are canonical 12-vertex orthogonal H polygons")
    print("- no internal wall/partition centerlines are rendered")
    print("- 73 cameras remain at zero coordinate delta and all are inside")


if __name__ == "__main__":
    main()
