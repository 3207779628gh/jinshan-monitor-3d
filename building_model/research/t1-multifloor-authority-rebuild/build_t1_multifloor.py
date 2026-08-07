#!/usr/bin/env python3
"""Build reusable no-door T1 floor scenes directly from authority CAD files."""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import logging
import math
import re
import subprocess
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from statistics import median
from typing import Iterable, Iterator, Sequence

import ezdxf
import matplotlib
import numpy as np
from ezdxf import bbox as ezdxf_bbox
from scipy.optimize import linear_sum_assignment
from shapely.geometry import LineString, Point, Polygon

matplotlib.use("Agg")
matplotlib.rcParams["font.family"] = ["Microsoft YaHei", "SimHei", "DejaVu Sans"]
matplotlib.rcParams["axes.unicode_minus"] = False
import matplotlib.pyplot as plt


TASK_DIR = Path(__file__).resolve().parent
PROJECT_DIR = TASK_DIR.parents[2]
LEGACY_BUILDER = (
    PROJECT_DIR / "building_model" / "research" / "4f-authority-rebuild" / "build_authority_4f.py"
)
ODA_EXE = (
    PROJECT_DIR
    / "building_model"
    / "research"
    / "4f-single-line-automation"
    / "architecture-pilot"
    / "oda-portable"
    / "runtime"
    / "ODAFileConverter.exe"
)
TEMP_DXF_DIR = Path(r"C:\Temp\codext1-multifloor")
OUTPUT_DIR = TASK_DIR / "output"
MANIFEST_PATH = TASK_DIR / "source-cache" / "manifest.json"

logging.disable(logging.WARNING)


def load_geometry_module():
    spec = importlib.util.spec_from_file_location("authority_4f_geometry", LEGACY_BUILDER)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load geometry module: {LEGACY_BUILDER}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


GEOMETRY = load_geometry_module()

ROOM_EXACT_EXCLUDES = {
    "上",
    "下",
    "进",
    "上4步",
    "下4步",
    "参见",
    "移动收纳",
    "茶水柜",
    "成品茶水柜",
    "装饰画",
    "橱窗",
    "自助售卖",
    "企业文化展示墙",
    "直饮水",
    "直饮水机",
    "灯箱",
    "投影幕",
    "台吧",
    "吧台",
    "活动沙发",
    "雕塑",
    "艺术装置",
}
ROOM_PART_EXCLUDES = (
    "井",
    "交换机房",
    "消防联动",
    "摄像机支架",
    "参见",
    "详见",
    "预留",
    "设备柜",
    "机柜空调",
    "半嵌",
    "内嵌",
    "显示屏",
    "发光字体",
    "成品艺术",
    "成品端景",
    "防水",
    "加固",
    "此处为",
)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def source_record(path: Path, role: str) -> dict[str, object]:
    stat = path.stat()
    return {
        "path": str(path),
        "role": role,
        "size_bytes": stat.st_size,
        "last_write_time_local": datetime.fromtimestamp(stat.st_mtime).astimezone().isoformat(),
        "sha256": sha256(path),
    }


def ensure_dxf(source: Path) -> tuple[Path, dict[str, object]]:
    if source.suffix.lower() == ".dxf":
        return source, {"method": "authority_is_dxf", "path": str(source)}
    if source.suffix.lower() != ".dwg":
        raise RuntimeError(f"Unsupported CAD source: {source}")
    if not ODA_EXE.is_file():
        raise FileNotFoundError(ODA_EXE)
    TEMP_DXF_DIR.mkdir(parents=True, exist_ok=True)
    target = TEMP_DXF_DIR / f"{source.stem}.dxf"
    cache_valid = target.is_file() and target.stat().st_mtime >= source.stat().st_mtime
    if not cache_valid:
        command = [
            str(ODA_EXE),
            str(source.parent),
            str(TEMP_DXF_DIR),
            "ACAD2018",
            "DXF",
            "0",
            "1",
            source.name,
        ]
        completed = subprocess.run(command, check=False, capture_output=True, text=True)
        if completed.returncode != 0 or not target.is_file():
            raise RuntimeError(
                "ODA conversion failed: "
                f"exit={completed.returncode}; stderr={completed.stderr[-500:]}"
            )
    return target, {
        "method": "ODA_ACAD2018_DXF",
        "converter": str(ODA_EXE),
        "cache_reused": cache_valid,
        "path": str(target),
        "sha256": sha256(target),
    }


def in_bounds(x: float, y: float, bounds: Sequence[float]) -> bool:
    return bounds[0] <= x <= bounds[1] and bounds[2] <= y <= bounds[3]


def segment_intersects_bounds(
    x1: float, y1: float, x2: float, y2: float, bounds: Sequence[float]
) -> bool:
    return not (
        max(x1, x2) < bounds[0]
        or min(x1, x2) > bounds[1]
        or max(y1, y2) < bounds[2]
        or min(y1, y2) > bounds[3]
    )


