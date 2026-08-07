"""Audit the formal 8090 campus integration without mutating either tree."""

from __future__ import annotations

import json
import os
from pathlib import Path


FORMAL_ROOT = Path(os.environ.get("MONITOR_FORMAL_ROOT", r"C:\监控管理max-shell"))
ZIP_ROOT = FORMAL_ROOT / "building_model" / "zip"
CAMPUS_ROOT = ZIP_ROOT / "campus3d"


def read_text(path: Path) -> str:
    assert path.is_file(), f"missing formal asset: {path}"
    return path.read_text(encoding="utf-8")


def main() -> None:
    viewer = read_text(ZIP_ROOT / "viewer.html")
    campus_jsx = read_text(ZIP_ROOT / "campus.jsx")
    wall_jsx = read_text(ZIP_ROOT / "wall.jsx")
    app_js = read_text(CAMPUS_ROOT / "app.js")
    index_html = read_text(CAMPUS_ROOT / "index.html")
    scene = json.loads(read_text(CAMPUS_ROOT / "data" / "campus_scene.json"))

    assert "campus3d/index.html" in campus_jsx
    assert "window.LegacyCampusView" in campus_jsx
    assert "window.CampusView = Campus3DView" in campus_jsx
    assert "campus:open-camera" in campus_jsx
    assert "registerOutdoorCamera" in wall_jsx
    assert "onOpenCamera={enterOutdoorCamera}" in wall_jsx
    assert "wall.css?v=60" in viewer
    assert "campus.jsx?v=4" in viewer
    assert "wall.jsx?v=60" in viewer

    assert index_html.count("<canvas") == 1
    assert app_js.count("new THREE.WebGLRenderer") == 1
    assert "gb: item.gb" in app_js
    assert "type: item.type" in app_js
    assert "variant" not in index_html

    assert [item["id"] for item in scene["buildings"]] == ["B1", "B2", "B5", "B8", "B9"]
    assert [item["id"] for item in scene["underground"]] == ["B2", "B3", "B4"]
    assert scene["outdoor_cameras"]["official_total"] == 101
    assert scene["outdoor_cameras"]["positioned_official"] == 94
    assert len(scene["outdoor_cameras"]["cameras"]) == 94
    assert scene["coordinate_contract"]["building_manual_offsets"] == 0
    assert scene["coordinate_contract"]["camera_coordinate_modifications"] == 0

    b5 = next(item for item in scene["buildings"] if item["id"] == "B5")
    assert b5["geometry_source"] == "P1_FLOOR_GROUPS"
    assert [group["id"] for group in b5["floor_groups"]] == ["1F", "2F", "3F", "4F-5F"]
    assert all(not group["manual_registration"] for group in b5["floor_groups"])

    print("PASS: formal 8090 campus integration contract satisfied")


if __name__ == "__main__":
    main()
