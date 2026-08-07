# -*- coding: utf-8 -*-
"""云线批注审计 T3 — 第3步: 细节定案
1) 图例区全部文字(块名->型号映射证据);
2) 每朵真云内 viewer 相机(label/type/state/gb);
3) 3F带内5台未匹配符号 -> 最近3F viewer相机距离 + 局部坐标;
4) 屋面云#3(OH-01) 附近所有图层的 INSERT/文字;
5) 特殊图层(01监控放线未安装/TEL_MODI/01监控线)全部文字;
6) 全局去重匹配统计; 7) 重点相机 viewer 状态。
"""
import sys, io, json, math, re
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf
from ezdxf.math import Matrix44
from collections import Counter

DXF = r'C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T3.dxf'
ZIP = r'C:\监控管理max-shell\building_model\zip'
RAW = r'C:\监控管理max-shell\building_model\_cloudcheck_T3_raw.json'
ANA = r'C:\监控管理max-shell\building_model\_cloudcheck_T3_analysis.json'

raw = json.load(open(RAW, encoding='utf-8'))
ana = json.load(open(ANA, encoding='utf-8'))

FLOORS = ['T3_1F', 'T3_2F', 'T3_3F', 'T3_WM']
meta = {}; cams = {}
for fl in FLOORS:
    meta[fl] = json.load(open(ZIP + '\\%s_meta.json' % fl, encoding='utf-8'))
    cams[fl] = json.load(open(ZIP + '\\%s_cam_symbols.json' % fl, encoding='utf-8'))['cameras']

def to_world(fl, tx, ty):
    m = meta[fl]
    return tx + m['X0'], m['Y1'] - ty

print('== 0. 各层 viewer 全量 label/type/state ==')
for fl in FLOORS:
    print(' %s:' % fl)
    for c in sorted(cams[fl], key=lambda c: c['n']):
        print('   n=%-3s %-12s type=%-11s state=%-8s gb=%s draft=%s reserved=%s' % (
            c['n'], c.get('label') or '(无)', c.get('type'), c.get('state'),
            (c.get('gb') or '')[-6:] or '-', c.get('draft'), c.get('reserved')))

print('\n== 1. 图例区全部文字 ==')
doc = ezdxf.readfile(DXF)
msp = doc.modelspace()
SENT = 1e18

texts = []
ins_all = []   # 所有 INSERT 的世界坐标(任意图层)
def strip_mtext(s):
    s = re.sub(r'\\[A-Za-z][^;]*;', '', s)
    s = re.sub(r'[{}]', '', s)
    return s.replace('\\P', ' ').strip()

def walk(layout, m, depth=0, inblk=''):
    if depth > 8: return
    for e in layout:
        t = e.dxftype()
        if t == 'INSERT':
            try:
                em = e.matrix44()
                v = (m @ em).transform((0, 0, 0))
                if abs(v.x) < SENT and abs(v.y) < SENT:
                    ins_all.append({'blk': e.dxf.name, 'layer': e.dxf.layer, 'x': v.x, 'y': v.y})
            except Exception:
                continue
            blk = doc.blocks.get(e.dxf.name)
            if blk is not None: walk(blk, m @ em, depth + 1, e.dxf.name)
            for a in e.attribs:
                try:
                    s = a.dxf.text.strip()
                    if s:
                        p = a.dxf.insert
                        v = m.transform((p.x, p.y, 0))
                        if abs(v.x) < SENT:
                            texts.append({'kind': 'ATTRIB', 'layer': a.dxf.layer, 's': s, 'x': v.x, 'y': v.y})
                except Exception: pass
        elif t in ('TEXT', 'MTEXT'):
            try:
                s = e.dxf.text if t == 'TEXT' else strip_mtext(e.text)
                s = s.strip()
                if not s: continue
                p = e.dxf.insert
                v = m.transform((p.x, p.y, 0))
                if abs(v.x) < SENT:
                    texts.append({'kind': t, 'layer': e.dxf.layer, 's': s, 'x': v.x, 'y': v.y})
            except Exception: pass

walk(msp, Matrix44())

# 图例列: (x范围, y范围) 4个
LEGENDS = {'1F图例': (-108500, -103000, -662500, -656500),
           '2F图例': (-108500, -103000, -603500, -597000),
           '3F图例': (-103500, -99000, -544000, -539000),
           'WM图例': (-108500, -103000, -424900, -419000)}
for name, (x0, x1, y0, y1) in LEGENDS.items():
    print(' -- %s --' % name)
    rows = []
    for t in texts:
        if x0 <= t['x'] <= x1 and y0 <= t['y'] <= y1:
            rows.append(('T', t['y'], t['x'], t['s'], t['kind']))
    for i in ins_all:
        if x0 - 3500 <= i['x'] <= x1 and y0 <= i['y'] <= y1 and i['layer'] in ('01监控', '01监控放线未安装'):
            rows.append(('S', i['y'], i['x'], i['blk'], i['layer']))
    rows.sort(key=lambda r: -r[1])
    for k, y, x, s, extra in rows:
        print('   %s y=%-9.0f x=%-9.0f %s (%s)' % (k, y, x, s, extra))