def normalized_wall_layer(layer: str) -> str | None:
    upper = layer.upper()
    if "S-CURTAIN WALL" in upper:
        return "S-CURTAIN WALL 幕墙"
    if "S-S.WALL" in upper:
        return layer
    return None


def extract_recursive_wall_rows(
    doc: ezdxf.document.Drawing, bounds: Sequence[float]
) -> tuple[list[dict[str, object]], dict[str, object]]:
    rows: list[dict[str, object]] = []
    entity_counts: Counter[str] = Counter()
    sequence = 0
    ignored_virtual_errors = 0

    def walk(entity, inherited_layer: str = "0", depth: int = 0, parent: str = "") -> None:
        nonlocal sequence, ignored_virtual_errors
        entity_type = entity.dxftype()
        entity_counts[entity_type] += 1
        raw_layer = str(entity.dxf.get("layer", "0"))
        effective_layer = inherited_layer if raw_layer == "0" else raw_layer
        if entity_type == "INSERT":
            if depth > 12:
                return
            block_name = str(entity.dxf.get("name", "?"))
            next_parent = f"{parent}/{block_name}"
            try:
                for child in entity.virtual_entities():
                    walk(child, effective_layer, depth + 1, next_parent)
            except Exception:
                ignored_virtual_errors += 1
            return

        wall_layer = normalized_wall_layer(effective_layer)
        if wall_layer is None:
            return
        sequence += 1
        handle = str(entity.dxf.get("handle", "") or f"{parent}:virtual-{sequence}")

        def add(kind: str, closed: bool, first, second) -> None:
            x1, y1 = float(first[0]), float(first[1])
            x2, y2 = float(second[0]), float(second[1])
            length = math.hypot(x2 - x1, y2 - y1)
            if length < 1.0 or not segment_intersects_bounds(x1, y1, x2, y2, bounds):
                return
            rows.append(
                {
                    "kind": kind,
                    "handle": handle,
                    "layer": wall_layer,
                    "depth": depth,
                    "parent_handle": parent,
                    "closed": closed,
                    "x1": x1,
                    "y1": y1,
                    "x2": x2,
                    "y2": y2,
                    "length": length,
                }
            )

        if entity_type == "LINE":
            add("LINE", False, entity.dxf.start, entity.dxf.end)
        elif entity_type == "LWPOLYLINE":
            points = [(point[0], point[1]) for point in entity.get_points("xy")]
            closed = bool(entity.closed)
            for index in range(len(points) - 1):
                add("POLYLINE", closed, points[index], points[index + 1])
            if closed and len(points) > 2:
                add("POLYLINE", closed, points[-1], points[0])
        elif entity_type == "POLYLINE":
            points = [(vertex.dxf.location.x, vertex.dxf.location.y) for vertex in entity.vertices]
            closed = bool(entity.is_closed)
            for index in range(len(points) - 1):
                add("POLYLINE", closed, points[index], points[index + 1])
            if closed and len(points) > 2:
                add("POLYLINE", closed, points[-1], points[0])

    for top_level in doc.modelspace():
        walk(top_level)
    return rows, {
        "method": "recursive_virtual_block_expansion_with_layer_zero_inheritance",
        "row_count": len(rows),
        "entity_counts": dict(entity_counts),
        "ignored_virtual_entity_errors": ignored_virtual_errors,
    }


def clean_text(text: str) -> str:
    normalized = " ".join((text or "").replace("\\P", " ").replace("\n", " ").split())
    normalized = re.sub(r"(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])", "", normalized)
    normalized = re.sub(r"([（(])\s+", r"\1", normalized)
    normalized = re.sub(r"\s+([）)])", r"\1", normalized)
    return normalized


def text_value(entity) -> str:
    return clean_text(entity.plain_text() if entity.dxftype() == "MTEXT" else entity.dxf.text)


def direct_text_rows(doc, bounds: Sequence[float]) -> list[dict[str, object]]:
    rows: list[dict[str, object]] = []
    for entity in doc.modelspace():
        if entity.dxftype() not in {"TEXT", "MTEXT"}:
            continue
        point = entity.dxf.insert
        if not in_bounds(point.x, point.y, bounds):
            continue
        rows.append(
            {
                "text": text_value(entity),
                "x": float(point.x),
                "y": float(point.y),
                "layer": str(entity.dxf.layer),
                "handle": str(entity.dxf.handle),
                "rotation_rad": math.radians(float(entity.dxf.get("rotation", 0.0))),
            }
        )
    return rows


