"""园区分层 3D 原型的静态合同测试。"""

from __future__ import annotations

import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parent
DATA = json.loads((ROOT / "data" / "campus_scene.json").read_text(encoding="utf-8"))
MANIFEST = json.loads((ROOT / "data" / "source_manifest.json").read_text(encoding="utf-8"))
APP = (ROOT / "prototype-ui" / "app.js").read_text(encoding="utf-8")
HTML = (ROOT / "prototype-ui" / "index.html").read_text(encoding="utf-8")


def center(item):
    points = item["scene_polygon_m"]
    return (
        sum(point[0] for point in points) / len(points),
        sum(point[1] for point in points) / len(points),
    )


buildings = {item["id"]: item for item in DATA["buildings"]}
assert set(buildings) == {"B1", "B2", "B5", "B8", "B9"}
assert all(item["id"] not in buildings for item in DATA["excluded_buildings"])
assert {item["id"] for item in DATA["excluded_buildings"]} == {"B3"}
assert all(item not in buildings for item in ("B3", "B6", "B7"))

assert len(buildings["B1"]["scene_polygon_m"]) == 12
assert all(
    item["geometry_source"] == "OUTDOOR_PARKING"
    for building_id, item in buildings.items()
    if building_id != "B5"
)
assert buildings["B5"]["geometry_source"] == "P1_FLOOR_GROUPS"
assert buildings["B5"]["manual_floor_registration"] is False
assert [item["id"] for item in buildings["B5"]["floor_groups"]] == [
    "1F",
    "2F",
    "3F",
    "4F-5F",
]
assert all(len(item["scene_polygon_m"]) == 4 for item in buildings["B5"]["floor_groups"])
assert all(item["manual_geometry_offset_m"] == [0.0, 0.0] for item in buildings.values())
assert DATA["coordinate_contract"]["building_manual_offsets"] == 0
assert DATA["coordinate_contract"]["camera_coordinate_modifications"] == 0
assert DATA["review_overrides"] == []
assert json.loads((ROOT / "data" / "review_overrides.json").read_text(encoding="utf-8")) == []

site_details = DATA["site_details"]
assert site_details["source_key"] == "OUTDOOR_PARKING"
assert site_details["manual_geometry_offset_m"] == [0.0, 0.0]
detail_groups = {item["role"]: item for item in site_details["line_groups"]}
assert set(detail_groups) == {"roads", "parking", "greenery", "paving", "entrances"}
assert all(item["geometry_count"] > 0 for item in detail_groups.values())

outdoor = DATA["outdoor_cameras"]
assert outdoor["official_total"] == 101
assert outdoor["positioned_official"] == 94
assert outdoor["unpositioned_official"] == 7
assert outdoor["ledger_location_fallbacks"] == 4
assert outdoor["cad_only_pending"] == 4
assert outdoor["visible_cad_only_pending"] == 0
assert len(outdoor["cameras"]) == 94
assert all(item["verified"] for item in outdoor["cameras"])
assert all(item["coordinate_source"] == "OUTDOOR_SECURITY_CAD" for item in outdoor["cameras"])
assert all(item["rotation_source"] == "OUTDOOR_SECURITY_CAD" for item in outdoor["cameras"])
assert all("ip" not in item for item in outdoor["cameras"])
assert all("ip" not in item for item in outdoor["unpositioned"])

# 用户批准的屏幕方向：上排 8/9/1，下排 5/3/2；X 从左到右。
b8, b9, b1 = (center(buildings[item]) for item in ("B8", "B9", "B1"))
b5, b2 = (center(buildings[item]) for item in ("B5", "B2"))
assert b8[0] < b9[0] < b1[0]
assert b5[0] < b2[0]
assert max(b8[1], b9[1], b1[1]) < min(b5[1], b2[1])

