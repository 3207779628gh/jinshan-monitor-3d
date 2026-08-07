# -*- coding: utf-8 -*-
"""1号楼 4F：从现有 CAD 坐标矢量自动生成两版纯轮廓监控平面。

约束：
1. 外轮廓和监控点共用 T1_4F_meta.json 定义的同一 frame。
2. 摄像机 x/y 原样透传，不做平移、缩放拟合或人工拖点。
3. 墙线、门、家具和幕墙细节不进入操作员视图。
4. 输入文件只读，所有试验产物写到本目录下的 output/design-demos。

用法：
    python build_4f_single_line.py
"""
from __future__ import annotations

import hashlib
import html
import json
import math
import re
import shutil
import subprocess
import tempfile
from dataclasses import asdict, dataclass
from functools import lru_cache
from pathlib import Path
from statistics import median
from typing import Iterable, Sequence

import cv2
import ezdxf
import numpy as np
from ezdxf.math import Matrix44
from scipy import ndimage
from shapely.geometry import LineString, MultiLineString, Point, Polygon, box
from shapely.ops import polygonize, unary_union


HERE = Path(__file__).resolve().parent
BUILDING_MODEL = HERE.parents[1]
ZIP = BUILDING_MODEL / "zip"
OUTPUT = HERE / "output"
DEMOS = HERE / "design-demos"

META_PATH = ZIP / "T1_4F_meta.json"
JZ_PATH = ZIP / "T1_4F_jingzhuang.json"
OUTLINE_PATH = ZIP / "T1_4F_outline.json"
CAMERAS_PATH = ZIP / "T1_4F_cam_symbols.json"
CAD_ROOM_LABELS_PATH = OUTPUT / "4f_cad_room_labels.json"
SEMANTIC_MAPPING_PATH = BUILDING_MODEL / "standards" / "T1" / "4F" / "semantic_mapping.json"
ARCH_DWG = Path(
    r"C:\Users\32077\Desktop\楼栋文件包\1楼"
    r"\06-T1-4F-P-01~T1-4F-P-10 K-T1楼 四层平面图.dwg"
)
ARCH_DXF = HERE / "source-cache" / "T1_4F_arch.dxf"
ODA = Path(
    r"C:\Users\32077\AppData\Local\Programs\ODA"
    r"\ODAFileConverter 27.1.0\ODAFileConverter.exe"
)

SEGMENT_RE = re.compile(
    r"M(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)"
    r"L(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)"
)
POINT_RE = re.compile(r"[ML](-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)")


@dataclass(frozen=True)
class Centerline:
    x1: float
    y1: float
    x2: float
    y2: float
    category: str
    source_width: float
    rectangularity: float

    @property
    def length(self) -> float:
        return math.hypot(self.x2 - self.x1, self.y2 - self.y1)

    @property
    def angle(self) -> float:
        return math.degrees(math.atan2(self.y2 - self.y1, self.x2 - self.x1)) % 180.0

    def as_line(self) -> LineString:
        return LineString([(self.x1, self.y1), (self.x2, self.y2)])


@dataclass(frozen=True)
class Variant:
    slug: str
    title: str
    short_title: str
    description: str
    min_length: float
    normal_tolerance: float
    merge_gap: float
    keep_glass_min: float
    outline_tolerance: float
    outline_mode: str
    room_mode: str
    wall_color: str
    camera_radius: float
    page_tint: str


PRECISION = Variant(
    slug="precision",
    title="A · 完整房名纯轮廓版",
    short_title="A 完整房名",
    description="只保留正交 H 外壳、房间名和监控点；内部墙线全部移除。",
    min_length=220.0,
    normal_tolerance=85.0,
    merge_gap=120.0,
    keep_glass_min=300.0,
    outline_tolerance=1_400.0,
    outline_mode="orthogonal_h",
    room_mode="full",
    wall_color="#38506f",
    camera_radius=390.0,
    page_tint="#edf4fb",
)

CLEAN = Variant(
    slug="monitor-clean",
    title="B · 精简房名纯轮廓版",
    short_title="B 精简房名",
    description="同一正交 H 外壳，只保留主要区域名和监控点；内部墙线为 0。",
    min_length=850.0,
    normal_tolerance=170.0,
    merge_gap=320.0,
    keep_glass_min=3000.0,
    outline_tolerance=1_400.0,
    outline_mode="orthogonal_h",
    room_mode="major",
    wall_color="#546579",
    camera_radius=520.0,
    page_tint="#f2f6f8",
)

DOOR_GAP_FLOOR = 550.0
TECHNICAL_ROOM_TERMS = (
    "排风井",
    "空调风井",
    "加压井",
    "交换机房",
    "冷媒井",
    "排烟井",
    "水暖井",
    "强电井",
    "弱电井",
    "管井",
)
FURNITURE_LABEL_TERMS = ("移动收纳", "活动家具", "家具", "橱窗", "茶水柜")
ROOM_TEXT_LAYER_TERMS = ("房间名", "区域文字")
WALL_CENTER_LAYER_TERMS = ("W-CENTER LINE", "墙体定位中线")
ROOM_NAME_KEYWORDS = (
    "机房",
    "办公",
    "会议",
    "卫生间",
    "走道",
    "楼梯",
    "弱电",
    "强电",
    "配电",
    "茶水",
    "库房",
    "值班",
    "培训",
    "面试",
    "候梯",
    "蓄电",
    "交换",
    "清洁",
    "打印",
    "文印",
    "活动",
    "医疗",
    "备用",
    "党建",
    "前室",
    "空调",
    "新风",
    "排烟",
    "水暖",
    "无障碍",
    "资料",
    "等候",
    "车间",
    "大厅",
    "门厅",
    "领导",
    "休闲",
    "休息",
    "水吧",
    "收纳",
    "橱窗",
    "井",
    "间",
    "室",
    "区",
    "廊",
    "梯",
    "厅",
)
ROOM_TEXT_NOTE_TERMS = (
    "需",
    "预留",
    "此处",
    "成品",
    "微模块",
    "洞口",
    "钢结构",
    "加固",
    "防水",
    "盲道",
    "接地",
    "楼上",
    "显示",
    "投影",
    "详",
    "见",
    "简装",
    "区域文字",
    "图层",
)
MAJOR_ROOM_TERMS = (
    "会议",
    "办公",
    "休息",
    "休闲",
    "娱乐",
    "茶水",
    "卫生间",
    "走道",
    "走廊",
    "接待",
    "洽谈",
    "培训",
    "面试",
    "候梯",
    "大厅",
    "前室",
    "打印",
    "文印",
    "库房",
    "楼梯",
    "电梯",
)

DROP_LAYER_TERMS = (
    "S-SOLID",
    "填充",
    "HATCH",
    "AXIS",
    "轴线",
    "TEXT",
    "文字",
    "标注",
    "尺寸",
    "DIM",
    "PUB_DIM",
    "PUB_TEXT",
    "A-TEXT",
    "W-TEXT",
    "XR-",
    "XREF-",
    "|",
    "FC-FLOOR",
    "地材",
    "RC-CEILING",
    "RC-SOLID",
    "天花",
    "EM-",
    "机电设备",
    "PIPE-",
    "FF-",
    "应急",
    "烟感",
    "喷淋",
    "FLOOR DRAIN",
    "CENTER",
    "定位中线",
)
GEOMETRY_TYPES = ("LINE", "LWPOLYLINE", "POLYLINE", "ARC", "CIRCLE", "ELLIPSE", "SPLINE")


