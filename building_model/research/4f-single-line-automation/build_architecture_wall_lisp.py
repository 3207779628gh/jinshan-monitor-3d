"""Generate the AutoLISP pilot that creates deterministic ACA wall objects.

The generated LISP is intentionally limited to wall creation. The H-shaped slab
still uses the documented Architecture "Apply Tool Properties to Linework"
workflow until the installed 2027 Chinese UI has been verified.
"""

from __future__ import annotations

from collections import Counter
from pathlib import Path

import ezdxf


HERE = Path(__file__).resolve().parent
DXF_PATH = HERE / "architecture-pilot" / "T1_4F_ARCHITECTURE_BASELINES_WORLD.dxf"
LISP_PATH = HERE / "architecture-pilot" / "T1_4F_CREATE_AEC_WALLS.lsp"

SOURCE_TO_TARGET = {
    "MON-OUTER-WALL-BASELINE": ("MON-AEC-OUTER-WALL", 1),
    "MON-INNER-WALL-CAD": ("MON-AEC-INNER-CAD", 5),
}
EXPECTED = {
    "MON-OUTER-WALL-BASELINE": 12,
    "MON-INNER-WALL-CAD": 89,
}
WALL_WIDTH_MM = 200.0
FULL_WALL_HEIGHT_MM = 2800.0


def lisp_number(value: float) -> str:
    return f"{float(value):.6f}".rstrip("0").rstrip(".")


def lisp_point(x: float, y: float) -> str:
    return f"(list {lisp_number(x)} {lisp_number(y)} 0.0)"


def build() -> Path:
    doc = ezdxf.readfile(DXF_PATH)
    groups: dict[str, list[tuple[float, float, float, float]]] = {
        layer: [] for layer in SOURCE_TO_TARGET
    }
    for entity in doc.modelspace().query("LINE"):
        layer = str(entity.dxf.layer)
        if layer not in groups:
            continue
        groups[layer].append(
            (
                float(entity.dxf.start.x),
                float(entity.dxf.start.y),
                float(entity.dxf.end.x),
                float(entity.dxf.end.y),
            )
        )

    counts = Counter({layer: len(items) for layer, items in groups.items()})
    assert dict(counts) == EXPECTED, (counts, EXPECTED)

    lines = [
        ";;; Generated from T1_4F_ARCHITECTURE_BASELINES_WORLD.dxf.",
        ";;; Creates exactly 101 native AutoCAD Architecture wall objects.",
        ";;; 12 canonical H-outline walls + 89 authoritative CAD centerline walls.",
        "(vl-load-com)",
        "",
        "(defun mon:ensure-layer (name color /)",
        '  (if (not (tblsearch "LAYER" name))',
        '    (vl-cmdf "_.-LAYER" "_New" name "_Color" color name "")',
        "  )",
        ")",
        "",
        "(defun mon:add-wall (layer p1 p2 height / wall)",
        '  (setvar "CLAYER" layer)',
        '  (vl-cmdf "_.WALLADD"',
        f'    "_Width" {lisp_number(WALL_WIDTH_MM)}',
        '    "_Height" height',
        '    "_Justify" "_Center"',
        '    p1 p2 "")',
        "  ;; Architecture wall tools can override CLAYER with A-Wall-G.",
        "  ;; Reassign the newly created native wall to the contract layer.",
        "  (setq wall (vlax-ename->vla-object (entlast)))",
        "  (vla-put-Layer wall layer)",
        ")",
        "",
        "(defun mon:build4f (height mode / oldecho oldlayer created)",
        '  (setq oldecho (getvar "CMDECHO"))',
        '  (setq oldlayer (getvar "CLAYER"))',
        '  (setvar "CMDECHO" 0)',
        '  (vl-cmdf "_.UNDO" "_Begin")',
    ]

    for _source, (target, color) in SOURCE_TO_TARGET.items():
        lines.append(f'  (mon:ensure-layer "{target}" "{color}")')

    lines.extend(
        [
            "  (setq created 0)",
        ]
    )
    for source, segments in groups.items():
        target, _color = SOURCE_TO_TARGET[source]
        lines.append(f"  ;; {source}: {len(segments)} walls")
        for x1, y1, x2, y2 in segments:
            lines.append(
                f'  (mon:add-wall "{target}" '
                f"{lisp_point(x1, y1)} {lisp_point(x2, y2)} height)"
            )
            lines.append("  (setq created (1+ created))")

    lines.extend(
        [
            '  (setvar "CLAYER" oldlayer)',
            '  (vl-cmdf "_.UNDO" "_End")',
            '  (setvar "CMDECHO" oldecho)',
            '  (princ (strcat "\\nMON_AEC_MODE=" mode))',
            '  (princ (strcat "\\nMON_AEC_HEIGHT_MM=" (rtos height 2 0)))',
            '  (princ (strcat "\\nMON_AEC_WALL_COUNT=" (itoa created)))',
            '  (princ "\\nMONBUILD4F complete. Keep the source lines for QA.")',
            "  (princ)",
            ")",
            "",
            "(defun c:MONBUILD4F (/)",
            f'  (mon:build4f {lisp_number(FULL_WALL_HEIGHT_MM)} "FULL_HEIGHT")',
            ")",
            "",
            '(princ "\\nRun MONBUILD4F to create exactly 101 walls at 2800 mm.")',
            "(princ)",
            "",
        ]
    )
    LISP_PATH.write_text("\n".join(lines), encoding="utf-8-sig")
    return LISP_PATH


if __name__ == "__main__":
    result = build()
    print(f"Wrote {result}")
    print(f"Expected walls: {sum(EXPECTED.values())}")
