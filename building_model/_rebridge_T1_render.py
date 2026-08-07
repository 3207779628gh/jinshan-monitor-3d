# -*- coding: utf-8 -*-
"""渲图: 每层画 编号文字(红) + 相机符号(蓝x) + cam当前绑定(绿点,标当前label),
   并对提议改动画箭头 cam世界位置 -> 新label文字位置。人眼判断是否真交叉。
   放大受影响簇。
"""
import sys, re, json, math, os
sys.stdout.reconfigure(encoding='utf-8')
import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import ezdxf
from ezdxf.math import Matrix44

DXF = r"C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T1.dxf"
Z = r"C:\监控管理max-shell\building_model\zip"
OUT = r"C:\监控管理max-shell\building_model\_cloudverify\T1_rebridge"
os.makedirs(OUT, exist_ok=True)
CAM_BLOCKS = ("半球摄像机", "预留摄像头", "防油烟摄像机", "人脸识别球形摄像机",
              "快速球型摄像机", "枪型摄像机", "鱼眼", "鹰眼", "球机", "快球")
LAB_RE = re.compile(r'^(\d+F)-(\d+)JK(\d+)$')
THRESH = 4500.0; STACK = 100.0; NEAR_SYM = 1500.0

doc = ezdxf.readfile(DXF); msp = doc.modelspace()
texts = []; syms = []
import collections


def walk(layout, m, depth=0):
    for e in layout:
        dt = e.dxftype()
        if dt in ("TEXT", "MTEXT", "ATTRIB"):
            try: txt = (e.plain_text() if dt == "MTEXT" else e.dxf.text) or ""
            except Exception: txt = getattr(e.dxf, "text", "") or ""
            txt = txt.strip()
            if LAB_RE.match(txt) and e.dxf.layer == "01监控":
                ins = e.dxf.insert; p = m.transform((ins[0], ins[1], 0))
                texts.append([txt, p[0], p[1]])
        elif dt == "INSERT":
            nm = e.dxf.name or ""
            if any(k in nm for k in CAM_BLOCKS):
                p = m.transform((e.dxf.insert[0], e.dxf.insert[1], 0))
                syms.append([nm, p[0], p[1]])
            try: bm = m @ e.matrix44()
            except Exception: bm = m
            blk = doc.blocks.get(e.dxf.name)
            if blk is not None and depth < 8: walk(blk, bm, depth+1)


walk(msp, Matrix44(), 0)
tdict = collections.defaultdict(list)
for t in texts: tdict[t[0]].append((t[1], t[2]))


def fit_affine(pairs):
    L = np.array([[lx, ly, 1] for lx, ly, _, _ in pairs])
    W = np.array([[wx, wy] for _, _, wx, wy in pairs])
    A, _, _, _ = np.linalg.lstsq(L, W, rcond=None); return A


def app(A, lx, ly):
    v = np.array([lx, ly, 1]) @ A; return v[0], v[1]


def robust_fit(pairs, iters=6, tol=3000):
    cur = pairs
    for _ in range(iters):
        A = fit_affine(cur)
        res = [math.hypot(*(np.array(app(A, lx, ly))-[wx, wy])) for lx, ly, wx, wy in pairs]
        keep = [p for p, r in zip(pairs, res) if r < tol]
        if len(keep) < 6 or len(keep) == len(cur):
            if len(keep) >= 6: cur = keep
            break
        cur = keep
    return fit_affine(cur)


def asc(s):
    return re.sub(r'[^\x00-\x7f]', '', s)


FLOORS = [("T1_1F", ("1F",), lambda c: (c.get("cx"), c.get("cy")),
           [("JK67_69", ["1F-1JK66", "1F-1JK67", "1F-1JK68", "1F-1JK69", "1F-1JK70"]),
            ("JK46_47", ["1F-1JK45", "1F-1JK46", "1F-1JK47", "1F-1JK48"])]),
          ("T1_5F", ("5F",), lambda c: (c.get("x"), c.get("y")),
           [("JK11_12", ["5F-2JK10", "5F-2JK11", "5F-2JK12", "5F-2JK13", "5F-2JK4"]),
            ("JK28_29", ["5F-2JK27", "5F-2JK28", "5F-2JK29", "5F-2JK30"]),
            ("JK52_53", ["5F-1JK51", "5F-1JK52", "5F-1JK53", "5F-1JK54"])]),
          ("T1_4F", ("4F",), lambda c: (c.get("x"), c.get("y")),
           [("JK37_39", ["4F-1JK37", "4F-1JK38", "4F-1JK39"]),
            ("JK41_42", ["4F-1JK41", "4F-1JK42", "4F-1JK43"])])]

for flid, prefixes, getxy, clusters in FLOORS:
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
    A = robust_fit(pairs)
    # cam world + label
    camw = []
    for c in cams:
        lbl = c.get("label", "")
        lx, ly = getxy(c)
        if lx is None: continue
        wx, wy = app(A, lx, ly)
        camw.append((lbl, wx, wy))

    for cname, labelset in clusters:
        pts = [tdict[l][0] for l in labelset if l in tdict]
        if not pts:
            print(f"{flid}/{cname}: 无文字, 跳过"); continue
        cx = np.mean([p[0] for p in pts]); cy = np.mean([p[1] for p in pts])
        R = 6000
        fig, ax = plt.subplots(figsize=(9, 9))
        # texts
        for t, tx, ty in ft:
            if abs(tx-cx) < R and abs(ty-cy) < R:
                ax.plot(tx, ty, 'r^', ms=9)
                ax.annotate(asc(t).replace("1F-", "").replace("4F-", "").replace("5F-", ""),
                            (tx, ty), color='red', fontsize=9, xytext=(3, 6),
                            textcoords='offset points', weight='bold')
        # symbols
        for nm, sx, sy in fs:
            if abs(sx-cx) < R and abs(sy-cy) < R:
                ax.plot(sx, sy, 'bx', ms=11, mew=2)
        # cams (current binding at cam world pos)
        for lbl, wx, wy in camw:
            if abs(wx-cx) < R and abs(wy-cy) < R:
                ax.plot(wx, wy, 'go', ms=6, alpha=0.6)
                ax.annotate(asc(lbl).replace("1F-", "").replace("4F-", "").replace("5F-", ""),
                            (wx, wy), color='green', fontsize=8, xytext=(3, -12),
                            textcoords='offset points')
        ax.set_title(f"{flid} {cname}  red^=numText blue x=symbol green o=cam(current label)")
        ax.set_aspect('equal'); ax.grid(True, alpha=0.3)
        ax.set_xlim(cx-R, cx+R); ax.set_ylim(cy-R, cy+R)
        fp = f"{OUT}\\{flid}_{cname}.png"
        fig.savefig(fp, dpi=110, bbox_inches='tight'); plt.close(fig)
        print("saved", fp)