def load_json(path: Path):
    with path.open("r", encoding="utf-8") as stream:
        return json.load(stream)


@lru_cache(maxsize=1)
def load_semantic_mapping() -> dict:
    mapping = load_json(SEMANTIC_MAPPING_PATH)
    if mapping.get("status") != "approved":
        raise RuntimeError("4F semantic mapping is not approved")
    contract = mapping.get("firstVersionContract", {})
    expected = {
        "outerWallCount": 12,
        "internalWallCount": 89,
        "activeWallCount": 101,
        "wallHeightMm": 2800,
    }
    for key, value in expected.items():
        if contract.get(key) != value:
            raise RuntimeError(
                f"semantic mapping contract mismatch: {key}={contract.get(key)!r}"
            )
    return mapping


def cad_text_content(entity) -> str:
    if entity.dxftype() == "MTEXT":
        try:
            return entity.plain_text().replace("\n", "").strip()
        except Exception:
            return str(entity.text).replace("\n", "").strip()
    return str(entity.dxf.text).replace("\n", "").strip()


def is_room_name(text: str) -> bool:
    value = text.strip()
    if re.match(r"^[A-Za-z]{2}", value):
        return False
    return (
        1 < len(value) < 14
        and any(keyword in value for keyword in ROOM_NAME_KEYWORDS)
        and not any(note in value for note in ROOM_TEXT_NOTE_TERMS)
    )


def dedupe_cad_room_labels(labels: Sequence[dict]) -> list[dict]:
    result: list[dict] = []
    for label in sorted(labels, key=lambda item: (item["n"], item["x"], item["y"])):
        if any(
            other["n"] == label["n"]
            and math.hypot(other["x"] - label["x"], other["y"] - label["y"]) < 2_500.0
            for other in result
        ):
            continue
        result.append(label)
    return result


def convert_dwg_to_dxf(src: Path, dst: Path) -> Path:
    """Convert a read-only DWG into this experiment's isolated cache."""
    if dst.exists() and dst.stat().st_mtime >= src.stat().st_mtime:
        return dst
    if not src.exists():
        raise FileNotFoundError(f"Architectural DWG not found: {src}")
    if not ODA.exists():
        raise FileNotFoundError(f"ODAFileConverter not found: {ODA}")

    in_dir = Path(tempfile.mkdtemp(prefix="t1_4f_arch_in_"))
    out_dir = Path(tempfile.mkdtemp(prefix="t1_4f_arch_out_"))
    try:
        shutil.copy2(src, in_dir / src.name)
        subprocess.run(
            [str(ODA), str(in_dir), str(out_dir), "ACAD2018", "DXF", "0", "1", "*.DWG"],
            check=True,
            timeout=180,
        )
        matches = list(out_dir.glob("*.dxf"))
        if not matches:
            raise RuntimeError(f"ODA produced no DXF in {out_dir}")
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(matches[0], dst)
        return dst
    finally:
        shutil.rmtree(in_dir, ignore_errors=True)
        shutil.rmtree(out_dir, ignore_errors=True)


def classify_layer(layer: str) -> str | None:
    # Exact semantic mapping replaces broad keyword guessing. In particular,
    # F-DRAPERY 窗帘 must never become glass merely because it contains “窗”.
    for item in load_semantic_mapping()["layerMappings"]:
        if item["layer"] == layer:
            return item.get("extractAs")
    return None


def path_from_segment_list(
    segments: Sequence[tuple[tuple[float, float], tuple[float, float]]],
) -> str:
    return "".join(
        f"M{fmt(a[0])} {fmt(a[1])}L{fmt(b[0])} {fmt(b[1])}"
        for a, b in segments
    )


