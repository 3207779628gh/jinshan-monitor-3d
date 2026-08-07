"""Regression checks for the AutoCAD Architecture pilot baseline DXF."""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

import ezdxf
from ezdxf import units


HERE = Path(__file__).resolve().parent
DXF_PATH = HERE / "architecture-pilot" / "T1_4F_ARCHITECTURE_BASELINES_WORLD.dxf"
CANDIDATE_DXF_PATH = (
    HERE / "architecture-pilot" / "T1_4F_ARCHITECTURE_DISABLED_CANDIDATES_WORLD.dxf"
)
MANIFEST_PATH = HERE / "architecture-pilot" / "architecture-pilot-manifest.json"
WALLS_PATH = HERE / "output" / "4f_wall_candidates.json"
CAMERAS_PATH = HERE.parents[2] / "building_model" / "zip" / "T1_4F_cam_symbols.json"
CAMERA_DXF_PATH = (
    HERE / "architecture-pilot" / "T1_4F_ARCHITECTURE_CAMERA_CONTROL_WORLD.dxf"
)
LISP_PATH = HERE / "architecture-pilot" / "T1_4F_CREATE_AEC_WALLS.lsp"

EXPECTED = {
    "MON-OUTER-WALL-BASELINE": 12,
    "MON-INNER-WALL-CAD": 89,
    "MON-SLAB-BOUNDARY": 1,
}
CANDIDATE_EXPECTED = {
    "MON-INNER-WALL-SUPPLEMENT": 13,
    "MON-GLASS-CANDIDATE": 19,
    "MON-REFERENCE-OUTLINE": 1,
}
LISP_TARGET_TO_SOURCE = {
    "MON-AEC-OUTER-WALL": "MON-OUTER-WALL-BASELINE",
    "MON-AEC-INNER-CAD": "MON-INNER-WALL-CAD",
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Validate an Architecture pilot DXF against the control contract."
    )
    parser.add_argument(
        "--dxf",
        type=Path,
        default=DXF_PATH,
        help="DXF to validate; defaults to the generated control DXF.",
    )
    return parser.parse_args()


def geometry_signature(doc: ezdxf.document.Drawing) -> list[tuple]:
    signature: list[tuple] = []
    for entity in doc.modelspace():
        layer = str(entity.dxf.layer)
        if entity.dxftype() == "LINE":
            start = entity.dxf.start
            end = entity.dxf.end
            signature.append(
                (
                    layer,
                    "LINE",
                    round(float(start.x), 6),
                    round(float(start.y), 6),
                    round(float(start.z), 6),
                    round(float(end.x), 6),
                    round(float(end.y), 6),
                    round(float(end.z), 6),
                )
            )
        elif entity.dxftype() == "LWPOLYLINE":
            points = tuple(
                (round(float(point[0]), 6), round(float(point[1]), 6))
                for point in entity.get_points("xy")
            )
            signature.append((layer, "LWPOLYLINE", bool(entity.closed), points))
        else:
            raise AssertionError(f"Unexpected entity type: {entity.dxftype()}")
    return sorted(signature, key=repr)


def expected_geometry_signature(manifest: dict, walls: dict) -> list[tuple]:
    transform = manifest["viewerTransform"]
    x0 = float(transform["X0"])
    y1 = float(transform["Y1"])
    expected: list[tuple] = []

    def world_point(x: float, y: float) -> tuple[float, float]:
        return round(float(x) + x0, 6), round(y1 - float(y), 6)

    def add_lines(items: list[dict], layer: str) -> None:
        for item in items:
            start_x, start_y = world_point(item["x1"], item["y1"])
            end_x, end_y = world_point(item["x2"], item["y2"])
            expected.append(
                (
                    layer,
                    "LINE",
                    start_x,
                    start_y,
                    0.0,
                    end_x,
                    end_y,
                    0.0,
                )
            )

    default_internal = [
        item for item in walls["internalWalls"] if item.get("renderByDefault") is True
    ]
    add_lines(walls["outerWalls"], "MON-OUTER-WALL-BASELINE")
    add_lines(
        [item for item in default_internal if item["source"] == "cad_centerline"],
        "MON-INNER-WALL-CAD",
    )
    slab_points = tuple(world_point(point[0], point[1]) for point in walls["outlineMm"])
    expected.append(("MON-SLAB-BOUNDARY", "LWPOLYLINE", True, slab_points))
    return sorted(expected, key=repr)


def lisp_wall_signature() -> list[tuple]:
    number = r"[-+]?(?:\d+(?:\.\d*)?|\.\d+)"
    pattern = re.compile(
        rf'\(mon:add-wall "([^"]+)" '
        rf"\(list ({number}) ({number}) 0\.0\) "
        rf"\(list ({number}) ({number}) 0\.0\) height\)"
    )
    text = LISP_PATH.read_text(encoding="utf-8-sig")
    result: list[tuple] = []
    for target_layer, x1, y1, x2, y2 in pattern.findall(text):
        result.append(
            (
                LISP_TARGET_TO_SOURCE[target_layer],
                "LINE",
                round(float(x1), 6),
                round(float(y1), 6),
                0.0,
                round(float(x2), 6),
                round(float(y2), 6),
                0.0,
            )
        )
    return sorted(result, key=repr)


