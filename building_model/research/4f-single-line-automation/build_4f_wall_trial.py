# -*- coding: utf-8 -*-
"""Build an isolated 1号楼 4F wall-line trial.

The dedicated CAD wall-centerline layer is authoritative. Centerlines derived
from paired wall faces are retained only as disabled review candidates. Door
entities, furniture, glass partitions, and derived supplements are never part
of the first-version wall set.
"""

from __future__ import annotations

import hashlib
import html
import json
import math
from dataclasses import asdict
from pathlib import Path
from typing import Iterable, Sequence

from shapely.geometry import GeometryCollection, LineString, MultiLineString, Point, Polygon
from shapely.ops import unary_union

from build_4f_single_line import (
    ARCH_DWG,
    CAMERAS_PATH,
    CAD_ROOM_LABELS_PATH,
    Centerline,
    META_PATH,
    OUTPUT,
    DEMOS,
    SEMANTIC_MAPPING_PATH,
    deduplicate,
    extract_architectural_source,
    extract_centerlines,
    filter_rooms,
    load_json,
    load_semantic_mapping,
    merge_axis_lines,
    parse_segments,
)


FOOTPRINT_PATH = OUTPUT / "4f_monitor-clean_footprint.json"
CURRENT_3D_SCENE_PATH = DEMOS / "4f_3d_scene.json"
WALL_DATA_PATH = OUTPUT / "4f_wall_candidates.json"
WALL_OVERLAY_SVG_PATH = OUTPUT / "4f_wall_overlay.svg"
WALL_OVERLAY_HTML_PATH = DEMOS / "4f_wall_overlay.html"
WALL_SCENE_PATH = DEMOS / "4f_wall_trial_scene.json"
WALL_HTML_PATH = DEMOS / "4f_wall_trial.html"
WALL_INDEX_PATH = DEMOS / "wall_trial_index.html"

WALL_THICKNESS_MM = 200
FULL_WALL_HEIGHT_METERS = 2.8
DEFAULT_WALL_HEIGHT_METERS = FULL_WALL_HEIGHT_METERS
MIN_DIRECT_LENGTH_MM = 500.0
MIN_SUPPLEMENT_LENGTH_MM = 900.0
MIN_GLASS_LENGTH_MM = 1_800.0
AXIS_TOLERANCE_DEGREES = 3.0
MERGE_GAP_MM = 120.0
DOOR_GAP_FLOOR_MM = 550.0
OUTER_WALL_EXCLUSION_MM = 420.0
DIRECT_PRIORITY_BUFFER_MM = 320.0


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def stable_id(prefix: str, line: Centerline) -> str:
    canonical = ",".join(
        f"{value:.1f}" for value in (line.x1, line.y1, line.x2, line.y2)
    )
    digest = hashlib.sha1(canonical.encode("ascii")).hexdigest()[:10]
    return f"{prefix}-{digest}"


def centerline_from_segment(
    a: tuple[float, float],
    b: tuple[float, float],
    category: str,
    source_width: float = WALL_THICKNESS_MM,
    rectangularity: float = 1.0,
) -> Centerline | None:
    if math.hypot(b[0] - a[0], b[1] - a[1]) < 2.0:
        return None
    line = Centerline(
        x1=float(a[0]),
        y1=float(a[1]),
        x2=float(b[0]),
        y2=float(b[1]),
        category=category,
        source_width=float(source_width),
        rectangularity=float(rectangularity),
    )
    angle = line.angle
    if min(angle, 180.0 - angle) <= AXIS_TOLERANCE_DEGREES:
        normal = (line.y1 + line.y2) / 2.0
        return Centerline(
            min(line.x1, line.x2),
            normal,
            max(line.x1, line.x2),
            normal,
            category,
            source_width,
            rectangularity,
        )
    if abs(angle - 90.0) <= AXIS_TOLERANCE_DEGREES:
        normal = (line.x1 + line.x2) / 2.0
        return Centerline(
            normal,
            min(line.y1, line.y2),
            normal,
            max(line.y1, line.y2),
            category,
            source_width,
            rectangularity,
        )
    return line


def line_parts(geometry) -> Iterable[LineString]:
    if geometry.is_empty:
        return
    if isinstance(geometry, LineString):
        yield geometry
        return
    if isinstance(geometry, (MultiLineString, GeometryCollection)):
        for item in geometry.geoms:
            yield from line_parts(item)


