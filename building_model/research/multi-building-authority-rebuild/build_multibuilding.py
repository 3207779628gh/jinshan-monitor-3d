#!/usr/bin/env python3
"""批量生成 2/5/8 号楼权威支撑预览与 9 号楼 security-only 草模。

墙体规则：从同一批 CAD 渲染底图中只保留长的水平/竖直单线，关闭门位不进入
运行数据。这个版本是扩楼栋的可审查中间产物：几何方法和源质量会写入每个
scene，9 号楼没有建筑 CAD 时不会被标成 authority_ready。
"""
from __future__ import annotations

import hashlib
import json
import math
import re
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image

TASK_DIR = Path(__file__).resolve().parent
PROJECT_DIR = TASK_DIR.parents[2]
ZIP_DIR = PROJECT_DIR / "building_model" / "zip"
OUTPUT_DIR = TASK_DIR / "output"
CONFIG_PATH = TASK_DIR / "floor-configs.json"


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def file_record(path: str | None, role: str) -> dict[str, object] | None:
    if not path:
        return None
    p = Path(path)
    if not p.is_file():
        return {"path": str(p), "role": role, "missing": True}
    stat = p.stat()
    return {
        "path": str(p),
        "role": role,
        "size_bytes": stat.st_size,
        "sha256": sha256(p),
        "read_only_input": True,
    }


def load_json(path: Path, default):
    if not path.is_file():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def dimension_meta(item: dict[str, object]) -> dict[str, float]:
    """Resolve the rendered-CAD canvas size in the same local millimetres used by
    the derived room/camera JSON.  Falling back to pixels is only acceptable for
    an uncalibrated source; the T4/T6/T3 packages all carry a *_meta.json file.
    """
    explicit = item.get("meta")
    candidates = [str(explicit)] if explicit else []
    if not explicit:
        code = str(item.get("code", ""))
        floor = str(item.get("floor", ""))
        if code in {"T4", "T6", "T3"}:
            candidates.append(f"{code}_{floor}_meta.json")
            if code == "T6" and floor in {f"{n}F" for n in range(3, 14)}:
                candidates.append("T6_3-13F_meta.json")
    for candidate in candidates:
        meta = load_json(ZIP_DIR / candidate, {})
        if meta.get("W") and meta.get("H"):
            return {"width_mm": float(meta["W"]), "height_mm": float(meta["H"]), "meta_file": candidate}
    return {}


