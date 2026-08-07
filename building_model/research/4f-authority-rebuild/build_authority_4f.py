#!/usr/bin/env python3
"""Build a fresh T1/1号楼 4F monitoring scene from the two authority DWGs.

This builder deliberately does not read any previous outline, DXF, JSON, GLB,
PNG, HTML, or hand-cleaned DWG. AutoCAD reads the two original DWGs and writes
fresh TSV extracts; this script validates those extracts and derives the scene.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, Iterator, Sequence

import matplotlib

matplotlib.use("Agg")
matplotlib.rcParams["font.family"] = ["Microsoft YaHei", "SimHei", "DejaVu Sans"]
matplotlib.rcParams["axes.unicode_minus"] = False
import matplotlib.pyplot as plt
import numpy as np
from scipy.optimize import linear_sum_assignment
from shapely.geometry import LineString, Point, Polygon


ARCHITECTURE_DWG = Path(
    r"C:\Users\32077\Desktop\楼栋文件包\1楼"
    r"\06-T1-4F-P-01~T1-4F-P-10 K-T1楼 四层平面图.dwg"
)
SECURITY_DWG = Path(
    r"C:\Users\32077\Desktop\楼栋文件包\1楼\2-secu-安防平面-T1.dwg"
)
DEFAULT_ARCH_METADATA = Path(
    r"C:\Temp\codex4f-authority\architecture-authority-metadata.tsv"
)
DEFAULT_SECURITY_METADATA = Path(
    r"C:\Temp\codex4f-authority\security-authority-metadata.tsv"
)
DEFAULT_ARCH_WALLS = Path(
    r"C:\Temp\codex4f-authority\architecture-4f-fresh-wall-segments.tsv"
)

ARCH_BOUNDS = (15000.0, 100000.0, 20000.0, 110000.0)
SECURITY_BOUNDS = (140000.0, 225000.0, -50000.0, 35000.0)
ROOM_LAYERS = {"W-TEXT 房间名", "W-区域文字"}
CAMERA_LAYER = "01监控"
CAMERA_ID_RE = re.compile(r"^4F-[12]JK(\d+)$")
ANCHOR_NAMES = ("小会议3", "小会议室4")
WALL_HEIGHT_M = 2.8
WALL_THICKNESS_M = 0.20
DOOR_HEIGHT_M = 2.10
DEFAULT_DOOR_WIDTH_MM = 900.0
PRIMARY_DOOR_LAYER = "F-DOOR 门"
AUXILIARY_DOOR_LAYERS = {"S-DOOR FRAME 门套", "P-门"}

EXCLUDED_LABEL_EXACT = {
    "上",
    "下",
    "进",
    "移动收纳",
    "茶水柜",
    "装饰画",
    "橱窗",
    "自助售卖",
    "企业文化展示墙",
}
EXCLUDED_LABEL_PARTS = (
    "井",
    "交换机房",
    "消防联动",
    "摄像机支架",
)


@dataclass(frozen=True)
class Segment:
    orientation: str
    coordinate: float
    start: float
    end: float
    source_layer: str

    @property
    def length(self) -> float:
        return self.end - self.start

    def endpoints(self) -> tuple[tuple[float, float], tuple[float, float]]:
        if self.orientation == "H":
            return (self.start, self.coordinate), (self.end, self.coordinate)
        return (self.coordinate, self.start), (self.coordinate, self.end)


def combined_source_layers(*sources: str) -> str:
    layers: set[str] = set()
    for source in sources:
        normalized = source.replace("paired:", "").replace("global:", "")
        layers.update(part for part in normalized.split("|") if part)
    return "|".join(sorted(layers))


def stable_geometry_id(
    prefix: str,
    x1: float,
    y1: float,
    x2: float,
    y2: float,
    *,
    snap_mm: float = 10.0,
) -> str:
    first = (round(x1 / snap_mm), round(y1 / snap_mm))
    second = (round(x2 / snap_mm), round(y2 / snap_mm))
    if second < first:
        first, second = second, first
    payload = f"{first[0]},{first[1]}:{second[0]},{second[1]}"
    return f"{prefix}-{hashlib.sha1(payload.encode('ascii')).hexdigest()[:12]}"


def assign_wall_ids(walls: Sequence[dict[str, object]]) -> None:
    seen: set[str] = set()
    for wall in walls:
        prefix = "wall-outer" if wall.get("outer") else "wall-inner"
        wall_id = stable_geometry_id(
            prefix,
            float(wall["x1_mm"]),
            float(wall["y1_mm"]),
            float(wall["x2_mm"]),
            float(wall["y2_mm"]),
        )
        if wall_id in seen:
            raise RuntimeError(f"Duplicate stable wall geometry: {wall_id}")
        seen.add(wall_id)
        wall["id"] = wall_id
        wall["runtime_geometry"] = "single_vertical_plane"


def ensure_complete(path: Path) -> str:
    if not path.is_file():
        raise FileNotFoundError(path)
    tail = path.read_bytes()[-512:].decode("gbk", errors="replace")
    matches = [line for line in tail.splitlines() if line.startswith("#COMPLETE")]
    if not matches:
        raise RuntimeError(f"Rejected incomplete authority extract: {path}")
    return matches[-1]


def read_tsv(path: Path) -> list[dict[str, str]]:
    ensure_complete(path)
    with path.open("r", encoding="gbk", errors="replace", newline="") as stream:
        return [
            row
            for row in csv.DictReader(stream, delimiter="\t")
            if row and not (next(iter(row.values()), "") or "").startswith("#COMPLETE")
        ]


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def parse_position(row: dict[str, str]) -> tuple[float, float]:
    raw = (row.get("position") or "").split(",")
    if len(raw) >= 2 and raw[0] and raw[1]:
        return float(raw[0]), float(raw[1])
    return (
        (float(row["min_x"]) + float(row["max_x"])) / 2.0,
        (float(row["min_y"]) + float(row["max_y"])) / 2.0,
    )


def bbox_center(row: dict[str, str]) -> tuple[float, float]:
    return (
        (float(row["min_x"]) + float(row["max_x"])) / 2.0,
        (float(row["min_y"]) + float(row["max_y"])) / 2.0,
    )


def in_bounds(x: float, y: float, bounds: Sequence[float]) -> bool:
    min_x, max_x, min_y, max_y = bounds
    return min_x <= x <= max_x and min_y <= y <= max_y


def derive_alignment(
    architecture_rows: Sequence[dict[str, str]],
    security_rows: Sequence[dict[str, str]],
) -> dict[str, object]:
    offsets: list[dict[str, object]] = []
    for name in ANCHOR_NAMES:
        arch = [
            row
            for row in architecture_rows
            if row.get("text") == name
            and row.get("layer") in ROOM_LAYERS
            and in_bounds(*bbox_center(row), ARCH_BOUNDS)
        ]
        sec = [
            row
            for row in security_rows
            if row.get("text") == name
            and in_bounds(*bbox_center(row), SECURITY_BOUNDS)
        ]
        if len(arch) != 1 or len(sec) != 1:
            raise RuntimeError(
                f"Alignment anchor {name!r} is not unique: "
                f"architecture={len(arch)} security={len(sec)}"
            )
        arch_x, arch_y = parse_position(arch[0])
        sec_x, sec_y = parse_position(sec[0])
        offsets.append(
            {
                "name": name,
                "architecture": [arch_x, arch_y],
                "security": [sec_x, sec_y],
                "offset_security_minus_architecture": [
                    sec_x - arch_x,
                    sec_y - arch_y,
                ],
            }
        )

    dx = float(
        np.mean([item["offset_security_minus_architecture"][0] for item in offsets])
    )
    dy = float(
        np.mean([item["offset_security_minus_architecture"][1] for item in offsets])
    )
    residuals = [
        math.hypot(
            item["offset_security_minus_architecture"][0] - dx,
            item["offset_security_minus_architecture"][1] - dy,
        )
        for item in offsets
    ]
    max_residual = max(residuals)
    if max_residual > 1.0:
        raise RuntimeError(f"Authority alignment residual too high: {max_residual}")
    return {
        "method": "two_independent_identical_CAD_text_anchors",
        "security_minus_architecture_mm": [dx, dy],
        "max_anchor_residual_mm": max_residual,
        "anchors": offsets,
    }


def load_wall_segments(path: Path) -> list[dict[str, object]]:
    rows = read_tsv(path)
    output: list[dict[str, object]] = []
    for row in rows:
        try:
            x1 = float(row["x1"])
            y1 = float(row["y1"])
            x2 = float(row["x2"])
            y2 = float(row["y2"])
        except (KeyError, TypeError, ValueError):
            continue
        length = math.hypot(x2 - x1, y2 - y1)
        if length < 1.0:
            continue
        output.append(
            {
                "kind": row["kind"],
                "handle": row["handle"],
                "layer": row["layer"],
                "depth": int(row["depth"]),
                "parent_handle": row["parent_handle"],
                "closed": row["closed"] == "1",
                "x1": x1,
                "y1": y1,
                "x2": x2,
                "y2": y2,
                "length": length,
            }
        )
    return output


def weighted_median(values: Sequence[tuple[float, float]]) -> float:
    ordered = sorted(values)
    half = sum(weight for _, weight in ordered) / 2.0
    running = 0.0
    for value, weight in ordered:
        running += weight
        if running >= half:
            return value
    return ordered[-1][0]


def cluster_axis_support(
    axis_support: dict[float, float],
    *,
    minimum_support: float,
    cluster_gap: float,
) -> list[dict[str, float]]:
    coordinates = sorted(
        (coordinate, support)
        for coordinate, support in axis_support.items()
        if support >= minimum_support
    )
    clusters: list[list[tuple[float, float]]] = []
    for coordinate, support in coordinates:
        if not clusters or coordinate - clusters[-1][-1][0] > cluster_gap:
            clusters.append([])
        clusters[-1].append((coordinate, support))
    summaries = [
        {
            "axis_mm": weighted_median(cluster),
            "support_mm": sum(support for _, support in cluster),
            "min_mm": cluster[0][0],
            "max_mm": cluster[-1][0],
        }
        for cluster in clusters
    ]
    return sorted(summaries, key=lambda item: item["support_mm"], reverse=True)


def derive_h_footprint(
    wall_rows: Sequence[dict[str, object]],
) -> tuple[list[list[float]], dict[str, object]]:
    vertical_support: dict[float, float] = defaultdict(float)
    horizontal_support: dict[float, float] = defaultdict(float)
    for row in wall_rows:
        if "S-CURTAIN WALL" not in str(row["layer"]).upper():
            continue
        x1, y1, x2, y2 = (
            float(row["x1"]),
            float(row["y1"]),
            float(row["x2"]),
            float(row["y2"]),
        )
        dx, dy = x2 - x1, y2 - y1
        length = math.hypot(dx, dy)
        if length < 100.0:
            continue
        if abs(dx) <= 1.0:
            key = round(((x1 + x2) / 2.0) / 10.0) * 10.0
            vertical_support[key] += abs(dy)
        elif abs(dy) <= 1.0:
            key = round(((y1 + y2) / 2.0) / 10.0) * 10.0
            horizontal_support[key] += abs(dx)

    x_clusters = cluster_axis_support(
        vertical_support, minimum_support=12000.0, cluster_gap=2500.0
    )
    y_clusters = cluster_axis_support(
        horizontal_support, minimum_support=8000.0, cluster_gap=2500.0
    )
    if len(x_clusters) < 4 or len(y_clusters) < 4:
        raise RuntimeError(
            f"Could not derive four H axes: x={len(x_clusters)} y={len(y_clusters)}"
        )
    selected_x = sorted(x_clusters[:4], key=lambda item: item["axis_mm"])
    selected_y = sorted(y_clusters[:4], key=lambda item: item["axis_mm"])
    left, inner_left, inner_right, right = [
        item["axis_mm"] for item in selected_x
    ]
    bottom, lower_bar, upper_bar, top = [
        item["axis_mm"] for item in selected_y
    ]
    if not (
        left < inner_left < inner_right < right
        and bottom < lower_bar < upper_bar < top
    ):
        raise RuntimeError("Derived H axes are not strictly ordered")
    points = [
        [left, bottom],
        [inner_left, bottom],
        [inner_left, lower_bar],
        [inner_right, lower_bar],
        [inner_right, bottom],
        [right, bottom],
        [right, top],
        [inner_right, top],
        [inner_right, upper_bar],
        [inner_left, upper_bar],
        [inner_left, top],
        [left, top],
    ]
    return points, {
        "method": "weighted_dominant_collinear_axes_from_authority_curtain_entities",
        "x_axis_clusters": selected_x,
        "y_axis_clusters": selected_y,
    }


def merge_intervals(
    segments: Iterable[Segment], *, coordinate_snap: float, gap_tolerance: float
) -> list[Segment]:
    buckets: dict[tuple[str, float, str], list[tuple[float, float]]] = defaultdict(list)
    for segment in segments:
        coordinate = round(segment.coordinate / coordinate_snap) * coordinate_snap
        buckets[(segment.orientation, coordinate, segment.source_layer)].append(
            (segment.start, segment.end)
        )
    merged: list[Segment] = []
    for (orientation, coordinate, source_layer), intervals in buckets.items():
        ordered = sorted((min(a, b), max(a, b)) for a, b in intervals)
        current_start, current_end = ordered[0]
        for start, end in ordered[1:]:
            if start <= current_end + gap_tolerance:
                current_end = max(current_end, end)
            else:
                merged.append(
                    Segment(
                        orientation,
                        coordinate,
                        current_start,
                        current_end,
                        source_layer,
                    )
                )
                current_start, current_end = start, end
        merged.append(
            Segment(
                orientation,
                coordinate,
                current_start,
                current_end,
                source_layer,
            )
        )
    return merged


def merge_intervals_global(
    segments: Iterable[Segment], *, coordinate_snap: float, gap_tolerance: float
) -> list[Segment]:
    """Merge coincident axes across source layers while retaining provenance."""

    buckets: dict[
        tuple[str, float], list[tuple[float, float, str]]
    ] = defaultdict(list)
    for segment in segments:
        coordinate = round(segment.coordinate / coordinate_snap) * coordinate_snap
        buckets[(segment.orientation, coordinate)].append(
            (segment.start, segment.end, segment.source_layer)
        )

    merged: list[Segment] = []
    for (orientation, coordinate), intervals in buckets.items():
        ordered = sorted(
            (min(start, end), max(start, end), source)
            for start, end, source in intervals
        )
        current_start, current_end, first_source = ordered[0]
        current_sources = {first_source}
        for start, end, source in ordered[1:]:
            if start <= current_end + gap_tolerance:
                current_end = max(current_end, end)
                current_sources.add(source)
            else:
                merged.append(
                    Segment(
                        orientation,
                        coordinate,
                        current_start,
                        current_end,
                        combined_source_layers(*current_sources),
                    )
                )
                current_start, current_end = start, end
                current_sources = {source}
        merged.append(
            Segment(
                orientation,
                coordinate,
                current_start,
                current_end,
                combined_source_layers(*current_sources),
            )
        )
    return merged


def parallel_face_candidates(
    segments: Sequence[Segment],
) -> list[tuple[float, int, int]]:
    candidates: list[tuple[float, int, int]] = []
    for index, first in enumerate(segments):
        for other_index in range(index + 1, len(segments)):
            second = segments[other_index]
            if first.orientation != second.orientation:
                continue
            separation = abs(first.coordinate - second.coordinate)
            if not 70.0 <= separation <= 400.0:
                continue
            overlap = max(
                0.0, min(first.end, second.end) - max(first.start, second.start)
            )
            minimum = min(first.length, second.length)
            if minimum <= 0.0 or overlap / minimum < 0.72:
                continue
            endpoint_delta = abs(first.start - second.start) + abs(
                first.end - second.end
            )
            score = overlap / minimum - endpoint_delta / max(minimum, 1.0) * 0.08
            candidates.append((score, index, other_index))
    return candidates


def collapse_parallel_faces(segments: Sequence[Segment]) -> list[Segment]:
    used: set[int] = set()
    collapsed: list[Segment] = []
    for _, first_index, second_index in sorted(
        parallel_face_candidates(segments), reverse=True
    ):
        if first_index in used or second_index in used:
            continue
        first = segments[first_index]
        second = segments[second_index]
        used.add(first_index)
        used.add(second_index)
        collapsed.append(
            Segment(
                first.orientation,
                (first.coordinate + second.coordinate) / 2.0,
                min(first.start, second.start),
                max(first.end, second.end),
                combined_source_layers(first.source_layer, second.source_layer),
            )
        )
    collapsed.extend(
        segment for index, segment in enumerate(segments) if index not in used
    )
    return collapsed


def shapely_line_parts(geometry: object) -> Iterator[LineString]:
    if geometry is None or getattr(geometry, "is_empty", True):
        return
    geom_type = getattr(geometry, "geom_type", "")
    if geom_type == "LineString":
        yield geometry
    elif geom_type in {"MultiLineString", "GeometryCollection"}:
        for part in geometry.geoms:
            yield from shapely_line_parts(part)


def closed_polyline_wall_axes(
    wall_rows: Sequence[dict[str, object]],
    footprint: Polygon,
) -> tuple[
    list[Segment],
    list[tuple[float, float, float, float, str]],
    dict[str, int],
]:
    """Turn visible closed wall-face polygons into one simple wall axis.

    The former implementation treated every edge of a closed wall-face
    polyline as a wall. Its two short closing edges then became the 300 mm
    spikes visible in the 3D scene. A closed elongated polygon is one wall
    body, not four independent walls.
    """

    groups: dict[
        tuple[str, str, str, int], list[dict[str, object]]
    ] = defaultdict(list)
    for row in wall_rows:
        if "S-S.WALL" not in str(row["layer"]).upper():
            continue
        if str(row["kind"]).upper() != "POLYLINE" or not bool(row["closed"]):
            continue
        groups[
            (
                str(row["handle"]),
                str(row["parent_handle"]),
                str(row["layer"]),
                int(row["depth"]),
            )
        ].append(row)

    axis_segments: list[Segment] = []
    diagonal_segments: list[tuple[float, float, float, float, str]] = []
    accepted_groups = 0
    rejected_groups = 0
    end_caps_removed = 0

    for (_, _, layer, _), rows in groups.items():
        points = [(float(row["x1"]), float(row["y1"])) for row in rows]
        if len(points) < 3:
            rejected_groups += 1
            continue
        polygon = Polygon(points)
        if not polygon.is_valid:
            polygon = polygon.buffer(0)
        if (
            polygon.is_empty
            or polygon.geom_type != "Polygon"
            or not footprint.buffer(300.0).covers(polygon.representative_point())
        ):
            rejected_groups += 1
            continue

        rectangle = polygon.minimum_rotated_rectangle
        corners = list(rectangle.exterior.coords)[:4]
        if len(corners) != 4:
            rejected_groups += 1
            continue
        edges: list[tuple[float, float, float]] = []
        for index in range(4):
            ax, ay = corners[index]
            bx, by = corners[(index + 1) % 4]
            edges.append((math.hypot(bx - ax, by - ay), bx - ax, by - ay))
        major_length, dx, dy = max(edges, key=lambda item: item[0])
        minor_length = min(item[0] for item in edges)
        rectangularity = polygon.area / max(major_length * minor_length, 1.0)
        aspect = major_length / max(minor_length, 1.0)
        if (
            polygon.area < 6_000.0
            or minor_length < 14.0
            or minor_length > 1_800.0
            or major_length < 500.0
            or aspect < 1.5
            or rectangularity < 0.50
        ):
            rejected_groups += 1
            continue

        ux, uy = dx / major_length, dy / major_length
        center = polygon.centroid
        center_projection = center.x * ux + center.y * uy
        projections = [x * ux + y * uy for x, y in polygon.exterior.coords]
        start_offset = min(projections) - center_projection
        end_offset = max(projections) - center_projection
        x1 = center.x + ux * start_offset
        y1 = center.y + uy * start_offset
        x2 = center.x + ux * end_offset
        y2 = center.y + uy * end_offset

        accepted_groups += 1
        end_caps_removed += max(2, len(rows) - 2)
        if abs(y2 - y1) <= max(4.0, major_length * 0.002):
            axis_segments.append(
                Segment("H", (y1 + y2) / 2.0, min(x1, x2), max(x1, x2), layer)
            )
        elif abs(x2 - x1) <= max(4.0, major_length * 0.002):
            axis_segments.append(
                Segment("V", (x1 + x2) / 2.0, min(y1, y2), max(y1, y2), layer)
            )
        else:
            diagonal_segments.append((x1, y1, x2, y2, layer))

    return axis_segments, diagonal_segments, {
        "closed_polyline_groups": len(groups),
        "closed_polyline_wall_axes": accepted_groups,
        "closed_polyline_non_wall_shapes_rejected": rejected_groups,
        "closed_polyline_end_caps_removed": end_caps_removed,
    }


def short_spur_indices(segments: Sequence[Segment]) -> set[int]:
    """Find only short transverse caps or genuinely dangling fragments."""

    lines = [LineString(segment.endpoints()) for segment in segments]
    removable: set[int] = set()
    for index, segment in enumerate(segments):
        if segment.length > 450.0:
            continue
        line = lines[index]
        midpoint = line.interpolate(0.5, normalized=True)
        endpoint_a = Point(line.coords[0])
        endpoint_b = Point(line.coords[-1])
        other_lines = [
            (other, lines[other_index])
            for other_index, other in enumerate(segments)
            if other_index != index and other.length >= 700.0
        ]

        transverse_cap = False
        for other, other_line in other_lines:
            if other.orientation == segment.orientation:
                continue
            distance_a = endpoint_a.distance(other_line)
            distance_b = endpoint_b.distance(other_line)
            if (
                midpoint.distance(other_line) <= 35.0
                and max(distance_a, distance_b) <= 260.0
                and abs(distance_a - distance_b) <= 40.0
            ):
                transverse_cap = True
                break
        if transverse_cap:
            removable.add(index)
            continue

        if not other_lines:
            removable.add(index)
            continue
        nearest_a = min(endpoint_a.distance(other_line) for _, other_line in other_lines)
        nearest_b = min(endpoint_b.distance(other_line) for _, other_line in other_lines)
        connected_a = nearest_a <= 65.0
        connected_b = nearest_b <= 65.0
        if connected_a != connected_b or (nearest_a > 150.0 and nearest_b > 150.0):
            removable.add(index)
    return removable


def simplify_inner_walls(
    wall_rows: Sequence[dict[str, object]], footprint: Polygon
) -> tuple[list[dict[str, object]], dict[str, object]]:
    (
        axis_segments,
        diagonal_segments,
        closed_polyline_metrics,
    ) = closed_polyline_wall_axes(wall_rows, footprint)
    source_count = 0
    for row in wall_rows:
        layer = str(row["layer"])
        if "S-S.WALL" not in layer.upper():
            continue
        source_count += 1
        if bool(row["closed"]):
            continue
        x1, y1, x2, y2 = (
            float(row["x1"]),
            float(row["y1"]),
            float(row["x2"]),
            float(row["y2"]),
        )
        length = math.hypot(x2 - x1, y2 - y1)
        if length < 120.0:
            continue
        clipped = LineString([(x1, y1), (x2, y2)]).intersection(
            footprint.buffer(120.0)
        )
        for part in shapely_line_parts(clipped):
            coords = list(part.coords)
            if len(coords) < 2:
                continue
            ax, ay = coords[0]
            bx, by = coords[-1]
            part_length = math.hypot(bx - ax, by - ay)
            if part_length < 120.0:
                continue
            if abs(by - ay) <= max(4.0, part_length * 0.002):
                axis_segments.append(
                    Segment("H", (ay + by) / 2.0, min(ax, bx), max(ax, bx), layer)
                )
            elif abs(bx - ax) <= max(4.0, part_length * 0.002):
                axis_segments.append(
                    Segment("V", (ax + bx) / 2.0, min(ay, by), max(ay, by), layer)
                )
            elif part_length >= 300.0:
                diagonal_segments.append((ax, ay, bx, by, layer))

    first_merge = merge_intervals(
        axis_segments, coordinate_snap=10.0, gap_tolerance=110.0
    )
    paired = collapse_parallel_faces(first_merge)
    second_merge = merge_intervals(
        paired, coordinate_snap=25.0, gap_tolerance=140.0
    )
    duplicate_pairs_before_global = len(parallel_face_candidates(second_merge))
    normalized = merge_intervals_global(
        second_merge, coordinate_snap=25.0, gap_tolerance=140.0
    )
    normalization_rounds: list[dict[str, int]] = []
    for round_number in range(1, 7):
        duplicate_pairs_before = len(parallel_face_candidates(normalized))
        if duplicate_pairs_before == 0:
            break
        segments_before = len(normalized)
        collapsed = collapse_parallel_faces(normalized)
        normalized = merge_intervals_global(
            collapsed, coordinate_snap=25.0, gap_tolerance=140.0
        )
        duplicate_pairs_after = len(parallel_face_candidates(normalized))
        normalization_rounds.append(
            {
                "round": round_number,
                "segments_before": segments_before,
                "segments_after": len(normalized),
                "duplicate_pairs_before": duplicate_pairs_before,
                "duplicate_pairs_after": duplicate_pairs_after,
            }
        )
        if duplicate_pairs_after >= duplicate_pairs_before:
            break

    deduplicated: dict[tuple[object, ...], Segment] = {}
    for segment in normalized:
        if segment.length < 260.0:
            continue
        key = (
            segment.orientation,
            round(segment.coordinate / 50.0),
            round(segment.start / 50.0),
            round(segment.end / 50.0),
        )
        previous = deduplicated.get(key)
        if previous is None or segment.length > previous.length:
            deduplicated[key] = segment
    before_topology = list(deduplicated.values())
    removable_spurs = short_spur_indices(before_topology)
    final_axis_segments = [
        segment
        for index, segment in enumerate(before_topology)
        if index not in removable_spurs
    ]
    remaining_short_spurs = short_spur_indices(final_axis_segments)
    if remaining_short_spurs:
        raise RuntimeError(
            "Short wall spur cleanup did not converge: "
            f"{len(remaining_short_spurs)} candidates remain"
        )
    final_duplicate_pairs = len(parallel_face_candidates(final_axis_segments))
    if final_duplicate_pairs:
        raise RuntimeError(
            "Cross-layer wall normalization left "
            f"{final_duplicate_pairs} parallel duplicate candidates"
        )

    output: list[dict[str, object]] = []
    for segment in final_axis_segments:
        (x1, y1), (x2, y2) = segment.endpoints()
        output.append(
            {
                "x1_mm": x1,
                "y1_mm": y1,
                "x2_mm": x2,
                "y2_mm": y2,
                "source_layer": segment.source_layer,
                "method": "actual_wall_faces_collapsed_to_single_axis",
                "topology_role": "wall_axis",
            }
        )
    for x1, y1, x2, y2, layer in diagonal_segments:
        output.append(
            {
                "x1_mm": x1,
                "y1_mm": y1,
                "x2_mm": x2,
                "y2_mm": y2,
                "source_layer": layer,
                "method": "actual_non_orthogonal_wall_segment",
                "topology_role": "wall_axis",
            }
        )
    return output, {
        "source_segments": source_count,
        "axis_after_first_merge": len(first_merge),
        "axis_after_pairing": len(paired),
        "axis_after_layer_local_merge": len(second_merge),
        "parallel_duplicate_pairs_before_global": duplicate_pairs_before_global,
        "global_normalization_rounds": normalization_rounds,
        "parallel_duplicate_pairs_after_global": final_duplicate_pairs,
        "final_inner_walls": len(output),
        "topology": {
            **closed_polyline_metrics,
            "short_dangling_spurs_before": len(removable_spurs),
            "short_dangling_spurs_after": len(remaining_short_spurs),
        },
    }


def label_exclusion_reason(text: str) -> str | None:
    normalized = text.strip()
    if not normalized:
        return "empty"
    if normalized in EXCLUDED_LABEL_EXACT:
        return "furniture_or_directional_annotation"
    if any(part in normalized for part in EXCLUDED_LABEL_PARTS):
        return "technical_or_instruction_annotation"
    if re.fullmatch(r"\d+(?:\.\d+)?㎡", normalized):
        return "area_value"
    if re.fullmatch(r"FM\S+", normalized, flags=re.IGNORECASE):
        return "material_code"
    return None


def extract_room_labels(
    rows: Sequence[dict[str, str]],
) -> tuple[list[dict[str, object]], list[dict[str, str]]]:
    labels: list[dict[str, object]] = []
    excluded: list[dict[str, str]] = []
    seen: list[tuple[str, float, float]] = []
    for row in rows:
        text = (row.get("text") or "").strip()
        if not text or row.get("layer") not in ROOM_LAYERS:
            continue
        try:
            x, y = bbox_center(row)
        except (KeyError, ValueError):
            continue
        if not in_bounds(x, y, ARCH_BOUNDS):
            continue
        reason = label_exclusion_reason(text)
        if reason:
            excluded.append(
                {"text": text, "handle": row.get("handle", ""), "reason": reason}
            )
            continue
        if any(
            previous_text == text and math.hypot(x - px, y - py) < 80.0
            for previous_text, px, py in seen
        ):
            excluded.append(
                {
                    "text": text,
                    "handle": row.get("handle", ""),
                    "reason": "near_exact_duplicate",
                }
            )
            continue
        seen.append((text, x, y))
        labels.append(
            {
                "text": text,
                "x_mm": x,
                "y_mm": y,
                "rotation_rad": float(row.get("rotation") or 0.0),
                "source_layer": row["layer"],
                "source_handle": row.get("handle", ""),
            }
        )
    return labels, excluded


def safe_bbox(
    row: dict[str, str],
) -> tuple[float, float, float, float] | None:
    try:
        min_x = float(row["min_x"])
        min_y = float(row["min_y"])
        max_x = float(row["max_x"])
        max_y = float(row["max_y"])
    except (KeyError, TypeError, ValueError):
        return None
    if not all(math.isfinite(value) for value in (min_x, min_y, max_x, max_y)):
        return None
    return min_x, min_y, max_x, max_y


def estimate_door_width_mm(
    name: str, bbox: tuple[float, float, float, float]
) -> tuple[float, str]:
    match = re.search(r"timb_door_(\d+)", name, flags=re.IGNORECASE)
    if match:
        width = float(match.group(1))
        if 650.0 <= width <= 1800.0:
            return width, "block_name"
    min_x, min_y, max_x, max_y = bbox
    extent = max(max_x - min_x, max_y - min_y)
    if 450.0 <= extent <= 2400.0:
        width = round(extent / 50.0) * 50.0
        return min(max(width, 700.0), 1800.0), "block_bbox_inferred"
    return DEFAULT_DOOR_WIDTH_MM, "monitoring_visual_default"


def project_point_to_wall(
    x: float, y: float, wall: dict[str, object]
) -> tuple[float, float, float, float, float]:
    x1, y1 = float(wall["x1_mm"]), float(wall["y1_mm"])
    x2, y2 = float(wall["x2_mm"]), float(wall["y2_mm"])
    dx, dy = x2 - x1, y2 - y1
    length = math.hypot(dx, dy)
    if length <= 0.0:
        return math.inf, x1, y1, 0.0, 0.0
    along = ((x - x1) * dx + (y - y1) * dy) / length
    clamped_along = min(max(along, 0.0), length)
    px = x1 + dx / length * clamped_along
    py = y1 + dy / length * clamped_along
    return math.hypot(x - px, y - py), px, py, clamped_along, length


def is_supported_door_block_name(name: str) -> bool:
    return bool(
        re.fullmatch(
            r"(?:!PboDoorFlat_1|!PBO-door|TZ-暗门动态块|timb_door_\d+)",
            name.strip(),
            flags=re.IGNORECASE,
        )
    )


def orthogonal_angle_delta(first: float, second: float) -> float:
    delta = abs((first - second) % math.pi)
    return min(delta, math.pi - delta)


def extract_doors(
    rows: Sequence[dict[str, str]],
    footprint: Polygon,
    walls: Sequence[dict[str, object]],
) -> tuple[
    list[dict[str, object]],
    list[dict[str, object]],
    list[dict[str, object]],
    dict[str, object],
]:
    candidates: list[dict[str, object]] = []
    excluded: list[dict[str, object]] = []
    review_candidates: list[dict[str, object]] = []
    door_space = footprint.buffer(1800.0)

    for row in rows:
        if row.get("object_name") != "AcDbBlockReference":
            continue
        if row.get("layer") != PRIMARY_DOOR_LAYER:
            continue
        handle = row.get("handle", "")
        bbox = safe_bbox(row)
        if bbox is None:
            excluded.append({"handle": handle, "reason": "invalid_bbox"})
            continue
        min_x, min_y, max_x, max_y = bbox
        center_x, center_y = (min_x + max_x) / 2.0, (min_y + max_y) / 2.0
        width_extent, height_extent = max_x - min_x, max_y - min_y
        maximum_extent = max(width_extent, height_extent)
        if maximum_extent < 40.0 or maximum_extent > 3500.0:
            excluded.append(
                {
                    "handle": handle,
                    "reason": "implausible_block_extent",
                    "maximum_extent_mm": maximum_extent,
                }
            )
            continue
        if not door_space.covers(Point(center_x, center_y)):
            excluded.append({"handle": handle, "reason": "outside_4f_footprint"})
            continue

        name = row.get("effective_name") or row.get("name") or ""
        position_valid = False
        try:
            position_x, position_y = parse_position(row)
            position_valid = door_space.covers(Point(position_x, position_y))
        except (KeyError, TypeError, ValueError):
            position_x, position_y = center_x, center_y
        if re.search(r"timb_door_\d+", name, flags=re.IGNORECASE) and not position_valid:
            excluded.append(
                {
                    "handle": handle,
                    "reason": "invalid_dynamic_block_insertion",
                    "block_name": name,
                }
            )
            continue
        anchor_x, anchor_y = (
            (position_x, position_y) if position_valid else (center_x, center_y)
        )
        width_mm, width_source = estimate_door_width_mm(name, bbox)
        candidates.append(
            {
                "handle": handle,
                "name": name,
                "bbox_mm": [
                    float(min_x),
                    float(min_y),
                    float(max_x),
                    float(max_y),
                ],
                "center_x": center_x,
                "center_y": center_y,
                "anchor_x": anchor_x,
                "anchor_y": anchor_y,
                "insert_mm": [float(anchor_x), float(anchor_y)],
                "width_mm": width_mm,
                "width_source": width_source,
                "rotation_rad": float(row.get("rotation") or 0.0),
                "x_scale": float(row.get("x_scale") or 1.0),
                "y_scale": float(row.get("y_scale") or 1.0),
            }
        )

    parents = list(range(len(candidates)))

    def find(index: int) -> int:
        while parents[index] != index:
            parents[index] = parents[parents[index]]
            index = parents[index]
        return index

    def union(first: int, second: int) -> None:
        first_root, second_root = find(first), find(second)
        if first_root != second_root:
            parents[second_root] = first_root

    for first_index, first in enumerate(candidates):
        for second_index in range(first_index + 1, len(candidates)):
            second = candidates[second_index]
            if (
                math.hypot(
                    float(first["anchor_x"]) - float(second["anchor_x"]),
                    float(first["anchor_y"]) - float(second["anchor_y"]),
                )
                <= 80.0
            ):
                union(first_index, second_index)

    clusters: dict[int, list[dict[str, object]]] = defaultdict(list)
    for index, candidate in enumerate(candidates):
        clusters[find(index)].append(candidate)

    verified: list[dict[str, object]] = []
    for members in clusters.values():
        representative = min(
            members,
            key=lambda item: (
                abs(float(item["width_mm"]) - DEFAULT_DOOR_WIDTH_MM),
                str(item["handle"]),
            ),
        )
        center_x = float(representative["center_x"])
        center_y = float(representative["center_y"])
        anchor_x = float(representative["anchor_x"])
        anchor_y = float(representative["anchor_y"])
        width_mm = float(representative["width_mm"])
        handles = sorted(str(item["handle"]) for item in members)
        block_names = sorted({str(item["name"]) for item in members})
        raw_entities = [
            {
                "handle": str(item["handle"]),
                "block_name": str(item["name"]),
                "insert_mm": [
                    float(item["insert_mm"][0]),
                    float(item["insert_mm"][1]),
                ],
                "bbox_mm": [float(value) for value in item["bbox_mm"]],
                "rotation_rad": float(item["rotation_rad"]),
                "x_scale": float(item["x_scale"]),
                "y_scale": float(item["y_scale"]),
            }
            for item in sorted(members, key=lambda item: str(item["handle"]))
        ]
        common_source = {
            "source_layer": PRIMARY_DOOR_LAYER,
            "source_handles": handles,
            "source_block_names": block_names,
            "source_candidate_count": len(members),
            "cad_source": {
                "layer": PRIMARY_DOOR_LAYER,
                "handles": handles,
                "block_names": block_names,
                "raw_entities": raw_entities,
            },
        }
        unsupported_names = [
            name for name in block_names if not is_supported_door_block_name(name)
        ]
        if unsupported_names:
            excluded.append(
                {
                    "handles": handles,
                    "reason": "unsupported_or_junk_door_block_family",
                    "block_names": unsupported_names,
                }
            )
            continue

        projections: list[
            tuple[float, dict[str, object], float, float, float, float]
        ] = []
        for wall in walls:
            distance, projected_x, projected_y, along, wall_length = (
                project_point_to_wall(anchor_x, anchor_y, wall)
            )
            if wall_length >= width_mm + 40.0:
                projections.append(
                    (
                        distance,
                        wall,
                        projected_x,
                        projected_y,
                        along,
                        wall_length,
                    )
                )
        projections.sort(key=lambda item: (item[0], str(item[1]["id"])))
        if not projections or projections[0][0] > 1800.0:
            review_candidates.append(
                {
                    "x_mm": anchor_x,
                    "y_mm": anchor_y,
                    "width_m": width_mm / 1000.0,
                    "display_status": "review_required",
                    "review_required": True,
                    "wall_cut": False,
                    "review_reason": "no_wall_within_1800mm",
                    **common_source,
                }
            )
            continue

        host_distance, wall, _, _, _, wall_length = projections[0]
        (
            center_distance,
            _,
            _,
            along,
            _,
        ) = project_point_to_wall(center_x, center_y, wall)
        half_width = width_mm / 2.0
        along = min(max(along, half_width), wall_length - half_width)
        wall_x1, wall_y1 = float(wall["x1_mm"]), float(wall["y1_mm"])
        wall_x2, wall_y2 = float(wall["x2_mm"]), float(wall["y2_mm"])
        ux = (wall_x2 - wall_x1) / wall_length
        uy = (wall_y2 - wall_y1) / wall_length
        wall_angle = math.atan2(wall_y2 - wall_y1, wall_x2 - wall_x1)
        raw_rotation_delta = min(
            orthogonal_angle_delta(float(item["rotation_rad"]), wall_angle)
            for item in members
        )
        rotation_parallel = raw_rotation_delta <= math.radians(15.0)
        rotation_perpendicular = (
            abs(raw_rotation_delta - math.pi / 2.0) <= math.radians(15.0)
        )
        orientation_match = rotation_parallel or rotation_perpendicular
        door_x = wall_x1 + ux * along
        door_y = wall_y1 + uy * along
        ambiguous = (
            len(projections) > 1
            and projections[1][0] - projections[0][0] < 120.0
            and projections[1][1]["id"] != wall["id"]
        )
        review_reason = None
        if host_distance > 250.0:
            review_reason = "host_wall_anchor_farther_than_250mm"
        elif ambiguous:
            review_reason = "multiple_host_walls_within_120mm"
        elif not orientation_match:
            review_reason = "block_rotation_not_orthogonal_to_host_wall"

        if review_reason:
            review_candidates.append(
                {
                    "x_mm": anchor_x,
                    "y_mm": anchor_y,
                    "width_m": width_mm / 1000.0,
                    "display_status": "review_required",
                    "review_required": True,
                    "wall_cut": False,
                    "review_reason": review_reason,
                    "nearest_wall_distance_mm": host_distance,
                    "nearest_wall_candidate_id": wall["id"],
                    **common_source,
                }
            )
            continue

        verified.append(
            {
                "wall_id": wall["id"],
                "wall_outer": bool(wall.get("outer", False)),
                "x_mm": door_x,
                "y_mm": door_y,
                "x1_mm": door_x - ux * half_width,
                "y1_mm": door_y - uy * half_width,
                "x2_mm": door_x + ux * half_width,
                "y2_mm": door_y + uy * half_width,
                "along_wall_mm": along,
                "width_m": width_mm / 1000.0,
                "height_m": DOOR_HEIGHT_M,
                "width_source": representative["width_source"],
                "height_source": "display_standard_2.10m_not_present_in_2d_cad",
                "position_method": "cad_visible_block_rotation_bound_to_wall_axis",
                "display_status": "cad_verified",
                "projection_distance_mm": host_distance,
                "host_wall_anchor_distance_mm": host_distance,
                "center_projection_distance_mm": center_distance,
                "confidence": "verified",
                "review_required": False,
                "orientation_match": True,
                "orientation_evidence": (
                    "visible_block_rotation_parallel_to_wall_axis"
                    if rotation_parallel
                    else "visible_block_rotation_perpendicular_to_wall_axis"
                ),
                "raw_rotation_delta_rad": raw_rotation_delta,
                "state": "closed",
                "wall_cut": True,
                "cad_anchor_mm": [anchor_x, anchor_y],
                **common_source,
                "rendering": {
                    "panel": "closed_single_simplified_vertical_plane",
                    "swing_arc": False,
                    "opening": "split_host_wall_plane",
                },
            }
        )

    deduplicated: list[dict[str, object]] = []
    for door in sorted(
        verified,
        key=lambda item: (
            str(item["wall_id"]),
            float(item["along_wall_mm"]),
            float(item["projection_distance_mm"]),
        ),
    ):
        duplicate = next(
            (
                existing
                for existing in deduplicated
                if existing["wall_id"] == door["wall_id"]
                and abs(
                    float(existing["along_wall_mm"])
                    - float(door["along_wall_mm"])
                )
                < 280.0
            ),
            None,
        )
        if duplicate is None:
            deduplicated.append(door)
            continue
        duplicate["source_handles"] = sorted(
            set(duplicate["source_handles"]) | set(door["source_handles"])
        )
        duplicate["source_block_names"] = sorted(
            set(duplicate["source_block_names"]) | set(door["source_block_names"])
        )
        duplicate["source_candidate_count"] = int(
            duplicate["source_candidate_count"]
        ) + int(door["source_candidate_count"])
        duplicate["cad_source"]["handles"] = sorted(
            set(duplicate["cad_source"]["handles"])
            | set(door["cad_source"]["handles"])
        )
        duplicate["cad_source"]["block_names"] = sorted(
            set(duplicate["cad_source"]["block_names"])
            | set(door["cad_source"]["block_names"])
        )
        raw_entities_by_handle = {
            str(entity["handle"]): entity
            for entity in (
                duplicate["cad_source"]["raw_entities"]
                + door["cad_source"]["raw_entities"]
            )
        }
        duplicate["cad_source"]["raw_entities"] = [
            raw_entities_by_handle[handle]
            for handle in sorted(raw_entities_by_handle)
        ]
        review_candidates.append(
            {
                "x_mm": float(door["cad_anchor_mm"][0]),
                "y_mm": float(door["cad_anchor_mm"][1]),
                "width_m": float(door["width_m"]),
                "display_status": "review_required",
                "review_required": True,
                "wall_cut": False,
                "review_reason": "near_duplicate_on_same_wall",
                "nearest_wall_candidate_id": door["wall_id"],
                "source_layer": door["source_layer"],
                "source_handles": door["source_handles"],
                "source_block_names": door["source_block_names"],
                "source_candidate_count": door["source_candidate_count"],
                "cad_source": door["cad_source"],
            }
        )

    door_ids: set[str] = set()
    for door in deduplicated:
        id_payload = "|".join(door["source_handles"])
        door_id = (
            "door-"
            + hashlib.sha1(id_payload.encode("utf-8")).hexdigest()[:12]
        )
        if door_id in door_ids:
            raise RuntimeError(f"Duplicate stable door ID: {door_id}")
        door_ids.add(door_id)
        door["id"] = door_id
        door.pop("cad_anchor_mm", None)

    review_ids: set[str] = set()
    for candidate in review_candidates:
        id_payload = (
            "|".join(str(handle) for handle in candidate["source_handles"])
            + "|"
            + str(candidate["review_reason"])
        )
        candidate_id = (
            "door-review-"
            + hashlib.sha1(id_payload.encode("utf-8")).hexdigest()[:12]
        )
        suffix = 1
        base_id = candidate_id
        while candidate_id in review_ids:
            suffix += 1
            candidate_id = f"{base_id}-{suffix}"
        review_ids.add(candidate_id)
        candidate["id"] = candidate_id

    auxiliary_blocks = sum(
        row.get("object_name") == "AcDbBlockReference"
        and row.get("layer") in AUXILIARY_DOOR_LAYERS
        and (
            (bbox := safe_bbox(row)) is not None
            and door_space.covers(
                Point((bbox[0] + bbox[2]) / 2.0, (bbox[1] + bbox[3]) / 2.0)
            )
        )
        for row in rows
    )
    door_number_texts = sum(
        row.get("object_name") in {"AcDbText", "AcDbMText"}
        and "DOOR NUMBER" in (row.get("layer") or "").upper()
        and (
            (bbox := safe_bbox(row)) is not None
            and door_space.covers(
                Point((bbox[0] + bbox[2]) / 2.0, (bbox[1] + bbox[3]) / 2.0)
            )
        )
        for row in rows
    )
    return deduplicated, review_candidates, excluded, {
        "method": (
            "primary_F-DOOR_visible_blocks_clustered; known door families only; "
            "CAD insertion anchor must bind to one wall within 250mm; "
            "unverified candidates never cut walls"
        ),
        "primary_block_candidates": len(candidates),
        "primary_clusters": len(clusters),
        "verified_doors": len(deduplicated),
        "review_candidates": len(review_candidates),
        "accepted_doors": len(deduplicated),
        "excluded_candidates": len(excluded),
        "auxiliary_door_blocks_for_validation": auxiliary_blocks,
        "door_number_texts_for_validation": door_number_texts,
        "wall_opening_geometry": "verified_doors_only_runtime_split_of_single_wall_plane",
        "review_candidate_geometry": "red_marker_only_no_wall_cut",
        "verified_door_state": "closed",
        "manual_coordinate_calibration": False,
    }


def extract_cameras(
    rows: Sequence[dict[str, str]],
    alignment: dict[str, object],
) -> tuple[list[dict[str, object]], dict[str, object]]:
    ids: list[dict[str, object]] = []
    for row in rows:
        match = CAMERA_ID_RE.fullmatch(row.get("text") or "")
        if not match:
            continue
        x, y = parse_position(row)
        if in_bounds(x, y, SECURITY_BOUNDS):
            ids.append(
                {
                    "id": row["text"],
                    "sort": int(match.group(1)),
                    "x": x,
                    "y": y,
                    "handle": row.get("handle", ""),
                }
            )

    blocks: list[dict[str, object]] = []
    for row in rows:
        if (
            row.get("object_name") != "AcDbBlockReference"
            or row.get("layer") != CAMERA_LAYER
            or not row.get("position")
        ):
            continue
        x, y = parse_position(row)
        if in_bounds(x, y, SECURITY_BOUNDS):
            blocks.append(
                {
                    "name": row.get("effective_name") or row.get("name") or "",
                    "x": x,
                    "y": y,
                    "handle": row.get("handle", ""),
                    "rotation": float(row.get("rotation") or 0.0),
                }
            )

    if len(ids) != 73 or len({item["id"] for item in ids}) != 73:
        raise RuntimeError(f"Expected 73 unique 4F IDs, found {len(ids)}")
    if len(blocks) < len(ids):
        raise RuntimeError(
            f"Not enough camera-layer blocks: ids={len(ids)} blocks={len(blocks)}"
        )

    cost = np.asarray(
        [
            [
                math.hypot(identifier["x"] - block["x"], identifier["y"] - block["y"])
                for block in blocks
            ]
            for identifier in ids
        ]
    )
    id_indices, block_indices = linear_sum_assignment(cost)
    dx, dy = alignment["security_minus_architecture_mm"]
    cameras: list[dict[str, object]] = []
    for id_index, block_index in zip(id_indices, block_indices):
        identifier = ids[int(id_index)]
        block = blocks[int(block_index)]
        distance = float(cost[id_index, block_index])
        cameras.append(
            {
                "id": identifier["id"],
                "x_mm": block["x"] - dx,
                "y_mm": block["y"] - dy,
                "rotation_rad": block["rotation"],
                "symbol_type": block["name"],
                "symbol_handle": block["handle"],
                "id_text_handle": identifier["handle"],
                "label_to_symbol_distance_mm": distance,
                "gb": "",
                "state": "unknown",
                "draft": True,
            }
        )
    cameras.sort(key=lambda camera: int(CAMERA_ID_RE.fullmatch(camera["id"]).group(1)))
    used = set(int(index) for index in block_indices)
    unused = [blocks[index] for index in range(len(blocks)) if index not in used]
    distances = [camera["label_to_symbol_distance_mm"] for camera in cameras]
    if max(distances) > 2500.0:
        raise RuntimeError(f"Camera assignment distance too high: {max(distances)}")
    return cameras, {
        "method": "hungarian_global_minimum_bijection",
        "id_count": len(ids),
        "candidate_block_count": len(blocks),
        "unused_block_count": len(unused),
        "unused_blocks": unused,
        "mean_label_offset_mm": float(np.mean(distances)),
        "p95_label_offset_mm": float(np.percentile(distances, 95)),
        "max_label_offset_mm": max(distances),
    }


def add_scene_coordinates(
    scene: dict[str, object], footprint_points: Sequence[Sequence[float]]
) -> None:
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
        point["scene"] = convert(point["x_mm"], point["y_mm"])
    for wall in scene["walls"]:
        wall["scene_start"] = convert(wall["x1_mm"], wall["y1_mm"])
        wall["scene_end"] = convert(wall["x2_mm"], wall["y2_mm"])
    for label in scene["labels"]:
        label["scene"] = convert(label["x_mm"], label["y_mm"])
    for door in scene["doors"]:
        door["scene"] = convert(door["x_mm"], door["y_mm"])
        door["scene_start"] = convert(door["x1_mm"], door["y1_mm"])
        door["scene_end"] = convert(door["x2_mm"], door["y2_mm"])
    for candidate in scene["door_review_candidates"]:
        candidate["scene"] = convert(candidate["x_mm"], candidate["y_mm"])
    for camera in scene["cameras"]:
        camera["scene"] = convert(camera["x_mm"], camera["y_mm"])


def render_qa(scene: dict[str, object], path: Path) -> None:
    figure, axis = plt.subplots(figsize=(14, 10), dpi=150)
    footprint = scene["footprint"]["points"]
    loop = footprint + [footprint[0]]
    axis.fill(
        [point["x_mm"] for point in loop],
        [point["y_mm"] for point in loop],
        color="#dfefff",
        alpha=0.65,
        zorder=0,
    )
    axis.plot(
        [point["x_mm"] for point in loop],
        [point["y_mm"] for point in loop],
        color="#185adb",
        linewidth=2.2,
        label="authority curtain axes -> simplified H envelope",
    )
    for wall in scene["walls"]:
        axis.plot(
            [wall["x1_mm"], wall["x2_mm"]],
            [wall["y1_mm"], wall["y2_mm"]],
            color="#67758c",
            linewidth=0.55,
            alpha=0.82,
        )
    for label in scene["labels"]:
        axis.text(
            label["x_mm"],
            label["y_mm"],
            label["text"],
            fontsize=4.2,
            ha="center",
            va="center",
            color="#17243a",
            zorder=4,
        )
    for door in scene["doors"]:
        axis.plot(
            [door["x1_mm"], door["x2_mm"]],
            [door["y1_mm"], door["y2_mm"]],
            color="#f59e0b",
            linewidth=2.0,
            alpha=0.95,
            zorder=4,
        )
    for candidate in scene["door_review_candidates"]:
        axis.scatter(
            [candidate["x_mm"]],
            [candidate["y_mm"]],
            s=18,
            facecolors="none",
            edgecolors="#dc2626",
            linewidths=0.8,
            zorder=4,
        )
    camera_x = [camera["x_mm"] for camera in scene["cameras"]]
    camera_y = [camera["y_mm"] for camera in scene["cameras"]]
    axis.scatter(camera_x, camera_y, s=11, color="#00a86b", zorder=5, label="73 CAD cameras")
    axis.set_aspect("equal", adjustable="box")
    axis.set_title(
        "1号楼 4F fresh authority rebuild QA\n"
        "architecture walls/labels + security camera symbols; no previous drawing artifacts"
    )
    axis.legend(loc="upper right", fontsize=7)
    axis.grid(color="#b9c6d8", linewidth=0.25, alpha=0.45)
    axis.set_xlabel("authority architecture CAD X (mm)")
    axis.set_ylabel("authority architecture CAD Y (mm)")
    figure.tight_layout()
    path.parent.mkdir(parents=True, exist_ok=True)
    figure.savefig(path, bbox_inches="tight")
    plt.close(figure)


def source_file_record(path: Path, role: str) -> dict[str, object]:
    stat = path.stat()
    try:
        file_sha256: str | None = sha256(path)
        sha256_status = "verified"
    except OSError:
        file_sha256 = None
        sha256_status = "deferred_exclusive_lock"
    return {
        "path": str(path),
        "role": role,
        "size_bytes": stat.st_size,
        "last_write_time_local": datetime.fromtimestamp(stat.st_mtime).astimezone().isoformat(),
        "sha256": file_sha256,
        "sha256_status": sha256_status,
    }


def build(args: argparse.Namespace) -> dict[str, object]:
    for path in (
        ARCHITECTURE_DWG,
        SECURITY_DWG,
        args.architecture_metadata,
        args.security_metadata,
        args.architecture_walls,
    ):
        if not path.is_file():
            raise FileNotFoundError(path)

    architecture_complete = ensure_complete(args.architecture_metadata)
    security_complete = ensure_complete(args.security_metadata)
    walls_complete = ensure_complete(args.architecture_walls)
    architecture_rows = read_tsv(args.architecture_metadata)
    security_rows = read_tsv(args.security_metadata)
    wall_rows = load_wall_segments(args.architecture_walls)

    alignment = derive_alignment(architecture_rows, security_rows)
    footprint_points, footprint_derivation = derive_h_footprint(wall_rows)
    footprint_polygon = Polygon(footprint_points)
    if not footprint_polygon.is_valid or footprint_polygon.area <= 0:
        raise RuntimeError("Derived H footprint is invalid")

    inner_walls, wall_metrics = simplify_inner_walls(wall_rows, footprint_polygon)
    outer_walls = []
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
    walls = outer_walls + inner_walls
    assign_wall_ids(walls)

    doors, door_review_candidates, excluded_doors, door_metrics = extract_doors(
        architecture_rows, footprint_polygon, walls
    )
    labels, excluded_labels = extract_room_labels(architecture_rows)
    cameras, camera_matching = extract_cameras(security_rows, alignment)
    cameras_inside = sum(
        footprint_polygon.buffer(250.0).covers(Point(camera["x_mm"], camera["y_mm"]))
        for camera in cameras
    )
    if cameras_inside != len(cameras):
        raise RuntimeError(
            f"Camera/footprint validation failed: {cameras_inside}/{len(cameras)} inside"
        )

    scene: dict[str, object] = {
        "schema": "authority-4f-scene/v3",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "building": {"owner_number": "1号楼", "drawing_code": "T1", "floor": "4F"},
        "authority_sources": {
            "architecture": source_file_record(
                ARCHITECTURE_DWG, "walls and room/area labels"
            ),
            "security": source_file_record(
                SECURITY_DWG, "camera symbols and printed camera IDs"
            ),
        },
        "fresh_extracts": {
            "architecture_metadata": {
                "path": str(args.architecture_metadata),
                "sha256": sha256(args.architecture_metadata),
                "complete_marker": architecture_complete,
            },
            "security_metadata": {
                "path": str(args.security_metadata),
                "sha256": sha256(args.security_metadata),
                "complete_marker": security_complete,
            },
            "architecture_wall_geometry": {
                "path": str(args.architecture_walls),
                "sha256": sha256(args.architecture_walls),
                "complete_marker": walls_complete,
            },
        },
        "prohibited_inputs": {
            "used": False,
            "description": (
                "No previous outline/DXF/JSON/GLB/PNG/HTML, hand-cleaned DWG, "
                "T1_4F_TARGET_PLAN_RAW.dwg, or T1_4F_WALL_CLEAN_WORKING.dwg was read."
            ),
        },
        "alignment": alignment,
        "dimensions": {
            "wall_height_m": WALL_HEIGHT_M,
            "wall_thickness_m": WALL_THICKNESS_M,
            "door_height_m": DOOR_HEIGHT_M,
            "floor_thickness_m": 0.16,
        },
        "footprint": {
            "source": "architecture authority DWG",
            "source_layer": "S-CURTAIN WALL 幕墙",
            "points": [
                {"x_mm": point[0], "y_mm": point[1]} for point in footprint_points
            ],
            "derivation": footprint_derivation,
        },
        "walls": walls,
        "doors": doors,
        "door_review_candidates": door_review_candidates,
        "excluded_doors": excluded_doors,
        "labels": labels,
        "excluded_labels": excluded_labels,
        "cameras": cameras,
        "metrics": {
            "raw_architecture_rows": len(architecture_rows),
            "raw_security_rows": len(security_rows),
            "raw_wall_segments": len(wall_rows),
            "curtain_segments": sum(
                "S-CURTAIN WALL" in str(row["layer"]).upper() for row in wall_rows
            ),
            "inner_wall_segments": sum(
                "S-S.WALL" in str(row["layer"]).upper() for row in wall_rows
            ),
            "final_outer_walls": len(outer_walls),
            "final_inner_walls": len(inner_walls),
            "included_room_labels": len(labels),
            "excluded_room_annotations": len(excluded_labels),
            "doors": len(doors),
            "door_review_candidates": len(door_review_candidates),
            "cameras": len(cameras),
            "cameras_inside_footprint": cameras_inside,
            "wall_simplification": wall_metrics,
            "door_extraction": door_metrics,
            "camera_matching": camera_matching,
        },
    }
    add_scene_coordinates(scene, footprint_points)

    args.output_dir.mkdir(parents=True, exist_ok=True)
    scene_path = args.output_dir / "authority_4f_scene.json"
    scene_path.write_text(
        json.dumps(scene, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    render_qa(scene, args.output_dir / "authority_4f_alignment_qa.png")
    return scene


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--architecture-metadata", type=Path, default=DEFAULT_ARCH_METADATA
    )
    parser.add_argument("--security-metadata", type=Path, default=DEFAULT_SECURITY_METADATA)
    parser.add_argument("--architecture-walls", type=Path, default=DEFAULT_ARCH_WALLS)
    parser.add_argument(
        "--output-dir", type=Path, default=Path(__file__).resolve().parent / "output"
    )
    return parser.parse_args()


def main() -> None:
    scene = build(parse_args())
    metrics = scene["metrics"]
    print(
        json.dumps(
            {
                "schema": scene["schema"],
                "walls": len(scene["walls"]),
                "doors": len(scene["doors"]),
                "labels": len(scene["labels"]),
                "cameras": len(scene["cameras"]),
                "alignment_residual_mm": scene["alignment"][
                    "max_anchor_residual_mm"
                ],
                "camera_match_max_mm": metrics["camera_matching"][
                    "max_label_offset_mm"
                ],
                "cameras_inside": metrics["cameras_inside_footprint"],
            },
            ensure_ascii=False,
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