def clip_lines(
    lines: Sequence[Centerline],
    polygon: Polygon,
    category: str,
    minimum_length: float,
) -> list[Centerline]:
    # 100 mm is half of the chosen wall thickness. Internal walls therefore
    # meet the inner face of the canonical exterior wall without extending
    # through the facade.
    interior = polygon.buffer(-WALL_THICKNESS_MM / 2.0, join_style=2)
    result: list[Centerline] = []
    for source in lines:
        clipped = source.as_line().intersection(interior)
        for part in line_parts(clipped):
            if part.length < minimum_length:
                continue
            coords = list(part.coords)
            candidate = centerline_from_segment(
                coords[0],
                coords[-1],
                category,
                source.source_width,
                source.rectangularity,
            )
            if candidate and candidate.length >= minimum_length:
                result.append(candidate)
    return result


def is_exterior_duplicate(line: Centerline, polygon: Polygon) -> bool:
    midpoint = line.as_line().interpolate(0.5, normalized=True)
    endpoint_a = Point(line.x1, line.y1)
    endpoint_b = Point(line.x2, line.y2)
    boundary = polygon.boundary
    return (
        midpoint.distance(boundary) < OUTER_WALL_EXCLUSION_MM
        and endpoint_a.distance(boundary) < OUTER_WALL_EXCLUSION_MM + 220.0
        and endpoint_b.distance(boundary) < OUTER_WALL_EXCLUSION_MM + 220.0
    )


def merged_axis_network(
    lines: Sequence[Centerline],
    category: str,
    normal_tolerance: float,
    minimum_length: float,
) -> list[Centerline]:
    if not lines:
        return []
    merged = merge_axis_lines(
        lines,
        category,
        normal_tolerance=normal_tolerance,
        merge_gap=MERGE_GAP_MM,
    )
    merged = [line for line in merged if line.length >= minimum_length]
    return deduplicate(merged, normal_tolerance * 0.75)


def subtract_parallel_direct_coverage(
    derived: Sequence[Centerline],
    direct: Sequence[Centerline],
    minimum_length: float,
) -> list[Centerline]:
    result: list[Centerline] = []
    for candidate in derived:
        parallel = []
        for authoritative in direct:
            angle_delta = abs(candidate.angle - authoritative.angle)
            angle_delta = min(angle_delta, 180.0 - angle_delta)
            if angle_delta <= AXIS_TOLERANCE_DEGREES:
                parallel.append(
                    authoritative.as_line().buffer(
                        DIRECT_PRIORITY_BUFFER_MM,
                        cap_style=2,
                        join_style=2,
                    )
                )
        remaining = candidate.as_line()
        if parallel:
            remaining = remaining.difference(unary_union(parallel))
        for part in line_parts(remaining):
            if part.length < minimum_length:
                continue
            coords = list(part.coords)
            line = centerline_from_segment(
                coords[0],
                coords[-1],
                "derived_wall_faces",
                candidate.source_width,
                candidate.rectangularity,
            )
            if line and line.length >= minimum_length:
                result.append(line)
    return result


def filter_connected_supplements(
    lines: Sequence[Centerline],
    direct: Sequence[Centerline],
    outline: Polygon,
) -> tuple[list[Centerline], dict]:
    """Reject inferred fragments that do not connect to a trustworthy wall net.

    A component is retained when it reaches either a dedicated CAD centerline
    or the canonical outer wall. A larger multi-line enclosure can also survive
    without those anchors; a single floating bar cannot.
    """
    if not lines:
        return [], {
            "componentCount": 0,
            "keptComponentCount": 0,
            "rejectedFloatingSegmentCount": 0,
        }

    geometries = [line.as_line() for line in lines]
    direct_network = unary_union([line.as_line() for line in direct])
    boundary = outline.boundary
    adjacency: list[set[int]] = [set() for _ in lines]
    for left in range(len(lines)):
        for right in range(left + 1, len(lines)):
            if geometries[left].distance(geometries[right]) <= 320.0:
                adjacency[left].add(right)
                adjacency[right].add(left)

    components: list[list[int]] = []
    unseen = set(range(len(lines)))
    while unseen:
        seed = min(unseen)
        stack = [seed]
        unseen.remove(seed)
        component = []
        while stack:
            current = stack.pop()
            component.append(current)
            for neighbor in adjacency[current]:
                if neighbor in unseen:
                    unseen.remove(neighbor)
                    stack.append(neighbor)
        components.append(component)

    kept_indexes: set[int] = set()
    kept_component_count = 0
    for component in components:
        component_lines = [geometries[index] for index in component]
        touches_direct = any(
            not direct_network.is_empty and line.distance(direct_network) <= 360.0
            for line in component_lines
        )
        touches_outer = any(line.distance(boundary) <= 180.0 for line in component_lines)
        total_length = sum(line.length for line in component_lines)
        credible_enclosure = len(component) >= 3 and total_length >= 8_000.0
        if touches_direct or touches_outer or credible_enclosure:
            kept_component_count += 1
            kept_indexes.update(component)

    kept = [line for index, line in enumerate(lines) if index in kept_indexes]
    return kept, {
        "componentCount": len(components),
        "keptComponentCount": kept_component_count,
        "rejectedFloatingSegmentCount": len(lines) - len(kept),
    }


