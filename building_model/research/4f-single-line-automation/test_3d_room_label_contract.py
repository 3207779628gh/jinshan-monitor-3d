from __future__ import annotations

import json
from pathlib import Path

from build_4f_single_line import filter_rooms


ROOT = Path(__file__).resolve().parent
CAD_ROOM_LABELS_PATH = ROOT / "output" / "4f_cad_room_labels.json"
SCENE_PATH = ROOT / "design-demos" / "4f_3d_scene.json"
GLYPHS_PATH = ROOT / "design-demos" / "4f_3d_glyphs.json"
RUNTIME_PATH = ROOT / "design-demos" / "4f_3d_typography.js"
BUILDER_PATH = ROOT / "build_4f_3d_typography.py"
INDEX_PATH = ROOT / "design-demos" / "3d_type_index.html"
RELIEF_HTML_PATH = ROOT / "design-demos" / "4f_3d_relief.html"
METRICS_PATH = ROOT / "output" / "metrics.json"
REQUIRED_CAD_FIELDS = {
    "cadEntityType",
    "cadHandle",
    "cadLayer",
    "cadRotationDeg",
    "cadStyle",
    "cadTextHeightMm",
}
FORBIDDEN_SIZE_HEURISTIC_TOKENS = (
    "nearest_mm",
    "available_width_m",
    "room_label_size",
)
FORBIDDEN_SEMANTIC_SIZE_FIELDS = (
    "labelTier",
    "semanticTier",
    "roomSizeClass",
)


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def main() -> None:
    failures: list[str] = []
    if not CAD_ROOM_LABELS_PATH.exists():
        failures.append(
            "direct CAD room-label artifact is missing: "
            "output/4f_cad_room_labels.json"
        )
        cad_payload = {"labels": [], "contract": {}}
    else:
        cad_payload = read_json(CAD_ROOM_LABELS_PATH)

    source_rooms = cad_payload.get("labels", [])
    expected_rooms = filter_rooms(source_rooms, "full")
    expected_labels = [
        {
            "text": room["n"],
            "x": round(room["x"] / 1_000.0, 4),
            "z": round(room["y"] / 1_000.0, 4),
            **{field: room[field] for field in REQUIRED_CAD_FIELDS if field in room},
        }
        for room in expected_rooms
    ]
    expected_texts = {label["text"] for label in expected_labels}

    scene = read_json(SCENE_PATH)
    glyphs = read_json(GLYPHS_PATH)
    metrics = read_json(METRICS_PATH)
    runtime = RUNTIME_PATH.read_text(encoding="utf-8")
    builder = BUILDER_PATH.read_text(encoding="utf-8")
    index_html = INDEX_PATH.read_text(encoding="utf-8")
    relief_html = RELIEF_HTML_PATH.read_text(encoding="utf-8")

    if cad_payload.get("contract", {}).get("sourceType") != "direct_dxf_text_entities":
        failures.append("room-label artifact is not declared as direct DXF text entities")
    if cad_payload.get("contract", {}).get("semanticSizeTiers") is not False:
        failures.append("semantic room-size tiers must be explicitly disabled")
    for index, room in enumerate(source_rooms):
        missing = REQUIRED_CAD_FIELDS.difference(room)
        if missing:
            failures.append(
                f"CAD room label {index} is missing source fields: {sorted(missing)}"
            )
            break

    expected_count = metrics["variants"]["precision"]["room_label_count"]
    if expected_count != len(expected_labels):
        failures.append(
            f"source/metrics mismatch: {len(expected_labels)} labels vs {expected_count}"
        )
    actual_labels = [
        {"text": label["text"], "x": label["x"], "z": label["z"]}
        for label in scene["labels"]
    ]
    expected_positions = [
        {"text": label["text"], "x": label["x"], "z": label["z"]}
        for label in expected_labels
    ]
    if actual_labels != expected_positions:
        failures.append(
            f"3D scene contains {len(scene['labels'])} labels; "
            f"expected all {len(expected_labels)} filtered CAD room labels"
        )
    actual_with_metadata = [
        {
            "text": label["text"],
            "x": label["x"],
            "z": label["z"],
            **{field: label[field] for field in REQUIRED_CAD_FIELDS if field in label},
        }
        for label in scene["labels"]
    ]
    if actual_with_metadata != expected_labels:
        failures.append("3D label CAD metadata does not exactly match the direct source")
    for index, label in enumerate(scene["labels"]):
        missing = REQUIRED_CAD_FIELDS.difference(label)
        if missing:
            failures.append(
                f"3D label {index} is missing CAD source fields: {sorted(missing)}"
            )
            break
        if any(field in label for field in FORBIDDEN_SEMANTIC_SIZE_FIELDS):
            failures.append("3D labels must not contain invented semantic size tiers")
            break

    display_scale = scene["contract"].get("cadTextDisplayScaleMetersPerMm")
    if not isinstance(display_scale, (int, float)) or display_scale <= 0:
        failures.append("3D scene has no positive global CAD-text display scale")
    else:
        for label in scene["labels"]:
            expected_size = round(label.get("cadTextHeightMm", 0.0) * display_scale, 3)
            if label.get("sizeMeters") != expected_size:
                failures.append(
                    f"{label['text']}: sizeMeters={label.get('sizeMeters')} "
                    f"is not CAD height × global scale ({expected_size})"
                )
                break

    if scene["contract"].get("labelSource") != "direct_cad_text_entities":
        failures.append("3D scene labelSource is not direct_cad_text_entities")
    if scene["contract"].get("semanticSizeTiers") is not False:
        failures.append("3D scene must explicitly reject semantic size tiers")
    if scene["contract"].get("densityBasedSizing") is not False:
        failures.append("3D scene must explicitly reject density-based sizing")
    if scene["contract"].get("typographyVariant") != "relief":
        failures.append("3D scene typographyVariant is not relief")
    if "T1_4F_rooms.json" in builder or "ROOMS_PATH" in builder:
        failures.append("3D builder still reads the derived floor-plan room JSON")
    for token in FORBIDDEN_SIZE_HEURISTIC_TOKENS:
        if token in builder:
            failures.append(f"3D builder still contains forbidden size heuristic: {token}")

    relief_texts = set(glyphs["variants"]["relief"]["labels"])
    if relief_texts != expected_texts:
        failures.append(
            f"relief glyph set contains {len(relief_texts)} names; "
            f"expected {len(expected_texts)} unique CAD room names"
        )

    # FontTools paths are pre-flipped into SVG Y-down coordinates. Rotating
    # them +90 degrees maps the top of each glyph toward scene -Z, which is the
    # top-camera up direction. -90 degrees reproduces the user's mirrored text.
    if "geometry.rotateX(Math.PI / 2);" not in runtime:
        failures.append("3D label plane is mirrored; expected +90 degree X rotation")
    if (
        "mesh.scale.set(sizeMeters ?? config.sizeMeters, 1, "
        "sizeMeters ?? config.sizeMeters);"
    ) not in runtime:
        failures.append("3D label scale must stay positive on X and Z")
    if (
        "mesh.rotation.y = -THREE.MathUtils.degToRad("
        "label.cadRotationDeg ?? 0);"
    ) not in runtime:
        failures.append("3D label rotation does not preserve the CAD text baseline")

    if index_html.count("4f_3d_relief.html") != 1:
        failures.append("selected-direction page must contain one relief scene")
    if "4f_3d_signal.html" in index_html or "4f_3d_inscription.html" in index_html:
        failures.append("selected-direction page still presents unselected B/C variants")
    if "4f_3d_relief.html?v=" not in index_html:
        failures.append("selected relief iframe has no cache-busting asset version")
    if "4f_3d_typography.js?v=" not in relief_html:
        failures.append("selected relief runtime has no cache-busting asset version")
    if "const ASSET_VERSION =" not in runtime:
        failures.append("3D JSON fetches have no shared cache-busting asset version")

    if failures:
        print("FAIL: selected 3D room-label contract")
        for failure in failures:
            print(f"- {failure}")
        raise SystemExit(1)

    print("PASS: selected 3D room-label contract")
    print(f"- {len(expected_labels)} filtered CAD room labels are extruded")
    print("- low-relief is the only active typography direction")
    print("- glyph top maps toward scene -Z and is readable from top view")


if __name__ == "__main__":
    main()
