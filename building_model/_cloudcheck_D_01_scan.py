# -*- coding: utf-8 -*-
"""云线批注审计 · 地下车库(D, B2/B3/B4) · 第1步: 全图递归扫描
只读 DXF, 落盘 _cloudcheck_D_scan.json。不改任何 zip 文件。
铁律: 递归展开 INSERT 块 + 套 Matrix44 变换 (TEXT/MTEXT/ATTRIB 全收)。
"""
import json, math, re, sys, time, os
import ezdxf
from ezdxf.math import Matrix44

DXF = r"C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-D.dxf"
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "_cloudcheck_D_scan.json")

t0 = time.time()
print("loading dxf ...", flush=True)
doc = ezdxf.readfile(DXF)
print("loaded in %.1fs" % (time.time() - t0), flush=True)

texts = []        # 所有文字: [text, x, y, layer, etype, depth, blockname]
cams = []         # 相机 INSERT: [block, x, y, rot, layer, depth, attribs]
clouds = []       # 云线候选: dict
kw_layer_ents = []# 关键词图层上的实体概览
layer_names = [ly.dxf.name for ly in doc.layers]

KW_LAYER_RE = re.compile(r"云|REV|批注|修改|变更|CLOUD|revision", re.I)

def blk_is_cam(name):
    n = name.lower()
    return ("equip" in n) or ("摄像" in name)

def get_text(e, t):
    try:
        if t in ("TEXT", "ATTRIB", "ATTDEF"):
            return e.dxf.text
        else:  # MTEXT
            try:
                return e.plain_text()
            except Exception:
                return e.text
    except Exception:
        return ""

nvisit = 0
def walk(layout, m, depth=0, bpath=""):
    global nvisit
    if depth > 8:
        return
    for e in layout:
        nvisit += 1
        t = e.dxftype()
        if t == "INSERT":
            name = e.dxf.name
            if blk_is_cam(name) or e.dxf.layer == "01监控":
                try:
                    p = e.dxf.insert
                    v = m.transform((p.x, p.y, 0))
                    atts = []
                    for a in e.attribs:
                        try:
                            av = m.transform((a.dxf.insert.x, a.dxf.insert.y, 0))
                            atts.append([a.dxf.tag, a.dxf.text, round(av.x,1), round(av.y,1)])
                        except Exception:
                            pass
                    cams.append([name, round(v.x,1), round(v.y,1),
                                 round(float(e.dxf.rotation),1), e.dxf.layer, depth, atts])
                except Exception:
                    pass
            for a in e.attribs:
                try:
                    av = m.transform((a.dxf.insert.x, a.dxf.insert.y, 0))
                    s = (a.dxf.text or "").strip()
                    if s:
                        texts.append([s, round(av.x,1), round(av.y,1), a.dxf.layer, "ATTRIB", depth, name])
                except Exception:
                    pass
            try:
                em = e.matrix44()
            except Exception:
                continue
            blk = doc.blocks.get(name)
            if blk is not None:
                walk(blk, m @ em, depth + 1, bpath + "/" + name)
        elif t in ("TEXT", "MTEXT"):
            try:
                s = (get_text(e, t) or "").strip()
                if not s:
                    continue
                p = e.dxf.insert
                v = m.transform((p.x, p.y, 0))
                texts.append([s, round(v.x,1), round(v.y,1), e.dxf.layer, t, depth, bpath.rsplit("/",1)[-1]])
            except Exception:
                pass
        elif t in ("LWPOLYLINE", "POLYLINE"):
            try:
                lay = e.dxf.layer
                kwlay = bool(KW_LAYER_RE.search(lay))
                if t == "LWPOLYLINE":
                    pts = e.get_points("xyb")
                    closed = bool(e.closed)
                else:
                    pts = [(vx.dxf.location.x, vx.dxf.location.y, vx.dxf.bulge) for vx in e.vertices]
                    closed = bool(e.is_closed)
                n = len(pts)
                if n < 3:
                    continue
                nb = sum(1 for p_ in pts if abs(p_[2]) > 1e-6)
                nseg = n if closed else n - 1
                bf = nb / max(nseg, 1)
                is_cloud = closed and n >= 6 and bf >= 0.6
                if not (is_cloud or kwlay):
                    continue
                w = [m.transform((p_[0], p_[1], 0)) for p_ in pts]
                xs = [q.x for q in w]; ys = [q.y for q in w]
                try:
                    col = int(e.dxf.color)
                except Exception:
                    col = 256
                rec = dict(kind=t, layer=lay, color=col, closed=closed,
                           nvert=n, nbulge=nb, bulge_frac=round(bf,2),
                           bbox=[round(min(xs),1), round(min(ys),1), round(max(xs),1), round(max(ys),1)],
                           depth=depth, block=bpath.rsplit("/",1)[-1],
                           pts=[[round(q.x,1), round(q.y,1)] for q in w] if is_cloud else None)
                if is_cloud:
                    clouds.append(rec)
                else:
                    kw_layer_ents.append(rec)
            except Exception:
                pass
        else:
            try:
                lay = e.dxf.layer
                if KW_LAYER_RE.search(lay):
                    kw_layer_ents.append(dict(kind=t, layer=lay, depth=depth,
                                              block=bpath.rsplit("/",1)[-1]))
            except Exception:
                pass

t1 = time.time()
walk(doc.modelspace(), Matrix44())
print("walk done in %.1fs, visited=%d" % (time.time() - t1, nvisit), flush=True)
print("texts=%d cams=%d cloud_cand=%d kwlayer=%d" % (len(texts), len(cams), len(clouds), len(kw_layer_ents)), flush=True)

kw_layers = [ln for ln in layer_names if KW_LAYER_RE.search(ln)]
json.dump(dict(texts=texts, cams=cams, clouds=clouds, kw_layer_ents=kw_layer_ents,
               layers=layer_names, kw_layers=kw_layers),
          open(OUT, "w", encoding="utf-8"), ensure_ascii=False)
print("saved", OUT, flush=True)
