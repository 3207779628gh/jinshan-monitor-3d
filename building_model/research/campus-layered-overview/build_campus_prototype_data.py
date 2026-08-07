"""从只读 CAD 缓存生成园区分层 3D 抛弃式原型数据。

这不是正式解析器。它只完成两个有界任务：
1. 从室外总图的“建筑轮廓线”图层闭合提取园区楼栋外轮廓；
2. 从地下安防图的 B2/B3/B4 独立底图块提取或推导园区级包络。

原始 DWG、转换后的 DXF 世界坐标和展示坐标全部分开保存。展示坐标只做统一
原点和平面方向变换，不允许手工移动单栋楼或摄像机。
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from collections import Counter
from pathlib import Path
from typing import Iterable

import ezdxf
import openpyxl
from shapely.geometry import LineString, Polygon
from shapely.ops import polygonize, unary_union


TASK_DIR = Path(__file__).resolve().parent
CACHE_DIR = TASK_DIR / "source-cache" / "dxf"
DATA_DIR = TASK_DIR / "data"
QA_DIR = TASK_DIR / "qa"
SOURCE_ROOT = Path(r"C:\Users\32077\Desktop\楼栋文件包")

OUTDOOR_LAYER = "00-02\uff08\u5efa\u7b51\u8f6e\u5ed3\u7ebf\uff09"
OUTDOOR_BLOCK = "01\u5e95\u56fe"
OUTDOOR_CAMERA_DATA = TASK_DIR.parents[1] / "zip" / "outdoor_cam_symbols.json"
OUTDOOR_CAMERA_AUDIT = TASK_DIR.parents[1] / "_rebridge_outdoor_dryrun.json"
CAMERA_LEDGER = Path(
    "C:/Users/32077/Documents/\u6b66\u6c49\u91d1\u5c71\u8f6f\u4ef6\u56ed\u76d1\u63a7\u4fe1\u606f\u8868202501-V1.xlsx"
)
P1_SCENE_DIR = TASK_DIR.parent / "multi-building-authority-rebuild" / "output"

DETAIL_LAYER_POLICIES = {
    "roads": {
        "layers": ["00-04A（道路花池边界主线）", "道路"],
        "method": "6-esd 道路/花池主边界线",
    },
    "parking": {
        "layers": ["00-03B（景观设计次线）"],
        "method": "6-esd 景观次线中 2—7m 的停车分格候选线",
        "min_length_mm": 2_000.0,
        "max_length_mm": 7_000.0,
    },
    "greenery": {
        "layers": ["00-10（草地）"],
        "method": "6-esd 草地边界线",
    },
    "paving": {
        "layers": ["00-06A（铺装）", "00-04（铺装分割线）"],
        "method": "6-esd 铺装边界与分割线",
    },
    "entrances": {
        "layers": ["00-00-Sheltered line（消防通道线）", "00-00-line（消防登高面）"],
        "method": "6-esd 消防通道与登高面接入边界，作为出入口/通行证据层",
    },
}
UNDERGROUND_BLOCKS = {
    "B2": "\u5730\u4e0b\u5ba4B2\u5e95\u56fe",
    "B3": "\u5730\u4e0b\u5ba4B3\u5e95\u56fe",
    "B4": "\u5730\u4e0b\u5ba4B4\u5e95\u56fe",
}

TARGET_BUILDINGS = {
    "B1": {
        "name": "1号楼",
        "use": "办公",
        "floors": 5,
        "source_key": "T1_4F",
        "status": "已完成楼栋外观；1F/4F/5F可进入",
    },
    "B2": {
        "name": "2号楼",
        "use": "酒店",
        "floors": 6,
        "source_key": "T4_1F",
        "status": "园区外观样板",
    },
    "B5": {
        "name": "5号楼",
        "use": "办公",
        "floors": 5,
        "source_key": "P1_1F",
        "status": "园区外观样板",
    },
    "B8": {
        "name": "8号楼",
        "use": "公寓酒店",
        "floors": 15,
        "source_key": "T6_1F",
        "status": "园区外观样板",
    },
    "B9": {
        "name": "9号楼",
        "use": "食堂",
        "floors": 4,
        "source_key": "T3_SECURITY",
        "status": "安防图草模，待建筑图复核",
    },
}

MM2_PER_M2 = 1_000_000

T1_FLOORS = [
    {
        "id": "F1",
        "label": "1F",
        "availability": "ready",
        "scene_source": "../../t1-multifloor-authority-rebuild/output/T1_1F_scene.json",
        "scene_schema": "t1-multifloor-authority-scene/v1",
    },
    {
        "id": "F2_PENDING",
        "label": "2F",
        "availability": "pending",
        "status_text": "敬请期待",
    },
    {
        "id": "F3_PENDING",
        "label": "3F",
        "availability": "pending",
        "status_text": "敬请期待",
    },
    {
        "id": "F4",
        "label": "4F",
        "availability": "ready",
        "scene_source": "../../4f-authority-rebuild/output/authority_4f_scene.json",
        "scene_schema": "authority-4f-scene/v3",
    },
    {
        "id": "F5",
        "label": "5F",
        "availability": "ready",
        "scene_source": "../../t1-multifloor-authority-rebuild/output/T1_5F_scene.json",
        "scene_schema": "t1-multifloor-authority-scene/v1",
    },
]


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def polygon_points_m(poly: Polygon) -> list[list[float]]:
    return [[round(x / 1000.0, 4), round(y / 1000.0, 4)] for x, y in list(poly.exterior.coords)[:-1]]


def close_points(points: list[tuple[float, float]], closed: bool) -> list[tuple[float, float]]:
    if closed and points and points[0] != points[-1]:
        return [*points, points[0]]
    return points


def entity_line(e, matrix=None) -> LineString | None:
    points: list[tuple[float, float]] = []
    if e.dxftype() == "LINE":
        points = [(float(e.dxf.start.x), float(e.dxf.start.y)), (float(e.dxf.end.x), float(e.dxf.end.y))]
    elif e.dxftype() == "LWPOLYLINE":
        points = [(float(point[0]), float(point[1])) for point in e.get_points("xy")]
        points = close_points(points, bool(e.closed))
    elif e.dxftype() == "POLYLINE":
        points = [(float(v.dxf.location.x), float(v.dxf.location.y)) for v in e.vertices]
        points = close_points(points, bool(e.is_closed))
    if len(set(points)) < 2:
        return None
    if matrix is not None:
        transformed = []
        for x, y in points:
            point = matrix.transform((x, y, 0))
            transformed.append((float(point.x), float(point.y)))
        points = transformed
    return LineString(points)


def extract_outdoor_polygons(dxf_path: Path) -> list[Polygon]:
    doc = ezdxf.readfile(dxf_path)
    block = doc.blocks.get(OUTDOOR_BLOCK)
    lines = []
    for entity in block:
        if entity.dxf.layer != OUTDOOR_LAYER:
            continue
        line = entity_line(entity)
        if line is not None:
            lines.append(line)
    polygons = [
        poly
        for poly in polygonize(unary_union(lines))
        if poly.area >= 1_000 * MM2_PER_M2
    ]
    return sorted(polygons, key=lambda item: item.area, reverse=True)


def map_building_roles(polygons: list[Polygon]) -> tuple[dict[str, Polygon], Polygon]:
    """用 CAD 总图的空间拓扑映射楼号，不修改任何几何坐标。

    上排按 x 从左到右为 8、9、1；下排按 x 从左到右为 5、3、2。
    这是既有总图/旧园区语义的楼号映射，不是几何手工校准。
    """

    if len(polygons) != 6:
        raise AssertionError(f"预期 6 个主要园区轮廓，实际 {len(polygons)}")
    centers_y = sorted(poly.centroid.y for poly in polygons)
    split_y = (centers_y[2] + centers_y[3]) / 2.0
    upper = sorted((poly for poly in polygons if poly.centroid.y > split_y), key=lambda p: p.centroid.x)
    lower = sorted((poly for poly in polygons if poly.centroid.y <= split_y), key=lambda p: p.centroid.x)
    if len(upper) != 3 or len(lower) != 3:
        raise AssertionError("园区轮廓未形成稳定的上三栋/下三栋拓扑")
    mapped = {
        "B8": upper[0],
        "B9": upper[1],
        "B1": upper[2],
        "B5": lower[0],
        "B2": lower[2],
    }
    excluded_b3 = lower[1]
    return mapped, excluded_b3


def direct_closed_polygons(block, matrix) -> list[Polygon]:
    candidates = []
    for entity in block:
        if entity.dxftype() not in {"LWPOLYLINE", "POLYLINE"}:
            continue
        closed = bool(entity.closed) if entity.dxftype() == "LWPOLYLINE" else bool(entity.is_closed)
        if not closed:
            continue
        line = entity_line(entity, matrix)
        if line is None:
            continue
        points = list(line.coords)
        if len(points) < 4:
            continue
        poly = Polygon(points)
        if poly.is_valid and poly.area >= 5_000 * MM2_PER_M2:
            candidates.append(poly)
    return sorted(candidates, key=lambda item: item.area, reverse=True)


def wall_lines(block, matrix) -> list[LineString]:
    lines = []
    for entity in block:
        if "WALL" not in entity.dxf.layer.upper():
            continue
        line = entity_line(entity, matrix)
        if line is not None:
            lines.append(line)
    return lines


def extract_underground(dxf_path: Path) -> dict[str, dict]:
    doc = ezdxf.readfile(dxf_path)
    insert_by_name = {
        entity.dxf.name: entity
        for entity in doc.modelspace().query("INSERT")
        if entity.dxf.name in UNDERGROUND_BLOCKS.values()
    }
    result = {}
    for floor_id, block_name in UNDERGROUND_BLOCKS.items():
        insert = insert_by_name.get(block_name)
        if insert is None:
            raise AssertionError(f"缺少地下底图块：{floor_id}")
        block = doc.blocks.get(block_name)
        matrix = insert.matrix44()
        direct = direct_closed_polygons(block, matrix)
        walls = wall_lines(block, matrix)
        wall_polygons = sorted(polygonize(unary_union(walls)), key=lambda item: item.area, reverse=True)
        large_wall_polygons = [
            poly for poly in wall_polygons if poly.area >= 5_000 * MM2_PER_M2
        ]

        if direct:
            chosen = direct[0]
            mode = "closed-polyline"
            confidence = "review"
        elif large_wall_polygons:
            chosen = large_wall_polygons[0]
            mode = "wall-polygon-envelope"
            confidence = "review"
        else:
            if not walls:
                raise AssertionError(f"{floor_id} 没有可用墙线")
            bounds = unary_union(walls).bounds
            chosen = Polygon(
                [
                    (bounds[0], bounds[1]),
                    (bounds[2], bounds[1]),
                    (bounds[2], bounds[3]),
                    (bounds[0], bounds[3]),
                ]
            )
            mode = "wall-line-bbox"
            confidence = "draft"

        result[floor_id] = {
            "id": floor_id,
            "name": f"地下 {floor_id}",
            "raw_polygon_m": polygon_points_m(chosen),
            "raw_area_m2": round(chosen.area / 1_000_000.0, 2),
            "raw_bounds_m": [round(value / 1000.0, 3) for value in chosen.bounds],
            "geometry_mode": mode,
            "confidence": confidence,
            "source_block": block_name,
            "source_layer_policy": "闭合多段线优先；否则 WALL 线多边形；仍不闭合时使用 WALL 线包围盒",
            "registration_mode": "display-center-alignment-unverified",
            "registration_verified": False,
            "registration_basis": "none",
            "raw_coordinates_preserved": True,
            "scene_coordinates_are_display_only": True,
            "draft": confidence == "draft",
        }
    return result


def normalized_points(
    raw_points_m: Iterable[Iterable[float]],
    origin_x_m: float,
    origin_y_m: float,
) -> list[list[float]]:
    # Three.js 平面使用 X/Z；CAD Y 越大显示越靠页面上方，因此 Z 取反。
    return [
        [round(float(x) - origin_x_m, 4), round(-(float(y) - origin_y_m), 4)]
        for x, y in raw_points_m
    ]


def entity_segments(entity) -> list[tuple[tuple[float, float], tuple[float, float]]]:
    """把可追溯的直线/多段线实体拆成原始 CAD 线段；不做补线。"""

    points: list[tuple[float, float]] = []
    if entity.dxftype() == "LINE":
        points = [
            (float(entity.dxf.start.x), float(entity.dxf.start.y)),
            (float(entity.dxf.end.x), float(entity.dxf.end.y)),
        ]
    elif entity.dxftype() == "LWPOLYLINE":
        points = [(float(point[0]), float(point[1])) for point in entity.get_points("xy")]
        points = close_points(points, bool(entity.closed))
    elif entity.dxftype() == "POLYLINE":
        points = [
            (float(vertex.dxf.location.x), float(vertex.dxf.location.y))
            for vertex in entity.vertices
        ]
        points = close_points(points, bool(entity.is_closed))
    elif entity.dxftype() in {"ARC", "CIRCLE", "ELLIPSE", "SPLINE"}:
        try:
            points = [
                (float(point.x), float(point.y))
                for point in entity.flattening(50.0)
            ]
        except (AttributeError, TypeError, ValueError):
            points = []
    return [
        (start, end)
        for start, end in zip(points, points[1:])
        if start != end
    ]


def expanded_layer_entities(block, source_layers: set[str]):
    """展开目标图层上的块引用；块内 0/ByBlock 几何继承父块的语义图层。"""

    def expand(entity):
        if entity.dxftype() != "INSERT":
            yield entity
            return
        try:
            for child in entity.virtual_entities():
                yield from expand(child)
        except (AttributeError, TypeError, ValueError):
            return

    for entity in block:
        if entity.dxf.layer not in source_layers:
            continue
        yield from expand(entity)


def extract_site_details(
    dxf_path: Path,
    origin_x_m: float,
    origin_y_m: float,
    campus_bounds_mm: tuple[float, float, float, float],
) -> dict:
    """从 6-esd 的权威底图块提取园区细节线，保持同一 CAD 坐标系。"""

    doc = ezdxf.readfile(dxf_path)
    block = doc.blocks.get(OUTDOOR_BLOCK)
    margin = 35_000.0
    min_x, min_y, max_x, max_y = campus_bounds_mm
    clip = (min_x - margin, min_y - margin, max_x + margin, max_y + margin)
    groups = []
    for role, policy in DETAIL_LAYER_POLICIES.items():
        accepted = []
        source_layers = set(policy["layers"])
        for entity in expanded_layer_entities(block, source_layers):
            for start, end in entity_segments(entity):
                seg_min_x = min(start[0], end[0])
                seg_max_x = max(start[0], end[0])
                seg_min_y = min(start[1], end[1])
                seg_max_y = max(start[1], end[1])
                if seg_max_x < clip[0] or seg_min_x > clip[2] or seg_max_y < clip[1] or seg_min_y > clip[3]:
                    continue
                length = math.hypot(end[0] - start[0], end[1] - start[1])
                if length < policy.get("min_length_mm", 0.0):
                    continue
                if length > policy.get("max_length_mm", float("inf")):
                    continue
                scene_points = normalized_points(
                    [[start[0] / 1000.0, start[1] / 1000.0], [end[0] / 1000.0, end[1] / 1000.0]],
                    origin_x_m,
                    origin_y_m,
                )
                accepted.append(scene_points)
        groups.append(
            {
                "role": role,
                "source_layers": policy["layers"],
                "method": policy["method"],
                "geometry_count": len(accepted),
                "lines_scene_m": accepted,
                "raw_coordinates_preserved": True,
            }
        )
    return {
        "source_key": "OUTDOOR_PARKING",
        "source_block": OUTDOOR_BLOCK,
        "manual_geometry_offset_m": [0.0, 0.0],
        "lod_policy": "远景低透明度；近景显示全部已提取线段；数据不因 LOD 删除",
        "line_groups": groups,
    }


def p1_floor_dimensions() -> dict[str, tuple[float, float]]:
    dimensions = {}
    for floor in ("1F", "2F", "3F", "4F", "5F"):
        scene = json.loads((P1_SCENE_DIR / f"B5_P1_{floor}_scene.json").read_text(encoding="utf-8"))
        points = scene["footprint"]["points"]
        xs = [float(point["x_mm"]) for point in points]
        ys = [float(point["y_mm"]) for point in points]
        dimensions[floor] = (max(xs) - min(xs), max(ys) - min(ys))
    return dimensions


def b5_floor_groups(
    campus_polygon: Polygon,
    origin_x_m: float,
    origin_y_m: float,
) -> list[dict]:
    """把 P1 各层权威包络按比例自动配准到 6-esd 的 5号楼园区锚点。"""

    dims = p1_floor_dimensions()
    reference_width, reference_depth = dims["1F"]
    bounds = campus_polygon.bounds
    campus_width = (bounds[2] - bounds[0]) / 1000.0
    campus_depth = (bounds[3] - bounds[1]) / 1000.0
    center_x = campus_polygon.centroid.x / 1000.0
    center_y = campus_polygon.centroid.y / 1000.0
    specs = [
        ("1F", ["1F"], 0.0, 3.4),
        ("2F", ["2F"], 3.4, 3.4),
        ("3F", ["3F"], 6.8, 3.4),
        ("4F-5F", ["4F", "5F"], 10.2, 6.8),
    ]
    groups = []
    for group_id, floors, base_y, height in specs:
        widths = [dims[floor][0] for floor in floors]
        depths = [dims[floor][1] for floor in floors]
        width = campus_width * min(sum(widths) / len(widths) / reference_width, 1.0)
        depth = campus_depth * min(sum(depths) / len(depths) / reference_depth, 1.0)
        raw = [
            [center_x - width / 2, center_y - depth / 2],
            [center_x + width / 2, center_y - depth / 2],
            [center_x + width / 2, center_y + depth / 2],
            [center_x - width / 2, center_y + depth / 2],
        ]
        groups.append(
            {
                "id": group_id,
                "floors": floors,
                "base_y_m": base_y,
                "height_m": height,
                "raw_polygon_m": [[round(x, 4), round(y, 4)] for x, y in raw],
                "scene_polygon_m": normalized_points(raw, origin_x_m, origin_y_m),
                "source_scenes": [f"B5_P1_{floor}_scene.json" for floor in floors],
                "registration": "P1 envelope ratio -> 6-esd B5 centroid/bounds",
                "manual_registration": False,
            }
        )
    return groups


def clean_mtext(value: str) -> str:
    return re.sub(r"\\[^;{}]*;|[{}]", "", value or "").strip()


def build_outdoor_camera_contract(origin_x_m: float, origin_y_m: float) -> dict:
    """台账定身份、安防 CAD 定坐标和旋转；两者缺一则不伪造可点击点位。"""

    camera_data = json.loads(OUTDOOR_CAMERA_DATA.read_text(encoding="utf-8"))
    audit = json.loads(OUTDOOR_CAMERA_AUDIT.read_text(encoding="utf-8"))
    workbook = openpyxl.load_workbook(CAMERA_LEDGER, read_only=True, data_only=True)
    sheet = workbook["室外"]
    rows = list(sheet.iter_rows(values_only=True))
    headers = [str(value or "").strip() for value in rows[1]]
    ledger = []
    for values in rows[2:]:
        if not any(value not in (None, "") for value in values):
            continue
        row = {headers[index]: values[index] for index in range(min(len(headers), len(values)))}
        place = str(row.get("位置标签") or "").strip()
        weak = str(row.get("弱电编号") or "").strip()
        ledger.append(
            {
                "place": place,
                "weak_id": weak,
                "display_label": weak or place,
                "display_label_source": "ledger.weak_id" if weak else "ledger.location_fallback",
                "gb": str(row.get("国标编码") or "").strip(),
            }
        )
    ledger_by_label = {item["weak_id"]: item for item in ledger if item["weak_id"]}
    fallback_by_suffix = {
        match.group(1): item
        for item in ledger
        if not item["weak_id"]
        and (match := re.search(r"(QJ-\d+)$", item["place"], re.IGNORECASE))
    }
    positioned = []
    positioned_labels = set()
    frame = camera_data["meta"]["frame"]
    y_top = frame["Y1"] + frame["H"]
    for item in camera_data["cameras"]:
        official = ledger_by_label.get(item["label"])
        if official is None:
            match = re.search(r"(QJ-\d+)$", item["label"], re.IGNORECASE)
            official = fallback_by_suffix.get(match.group(1)) if match else None
        if official is None:
            continue
        raw_x_mm = frame["X0"] + float(item["x"])
        raw_y_mm = y_top - float(item["y"])
        scene_point = normalized_points(
            [[raw_x_mm / 1000.0, raw_y_mm / 1000.0]],
            origin_x_m,
            origin_y_m,
        )[0]
        positioned.append(
            {
                **official,
                "type": item.get("type", "camera"),
                "rotation_deg": float(item.get("rot", 0.0)),
                "raw_cad_mm": [round(raw_x_mm, 3), round(raw_y_mm, 3)],
                "scene": scene_point,
                "verified": True,
                "coordinate_source": "OUTDOOR_SECURITY_CAD",
                "rotation_source": "OUTDOOR_SECURITY_CAD",
                "identity_source": "CAMERA_LEDGER",
            }
        )
        positioned_labels.add(official["weak_id"] or official["place"])

    unpositioned = [
        item for item in ledger
        if (item["weak_id"] or item["place"]) not in positioned_labels
    ]
    frame_min_x = frame["X0"]
    frame_max_x = frame["X0"] + frame["W"]
    frame_min_y = frame["Y1"]
    frame_max_y = y_top
    cad_pending = []
    for name, raw_x, raw_y in audit["syms"]:
        if frame_min_x <= raw_x <= frame_max_x and frame_min_y <= raw_y <= frame_max_y:
            continue
        cad_pending.append(
            {
                "block": name,
                "raw_cad_mm": [raw_x, raw_y],
                "visible": False,
                "reason": "outside accepted campus frame; retained as CAD-only review evidence",
            }
        )
    return {
        "official_total": len(ledger),
        "positioned_official": len(positioned),
        "unpositioned_official": len(unpositioned),
        "ledger_location_fallbacks": sum(1 for item in ledger if not item["weak_id"]),
        "cad_only_pending": len(cad_pending),
        "visible_cad_only_pending": sum(1 for item in cad_pending if item["visible"]),
        "cameras": positioned,
        "unpositioned": unpositioned,
        "cad_pending": cad_pending,
        "click_policy": "only verified ledger+CAD points may request media",
        "manual_coordinate_adjustments": 0,
    }


def discover_sources() -> dict[str, Path]:
    candidates = list(SOURCE_ROOT.rglob("*.dwg"))

    def unique(label: str, predicate) -> Path:
        matches = [path for path in candidates if predicate(path)]
        if len(matches) != 1:
            joined = "\n".join(str(path) for path in matches)
            raise AssertionError(f"{label} 预期唯一来源，实际 {len(matches)}：\n{joined}")
        return matches[0]

    return {
        "OUTDOOR_PARKING": unique(
            "室外停车总图",
            lambda p: p.name == "6-esd-停车平面-室外.dwg" and "金山一期11号地块" not in str(p),
        ),
        "OUTDOOR_SECURITY": unique(
            "室外安防总图",
            lambda p: p.name == "2-secu-安防平面-室外.dwg" and "金山一期11号地块" not in str(p),
        ),
        "T1_4F": unique(
            "1号楼4F",
            lambda p: p.name == "06-T1-4F-P-01~T1-4F-P-10 K-T1楼 四层平面图.dwg",
        ),
        "T4_1F": unique(
            "2号楼1F",
            lambda p: p.name == "028~042  1F.AR.1~2F.RC.3   一层平面系统图.dwg",
        ),
        "P1_1F": unique(
            "5号楼1F",
            lambda p: p.name == "02-P1-1F-P-01~P1-1F-P-10 K-P1楼 一层平面图_.dwg",
        ),
        "P1_B2_B3": unique(
            "5号楼局部地下",
            lambda p: p.name == "01-P1-B2F-1P-01~P1-B3F-1P-01 K-P1楼 地下二层、三层放大平面图.dwg",
        ),
        "T6_1F": unique(
            "8号楼1F",
            lambda p: p.name == "02-6#1F总平面部分(1).dwg",
        ),
        "T3_SECURITY": unique(
            "9号楼安防",
            lambda p: p.name == "2-secu-安防平面-T3.dwg",
        ),
        "D_SECURITY": unique(
            "地下安防",
            lambda p: p.name == "2-secu-安防平面-D.dwg",
        ),
        "D_PARKING": unique(
            "地下停车",
            lambda p: p.name == "4-esd-停车平面-D.dwg",
        ),
        "CAMERA_LEDGER": CAMERA_LEDGER,
    }


def file_record(path: Path) -> dict:
    return {
        "path": str(path),
        "size_bytes": path.stat().st_size,
        "sha256": sha256(path),
        "read_only_input": True,
    }


def write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def build_svg(buildings: list[dict], underground: list[dict]) -> str:
    all_points = [point for building in buildings for point in building["scene_polygon_m"]]
    min_x = min(point[0] for point in all_points) - 12
    max_x = max(point[0] for point in all_points) + 12
    min_z = min(point[1] for point in all_points) - 12
    max_z = max(point[1] for point in all_points) + 12
    width, height = 1200, 720

    def sx(x):
        return (x - min_x) / (max_x - min_x) * width

    def sy(z):
        return (z - min_z) / (max_z - min_z) * height

    colors = {"B1": "#6de1ff", "B2": "#91a9ff", "B5": "#6de1ff", "B8": "#75f0cf", "B9": "#ffd47a"}
    polygons = []
    labels = []
    for item in buildings:
        points = " ".join(f"{sx(x):.1f},{sy(z):.1f}" for x, z in item["scene_polygon_m"])
        polygons.append(
            f'<polygon points="{points}" fill="{colors[item["id"]]}" fill-opacity=".22" '
            f'stroke="{colors[item["id"]]}" stroke-width="3"/>'
        )
        cx = sum(point[0] for point in item["scene_polygon_m"]) / len(item["scene_polygon_m"])
        cz = sum(point[1] for point in item["scene_polygon_m"]) / len(item["scene_polygon_m"])
        labels.append(
            f'<text x="{sx(cx):.1f}" y="{sy(cz):.1f}" text-anchor="middle" '
            f'fill="#eaf6ff" font-size="28">{item["name"]}</text>'
        )
    underground_text = " / ".join(
        f'{item["id"]}:{item["geometry_mode"]} {item["raw_area_m2"]:.0f}㎡'
        for item in underground
    )
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">
  <rect width="100%" height="100%" fill="#071526"/>
  <text x="28" y="42" fill="#8ca9c5" font-size="20">室外 DWG 建筑轮廓层｜屏幕方向验收图</text>
  {"".join(polygons)}
  {"".join(labels)}
  <text x="28" y="{height - 26}" fill="#8ca9c5" font-size="17">{underground_text}</text>
</svg>
"""


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    QA_DIR.mkdir(parents=True, exist_ok=True)
    sources = discover_sources()
    outdoor_parking_dxf = next((CACHE_DIR / "outdoor-parking").glob("*.dxf"))
    underground_dxf = next((CACHE_DIR / "D-security").glob("*.dxf"))

    outdoor_polygons = extract_outdoor_polygons(outdoor_parking_dxf)
    mapped, excluded_b3 = map_building_roles(outdoor_polygons)
    min_x, min_y, max_x, max_y = unary_union(outdoor_polygons).bounds
    origin_x_m = (min_x + max_x) / 2000.0
    origin_y_m = (min_y + max_y) / 2000.0

    buildings = []
    for building_id, poly in mapped.items():
        meta = TARGET_BUILDINGS[building_id]
        raw_points = polygon_points_m(poly)
        item = {
            "id": building_id,
            **meta,
            "raw_polygon_m": raw_points,
            "scene_polygon_m": normalized_points(raw_points, origin_x_m, origin_y_m),
            "raw_centroid_m": [round(poly.centroid.x / 1000.0, 4), round(poly.centroid.y / 1000.0, 4)],
            "raw_area_m2": round(poly.area / 1_000_000.0, 2),
            "height_m": round(meta["floors"] * 3.4, 1),
            "height_source": "illustrative-floor-count-x-3.4m",
            "geometry_source": "OUTDOOR_PARKING",
            "geometry_layer": OUTDOOR_LAYER,
            "manual_geometry_offset_m": [0.0, 0.0],
            "draft": building_id == "B9",
        }
        if building_id == "B5":
            floor_groups = b5_floor_groups(poly, origin_x_m, origin_y_m)
            item.update(
                {
                    "raw_polygon_m": floor_groups[0]["raw_polygon_m"],
                    "scene_polygon_m": floor_groups[0]["scene_polygon_m"],
                    "raw_area_m2": round(
                        Polygon(floor_groups[0]["raw_polygon_m"]).area,
                        2,
                    ),
                    "geometry_source": "P1_FLOOR_GROUPS",
                    "geometry_layer": "P1 floor-envelope authority registered to 6-esd B5 anchor",
                    "floor_groups": floor_groups,
                    "manual_floor_registration": False,
                }
            )
        buildings.append(item)
    buildings.sort(key=lambda item: item["id"])
    b1 = next(item for item in buildings if item["id"] == "B1")
    if len(b1["scene_polygon_m"]) != 12:
        raise AssertionError("1号楼外轮廓不是合同要求的 12 顶点 H 形")

    site_details = extract_site_details(
        outdoor_parking_dxf,
        origin_x_m,
        origin_y_m,
        unary_union(outdoor_polygons).bounds,
    )
    outdoor_cameras = build_outdoor_camera_contract(origin_x_m, origin_y_m)

    underground_map = extract_underground(underground_dxf)
    underground = []
    for index, floor_id in enumerate(("B2", "B3", "B4"), start=1):
        item = underground_map[floor_id]
        raw = item["raw_polygon_m"]
        center_x = sum(point[0] for point in raw) / len(raw)
        center_y = sum(point[1] for point in raw) / len(raw)
        item["scene_polygon_m"] = [
            [round(point[0] - center_x, 4), round(-(point[1] - center_y), 4)]
            for point in raw
        ]
        item["source_key"] = "D_SECURITY"
        item["display_explode"] = {
            "vertical_y_m": -index * 10.0,
            "screen_down_z_m": index * 16.0,
            "raw_coordinates_preserved": True,
            "registration_verified": False,
        }
        underground.append(item)

    excluded_raw = polygon_points_m(excluded_b3)
    scene = {
        "schema_version": "campus-layered-prototype-v1",
        "generated_from": "6-esd 场地权威 + P1 楼层外形 + 安防 CAD 相机坐标 + 摄像机台账身份",
        "coordinate_contract": {
            "source_unit": "millimeter",
            "scene_unit": "meter",
            "source_origin_m": [round(origin_x_m, 4), round(origin_y_m, 4)],
            "scene_mapping": "X=(CAD_X-origin_X); Z=-(CAD_Y-origin_Y)",
            "approved_screen_orientation": "CAD Y 越大越靠页面上方",
            "building_manual_offsets": 0,
            "camera_coordinate_modifications": 0,
        },
        "buildings": buildings,
        "excluded_buildings": [
            {
                "id": "B3",
                "reason": "用户明确排除 3、6、7 号楼",
                "raw_polygon_m": excluded_raw,
                "scene_polygon_m": normalized_points(excluded_raw, origin_x_m, origin_y_m),
            }
        ],
        "underground": underground,
        "site_details": site_details,
        "outdoor_cameras": outdoor_cameras,
        "t1_floors": T1_FLOORS,
        "review_overrides": [],
        "known_limits": [
            "楼栋高度暂无立面/剖面证据，按楼层数生成示意高度。",
            "B2 地下底图墙线未形成可靠闭合外环，首版使用 WALL 线包围盒并标 draft。",
            "地下各层在 DWG 中以独立图框排布，当前只为展示而按各自中心放到园区中心；尚未证明与地表楼栋上下对应。",
            "P1 B2/B3 仅登记为局部补充来源，本次园区级外观不做静默几何合并。",
            "5号楼楼层外形来自 P1 各层权威场景的外包络比例，并自动配准到 6-esd 的楼栋中心和占地范围；没有手动拖移。",
            "室外摄像机只有台账身份与安防 CAD 坐标同时存在的 94 个点可点击；其余证据保留但不伪造位置。",
        ],
    }
    write_json(DATA_DIR / "campus_scene.json", scene)
    write_json(DATA_DIR / "review_overrides.json", [])

    cache_records = {}
    for directory in sorted(CACHE_DIR.iterdir()):
        if directory.is_dir():
            for path in directory.glob("*.dxf"):
                cache_records[directory.name] = file_record(path)

    manifest = {
        "schema_version": "campus-source-manifest-v1",
        "authority": "原始 DWG；DXF 仅为只读解析缓存",
        "sources": {key: file_record(path) for key, path in sources.items()},
        "cache": cache_records,
        "semantic_mapping_evidence": {
            "method": "6-esd 室外总图空间拓扑 + 既有园区楼号语义；5号楼使用 P1 楼层包络自动配准",
            "upper_row_left_to_right": ["B8", "B9", "B1"],
            "lower_row_left_to_right": ["B5", "B3(排除)", "B2"],
            "geometry_manual_adjustment": False,
        },
        "outputs": {
            "campus_scene": str(DATA_DIR / "campus_scene.json"),
            "review_overrides": str(DATA_DIR / "review_overrides.json"),
            "qa_svg": str(QA_DIR / "cad-footprints.svg"),
        },
    }
    write_json(DATA_DIR / "source_manifest.json", manifest)
    (QA_DIR / "cad-footprints.svg").write_text(
        build_svg(buildings, underground),
        encoding="utf-8",
    )

    summary = {
        "buildings": [item["id"] for item in buildings],
        "excluded": ["B3", "B6", "B7"],
        "b1_vertices": len(b1["scene_polygon_m"]),
        "underground": [
            {
                "id": item["id"],
                "mode": item["geometry_mode"],
                "area_m2": item["raw_area_m2"],
                "draft": item["draft"],
            }
            for item in underground
        ],
        "manual_overrides": 0,
        "site_detail_counts": {
            item["role"]: item["geometry_count"]
            for item in site_details["line_groups"]
        },
        "outdoor_cameras": {
            "official_total": outdoor_cameras["official_total"],
            "positioned_official": outdoor_cameras["positioned_official"],
            "unpositioned_official": outdoor_cameras["unpositioned_official"],
        },
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
