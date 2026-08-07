"""Build two deterministic AutoCAD Architecture comparison scripts.

Route A intentionally converts every eligible linework object inside the 1号楼
4F drawing bounds.  It is a controlled reproduction of "全选转换": Architecture
is asked to make walls from everything, without semantic layer filtering.

Route B creates native Architecture walls only from the authority scene's
normalized single wall axes.  It is the production candidate.
"""

from __future__ import annotations

import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path


HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent
SCENE_PATH = PROJECT / "output" / "authority_4f_scene.json"
RESULTS = HERE / "results"

ROUTE_A_LISP = HERE / "T1_4F_ROUTE_A_FULL_SELECT.lsp"
ROUTE_B_LISP = HERE / "T1_4F_ROUTE_B_NORMALIZED.lsp"
MANIFEST_PATH = HERE / "architecture-comparison-manifest.json"

ROUTE_A_DWG = RESULTS / "T1_4F_ROUTE_A_FULL_SELECT_AEC_WALLS.dwg"
ROUTE_B_DWG = RESULTS / "T1_4F_ROUTE_B_NORMALIZED_AEC_WALLS.dwg"
ROUTE_A_SENTINEL = RESULTS / "route-a-complete.txt"
ROUTE_B_SENTINEL = RESULTS / "route-b-complete.txt"

WALL_WIDTH_MM = 200.0
WALL_HEIGHT_MM = 2800.0


def lisp_number(value: float) -> str:
    return f"{float(value):.6f}".rstrip("0").rstrip(".")


def lisp_point(x: float, y: float) -> str:
    return f"(list {lisp_number(x)} {lisp_number(y)} 0.0)"


def lisp_path(path: Path) -> str:
    return path.resolve().as_posix().replace('"', '\\"')


def common_lisp() -> list[str]:
    return [
        "(vl-load-com)",
        "",
        "(defun mon:ensure-layer (name color /)",
        '  (if (not (tblsearch "LAYER" name))',
        '    (vl-cmdf "_.-LAYER" "_New" name "_Color" color name "")',
        "  )",
        ")",
        "",
        "(defun mon:add-wall (layer p1 p2 height / wall result)",
        "  (if (> (distance p1 p2) 1.0)",
        "    (progn",
        '      (setvar "CLAYER" layer)',
        "      (setq result",
        "        (vl-catch-all-apply",
        "          '(lambda ()",
        '             (vl-cmdf "_.WALLADD"',
        f'               "_Width" {lisp_number(WALL_WIDTH_MM)}',
        '               "_Height" height',
        '               "_Justify" "_Center"',
        '               p1 p2 ""',
        "             )",
        "           )",
        "        )",
        "      )",
        "      (if (vl-catch-all-error-p result)",
        "        nil",
        "        (progn",
        "          (setq wall (vlax-ename->vla-object (entlast)))",
        "          (vla-put-Layer wall layer)",
        "          T",
        "        )",
        "      )",
        "    )",
        "    nil",
        "  )",
        ")",
        "",
        "(defun mon:write-sentinel (path route source-count wall-count failed-count / f)",
        '  (setq f (open path "w"))',
        "  (write-line \"status=complete\" f)",
        '  (write-line (strcat "route=" route) f)',
        '  (write-line (strcat "source_count=" (itoa source-count)) f)',
        '  (write-line (strcat "wall_count=" (itoa wall-count)) f)',
        '  (write-line (strcat "failed_count=" (itoa failed-count)) f)',
        "  (close f)",
        ")",
        "",
    ]


