#!/usr/bin/env python3
"""多楼栋批量场景的确定性合同测试。"""
from __future__ import annotations

import json
from pathlib import Path

TASK_DIR = Path(__file__).resolve().parent
OUTPUT_DIR = TASK_DIR / "output"
EXPECTED = 6 + 5 + 15 + 4


def main() -> None:
    manifest = json.loads((OUTPUT_DIR / "manifest.json").read_text(encoding="utf-8"))
    entries = manifest["entries"]
    assert not manifest["blocked"], manifest["blocked"]
    assert len(entries) == EXPECTED, len(entries)
    assert {entry["id"].split("_")[0] for entry in entries} == {"B2", "B5", "B8", "B9"}

    for entry in entries:
        scene = json.loads((OUTPUT_DIR / f"{entry['id']}_scene.json").read_text(encoding="utf-8"))
        assert scene["doors"] == [], entry["id"]
        assert scene["door_policy"]["render_doors"] is False
        assert scene["dimensions"]["wall_height_m"] == 2.8
        assert scene["quality"]["manual_coordinate_calibration"] is False
        assert scene["walls"], entry["id"]
        assert scene["cameras"], entry["id"]
        assert len(scene["walls"]) == entry["wall_count"]

    drafts = [entry for entry in entries if entry["id"].startswith("B9_")]
    assert drafts and all(entry["status"] == "security_only_draft" for entry in drafts)
    assert all(entry["source_architecture"] is None for entry in drafts)
    one_f = json.loads((OUTPUT_DIR / "B8_T6_1F_scene.json").read_text(encoding="utf-8"))
    assert any("XREF" in str(flag).upper() for flag in one_f["quality"]["flags"])
    print(f"PASS multi-building contract: {len(entries)} scenes; doors=0; wall_height=2.8m")


if __name__ == "__main__":
    main()