def main() -> None:
    args = parse_args()
    target_path = args.dxf.resolve()
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    walls = json.loads(WALLS_PATH.read_text(encoding="utf-8"))
    camera_data = json.loads(CAMERAS_PATH.read_text(encoding="utf-8"))
    doc = ezdxf.readfile(target_path)
    counts: dict[str, int] = {}
    entity_types: dict[str, set[str]] = {}
    for entity in doc.modelspace():
        layer = str(entity.dxf.layer)
        counts[layer] = counts.get(layer, 0) + 1
        entity_types.setdefault(layer, set()).add(entity.dxftype())

    assert manifest["schema"] == "monitor-architecture-pilot-v1"
    assert doc.units == units.MM
    assert counts == EXPECTED
    assert entity_types["MON-OUTER-WALL-BASELINE"] == {"LINE"}
    assert entity_types["MON-INNER-WALL-CAD"] == {"LINE"}
    assert entity_types["MON-SLAB-BOUNDARY"] == {"LWPOLYLINE"}
    slab = next(
        entity
        for entity in doc.modelspace()
        if str(entity.dxf.layer) == "MON-SLAB-BOUNDARY"
    )
    assert slab.closed
    assert len(slab) == 12
    assert manifest["architectureDefaults"]["wallWidthMm"] == 200
    assert manifest["architectureDefaults"]["pilotWallHeightsMm"] == [2800]
    assert manifest["architectureDefaults"]["defaultWallHeightMm"] == 2800
    assert manifest["architectureDefaults"]["eraseLayoutGeometry"] is False
    assert manifest["acceptance"]["activeWallCount"] == 101
    assert manifest["acceptance"]["rejectedLegacyGlassFalsePositiveCount"] == 43
    assert manifest["acceptance"]["cameraCount"] == 73
    assert manifest["acceptance"]["cameraCoordinateMaxDeltaMm"] == 0.0
    assert not any("GLASS" in layer or "DOOR" in layer or "FURN" in layer for layer in counts)
    assert geometry_signature(doc) == expected_geometry_signature(manifest, walls)
    reference_doc = ezdxf.readfile(DXF_PATH)
    assert geometry_signature(doc) == geometry_signature(reference_doc)
    reference_lines = [
        item for item in geometry_signature(reference_doc) if item[1] == "LINE"
    ]
    assert len(lisp_wall_signature()) == 101
    assert lisp_wall_signature() == reference_lines
    lisp_text = LISP_PATH.read_text(encoding="utf-8-sig")
    assert '(mon:build4f 2800 "FULL_HEIGHT")' in lisp_text
    assert "(defun c:MONBUILD4FLOW" not in lisp_text
    assert "Creates exactly 101" in lisp_text
    assert "(vla-put-Layer wall layer)" in lisp_text

    candidate_doc = ezdxf.readfile(CANDIDATE_DXF_PATH)
    candidate_counts: dict[str, int] = {}
    candidate_types: dict[str, set[str]] = {}
    for entity in candidate_doc.modelspace():
        layer = str(entity.dxf.layer)
        candidate_counts[layer] = candidate_counts.get(layer, 0) + 1
        candidate_types.setdefault(layer, set()).add(entity.dxftype())
    assert candidate_doc.units == units.MM
    assert candidate_counts == CANDIDATE_EXPECTED
    assert candidate_types["MON-INNER-WALL-SUPPLEMENT"] == {"LINE"}
    assert candidate_types["MON-GLASS-CANDIDATE"] == {"LINE"}
    assert candidate_types["MON-REFERENCE-OUTLINE"] == {"LWPOLYLINE"}
    assert manifest["acceptance"]["expectedDisabledCandidateLayerCounts"] == CANDIDATE_EXPECTED

    camera_doc = ezdxf.readfile(CAMERA_DXF_PATH)
    assert camera_doc.units == units.MM
    camera_points = [
        entity for entity in camera_doc.modelspace() if entity.dxftype() == "POINT"
    ]
    camera_labels = [
        entity for entity in camera_doc.modelspace() if entity.dxftype() == "TEXT"
    ]
    assert len(camera_points) == 73
    assert len(camera_labels) == 73
    x0 = float(manifest["viewerTransform"]["X0"])
    y1 = float(manifest["viewerTransform"]["Y1"])
    expected_points = sorted(
        (
            round(float(camera["x"]) + x0, 6),
            round(y1 - float(camera["y"]), 6),
            0.0,
        )
        for camera in camera_data["cameras"]
    )
    actual_points = sorted(
        (
            round(float(point.dxf.location.x), 6),
            round(float(point.dxf.location.y), 6),
            round(float(point.dxf.location.z), 6),
        )
        for point in camera_points
    )
    assert actual_points == expected_points
    expected_labels = sorted(
        str(camera.get("label") or camera.get("place") or f"CAM-{camera['n']}")
        for camera in camera_data["cameras"]
    )
    assert sorted(str(label.dxf.text) for label in camera_labels) == expected_labels
    assert manifest["cameraControl"]["sensitiveFieldsIncluded"] is False

    print("PASS: Architecture pilot contract")
    print(f"- validated: {target_path.name}")
    print("- active baseline: 12 outer + 89 CAD wall centerlines")
    print("- generated AutoLISP carries the same 101 exact wall endpoints")
    print("- AutoCAD Architecture wall height is fixed at 2800 mm")
    print("- 13 supplemental and 19 valid glass candidates are isolated in a separate DXF")
    print("- 43 legacy drapery-as-glass false positives are rejected")
    print("- one closed 12-vertex H slab boundary")
    print("- 73-camera read-only control overlay with no sensitive fields")
    print("- original CAD world coordinates, millimeter units, 0.0 mm camera offset")


if __name__ == "__main__":
    main()