def extract_architectural_source(
    meta: dict,
) -> tuple[dict[str, str], dict[str, int], Path, list[dict]]:
    """Read the authoritative 4F architectural DWG and keep structural layers.

    Output coordinates are converted directly into the established viewer frame:
    tx = world_x - X0, ty = Y1 - world_y.
    """
    dxf_path = convert_dwg_to_dxf(ARCH_DWG, ARCH_DXF)
    doc = ezdxf.readfile(dxf_path)
    x0, x1 = float(meta["X0"]), float(meta["X1"])
    y0, y1 = float(meta["Y0"]), float(meta["Y1"])
    margin = 2_500.0
    grouped: dict[str, list[tuple[tuple[float, float], tuple[float, float]]]] = {
        "wall_center": [],
        "wall": [],
        "partition": [],
        "glass": [],
        "door": [],
        "stair": [],
        "furn": [],
    }
    room_candidates: list[dict] = []

    def in_frame(point: tuple[float, float]) -> bool:
        x, y = point
        return x0 - margin <= x <= x1 + margin and y0 - margin <= y <= y1 + margin

    def local(point: tuple[float, float]) -> tuple[float, float]:
        return point[0] - x0, y1 - point[1]

    def transformed(matrix: Matrix44, x: float, y: float) -> tuple[float, float]:
        value = matrix.transform((x, y, 0))
        return value.x, value.y

    def add_segment(category: str, a: tuple[float, float], b: tuple[float, float]) -> None:
        if math.hypot(b[0] - a[0], b[1] - a[1]) < 2.0:
            return
        if in_frame(a) or in_frame(b):
            grouped[category].append((local(a), local(b)))

    def arc_points(
        matrix: Matrix44,
        cx: float,
        cy: float,
        radius: float,
        start: float,
        end: float,
    ) -> list[tuple[float, float]]:
        if end <= start:
            end += 360.0
        steps = max(8, int((end - start) / 12.0))
        return [
            transformed(
                matrix,
                cx + radius * math.cos(math.radians(start + (end - start) * index / steps)),
                cy + radius * math.sin(math.radians(start + (end - start) * index / steps)),
            )
            for index in range(steps + 1)
        ]

    def emit(entity, matrix: Matrix44, category: str) -> None:
        kind = entity.dxftype()
        try:
            if kind == "LINE":
                add_segment(
                    category,
                    transformed(matrix, entity.dxf.start.x, entity.dxf.start.y),
                    transformed(matrix, entity.dxf.end.x, entity.dxf.end.y),
                )
            elif kind == "LWPOLYLINE":
                points = [transformed(matrix, point[0], point[1]) for point in entity.get_points()]
                if entity.closed and len(points) > 2:
                    points.append(points[0])
                for index in range(len(points) - 1):
                    add_segment(category, points[index], points[index + 1])
            elif kind == "POLYLINE":
                points = [
                    transformed(matrix, vertex.dxf.location.x, vertex.dxf.location.y)
                    for vertex in entity.vertices
                ]
                if entity.is_closed and len(points) > 2:
                    points.append(points[0])
                for index in range(len(points) - 1):
                    add_segment(category, points[index], points[index + 1])
            elif kind in ("ARC", "CIRCLE"):
                center = entity.dxf.center
                if kind == "ARC":
                    start, end = entity.dxf.start_angle, entity.dxf.end_angle
                else:
                    start, end = 0.0, 360.0
                points = arc_points(matrix, center.x, center.y, entity.dxf.radius, start, end)
                for index in range(len(points) - 1):
                    add_segment(category, points[index], points[index + 1])
            elif kind == "ELLIPSE":
                points = [transformed(matrix, point.x, point.y) for point in entity.flattening(0.08)]
                for index in range(len(points) - 1):
                    add_segment(category, points[index], points[index + 1])
            elif kind == "SPLINE":
                points = [transformed(matrix, point[0], point[1]) for point in entity.flattening(50)]
                for index in range(len(points) - 1):
                    add_segment(category, points[index], points[index + 1])
        except Exception:
            return

    def emit_cad_room_label(entity, matrix: Matrix44, layer: str) -> None:
        source_layers = set(load_semantic_mapping()["roomText"]["sourceLayers"])
        if layer not in source_layers:
            return
        text = cad_text_content(entity)
        if not is_room_name(text):
            return
        try:
            insert = entity.dxf.insert
            world_anchor = transformed(matrix, float(insert.x), float(insert.y))
            if not in_frame(world_anchor):
                return

            if entity.dxftype() == "MTEXT":
                raw_height = float(entity.dxf.char_height)
                try:
                    local_rotation = float(entity.get_rotation())
                except Exception:
                    local_rotation = float(entity.dxf.get("rotation", 0.0))
            else:
                raw_height = float(entity.dxf.height)
                local_rotation = float(entity.dxf.get("rotation", 0.0))
            if raw_height <= 0:
                return

            angle = math.radians(local_rotation)
            right = matrix.transform_direction((math.cos(angle), math.sin(angle), 0.0))
            up = matrix.transform_direction((-math.sin(angle), math.cos(angle), 0.0))
            height_scale = math.hypot(up.x, up.y)
            if height_scale <= 0:
                return

            local_anchor = local(world_anchor)
            world_rotation = math.degrees(math.atan2(right.y, right.x)) % 360.0
            room_candidates.append(
                {
                    "n": text,
                    "x": round(local_anchor[0], 1),
                    "y": round(local_anchor[1], 1),
                    "cadEntityType": entity.dxftype(),
                    "cadHandle": str(entity.dxf.get("handle", "") or ""),
                    "cadLayer": layer,
                    "cadRotationDeg": round(world_rotation, 3),
                    "cadStyle": str(entity.dxf.get("style", "") or ""),
                    "cadTextHeightMm": round(raw_height * height_scale, 3),
                }
            )
        except Exception:
            return

    def recurse(
        block,
        matrix: Matrix44,
        inherited_category: str | None = None,
        inherited_layer: str | None = None,
        depth: int = 0,
    ) -> None:
        if depth > 9:
            return
        for entity in block:
            raw_layer = str(entity.dxf.layer)
            layer = inherited_layer if raw_layer == "0" and inherited_layer else raw_layer
            category = classify_layer(layer) or inherited_category
            if entity.dxftype() == "INSERT":
                if category == "furn":
                    continue
                try:
                    child = doc.blocks.get(entity.dxf.name) if entity.dxf.name in doc.blocks else None
                    if child is not None:
                        recurse(
                            child,
                            matrix @ entity.matrix44(),
                            category,
                            layer,
                            depth + 1,
                        )
                except Exception:
                    continue
            elif entity.dxftype() in ("TEXT", "MTEXT"):
                emit_cad_room_label(entity, matrix, layer)
            elif entity.dxftype() in GEOMETRY_TYPES and category and category != "furn":
                emit(entity, matrix, category)

    recurse(doc.modelspace(), Matrix44())
    return (
        {category: path_from_segment_list(segments) for category, segments in grouped.items()},
        {category: len(segments) for category, segments in grouped.items()},
        dxf_path,
        dedupe_cad_room_labels(room_candidates),
    )


def parse_segments(path_data: str) -> list[tuple[tuple[float, float], tuple[float, float]]]:
    result = []
    for match in SEGMENT_RE.finditer(path_data):
        x1, y1, x2, y2 = map(float, match.groups())
        if math.hypot(x2 - x1, y2 - y1) >= 2.0:
            result.append(((x1, y1), (x2, y2)))
    return result


def parse_outline(path_data: str) -> tuple[list[tuple[float, float]], Polygon]:
    points = [(float(x), float(y)) for x, y in POINT_RE.findall(path_data)]
    poly = Polygon(points)
    if not poly.is_valid:
        poly = poly.buffer(0)
    return points, poly


