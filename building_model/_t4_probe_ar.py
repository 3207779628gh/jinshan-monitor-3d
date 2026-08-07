# -*- coding: utf-8 -*-
"""T4(2号楼) DXF 结构探查：详查 T4_1F.dxf，其余 4 个简查。"""
import json
import math
import os
import re
import sys
from collections import Counter, defaultdict

import ezdxf

BASE = r"C:\监控管理max-shell\building_model\_dwg_t4_out"
OUT_JSON = r"C:\监控管理max-shell\building_model\_t4_probe_result.json"

WALL_PAT = re.compile(r"WALL|CURTAIN|COLU|WINDOW|STAIR|墙|幕墙|柱|门窗|楼梯", re.I)
TEXT_PAT = re.compile(r"TEXT|IDEN|房间名", re.I)
CJK = re.compile(r"[一-鿿]")

ROOM_HINT = re.compile(
    r"展厅|大堂|门厅|卫生间|厨房|办公|会议|走廊|走道|楼梯|电梯|机房|前室|库房|"
    r"值班|休息|茶水|强电|弱电|配电|消防|管井|大厅|接待|餐厅|门卫|车库|设备"
)


def ent_points(e):
    """Yield (x, y) points of a LINE / LWPOLYLINE entity."""
    t = e.dxftype()
    if t == "LINE":
        yield (e.dxf.start.x, e.dxf.start.y)
        yield (e.dxf.end.x, e.dxf.end.y)
    elif t == "LWPOLYLINE":
        for p in e.get_points("xy"):
            yield (p[0], p[1])


def bbox_of_points(pts):
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    if not xs:
        return None
    return (min(xs), min(ys), max(xs), max(ys))


def probe_brief(path):
    doc = ezdxf.readfile(path)
    msp = doc.modelspace()
    layers = sorted(l.dxf.name for l in doc.layers)
    n_layers = len(layers)
    minx = miny = math.inf
    maxx = maxy = -math.inf
    cjk_text = 0
    per_layer = Counter()
    for e in msp:
        per_layer[e.dxf.layer] += 1
        t = e.dxftype()
        if t in ("LINE", "LWPOLYLINE"):
            for x, y in ent_points(e):
                minx = min(minx, x); maxx = max(maxx, x)
                miny = min(miny, y); maxy = max(maxy, y)
        elif t in ("TEXT", "MTEXT"):
            try:
                txt = e.dxf.text if t == "TEXT" else e.text
            except Exception:
                txt = ""
            if CJK.search(txt or ""):
                cjk_text += 1
    wall_layers = [l for l in layers if WALL_PAT.search(l)]
    bbox = None if minx is math.inf else [round(minx), round(miny), round(maxx), round(maxy)]
    return {
        "file": os.path.basename(path),
        "n_layers": n_layers,
        "msp_entities": sum(per_layer.values()),
        "bbox": bbox,
        "wall_like_layers": wall_layers,
        "cjk_text_count": cjk_text,
    }


