"""Build the approved AutoCAD Architecture 4F baseline and QA references.

This is the program-generated comparison copy for the user's manual layer
cleanup. The active baseline contains exactly 101 walls: 12 canonical outer
segments and 89 CAD centerlines. Disabled supplements and glass are written to
a separate candidate DXF. No output modifies the authoritative DWG.
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

import ezdxf
from ezdxf import units


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
WALLS_PATH = HERE / "output" / "4f_wall_candidates.json"
META_PATH = ROOT / "building_model" / "zip" / "T1_4F_meta.json"
CAMERAS_PATH = ROOT / "building_model" / "zip" / "T1_4F_cam_symbols.json"
OUT_DIR = HERE / "architecture-pilot"
DXF_PATH = OUT_DIR / "T1_4F_ARCHITECTURE_BASELINES_WORLD.dxf"
CANDIDATE_DXF_PATH = OUT_DIR / "T1_4F_ARCHITECTURE_DISABLED_CANDIDATES_WORLD.dxf"
CAMERA_DXF_PATH = OUT_DIR / "T1_4F_ARCHITECTURE_CAMERA_CONTROL_WORLD.dxf"
MANIFEST_PATH = OUT_DIR / "architecture-pilot-manifest.json"

OUTER_LAYER = "MON-OUTER-WALL-BASELINE"
CAD_LAYER = "MON-INNER-WALL-CAD"
SUPPLEMENT_LAYER = "MON-INNER-WALL-SUPPLEMENT"
GLASS_LAYER = "MON-GLASS-CANDIDATE"
CANDIDATE_OUTLINE_LAYER = "MON-REFERENCE-OUTLINE"
SLAB_LAYER = "MON-SLAB-BOUNDARY"
CAMERA_LAYER = "MON-CAMERA-CONTROL"
CAMERA_LABEL_LAYER = "MON-CAMERA-LABEL"


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def viewer_to_world(x: float, y: float, x0: float, y1: float) -> tuple[float, float]:
    """Invert the established viewer transform: tx=x-X0, ty=Y1-y."""

    return float(x) + x0, y1 - float(y)


def add_layer(doc: ezdxf.document.Drawing, name: str, color: int) -> None:
    if name not in doc.layers:
        doc.layers.add(name=name, color=color, linetype="CONTINUOUS")


def build() -> dict:
    walls = load_json(WALLS_PATH)
    meta = load_json(META_PATH)
    camera_data = load_json(CAMERAS_PATH)
    cameras = list(camera_data["cameras"])
    x0 = float(meta["X0"])
    y1 = float(meta["Y1"])

    outer = list(walls["outerWalls"])
    active_internal = [
        item for item in walls["internalWalls"] if item.get("renderByDefault") is True
    ]
    cad_internal = [item for item in active_internal if item["source"] == "cad_centerline"]
    supplements = [
        item for item in walls["internalWalls"] if item["source"] == "derived_wall_faces"
    ]
    glass_candidates = [
        item for item in walls["internalWalls"] if item["source"] == "derived_glass_faces"
    ]
    outline = list(walls["outlineMm"])

    assert len(outer) == 12
    assert len(cad_internal) == 89
    assert len(supplements) == 13
    assert len(glass_candidates) == 19
    assert len(active_internal) == 89
    assert len(outline) == 12
    assert len(cameras) == 73
    assert walls["contract"]["firstVersionActiveWallCount"] == 101
    assert walls["contract"]["supplementsRenderedByDefault"] is False
    assert walls["contract"]["cameraCoordinateMaxDeltaMm"] == 0.0

    doc = ezdxf.new("R2018", setup=True)
    doc.units = units.MM
    doc.header["$INSUNITS"] = units.MM
    add_layer(doc, OUTER_LAYER, 1)
    add_layer(doc, CAD_LAYER, 5)
    add_layer(doc, SLAB_LAYER, 3)
    modelspace = doc.modelspace()

    def add_segments(items: list[dict], layer: str) -> None:
        for item in items:
            start = viewer_to_world(item["x1"], item["y1"], x0, y1)
            end = viewer_to_world(item["x2"], item["y2"], x0, y1)
            modelspace.add_line(start, end, dxfattribs={"layer": layer})

    add_segments(outer, OUTER_LAYER)
    add_segments(cad_internal, CAD_LAYER)
    world_outline = [viewer_to_world(point[0], point[1], x0, y1) for point in outline]
    modelspace.add_lwpolyline(
        world_outline,
        close=True,
        dxfattribs={"layer": SLAB_LAYER},
    )

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    doc.saveas(DXF_PATH)

    reopened = ezdxf.readfile(DXF_PATH)
    layer_counts: dict[str, int] = {}
    for entity in reopened.modelspace():
        layer = str(entity.dxf.layer)
        layer_counts[layer] = layer_counts.get(layer, 0) + 1

    expected_counts = {
        OUTER_LAYER: 12,
        CAD_LAYER: 89,
        SLAB_LAYER: 1,
    }
    assert all(layer_counts.get(layer) == count for layer, count in expected_counts.items())

    candidate_doc = ezdxf.new("R2018", setup=True)
    candidate_doc.units = units.MM
    candidate_doc.header["$INSUNITS"] = units.MM
    add_layer(candidate_doc, SUPPLEMENT_LAYER, 30)
    add_layer(candidate_doc, GLASS_LAYER, 4)
    add_layer(candidate_doc, CANDIDATE_OUTLINE_LAYER, 8)
    candidate_modelspace = candidate_doc.modelspace()

    def add_candidate_segments(items: list[dict], layer: str) -> None:
        for item in items:
            start = viewer_to_world(item["x1"], item["y1"], x0, y1)
            end = viewer_to_world(item["x2"], item["y2"], x0, y1)
            candidate_modelspace.add_line(start, end, dxfattribs={"layer": layer})

    add_candidate_segments(supplements, SUPPLEMENT_LAYER)
    add_candidate_segments(glass_candidates, GLASS_LAYER)
    candidate_modelspace.add_lwpolyline(
        world_outline,
        close=True,
        dxfattribs={"layer": CANDIDATE_OUTLINE_LAYER},
    )
    candidate_doc.saveas(CANDIDATE_DXF_PATH)

    reopened_candidates = ezdxf.readfile(CANDIDATE_DXF_PATH)
    candidate_layer_counts: dict[str, int] = {}
    for entity in reopened_candidates.modelspace():
        layer = str(entity.dxf.layer)
        candidate_layer_counts[layer] = candidate_layer_counts.get(layer, 0) + 1
    expected_candidate_counts = {
        SUPPLEMENT_LAYER: 13,
        GLASS_LAYER: 19,
        CANDIDATE_OUTLINE_LAYER: 1,
    }
    assert all(
        candidate_layer_counts.get(layer) == count
        for layer, count in expected_candidate_counts.items()
    )

    camera_doc = ezdxf.new("R2018", setup=True)
    camera_doc.units = units.MM
    camera_doc.header["$INSUNITS"] = units.MM
    camera_doc.header["$PDMODE"] = 34
    camera_doc.header["$PDSIZE"] = 250.0
    add_layer(camera_doc, CAMERA_LAYER, 3)
    add_layer(camera_doc, CAMERA_LABEL_LAYER, 7)
    camera_modelspace = camera_doc.modelspace()
    for camera in cameras:
        world_x, world_y = viewer_to_world(camera["x"], camera["y"], x0, y1)
        camera_modelspace.add_point(
            (world_x, world_y),
            dxfattribs={"layer": CAMERA_LAYER},
        )
        label = str(camera.get("label") or camera.get("place") or f"CAM-{camera['n']}")
        camera_modelspace.add_text(
            label,
            height=250.0,
            dxfattribs={"layer": CAMERA_LABEL_LAYER},
        ).set_placement((world_x + 300.0, world_y + 300.0))
    camera_doc.saveas(CAMERA_DXF_PATH)

    reopened_camera = ezdxf.readfile(CAMERA_DXF_PATH)
    camera_types: dict[str, int] = {}
    for entity in reopened_camera.modelspace():
        key = entity.dxftype()
        camera_types[key] = camera_types.get(key, 0) + 1
    assert camera_types == {"POINT": 73, "TEXT": 73}

    manifest = {
        "schema": "monitor-architecture-pilot-v1",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "purpose": "program control copy for comparison with manual CAD layer cleanup",
        "authoritativeDwg": walls["contract"]["sourceDwg"],
        "outputDxf": str(DXF_PATH),
        "disabledCandidateOutputDxf": str(CANDIDATE_DXF_PATH),
        "cameraControlOutputDxf": str(CAMERA_DXF_PATH),
        "units": "millimeters",
        "coordinateFrame": "original CAD world coordinates",
        "viewerTransform": {
            "forward": "viewer_x=world_x-X0; viewer_y=Y1-world_y",
            "X0": x0,
            "Y1": y1,
        },
        "sourceHashes": {
            "wallCandidatesSha256": sha256(WALLS_PATH),
            "metaSha256": sha256(META_PATH),
            "cameraSymbolsSha256": sha256(CAMERAS_PATH),
        },
        "layers": {
            OUTER_LAYER: {
                "count": 12,
                "source": "canonical 12-edge H outline",
                "architectureAction": "convert to exterior walls",
            },
            CAD_LAYER: {
                "count": 89,
                "source": "W-CENTER LINE wall positioning centerline",
                "architectureAction": "convert to interior walls",
            },
            SLAB_LAYER: {
                "count": 1,
                "source": "canonical closed H outline",
                "architectureAction": "apply slab tool properties",
            },
        },
        "disabledCandidateLayers": {
            SUPPLEMENT_LAYER: {
                "count": 13,
                "source": "connected supplements derived from S-S.WALL / S-FIN.LINE",
                "architectureAction": "do not convert in first version",
            },
            GLASS_LAYER: {
                "count": 19,
                "source": "S-WIN / S-CURTAIN WALL glass candidates",
                "architectureAction": "do not convert in first version",
            },
            CANDIDATE_OUTLINE_LAYER: {
                "count": 1,
                "source": "canonical H outline for read-only overlay context",
                "architectureAction": "reference only",
            },
        },
        "architectureDefaults": {
            "wallWidthMm": 200,
            "pilotWallHeightsMm": [2800],
            "defaultWallHeightMm": 2800,
            "wallJustification": "center",
            "eraseLayoutGeometry": False,
            "doorGeometry": "omitted; existing baseline gaps are preserved",
            "glass": "excluded from the first pilot",
            "slabThicknessMm": 150,
        },
        "cameraControl": {
            "pointLayer": CAMERA_LAYER,
            "labelLayer": CAMERA_LABEL_LAYER,
            "pointCount": 73,
            "labelCount": 73,
            "usage": "attach as read-only QA reference; never convert to walls or export to IFC",
            "sensitiveFieldsIncluded": False,
        },
        "acceptance": {
            "expectedLayerCounts": expected_counts,
            "expectedDisabledCandidateLayerCounts": expected_candidate_counts,
            "activeWallCount": 101,
            "rejectedLegacyGlassFalsePositiveCount": walls["contract"][
                "rejectedLegacyGlassFalsePositiveCount"
            ],
            "cameraCount": walls["contract"]["cameraCount"],
            "cameraCoordinateMaxDeltaMm": walls["contract"][
                "cameraCoordinateMaxDeltaMm"
            ],
        },
    }
    MANIFEST_PATH.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return manifest


if __name__ == "__main__":
    result = build()
    print(f"Wrote {DXF_PATH.name}")
    print(f"Wrote {CANDIDATE_DXF_PATH.name}")
    print(f"Wrote {CAMERA_DXF_PATH.name}")
    print(json.dumps(result["acceptance"], ensure_ascii=False))