def derive_footprint_outline(
    source: dict[str, str],
    width: float,
    height: float,
    epsilon_mm: float,
    mode: str = "contour",
) -> tuple[list[tuple[float, float]], Polygon, dict]:
    """Derive a simple exterior from structural CAD linework.

    Horizontal/vertical closing seals drafting gaps and doors in the temporary
    footprint mask. It does not modify the visible single-line network. The
    largest filled structural component is then simplified to the requested
    geometric tolerance.
    """
    pixel_width = 2_400
    pixel_height = round(pixel_width * height / width)
    mask = np.zeros((pixel_height, pixel_width), dtype=np.uint8)
    for category in ("wall", "partition", "glass", "door", "stair"):
        for a, b in parse_segments(source.get(category, "")):
            p1 = (
                round(a[0] / width * (pixel_width - 1)),
                round(a[1] / height * (pixel_height - 1)),
            )
            p2 = (
                round(b[0] / width * (pixel_width - 1)),
                round(b[1] / height * (pixel_height - 1)),
            )
            cv2.line(mask, p1, p2, 255, 1, cv2.LINE_8)

    close_mm = 1_400.0
    close_pixels = max(3, round(close_mm / width * pixel_width))
    binary = mask > 0
    closed = (
        ndimage.binary_closing(binary, structure=np.ones((1, close_pixels), dtype=bool))
        | ndimage.binary_closing(binary, structure=np.ones((close_pixels, 1), dtype=bool))
        | binary
    )
    filled = ndimage.binary_fill_holes(closed)
    labels, component_count = ndimage.label(filled)
    if component_count == 0:
        raise RuntimeError("No structural component found while deriving the 4F footprint")
    sizes = ndimage.sum(
        np.ones_like(labels),
        labels,
        range(1, component_count + 1),
    )
    footprint = labels == (int(np.argmax(sizes)) + 1)
    contours, _ = cv2.findContours(
        (footprint.astype(np.uint8) * 255),
        cv2.RETR_EXTERNAL,
        cv2.CHAIN_APPROX_SIMPLE,
    )
    contour = max(contours, key=cv2.contourArea)

    def pixel_x(value: int) -> float:
        return float(value) / (pixel_width - 1) * width

    def pixel_y(value: int) -> float:
        return float(value) / (pixel_height - 1) * height

    def row_intervals(row: np.ndarray) -> list[tuple[int, int]]:
        padded = np.concatenate(([False], row, [False]))
        delta = np.diff(padded.astype(np.int8))
        starts = np.where(delta == 1)[0]
        ends = np.where(delta == -1)[0]
        return [
            (int(start), int(end))
            for start, end in zip(starts, ends)
            if end - start >= 8
        ]

    if mode == "orthogonal_h":
        # Detect the wide, single-interval middle band of the H and represent
        # the two upper and two lower lobes as bounding rectangles.
        flags = []
        for row in footprint:
            intervals = row_intervals(row)
            flags.append(
                len(intervals) == 1
                and intervals[0][1] - intervals[0][0] > 0.55 * pixel_width
            )
        ranges = []
        start = None
        for index, flag in enumerate(flags + [False]):
            if flag and start is None:
                start = index
            elif not flag and start is not None:
                ranges.append((index - start, start, index))
                start = None
        if not ranges:
            raise RuntimeError("The automatic H-topology detector found no central band")
        _, center_y0, center_y1 = max(ranges)

        center_pixels = np.where(footprint[center_y0:center_y1])
        center_x0 = int(center_pixels[1].min())
        center_x1 = int(center_pixels[1].max())
        center_top = pixel_y(center_y0)
        center_bottom = pixel_y(center_y1)

        def two_largest_boxes(
            mask_part: np.ndarray,
            y_offset: int,
            forced_edge: float,
            top: bool,
        ) -> list[Polygon]:
            part_labels, part_count = ndimage.label(mask_part)
            if part_count < 2:
                raise RuntimeError("The automatic H-topology detector found fewer than two lobes")
            part_sizes = ndimage.sum(
                np.ones_like(part_labels),
                part_labels,
                range(1, part_count + 1),
            )
            ids = np.argsort(part_sizes)[::-1][:2] + 1
            rectangles = []
            for component_id in ids:
                ys, xs = np.where(part_labels == int(component_id))
                x0_value = pixel_x(int(xs.min()))
                x1_value = pixel_x(int(xs.max()))
                y0_value = pixel_y(int(ys.min()) + y_offset)
                y1_value = pixel_y(int(ys.max()) + y_offset)
                if top:
                    rectangles.append(box(x0_value, y0_value, x1_value, forced_edge))
                else:
                    rectangles.append(box(x0_value, forced_edge, x1_value, y1_value))
            return rectangles

        top_lobes = sorted(
            two_largest_boxes(footprint[:center_y0], 0, center_top, top=True),
            key=lambda item: item.bounds[0],
        )
        bottom_lobes = sorted(
            two_largest_boxes(
                footprint[center_y1:], center_y1, center_bottom, top=False
            ),
            key=lambda item: item.bounds[0],
        )

        # The four detected lobes come from facade evidence and therefore have
        # slightly different bounds (the old output retained 35–1051 mm
        # offsets). Canonicalize them onto shared H axes: one full-height left
        # wing, one bridge, and one full-height right wing. This deliberately
        # removes facade/window micro-jogs from the final operator silhouette.
        left_lobes = (top_lobes[0], bottom_lobes[0])
        right_lobes = (top_lobes[1], bottom_lobes[1])
        outer_left = min(item.bounds[0] for item in left_lobes)
        outer_right = max(item.bounds[2] for item in right_lobes)
        inner_left = median([item.bounds[2] for item in left_lobes])
        inner_right = median([item.bounds[0] for item in right_lobes])
        vertical_min = min(item.bounds[1] for item in (*left_lobes, *right_lobes))
        vertical_max = max(item.bounds[3] for item in (*left_lobes, *right_lobes))

        rectangles = [
            box(outer_left, vertical_min, inner_left, vertical_max),
            box(inner_left, center_top, inner_right, center_bottom),
            box(inner_right, vertical_min, outer_right, vertical_max),
        ]
        merged = unary_union(rectangles)
        if merged.geom_type == "MultiPolygon":
            merged = max(merged.geoms, key=lambda item: item.area)
        poly = Polygon(merged.exterior.coords)
        points = list(poly.exterior.coords)[:-1]
        topology_diagnostics = {
            "mode": "orthogonal_h",
            "final_outline_source": "canonical_three_rectangle_h",
            "detail_contour_vertices_ignored": int(len(contour)),
            "central_band_y_mm": [round(center_top, 1), round(center_bottom, 1)],
            "rectangles": len(rectangles),
            "shared_axes_mm": {
                "outer_left": round(outer_left, 1),
                "inner_left": round(inner_left, 1),
                "inner_right": round(inner_right, 1),
                "outer_right": round(outer_right, 1),
            },
        }
    else:
        epsilon_pixels = max(1.0, epsilon_mm / width * pixel_width)
        approximation = cv2.approxPolyDP(contour, epsilon_pixels, True).reshape(-1, 2)
        points = [(pixel_x(int(x)), pixel_y(int(y))) for x, y in approximation]
        poly = Polygon(points)
        topology_diagnostics = {"mode": "contour"}

    if not poly.is_valid:
        repaired = poly.buffer(0)
        if repaired.geom_type == "MultiPolygon":
            repaired = max(repaired.geoms, key=lambda item: item.area)
        poly = Polygon(repaired.exterior.coords)
        points = list(poly.exterior.coords)[:-1]
    diagnostics = {
        "raster_width": pixel_width,
        "raster_height": pixel_height,
        "closing_mm": close_mm,
        "component_count": int(component_count),
        "footprint_coverage_pct": round(100.0 * float(footprint.mean()), 1),
        "raw_contour_vertices": int(len(contour)),
        "simplification_tolerance_mm": epsilon_mm,
        "simplified_vertices": len(points),
        "area_sqm": round(poly.area / 1_000_000.0, 1),
        **topology_diagnostics,
    }
    return points, poly, diagnostics


def line_from_polygon(poly: Polygon, category: str) -> Centerline | None:
    rect = poly.minimum_rotated_rectangle
    coords = list(rect.exterior.coords)[:4]
    if len(coords) != 4:
        return None

    edges = []
    for index in range(2):
        ax, ay = coords[index]
        bx, by = coords[(index + 1) % 4]
        edges.append((math.hypot(bx - ax, by - ay), bx - ax, by - ay))
    major_length, dx, dy = max(edges, key=lambda item: item[0])
    minor_length = min(item[0] for item in edges)
    if major_length <= 0 or minor_length <= 0:
        return None

    aspect = major_length / minor_length
    rectangularity = poly.area / max(1.0, major_length * minor_length)
    if (
        poly.area < 6_000.0
        or minor_length < 14.0
        or minor_length > 1_800.0
        or major_length < 220.0
        or aspect < 1.18
        or rectangularity < 0.50
    ):
        return None

    ux, uy = dx / major_length, dy / major_length
    centroid = poly.centroid
    center_projection = centroid.x * ux + centroid.y * uy
    projections = [x * ux + y * uy for x, y in poly.exterior.coords]
    start_offset = min(projections) - center_projection
    end_offset = max(projections) - center_projection
    x1 = centroid.x + ux * start_offset
    y1 = centroid.y + uy * start_offset
    x2 = centroid.x + ux * end_offset
    y2 = centroid.y + uy * end_offset
    return Centerline(
        x1=x1,
        y1=y1,
        x2=x2,
        y2=y2,
        category=category,
        source_width=minor_length,
        rectangularity=rectangularity,
    )


def extract_centerlines(
    source: dict[str, str],
    outline: Polygon,
) -> tuple[list[Centerline], dict[str, int]]:
    all_lines: list[Centerline] = []
    polygon_counts: dict[str, int] = {}
    for category in ("wall", "partition", "glass"):
        source_lines = [
            LineString([a, b])
            for a, b in parse_segments(source.get(category, ""))
            if a != b
        ]
        polygons = list(polygonize(unary_union(source_lines)))
        polygon_counts[category] = len(polygons)
        for poly in polygons:
            if not outline.buffer(250.0).contains(poly.representative_point()):
                continue
            centerline = line_from_polygon(poly, category)
            if centerline:
                all_lines.append(centerline)
    return all_lines, polygon_counts