underground = DATA["underground"]
assert [item["id"] for item in underground] == ["B2", "B3", "B4"]
assert len(underground) == 3
assert [item["display_explode"]["vertical_y_m"] for item in underground] == [-10.0, -20.0, -30.0]
assert all(item["raw_coordinates_preserved"] for item in underground)
assert all(not item["registration_verified"] for item in underground)
assert all(item["scene_coordinates_are_display_only"] for item in underground)
assert all(
    item["registration_mode"] == "display-center-alignment-unverified"
    for item in underground
)
assert underground[0]["geometry_mode"] == "wall-line-bbox"
assert underground[0]["draft"] is True
assert underground[1]["geometry_mode"] == "closed-polyline"
assert underground[2]["geometry_mode"] == "wall-polygon-envelope"

floors = {item["label"]: item for item in DATA["t1_floors"]}
assert set(floors) == {"1F", "2F", "3F", "4F", "5F"}
assert {label for label, item in floors.items() if item["availability"] == "ready"} == {
    "1F",
    "4F",
    "5F",
}
assert {label for label, item in floors.items() if item["availability"] == "pending"} == {
    "2F",
    "3F",
}
assert floors["1F"]["scene_source"].endswith("T1_1F_scene.json")
assert floors["4F"]["scene_source"].endswith("authority_4f_scene.json")
assert floors["5F"]["scene_source"].endswith("T1_5F_scene.json")
assert all("target" not in floors[label] for label in ("1F", "4F", "5F"))

assert set(MANIFEST["sources"]) == {
    "OUTDOOR_PARKING",
    "OUTDOOR_SECURITY",
    "CAMERA_LEDGER",
    "T1_4F",
    "T4_1F",
    "P1_1F",
    "P1_B2_B3",
    "T6_1F",
    "T3_SECURITY",
    "D_SECURITY",
    "D_PARKING",
}
assert all(len(item["sha256"]) == 64 for item in MANIFEST["sources"].values())
assert MANIFEST["semantic_mapping_evidence"]["geometry_manual_adjustment"] is False

assert HTML.count('<canvas id="campus-canvas"') == 1
assert APP.count("new THREE.WebGLRenderer") == 1
assert 'data-space-mode="surface"' in HTML
assert 'data-space-mode="underground"' in HTML
assert "variant-switcher" not in HTML
assert 'data-variant="A"' not in HTML
assert 'data-variant="B"' not in HTML
assert "const VIEW_CONFIG" in APP
assert "const VARIANTS" not in APP
assert "setSpaceMode" in APP
assert "siteDetailRoot" in APP
assert "outdoorCameraRoot" in APP
assert "updateSiteDetailLod" in APP
assert "openVerifiedOutdoorCamera" in APP
assert "gb: item.gb" in APP
assert "type: item.type" in APP
assert 'spaceMode = "surface"' in APP
assert "surfaceRoot.visible = spaceMode === \"surface\"" in APP
assert "undergroundRoot.visible = spaceMode === \"underground\"" in APP
assert "?variant=" not in (ROOT / "prototype-ui" / "README.md").read_text(encoding="utf-8")
assert "setT1Exploded" in APP
assert "focusBuilding" in APP
assert "focusUnderground" in APP
assert "focusFloorInScene" in APP
assert "buildFloorDetail" in APP
assert "controls.mouseButtons.RIGHT = THREE.MOUSE.PAN" in APP
assert not re.search(r"location\.(?:href|assign|replace)\s*=", APP)
assert "fetch(floor.scene_source" in APP
assert "viewMode = \"floor\"" in APP
assert "activateFloor" not in APP
assert "else focusFloorInScene(floor);" in APP

# 面向监控人员的楼栋详情保持精简，不显示建模审计字段。
for removed_label in (
    "用途",
    "楼层",
    "轮廓面积",
    "轮廓来源",
    "高度来源",
    "几何手调",
):
    assert f'["{removed_label}",' not in APP
assert "factsMarkup" not in APP
assert "不用于判断与地表楼栋的上下对应关系" in APP

print("PASS: 园区分层 3D 原型合同全部满足")