print('\n== 2. 每朵真云内 viewer 相机 ==')
REAL = [0, 1, 2, 9, 3, 4, 5, 6, 7, 8]   # analysis 里的云序号(排除底图装饰弧)
crs = {c['i']: c for c in ana['cloud_report']}
for i in REAL:
    c = crs[i]
    bb = c['bbox']; fls = c['floors']
    print(' 云#%d [%s] bbox=(%.0f,%.0f)-(%.0f,%.0f) 帧=%s' % (i, c['layer'], bb[0], bb[1], bb[2], bb[3], fls))
    for fl in fls:
        for cam in cams[fl]:
            wx, wy = to_world(fl, cam['x'], cam['y'])
            if bb[0]-500 <= wx <= bb[2]+500 and bb[1]-500 <= wy <= bb[3]+500:
                print('   viewer[%s] n=%-3s %-12s type=%-11s state=%-8s gb=%s draft=%s' % (
                    fl, cam['n'], cam.get('label') or '(无)', cam.get('type'), cam.get('state'),
                    (cam.get('gb') or '')[-6:] or '-', cam.get('draft')))

print('\n== 3. 3F带内未匹配符号 -> 最近 viewer 相机 ==')
sus = [('防油烟摄像机', -150714, -536338), ('防油烟摄像机', -150508, -536886),
       ('半球摄像机', -133588, -537038), ('半球摄像机', -114564, -535228),
       ('半球摄像机', -124471, -535257)]
m3 = meta['T3_3F']
for blk, x, y in sus:
    tx, ty = x - m3['X0'], m3['Y1'] - y
    best = None
    for fl in FLOORS:
        for cam in cams[fl]:
            wx, wy = to_world(fl, cam['x'], cam['y'])
            d = math.dist((x, y), (wx, wy))
            if best is None or d < best[0]:
                best = (d, fl, cam)
    d, fl, cam = best
    print(' %s @世界(%.0f,%.0f) 3F局部(%.0f,%.0f)  最近viewer=%s n=%s %s type=%s d=%.0fmm' % (
        blk, x, y, tx, ty, fl, cam['n'], cam.get('label') or '(无)', cam.get('type'), d))
    # 最近编号文字
    nts = [t for t in texts if re.match(r'^(1F|2F|3F|屋面)[--]', t['s'])]
    nn = min(nts, key=lambda t: math.dist((t['x'], t['y']), (x, y)))
    print('    最近编号文字: %s @%.0fmm' % (nn['s'], math.dist((nn['x'], nn['y']), (x, y))))

print('\n== 4. 屋面云#3 附近所有INSERT/文字 (pad=2500) ==')
bb = crs[3]['bbox']
for i in ins_all:
    if bb[0]-2500 <= i['x'] <= bb[2]+2500 and bb[1]-2500 <= i['y'] <= bb[3]+2500:
        print('  INSERT %s [%s] @(%.0f,%.0f)' % (i['blk'], i['layer'], i['x'], i['y']))
for t in texts:
    if bb[0]-2500 <= t['x'] <= bb[2]+2500 and bb[1]-2500 <= t['y'] <= bb[3]+2500:
        print('  TEXT [%s] %s @(%.0f,%.0f)' % (t['layer'], t['s'], t['x'], t['y']))

print('\n== 5. 特殊图层全部文字 ==')
for lay in ('01监控放线未安装', 'TEL_MODI', '01监控线', 'E_Caption'):
    tt = [t for t in texts if t['layer'] == lay]
    print(' -- %s: %d 条 --' % (lay, len(tt)))
    for t in tt[:40]:
        print('   %s @(%.0f,%.0f)' % (t['s'][:80], t['x'], t['y']))

print('\n== 6. 全局去重匹配统计 ==')
cam_ins = raw['cam_inserts']
matched = set()
for fl in FLOORS:
    m = meta[fl]
    vc = [(to_world(fl, c['x'], c['y']), c) for c in cams[fl]]
    for idx, ci in enumerate(cam_ins):
        if not (m['X0'] <= ci['x'] <= m['X1'] and m['Y0'] <= ci['y'] <= m['Y1']): continue
        for (wx, wy), c in vc:
            if math.dist((ci['x'], ci['y']), (wx, wy)) < 100:
                matched.add(idx); break
print(' DXF 01监控符号总数=%d, 与viewer精确重合(<100mm)=%d, 未收录=%d' % (
    len(cam_ins), len(matched), len(cam_ins) - len(matched)))
unm = Counter()
for idx, ci in enumerate(cam_ins):
    if idx not in matched:
        unm[ci['blk']] += 1
print(' 未收录按块名:', dict(unm))

print('\n== 7. 预留摄像头块 4 个位置 ==')
for i in ins_all:
    if i['blk'] == '预留摄像头':
        print('  @(%.0f,%.0f) layer=%s' % (i['x'], i['y'], i['layer']))