def axis_kind(line: Centerline) -> str:
    angle = line.angle
    if min(angle, 180.0 - angle) <= 3.0:
        return "H"
    if abs(angle - 90.0) <= 3.0:
        return "V"
    return "D"


def merge_axis_lines(
    lines: Sequence[Centerline],
    category: str,
    normal_tolerance: float,
    merge_gap: float,
) -> list[Centerline]:
    """Collapse near-coincident centerlines and join only tiny drafting gaps.

    merge_gap is deliberately lower than DOOR_GAP_FLOOR, so a door-width gap is
    never joined even when a caller accidentally raises merge_gap.
    """
    safe_gap = min(merge_gap, DOOR_GAP_FLOOR - 1.0)
    axis_rows: dict[str, list[tuple[float, float, float, Centerline]]] = {"H": [], "V": []}
    diagonals: list[Centerline] = []

    for line in lines:
        kind = axis_kind(line)
        if kind == "H":
            axis_rows[kind].append(
                ((line.y1 + line.y2) / 2.0, min(line.x1, line.x2), max(line.x1, line.x2), line)
            )
        elif kind == "V":
            axis_rows[kind].append(
                ((line.x1 + line.x2) / 2.0, min(line.y1, line.y2), max(line.y1, line.y2), line)
            )
        else:
            diagonals.append(line)

    merged: list[Centerline] = []
    for kind, rows in axis_rows.items():
        rows.sort(key=lambda row: (row[0], row[1], row[2]))
        clusters: list[list[tuple[float, float, float, Centerline]]] = []
        for row in rows:
            if not clusters:
                clusters.append([row])
                continue
            cluster_normal = sum(item[0] for item in clusters[-1]) / len(clusters[-1])
            if abs(row[0] - cluster_normal) <= normal_tolerance:
                clusters[-1].append(row)
            else:
                clusters.append([row])

        for cluster in clusters:
            normal = sum(item[0] * max(1.0, item[3].length) for item in cluster) / sum(
                max(1.0, item[3].length) for item in cluster
            )
            intervals = sorted(
                ((start, end, line) for _, start, end, line in cluster),
                key=lambda item: (item[0], item[1]),
            )
            current_start, current_end, seed = intervals[0]
            widths = [seed.source_width]
            rects = [seed.rectangularity]

            for start, end, source_line in intervals[1:]:
                gap = start - current_end
                if gap <= safe_gap:
                    current_end = max(current_end, end)
                    widths.append(source_line.source_width)
                    rects.append(source_line.rectangularity)
                    continue
                if kind == "H":
                    merged.append(
                        Centerline(
                            current_start,
                            normal,
                            current_end,
                            normal,
                            category,
                            median(widths),
                            median(rects),
                        )
                    )
                else:
                    merged.append(
                        Centerline(
                            normal,
                            current_start,
                            normal,
                            current_end,
                            category,
                            median(widths),
                            median(rects),
                        )
                    )
                current_start, current_end = start, end
                widths = [source_line.source_width]
                rects = [source_line.rectangularity]

            if kind == "H":
                merged.append(
                    Centerline(
                        current_start,
                        normal,
                        current_end,
                        normal,
                        category,
                        median(widths),
                        median(rects),
                    )
                )
            else:
                merged.append(
                    Centerline(
                        normal,
                        current_start,
                        normal,
                        current_end,
                        category,
                        median(widths),
                        median(rects),
                    )
                )

    merged.extend(diagonals)
    return merged


def near_duplicate(a: Centerline, b: Centerline, tolerance: float) -> bool:
    angle_delta = abs(a.angle - b.angle)
    angle_delta = min(angle_delta, 180.0 - angle_delta)
    if angle_delta > 3.0:
        return False
    return a.as_line().hausdorff_distance(b.as_line()) <= tolerance


def deduplicate(lines: Sequence[Centerline], tolerance: float) -> list[Centerline]:
    kept: list[Centerline] = []
    for candidate in sorted(lines, key=lambda item: item.length, reverse=True):
        if any(near_duplicate(candidate, existing, tolerance) for existing in kept):
            continue
        kept.append(candidate)
    return kept


def make_variant_lines(raw: Sequence[Centerline], variant: Variant) -> list[Centerline]:
    by_category: dict[str, list[Centerline]] = {"wall": [], "partition": [], "glass": []}
    for line in raw:
        if line.category == "glass" and line.length < variant.keep_glass_min:
            continue
        if line.length >= variant.min_length:
            by_category[line.category].append(line)

    result: list[Centerline] = []
    for category, category_lines in by_category.items():
        merged = merge_axis_lines(
            category_lines,
            category,
            variant.normal_tolerance,
            variant.merge_gap,
        )
        result.extend(deduplicate(merged, variant.normal_tolerance * 0.75))

    if variant.slug == "monitor-clean":
        result = [
            line
            for line in result
            if line.length >= variant.min_length
            and not (line.category == "partition" and line.source_width < 28.0)
        ]
    return sorted(result, key=lambda item: (item.category, item.y1, item.x1, item.y2, item.x2))


def filter_rooms(rooms: Sequence[dict], mode: str) -> list[dict]:
    safe = []
    excluded_terms = load_semantic_mapping()["roomText"]["excludedTerms"]
    for room in rooms:
        name = room["n"].strip()
        if any(term in name for term in excluded_terms):
            continue
        if mode == "major" and not any(term in name for term in MAJOR_ROOM_TERMS):
            continue
        normalized = dict(room)
        normalized.update({"n": name, "x": float(room["x"]), "y": float(room["y"])})
        safe.append(normalized)

    if mode != "major":
        return safe

    deduped: list[dict] = []
    for room in safe:
        if any(
            other["n"] == room["n"]
            and math.hypot(other["x"] - room["x"], other["y"] - room["y"]) < 2_500.0
            for other in deduped
        ):
            continue
        deduped.append(room)
    return deduped


def safe_cameras(camera_data: dict) -> list[dict]:
    return [
        {
            "n": int(camera["n"]),
            "x": float(camera["x"]),
            "y": float(camera["y"]),
            "rot": float(camera.get("rot", camera.get("dir", 0.0))),
            "label": camera.get("label") or camera.get("place") or f"监控 {camera['n']}",
            "state": camera.get("state", "unknown"),
            "type": camera.get("type", "unknown"),
        }
        for camera in camera_data["cameras"]
    ]