def derive_alignment(
    architecture_rows: Sequence[dict[str, object]],
    security_rows: Sequence[dict[str, object]],
) -> dict[str, object]:
    architecture_by_text: dict[str, list[dict[str, object]]] = defaultdict(list)
    security_by_text: dict[str, list[dict[str, object]]] = defaultdict(list)

    def eligible(text: str) -> bool:
        return (
            1 < len(text) <= 80
            and not re.fullmatch(r"[\d\W_]+", text)
            and not re.match(r"^[15]F-[12]JK", text)
        )

    for row in architecture_rows:
        if eligible(str(row["text"])):
            architecture_by_text[str(row["text"])].append(row)
    for row in security_rows:
        if eligible(str(row["text"])):
            security_by_text[str(row["text"])].append(row)

    offsets: list[tuple[float, float, str, str, str]] = []
    for text in architecture_by_text.keys() & security_by_text.keys():
        architecture_matches = architecture_by_text[text]
        security_matches = security_by_text[text]
        if len(architecture_matches) > 30 or len(security_matches) > 30:
            continue
        for architecture in architecture_matches:
            for security in security_matches:
                offsets.append(
                    (
                        float(security["x"]) - float(architecture["x"]),
                        float(security["y"]) - float(architecture["y"]),
                        text,
                        str(architecture["handle"]),
                        str(security["handle"]),
                    )
                )
    if not offsets:
        raise RuntimeError("No shared CAD text anchors for architecture/security alignment")
    quantized = Counter((round(dx / 10.0) * 10.0, round(dy / 10.0) * 10.0) for dx, dy, *_ in offsets)
    mode, mode_count = quantized.most_common(1)[0]
    consensus = [
        offset
        for offset in offsets
        if abs(offset[0] - mode[0]) <= 35.0 and abs(offset[1] - mode[1]) <= 35.0
    ]
    if len(consensus) < 3:
        raise RuntimeError(f"CAD alignment consensus too small: {len(consensus)}")
    dx = float(median(offset[0] for offset in consensus))
    dy = float(median(offset[1] for offset in consensus))
    residuals = [math.hypot(offset[0] - dx, offset[1] - dy) for offset in consensus]
    return {
        "method": "dominant_shared_CAD_text_translation_consensus",
        "security_minus_architecture_mm": [dx, dy],
        "quantized_mode_mm": [mode[0], mode[1]],
        "mode_support": mode_count,
        "consensus_count": len(consensus),
        "distinct_anchor_texts": sorted({offset[2] for offset in consensus}),
        "max_consensus_residual_mm": max(residuals),
        "anchors": [
            {
                "text": offset[2],
                "architecture_handle": offset[3],
                "security_handle": offset[4],
                "offset_mm": [offset[0], offset[1]],
            }
            for offset in consensus[:150]
        ],
        "manual_coordinate_calibration": False,
    }


def room_exclusion_reason(text: str) -> str | None:
    normalized = text.strip()
    if not normalized:
        return "empty"
    if normalized in ROOM_EXACT_EXCLUDES:
        return "furniture_or_directional_annotation"
    if any(part in normalized for part in ROOM_PART_EXCLUDES):
        return "technical_or_instruction_annotation"
    if len(normalized) > 24:
        return "long_instruction_annotation"
    if re.fullmatch(r"\d+(?:\.\d+)?㎡", normalized):
        return "area_value"
    if re.fullmatch(r"FM\S+", normalized, flags=re.IGNORECASE):
        return "material_code"
    return None


def paper_space_text_rows(doc, source: dict[str, object]) -> list[dict[str, object]]:
    layout = doc.layout(str(source["layout"]))
    viewport = doc.entitydb[str(source["viewportHandle"])]
    center = viewport.dxf.center
    view_center = viewport.dxf.view_center_point
    target = viewport.dxf.view_target_point
    twist = float(viewport.dxf.get("view_twist_angle", 0.0))
    scale = float(viewport.dxf.view_height) / float(viewport.dxf.height)
    model_center_x = float(target.x + view_center.x)
    model_center_y = float(target.y + view_center.y)
    x_min = float(center.x - viewport.dxf.width / 2.0)
    x_max = float(center.x + viewport.dxf.width / 2.0)
    y_min = float(center.y - viewport.dxf.height / 2.0)
    y_max = float(center.y + viewport.dxf.height / 2.0)
    cosine, sine = math.cos(twist), math.sin(twist)
    rows: list[dict[str, object]] = []
    for entity in layout:
        if entity.dxftype() not in {"TEXT", "MTEXT"}:
            continue
        point = entity.dxf.insert
        if not (x_min <= point.x <= x_max and y_min <= point.y <= y_max):
            continue
        local_x = (float(point.x) - float(center.x)) * scale
        local_y = (float(point.y) - float(center.y)) * scale
        model_x = model_center_x + local_x * cosine - local_y * sine
        model_y = model_center_y + local_x * sine + local_y * cosine
        rows.append(
            {
                "text": text_value(entity),
                "x": model_x,
                "y": model_y,
                "layer": str(entity.dxf.layer),
                "handle": str(entity.dxf.handle),
                "rotation_rad": math.radians(float(entity.dxf.get("rotation", 0.0))) + twist,
                "source_mapping": "paper_space_viewport_inverse",
                "viewport_handle": str(source["viewportHandle"]),
                "viewport_scale": scale,
            }
        )
    return rows


