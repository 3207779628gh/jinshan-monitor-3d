# -*- coding: utf-8 -*-
"""1号楼(T1) 局部最优重桥: 检测并纠正"贪心交叉"绑反。
   帧无关: 用 label 匹配对 拟合 viewer-local->secu-world 仿射(鲁棒迭代剔除),
   再在 secu-DXF 内做 编号->符号 匈牙利最优(truth), 把 cam 映射到最近符号取truth label。
   只做簇内合法双射置换, 不新造/不丢国标码。 DRY默认; 加 apply 才写。
"""
import sys, re, json, math, collections, os, shutil
sys.stdout.reconfigure(encoding='utf-8')
import numpy as np
import ezdxf
from ezdxf.math import Matrix44

APPLY = (len(sys.argv) > 1 and sys.argv[1] == "apply")
DXF = r"C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T1.dxf"
Z = r"C:\监控管理max-shell\building_model\zip"
CAM_BLOCKS = ("半球摄像机", "预留摄像头", "防油烟摄像机", "人脸识别球形摄像机",
              "快速球型摄像机", "枪型摄像机", "鱼眼", "鹰眼", "球机", "快球")
LAB_RE = re.compile(r'^(\d+F)-(\d+)JK(\d+)$')
THRESH = 4500.0
STACK = 100.0
NEAR_SYM = 1500.0


def hungarian(cost):
    m = len(cost); n = len(cost[0]); INF = float('inf')
    u = [0]*(m+1); v = [0]*(n+1); p = [0]*(n+1); way = [0]*(n+1)
    for i in range(1, m+1):
        p[0] = i; j0 = 0; minv = [INF]*(n+1); used = [False]*(n+1)
        while True:
            used[j0] = True; i0 = p[j0]; delta = INF; j1 = -1
            for j in range(1, n+1):
                if not used[j]:
                    cur = cost[i0-1][j-1]-u[i0]-v[j]
                    if cur < minv[j]: minv[j] = cur; way[j] = j0
                    if minv[j] < delta: delta = minv[j]; j1 = j
            for j in range(n+1):
                if used[j]: u[p[j]] += delta; v[j] -= delta
                else: minv[j] -= delta
            j0 = j1
            if p[j0] == 0: break
        while j0:
            j1 = way[j0]; p[j0] = p[j1]; j0 = j1
    return [(p[j]-1, j-1) for j in range(1, n+1) if p[j] > 0]


doc = ezdxf.readfile(DXF); msp = doc.modelspace()
texts = []; syms = []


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
for t in texts:
    tdict[t[0]].append((t[1], t[2]))


def fit_affine(pairs):
    L = np.array([[lx, ly, 1] for lx, ly, _, _ in pairs])
    W = np.array([[wx, wy] for _, _, wx, wy in pairs])
    A, _, _, _ = np.linalg.lstsq(L, W, rcond=None)
    return A


def apply_affine(A, lx, ly):
    v = np.array([lx, ly, 1]) @ A
    return v[0], v[1]


def robust_fit(pairs, iters=6, tol=3000):
    cur = pairs
    for _ in range(iters):
        A = fit_affine(cur)
        res = [math.hypot(*(np.array(apply_affine(A, lx, ly))-[wx, wy]))
               for lx, ly, wx, wy in pairs]
        keep = [p for p, r in zip(pairs, res) if r < tol]
        if len(keep) < 6 or len(keep) == len(cur):
            if len(keep) >= 6: cur = keep
            break
        cur = keep
    A = fit_affine(cur)
    res = [math.hypot(*(np.array(apply_affine(A, lx, ly))-[wx, wy]))
           for lx, ly, wx, wy in pairs]
    return A, res


def local_opt(txts, symbs):
    adj = collections.defaultdict(list)
    for i, (_, tx, ty) in enumerate(txts):
        for j, (_, sx, sy) in enumerate(symbs):
            if math.hypot(tx-sx, ty-sy) <= THRESH:
                adj[('t', i)].append(('s', j)); adj[('s', j)].append(('t', i))
    seen = set(); res = {}
    for node in list(adj):
        if node in seen: continue
        comp = [node]; seen.add(node); k = 0
        while k < len(comp):
            for nb in adj[comp[k]]:
                if nb not in seen: seen.add(nb); comp.append(nb)
            k += 1
        ti = [a[1] for a in comp if a[0] == 't']
        sj = [a[1] for a in comp if a[0] == 's']
        if not ti or not sj: continue
        cost = [[math.hypot(txts[i][1]-symbs[j][1], txts[i][2]-symbs[j][2])
                 for j in sj] for i in ti]
        if len(ti) <= len(sj):
            for a, b in hungarian(cost): res[ti[a]] = sj[b]
        else:
            costT = [[cost[a][b] for a in range(len(ti))] for b in range(len(sj))]
            for a, b in hungarian(costT): res[ti[b]] = sj[a]
    return res


FLOORS = [("T1_1F", ("1F",), lambda c: (c.get("cx"), c.get("cy"))),
          ("T1_4F", ("4F",), lambda c: (c.get("x"), c.get("y"))),
          ("T1_5F", ("5F",), lambda c: (c.get("x"), c.get("y")))]