def image_to_axis_segments(image_path: Path, width_mm: float, height_mm: float) -> list[dict[str, object]]:
    """从黑白 CAD 渲染图抽取长轴线并合并双线墙。

    不追踪门弧、家具和文字轮廓；只保留长水平/竖直运行，作为可读的单线墙。
    """
    image = Image.open(image_path).convert("L")
    px_w, px_h = image.size
    pixels = image.load()
    dark_threshold = 175
    min_run_px = max(22, int(min(px_w, px_h) * 0.018))

    horizontal: list[tuple[float, float, float]] = []
    for py in range(px_h):
        runs: list[tuple[int, int]] = []
        start = None
        for px in range(px_w):
            is_dark = pixels[px, py] < dark_threshold
            if is_dark and start is None:
                start = px
            elif not is_dark and start is not None:
                if px - start >= min_run_px:
                    runs.append((start, px - 1))
                start = None
        if start is not None and px_w - start >= min_run_px:
            runs.append((start, px_w - 1))
        for x1, x2 in runs:
            horizontal.append((float(py), float(x1), float(x2)))

    vertical: list[tuple[float, float, float]] = []
    for px in range(px_w):
        runs = []
        start = None
        for py in range(px_h):
            is_dark = pixels[px, py] < dark_threshold
            if is_dark and start is None:
                start = py
            elif not is_dark and start is not None:
                if py - start >= min_run_px:
                    runs.append((start, py - 1))
                start = None
        if start is not None and px_h - start >= min_run_px:
            runs.append((start, px_h - 1))
        for y1, y2 in runs:
            vertical.append((float(px), float(y1), float(y2)))

    def cluster_lines(rows, axis_gap_px: float = 7.0):
        groups: list[list[tuple[float, float, float]]] = []
        for row in sorted(rows):
            if not groups or row[0] - groups[-1][-1][0] > axis_gap_px:
                groups.append([])
            groups[-1].append(row)
        return groups

    def merge(group_rows, orientation: str):
        axis = sum(row[0] for row in group_rows) / len(group_rows)
        intervals = sorted((min(row[1], row[2]), max(row[1], row[2])) for row in group_rows)
        merged: list[list[float]] = []
        for start, end in intervals:
            if not merged or start > merged[-1][1] + 9.0:
                merged.append([start, end])
            else:
                merged[-1][1] = max(merged[-1][1], end)
        result = []
        for start, end in merged:
            if end - start < min_run_px * 1.6:
                continue
            if orientation == "H":
                x1, x2 = start / px_w * width_mm, end / px_w * width_mm
                y = axis / px_h * height_mm
                result.append(("H", x1, y, x2, y))
            else:
                x = axis / px_w * width_mm
                y1, y2 = start / px_h * height_mm, end / px_h * height_mm
                result.append(("V", x, y1, x, y2))
        return result

    raw = []
    for group in cluster_lines(horizontal):
        raw.extend(merge(group, "H"))
    for group in cluster_lines(vertical):
        raw.extend(merge(group, "V"))

    # Collapse coincident axes and close only tiny gaps; long outliers remain visible in QA.
    buckets: dict[tuple[str, int], list[tuple[float, float]]] = defaultdict(list)
    for orientation, x1, y1, x2, y2 in raw:
        axis = y1 if orientation == "H" else x1
        start, end = (x1, x2) if orientation == "H" else (y1, y2)
        buckets[(orientation, round(axis / 50.0))].append((min(start, end), max(start, end)))
    output = []
    for (orientation, axis_key), intervals in buckets.items():
        axis = axis_key * 50.0
        merged: list[list[float]] = []
        for start, end in sorted(intervals):
            if not merged or start > merged[-1][1] + 180.0:
                merged.append([start, end])
            else:
                merged[-1][1] = max(merged[-1][1], end)
        for start, end in merged:
            if end - start < 350.0:
                continue
            if orientation == "H":
                output.append({"x1_mm": start, "y1_mm": axis, "x2_mm": end, "y2_mm": axis})
            else:
                output.append({"x1_mm": axis, "y1_mm": start, "x2_mm": axis, "y2_mm": end})
    output.sort(key=lambda wall: (wall["y1_mm"], wall["x1_mm"], wall["x2_mm"], wall["y2_mm"]))
    for index, wall in enumerate(output, start=1):
        wall.update({"id": f"W-{index:04d}", "outer": False, "source_layer": "rendered-CAD-wall-axis", "method": "rendered_authority_axis_simplification", "topology_role": "wall_axis"})
    return output


def filter_labels(rows: list[dict[str, object]]) -> list[dict[str, object]]:
    excluded_parts = ("井", "交换机房", "加压", "排风", "排烟", "送风", "回风", "水井", "电井", "技术", "图例", "尺寸")
    out = []
    for row in rows:
        text = str(row.get("n", row.get("text", ""))).strip()
        if not text or len(text) > 24 or not re.search(r"[\u4e00-\u9fff]", text):
            continue
        if any(part in text for part in excluded_parts):
            continue
        if any(item["text"] == text and abs(item["x_mm"] - float(row.get("x", 0))) < 180 and abs(item["y_mm"] - float(row.get("y", 0))) < 180 for item in out):
            continue
        out.append({"text": text, "x_mm": float(row.get("x", 0)), "y_mm": float(row.get("y", 0)), "rotation_rad": 0.0, "source_mapping": "security-or-CAD-derived-label-audit"})
    return out


