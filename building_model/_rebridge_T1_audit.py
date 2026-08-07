# -*- coding: utf-8 -*-
"""审计: 对每层, 枚举 每台cam的 当前label / 映射符号idx / 符号truth-label,
   打印受影响簇的完整置换, 并做全局双射校验(应用后label集合必须=原集合)。
"""
import sys, re, json, math, collections
sys.stdout.reconfigure(encoding='utf-8')
import numpy as np
import ezdxf
from ezdxf.math import Matrix44

DXF = r"C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T1.dxf"
Z = r"C:\监控管理max-shell\building_model\zip"
CAM_BLOCKS = ("半球摄像机", "预留摄像头", "防油烟摄像机", "人脸识别球形摄像机",
              "快速球型摄像机", "枪型摄像机", "鱼眼", "鹰眼", "球机", "快球")
LAB_RE = re.compile(r'^(\d+F)-(\d+)JK(\d+)$')
THRESH = 4500.0; STACK = 100.0; NEAR_SYM = 1500.0

exec(open(r"C:\监控管理max\.claude\worktrees\wf_9117fc77-831-1\building_model\_rebridge_T1_localopt.py",
         encoding='utf-8').read().split("FLOORS = [")[0])  # reuse hungarian/walk/fit/local_opt + texts/syms/tdict


def apply_affine(A, lx, ly):
    v = np.array([lx, ly, 1]) @ A
    return v[0], v[1]


FLOORS = [("T1_1F", ("1F",), lambda c: (c.get("cx"), c.get("cy"))),
          ("T1_4F", ("4F",), lambda c: (c.get("x"), c.get("y"))),
          ("T1_5F", ("5F",), lambda c: (c.get("x"), c.get("y")))]

for flid, prefixes, getxy in FLOORS:
    d = json.load(open(f"{Z}\\{flid}_cam_symbols.json", encoding='utf-8'))
    cams = d["cameras"] if isinstance(d, dict) else d
    ft = [t for t in texts if t[0].split('-')[0] in prefixes]
    ys = [t[2] for t in ft]; ylo, yhi = min(ys)-30000, max(ys)+30000
    fs = [s for s in syms if ylo <= s[2] <= yhi]
    pairs = []
    for c in cams:
        lbl = c.get("label", "")
        if lbl in tdict:
            lx, ly = getxy(c)
            if lx is not None: pairs.append((lx, ly, tdict[lbl][0][0], tdict[lbl][0][1]))
    A, res = robust_fit(pairs)
    assign = local_opt(ft, fs)
    sym2lbl = {sj: ft[ti][0] for ti, sj in assign.items()}

    # current label multiset
    orig_labels = [c.get("label", "") for c in cams if c.get("label")]
    # build proposed newlabel per cam
    newmap = {}  # id(c) -> newlabel
    rows = []
    for c in cams:
        lbl = c.get("label", "")
        if not lbl: continue
        lx, ly = getxy(c)
        # stacked?
        st = any((o is not c) and (getxy(o)[0] is not None) and
                 math.hypot(getxy(o)[0]-lx, getxy(o)[1]-ly) < STACK for o in cams)
        wx, wy = apply_affine(A, lx, ly)
        best = None; bd = 1e18
        for sj, s in enumerate(fs):
            dd = math.hypot(wx-s[1], wy-s[2])
            if dd < bd: bd = dd; best = sj
        truth = sym2lbl.get(best) if (best is not None and bd <= NEAR_SYM) else None
        newlbl = truth if (truth and not st) else lbl
        newmap[id(c)] = newlbl
        if truth and truth != lbl and not st:
            rows.append((lbl, truth, round(bd), best))
    # global bijection check
    new_labels = [newmap[id(c)] for c in cams if c.get("label")]
    from collections import Counter
    co = Counter(new_labels)
    dups = {k: v for k, v in co.items() if v > 1}
    lost = set(orig_labels) - set(new_labels)
    print(f"\n===== {flid} =====  拟合残差中位={sorted(res)[len(res)//2]:.0f}")
    print(f" 提议改动 {len(rows)}:")
    for old, new, bd, sj in rows: print(f"   {old} -> {new}  (符号距{bd} idx{sj})")
    print(f" 全局校验: 应用后重复label={dups}  丢失label={lost}")