def extract_room_labels(
    doc, config: dict[str, object], footprint: Polygon
) -> tuple[list[dict[str, object]], list[dict[str, str]], dict[str, object]]:
    source = dict(config["roomTextSource"])
    mode = str(source["mode"])
    if mode == "paper_space_viewport_inverse":
        candidates = paper_space_text_rows(doc, source)
    elif mode == "model_space":
        prefixes = tuple(str(value).upper() for value in source.get("layerPrefixes", []))
        candidates = [
            row
            for row in direct_text_rows(doc, config["architectureBounds"])
            if str(row["layer"]).upper().startswith(prefixes)
        ]
        for row in candidates:
            row["source_mapping"] = "model_space"
    else:
        raise RuntimeError(f"Unsupported room text mode: {mode}")

    labels: list[dict[str, object]] = []
    excluded: list[dict[str, str]] = []
    for row in candidates:
        text = str(row["text"]).strip()
        point = Point(float(row["x"]), float(row["y"]))
        if not footprint.buffer(300.0).covers(point):
            continue
        reason = room_exclusion_reason(text)
        if reason:
            excluded.append({"text": text, "handle": str(row["handle"]), "reason": reason})
            continue
        if not re.search(r"[\u4e00-\u9fff]", text):
            continue
        if mode == "paper_space_viewport_inverse" and not (
            str(row["layer"]).upper().startswith("A-AXIS-TEXT")
            or str(row["layer"]).lower() == "paper"
        ):
            continue
        if any(
            label["text"] == text
            and math.hypot(float(label["x_mm"]) - point.x, float(label["y_mm"]) - point.y) <= 180.0
            for label in labels
        ):
            continue
        labels.append(
            {
                "text": text,
                "x_mm": point.x,
                "y_mm": point.y,
                "rotation_rad": float(row.get("rotation_rad", 0.0)),
                "source_layer": str(row["layer"]),
                "source_handle": str(row["handle"]),
                "source_mapping": str(row.get("source_mapping", mode)),
                "viewport_handle": row.get("viewport_handle"),
            }
        )
    labels.sort(key=lambda item: (float(item["y_mm"]), float(item["x_mm"]), str(item["text"])))
    return labels, excluded, {
        "mode": mode,
        "candidate_count": len(candidates),
        "included_count": len(labels),
        "excluded_count": len(excluded),
        "manual_coordinate_calibration": False,
    }


def extract_door_evidence(doc, bounds: Sequence[float], footprint: Polygon) -> list[dict[str, object]]:
    evidence: list[dict[str, object]] = []
    for entity in doc.modelspace().query("INSERT"):
        if not str(entity.dxf.layer).upper().startswith("F-DOOR"):
            continue
        insert = entity.dxf.insert
        if not in_bounds(float(insert.x), float(insert.y), bounds):
            continue
        try:
            extents = ezdxf_bbox.extents([entity], fast=True)
            x_min, y_min = float(extents.extmin.x), float(extents.extmin.y)
            x_max, y_max = float(extents.extmax.x), float(extents.extmax.y)
            center_x, center_y = (x_min + x_max) / 2.0, (y_min + y_max) / 2.0
        except Exception:
            x_min = x_max = center_x = float(insert.x)
            y_min = y_max = center_y = float(insert.y)
        if not footprint.buffer(1000.0).covers(Point(center_x, center_y)):
            continue
        evidence.append(
            {
                "handle": str(entity.dxf.handle),
                "block_name": str(entity.dxf.name),
                "x_mm": center_x,
                "y_mm": center_y,
                "bbox_mm": [x_min, y_min, x_max, y_max],
            }
        )
    deduplicated: list[dict[str, object]] = []
    for item in evidence:
        if any(
            math.hypot(float(item["x_mm"]) - float(other["x_mm"]), float(item["y_mm"]) - float(other["y_mm"]))
            <= 180.0
            for other in deduplicated
        ):
            continue
        deduplicated.append(item)
    return deduplicated