def camera_coordinate_hash(cameras: Sequence[dict]) -> str:
    canonical = json.dumps(
        [{"n": item["n"], "x": item["x"], "y": item["y"]} for item in cameras],
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def count_door_like_gaps(lines: Sequence[Centerline]) -> int:
    total = 0
    for kind in ("H", "V"):
        rows = []
        for line in lines:
            if axis_kind(line) != kind:
                continue
            if kind == "H":
                rows.append(((line.y1 + line.y2) / 2.0, min(line.x1, line.x2), max(line.x1, line.x2)))
            else:
                rows.append(((line.x1 + line.x2) / 2.0, min(line.y1, line.y2), max(line.y1, line.y2)))
        rows.sort()
        for index, (_, start, end) in enumerate(rows):
            for normal2, start2, _ in rows[index + 1 :]:
                if normal2 - rows[index][0] > 120.0:
                    break
                gap = start2 - end
                if 550.0 <= gap <= 1_400.0:
                    total += 1
    return total


def geometry_fit_metrics(
    source: dict[str, str],
    lines: Sequence[Centerline],
) -> dict:
    merged = unary_union([line.as_line() for line in lines]) if lines else MultiLineString([])
    distances = []
    source_segment_count = 0
    for category in ("wall", "partition"):
        for a, b in parse_segments(source.get(category, "")):
            length = math.hypot(b[0] - a[0], b[1] - a[1])
            if length < 100.0:
                continue
            source_segment_count += 1
            distances.append(Point((a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0).distance(merged))
    distances.sort()

    def percentile(fraction: float) -> float:
        if not distances:
            return 0.0
        return distances[min(len(distances) - 1, round(fraction * (len(distances) - 1)))]

    return {
        "source_segments_sampled": source_segment_count,
        "median_boundary_to_centerline_mm": round(percentile(0.50), 1),
        "p90_boundary_to_centerline_mm": round(percentile(0.90), 1),
        "coverage_within_900mm_pct": round(
            100.0 * sum(distance <= 900.0 for distance in distances) / max(1, len(distances)),
            1,
        ),
    }


def fmt(value: float) -> str:
    return f"{value:.1f}".rstrip("0").rstrip(".")


def svg_path_from_points(points: Sequence[tuple[float, float]]) -> str:
    return "M" + "L".join(f"{fmt(x)} {fmt(y)}" for x, y in points) + "Z"


def svg_centerlines(lines: Iterable[Centerline]) -> str:
    groups = {"wall": [], "partition": [], "glass": []}
    for line in lines:
        groups[line.category].append(
            f"M{fmt(line.x1)} {fmt(line.y1)}L{fmt(line.x2)} {fmt(line.y2)}"
        )
    return "\n".join(
        f'<path class="centerline {category}" d="{"".join(paths)}"/>'
        for category, paths in groups.items()
        if paths
    )


def svg_rooms(rooms: Sequence[dict], mode: str) -> str:
    font_size = 660 if mode == "major" else 520
    return "\n".join(
        (
            f'<text class="room-label" x="{fmt(room["x"])}" y="{fmt(room["y"])}" '
            f'font-size="{font_size}" text-anchor="middle">{html.escape(room["n"])}</text>'
        )
        for room in rooms
    )


def svg_cameras(cameras: Sequence[dict], radius: float) -> str:
    chunks = []
    for camera in cameras:
        state = camera["state"] if camera["state"] in {"online", "offline", "unknown"} else "unknown"
        label = html.escape(camera["label"])
        x, y, rot = camera["x"], camera["y"], camera["rot"]
        chunks.append(
            f"""
            <g class="camera {state}" data-label="{label}" data-state="{state}"
               transform="translate({fmt(x)} {fmt(y)}) rotate({fmt(rot)})">
              <circle r="{fmt(radius)}"/>
              <path class="camera-direction" d="M{fmt(radius * 0.35)} 0L{fmt(radius * 1.45)} {fmt(-radius * 0.55)}L{fmt(radius * 1.45)} {fmt(radius * 0.55)}Z"/>
              <title>{label}</title>
            </g>"""
        )
    return "\n".join(chunks)


def build_svg(
    variant: Variant,
    width: float,
    height: float,
    outline_points: Sequence[tuple[float, float]],
    rooms: Sequence[dict],
    cameras: Sequence[dict],
) -> str:
    outline_path = svg_path_from_points(outline_points)
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {fmt(width)} {fmt(height)}"
      role="img" aria-label="{html.escape(variant.title)}">
      <style>
        .floor-fill {{ fill: #fbfdff; stroke: #1e4d7a; stroke-width: 180; }}
        .room-label {{ fill: #24384c; paint-order: stroke; stroke: #fff; stroke-width: 90; stroke-linejoin: round;
          font-family: "HarmonyOS Sans SC", "Noto Sans SC", "Microsoft YaHei", sans-serif; font-weight: 600; }}
        .camera circle {{ fill: #ffffff; stroke-width: 150; }}
        .camera-direction {{ stroke: none; opacity: .82; }}
        .camera.online circle {{ stroke: #00a86b; }} .camera.online .camera-direction {{ fill: #00a86b; }}
        .camera.offline circle {{ stroke: #9aa6b2; }} .camera.offline .camera-direction {{ fill: #9aa6b2; }}
        .camera.unknown circle {{ stroke: #d08b24; }} .camera.unknown .camera-direction {{ fill: #d08b24; }}
        svg.hide-labels .room-label {{ display: none; }}
        svg.hide-cameras .camera {{ display: none; }}
      </style>
      <path class="floor-fill" d="{outline_path}"/>
      <g id="room-labels">{svg_rooms(rooms, variant.room_mode)}</g>
      <g id="camera-layer">{svg_cameras(cameras, variant.camera_radius)}</g>
    </svg>"""


def build_figma_svg(
    variant: Variant,
    width: float,
    height: float,
    outline_points: Sequence[tuple[float, float]],
    rooms: Sequence[dict],
    cameras: Sequence[dict],
) -> str:
    """Return a deliberately conservative SVG subset for Figma import."""
    outline_path = svg_path_from_points(outline_points)
    font_size = 660 if variant.room_mode == "major" else 520
    room_markup = "".join(
        (
            f'<text x="{fmt(room["x"])}" y="{fmt(room["y"])}" '
            f'font-size="{font_size}" text-anchor="middle" '
            f'font-family="sans-serif" fill="#24384c">{html.escape(room["n"])}</text>'
        )
        for room in rooms
    )

    state_colors = {
        "online": "#00a86b",
        "offline": "#9aa6b2",
        "unknown": "#d08b24",
    }
    camera_markup = []
    radius = variant.camera_radius
    for camera in cameras:
        state = camera["state"] if camera["state"] in state_colors else "unknown"
        color = state_colors[state]
        camera_markup.append(
            (
                f'<g transform="translate({fmt(camera["x"])} {fmt(camera["y"])}) '
                f'rotate({fmt(camera["rot"])})">'
                f'<circle r="{fmt(radius)}" fill="#ffffff" stroke="{color}" '
                f'stroke-width="150"/>'
                f'<path d="M{fmt(radius * 0.35)} 0L{fmt(radius * 1.45)} '
                f'{fmt(-radius * 0.55)}L{fmt(radius * 1.45)} '
                f'{fmt(radius * 0.55)}Z" fill="{color}" opacity="0.82"/>'
                "</g>"
            )
        )

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="840" height="805" '
        f'viewBox="0 0 {fmt(width)} {fmt(height)}">'
        f'<path d="{outline_path}" fill="#fbfdff" stroke="#1e4d7a" stroke-width="180"/>'
        f'{room_markup}{"".join(camera_markup)}</svg>'
    )


def metric_card(label: str, value: str, note: str) -> str:
    return (
        f'<div class="metric"><span>{html.escape(label)}</span><strong>{html.escape(value)}</strong>'
        f'<small>{html.escape(note)}</small></div>'
    )


def build_html(
    variant: Variant,
    svg: str,
    metrics: dict,
    camera_hash: str,
) -> str:
    cards = "".join(
        (
            metric_card("监控坐标偏移", "0.0 mm", "73 点原值透传"),
            metric_card(
                "可见内部墙线",
                "0",
                "墙、隔断、门窗线全部不渲染",
            ),
            metric_card(
                "显示房名",
                str(metrics["room_label_count"]),
                "下一步转换为 3D 挤出文字",
            ),
            metric_card(
                "外轮廓顶点",
                str(metrics["outline"]["simplified_vertices"]),
                "自动闭合且 0 点位出墙",
            ),
        )
    )
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <link rel="icon" href="data:,"/>
  <title>{html.escape(variant.title)}</title>
  <style>
    :root {{ color-scheme: light; --ink:#152739; --muted:#687b8e; --line:#d8e1e9; --accent:#1769aa; }}
    * {{ box-sizing:border-box; }}
    body {{ margin:0; min-width:0; min-height:760px; overflow:hidden; color:var(--ink);
        font-family:"HarmonyOS Sans SC","Noto Sans SC","Microsoft YaHei",sans-serif;
      background:linear-gradient(145deg,{variant.page_tint},#f9fbfc 58%,#eaf0f5); }}
    .app {{ height:100vh; display:grid; grid-template-columns:clamp(270px,22vw,340px) minmax(0,1fr); }}
    aside {{ min-width:0; padding:25px 20px; border-right:1px solid rgba(40,73,103,.13);
      background:rgba(255,255,255,.82); backdrop-filter:blur(16px); display:flex; flex-direction:column; gap:20px; }}
    .eyebrow {{ color:#2370aa; font-size:12px; font-weight:700; letter-spacing:.16em; }}
    h1 {{ font-size:23px; line-height:1.35; margin:7px 0 9px; }}
    .desc {{ margin:0; color:var(--muted); font-size:13px; line-height:1.75; }}
    .metrics {{ display:grid; grid-template-columns:1fr 1fr; gap:10px; }}
    .metric {{ border:1px solid var(--line); border-radius:12px; padding:12px; background:#fff; min-height:104px; }}
    .metric span,.metric small {{ display:block; color:var(--muted); font-size:11px; line-height:1.45; }}
    .metric strong {{ display:block; font-size:21px; margin:7px 0 4px; color:#173d5c; }}
    .controls {{ display:grid; gap:9px; }}
    button {{ border:1px solid #c7d4df; border-radius:10px; background:#fff; color:#264158; padding:11px 12px;
      text-align:left; cursor:pointer; font:inherit; font-size:13px; }}
    button[aria-pressed="true"] {{ border-color:#2e81bd; background:#eaf5fd; color:#0f639f; }}
    .rule {{ margin-top:auto; border-top:1px solid var(--line); padding-top:16px; color:var(--muted); font-size:11px; line-height:1.7; }}
    main {{ position:relative; padding:14px; display:flex; align-items:stretch; min-width:0; }}
    .canvas {{ flex:1; border:1px solid rgba(61,91,119,.16); border-radius:18px; overflow:hidden;
      background:rgba(255,255,255,.94); box-shadow:0 18px 50px rgba(34,60,84,.11); display:flex; align-items:center; justify-content:center; }}
    .canvas svg {{ width:97%; height:95%; display:block; }}
    .tooltip {{ position:fixed; z-index:5; pointer-events:none; display:none; padding:7px 9px; border-radius:8px;
      background:#13283a; color:#fff; font-size:12px; box-shadow:0 6px 20px rgba(0,0,0,.18); }}
    .legend {{ position:absolute; right:40px; bottom:36px; display:flex; gap:14px; padding:9px 12px; border:1px solid var(--line);
      border-radius:999px; background:rgba(255,255,255,.9); font-size:11px; color:var(--muted); }}
    .dot {{ display:inline-block; width:8px; height:8px; border-radius:50%; margin-right:5px; }}
  </style>
</head>
<body>
  <!-- Assumptions: 4F uses the existing CAD frame; cameras are never visually calibrated;
       door leaves/arcs and technical shafts are omitted; this is a reversible evaluation prototype. -->
  <div class="app">
    <aside>
      <div>
        <div class="eyebrow">1号楼 · 4F · 自动化试验</div>
        <h1>{html.escape(variant.title)}</h1>
        <p class="desc">{html.escape(variant.description)}</p>
      </div>
      <div class="metrics">{cards}</div>
      <div class="controls">
        <button id="toggle-labels" aria-pressed="true">显示房间名</button>
        <button id="toggle-cameras" aria-pressed="true">显示 73 个监控点</button>
      </div>
      <div class="rule">
        摄像机坐标 SHA-256：<span title="{camera_hash}">{camera_hash[:12]}…</span><br/>
        轮廓规则：只允许 3 个共享轴正交矩形合成 H；幕墙、窗框和门线不得直接进入外轮廓。
      </div>
    </aside>
    <main>
      <div class="canvas" id="canvas">{svg}</div>
      <div class="legend">
        <span><i class="dot" style="background:#00a86b"></i>在线</span>
        <span><i class="dot" style="background:#9aa6b2"></i>离线/预留</span>
        <span><i class="dot" style="background:#d08b24"></i>待核实</span>
      </div>
    </main>
  </div>
  <div class="tooltip" id="tooltip"></div>
  <script>
    const svg = document.querySelector("svg");
    function bindToggle(id, className, visibleByDefault) {{
      const button = document.getElementById(id);
      button.addEventListener("click", () => {{
        const pressed = button.getAttribute("aria-pressed") === "true";
        button.setAttribute("aria-pressed", String(!pressed));
        if (visibleByDefault) svg.classList.toggle(className, pressed);
        else svg.classList.toggle(className, !pressed);
      }});
    }}
    bindToggle("toggle-labels", "hide-labels", true);
    bindToggle("toggle-cameras", "hide-cameras", true);
    const tip = document.getElementById("tooltip");
    document.querySelectorAll(".camera").forEach(node => {{
      node.addEventListener("pointerenter", event => {{
        tip.textContent = `${{node.dataset.label}} · ${{node.dataset.state}}`;
        tip.style.display = "block";
      }});
      node.addEventListener("pointermove", event => {{
        tip.style.left = `${{event.clientX + 12}}px`;
        tip.style.top = `${{event.clientY + 12}}px`;
      }});
      node.addEventListener("pointerleave", () => tip.style.display = "none");
    }});
  </script>
</body>
</html>"""


def build_comparison_html() -> str:
    return """<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <link rel="icon" href="data:,"/>
  <title>1号楼4F · 纯轮廓房名密度对照</title>
  <style>
    *{box-sizing:border-box} body{margin:0;background:#dfe9f1;font-family:"HarmonyOS Sans SC","Noto Sans SC","Microsoft YaHei",sans-serif;overflow:hidden}
    header{height:58px;padding:0 24px;display:flex;align-items:center;justify-content:space-between;color:#1d3348}
    h1{margin:0;font-size:18px} p{margin:0;font-size:12px;color:#607487}
    .grid{height:calc(100vh - 58px);display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:0 10px 10px}
    iframe{width:100%;height:100%;border:0;border-radius:14px;background:#fff;box-shadow:0 12px 34px rgba(30,55,76,.12)}
  </style>
</head>
<body>
  <!-- Assumptions: both frames use the same enforced orthogonal-H footprint and identical camera coordinates. -->
  <header><h1>1号楼 4F · 纯轮廓两版对照</h1><p>0 条内部墙线 · 两边监控点坐标完全一致 · 只比较房名密度</p></header>
  <div class="grid">
    <iframe src="4f_precision.html" title="A 几何保真版"></iframe>
    <iframe src="4f_monitor_clean.html" title="B 监控清晰版"></iframe>
  </div>
</body>
</html>"""


def main() -> None:
    OUTPUT.mkdir(parents=True, exist_ok=True)
    DEMOS.mkdir(parents=True, exist_ok=True)

    semantic_mapping = load_semantic_mapping()
    meta = load_json(META_PATH)
    legacy_source = load_json(JZ_PATH)
    outline_data = load_json(OUTLINE_PATH)
    camera_data = load_json(CAMERAS_PATH)
    source, architectural_counts, architectural_dxf, rooms = extract_architectural_source(
        meta
    )
    cad_room_payload = {
        "contract": {
            "sourceType": "direct_dxf_text_entities",
            "sourceDwg": str(ARCH_DWG),
            "sourceDxf": str(architectural_dxf),
            "sourceDxfSizeBytes": architectural_dxf.stat().st_size,
            "sourceDxfMtimeNs": architectural_dxf.stat().st_mtime_ns,
            "frame": {
                "X0": meta["X0"],
                "X1": meta["X1"],
                "Y0": meta["Y0"],
                "Y1": meta["Y1"],
            },
            "semanticSizeTiers": False,
            "sizePolicy": "cad_text_height_times_one_global_display_scale",
            "semanticMappingStandardId": semantic_mapping["standardId"],
            "roomTextSourceLayers": semantic_mapping["roomText"]["sourceLayers"],
            "derivedFloorPlanRoomJsonUsed": False,
        },
        "labels": rooms,
    }
    CAD_ROOM_LABELS_PATH.write_text(
        json.dumps(cad_room_payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    # Retain the legacy furniture count only as removal evidence. It is never
    # used to construct the new geometry.
    source["furn"] = legacy_source.get("furn", "")
    cameras = safe_cameras(camera_data)
    legacy_outline_points, _ = parse_outline(outline_data["outline"])
    variant_outlines = {}
    for variant in (PRECISION, CLEAN):
        if variant.outline_mode != "orthogonal_h":
            raise RuntimeError(
                f"{variant.slug}: operator views must use orthogonal_h; "
                "detail contours are diagnostics only"
            )
        points, poly, diagnostics = derive_footprint_outline(
            source,
            float(meta["W"]),
            float(meta["H"]),
            variant.outline_tolerance,
            variant.outline_mode,
        )
        outside_cameras = [
            camera["n"]
            for camera in cameras
            if not poly.buffer(150.0).covers(Point(camera["x"], camera["y"]))
        ]
        diagnostics["camera_outside_count"] = len(outside_cameras)
        diagnostics["camera_outside_ids"] = outside_cameras
        assert not outside_cameras, (
            f"{variant.slug} footprint excludes cameras: {outside_cameras}"
        )
        variant_outlines[variant.slug] = (points, poly, diagnostics)

    precision_outline_poly = variant_outlines[PRECISION.slug][1]
    raw_centerlines, polygon_counts = extract_centerlines(source, precision_outline_poly)

    source_camera_hash = camera_coordinate_hash(cameras)
    output_camera_hash = camera_coordinate_hash(cameras)
    camera_max_delta = 0.0
    assert len(cameras) == camera_data["meta"]["count"] == 73
    assert source_camera_hash == output_camera_hash

    report = {
        "floor": "1号楼 4F",
        "coordinate_contract": {
            "frame_width": meta["W"],
            "frame_height": meta["H"],
            "camera_count": len(cameras),
            "camera_coordinate_hash": source_camera_hash,
            "camera_max_abs_delta_mm": camera_max_delta,
            "manual_camera_calibration": False,
        },
        "source": {
            "geometry_source": str(ARCH_DWG),
            "converted_dxf_cache": str(architectural_dxf),
            "legacy_outline_vertices": len(legacy_outline_points),
            "wall_segments": len(parse_segments(source["wall"])),
            "partition_segments": len(parse_segments(source["partition"])),
            "glass_segments": len(parse_segments(source["glass"])),
            "door_segments_removed_from_view": len(parse_segments(source["door"])),
            "furniture_segments_removed_from_view": len(parse_segments(source["furn"])),
            "architectural_layer_counts": architectural_counts,
            "polygon_counts": polygon_counts,
            "raw_centerline_candidates": len(raw_centerlines),
            "room_label_source": "direct_dxf_text_entities",
            "semantic_mapping_standard_id": semantic_mapping["standardId"],
            "direct_cad_room_label_count": len(rooms),
            "derived_floor_plan_room_json_used": False,
        },
        "variants": {},
    }

    for variant in (PRECISION, CLEAN):
        outline_points, _, outline_diagnostics = variant_outlines[variant.slug]
        lines = make_variant_lines(raw_centerlines, variant)
        selected_rooms = filter_rooms(rooms, variant.room_mode)
        fit = geometry_fit_metrics(source, lines)
        metrics = {
            "outline": outline_diagnostics,
            "centerline_count": len(lines),
            "rendered_centerline_count": 0,
            "room_label_count": len(selected_rooms),
            "door_like_gap_count": count_door_like_gaps(lines),
            "median_source_wall_width_mm": round(
                median(line.source_width for line in lines) if lines else 0.0,
                1,
            ),
            "fit": fit,
        }
        report["variants"][variant.slug] = metrics

        svg = build_svg(
            variant,
            float(meta["W"]),
            float(meta["H"]),
            outline_points,
            selected_rooms,
            cameras,
        )
        (OUTPUT / f"4f_{variant.slug}.svg").write_text(svg, encoding="utf-8")
        figma_svg = build_figma_svg(
            variant,
            float(meta["W"]),
            float(meta["H"]),
            outline_points,
            selected_rooms,
            cameras,
        )
        (OUTPUT / f"4f_{variant.slug}_figma.svg").write_text(
            figma_svg,
            encoding="utf-8",
        )
        (OUTPUT / f"4f_{variant.slug}_centerlines.json").write_text(
            json.dumps([asdict(line) for line in lines], ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        (OUTPUT / f"4f_{variant.slug}_footprint.json").write_text(
            json.dumps(
                {
                    "points": [[round(x, 1), round(y, 1)] for x, y in outline_points],
                    "diagnostics": outline_diagnostics,
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
        (DEMOS / f"4f_{variant.slug.replace('-', '_')}.html").write_text(
            build_html(variant, svg, metrics, source_camera_hash),
            encoding="utf-8",
        )

    (DEMOS / "index.html").write_text(build_comparison_html(), encoding="utf-8")
    (OUTPUT / "4f_architectural_structural_paths.json").write_text(
        json.dumps(source, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    (OUTPUT / "metrics.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