report = []
total_fixed = total_stack = total_nonbij = total_crossed = 0
fit_info = {}
detail = {}
for flid, prefixes, getxy in FLOORS:
    path = f"{Z}\\{flid}_cam_symbols.json"
    d = json.load(open(path, encoding='utf-8'))
    cams = d["cameras"] if isinstance(d, dict) else d
    ft = [t for t in texts if t[0].split('-')[0] in prefixes]
    ys = [t[2] for t in ft]; ylo, yhi = min(ys)-30000, max(ys)+30000
    fs = [s for s in syms if ylo <= s[2] <= yhi]

    pairs = []
    for c in cams:
        lbl = c.get("label", "")
        if not lbl or lbl not in tdict: continue
        lx, ly = getxy(c)
        if lx is None: continue
        tx, ty = tdict[lbl][0]
        pairs.append((lx, ly, tx, ty))
    if len(pairs) < 6:
        report.append(f"[{flid}] 可拟合对<6, 跳过报人工"); print(report[-1]); continue
    A, res = robust_fit(pairs)
    res_sorted = sorted(res); med = res_sorted[len(res_sorted)//2]
    print(f"[{flid}] 拟合对{len(pairs)} 残差中位={med:.0f}mm max={max(res):.0f}mm 符号{len(fs)}")
    if med > 2000:
        report.append(f"[{flid}] 拟合残差中位{med:.0f}>2000mm, 帧不可靠, 跳过报人工")
        print("  "+report[-1]); continue

    assign = local_opt(ft, fs)
    sym2lbl = {}
    for ti, sj in assign.items(): sym2lbl[sj] = ft[ti][0]

    def stacked(c, cams=cams, getxy=getxy):
        lx, ly = getxy(c)
        for o in cams:
            if o is c: continue
            ox, oy = getxy(o)
            if ox is None or lx is None: continue
            if math.hypot(ox-lx, oy-ly) < STACK: return True
        return False

    lbl2id = {}
    for c in cams:
        if c.get("label"):
            lbl2id[c["label"]] = dict(gb=c.get("gb", ""), ip=c.get("ip", ""),
                                      place=c.get("place", ""), bq=c.get("bq"),
                                      room=c.get("room"), type=c.get("type"))
    cam_target = {}; nstack = 0
    cam_world = {}
    for c in cams:
        lbl = c.get("label", "")
        if not lbl: continue
        if stacked(c): nstack += 1; continue
        lx, ly = getxy(c)
        wx, wy = apply_affine(A, lx, ly)
        cam_world[id(c)] = (wx, wy)
        best = None; bd = 1e18
        for sj, (nm, sx, sy) in enumerate(fs):
            dd = math.hypot(wx-sx, wy-sy)
            if dd < bd: bd = dd; best = sj
        if best is None or bd > NEAR_SYM: continue
        correct = sym2lbl.get(best)
        if correct and correct in lbl2id:
            cam_target[id(c)] = (lbl, correct, round(bd), best)
    from collections import Counter
    tgt = [v[1] for v in cam_target.values() if v[0] != v[1]]
    dupt = [k for k, n in Counter(tgt).items() if n > 1]
    nnonbij = 0
    if dupt:
        nnonbij = len([1 for v in cam_target.values()
                       if v[0] != v[1] and (v[1] in dupt or v[0] in dupt)])
        cam_target = {k: v for k, v in cam_target.items()
                      if v[1] not in dupt and v[0] not in dupt}
    changes = [(v[0], v[1], v[2]) for v in cam_target.values() if v[0] != v[1]]
    total_crossed += len(changes)+nnonbij; total_nonbij += nnonbij; total_stack += nstack
    print(f"  同点叠放跳过{nstack}  非双射跳过{nnonbij}  待纠正{len(changes)}")
    for old, new, dd in changes:
        print(f"     {old:12} -> {new:12} (符号距{dd}mm)")
    fit_info[flid] = {"A": A.tolist(), "med": med}
    # 存明细用于渲图: 每个改动簇的编号文字/符号/cam世界坐标
    dd_changes = []
    for k, v in cam_target.items():
        if v[0] != v[1]:
            wx, wy = cam_world[k]
            dd_changes.append({"old": v[0], "new": v[1], "cam_wx": wx, "cam_wy": wy,
                               "sym_idx": v[3]})
    detail[flid] = {"changes": dd_changes,
                    "texts": [[t[0], t[1], t[2]] for t in ft],
                    "syms": [[s[1], s[2]] for s in fs],
                    "A": A.tolist()}
    if not changes:
        report.append(f"[{flid}] 无交叉需纠正 (叠放{nstack} 非双射{nnonbij})"); continue

    if APPLY:
        if not os.path.exists(path+".bak_rebridge"): shutil.copy(path, path+".bak_rebridge")
        for c in cams:
            v = cam_target.get(id(c))
            if v and v[0] != v[1]:
                idd = lbl2id[v[1]]
                c["label"] = v[1]; c["gb"] = idd["gb"]; c["ip"] = idd["ip"]
                c["place"] = idd.get("place", "")
                if idd.get("bq") is not None: c["bq"] = idd["bq"]
                if idd.get("room") is not None: c["room"] = idd["room"]
        json.dump(d, open(path, "w", encoding='utf-8'), ensure_ascii=False, indent=1)
        print(f"  written back {flid}")
    total_fixed += len(changes)
    report.append(f"[{flid}] 纠正{len(changes)} 叠放跳{nstack} 非双射跳{nnonbij}")

outp = r"C:\监控管理max-shell\building_model\_rebridge_T1_detail.json"
json.dump(detail, open(outp, "w", encoding='utf-8'), ensure_ascii=False)
print("\n===== 汇总 =====")
for r in report: print(r)
print(f"crossed_found={total_crossed} fixed={total_fixed} nonbij={total_nonbij} "
      f"stack={total_stack}", "(APPLIED)" if APPLY else "(DRY-RUN)")
