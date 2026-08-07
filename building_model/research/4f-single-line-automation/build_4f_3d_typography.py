# -*- coding: utf-8 -*-
"""Build the selected low-relief 4F Three.js room-label data."""

from __future__ import annotations

import json
from pathlib import Path

from fontTools.misc.transform import Transform
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from shapely.geometry import Point, Polygon

from build_4f_single_line import filter_rooms


HERE = Path(__file__).resolve().parent
BUILDING_MODEL = HERE.parents[1]
ZIP = BUILDING_MODEL / "zip"
OUTPUT = HERE / "output"
DEMOS = HERE / "design-demos"
FONTS = Path(r"C:\Windows\Fonts")

FOOTPRINT_PATH = OUTPUT / "4f_monitor-clean_footprint.json"
CAMERAS_PATH = ZIP / "T1_4F_cam_symbols.json"
CAD_ROOM_LABELS_PATH = OUTPUT / "4f_cad_room_labels.json"
METRICS_PATH = OUTPUT / "metrics.json"
ACTIVE_VARIANT = "relief"
CAD_TEXT_DISPLAY_SCALE_METERS_PER_MM = 0.0028

FONT_VARIANTS = {
    "relief": {
        "name": "低矮浮雕 · 完整房名",
        "font": FONTS / "HarmonyOS_Sans_SC_Medium.ttf",
        "fontLabel": "HarmonyOS Sans SC Medium",
        "depthMeters": 0.18,
        "sizeMeters": 1.05,
        "topColor": "#d9ecff",
        "sideColor": "#537da5",
        "slabColor": "#87b7df",
        "accentColor": "#7fc9ff",
        "description": "50 个直接读取的 CAD 房间名按原坐标落位，低矮文字从楼层表面自然浮起。",
    },
    "signal": {
        "name": "B · 导视粗黑",
        "font": FONTS / "Noto Sans SC Bold (TrueType).otf",
        "fontLabel": "Noto Sans SC Bold",
        "depthMeters": 0.34,
        "sizeMeters": 1.72,
        "topColor": "#ffe29a",
        "sideColor": "#b56b25",
        "slabColor": "#719cc0",
        "accentColor": "#ffca68",
        "description": "粗黑高对比，远距离和倾斜视角最容易识别。",
    },
    "inscription": {
        "name": "C · 明朝铭牌",
        "font": FONTS / "NotoSerifSC-VF.ttf",
        "fontLabel": "Noto Serif SC",
        "depthMeters": 0.24,
        "sizeMeters": 1.68,
        "topColor": "#b9efe0",
        "sideColor": "#347d76",
        "slabColor": "#7daea9",
        "accentColor": "#8ce0cd",
        "description": "笔画更有辨识度，像建筑导视铭牌而不是普通 UI 字。",
    },
}


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def label_paths(font_path: Path, texts: list[str]) -> dict[str, dict]:
    if not font_path.exists():
        raise FileNotFoundError(font_path)
    font = TTFont(font_path, lazy=True)
    try:
        glyph_set = font.getGlyphSet()
        cmap = font.getBestCmap() or {}
        units_per_em = float(font["head"].unitsPerEm)
        hmtx = font["hmtx"].metrics
        scale = 1.0 / units_per_em
        result = {}

        for text in texts:
            cursor = 0.0
            path_pen = SVGPathPen(glyph_set)
            missing = []
            for character in text:
                glyph_name = cmap.get(ord(character))
                if glyph_name is None:
                    missing.append(character)
                    continue
                transform = Transform(scale, 0, 0, -scale, cursor, 0)
                glyph_set[glyph_name].draw(TransformPen(path_pen, transform))
                cursor += hmtx[glyph_name][0] * scale

            if missing:
                raise ValueError(f"{font_path.name} is missing glyphs: {missing}")
            result[text] = {
                "path": path_pen.getCommands(),
                "advanceEm": round(cursor, 6),
            }
        return result
    finally:
        font.close()


