"""Regression checks for the canonical 4F standards and Three.js runtime JSON."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

from build_4f_single_line import classify_layer


HERE = Path(__file__).resolve().parent
BUILDING_MODEL = HERE.parents[1]
STANDARDS = BUILDING_MODEL / "standards"
FLOOR = STANDARDS / "T1" / "4F"
GEOMETRY_PATH = FLOOR / "wall_geometry.json"
SEMANTIC_PATH = FLOOR / "semantic_mapping.json"
SOURCE_PATH = FLOOR / "source-manifest.json"
ACCEPTANCE_PATH = FLOOR / "acceptance.json"
MANIFEST_PATH = STANDARDS / "manifest.json"
RUNTIME_PATH = HERE / "runtime" / "T1_4F_monitor_runtime.json"
GEOMETRY_SCHEMA_PATH = STANDARDS / "schemas" / "wall_geometry.schema.json"
SEMANTIC_SCHEMA_PATH = STANDARDS / "schemas" / "semantic_mapping.schema.json"
JS_PATH = HERE / "design-demos" / "4f_wall_trial.js"


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest().upper()


def collect_keys(value) -> set[str]:
    keys: set[str] = set()
    if isinstance(value, dict):
        for key, child in value.items():
            keys.add(str(key).lower())
            keys.update(collect_keys(child))
    elif isinstance(value, list):
        for child in value:
            keys.update(collect_keys(child))
    return keys


def main() -> None:
    required = [
        GEOMETRY_PATH,
        SEMANTIC_PATH,
        SOURCE_PATH,
        ACCEPTANCE_PATH,
        MANIFEST_PATH,
        RUNTIME_PATH,
    ]
    missing = [str(path) for path in required if not path.exists()]
    assert not missing, f"missing canonical artifacts: {missing}"

    geometry = load(GEOMETRY_PATH)
    semantic = load(SEMANTIC_PATH)
    source = load(SOURCE_PATH)
    acceptance = load(ACCEPTANCE_PATH)
    manifest = load(MANIFEST_PATH)
    runtime = load(RUNTIME_PATH)

    semantic_schema = load(SEMANTIC_SCHEMA_PATH)
    geometry_schema = load(GEOMETRY_SCHEMA_PATH)
    assert set(semantic_schema["required"]).issubset(semantic)
    assert set(geometry_schema["required"]).issubset(geometry)
    assert semantic_schema["$schema"].endswith("2020-12/schema")
    assert geometry_schema["$schema"].endswith("2020-12/schema")

    active = geometry["activeGeometry"]["walls"]
    disabled_supplements = geometry["disabledCandidates"]["wallFaceSupplements"]
    disabled_glass = geometry["disabledCandidates"]["glass"]
    assert len(active) == geometry["activeGeometry"]["wallCount"] == 101
    assert sum(item["role"] == "outer_wall" for item in active) == 12
    assert sum(item["role"] == "internal_wall" for item in active) == 89
    assert all(item["active"] is True for item in active)
    assert all(item["heightMm"] == 2800 for item in active)
    assert all(item["widthMm"] == 200 for item in active)
    assert len(disabled_supplements) == 13
    assert len(disabled_glass) == 19
    assert geometry["rejectedFalsePositives"]["count"] == 43
    assert all(item["active"] is False for item in disabled_supplements)
    assert all(item["active"] is False for item in disabled_glass)

    x0 = geometry["coordinateFrames"]["floorLocalMm"]["X0"]
    y1 = geometry["coordinateFrames"]["floorLocalMm"]["Y1"]
    for item in [*active, *disabled_supplements, *disabled_glass]:
        local = item["localMm"]
        world = item["worldMm"]
        assert round(local["x1"] + x0, 1) == world["x1"]
        assert round(y1 - local["y1"], 1) == world["y1"]
        assert round(local["x2"] + x0, 1) == world["x2"]
        assert round(y1 - local["y2"], 1) == world["y2"]

    assert len(runtime["outerWalls"]) == 12
    assert len(runtime["internalWalls"]) == 89
    assert runtime["contract"]["renderedTotalWallCount"] == 101
    assert runtime["wallHeightsMeters"] == {"full": 2.8}
    assert len(runtime["disabledSupplementCandidates"]) == 13
    assert len(runtime["glassCandidates"]) == 19
    assert runtime["contract"]["rejectedLegacyGlassFalsePositiveCount"] == 43
    assert len(runtime["labels"]) == 50
    assert len(runtime["cameras"]) == 73
    assert runtime["contract"]["cameraCoordinateMaxDeltaMm"] == 0.0
    assert runtime["contract"]["manualCameraCalibration"] is False
    assert runtime["contract"]["semanticSizeTiers"] is False
    assert runtime["contract"]["densityBasedSizing"] is False
    assert not collect_keys(runtime).intersection(
        {"gb", "ip", "password", "token", "authorization", "cookie"}
    )

    mapping_by_layer = {
        item["layer"]: item for item in semantic["layerMappings"]
    }
    assert mapping_by_layer["F-DRAPERY 窗帘"]["disposition"] == "exclude"
    assert classify_layer("F-DRAPERY 窗帘") is None
    assert classify_layer("S-WIN 玻璃隔断") == "glass"
    assert classify_layer("W-CENTER LINE 墙体定位中线") == "wall_center"

    source_dwg = Path(source["authoritativeSource"]["absolutePath"])
    assert source_dwg.stat().st_size == source["authoritativeSource"]["sizeBytes"]
    assert sha256(source_dwg) == source["authoritativeSource"]["sha256"]
    assert acceptance["checks"]["activeWallCount"] == 101
    assert acceptance["checks"]["filteredCadRoomLabelCount"] == 50
    assert manifest["activeStandards"]["T1/4F"]["wallGeometry"]["sha256"] == sha256(
        GEOMETRY_PATH
    )
    assert manifest["activeStandards"]["T1/4F"]["runtime"]["sha256"] == sha256(
        RUNTIME_PATH
    )
    assert "../runtime/T1_4F_monitor_runtime.json" in JS_PATH.read_text(
        encoding="utf-8"
    )

    print("PASS: canonical 4F data contracts")
    print("- semantic mapping uses exact layers; 窗帘 is excluded, not glass")
    print("- 101 active walls; 13 wall supplements and 19 valid glass candidates disabled")
    print("- 43 legacy drapery-as-glass false positives are rejected")
    print("- 50 direct-CAD room labels and 73 unchanged camera coordinates")
    print("- Three.js reads the canonical runtime JSON with no sensitive camera fields")


if __name__ == "__main__":
    main()