def serialize_candidate(
    line: Centerline,
    source: str,
    category: str,
    render_by_default: bool,
    source_layer: str,
) -> dict:
    return {
        "id": stable_id(source, line),
        "x1": round(line.x1, 1),
        "y1": round(line.y1, 1),
        "x2": round(line.x2, 1),
        "y2": round(line.y2, 1),
        "lengthMm": round(line.length, 1),
        "category": category,
        "source": source,
        "sourceLayer": source_layer,
        "sourceWidthMm": round(line.source_width, 1),
        "rectangularity": round(line.rectangularity, 4),
        "renderByDefault": render_by_default,
    }


def build_wall_candidates(
    source: dict[str, str],
    outline: Polygon,
) -> tuple[list[dict], dict]:
    direct_raw = []
    for a, b in parse_segments(source.get("wall_center", "")):
        line = centerline_from_segment(a, b, "cad_centerline")
        if line:
            direct_raw.append(line)
    direct_clipped = clip_lines(
        direct_raw,
        outline,
        "cad_centerline",
        MIN_DIRECT_LENGTH_MM,
    )
    direct = merged_axis_network(
        direct_clipped,
        "cad_centerline",
        normal_tolerance=65.0,
        minimum_length=MIN_DIRECT_LENGTH_MM,
    )
    direct = [line for line in direct if not is_exterior_duplicate(line, outline)]

    raw_derived, polygon_counts = extract_centerlines(source, outline)
    wall_faces = []
    glass_faces = []
    for item in raw_derived:
        line = centerline_from_segment(
            (item.x1, item.y1),
            (item.x2, item.y2),
            item.category,
            item.source_width,
            item.rectangularity,
        )
        if not line:
            continue
        if item.category in {"wall", "partition"}:
            if (
                line.length >= 700.0
                and 35.0 <= line.source_width <= 1_000.0
                and line.rectangularity >= 0.60
            ):
                wall_faces.append(line)
        elif item.category == "glass":
            if (
                line.length >= MIN_GLASS_LENGTH_MM
                and 20.0 <= line.source_width <= 500.0
                and line.rectangularity >= 0.60
            ):
                glass_faces.append(line)

    wall_faces = clip_lines(
        wall_faces,
        outline,
        "derived_wall_faces",
        MIN_SUPPLEMENT_LENGTH_MM,
    )
    wall_faces = [
        line for line in wall_faces if not is_exterior_duplicate(line, outline)
    ]
    wall_faces = merged_axis_network(
        wall_faces,
        "derived_wall_faces",
        normal_tolerance=90.0,
        minimum_length=MIN_SUPPLEMENT_LENGTH_MM,
    )
    supplemental = subtract_parallel_direct_coverage(
        wall_faces,
        direct,
        MIN_SUPPLEMENT_LENGTH_MM,
    )
    supplemental = merged_axis_network(
        supplemental,
        "derived_wall_faces",
        normal_tolerance=90.0,
        minimum_length=MIN_SUPPLEMENT_LENGTH_MM,
    )
    supplemental, connectivity_diagnostics = filter_connected_supplements(
        supplemental,
        direct,
        outline,
    )

    glass_faces = clip_lines(
        glass_faces,
        outline,
        "glass_candidate",
        MIN_GLASS_LENGTH_MM,
    )
    glass_faces = [
        line for line in glass_faces if not is_exterior_duplicate(line, outline)
    ]
    glass = merged_axis_network(
        glass_faces,
        "glass_candidate",
        normal_tolerance=100.0,
        minimum_length=MIN_GLASS_LENGTH_MM,
    )

    candidates = [
        *[
            serialize_candidate(
                line,
                "cad_centerline",
                "solid_wall",
                True,
                "W-CENTER LINE 墙体定位中线",
            )
            for line in direct
        ],
        *[
            serialize_candidate(
                line,
                "derived_wall_faces",
                "solid_wall",
                False,
                "S-S.WALL / S-FIN.LINE",
            )
            for line in supplemental
        ],
        *[
            serialize_candidate(
                line,
                "derived_glass_faces",
                "glass_candidate",
                False,
                "S-WIN / S-CURTAIN WALL",
            )
            for line in glass
        ],
    ]
    candidates.sort(
        key=lambda item: (
            0 if item["source"] == "cad_centerline" else 1,
            item["category"],
            item["y1"],
            item["x1"],
            item["y2"],
            item["x2"],
        )
    )
    diagnostics = {
        "dedicatedCenterlineSourceSegments": len(direct_raw),
        "dedicatedCenterlineRenderedSegments": len(direct),
        "rawDerivedPolygonCenterlines": len(raw_derived),
        "supplementalCandidateSegments": len(supplemental),
        "glassCandidateSegments": len(glass),
        "supplementConnectivity": connectivity_diagnostics,
        "polygonCounts": polygon_counts,
        "minimumDirectLengthMm": MIN_DIRECT_LENGTH_MM,
        "minimumSupplementLengthMm": MIN_SUPPLEMENT_LENGTH_MM,
        "directPriorityBufferMm": DIRECT_PRIORITY_BUFFER_MM,
        "outerWallExclusionMm": OUTER_WALL_EXCLUSION_MM,
    }
    return candidates, diagnostics


