#!/usr/bin/env python3
"""Data and viewer contracts for the reusable T1 no-door floor pipeline."""

from __future__ import annotations

import json
import math
from pathlib import Path


TASK_DIR = Path(__file__).resolve().parent
OUTPUT_DIR = TASK_DIR / "output"


def load(floor: str) -> dict[str, object]:
    path = OUTPUT_DIR / f"T1_{floor}_scene.json"
    if not path.is_file():
        raise AssertionError(f"Missing generated scene: {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def assert_floor(floor: str, expected_cameras: int, expected_exterior: int) -> None:
    scene = load(floor)
    assert scene["schema"] == "t1-multifloor-authority-scene/v1"
    assert scene["building"]["floor"] == floor
    assert len(scene["footprint"]["points"]) == 12
    assert math.isclose(scene["dimensions"]["wall_height_m"], 2.8)
    assert scene["dimensions"]["runtime_wall_geometry"] == "single_vertical_plane"

    policy = scene["door_policy"]
    assert policy["mode"] == "closed_wall_no_runtime_doors"
    assert policy["render_doors"] is False
    assert policy["cut_wall_openings"] is False
    assert policy["review_markers"] is False
    assert policy["source_door_entities_read_only"] > 0
    assert policy["door_gap_closures"] > 0
    assert scene["doors"] == []
    assert scene["door_review_candidates"] == []

    walls = scene["walls"]
    wall_ids = [wall["id"] for wall in walls]
    assert len(walls) >= 150
    assert len(wall_ids) == len(set(wall_ids))
    assert all(wall["runtime_geometry"] == "single_vertical_plane" for wall in walls)
    assert all(
        abs(float(wall["x2_mm"]) - float(wall["x1_mm"])) <= 5.0
        or abs(float(wall["y2_mm"]) - float(wall["y1_mm"])) <= 5.0
        for wall in walls
    )
    wall_metrics = scene["metrics"]["wall_simplification"]
    assert wall_metrics["parallel_duplicate_pairs_after_global"] == 0
    assert wall_metrics["topology"]["short_dangling_spurs_after"] == 0
    assert wall_metrics["allow_non_orthogonal_walls"] is False

    cameras = scene["cameras"]
    assert len(cameras) == expected_cameras
    assert len({camera["id"] for camera in cameras}) == expected_cameras
    assert scene["metrics"]["cameras_on_exterior_perimeter"] == expected_exterior
    assert all(camera["placement"] != "rejected_outlier" for camera in cameras)
    assert scene["alignment"]["manual_coordinate_calibration"] is False
    assert scene["metrics"]["camera_matching"]["manual_coordinate_calibration"] is False
    assert scene["metrics"]["camera_matching"]["max_label_offset_mm"] <= 2500.0

    labels = scene["labels"]
    assert len(labels) >= 30
    forbidden_parts = ("井", "交换机房", "消防联动", "摄像机支架", "参见", "显示屏", "加固", "此处为")
    assert all(not any(part in label["text"] for part in forbidden_parts) for label in labels)
    if floor == "1F":
        assert all(label["source_mapping"] == "paper_space_viewport_inverse" for label in labels)
        assert scene["alignment"]["security_minus_architecture_mm"] == [0.0, 0.0]
    elif floor == "5F":
        assert all(label["source_mapping"] == "model_space" for label in labels)
        dx, dy = scene["alignment"]["security_minus_architecture_mm"]
        assert abs(dx - 93146.777) < 1.0
        assert abs(dy + 137597.600) < 1.0
    else:
        assert floor == "4F"
        assert all(label["source_mapping"] == "model_space" for label in labels)
        dx, dy = scene["alignment"]["security_minus_architecture_mm"]
        assert abs(dx - 131985.627) < 1.0
        assert abs(dy + 68271.908) < 1.0

    qa = OUTPUT_DIR / f"T1_{floor}_qa.png"
    assert qa.is_file() and qa.stat().st_size > 50_000


def main() -> None:
    assert_floor("1F", 71, 0)
    assert_floor("4F", 73, 0)
    assert_floor("5F", 69, 2)
    viewer = (TASK_DIR / "viewer" / "app.js").read_text(encoding="utf-8")
    assert "createDoor" not in viewer
    assert "door_review_candidates" not in viewer
    assert "THREE.MOUSE.PAN" in viewer
    assert "deletedWallIds" in viewer
    print("PASS: T1 1F/4F/5F no-door closed-wall reusable contracts")


if __name__ == "__main__":
    main()