def scene_coordinates(scene: dict[str, object]) -> None:
    points = scene["footprint"]["points"]
    min_x = min(point["x_mm"] for point in points)
    max_x = max(point["x_mm"] for point in points)
    min_y = min(point["y_mm"] for point in points)
    max_y = max(point["y_mm"] for point in points)
    ox, oy = (min_x + max_x) / 2.0, (min_y + max_y) / 2.0

    def convert(x, y):
        return [(float(x) - ox) / 1000.0, -(float(y) - oy) / 1000.0]

    scene["coordinate_system"] = {"cad_units": "millimetres", "scene_units": "metres", "cad_origin_used_mm": [ox, oy], "mapping": "scene_x=(x-origin_x)/1000; scene_z=-(y-origin_y)/1000"}
    for item in points:
        item["scene"] = convert(item["x_mm"], item["y_mm"])
    for wall in scene["walls"]:
        wall["scene_start"] = convert(wall["x1_mm"], wall["y1_mm"])
        wall["scene_end"] = convert(wall["x2_mm"], wall["y2_mm"])
    for label in scene["labels"]:
        label["scene"] = convert(label["x_mm"], label["y_mm"])
    for camera in scene["cameras"]:
        camera["scene"] = convert(camera["x_mm"], camera["y_mm"])


def render_qa(scene: dict[str, object], output: Path) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    points = scene["footprint"]["points"]
    loop = points + [points[0]]
    figure, axis = plt.subplots(figsize=(10, 8), dpi=130)
    axis.fill([p["x_mm"] for p in loop], [p["y_mm"] for p in loop], color="#dbeafe", alpha=0.75)
    axis.plot([p["x_mm"] for p in loop], [p["y_mm"] for p in loop], color="#1d4ed8", linewidth=1.7)
    for wall in scene["walls"]:
        axis.plot([wall["x1_mm"], wall["x2_mm"]], [wall["y1_mm"], wall["y2_mm"]], color="#64748b", linewidth=0.55, alpha=0.8)
    axis.scatter([c["x_mm"] for c in scene["cameras"]], [c["y_mm"] for c in scene["cameras"]], s=10, color="#00a86b", zorder=5)
    for label in scene["labels"]:
        axis.text(label["x_mm"], label["y_mm"], label["text"], fontsize=3.7, ha="center", va="center")
    axis.set_aspect("equal", adjustable="box")
    axis.set_title(f"{scene['building']['name']} {scene['building']['floor']}｜{scene['quality']['status']}\n墙={len(scene['walls'])} 区域名={len(scene['labels'])} 相机={len(scene['cameras'])} 门=0")
    axis.grid(color="#cbd5e1", linewidth=0.25, alpha=0.5)
    output.parent.mkdir(parents=True, exist_ok=True)
    figure.tight_layout()
    figure.savefig(output, bbox_inches="tight")
    plt.close(figure)


