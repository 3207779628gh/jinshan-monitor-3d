"""判定地下层是否已经与室外总图建立可验证的平面配准。"""

from __future__ import annotations

import json
from pathlib import Path


ROOT = Path(__file__).resolve().parent
DATA = json.loads((ROOT / "data" / "campus_scene.json").read_text(encoding="utf-8"))


def polygon_center(points: list[list[float]]) -> tuple[float, float]:
    return (
        sum(point[0] for point in points) / len(points),
        sum(point[1] for point in points) / len(points),
    )


surface_points = [
    point for building in DATA["buildings"] for point in building["raw_polygon_m"]
]
surface_center = polygon_center(surface_points)

print("地下层与地表楼栋配准诊断")
print(f"地表建筑原始坐标中心: ({surface_center[0]:.3f}, {surface_center[1]:.3f}) m")

verified_modes = {"shared-world-coordinate", "verified-control-point-transform"}
unverified: list[str] = []

for floor in DATA["underground"]:
    raw_center = polygon_center(floor["raw_polygon_m"])
    delta = (
        raw_center[0] - surface_center[0],
        raw_center[1] - surface_center[1],
    )
    mode = floor["registration_mode"]
    print(
        f"{floor['id']}: 原始中心=({raw_center[0]:.3f}, {raw_center[1]:.3f}) m; "
        f"与地表原始中心差=({delta[0]:.3f}, {delta[1]:.3f}) m; "
        f"registration_mode={mode}"
    )
    if mode not in verified_modes:
        unverified.append(floor["id"])

if unverified:
    raise SystemExit(
        "FAIL: 地下层尚未建立可验证的地表对应关系: " + ", ".join(unverified)
    )

print("PASS: 地下层与地表楼栋已经建立可验证配准")
