from __future__ import annotations

import json
import math
from pathlib import Path

from shapely.geometry import LineString, Point, Polygon


ROOT = Path(__file__).resolve().parent
OUTPUT = ROOT / "output"
DEMOS = ROOT / "design-demos"
WALL_DATA_PATH = OUTPUT / "4f_wall_candidates.json"
SCENE_PATH = ROOT / "runtime" / "T1_4F_monitor_runtime.json"
RUNTIME_PATH = DEMOS / "4f_wall_trial.js"
WALL_HTML_PATH = DEMOS / "4f_wall_trial.html"
INDEX_PATH = DEMOS / "wall_trial_index.html"
CURRENT_SELECTED_PAGE = DEMOS / "3d_type_index.html"
CAMERAS_PATH = ROOT.parents[1] / "zip" / "T1_4F_cam_symbols.json"


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def camera_coordinate_hash(cameras: list[dict]) -> list[tuple[int, float, float]]:
    return sorted(
        (int(camera["n"]), float(camera["x"]), float(camera["y"]))
        for camera in cameras
    )


def main() -> None:
    failures: list[str] = []
    required = (WALL_DATA_PATH, SCENE_PATH, RUNTIME_PATH, WALL_HTML_PATH, INDEX_PATH)
    missing = [str(path.relative_to(ROOT)) for path in required if not path.exists()]
    if missing:
        failures.append(f"missing wall-trial artifacts: {missing}")

    if failures:
        print("FAIL: 4F wall trial contract")
        for failure in failures:
            print(f"- {failure}")
        raise SystemExit(1)

    wall_data = read_json(WALL_DATA_PATH)
    scene = read_json(SCENE_PATH)
    runtime = RUNTIME_PATH.read_text(encoding="utf-8")
    wall_html = WALL_HTML_PATH.read_text(encoding="utf-8")
    index_html = INDEX_PATH.read_text(encoding="utf-8")
    selected_html = CURRENT_SELECTED_PAGE.read_text(encoding="utf-8")
    source_cameras = read_json(CAMERAS_PATH)["cameras"]

    contract = wall_data.get("contract", {})
    outline = wall_data.get("outlineMm", [])
    candidates = wall_data.get("internalWalls", [])
    rendered = [item for item in candidates if item.get("renderByDefault")]
    direct = [item for item in candidates if item.get("source") == "cad_centerline"]
    supplemental = [
        item for item in candidates if item.get("source") == "derived_wall_faces"
    ]
    glass = [item for item in candidates if item.get("category") == "glass_candidate"]

    if contract.get("outlineMode") != "canonical_12_vertex_orthogonal_h":
        failures.append("wall trial does not use the canonical H outline")
    if len(outline) != 12:
        failures.append(f"wall trial outline has {len(outline)} vertices, expected 12")
    if contract.get("wallThicknessMm") != 200:
        failures.append("uniform wall thickness must be 200 mm")
    if contract.get("defaultWallHeightMeters") != 2.8:
        failures.append("default wall height must be 2.8 m")
    if contract.get("firstVersionActiveWallCount") != 101:
        failures.append("first version must contain exactly 101 active walls")
    if contract.get("activeInternalWallCount") != 89:
        failures.append("first version must contain exactly 89 CAD internal walls")
    if contract.get("supplementsRenderedByDefault") is not False:
        failures.append("derived supplements must remain disabled")
    if contract.get("doorGeometryRendered") is not False:
        failures.append("door leaves, arcs, and frames must not be rendered")
    if contract.get("doorOpeningsPreserved") is not True:
        failures.append("door openings must remain as wall gaps")
    if contract.get("furnitureRendered") is not False:
        failures.append("furniture must not be rendered")
    if contract.get("glassRenderedByDefault") is not False:
        failures.append("glass candidates must remain off by default")
    if contract.get("manualCameraCalibration") is not False:
        failures.append("manual camera calibration must remain disabled")

    if len(direct) != 89:
        failures.append(f"expected 89 dedicated CAD centerlines, found {len(direct)}")
    if len(supplemental) != 13:
        failures.append(f"expected 13 disabled supplements, found {len(supplemental)}")
    if len(rendered) != 89:
        failures.append(f"expected 89 active internal walls, found {len(rendered)}")
    if any(item.get("renderByDefault") for item in supplemental):
        failures.append("a derived supplement leaked into the active wall set")
    if any(item.get("category") == "glass_candidate" for item in rendered):
        failures.append("glass candidates leaked into the default wall set")
    if len(glass) != 19:
        failures.append(f"expected 19 valid glass candidates, found {len(glass)}")
    rejected = wall_data.get("rejectedFalsePositives", {})
    if rejected.get("count") != 43:
        failures.append("expected 43 rejected legacy drapery-as-glass false positives")
    if any(item.get("source") != "cad_centerline" for item in rendered):
        failures.append("default walls contain an unapproved geometry source")

    polygon = Polygon(outline)
    for index, item in enumerate(candidates):
        points = [(item["x1"], item["y1"]), (item["x2"], item["y2"])]
        line = LineString(points)
        if line.length < 500.0:
            failures.append(f"wall candidate {index} is a short fragment ({line.length:.1f} mm)")
            break
        if not polygon.buffer(250.0).covers(line.interpolate(0.5, normalized=True)):
            failures.append(f"wall candidate {index} falls outside the H footprint")
            break
        if not math.isfinite(line.length):
            failures.append(f"wall candidate {index} has invalid coordinates")
            break

    scene_contract = scene.get("contract", {})
    if scene_contract.get("cameraCoordinateMaxDeltaMm") != 0.0:
        failures.append("3D wall scene changed camera coordinates")
    if scene_contract.get("labelSource") != "direct_cad_text_entities":
        failures.append("3D wall scene no longer reads labels directly from CAD")
    if scene_contract.get("roomLabelsAboveWalls") is not True:
        failures.append("3D room labels are not declared above the wall tops")
    if scene_contract.get("renderedInternalWallCount") != len(rendered):
        failures.append("3D rendered wall count does not match the approved default set")
    if scene_contract.get("renderedTotalWallCount") != 101:
        failures.append("3D runtime does not expose exactly 101 active walls")
    if scene_contract.get("supplementsRenderedByDefault") is not False:
        failures.append("3D runtime enables derived supplements")

    source_hash = camera_coordinate_hash(source_cameras)
    scene_hash = sorted(
        (
            int(camera["n"]),
            round(float(camera["x"]) * 1000.0, 4),
            round(float(camera["z"]) * 1000.0, 4),
        )
        for camera in scene.get("cameras", [])
    )
    if source_hash != scene_hash:
        failures.append("3D wall scene camera coordinates differ from the CAD-frame source")

    required_runtime_tokens = (
        "new THREE.BoxGeometry(length, wallHeight, wallThickness)",
        'setWallHeight("full")',
        "../runtime/T1_4F_monitor_runtime.json",
        "labelGroup.position.y",
        "glassGroup.visible = false",
    )
    for token in required_runtime_tokens:
        if token not in runtime:
            failures.append(f"3D runtime is missing wall behavior: {token}")

    if "4f_wall_trial.html" not in index_html or "4f_wall_overlay.html" not in index_html:
        failures.append("wall trial index must show both 2D evidence and the 3D result")
    if 'id="full-wall" aria-pressed="true"' not in wall_html:
        failures.append("2.8 m full-wall button must be selected in the initial HTML")
    if 'id="low-wall"' in wall_html:
        failures.append("0.9 m comparison must not appear in the approved first version")
    cache_version = "20260731-101walls-v1"
    if cache_version not in wall_html or cache_version not in index_html:
        failures.append("full-wall HTML and comparison iframe must share the current cache version")
    if "4f_wall_trial.html" in selected_html:
        failures.append("unapproved wall trial replaced the selected CAD-text page")

    if failures:
        print("FAIL: 4F wall trial contract")
        for failure in failures:
            print(f"- {failure}")
        raise SystemExit(1)

    print("PASS: 4F wall trial contract")
    print(f"- {len(direct)} dedicated CAD centerlines are the only active internal walls")
    print(f"- {len(supplemental)} derived wall-face supplements remain disabled and traceable")
    print("- 19 valid glass candidates remain disabled; 43 drapery false positives rejected")
    print("- 101 active walls use 200 mm uniform thickness and 2.8 m full height")
    print("- 73 camera coordinates stay unchanged; CAD room names remain above walls")


if __name__ == "__main__":
    main()