def build_route_b(scene: dict) -> None:
    walls = scene["walls"]
    layers = Counter(
        "MON-AEC-B-OUTER" if wall.get("outer") else "MON-AEC-B-INNER"
        for wall in walls
    )
    lines = [
        ";;; Route B: authority-normalized single wall axes.",
        ";;; Native AecDbWall objects, 2800 mm high and 200 mm wide.",
        *common_lisp(),
        "(defun c:MONROUTEB (/ oldecho oldlayer oldtile created failed doc)",
        '  (setq oldecho (getvar "CMDECHO"))',
        '  (setq oldlayer (getvar "CLAYER"))',
        '  (setq oldtile (getvar "TILEMODE"))',
        '  (setvar "CMDECHO" 0)',
        '  (setvar "TILEMODE" 1)',
        '  (vl-cmdf "_.UNDO" "_Begin")',
        '  (mon:ensure-layer "MON-AEC-B-OUTER" "1")',
        '  (mon:ensure-layer "MON-AEC-B-INNER" "5")',
        "  (setq created 0 failed 0)",
    ]
    for wall in walls:
        layer = "MON-AEC-B-OUTER" if wall.get("outer") else "MON-AEC-B-INNER"
        p1 = lisp_point(wall["x1_mm"], wall["y1_mm"])
        p2 = lisp_point(wall["x2_mm"], wall["y2_mm"])
        lines.extend(
            [
                f'  (if (mon:add-wall "{layer}" {p1} {p2} {lisp_number(WALL_HEIGHT_MM)})',
                "    (setq created (1+ created))",
                "    (setq failed (1+ failed))",
                "  )",
            ]
        )
    lines.extend(
        [
            '  (vl-cmdf "_.UNDO" "_End")',
            '  (setvar "CLAYER" oldlayer)',
            '  (setq doc (vla-get-ActiveDocument (vlax-get-acad-object)))',
            f'  (vla-SaveAs doc "{lisp_path(ROUTE_B_DWG)}")',
            (
                f'  (mon:write-sentinel "{lisp_path(ROUTE_B_SENTINEL)}" '
                '"B_NORMALIZED" '
                f"{len(walls)} created failed)"
            ),
            '  (princ (strcat "\\nMON_ROUTE_B_WALL_COUNT=" (itoa created)))',
            '  (princ (strcat "\\nMON_ROUTE_B_FAILED_COUNT=" (itoa failed)))',
            '  (princ "\\nMONROUTEB complete.")',
            "  (princ)",
            ")",
            "",
            (
                f'(princ "\\nRun MONROUTEB: expected {len(walls)} native walls '
                f'({layers["MON-AEC-B-OUTER"]} outer + '
                f'{layers["MON-AEC-B-INNER"]} inner).")'
            ),
            "(princ)",
            "",
        ]
    )
    ROUTE_B_LISP.write_text("\n".join(lines), encoding="utf-8-sig")


def build_route_a(scene: dict) -> None:
    points = scene["footprint"]["points"]
    min_x = min(point["x_mm"] for point in points) - 1000.0
    min_y = min(point["y_mm"] for point in points) - 1000.0
    max_x = max(point["x_mm"] for point in points) + 1000.0
    max_y = max(point["y_mm"] for point in points) + 1000.0
    lines = [
        ";;; Route A: deliberately indiscriminate full-linework conversion.",
        ";;; This is a falsification test, not a production wall extraction.",
        *common_lisp(),
        "(defun mon:bbox-intersects (obj minx miny maxx maxy / lo hi result)",
        "  (setq result (vl-catch-all-apply 'vla-GetBoundingBox (list obj 'lo 'hi)))",
        "  (if (vl-catch-all-error-p result)",
        "    nil",
        "    (progn",
        "      (setq lo (vlax-safearray->list lo))",
        "      (setq hi (vlax-safearray->list hi))",
        "      (and",
        "        (>= (nth 0 hi) minx)",
        "        (<= (nth 0 lo) maxx)",
        "        (>= (nth 1 hi) miny)",
        "        (<= (nth 1 lo) maxy)",
        "      )",
        "    )",
        "  )",
        ")",
        "",
        "(defun mon:convert-curve (ename layer height / obj kind start end i p1 p2 created failed step)",
        "  (setq obj (vlax-ename->vla-object ename))",
        "  (setq kind (vla-get-ObjectName obj))",
        "  (setq created 0 failed 0)",
        '  (if (= kind "AcDbLine")',
        "    (progn",
        "      (setq p1 (vlax-curve-getStartPoint obj))",
        "      (setq p2 (vlax-curve-getEndPoint obj))",
        "      (if (mon:add-wall layer p1 p2 height)",
        "        (setq created 1)",
        "        (setq failed 1)",
        "      )",
        "    )",
        "    (progn",
        "      (setq start (fix (vlax-curve-getStartParam obj)))",
        "      (setq end (vlax-curve-getEndParam obj))",
        "      ;; Straight polylines use one wall per segment. Curves and circles",
        "      ;; are deliberately tessellated, which makes Route A's noise visible.",
        '      (if (or (= kind "AcDbArc") (= kind "AcDbCircle"))',
        "        (setq step (/ (- end start) 24.0))",
        "        (setq step 1.0)",
        "      )",
        "      (setq i start)",
        "      (while (< i (- end 0.000001))",
        "        (setq p1 (vlax-curve-getPointAtParam obj i))",
        "        (setq p2 (vlax-curve-getPointAtParam obj (min end (+ i step))))",
        "        (if (and p1 p2 (mon:add-wall layer p1 p2 height))",
        "          (setq created (1+ created))",
        "          (setq failed (1+ failed))",
        "        )",
        "        (setq i (+ i step))",
        "      )",
        "    )",
        "  )",
        "  (list created failed)",
        ")",
        "",
        "(defun c:MONROUTEA (/ oldecho oldlayer oldtile ss i en obj counts created failed result doc)",
        '  (setq oldecho (getvar "CMDECHO"))',
        '  (setq oldlayer (getvar "CLAYER"))',
        '  (setq oldtile (getvar "TILEMODE"))',
        '  (setvar "CMDECHO" 0)',
        '  (setvar "TILEMODE" 1)',
        '  (mon:ensure-layer "MON-AEC-A-ALL-LINEWORK" "30")',
        '  (vl-cmdf "_.UNDO" "_Begin")',
        '  (setq ss (ssget "_X" \'((0 . "LINE,LWPOLYLINE,POLYLINE,ARC,CIRCLE"))))',
        "  (setq i 0 counts 0 created 0 failed 0)",
        "  (if ss",
        "    (while (< i (sslength ss))",
        "      (setq en (ssname ss i))",
        "      (setq obj (vlax-ename->vla-object en))",
        (
            "      (if (mon:bbox-intersects obj "
            f"{lisp_number(min_x)} {lisp_number(min_y)} "
            f"{lisp_number(max_x)} {lisp_number(max_y)})"
        ),
        "        (progn",
        "          (setq counts (1+ counts))",
        (
            '          (setq result (mon:convert-curve en '
            '"MON-AEC-A-ALL-LINEWORK" '
            f"{lisp_number(WALL_HEIGHT_MM)}))"
        ),
        "          (setq created (+ created (car result)))",
        "          (setq failed (+ failed (cadr result)))",
        "        )",
        "      )",
        "      (setq i (1+ i))",
        "    )",
        "  )",
        '  (vl-cmdf "_.UNDO" "_End")',
        '  (setvar "CLAYER" oldlayer)',
        '  (setq doc (vla-get-ActiveDocument (vlax-get-acad-object)))',
        f'  (vla-SaveAs doc "{lisp_path(ROUTE_A_DWG)}")',
        (
            f'  (mon:write-sentinel "{lisp_path(ROUTE_A_SENTINEL)}" '
            '"A_FULL_SELECT" counts created failed)'
        ),
        '  (princ (strcat "\\nMON_ROUTE_A_SOURCE_COUNT=" (itoa counts)))',
        '  (princ (strcat "\\nMON_ROUTE_A_WALL_COUNT=" (itoa created)))',
        '  (princ (strcat "\\nMON_ROUTE_A_FAILED_COUNT=" (itoa failed)))',
        '  (princ "\\nMONROUTEA complete.")',
        "  (princ)",
        ")",
        "",
        (
            f'(princ "\\nRun MONROUTEA: convert every eligible object in bbox '
            f'{lisp_number(min_x)},{lisp_number(min_y)} to '
            f'{lisp_number(max_x)},{lisp_number(max_y)}.")'
        ),
        "(princ)",
        "",
    ]
    ROUTE_A_LISP.write_text("\n".join(lines), encoding="utf-8-sig")


