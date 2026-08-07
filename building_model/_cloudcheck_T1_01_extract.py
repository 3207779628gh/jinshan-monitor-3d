# -*- coding: utf-8 -*-
"""云线批注审计 T1 (1号楼) - 第1步: 全量抽取
从 2-secu-安防平面-T1.dxf 递归展开 INSERT(套变换矩阵), 抽取:
  1) 所有 TEXT/MTEXT/ATTRIB 文字 (世界坐标+图层+颜色+高度)
  2) 所有闭合 LWPOLYLINE/POLYLINE, 记录 bulge 段占比 -> 云线候选
  3) 相机符号等 INSERT: 块名+世界坐标+图层
缓存到 _cloudcheck_T1_cache.json, 后续步骤不再碰 134MB DXF。
"""
import sys, io, json
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf
from ezdxf.math import Matrix44

SRC = r'C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T1.dxf'
OUT = r'C:\监控管理max\.claude\worktrees\wf_0a170caf-176-3\building_model\_cloudcheck_T1_cache.json'

print('loading', SRC, '...')
doc = ezdxf.readfile(SRC)
print('loaded. layers:', len(doc.layers))

texts = []      # {t, x, y, layer, h, color, kind, depth, path}
polys = []      # {layer, color, closed, nseg, nbulge, bbox, depth, path}
inserts = []    # {name, x, y, layer, rot, depth, path}

def clean_mtext(s):
    import re
    s = re.sub(r'\\[A-Za-z][^;]*;', '', s)
    s = s.replace('\\P', ' ').replace('{', '').replace('}', '')
    s = re.sub(r'\\[A-Za-z]', '', s)
    return s.strip()

def ent_color(e):
    try:
        return e.dxf.color
    except Exception:
        return None

SENT = 1e18

def walk(layout, m, depth=0, path=''):
    if depth > 8:
        return
    for e in layout:
        t = e.dxftype()
        try:
            if t == 'INSERT':
                name = e.dxf.name
                try:
                    em = e.matrix44()
                except Exception:
                    continue
                mm = m @ em
                try:
                    p = e.dxf.insert
                    v = m.transform((p.x, p.y, 0))
                    if abs(v.x) < SENT and abs(v.y) < SENT:
                        inserts.append({'name': name, 'x': round(v.x, 1), 'y': round(v.y, 1),
                                        'layer': e.dxf.layer, 'rot': round(getattr(e.dxf, 'rotation', 0) or 0, 1),
                                        'depth': depth, 'path': path})
                except Exception:
                    pass
                blk = doc.blocks.get(name)
                if blk is not None:
                    walk(blk, mm, depth + 1, path + '/' + name)
                for a in e.attribs:
                    try:
                        s = a.dxf.text.strip()
                        if not s:
                            continue
                        p = a.dxf.insert
                        v = m.transform((p.x, p.y, 0))
                        if abs(v.x) < SENT and abs(v.y) < SENT:
                            texts.append({'t': s, 'x': round(v.x, 1), 'y': round(v.y, 1),
                                          'layer': a.dxf.layer, 'h': round(getattr(a.dxf, 'height', 0) or 0, 1),
                                          'color': ent_color(a), 'kind': 'ATTRIB', 'depth': depth, 'path': path})
                    except Exception:
                        pass
            elif t in ('TEXT', 'MTEXT'):
                s = e.dxf.text.strip() if t == 'TEXT' else clean_mtext(e.text)
                if not s:
                    continue
                p = e.dxf.insert
                v = m.transform((p.x, p.y, 0))
                if abs(v.x) < SENT and abs(v.y) < SENT:
                    texts.append({'t': s, 'x': round(v.x, 1), 'y': round(v.y, 1),
                                  'layer': e.dxf.layer,
                                  'h': round(getattr(e.dxf, 'char_height' if t == 'MTEXT' else 'height', 0) or 0, 1),
                                  'color': ent_color(e), 'kind': t, 'depth': depth, 'path': path})
            elif t == 'LWPOLYLINE':
                pts = e.get_points('xyb')
                n = len(pts)
                if n < 4:
                    continue
                nb = sum(1 for (_, _, b) in pts if abs(b) > 1e-6)
                xs = []; ys = []
                bad = False
                for (x, y, b) in pts:
                    v = m.transform((x, y, 0))
                    if abs(v.x) > SENT or abs(v.y) > SENT:
                        bad = True; break
                    xs.append(v.x); ys.append(v.y)
                if bad or not xs:
                    continue
                polys.append({'layer': e.dxf.layer, 'color': ent_color(e),
                              'closed': bool(e.closed), 'nseg': n, 'nbulge': nb,
                              'bbox': [round(min(xs), 1), round(min(ys), 1), round(max(xs), 1), round(max(ys), 1)],
                              'depth': depth, 'path': path})
            elif t == 'POLYLINE':
                try:
                    if e.get_mode() != 'AcDb2dPolyline':
                        continue
                except Exception:
                    continue
                vs = list(e.vertices)
                n = len(vs)
                if n < 4:
                    continue
                nb = 0
                xs = []; ys = []
                bad = False
                for vv in vs:
                    b = getattr(vv.dxf, 'bulge', 0) or 0
                    if abs(b) > 1e-6:
                        nb += 1
                    p = vv.dxf.location
                    v = m.transform((p.x, p.y, 0))
                    if abs(v.x) > SENT or abs(v.y) > SENT:
                        bad = True; break
                    xs.append(v.x); ys.append(v.y)
                if bad or not xs:
                    continue
                polys.append({'layer': e.dxf.layer, 'color': ent_color(e),
                              'closed': bool(e.is_closed), 'nseg': n, 'nbulge': nb,
                              'bbox': [round(min(xs), 1), round(min(ys), 1), round(max(xs), 1), round(max(ys), 1)],
                              'depth': depth, 'path': path})
        except Exception:
            continue

walk(doc.modelspace(), Matrix44())
print('texts:', len(texts), ' polys:', len(polys), ' inserts:', len(inserts))

import collections
lay_t = collections.Counter(x['layer'] for x in texts)
lay_p = collections.Counter(x['layer'] for x in polys)
lay_i = collections.Counter(x['layer'] for x in inserts)
blk_i = collections.Counter(x['name'] for x in inserts)

json.dump({'texts': texts, 'polys': polys, 'inserts': inserts},
          open(OUT, 'w', encoding='utf-8'), ensure_ascii=False)
print('cache ->', OUT)

print('\n== text layers top30 ==')
for k, v in lay_t.most_common(30):
    print(' %6d  %s' % (v, k))
print('\n== poly layers top40 ==')
for k, v in lay_p.most_common(40):
    print(' %6d  %s' % (v, k))
print('\n== insert layers top30 ==')
for k, v in lay_i.most_common(30):
    print(' %6d  %s' % (v, k))
print('\n== insert block names top60 ==')
for k, v in blk_i.most_common(60):
    print(' %6d  %s' % (v, k))