def build_one(item: dict[str, object]) -> dict[str, object]:
    image_path = ZIP_DIR / str(item["image"])
    if not image_path.is_file():
        raise FileNotFoundError(image_path)
    image = Image.open(image_path)
    dimensions = dimension_meta(item)
    width_mm = float(item.get("width_mm") or dimensions.get("width_mm") or image.width)
    height_mm = float(item.get("height_mm") or dimensions.get("height_mm") or image.height)
    walls = image_to_axis_segments(image_path, width_mm, height_mm)
    if not walls:
        raise RuntimeError(f"{item['id']}: no simplified wall axes")
    xs = [coord for wall in walls for coord in (wall["x1_mm"], wall["x2_mm"])]
    ys = [coord for wall in walls for coord in (wall["y1_mm"], wall["y2_mm"])]
    pad = 300.0
    footprint_points = [[min(xs) - pad, min(ys) - pad], [max(xs) + pad, min(ys) - pad], [max(xs) + pad, max(ys) + pad], [min(xs) - pad, max(ys) + pad]]
    rooms = load_json(ZIP_DIR / str(item["rooms"]), [])
    cameras_payload = load_json(ZIP_DIR / str(item["cameras"]), [])
    cameras = cameras_payload.get("cameras", cameras_payload) if isinstance(cameras_payload, dict) else cameras_payload
    cameras = []
    for index, camera in enumerate((cameras_payload.get("cameras", []) if isinstance(cameras_payload, dict) else cameras_payload), start=1):
        x = float(camera.get("x", camera.get("x_mm", camera.get("cx", 0))))
        y = float(camera.get("y", camera.get("y_mm", camera.get("cy", 0))))
        cameras.append({"id": str(camera.get("label") or camera.get("id") or f"{item['floor']}-CAM-{index:03d}"), "x_mm": x, "y_mm": y, "rotation_rad": math.radians(float(camera.get("rot", camera.get("dir", 0)))), "state": camera.get("state", "unknown"), "gb": camera.get("gb", ""), "symbol_type": camera.get("type", "dome"), "placement": "interior_or_wall_edge", "draft": bool(item.get("draft", False)), "source_mapping": "security-DWG-derived-camera-audit"})
    labels = filter_labels(rooms)
    scene = {
        "schema": "multi-building-authority-preview-scene/v1",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "building": {"id": item["building_id"], "name": item["building_name"], "code": item["code"], "floor": item["floor"]},
        "quality": {"status": item.get("status", "authority_backed_preview"), "source_quality": item.get("source_quality", "authority_backed_preview"), "flags": item.get("quality_flags", []), "geometry_method": "rendered_authority_axis_simplification", "manual_coordinate_calibration": False},
        "authority_sources": {"architecture": file_record(item.get("architecture"), "architecture/finish CAD authority"), "security": file_record(item.get("security"), "security CAD authority"), "render_meta": file_record(str(ZIP_DIR / dimensions["meta_file"]) if dimensions.get("meta_file") else None, "derived canvas calibration")},
        "dimensions": {"wall_height_m": 2.8, "wall_thickness_m": 0.2, "runtime_wall_geometry": "single_vertical_plane"},
        "door_policy": {"mode": "closed_wall_no_runtime_doors", "render_doors": False, "cut_wall_openings": False, "source_door_entities_read_only": 0, "description": "门不进入运行几何；墙体按单线连续显示。"},
        "footprint": {"source": "long-axis bounds from rendered authority floor", "source_layer": "rendered-CAD-wall-axis", "points": [{"index": i + 1, "x_mm": p[0], "y_mm": p[1]} for i, p in enumerate(footprint_points)]},
        "walls": walls, "doors": [], "door_review_candidates": [], "labels": labels, "excluded_labels": [], "cameras": cameras,
        "metrics": {"walls": len(walls), "labels": len(labels), "cameras": len(cameras), "doors": 0, "wall_axis_method": "long horizontal/vertical runs, double-line collapse, short-spur rejection"},
    }
    scene_coordinates(scene)
    out_json = OUTPUT_DIR / f"{item['id']}_scene.json"
    out_png = OUTPUT_DIR / f"{item['id']}_qa.png"
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(scene, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    render_qa(scene, out_png)
    return scene


def main() -> None:
    configs = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    manifest = {"schema": "multi-building-authority-source-manifest/v1", "generated_at": datetime.now(timezone.utc).isoformat(), "entries": [], "blocked": []}
    for item in configs:
        try:
            scene = build_one(item)
        except Exception as exc:
            manifest["blocked"].append({"id": item["id"], "reason": str(exc), "item": item})
            print(json.dumps({"id": item["id"], "status": "blocked", "reason": str(exc)}, ensure_ascii=False))
            continue
        entry = {"id": item["id"], "building": item["building_name"], "floor": item["floor"], "status": scene["quality"]["status"], "source_quality": scene["quality"]["source_quality"], "output": str(OUTPUT_DIR / f"{item['id']}_scene.json"), "qa_png": str(OUTPUT_DIR / f"{item['id']}_qa.png"), "wall_count": len(scene["walls"]), "label_count": len(scene["labels"]), "camera_count": len(scene["cameras"]), "source_architecture": file_record(item.get("architecture"), "architecture"), "source_security": file_record(item.get("security"), "security")}
        manifest["entries"].append(entry)
        print(json.dumps({"id": item["id"], "status": scene["quality"]["status"], "walls": len(scene["walls"]), "labels": len(scene["labels"]), "cameras": len(scene["cameras"]), "doors": 0}, ensure_ascii=False))
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUTPUT_DIR / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