def close_door_gaps(
    walls: Sequence[dict[str, object]], door_evidence: Sequence[dict[str, object]]
) -> tuple[list[dict[str, object]], list[dict[str, object]]]:
    outer = [dict(wall) for wall in walls if wall.get("outer")]
    diagonal = [
        dict(wall)
        for wall in walls
        if not wall.get("outer")
        and abs(float(wall["x2_mm"]) - float(wall["x1_mm"])) > 5.0
        and abs(float(wall["y2_mm"]) - float(wall["y1_mm"])) > 5.0
    ]
    buckets: dict[tuple[str, float], list[dict[str, object]]] = defaultdict(list)
    for wall in walls:
        if wall.get("outer") or wall in diagonal:
            continue
        x1, y1, x2, y2 = (float(wall[key]) for key in ("x1_mm", "y1_mm", "x2_mm", "y2_mm"))
        if abs(y2 - y1) <= 5.0:
            buckets[("H", round(((y1 + y2) / 2.0) / 25.0) * 25.0)].append(dict(wall))
        elif abs(x2 - x1) <= 5.0:
            buckets[("V", round(((x1 + x2) / 2.0) / 25.0) * 25.0)].append(dict(wall))

    closures: list[dict[str, object]] = []
    output: list[dict[str, object]] = []
    for (orientation, coordinate), bucket_walls in buckets.items():
        intervals: list[dict[str, object]] = []
        for wall in bucket_walls:
            start = min(float(wall["x1_mm"]), float(wall["x2_mm"])) if orientation == "H" else min(float(wall["y1_mm"]), float(wall["y2_mm"]))
            end = max(float(wall["x1_mm"]), float(wall["x2_mm"])) if orientation == "H" else max(float(wall["y1_mm"]), float(wall["y2_mm"]))
            intervals.append({"start": start, "end": end, "walls": [wall], "handles": []})
        intervals.sort(key=lambda item: float(item["start"]))
        merged: list[dict[str, object]] = []
        for current in intervals:
            if not merged:
                merged.append(current)
                continue
            previous = merged[-1]
            gap = float(current["start"]) - float(previous["end"])
            gap_mid = (float(current["start"]) + float(previous["end"])) / 2.0
            matching = []
            if 140.0 < gap <= 1800.0:
                for door in door_evidence:
                    along = float(door["x_mm"]) if orientation == "H" else float(door["y_mm"])
                    across = float(door["y_mm"]) if orientation == "H" else float(door["x_mm"])
                    if abs(across - coordinate) <= 850.0 and abs(along - gap_mid) <= gap / 2.0 + 700.0:
                        matching.append(door)
            if gap <= 140.0 or matching:
                if matching and gap > 140.0:
                    closures.append(
                        {
                            "orientation": orientation,
                            "axis_mm": coordinate,
                            "gap_start_mm": float(previous["end"]),
                            "gap_end_mm": float(current["start"]),
                            "gap_width_mm": gap,
                            "source_door_handles": sorted({str(item["handle"]) for item in matching}),
                            "method": "CAD_door_evidence_closes_collinear_wall_gap",
                        }
                    )
                previous["end"] = max(float(previous["end"]), float(current["end"]))
                previous["walls"].extend(current["walls"])
                previous["handles"].extend(str(item["handle"]) for item in matching)
            else:
                merged.append(current)
        for item in merged:
            source_layers = sorted({str(wall["source_layer"]) for wall in item["walls"]})
            if orientation == "H":
                x1, y1, x2, y2 = float(item["start"]), coordinate, float(item["end"]), coordinate
            else:
                x1, y1, x2, y2 = coordinate, float(item["start"]), coordinate, float(item["end"])
            output.append(
                {
                    "x1_mm": x1,
                    "y1_mm": y1,
                    "x2_mm": x2,
                    "y2_mm": y2,
                    "source_layer": "|".join(source_layers),
                    "method": "door_gap_closed_wall_axis" if item["handles"] else "normalized_wall_axis",
                    "topology_role": "wall_axis",
                }
            )
    return outer + output + diagonal, closures


