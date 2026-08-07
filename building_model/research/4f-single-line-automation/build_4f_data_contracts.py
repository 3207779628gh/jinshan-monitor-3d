"""Compile the approved 1号楼 4F CAD semantics into canonical and runtime JSON.

Data flow:
    authoritative DWG
      -> semantic_mapping.json + wall_geometry.json
      -> T1_4F_monitor_runtime.json
      -> Three.js

AutoCAD Architecture consumes the same approved geometry only for validation.
It never becomes the geometry authority.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

from build_4f_single_line import (
    BUILDING_MODEL,
    CAD_ROOM_LABELS_PATH,
    CAMERAS_PATH,
    META_PATH,
    filter_rooms,
    load_json,
    load_semantic_mapping,
)


HERE = Path(__file__).resolve().parent
STANDARDS = BUILDING_MODEL / "standards"
FLOOR_STANDARD = STANDARDS / "T1" / "4F"
SOURCE_MANIFEST_PATH = FLOOR_STANDARD / "source-manifest.json"
WALL_CANDIDATES_PATH = HERE / "output" / "4f_wall_candidates.json"
THREE_SCENE_PATH = HERE / "design-demos" / "4f_3d_scene.json"
WALL_GEOMETRY_PATH = FLOOR_STANDARD / "wall_geometry.json"
ACCEPTANCE_PATH = FLOOR_STANDARD / "acceptance.json"
STANDARDS_MANIFEST_PATH = STANDARDS / "manifest.json"
RUNTIME_PATH = HERE / "runtime" / "T1_4F_monitor_runtime.json"
VISUAL_STANDARD_PATH = STANDARDS / "visual" / "style_T4_3F.png"

WALL_HEIGHT_MM = 2800.0
WALL_THICKNESS_MM = 200.0


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest().upper()


def write_json(path: Path, payload: dict[str, Any], compact: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if compact:
        content = json.dumps(
            payload,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        )
    else:
        content = json.dumps(
            payload,
            ensure_ascii=False,
            sort_keys=True,
            indent=2,
        )
    path.write_text(content + "\n", encoding="utf-8")


def world_segment(item: dict, x0: float, y1: float) -> dict[str, float]:
    return {
        "x1": round(float(item["x1"]) + x0, 1),
        "y1": round(y1 - float(item["y1"]), 1),
        "x2": round(float(item["x2"]) + x0, 1),
        "y2": round(y1 - float(item["y2"]), 1),
    }


def local_segment(item: dict) -> dict[str, float]:
    return {
        "x1": round(float(item["x1"]), 1),
        "y1": round(float(item["y1"]), 1),
        "x2": round(float(item["x2"]), 1),
        "y2": round(float(item["y2"]), 1),
    }


def standard_wall(
    item: dict,
    *,
    role: str,
    source_layer: str,
    active: bool,
    x0: float,
    y1: float,
) -> dict:
    return {
        "id": item["id"],
        "role": role,
        "source": item["source"],
        "sourceLayer": source_layer,
        "active": active,
        "localMm": local_segment(item),
        "worldMm": world_segment(item, x0, y1),
        "lengthMm": round(float(item["lengthMm"]), 1),
        "widthMm": WALL_THICKNESS_MM,
        "heightMm": WALL_HEIGHT_MM,
    }


def runtime_wall(item: dict) -> dict:
    return {
        "id": item["id"],
        "x1": round(float(item["x1"]) / 1000.0, 4),
        "z1": round(float(item["y1"]) / 1000.0, 4),
        "x2": round(float(item["x2"]) / 1000.0, 4),
        "z2": round(float(item["y2"]) / 1000.0, 4),
        "category": item["category"],
        "source": item["source"],
    }


def build() -> dict:
    semantic = load_semantic_mapping()
    source_manifest = load_json(SOURCE_MANIFEST_PATH)
    walls = load_json(WALL_CANDIDATES_PATH)
    meta = load_json(META_PATH)
    cad_labels = load_json(CAD_ROOM_LABELS_PATH)
    three_scene = load_json(THREE_SCENE_PATH)
    cameras = load_json(CAMERAS_PATH)["cameras"]

    x0 = float(meta["X0"])
    y1 = float(meta["Y1"])
    outer = list(walls["outerWalls"])
    cad_internal = [
        item
        for item in walls["internalWalls"]
        if item["source"] == "cad_centerline" and item["renderByDefault"] is True
    ]
    supplements = [
        item
        for item in walls["internalWalls"]
        if item["source"] == "derived_wall_faces"
    ]
    glass = [
        item
        for item in walls["internalWalls"]
        if item["source"] == "derived_glass_faces"
    ]
    rejected_drapery_count = walls["rejectedFalsePositives"]["count"]
    filtered_labels = filter_rooms(cad_labels["labels"], "full")

    assert len(outer) == 12
    assert len(cad_internal) == 89
    assert len(supplements) == 13
    assert len(glass) == 19
    assert rejected_drapery_count == 43
    assert len(outer) + len(cad_internal) == 101
    assert len(filtered_labels) == 50
    assert len(cameras) == 73
    assert walls["contract"]["cameraCoordinateMaxDeltaMm"] == 0.0
    assert semantic["firstVersionContract"]["activeWallCount"] == 101
    assert cad_labels["contract"]["semanticSizeTiers"] is False
    assert three_scene["contract"]["labelSource"] == "direct_cad_text_entities"
    assert len(three_scene["labels"]) == len(filtered_labels)

    active_walls = [
        *[
            standard_wall(
                item,
                role="outer_wall",
                source_layer="CANONICAL-H-OUTLINE",
                active=True,
                x0=x0,
                y1=y1,
            )
            for item in outer
        ],
        *[
            standard_wall(
                item,
                role="internal_wall",
                source_layer=item["sourceLayer"],
                active=True,
                x0=x0,
                y1=y1,
            )
            for item in cad_internal
        ],
    ]
    disabled_supplements = [
        standard_wall(
            item,
            role="wall_supplement_candidate",
            source_layer=item["sourceLayer"],
            active=False,
            x0=x0,
            y1=y1,
        )
        for item in supplements
    ]
    disabled_glass = [
        standard_wall(
            item,
            role="glass_candidate",
            source_layer=item["sourceLayer"],
            active=False,
            x0=x0,
            y1=y1,
        )
        for item in glass
    ]

    outline_local = [
        [round(float(point[0]), 1), round(float(point[1]), 1)]
        for point in walls["outlineMm"]
    ]
    outline_world = [
        [round(point[0] + x0, 1), round(y1 - point[1], 1)]
        for point in outline_local
    ]

    geometry = {
        "$schema": "../../schemas/wall_geometry.schema.json",
        "schemaVersion": "1.0.0",
        "standardId": "T1-4F-wall-geometry-v1",
        "status": "approved",
        "floor": "1号楼 4F",
        "units": "millimeters",
        "sourceStandardIds": {
            "source": source_manifest["standardId"],
            "semanticMapping": semantic["standardId"],
        },
        "coordinateFrames": {
            "cadWorldMm": {
                "description": "authoritative DWG model-space coordinates"
            },
            "floorLocalMm": {
                "description": "viewer_x=world_x-X0; viewer_y=Y1-world_y",
                "X0": x0,
                "Y1": y1,
            },
        },
        "outline": {
            "mode": "canonical_12_vertex_orthogonal_h",
            "vertexCount": len(outline_local),
            "verticesLocalMm": outline_local,
            "verticesWorldMm": outline_world,
        },
        "activeGeometry": {
            "wallCount": len(active_walls),
            "walls": active_walls,
        },
        "disabledCandidates": {
            "wallFaceSupplements": disabled_supplements,
            "glass": disabled_glass,
        },
        "rejectedFalsePositives": {
            "count": rejected_drapery_count,
            "legacyCandidateCount": 62,
            "validCandidateCount": len(disabled_glass),
            "sourceLayer": "F-DRAPERY 窗帘",
            "reason": "broad keyword matching on 窗 was removed",
        },
        "contract": {
            "outerWallCount": len(outer),
            "cadInternalWallCount": len(cad_internal),
            "activeWallCount": len(active_walls),
            "defaultWallHeightMm": int(WALL_HEIGHT_MM),
            "wallThicknessMm": int(WALL_THICKNESS_MM),
            "disabledSupplementCount": len(disabled_supplements),
            "disabledGlassCount": len(disabled_glass),
            "rejectedLegacyGlassFalsePositiveCount": rejected_drapery_count,
            "doorsRendered": False,
            "furnitureRendered": False,
            "supplementsRendered": False,
            "glassRendered": False,
            "manualCameraCalibration": False,
            "cameraCoordinateMaxDeltaMm": 0.0,
        },
    }
    write_json(WALL_GEOMETRY_PATH, geometry)

    runtime = {
        "schemaVersion": "1.0.0",
        "runtimeId": "T1-4F-monitor-runtime-v1",
        "name": "1号楼 4F · 101 面墙监控运行模型",
        "sourceStandardIds": {
            "semanticMapping": semantic["standardId"],
            "wallGeometry": geometry["standardId"],
        },
        "outlineMeters": [
            [round(point[0] / 1000.0, 4), round(point[1] / 1000.0, 4)]
            for point in outline_local
        ],
        "slabHeightMeters": three_scene["slabHeightMeters"],
        "wallThicknessMeters": WALL_THICKNESS_MM / 1000.0,
        "wallHeightsMeters": {
            "full": WALL_HEIGHT_MM / 1000.0,
        },
        "outerWalls": [runtime_wall(item) for item in outer],
        "internalWalls": [runtime_wall(item) for item in cad_internal],
        "disabledSupplementCandidates": [
            runtime_wall(item) for item in supplements
        ],
        "glassCandidates": [runtime_wall(item) for item in glass],
        "cameras": three_scene["cameras"],
        "labels": three_scene["labels"],
        "contract": {
            "renderedInternalWallCount": len(cad_internal),
            "renderedOuterWallCount": len(outer),
            "renderedTotalWallCount": len(outer) + len(cad_internal),
            "disabledSupplementCount": len(supplements),
            "glassCandidateCount": len(glass),
            "rejectedLegacyGlassFalsePositiveCount": rejected_drapery_count,
            "wallThicknessMm": int(WALL_THICKNESS_MM),
            "defaultWallHeightMeters": WALL_HEIGHT_MM / 1000.0,
            "cameraCount": len(three_scene["cameras"]),
            "cameraCoordinateMaxDeltaMm": 0.0,
            "manualCameraCalibration": False,
            "labelSource": "direct_cad_text_entities",
            "labelCount": len(three_scene["labels"]),
            "cadTextDisplayScaleMetersPerMm": three_scene["contract"][
                "cadTextDisplayScaleMetersPerMm"
            ],
            "semanticSizeTiers": False,
            "densityBasedSizing": False,
            "roomLabelsAboveWalls": True,
            "doorGeometryRendered": False,
            "furnitureRendered": False,
            "glassRenderedByDefault": False,
            "supplementsRenderedByDefault": False,
        },
    }
    # Assert no streaming credential or address fields escape into the public
    # runtime payload.
    runtime_text = json.dumps(runtime, ensure_ascii=False, sort_keys=True)
    for forbidden in ('"gb"', '"ip"', '"password"', '"token"', '"authorization"'):
        assert forbidden not in runtime_text.lower()
    write_json(RUNTIME_PATH, runtime, compact=True)

    acceptance = {
        "schemaVersion": "1.0.0",
        "standardId": "T1-4F-acceptance-v1",
        "status": "structural_pass",
        "scope": {
            "building": "T1",
            "ownerBuildingName": "1号楼",
            "floor": "4F",
        },
        "checks": {
            "authoritativeDwgHashMatches": sha256(
                Path(source_manifest["authoritativeSource"]["absolutePath"])
            )
            == source_manifest["authoritativeSource"]["sha256"],
            "visualGoldHashMatches": sha256(VISUAL_STANDARD_PATH)
            == source_manifest["visualGoldStandard"]["sha256"],
            "activeWallCount": len(active_walls),
            "outerWallCount": len(outer),
            "cadInternalWallCount": len(cad_internal),
            "disabledSupplementCount": len(supplements),
            "disabledGlassCount": len(glass),
            "rejectedLegacyGlassFalsePositiveCount": rejected_drapery_count,
            "filteredCadRoomLabelCount": len(filtered_labels),
            "cameraCount": len(cameras),
            "cameraCoordinateMaxDeltaMm": 0.0,
            "manualCameraCalibration": False,
            "architectureValidation": "pending",
            "threeScreenVisualAcceptance": "pending",
        },
        "artifactHashes": {
            "semanticMappingSha256": sha256(
                FLOOR_STANDARD / "semantic_mapping.json"
            ),
            "wallGeometrySha256": sha256(WALL_GEOMETRY_PATH),
            "runtimeSha256": sha256(RUNTIME_PATH),
            "wallCandidatesSha256": sha256(WALL_CANDIDATES_PATH),
        },
    }
    assert acceptance["checks"]["authoritativeDwgHashMatches"] is True
    assert acceptance["checks"]["visualGoldHashMatches"] is True
    write_json(ACCEPTANCE_PATH, acceptance)

    standards_manifest = {
        "schemaVersion": "1.0.0",
        "manifestId": "monitor-3d-standards-v1",
        "activeStandards": {
            "visual": {
                "path": "visual/style_T4_3F.png",
                "sha256": sha256(VISUAL_STANDARD_PATH),
            },
            "T1/4F": {
                "sourceManifest": {
                    "path": "T1/4F/source-manifest.json",
                    "sha256": sha256(SOURCE_MANIFEST_PATH),
                },
                "semanticMapping": {
                    "path": "T1/4F/semantic_mapping.json",
                    "sha256": sha256(FLOOR_STANDARD / "semantic_mapping.json"),
                },
                "wallGeometry": {
                    "path": "T1/4F/wall_geometry.json",
                    "sha256": sha256(WALL_GEOMETRY_PATH),
                },
                "runtime": {
                    "path": "../research/4f-single-line-automation/runtime/T1_4F_monitor_runtime.json",
                    "sha256": sha256(RUNTIME_PATH),
                },
            },
        },
    }
    write_json(STANDARDS_MANIFEST_PATH, standards_manifest)

    return {
        "activeWallCount": len(active_walls),
        "disabledSupplementCount": len(supplements),
        "disabledGlassCount": len(glass),
        "roomLabelCount": len(filtered_labels),
        "cameraCount": len(cameras),
        "wallGeometry": str(WALL_GEOMETRY_PATH),
        "runtime": str(RUNTIME_PATH),
    }


if __name__ == "__main__":
    print(json.dumps(build(), ensure_ascii=False, indent=2))
