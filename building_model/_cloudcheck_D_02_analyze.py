# -*- coding: utf-8 -*-
"""云线批注审计 · 地下车库 · 第2步: 分层/换算/云内核查/全楼型号比对
只读, 产出 _cloudcheck_D_result.json。不改 zip 下任何文件。
"""
import json, math, os, re
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
SCAN = json.load(open(os.path.join(HERE, "_cloudcheck_D_scan.json"), encoding="utf-8"))
ZIP = r"C:\监控管理max-shell\building_model\zip"
OUT = os.path.join(HERE, "_cloudcheck_D_result.json")

def band(y):
    return "B2" if y >= 266000 else ("B3" if y >= -8000 else "B4")

# ---------- viewer 数据 ----------
viewer = {}
for fl in ["B2", "B3", "B4"]:
    D = json.load(open(os.path.join(ZIP, "D_%s_cam_symbols.json" % fl), encoding="utf-8"))
    viewer[fl] = D["cameras"]
    for i, c in enumerate(viewer[fl]):
        c["_i"] = i
        c["_type"] = c.get("type", c.get("block", "?"))

# ---------- 帧变换 ----------
# B2/B3 官方 meta; B4 meta 无 X0/Y1 → 自校准反推
FR = {"B2": dict(X0=842977.0, Y1=552077.0),
      "B3": dict(X0=845955.0, Y1=228548.6),
      "B4": None}

dxf_cams = [c for c in SCAN["cams"] if c[5] == 0 and c[4] == "01监控"]
cams_by_fl = defaultdict(list)
for c in dxf_cams:
    cams_by_fl[band(c[2])].append(c)

