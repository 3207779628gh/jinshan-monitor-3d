# -*- coding: utf-8 -*-
"""
云线批注审计 · 室外总平面 · 第1步: 全图递归扫描 (只读诊断, 不改任何 zip 文件)
扫描内容:
  1) revision cloud 候选: 闭合多段线且绝大多数段带 bulge (任何图层/颜色, 含块内)
  2) 批注文字: TEXT/MTEXT/ATTRIB 递归展开 INSERT 并套变换矩阵, 关键词命中 + 指定图层全量
  3) 相机符号 INSERT: 块名含 摄像/球/枪/半球/人脸/equip 等
  4) 01监控 层点位编号文字全量
输出: _cloudcheck_outdoor_raw.json
"""
import sys, io, json, re, math
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
import ezdxf
from ezdxf.math import Matrix44

DXF = r'C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-室外.dxf'
OUT = r'C:\监控管理max\.claude\worktrees\wf_0a170caf-176-7\building_model\_cloudcheck_outdoor_raw.json'

KEYWORDS = ['新增','现场实际','实际是','实际为','实际安装','变更','取消','移位','改为','改成','换为',
            '半球','枪型','枪机','球机','快球','鹰眼','全景','更正','调整','增加','拆除','删除','注:','注：']
CAM_BLK_RE = re.compile(r'(摄像|球型|球机|球形|枪|半球|人脸|鹰眼|全景|equip|camera|cctv|dome|bullet)', re.I)
NUM_TXT_RE = re.compile(r'^室外[-—–]\w{2}[-—–]\d+')
FULL_TEXT_LAYERS = {'01监控', '智能化文字批注', 'E_Caption'}
CLOUD_LAYER_RE = re.compile(r'(云|REV|批注|VA|修改|CLOUD)', re.I)

print('loading DXF (110MB, 请稍候)...', flush=True)
doc = ezdxf.readfile(DXF)
print('loaded. layers=%d blocks=%d' % (len(doc.layers), len(list(doc.blocks))), flush=True)

layers_all = [ly.dxf.name for ly in doc.layers]
layers_cloudish = [n for n in layers_all if CLOUD_LAYER_RE.search(n)]

# ---------- 第一遍: 给每个块定义打"是否值得深入"标记 (含传递闭包) ----------
blk_info = {}
for blk in doc.blocks:
    name = blk.name
    has_txt = False; has_cloudcand = False; child = set(); cam_ins = False
    for e in blk:
        t = e.dxftype()
        if t in ('TEXT','MTEXT','ATTDEF'):
            has_txt = True
        elif t == 'INSERT':
            child.add(e.dxf.name)
            if CAM_BLK_RE.search(e.dxf.name or ''): cam_ins = True
        elif t == 'LWPOLYLINE':
            try:
                pts = e.get_points('xyb')
                if len(pts) >= 6:
                    nb = sum(1 for p in pts if abs(p[2]) > 0.15)
                    if nb >= max(4, int(0.6*len(pts))): has_cloudcand = True
            except Exception: pass
        elif t == 'POLYLINE':
            try:
                vs = list(e.vertices)
                if len(vs) >= 6:
                    nb = sum(1 for v in vs if abs(v.dxf.bulge) > 0.15)
                    if nb >= max(4, int(0.6*len(vs))): has_cloudcand = True
            except Exception: pass
    blk_info[name] = dict(txt=has_txt, cloud=has_cloudcand, child=child, cam=cam_ins)

# 传递闭包: interesting = 自身有货 或 子块 interesting 或 子块名匹配相机
interesting = {}
def calc(name, stack=()):
    if name in interesting: return interesting[name]
    if name in stack: return False
    info = blk_info.get(name)
    if info is None: return False
    r = info['txt'] or info['cloud'] or info['cam']
    if not r:
        for c in info['child']:
            if CAM_BLK_RE.search(c) or calc(c, stack+(name,)):
                r = True; break
    interesting[name] = r
    return r
for n in blk_info: calc(n)
print('blocks interesting: %d / %d' % (sum(1 for v in interesting.values() if v), len(blk_info)), flush=True)

# ---------- 第二遍: 递归 walk, 套累积变换 ----------
texts = []       # 关键词命中 or 指定图层 or 点位编号格式
clouds = []      # revision cloud 候选
cam_inserts = [] # 相机符号
txt_layer_count = {}
stats = dict(visited=0, max_depth=0)

