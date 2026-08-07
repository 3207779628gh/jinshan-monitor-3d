# -*- coding: utf-8 -*-
"""5号楼(P1) 局部最优重配: 纠正历史"贪心最近"造成的编号-符号交叉绑反。
安全性(铁律):
 - 文字池 = 各层"当前已绑(非draft)的label集合", 位置取自 p1build_nums_raw.json(世界坐标)。
 - 符号 = viewer相机(局部->世界: wx=X0+x, wy=(Y0+H)-y, 用 _p1fix_frames.json)。
 - 同一 label 多重集 => Hungarian 在连通簇内产出"纯置换"(保证双射, 不新增不丢失任何国标码)。
 - 同点叠放(<100mm)相机: 位置无法区分, 不纠正(skipped_stacked)。
 - 双射校验: 一簇内目标label若重复(非纯置换)=> 整簇跳过(skipped_nonbijective)。
 - 被换label带着自身完整身份(gb/ip/place/type)跟随; 绝不改型号/新造/丢失国标。
用法: python _rebridge_P1_localopt.py        # DRY-RUN
      python _rebridge_P1_localopt.py apply  # 真写(每文件先留 .bak_rebridge)
"""
import sys, os, io, json, math, shutil
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
from collections import defaultdict, Counter

APPLY = (len(sys.argv) > 1 and sys.argv[1] == "apply")
BASE = r"C:\监控管理max-shell\building_model"
Z = BASE + r"\zip"
frames = json.load(open(BASE + r"\_p1fix_frames.json", encoding='utf-8'))
nums   = json.load(open(BASE + r"\p1build_nums_raw.json", encoding='utf-8'))
FILES = {'1F': '_p1fix3_1F', '2F': '_p1fix3_2F', '3F': '_p1fix3_3F',
         '4F': '_p1fix_4F', '5F': '_p1fix_5F'}
THRESH = 4500.0
STACK = 100.0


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


def local_opt(txts, symbs):
    """txts/symbs: list of (label, wx, wy). 返回 {sym_idx: text_idx} 簇内最优."""
    adj = defaultdict(list)
    for i, (_, tx, ty) in enumerate(txts):
        for j, (_, sx, sy) in enumerate(symbs):
            if math.hypot(tx-sx, ty-sy) <= THRESH:
                adj[('t', i)].append(('s', j)); adj[('s', j)].append(('t', i))
    seen = set(); sym2txt = {}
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
        cost = [[math.hypot(txts[i][1]-symbs[j][1], txts[i][2]-symbs[j][2]) for j in sj] for i in ti]
        if len(ti) <= len(sj):
            for a, b in hungarian(cost): sym2txt[sj[b]] = ti[a]
        else:
            costT = [[cost[a][b] for a in range(len(ti))] for b in range(len(sj))]
            for a, b in hungarian(costT): sym2txt[sj[a]] = ti[b]
    return sym2txt


TOT = dict(crossed=0, fixed=0, nonbij=0, stacked=0)
per_floor = {}
for FL, fn in FILES.items():
    path = f"{Z}\\{fn}_cam_symbols.json"
    d = json.load(open(path, encoding='utf-8'))
    f = frames[FL]; X0, Y0, W, H = f['X0'], f['Y0'], f['W'], f['H']; Y1 = Y0 + H
    numpos = {}
    for nm in nums.get(FL, []):
        numpos.setdefault(nm['num'], (nm['x'], nm['y']))
    cams = d['cameras']
    active = [c for c in cams if c.get('label') and not c.get('draft') and c['label'] in numpos]
    symbs = [(c['label'], X0 + c['x'], Y1 - c['y']) for c in active]
    labset = [c['label'] for c in active]
    txts = [(lb, numpos[lb][0], numpos[lb][1]) for lb in labset]
    sym2txt = local_opt(txts, symbs)

    def stacked(i):
        ci = active[i]
        for j, cj in enumerate(active):
            if j == i: continue
            if math.hypot(ci['x']-cj['x'], ci['y']-cj['y']) < STACK: return True
        return False

    changes = []
    for i, c in enumerate(active):
        ti = sym2txt.get(i)
        if ti is None: continue
        opt = txts[ti][0]; cur = c['label']
        if opt != cur:
            dd = math.hypot(symbs[i][1]-txts[ti][1], symbs[i][2]-txts[ti][2])
            changes.append([i, cur, opt, round(dd)])
    crossed = len(changes)
    TOT['crossed'] += crossed
    kept = []; sk_stacked = 0
    for ch in changes:
        if stacked(ch[0]):
            sk_stacked += 1; continue
        kept.append(ch)
    tgt = [ch[2] for ch in kept]
    dupt = {k for k, n in Counter(tgt).items() if n > 1}
    src = {ch[1] for ch in kept}
    dst = {ch[2] for ch in kept}
    nonbij_labels = set(dupt)
    if src != dst:
        nonbij_labels |= (src ^ dst)
    final = [ch for ch in kept if ch[2] not in nonbij_labels and ch[1] not in nonbij_labels]
    sk_nonbij = len(kept) - len(final)
    TOT['stacked'] += sk_stacked
    TOT['nonbij'] += sk_nonbij
    TOT['fixed'] += len(final)
    per_floor[FL] = dict(crossed=crossed, fixed=len(final), stacked=sk_stacked,
                         nonbij=sk_nonbij,
                         changes=[[active[i]['n'], cur, opt, dd] for i, cur, opt, dd in final],
                         active=len(active))
    print(f"\n=== {FL} ({fn}): active={len(active)} 交叉检出={crossed} 待纠正={len(final)} "
          f"叠放跳过={sk_stacked} 非双射跳过={sk_nonbij} ===")
    for i, cur, opt, dd in final:
        print(f"   sym#{active[i]['n']:3}  {cur:12} -> {opt:12}  (符号<->目标文字 {dd}mm)")
    if nonbij_labels:
        print(f"   [非双射/跳过label]: {sorted(nonbij_labels)}")

    if APPLY and final:
        if not os.path.exists(path + ".bak_rebridge"):
            shutil.copy(path, path + ".bak_rebridge")
        lbl2id = {}
        for c in cams:
            if c.get('label') and not c.get('draft'):
                lbl2id[c['label']] = dict(gb=c.get('gb', ''), ip=c.get('ip', ''),
                                          place=c.get('place', ''), type=c.get('type'),
                                          state=c.get('state'), status=c.get('status'),
                                          reserved=c.get('reserved', False))
        idmap = {active[i]['n']: opt for i, cur, opt, dd in final}
        for c in cams:
            newlab = idmap.get(c.get('n'))
            if newlab and c.get('label') != newlab:
                idd = lbl2id[newlab]
                c['label'] = newlab
                c['gb'] = idd['gb']; c['ip'] = idd['ip']; c['place'] = idd['place']
                c['type'] = idd['type']; c['state'] = idd['state']
                c['status'] = idd['status']; c['reserved'] = idd['reserved']
        json.dump(d, open(path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        print(f"   OK 已写回 {fn}")

print(f"\n===== 合计: 交叉检出 {TOT['crossed']}  纠正 {TOT['fixed']}  "
      f"叠放跳过 {TOT['stacked']}  非双射跳过 {TOT['nonbij']}  "
      f"{'(已应用)' if APPLY else '(DRY-RUN)'} =====")
json.dump(per_floor, open(BASE + r"\_rebridge_P1_result.json", 'w', encoding='utf-8'),
          ensure_ascii=False, indent=1, default=str)