def extract_cameras(
    doc,
    config: dict[str, object],
    alignment: dict[str, object],
) -> tuple[list[dict[str, object]], dict[str, object]]:
    bounds = config["securityBounds"]
    floor = str(config["floor"])
    id_pattern = re.compile(rf"^{re.escape(floor)}-[12]JK(\d+)$")
    identifiers: list[dict[str, object]] = []
    for entity in doc.modelspace():
        if entity.dxftype() not in {"TEXT", "MTEXT"}:
            continue
        text = text_value(entity)
        match = id_pattern.fullmatch(text)
        if not match:
            continue
        point = entity.dxf.insert
        if in_bounds(float(point.x), float(point.y), bounds):
            identifiers.append(
                {
                    "id": text,
                    "sort": int(match.group(1)),
                    "x": float(point.x),
                    "y": float(point.y),
                    "handle": str(entity.dxf.handle),
                }
            )
    unique_ids = {item["id"] for item in identifiers}
    expected = int(config["expectedCameraCount"])
    if len(identifiers) != expected or len(unique_ids) != expected:
        raise RuntimeError(
            f"{floor}: expected {expected} unique camera IDs, found {len(identifiers)}/{len(unique_ids)}"
        )

    blocks: list[dict[str, object]] = []
    for entity in doc.modelspace().query("INSERT"):
        if str(entity.dxf.layer) != "01监控":
            continue
        point = entity.dxf.insert
        if in_bounds(float(point.x), float(point.y), bounds):
            blocks.append(
                {
                    "name": str(entity.dxf.name),
                    "x": float(point.x),
                    "y": float(point.y),
                    "handle": str(entity.dxf.handle),
                    "rotation_rad": math.radians(float(entity.dxf.get("rotation", 0.0))),
                }
            )
    if len(blocks) < expected:
        raise RuntimeError(f"{floor}: camera blocks={len(blocks)} < ids={expected}")
    cost = np.asarray(
        [
            [math.hypot(identifier["x"] - block["x"], identifier["y"] - block["y"]) for block in blocks]
            for identifier in identifiers
        ]
    )
    identifier_indices, block_indices = linear_sum_assignment(cost)
    dx, dy = (float(value) for value in alignment["security_minus_architecture_mm"])
    cameras: list[dict[str, object]] = []
    for identifier_index, block_index in zip(identifier_indices, block_indices):
        identifier = identifiers[int(identifier_index)]
        block = blocks[int(block_index)]
        cameras.append(
            {
                "id": identifier["id"],
                "x_mm": float(block["x"]) - dx,
                "y_mm": float(block["y"]) - dy,
                "rotation_rad": float(block["rotation_rad"]),
                "symbol_type": block["name"],
                "symbol_handle": block["handle"],
                "id_text_handle": identifier["handle"],
                "label_to_symbol_distance_mm": float(cost[identifier_index, block_index]),
                "gb": "",
                "state": "unknown",
                "draft": True,
            }
        )
    cameras.sort(key=lambda camera: int(id_pattern.fullmatch(str(camera["id"])).group(1)))
    distances = [float(camera["label_to_symbol_distance_mm"]) for camera in cameras]
    if max(distances) > 2500.0:
        raise RuntimeError(f"{floor}: camera label/symbol assignment exceeds 2500 mm")
    used = {int(index) for index in block_indices}
    return cameras, {
        "method": "hungarian_global_minimum_bijection",
        "id_count": len(identifiers),
        "candidate_block_count": len(blocks),
        "unused_block_count": len(blocks) - len(used),
        "mean_label_offset_mm": float(np.mean(distances)),
        "p95_label_offset_mm": float(np.percentile(distances, 95)),
        "max_label_offset_mm": max(distances),
        "manual_coordinate_calibration": False,
    }


def add_scene_coordinates(scene: dict[str, object], footprint_points: Sequence[Sequence[float]]) -> None:
    center_x = (min(point[0] for point in footprint_points) + max(point[0] for point in footprint_points)) / 2.0
    center_y = (min(point[1] for point in footprint_points) + max(point[1] for point in footprint_points)) / 2.0

    def convert(x: float, y: float) -> list[float]:
        return [(x - center_x) / 1000.0, -(y - center_y) / 1000.0]

    scene["coordinate_system"] = {
        "cad_units": "millimetres",
        "scene_units": "metres",
        "cad_origin_used_mm": [center_x, center_y],
        "mapping": "scene_x=(cad_x-origin_x)/1000; scene_z=-(cad_y-origin_y)/1000",
    }
    for point in scene["footprint"]["points"]:
        point["scene"] = convert(float(point["x_mm"]), float(point["y_mm"]))
    for wall in scene["walls"]:
        wall["scene_start"] = convert(float(wall["x1_mm"]), float(wall["y1_mm"]))
        wall["scene_end"] = convert(float(wall["x2_mm"]), float(wall["y2_mm"]))
    for label in scene["labels"]:
        label["scene"] = convert(float(label["x_mm"]), float(label["y_mm"]))
    for camera in scene["cameras"]:
        camera["scene"] = convert(float(camera["x_mm"]), float(camera["y_mm"]))