# B4 反推: 117 vs 117, 迭代最近邻拟合平移
def fit_frame(fl):
    dc = cams_by_fl[fl]; vc = viewer[fl]
    X0 = sorted(c[1] for c in dc)[len(dc)//2] - sorted(c["x"] for c in vc)[len(vc)//2]
    Y1 = sorted(c[2] for c in dc)[len(dc)//2] + sorted(c["y"] for c in vc)[len(vc)//2]
    for _ in range(3):
        pairs = []
        for c in dc:
            tx, ty = c[1] - X0, Y1 - c[2]
            best = min(vc, key=lambda v: (v["x"]-tx)**2 + (v["y"]-ty)**2)
            d = math.hypot(best["x"]-tx, best["y"]-ty)
            if d < 3000:
                pairs.append((c[1]-best["x"], c[2]+best["y"]))
        if not pairs:
            break
        X0 = sorted(p[0] for p in pairs)[len(pairs)//2]
        Y1 = sorted(p[1] for p in pairs)[len(pairs)//2]
    return dict(X0=round(X0,1), Y1=round(Y1,1))

FR["B4"] = fit_frame("B4")
print("B4 反推帧:", FR["B4"])

def to_local(fl, x, y):
    f = FR[fl]
    return x - f["X0"], f["Y1"] - y

# ---------- 自校验: label→图上同名编号文字 距离 ----------
NUM_RE = re.compile(r"^(9#)?B?\d?[A-Z0-9#]*-?[A-Z]{2}-\d+")
numtexts = defaultdict(list)   # fl -> [(text, wx, wy)]
for t in SCAN["texts"]:
    s, x, y, lay, et, dep, blk = t
    if lay in ("01监控点编号", "01信息点编号"):
        numtexts[band(y)].append((s, x, y))

selfcheck = {}
for fl in ["B2", "B3", "B4"]:
    idx = defaultdict(list)
    for s, x, y in numtexts[fl]:
        idx[s].append((x, y))
    ds = []
    for c in viewer[fl]:
        lab = (c.get("label") or "").strip()
        if not lab or lab not in idx:
            continue
        for (wx, wy) in idx[lab]:
            tx, ty = to_local(fl, wx, wy)
            ds.append(math.hypot(tx - c["x"], ty - c["y"]))
            break
    ds.sort()
    selfcheck[fl] = dict(n=len(ds),
                         median=round(ds[len(ds)//2],1) if ds else None,
                         p90=round(ds[int(len(ds)*0.9)],1) if ds else None,
                         maxd=round(ds[-1],1) if ds else None,
                         numtext_count=len(numtexts[fl]))
    print(fl, "自校验:", selfcheck[fl])

# ---------- DXF相机 ↔ viewer相机 一对一贪心匹配 ----------
def attrA(c):
    for a in c[6]:
        if a[0] == "A":
            return a[1]
    return ""

def dxf_semantic(c):
    a, blkn = attrA(c), c[0]
    if blkn == "防油烟摄像机":
        return "FY", "防油烟摄像机(块名)"
    if "半球" in a:
        return "DOME", "%s(块%s属性:%s)" % (a, blkn, a)
    if a == "彩色摄像机":
        return "GUN", "彩色摄像机·枪机符号(块%s)" % blkn
    return "?", "%s/%s" % (blkn, a)

VIEW_SEM = {"bullet": "GUN", "fixed": "GUN", "gun": "GUN",
            "dome": "DOME", "fy": "FY", "ptz": "PTZ", "ball": "PTZ"}

match = {}       # fl -> list of (dxf_cam, viewer_cam, dist)
unmatched_dxf = defaultdict(list)
unmatched_view = {}
for fl in ["B2", "B3", "B4"]:
    dc = cams_by_fl[fl]; vc = viewer[fl]
    cand = []
    for i, c in enumerate(dc):
        tx, ty = to_local(fl, c[1], c[2])
        for v in vc:
            d = math.hypot(v["x"]-tx, v["y"]-ty)
            if d < 2000:
                cand.append((d, i, v["_i"]))
    cand.sort()
    ud, uv = set(range(len(dc))), set(v["_i"] for v in vc)
    pairs = []
    for d, i, j in cand:
        if i in ud and j in uv:
            ud.discard(i); uv.discard(j)
            pairs.append((dc[i], viewer[fl][j], d))
    match[fl] = pairs
    unmatched_dxf[fl] = [dc[i] for i in ud]
    unmatched_view[fl] = [v for v in viewer[fl] if v["_i"] in uv]
    dd = sorted(p[2] for p in pairs)
    print(fl, "匹配 %d/%d dxf, viewer剩%d, 距离中位=%.1f max=%.1f" %
          (len(pairs), len(dc), len(uv), dd[len(dd)//2] if dd else -1, dd[-1] if dd else -1))

# ---------- 全楼型号比对 ----------
mismatch = []
for fl in ["B2", "B3", "B4"]:
    for c, v, d in match[fl]:
        sem, basis = dxf_semantic(c)
        vsem = VIEW_SEM.get(v["_type"], "?")
        if sem != vsem:
            tx, ty = to_local(fl, c[1], c[2])
            mismatch.append(dict(
                floor="D_%s" % fl, n=v.get("n", v["_i"]+1),
                label=v.get("label",""), gb=v.get("gb",""),
                x=round(v["x"],1), y=round(v["y"],1),
                dxf_block=c[0], dxf_attr=attrA(c), dxf_type=sem, basis=basis,
                viewer_type=v["_type"], viewer_sem=vsem, match_d=round(d,1)))
print("型号不符总数:", len(mismatch))
print(Counter((m["floor"], m["dxf_type"], m["viewer_type"]) for m in mismatch))

# ---------- 云线核查 ----------
def pip(px, py, poly):
    inside = False
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]; x2, y2 = poly[(i+1) % n]
        if (y1 > py) != (y2 > py):
            xin = (x2-x1)*(py-y1)/(y2-y1) + x1
            if px < xin:
                inside = not inside
    return inside

CAM_CLOUD_LAYERS = ("01监控放线未安装", "TEL_MODI")
DOOR_CLOUD_LAYER = "0-门禁取消"
clouds_out = []
cid = 0
for c in SCAN["clouds"]:
    if c["block"]:      # 块内部(马桶等假阳性)排除
        continue
    lay = c["layer"]
    if lay not in CAM_CLOUD_LAYERS and lay != DOOR_CLOUD_LAYER:
        continue
    cid += 1
    x0, y0, x1, y1 = c["bbox"]
    fl = band((y0+y1)/2)
    poly = c["pts"]
    # 云内 DXF 相机
    inside_cams = []
    for dc in cams_by_fl[fl]:
        if x0-100 <= dc[1] <= x1+100 and y0-100 <= dc[2] <= y1+100 and pip(dc[1], dc[2], poly):
            tx, ty = to_local(fl, dc[1], dc[2])
            # 找匹配的 viewer 相机
            vm = None
            for cc, v, d in match[fl]:
                if cc is dc:
                    vm = v; break
            inside_cams.append(dict(dxf_block=dc[0], dxf_attr=attrA(dc),
                                    world=[dc[1], dc[2]], local=[round(tx,1), round(ty,1)],
                                    viewer=None if vm is None else dict(
                                        n=vm.get("n", vm["_i"]+1), label=vm.get("label",""),
                                        gb=vm.get("gb",""), type=vm["_type"],
                                        state=vm.get("state",""), draft=vm.get("draft", False))))
    # 云内/云旁文字 (bbox 外扩 2000)
    near_texts = []
    for t in SCAN["texts"]:
        s, tx_, ty_, tlay, et, dep, blk = t
        if x0-2000 <= tx_ <= x1+2000 and y0-2000 <= ty_ <= y1+2000:
            if tlay in ("01监控点编号","01信息点编号","01监控放线未安装","TEL_MODI",
                        "0-门禁取消","01门禁","00-修改标注","CLOUD") or \
               re.search(r"新增|取消|未安装|实际|变更|改为|移位|半球|枪", s):
                near_texts.append(dict(text=s, layer=tlay, world=[tx_, ty_],
                                       inside=pip(tx_, ty_, poly)))
    lx0, ly1 = to_local(fl, x0, y1)
    lx1, ly0 = to_local(fl, x1, y0)
    clouds_out.append(dict(id=cid, floor="D_%s" % fl, layer=lay,
                           kind="监控相关" if lay in CAM_CLOUD_LAYERS else "门禁取消",
                           bbox_world=[x0, y0, x1, y1],
                           bbox_local=[round(lx0,1), round(ly1,1), round(lx1,1), round(ly0,1)],
                           size_m=[round((x1-x0)/1000,1), round((y1-y0)/1000,1)],
                           color=c["color"], nvert=c["nvert"],
                           cams_inside=inside_cams, texts_near=near_texts))

ncam_clouds = sum(1 for c in clouds_out if c["kind"] == "监控相关")
print("云线总数(真云):", len(clouds_out), " 其中监控相关:", ncam_clouds)

# ---------- 独立批注(不挨云) ----------
KW = re.compile(r"新增|现场实际|实际是|实际为|变更|取消|移位|改为|注[:：]|未安装|现场没有|已安装")
annos = []
for t in SCAN["texts"]:
    s, x, y, lay, et, dep, blk = t
    if not KW.search(s):
        continue
    fl = band(y)
    tx, ty = to_local(fl, x, y)
    near_cloud = None
    for c in clouds_out:
        bx0, by0, bx1, by1 = c["bbox_world"]
        if bx0-2000 <= x <= bx1+2000 and by0-2000 <= y <= by1+2000:
            near_cloud = c["id"]; break
    annos.append(dict(text=s, floor="D_%s" % fl, layer=lay, etype=et,
                      world=[x, y], local=[round(tx,1), round(ty,1)],
                      near_cloud=near_cloud, in_block=blk))
print("批注文字:", len(annos))
for a in annos:
    print("  ", a["floor"], repr(a["text"]), "cloud=", a["near_cloud"], a["local"])

# ---------- B3 顶部 CLOUD 层大框内文字(疑似图注) ----------
box = [1182504.1, 215375.5, 1195082.1, 222792.0]
box_texts = [t for t in SCAN["texts"]
             if box[0] <= t[1] <= box[2] and box[1] <= t[2] <= box[3]]
print("B3顶部CLOUD大框内文字:", [(t[0], t[3]) for t in box_texts][:20])

# ---------- 汇总落盘 ----------
result = dict(
    building="地下车库", dxf=r"C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-D.dxf",
    frames=FR, selfcheck=selfcheck,
    dxf_cam_counts={fl: len(cams_by_fl[fl]) for fl in ["B2","B3","B4"]},
    viewer_cam_counts={fl: len(viewer[fl]) for fl in ["B2","B3","B4"]},
    match_stats={fl: dict(matched=len(match[fl]),
                          unmatched_dxf=len(unmatched_dxf[fl]),
                          unmatched_viewer=len(unmatched_view[fl])) for fl in ["B2","B3","B4"]},
    unmatched_dxf={fl: [dict(block=c[0], attr=attrA(c), world=[c[1],c[2]],
                             local=list(map(lambda v: round(v,1), to_local(fl, c[1], c[2]))))
                        for c in unmatched_dxf[fl]] for fl in ["B2","B3","B4"]},
    unmatched_viewer={fl: [dict(n=v.get("n", v["_i"]+1), label=v.get("label",""),
                                x=v["x"], y=v["y"], type=v["_type"]) for v in unmatched_view[fl]]
                      for fl in ["B2","B3","B4"]},
    clouds=clouds_out, annotations=annos,
    type_mismatch=mismatch,
    box_texts=[dict(text=t[0], layer=t[3], world=[t[1],t[2]]) for t in box_texts],
)
json.dump(result, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("saved", OUT)