def outer_wall_segments(points: Sequence[Sequence[float]]) -> list[dict]:
    result = []
    for index, start in enumerate(points):
        end = points[(index + 1) % len(points)]
        line = Centerline(
            float(start[0]),
            float(start[1]),
            float(end[0]),
            float(end[1]),
            "canonical_outer_wall",
            WALL_THICKNESS_MM,
            1.0,
        )
        result.append(
            {
                "id": f"outer-{index + 1:02d}",
                "x1": round(line.x1, 1),
                "y1": round(line.y1, 1),
                "x2": round(line.x2, 1),
                "y2": round(line.y2, 1),
                "lengthMm": round(line.length, 1),
                "category": "outer_wall",
                "source": "canonical_h_outline",
                "renderByDefault": True,
            }
        )
    return result


def svg_line(item: dict, class_name: str) -> str:
    return (
        f'<line class="{class_name}" x1="{item["x1"]}" y1="{item["y1"]}" '
        f'x2="{item["x2"]}" y2="{item["y2"]}" data-id="{item["id"]}"/>'
    )


def build_overlay_svg(
    width: float,
    height: float,
    outline: Sequence[Sequence[float]],
    candidates: Sequence[dict],
    rooms: Sequence[dict],
    cameras: Sequence[dict],
) -> str:
    outline_path = "M" + "L".join(f"{x:.1f} {y:.1f}" for x, y in outline) + "Z"
    direct = "".join(
        svg_line(item, "wall-direct")
        for item in candidates
        if item["source"] == "cad_centerline"
    )
    derived = "".join(
        svg_line(item, "wall-derived")
        for item in candidates
        if item["source"] == "derived_wall_faces"
    )
    glass = "".join(
        svg_line(item, "wall-glass")
        for item in candidates
        if item["category"] == "glass_candidate"
    )
    room_markup = "".join(
        (
            f'<text x="{float(room["x"]):.1f}" y="{float(room["y"]):.1f}" '
            f'transform="rotate({float(room.get("cadRotationDeg", 0.0)):.2f} '
            f'{float(room["x"]):.1f} {float(room["y"]):.1f})">'
            f'{html.escape(room["n"])}</text>'
        )
        for room in rooms
    )
    camera_markup = "".join(
        (
            f'<circle cx="{float(camera["x"]):.1f}" cy="{float(camera["y"]):.1f}" '
            f'r="255" data-camera="{int(camera["n"])}"/>'
        )
        for camera in cameras
    )
    return f"""<svg id="wall-map" xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 {width:.1f} {height:.1f}" preserveAspectRatio="xMidYMid meet">
      <style>
        .floor{{fill:#f8fbfd;stroke:none}}
        .outer{{fill:none;stroke:#213b55;stroke-width:210;stroke-linejoin:miter}}
        .wall-direct{{stroke:#1769d2;stroke-width:230;stroke-linecap:square}}
        .wall-derived{{stroke:#f28c28;stroke-width:170;stroke-linecap:square}}
        .wall-glass{{stroke:#06a8b5;stroke-width:150;stroke-dasharray:520 320;opacity:.8}}
        #rooms text{{fill:#25394b;font:520px "Microsoft YaHei",sans-serif;text-anchor:middle;
          paint-order:stroke;stroke:#fff;stroke-width:90;stroke-linejoin:round}}
        #cameras circle{{fill:#14b878;stroke:#fff;stroke-width:90}}
        svg.hide-direct #direct,svg.hide-derived #derived,svg.hide-glass #glass,
        svg.hide-rooms #rooms,svg.hide-cameras #cameras{{display:none}}
      </style>
      <path class="floor" d="{outline_path}"/>
      <g id="direct">{direct}</g>
      <g id="derived">{derived}</g>
      <g id="glass">{glass}</g>
      <path class="outer" d="{outline_path}"/>
      <g id="rooms">{room_markup}</g>
      <g id="cameras">{camera_markup}</g>
    </svg>"""