def render_qa(scene: dict[str, object], output: Path) -> None:
    figure, axis = plt.subplots(figsize=(12, 10), dpi=150)
    points = scene["footprint"]["points"]
    loop = points + [points[0]]
    axis.fill(
        [point["x_mm"] for point in loop],
        [point["y_mm"] for point in loop],
        color="#dbeafe",
        alpha=0.7,
    )
    axis.plot(
        [point["x_mm"] for point in loop],
        [point["y_mm"] for point in loop],
        color="#1d4ed8",
        linewidth=2.0,
    )
    for wall in scene["walls"]:
        axis.plot(
            [wall["x1_mm"], wall["x2_mm"]],
            [wall["y1_mm"], wall["y2_mm"]],
            color="#64748b",
            linewidth=0.55,
            alpha=0.8,
        )
    for label in scene["labels"]:
        axis.text(label["x_mm"], label["y_mm"], label["text"], fontsize=4.2, ha="center", va="center")
    axis.scatter(
        [camera["x_mm"] for camera in scene["cameras"]],
        [camera["y_mm"] for camera in scene["cameras"]],
        s=12,
        color="#00a86b",
        zorder=5,
    )
    axis.set_aspect("equal", adjustable="box")
    axis.grid(color="#cbd5e1", linewidth=0.25, alpha=0.5)
    axis.set_title(
        f"1号楼 {scene['building']['floor']} 权威 CAD 闭墙 QA\n"
        f"门对象=0，墙高=2.8m，相机={len(scene['cameras'])}"
    )
    axis.set_xlabel("建筑 CAD X (mm)")
    axis.set_ylabel("建筑 CAD Y (mm)")
    figure.tight_layout()
    output.parent.mkdir(parents=True, exist_ok=True)
    figure.savefig(output, bbox_inches="tight")
    plt.close(figure)