def build_manifest(scene: dict) -> None:
    walls = scene["walls"]
    manifest = {
        "schema": "monitor-architecture-comparison/v1",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "authority_scene": str(SCENE_PATH.resolve()),
        "authority_schema": scene["schema"],
        "building": scene["building"],
        "dimensions": {
            "wall_height_mm": WALL_HEIGHT_MM,
            "wall_width_mm": WALL_WIDTH_MM,
        },
        "route_a": {
            "name": "全选转换反证版",
            "purpose": "test whether Architecture infers wall semantics from all visible linework",
            "semantic_filtering": False,
            "expected_behavior": "non-wall linework also becomes native walls",
            "output_dwg": str(ROUTE_A_DWG.resolve()),
            "sentinel": str(ROUTE_A_SENTINEL.resolve()),
        },
        "route_b": {
            "name": "B 单线权威墙版",
            "purpose": "production candidate",
            "semantic_filtering": True,
            "expected_wall_count": len(walls),
            "expected_outer_wall_count": sum(bool(wall.get("outer")) for wall in walls),
            "expected_inner_wall_count": sum(not bool(wall.get("outer")) for wall in walls),
            "expected_short_dangling_spurs": 0,
            "output_dwg": str(ROUTE_B_DWG.resolve()),
            "sentinel": str(ROUTE_B_SENTINEL.resolve()),
        },
    }
    MANIFEST_PATH.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def main() -> None:
    RESULTS.mkdir(parents=True, exist_ok=True)
    scene = json.loads(SCENE_PATH.read_text(encoding="utf-8"))
    if scene.get("schema") != "authority-4f-scene/v3":
        raise RuntimeError("Architecture comparison requires authority-4f-scene/v3")
    if scene["metrics"]["wall_simplification"]["topology"]["short_dangling_spurs_after"] != 0:
        raise RuntimeError("Route B is blocked: short dangling wall spurs remain")
    build_route_a(scene)
    build_route_b(scene)
    build_manifest(scene)
    print(f"route_a_lisp={ROUTE_A_LISP}")
    print(f"route_b_lisp={ROUTE_B_LISP}")
    print(f"manifest={MANIFEST_PATH}")
    print(f"route_b_expected_walls={len(scene['walls'])}")


if __name__ == "__main__":
    main()