def add_text(s, layer, x, y, h, depth, etype):
    s = (s or '').strip()
    if not s: return
    txt_layer_count[layer] = txt_layer_count.get(layer, 0) + 1
    hit_kw = [k for k in KEYWORDS if k in s]
    if hit_kw or layer in FULL_TEXT_LAYERS or NUM_TXT_RE.match(s) or CLOUD_LAYER_RE.search(layer):
        texts.append(dict(t=s, layer=layer, x=round(x,1), y=round(y,1), h=round(h,1),
                          d=depth, et=etype, kw=hit_kw))

def poly_check(pts_xyb, closed, layer, aci, rgb, m, depth, etype):
    n = len(pts_xyb)
    if n < 6: return
    nb = sum(1 for p in pts_xyb if abs(p[2]) > 0.15)
    if nb < max(4, int(0.6*n)): return
    if not closed and nb < max(8, int(0.85*n)): return  # 非闭合的要求更严
    xs=[]; ys=[]
    for p in pts_xyb:
        v = m.transform((p[0], p[1], 0))
        xs.append(v.x); ys.append(v.y)
    w = max(xs)-min(xs); hgt = max(ys)-min(ys)
    if w < 500 or hgt < 500: return          # 太小(<0.5m) 不是变更云
    if w > 200000 or hgt > 200000: return    # 太大(>200m) 是围边装饰线
    clouds.append(dict(layer=layer, aci=aci, rgb=rgb, n=n, nb=nb, closed=bool(closed),
                       et=etype, d=depth,
                       bbox=[round(min(xs),1), round(min(ys),1), round(max(xs),1), round(max(ys),1)]))

def walk(layout, m, depth=0):
    stats['visited'] += 1
    stats['max_depth'] = max(stats['max_depth'], depth)
    if depth > 10: return
    for e in layout:
        t = e.dxftype()
        try:
            if t == 'INSERT':
                # 收 ATTRIB
                for a in e.attribs:
                    try:
                        p = a.dxf.insert; v = m.transform((p.x, p.y, 0))
                        add_text(a.dxf.text, a.dxf.layer, v.x, v.y,
                                 float(a.dxf.height or 0), depth, 'ATTRIB')
                    except Exception: pass
                name = e.dxf.name or ''
                if CAM_BLK_RE.search(name):
                    p = e.dxf.insert; v = m.transform((p.x, p.y, 0))
                    try: rot = float(e.dxf.rotation)
                    except Exception: rot = 0.0
                    cam_inserts.append(dict(blk=name, layer=e.dxf.layer,
                                            x=round(v.x,1), y=round(v.y,1),
                                            rot=round(rot,1), d=depth))
                if interesting.get(name):
                    try: em = e.matrix44()
                    except Exception: continue
                    blk = doc.blocks.get(name)
                    if blk is not None:
                        walk(blk, em @ m, depth+1)   # 行向量约定: 先内层后外层
            elif t == 'TEXT':
                p = e.dxf.insert; v = m.transform((p.x, p.y, 0))
                add_text(e.dxf.text, e.dxf.layer, v.x, v.y, float(e.dxf.height or 0), depth, 'TEXT')
            elif t == 'MTEXT':
                p = e.dxf.insert; v = m.transform((p.x, p.y, 0))
                try: s = e.plain_text()
                except Exception: s = e.text
                add_text(s, e.dxf.layer, v.x, v.y, float(e.dxf.char_height or 0), depth, 'MTEXT')
            elif t == 'LWPOLYLINE':
                pts = e.get_points('xyb')
                aci = int(e.dxf.color)
                rgb = e.rgb if e.dxf.hasattr('true_color') else None
                poly_check(pts, e.closed, e.dxf.layer, aci,
                           list(rgb) if rgb else None, m, depth, t)
            elif t == 'POLYLINE' and e.is_2d_polyline:
                pts = [(v.dxf.location.x, v.dxf.location.y, v.dxf.bulge) for v in e.vertices]
                aci = int(e.dxf.color)
                rgb = e.rgb if e.dxf.hasattr('true_color') else None
                poly_check(pts, e.is_closed, e.dxf.layer, aci,
                           list(rgb) if rgb else None, m, depth, t)
        except Exception:
            pass

walk(doc.modelspace(), Matrix44())
print('walk done. visited=%d maxdepth=%d' % (stats['visited'], stats['max_depth']), flush=True)
print('texts kept=%d  clouds=%d  cam_inserts=%d' % (len(texts), len(clouds), len(cam_inserts)), flush=True)

out = dict(layers_all=layers_all, layers_cloudish=layers_cloudish,
           txt_layer_count=txt_layer_count, texts=texts, clouds=clouds,
           cam_inserts=cam_inserts, stats=stats)
json.dump(out, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False)
print('saved ->', OUT, flush=True)