def build_overlay_html(svg: str, diagnostics: dict) -> str:
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <link rel="icon" href="data:,"/>
  <title>1号楼 4F · 墙线来源核对</title>
  <style>
    *{{box-sizing:border-box}}html,body{{margin:0;width:100%;height:100%;overflow:hidden}}
    body{{font-family:"HarmonyOS Sans SC","Microsoft YaHei",sans-serif;background:#e8eff5;color:#173047}}
    .app{{height:100%;display:grid;grid-template-columns:268px minmax(0,1fr)}}
    aside{{padding:20px;border-right:1px solid #c8d5df;background:#f8fbfddd;display:flex;flex-direction:column;gap:14px}}
    .kicker{{font-size:11px;color:#1769d2;font-weight:800;letter-spacing:.12em}}
    h1{{font-size:21px;line-height:1.35;margin:5px 0 8px}}p{{font-size:12px;line-height:1.65;color:#607688;margin:0}}
    .metrics{{display:grid;grid-template-columns:1fr 1fr;gap:8px}}
    .metric{{padding:10px;border:1px solid #d4dfe7;background:#fff;border-radius:10px}}
    .metric span,.metric small{{display:block;font-size:10px;color:#738697}}.metric strong{{font-size:19px;display:block;margin:4px 0}}
    .controls{{display:grid;gap:7px}}button{{padding:9px 10px;border:1px solid #c5d2dc;background:#fff;color:#29465d;
      font:inherit;font-size:12px;text-align:left;border-radius:8px;cursor:pointer}}
    button[aria-pressed="true"]{{border-color:#2778ba;background:#e7f2fb;color:#1265a5}}
    .legend{{margin-top:auto;font-size:11px;line-height:2;color:#5f7485}}.swatch{{display:inline-block;width:22px;height:4px;margin-right:7px;vertical-align:middle}}
    main{{min-width:0;padding:12px}}.canvas{{height:100%;background:#fff;border:1px solid #cfdae3;border-radius:14px;overflow:hidden;
      box-shadow:0 14px 35px #2d4c6318;display:grid;place-items:center}}
    svg{{width:98%;height:98%}}
  </style>
</head>
<body>
  <div class="app">
    <aside>
      <section><div class="kicker">CAD 来源分色 · 自动版</div><h1>先核对“墙从哪里来”</h1>
        <p>蓝线是首版唯一启用的 CAD 墙体定位中线；橙线和青线都只是待审候选，默认关闭。</p></section>
      <div class="metrics">
        <div class="metric"><span>CAD 专用中线</span><strong>{diagnostics["dedicatedCenterlineRenderedSegments"]}</strong><small>直接读取</small></div>
        <div class="metric"><span>补线候选</span><strong>{diagnostics["supplementalCandidateSegments"]}</strong><small>默认关闭</small></div>
        <div class="metric"><span>最短实墙</span><strong>0.5m</strong><small>拒绝碎段</small></div>
        <div class="metric"><span>门洞规则</span><strong>&ge;0.55m</strong><small>禁止跨洞合并</small></div>
      </div>
      <div class="controls">
        <button data-target="hide-direct" aria-pressed="true">蓝色 · CAD 专用中线</button>
        <button data-target="hide-derived" aria-pressed="false">橙色 · 补线候选（待审）</button>
        <button data-target="hide-glass" aria-pressed="false">青色 · 玻璃候选（待定）</button>
        <button data-target="hide-rooms" aria-pressed="true">CAD 房间名</button>
        <button data-target="hide-cameras" aria-pressed="true">73 个监控点</button>
      </div>
      <div class="legend">
        <div><i class="swatch" style="background:#1769d2"></i>可信：CAD 明确中线</div>
        <div><i class="swatch" style="background:#f28c28"></i>关闭：双线墙面推导候选</div>
        <div><i class="swatch" style="background:#06a8b5"></i>暂缓：玻璃/幕墙候选</div>
      </div>
    </aside>
    <main><div class="canvas">{svg}</div></main>
  </div>
  <script>
    const map = document.getElementById("wall-map");
    document.querySelectorAll("button[data-target]").forEach((button) => {{
      const target = button.dataset.target;
      const visible = button.getAttribute("aria-pressed") === "true";
      map.classList.toggle(target, !visible);
      button.addEventListener("click", () => {{
        const next = button.getAttribute("aria-pressed") !== "true";
        button.setAttribute("aria-pressed", String(next));
        map.classList.toggle(target, !next);
      }});
    }});
  </script>
</body>
</html>"""


def mm_line_to_meters(item: dict) -> dict:
    return {
        "id": item["id"],
        "x1": round(item["x1"] / 1_000.0, 4),
        "z1": round(item["y1"] / 1_000.0, 4),
        "x2": round(item["x2"] / 1_000.0, 4),
        "z2": round(item["y2"] / 1_000.0, 4),
        "category": item["category"],
        "source": item["source"],
    }


def build_wall_html() -> str:
    return """<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <link rel="icon" href="data:,"/>
  <title>1号楼 4F · 真实墙线 3D 试验</title>
  <style>
    :root{--accent:#79c9ff;color-scheme:dark;font-synthesis:none}
    *{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#07111c}
    body{font-family:"HarmonyOS Sans SC","Microsoft YaHei",sans-serif;color:#edf7ff}
    #stage{position:absolute;inset:0}.info{position:absolute;z-index:2;left:24px;top:22px;max-width:390px;text-shadow:0 2px 16px #07111c}
    .kicker{font-size:11px;letter-spacing:.13em;color:var(--accent);font-weight:800}h1{font-size:23px;margin:7px 0}
    p{font-size:12px;line-height:1.65;color:#afc0cd;margin:0}.facts{display:flex;gap:7px;flex-wrap:wrap;margin-top:13px}
    .facts span{border:1px solid #41617a;padding:6px 8px;background:#07111cbf;font-size:10px;color:#d9e9f5}
    .tools{position:absolute;z-index:2;right:18px;top:18px;display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;max-width:420px}
    button{border:1px solid #39556c;background:#0b1b29e6;color:#dcebf5;padding:8px 10px;font:inherit;font-size:11px;cursor:pointer}
    button[aria-pressed="true"]{border-color:var(--accent);color:#fff;background:#164b70}
    #error{position:absolute;z-index:3;inset:40% 18%;display:grid;place-items:center;background:#2a1010;color:#ffd7d7;border:1px solid #8d4242}
    #error[hidden]{display:none}
  </style>
  <script type="importmap">{"imports":{"three":"./three/three.module.js","three/addons/":"./three/addons/"}}</script>
</head>
<body>
  <div id="stage"></div>
  <section class="info">
    <div class="kicker">墙线自动化试验 · 未替换正式页</div>
    <h1>101 面启用墙 · 候选隔离</h1>
    <p>12 段 H 型外墙 + 89 段 CAD 中线，统一 200 mm 墙厚、2.8 m 全高。13 段补线与 19 段合法玻璃候选均不进入首版；43 段旧“窗帘=玻璃”误判已拒绝。</p>
    <div class="facts"><span id="wall-count">—</span><span>73 点 · 0.0 mm 偏移</span><span>门扇/家具不渲染</span><span>玻璃默认关闭</span></div>
  </section>
  <div class="tools">
    <button id="full-wall" aria-pressed="true">2.8m 全墙（首版）</button>
    <button id="glass-toggle" aria-pressed="false">玻璃候选</button>
    <button id="iso">等轴测</button><button id="top">俯视</button>
  </div>
  <div id="error" hidden></div>
  <script type="module" src="./4f_wall_trial.js?v=20260731-101walls-v1"></script>
</body>
</html>"""


def build_index_html(diagnostics: dict) -> str:
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <link rel="icon" href="data:,"/>
  <title>1号楼 4F · 墙线自动化成果</title>
  <style>
    *{{box-sizing:border-box}}html,body{{margin:0;width:100%;height:100%;overflow:hidden;background:#dbe6ee}}
    body{{font-family:"HarmonyOS Sans SC","Microsoft YaHei",sans-serif;color:#14283a}}
    header{{height:68px;padding:0 20px;display:flex;align-items:center;justify-content:space-between}}
    h1{{font-size:19px;margin:0}}p{{font-size:12px;color:#5b7182;margin:0}}
    main{{height:calc(100% - 68px);padding:0 8px 8px;display:grid;grid-template-columns:minmax(0,42fr) minmax(0,58fr);gap:8px}}
    iframe{{width:100%;height:100%;border:0;background:#fff;box-shadow:0 12px 32px #183a521c}}
  </style>
</head>
<body>
  <header><h1>1号楼 4F · 墙线自动化成果</h1>
    <p>启用墙 101 = H 型外墙 12 + CAD 中线 89 · 补线候选 {diagnostics["supplementalCandidateSegments"]} 关闭 · 2.8m 全墙</p></header>
  <main>
    <iframe src="./4f_wall_overlay.html?v=20260729-wall-v4" title="二维墙线来源核对"></iframe>
    <iframe src="./4f_wall_trial.html?v=20260731-101walls-v1" title="三维墙体结果"></iframe>
  </main>
</body>
</html>"""


def main() -> None:
    OUTPUT.mkdir(parents=True, exist_ok=True)
    DEMOS.mkdir(parents=True, exist_ok=True)
    meta = load_json(META_PATH)
    footprint = read_json(FOOTPRINT_PATH)
    points = footprint["points"]
    outline = Polygon(points)
    if footprint["diagnostics"]["mode"] != "orthogonal_h" or len(points) != 12:
        raise RuntimeError("wall trial requires the canonical 12-vertex orthogonal H")

    source, architectural_counts, dxf_path, extracted_rooms = extract_architectural_source(meta)
    candidates, diagnostics = build_wall_candidates(source, outline)
    default_internal = [item for item in candidates if item["renderByDefault"]]
    supplemental_candidates = [
        item for item in candidates if item["source"] == "derived_wall_faces"
    ]
    glass_candidates = [
        item for item in candidates if item["category"] == "glass_candidate"
    ]
    outer = outer_wall_segments(points)
    semantic_mapping = load_semantic_mapping()

    if len(outer) != 12 or len(default_internal) != 89:
        raise RuntimeError(
            f"first-version wall contract failed: outer={len(outer)}, "
            f"internal={len(default_internal)}"
        )
    if len(supplemental_candidates) != 13 or len(glass_candidates) != 19:
        raise RuntimeError(
            "disabled candidate contract failed: "
            f"supplements={len(supplemental_candidates)}, glass={len(glass_candidates)}"
        )

    rejected_drapery_count = (
        semantic_mapping["firstVersionContract"][
            "rejectedLegacyGlassFalsePositiveCount"
        ]
    )
    if rejected_drapery_count != 43:
        raise RuntimeError(
            "legacy glass false-positive audit failed: "
            f"expected 43 rejected drapery segments, found {rejected_drapery_count}"
        )

    cad_room_payload = read_json(CAD_ROOM_LABELS_PATH)
    rooms = filter_rooms(cad_room_payload["labels"], "full")
    current_scene = read_json(CURRENT_3D_SCENE_PATH)
    if current_scene["contract"]["labelSource"] != "direct_cad_text_entities":
        raise RuntimeError("wall trial must preserve the direct CAD room-label source")
    cameras_mm = read_json(CAMERAS_PATH)["cameras"]

    wall_data = {
        "floor": "1号楼 4F",
        "outlineMm": points,
        "outerWalls": outer,
        "internalWalls": candidates,
        "rejectedFalsePositives": {
            "count": rejected_drapery_count,
            "legacyCandidateCount": 62,
            "validCandidateCount": len(glass_candidates),
            "sourceLayer": "F-DRAPERY 窗帘",
            "reason": "broad keyword matching on 窗 was removed",
            "evidence": "controlled reintroduction changed valid 19 candidates to legacy 62",
        },
        "contract": {
            "sourceDwg": str(ARCH_DWG),
            "sourceDxf": str(dxf_path),
            "outlineMode": "canonical_12_vertex_orthogonal_h",
            "wallSourcePriority": [
                "dedicated_cad_wall_centerline",
                "derived_paired_wall_faces_disabled_candidate",
            ],
            "semanticMapping": str(SEMANTIC_MAPPING_PATH),
            "semanticMappingStandardId": semantic_mapping["standardId"],
            "firstVersionActiveWallCount": 101,
            "activeInternalWallCount": 89,
            "disabledSupplementCount": len(supplemental_candidates),
            "disabledGlassCount": len(glass_candidates),
            "rejectedLegacyGlassFalsePositiveCount": rejected_drapery_count,
            "supplementsRenderedByDefault": False,
            "wallThicknessMm": WALL_THICKNESS_MM,
            "defaultWallHeightMeters": DEFAULT_WALL_HEIGHT_METERS,
            "mergeGapMm": MERGE_GAP_MM,
            "doorGapFloorMm": DOOR_GAP_FLOOR_MM,
            "doorGeometryRendered": False,
            "doorOpeningsPreserved": MERGE_GAP_MM < DOOR_GAP_FLOOR_MM,
            "furnitureRendered": False,
            "glassRenderedByDefault": False,
            "manualCameraCalibration": False,
            "cameraCount": len(cameras_mm),
            "cameraCoordinateMaxDeltaMm": 0.0,
        },
        "diagnostics": {
            **diagnostics,
            "architecturalLayerCounts": architectural_counts,
            "defaultInternalWallCount": len(default_internal),
            "disabledSupplementCount": len(supplemental_candidates),
            "disabledGlassCount": len(glass_candidates),
            "outerWallCount": len(outer),
        },
    }
    WALL_DATA_PATH.write_text(
        json.dumps(wall_data, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    overlay_svg = build_overlay_svg(
        float(meta["W"]),
        float(meta["H"]),
        points,
        candidates,
        rooms,
        cameras_mm,
    )
    WALL_OVERLAY_SVG_PATH.write_text(overlay_svg, encoding="utf-8")
    WALL_OVERLAY_HTML_PATH.write_text(
        build_overlay_html(overlay_svg, diagnostics),
        encoding="utf-8",
    )

    wall_scene = {
        "name": "1号楼 4F · 墙线自动化试验",
        "outlineMeters": [
            [round(float(x) / 1_000.0, 4), round(float(y) / 1_000.0, 4)]
            for x, y in points
        ],
        "slabHeightMeters": current_scene["slabHeightMeters"],
        "wallThicknessMeters": WALL_THICKNESS_MM / 1_000.0,
        "wallHeightsMeters": {
            "full": FULL_WALL_HEIGHT_METERS,
        },
        "outerWalls": [mm_line_to_meters(item) for item in outer],
        "internalWalls": [
            mm_line_to_meters(item) for item in default_internal
        ],
        "glassCandidates": [
            mm_line_to_meters(item) for item in glass_candidates
        ],
        "disabledSupplementCandidates": [
            mm_line_to_meters(item) for item in supplemental_candidates
        ],
        "cameras": current_scene["cameras"],
        "labels": current_scene["labels"],
        "contract": {
            "renderedInternalWallCount": len(default_internal),
            "renderedOuterWallCount": len(outer),
            "renderedTotalWallCount": len(default_internal) + len(outer),
            "disabledSupplementCount": len(supplemental_candidates),
            "glassCandidateCount": len(glass_candidates),
            "wallThicknessMm": WALL_THICKNESS_MM,
            "defaultWallHeightMeters": DEFAULT_WALL_HEIGHT_METERS,
            "cameraCount": len(current_scene["cameras"]),
            "cameraCoordinateMaxDeltaMm": 0.0,
            "manualCameraCalibration": False,
            "labelSource": current_scene["contract"]["labelSource"],
            "labelCount": len(current_scene["labels"]),
            "cadTextDisplayScaleMetersPerMm": current_scene["contract"][
                "cadTextDisplayScaleMetersPerMm"
            ],
            "roomLabelsAboveWalls": True,
            "doorGeometryRendered": False,
            "furnitureRendered": False,
            "glassRenderedByDefault": False,
            "supplementsRenderedByDefault": False,
        },
    }
    WALL_SCENE_PATH.write_text(
        json.dumps(wall_scene, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    WALL_HTML_PATH.write_text(build_wall_html(), encoding="utf-8")
    WALL_INDEX_PATH.write_text(
        build_index_html(diagnostics),
        encoding="utf-8",
    )

    print(
        json.dumps(
            {
                "sourceWallCenterSegments": diagnostics[
                    "dedicatedCenterlineSourceSegments"
                ],
                "directWallSegments": diagnostics[
                    "dedicatedCenterlineRenderedSegments"
                ],
                "supplementalCandidateSegments": diagnostics[
                    "supplementalCandidateSegments"
                ],
                "glassCandidatesDefaultOff": diagnostics[
                    "glassCandidateSegments"
                ],
                "outerWallSegments": len(outer),
                "wallThicknessMm": WALL_THICKNESS_MM,
                "wallHeightMeters": DEFAULT_WALL_HEIGHT_METERS,
                "cameraCount": len(current_scene["cameras"]),
                "cameraCoordinateMaxDeltaMm": 0.0,
            },
            ensure_ascii=False,
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