def build_floor(config_path: Path) -> tuple[dict[str, object], dict[str, object]]:
    config = json.loads(config_path.read_text(encoding="utf-8"))
    architecture_source = Path(config["architectureAuthority"])
    security_source = Path(config["securityAuthority"])
    for source in (architecture_source, security_source):
        if not source.is_file():
            raise FileNotFoundError(source)
    architecture_dxf, architecture_conversion = ensure_dxf(architecture_source)
    security_dxf, security_conversion = ensure_dxf(security_source)
    architecture_doc = ezdxf.readfile(architecture_dxf)
    security_doc = ezdxf.readfile(security_dxf)

    wall_rows, recursive_metrics = extract_recursive_wall_rows(
        architecture_doc, config["architectureBounds"]
    )
    footprint_points, footprint_derivation = GEOMETRY.derive_h_footprint(wall_rows)
    footprint = Polygon(footprint_points)
    if not footprint.is_valid or footprint.area <= 0:
        raise RuntimeError(f"{config['floor']}: invalid derived H footprint")
    inner_walls, wall_metrics = GEOMETRY.simplify_inner_walls(wall_rows, footprint)
    rejected_non_orthogonal = 0
    if not bool(config.get("allowNonOrthogonalWalls", False)):
        orthogonal_walls: list[dict[str, object]] = []
        for wall in inner_walls:
            dx = abs(float(wall["x2_mm"]) - float(wall["x1_mm"]))
            dy = abs(float(wall["y2_mm"]) - float(wall["y1_mm"]))
            if dx > 5.0 and dy > 5.0:
                rejected_non_orthogonal += 1
                continue
            orthogonal_walls.append(wall)
        inner_walls = orthogonal_walls
    wall_metrics["non_orthogonal_symbol_segments_rejected"] = rejected_non_orthogonal
    wall_metrics["allow_non_orthogonal_walls"] = bool(
        config.get("allowNonOrthogonalWalls", False)
    )
    outer_walls: list[dict[str, object]] = []
    for index, point in enumerate(footprint_points):
        next_point = footprint_points[(index + 1) % len(footprint_points)]
        outer_walls.append(
            {
                "x1_mm": point[0],
                "y1_mm": point[1],
                "x2_mm": next_point[0],
                "y2_mm": next_point[1],
                "source_layer": "S-CURTAIN WALL 幕墙",
                "method": "dominant_authority_curtain_axis",
                "outer": True,
            }
        )
    door_evidence = extract_door_evidence(
        architecture_doc, config["architectureBounds"], footprint
    )
    walls, door_gap_closures = close_door_gaps(outer_walls + inner_walls, door_evidence)
    GEOMETRY.assign_wall_ids(walls)

    architecture_text = direct_text_rows(architecture_doc, config["architectureBounds"])
    security_text = direct_text_rows(security_doc, config["securityBounds"])
    alignment = derive_alignment(architecture_text, security_text)
    labels, excluded_labels, label_metrics = extract_room_labels(
        architecture_doc, config, footprint
    )
    cameras, camera_metrics = extract_cameras(security_doc, config, alignment)
    inside_count = 0
    exterior_count = 0
    max_exterior_distance = float(config.get("maxExteriorCameraDistanceMm", 3500.0))
    rejected_camera_ids: list[str] = []
    for camera in cameras:
        point = Point(float(camera["x_mm"]), float(camera["y_mm"]))
        distance = float(point.distance(footprint))
        camera["distance_to_footprint_mm"] = distance
        if footprint.buffer(250.0).covers(point):
            camera["placement"] = "interior_or_wall_edge"
            inside_count += 1
        elif distance <= max_exterior_distance:
            camera["placement"] = "exterior_perimeter"
            exterior_count += 1
        else:
            camera["placement"] = "rejected_outlier"
            rejected_camera_ids.append(str(camera["id"]))
    if rejected_camera_ids:
        raise RuntimeError(
            f"{config['floor']}: camera coordinates exceed the allowed exterior perimeter: "
            + ", ".join(rejected_camera_ids)
        )

    scene: dict[str, object] = {
        "schema": "t1-multifloor-authority-scene/v1",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "building": {
            "owner_number": config["building"],
            "drawing_code": config["drawingCode"],
            "floor": config["floor"],
        },
        "authority_sources": {
            "architecture": source_record(architecture_source, "walls and CAD room/area labels"),
            "security": source_record(security_source, "camera symbols and printed camera IDs"),
        },
        "source_conversion": {
            "architecture": architecture_conversion,
            "security": security_conversion,
        },
        "prohibited_inputs": [
            "historical PNG floor image",
            "legacy JSON camera coordinates",
            "legacy GLB geometry",
            "hand-positioned labels or cameras",
        ],
        "alignment": alignment,
        "dimensions": {
            "wall_height_m": float(config["wallHeightM"]),
            "wall_thickness_m": float(config["wallThicknessM"]),
            "runtime_wall_geometry": "single_vertical_plane",
        },
        "door_policy": {
            "mode": "closed_wall_no_runtime_doors",
            "render_doors": False,
            "cut_wall_openings": False,
            "review_markers": False,
            "source_door_entities_read_only": len(door_evidence),
            "door_gap_closures": len(door_gap_closures),
            "description": "CAD door evidence closes small collinear wall gaps; no door object enters runtime data.",
        },
        "footprint": {
            "source": "authority architecture CAD",
            "source_layer": "S-CURTAIN WALL 幕墙",
            "points": [
                {"index": index + 1, "x_mm": point[0], "y_mm": point[1]}
                for index, point in enumerate(footprint_points)
            ],
            "derivation": footprint_derivation,
        },
        "walls": walls,
        "doors": [],
        "door_review_candidates": [],
        "door_gap_closures": door_gap_closures,
        "labels": labels,
        "excluded_labels": excluded_labels,
        "cameras": cameras,
        "metrics": {
            "recursive_extract": recursive_metrics,
            "raw_wall_segments": len(wall_rows),
            "final_outer_walls": len(outer_walls),
            "final_inner_walls": len(walls) - len(outer_walls),
            "wall_simplification": wall_metrics,
            "source_door_evidence": len(door_evidence),
            "door_gap_closures": len(door_gap_closures),
            "room_labels": label_metrics,
            "cameras": len(cameras),
            "cameras_inside_footprint": inside_count,
            "cameras_on_exterior_perimeter": exterior_count,
            "max_exterior_camera_distance_mm": max_exterior_distance,
            "camera_matching": camera_metrics,
        },
    }
    add_scene_coordinates(scene, footprint_points)
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    output_json = OUTPUT_DIR / f"T1_{config['floor']}_scene.json"
    output_png = OUTPUT_DIR / f"T1_{config['floor']}_qa.png"
    output_json.write_text(json.dumps(scene, ensure_ascii=False, indent=2), encoding="utf-8")
    render_qa(scene, output_png)
    manifest_entry = {
        "floor": config["floor"],
        "config": str(config_path),
        "architecture_authority": source_record(architecture_source, "architecture authority"),
        "security_authority": source_record(security_source, "security authority"),
        "architecture_dxf": architecture_conversion,
        "security_dxf": security_conversion,
        "output": {"json": str(output_json), "qa_png": str(output_png)},
    }
    return scene, manifest_entry


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--floor", choices=["1F", "4F", "5F"])
    parser.add_argument("--all", action="store_true")
    args = parser.parse_args()
    if not args.all and not args.floor:
        parser.error("Use --all or --floor 1F|5F")
    floors = ["1F", "4F", "5F"] if args.all else [args.floor]
    manifest_entries: list[dict[str, object]] = []
    for floor in floors:
        config_path = TASK_DIR / "floor-configs" / f"T1_{floor}.json"
        scene, entry = build_floor(config_path)
        manifest_entries.append(entry)
        print(
            json.dumps(
                {
                    "floor": floor,
                    "walls": len(scene["walls"]),
                    "labels": len(scene["labels"]),
                    "cameras": len(scene["cameras"]),
                    "doors": len(scene["doors"]),
                    "door_gap_closures": len(scene["door_gap_closures"]),
                },
                ensure_ascii=False,
            )
        )
    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(
        json.dumps(
            {
                "schema": "t1-authority-source-manifest/v1",
                "generated_at": datetime.now(timezone.utc).isoformat(),
                "entries": manifest_entries,
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