def probe_deep(path):
    doc = ezdxf.readfile(path)
    msp = doc.modelspace()
    res = {"file": os.path.basename(path)}

    # ---- a. layer inventory (entity counts in modelspace) ----
    per_layer = Counter()
    for e in msp:
        per_layer[e.dxf.layer] += 1
    all_layers = sorted(l.dxf.name for l in doc.layers)
    res["n_layers_defined"] = len(all_layers)
    res["layer_counts"] = dict(per_layer.most_common())
    res["wall_like_layers"] = {l: per_layer.get(l, 0) for l in all_layers if WALL_PAT.search(l)}
    res["text_like_layers"] = {l: per_layer.get(l, 0) for l in all_layers if TEXT_PAT.search(l)}

    # ---- b. total bbox + X/Y histograms of wall-ish segments ----
    minx = miny = math.inf
    maxx = maxy = -math.inf
    xhist = Counter()
    yhist = Counter()
    BIN = 10000
    seg_pts = []  # (x, y, layer) midpoint samples of LINE/LWPOLYLINE
    for e in msp:
        t = e.dxftype()
        if t in ("LINE", "LWPOLYLINE"):
            pts = list(ent_points(e))
            for x, y in pts:
                minx = min(minx, x); maxx = max(maxx, x)
                miny = min(miny, y); maxy = max(maxy, y)
                xhist[int(x // BIN) * BIN] += 1
                yhist[int(y // BIN) * BIN] += 1
            if pts:
                mx = sum(p[0] for p in pts) / len(pts)
                my = sum(p[1] for p in pts) / len(pts)
                seg_pts.append((mx, my, e.dxf.layer))
    res["msp_bbox"] = None if minx is math.inf else [round(minx), round(miny), round(maxx), round(maxy)]
    res["x_hist"] = {str(k): v for k, v in sorted(xhist.items())}
    res["y_hist"] = {str(k): v for k, v in sorted(yhist.items())}

    # ---- cluster detection: gap-based 1D clustering on X then Y ----
    def cluster_1d(hist, gap_bins=3):
        keys = sorted(hist.keys())
        clusters = []
        cur = [keys[0]] if keys else []
        for k in keys[1:]:
            if k - cur[-1] <= gap_bins * BIN:
                cur.append(k)
            else:
                clusters.append(cur)
                cur = [k]
        if cur:
            clusters.append(cur)
        out = []
        for c in clusters:
            out.append({
                "range": [c[0], c[-1] + BIN],
                "density": sum(hist[k] for k in c),
            })
        return out

    res["x_clusters"] = cluster_1d(xhist)
    res["y_clusters"] = cluster_1d(yhist)

    # ---- c. find which cluster is the AR (architectural) plan via CJK text ----
    texts = []  # (text, x, y, layer)
    for e in msp:
        t = e.dxftype()
        if t == "TEXT":
            txt = e.dxf.text or ""
            x, y = e.dxf.insert.x, e.dxf.insert.y
        elif t == "MTEXT":
            txt = e.text or ""
            x, y = e.dxf.insert.x, e.dxf.insert.y
        else:
            continue
        txt = txt.strip()
        if txt:
            texts.append((txt, x, y, e.dxf.layer))
    # also texts inside INSERT? skip: keep it modelspace-direct for now.
    res["n_texts_total"] = len(texts)
    cjk_texts = [t for t in texts if CJK.search(t[0])]
    res["n_cjk_texts"] = len(cjk_texts)

    # assign each cjk text and each room-hint text to an (xcluster, ycluster) cell
    def which(clusters, v):
        for i, c in enumerate(clusters):
            if c["range"][0] <= v <= c["range"][1]:
                return i
        return -1

    cell_all = Counter()
    cell_room = Counter()
    cell_roomhint_samples = defaultdict(list)
    for txt, x, y, layer in cjk_texts:
        cell = (which(res["x_clusters"], x), which(res["y_clusters"], y))
        cell_all[cell] += 1
        if ROOM_HINT.search(txt):
            cell_room[cell] += 1
            if len(cell_roomhint_samples[cell]) < 8:
                cell_roomhint_samples[cell].append(txt)
    res["cjk_by_cell"] = {str(k): v for k, v in cell_all.most_common()}
    res["roomhint_by_cell"] = {str(k): v for k, v in cell_room.most_common()}
    res["roomhint_samples_by_cell"] = {str(k): v for k, v in cell_roomhint_samples.items()}

    # segment density by cell (which cell has most wall geometry)
    cell_segs = Counter()
    for mx, my, layer in seg_pts:
        cell = (which(res["x_clusters"], mx), which(res["y_clusters"], my))
        cell_segs[cell] += 1
    res["segs_by_cell"] = {str(k): v for k, v in cell_segs.most_common(12)}

    # pick AR cell = cell with most room-hint texts
    ar_cell = cell_room.most_common(1)[0][0] if cell_room else (cell_all.most_common(1)[0][0] if cell_all else None)
    res["ar_cell"] = list(ar_cell) if ar_cell else None

    if ar_cell is not None:
        xr = res["x_clusters"][ar_cell[0]]["range"] if ar_cell[0] >= 0 else [minx, maxx]
        yr = res["y_clusters"][ar_cell[1]]["range"] if ar_cell[1] >= 0 else [miny, maxy]

        # exact bbox of geometry inside that cell
        aminx = aminy = math.inf
        amaxx = amaxy = -math.inf
        layer_seg_in_cell = Counter()
        layer_bbox = {}
        for e in msp:
            t = e.dxftype()
            if t not in ("LINE", "LWPOLYLINE"):
                continue
            pts = list(ent_points(e))
            if not pts:
                continue
            mx = sum(p[0] for p in pts) / len(pts)
            my = sum(p[1] for p in pts) / len(pts)
            if xr[0] <= mx <= xr[1] and yr[0] <= my <= yr[1]:
                lay = e.dxf.layer
                layer_seg_in_cell[lay] += 1
                bb = bbox_of_points(pts)
                if lay in layer_bbox:
                    o = layer_bbox[lay]
                    layer_bbox[lay] = (min(o[0], bb[0]), min(o[1], bb[1]),
                                       max(o[2], bb[2]), max(o[3], bb[3]))
                else:
                    layer_bbox[lay] = bb
                aminx = min(aminx, bb[0]); amaxx = max(amaxx, bb[2])
                aminy = min(aminy, bb[1]); amaxy = max(amaxy, bb[3])
        res["ar_cell_bbox"] = None if aminx is math.inf else [round(aminx), round(aminy), round(amaxx), round(amaxy)]

        # d. wall/curtain layers inside AR cell
        wall_in_cell = {}
        for lay, n in layer_seg_in_cell.most_common():
            if WALL_PAT.search(lay):
                bb = layer_bbox[lay]
                wall_in_cell[lay] = {
                    "segments": n,
                    "bbox": [round(bb[0]), round(bb[1]), round(bb[2]), round(bb[3])],
                    "span": [round(bb[2] - bb[0]), round(bb[3] - bb[1])],
                }
        res["wall_layers_in_ar_cell"] = wall_in_cell
        res["top_seg_layers_in_ar_cell"] = dict(layer_seg_in_cell.most_common(25))

        # e. room-name texts inside AR cell: count + 30 samples
        in_cell_cjk = [(txt, x, y, lay) for (txt, x, y, lay) in cjk_texts
                       if xr[0] <= x <= xr[1] and yr[0] <= y <= yr[1]]
        res["n_cjk_in_ar_cell"] = len(in_cell_cjk)
        # prefer room-hint-looking ones first, then others
        hints = [t for t in in_cell_cjk if ROOM_HINT.search(t[0])]
        others = [t for t in in_cell_cjk if not ROOM_HINT.search(t[0])]
        samples = (hints[:20] + others[:10])[:30]
        res["cjk_samples_in_ar_cell"] = [
            {"text": txt[:40], "x": round(x), "y": round(y), "layer": lay}
            for txt, x, y, lay in samples
        ]
        # text layer distribution inside cell
        res["cjk_layers_in_ar_cell"] = dict(Counter(t[3] for t in in_cell_cjk).most_common(15))

    return res


def main():
    result = {}
    deep_path = os.path.join(BASE, "T4_1F.dxf")
    print("=== deep probe: T4_1F.dxf ===", flush=True)
    result["T4_1F_deep"] = probe_deep(deep_path)

    briefs = []
    for name in ("T4_2F.dxf", "T4_3F.dxf", "T4_4F.dxf", "T4_5F_roof.dxf"):
        print(f"=== brief probe: {name} ===", flush=True)
        briefs.append(probe_brief(os.path.join(BASE, name)))
    result["briefs"] = briefs

    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=1)
    print("written:", OUT_JSON)

    # console summary
    d = result["T4_1F_deep"]
    print("\n--- T4_1F summary ---")
    print("layers defined:", d["n_layers_defined"], " msp entities:", sum(d["layer_counts"].values()))
    print("msp bbox:", d["msp_bbox"])
    print("x_clusters:", json.dumps(d["x_clusters"]))
    print("y_clusters:", json.dumps(d["y_clusters"]))
    print("ar_cell:", d.get("ar_cell"), " ar_cell_bbox:", d.get("ar_cell_bbox"))
    print("wall layers in AR cell:", json.dumps(d.get("wall_layers_in_ar_cell", {}), ensure_ascii=False))
    print("cjk in AR cell:", d.get("n_cjk_in_ar_cell"))
    for b in briefs:
        print(b["file"], "layers:", b["n_layers"], "ents:", b["msp_entities"],
              "bbox:", b["bbox"], "cjk:", b["cjk_text_count"], "walls:", b["wall_like_layers"][:12] if isinstance(b["wall_like_layers"], list) else b["wall_like_layers"])


if __name__ == "__main__":
    main()