def main() -> None:
    footprint = read_json(FOOTPRINT_PATH)
    metrics = read_json(METRICS_PATH)
    camera_data = read_json(CAMERAS_PATH)
    cad_room_payload = read_json(CAD_ROOM_LABELS_PATH)
    room_data = cad_room_payload["labels"]
    points_mm = footprint["points"]
    polygon = Polygon(points_mm)

    if cad_room_payload.get("contract", {}).get("sourceType") != "direct_dxf_text_entities":
        raise RuntimeError("3D labels must come from direct DXF text entities")
    if cad_room_payload.get("contract", {}).get("semanticSizeTiers") is not False:
        raise RuntimeError("semantic room-size tiers are not part of the user requirement")
    if footprint["diagnostics"]["mode"] != "orthogonal_h":
        raise RuntimeError("3D operator scene requires the orthogonal_h footprint")
    if len(points_mm) != 12:
        raise RuntimeError("3D operator scene requires the canonical 12-vertex H")

    cameras = []
    for camera in camera_data["cameras"]:
        point = Point(float(camera["x"]), float(camera["y"]))
        if not polygon.buffer(150.0).covers(point):
            raise RuntimeError(f"camera {camera['n']} is outside the 3D footprint")
        cameras.append(
            {
                "n": int(camera["n"]),
                "x": round(float(camera["x"]) / 1_000.0, 4),
                "z": round(float(camera["y"]) / 1_000.0, 4),
                "rot": round(float(camera.get("rot", camera.get("dir", 0.0))), 2),
                "state": camera.get("state", "unknown"),
            }
        )

    source_rooms = filter_rooms(room_data, "full")
    expected_room_count = metrics["variants"]["precision"]["room_label_count"]
    if len(source_rooms) != expected_room_count:
        raise RuntimeError(
            f"filtered CAD rooms changed: {len(source_rooms)} != {expected_room_count}"
        )

    labels = []
    for room in source_rooms:
        if not polygon.buffer(150.0).covers(Point(room["x"], room["y"])):
            raise RuntimeError(f"label {room['n']} is outside the 3D footprint")
        cad_text_height_mm = float(room["cadTextHeightMm"])
        if cad_text_height_mm <= 0:
            raise RuntimeError(f"label {room['n']} has no positive CAD text height")
        labels.append(
            {
                "text": room["n"],
                "x": round(room["x"] / 1_000.0, 4),
                "z": round(room["y"] / 1_000.0, 4),
                "sizeMeters": round(
                    cad_text_height_mm * CAD_TEXT_DISPLAY_SCALE_METERS_PER_MM,
                    3,
                ),
                "cadEntityType": room["cadEntityType"],
                "cadHandle": room["cadHandle"],
                "cadLayer": room["cadLayer"],
                "cadRotationDeg": room["cadRotationDeg"],
                "cadStyle": room["cadStyle"],
                "cadTextHeightMm": cad_text_height_mm,
            }
        )

    scene = {
        "name": "1号楼 4F · 纯轮廓 3D 字体试验",
        "outlineMeters": [
            [round(x / 1_000.0, 4), round(y / 1_000.0, 4)] for x, y in points_mm
        ],
        "slabHeightMeters": 0.8,
        "cameras": cameras,
        "labels": labels,
        "contract": {
            **metrics["coordinate_contract"],
            "renderedInternalWallCount": 0,
            "outlineMode": "orthogonal_h",
            "outlineVertices": len(points_mm),
            "labelSource": "direct_cad_text_entities",
            "labelCount": len(labels),
            "labelUniqueNameCount": len({label["text"] for label in labels}),
            "labelCoordinateMaxDeltaMm": 0.0,
            "cadTextDisplayScaleMetersPerMm": CAD_TEXT_DISPLAY_SCALE_METERS_PER_MM,
            "semanticSizeTiers": False,
            "densityBasedSizing": False,
            "typographyVariant": ACTIVE_VARIANT,
        },
    }

    unique_text = sorted({label["text"] for label in labels})
    glyphs = {"variants": {}}
    for slug, config in FONT_VARIANTS.items():
        glyphs["variants"][slug] = {
            key: value
            for key, value in config.items()
            if key != "font"
        }
        glyphs["variants"][slug]["labels"] = label_paths(
            config["font"],
            unique_text,
        )

    DEMOS.mkdir(parents=True, exist_ok=True)
    (DEMOS / "4f_3d_scene.json").write_text(
        json.dumps(scene, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    (DEMOS / "4f_3d_glyphs.json").write_text(
        json.dumps(glyphs, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    print(
        json.dumps(
            {
                "outlineVertices": len(points_mm),
                "renderedInternalWallCount": 0,
                "cameraCount": len(cameras),
                "cameraMaxDeltaMm": scene["contract"]["camera_max_abs_delta_mm"],
                "labelCount": len(labels),
                "uniqueRoomNameCount": len(unique_text),
                "cadTextHeightMm": sorted(
                    {label["cadTextHeightMm"] for label in labels}
                ),
                "semanticSizeTiers": False,
                "activeTypographyVariant": ACTIVE_VARIANT,
                "fontDirections": list(FONT_VARIANTS),
            },
            ensure_ascii=False,
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
