# -*- coding: utf-8 -*-
"""云线批注审计 T3 — 第4步: 收尾查证
1) 01情况说明 层全部文字; 2) EQUIP-安防 层全部 INSERT(找漏收相机, 特别是 $equip$00002969 OH鹰眼);
3) 云#4/#5(桥架E_Caption云) 周边内容; 4) 全图找块名含'摄像'的任意层 INSERT。
"""
import sys, io, json, math, re
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf
from ezdxf.math import Matrix44
from collections import Counter

DXF = r'C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T3.dxf'
ZIP = r'C:\监控管理max-shell\building_model\zip'
FLOORS = ['T3_1F', 'T3_2F', 'T3_3F', 'T3_WM']
meta = {fl: json.load(open(ZIP + '\\%s_meta.json' % fl, encoding='utf-8')) for fl in FLOORS}

def which_floor(x, y):
    r = [fl for fl in FLOORS if meta[fl]['X0'] <= x <= meta[fl]['X1'] and meta[fl]['Y0'] <= y <= meta[fl]['Y1']]
    return '/'.join(r) or '(帧外)'

doc = ezdxf.readfile(DXF)
SENT = 1e18
ins, txt = [], []

def strip_mtext(s):
    s = re.sub(r'\\[A-Za-z][^;]*;', '', s)
    return re.sub(r'[{}]', '', s).replace('\\P', ' ').strip()

def walk(layout, m, depth=0):
    if depth > 8: return
    for e in layout:
        t = e.dxftype()
        if t == 'INSERT':
            try:
                em = e.matrix44()
                v = (m @ em).transform((0, 0, 0))
                if abs(v.x) < SENT: ins.append({'blk': e.dxf.name, 'layer': e.dxf.layer, 'x': v.x, 'y': v.y})
            except Exception: continue
            blk = doc.blocks.get(e.dxf.name)
            if blk is not None: walk(blk, m @ em, depth + 1)
            for a in e.attribs:
                try:
                    s = a.dxf.text.strip()
                    if s:
                        v = m.transform((a.dxf.insert.x, a.dxf.insert.y, 0))
                        if abs(v.x) < SENT: txt.append({'layer': a.dxf.layer, 's': s, 'x': v.x, 'y': v.y})
                except Exception: pass
        elif t in ('TEXT', 'MTEXT'):
            try:
                s = e.dxf.text if t == 'TEXT' else strip_mtext(e.text)
                s = s.strip()
                if s:
                    v = m.transform((e.dxf.insert.x, e.dxf.insert.y, 0))
                    if abs(v.x) < SENT: txt.append({'layer': e.dxf.layer, 's': s, 'x': v.x, 'y': v.y})
            except Exception: pass

walk(doc.modelspace(), Matrix44())

print('== 1. 01情况说明 层全部文字 ==')
for t in txt:
    if t['layer'] == '01情况说明':
        print('  %s @(%.0f,%.0f) 帧=%s' % (t['s'], t['x'], t['y'], which_floor(t['x'], t['y'])))

print('\n== 2. EQUIP-安防 层全部 INSERT ==')
cnt = Counter()
for i in ins:
    if i['layer'] == 'EQUIP-安防':
        cnt[i['blk']] += 1
print('  块名计数:', dict(cnt))
for i in ins:
    if i['layer'] == 'EQUIP-安防' and '2969' in i['blk']:
        print('  $equip$00002969 @(%.0f,%.0f) 帧=%s' % (i['x'], i['y'], which_floor(i['x'], i['y'])))

print('\n== 2b. $equip$00002969 任意层全部实例 ==')
for i in ins:
    if i['blk'] == '$equip$00002969':
        print('  @(%.0f,%.0f) layer=%s 帧=%s' % (i['x'], i['y'], i['layer'], which_floor(i['x'], i['y'])))
print('  块解剖:')
blk = doc.blocks.get('$equip$00002969')
if blk:
    tc = Counter(e.dxftype() for e in blk)
    print('  ', dict(tc))

print('\n== 3. 云#4/#5 (桥架E_Caption云) 周边 pad=2000 ==')
for name, bb in [('云#4', (-135580, -555953, -134113, -555049)), ('云#5', (-135580, -563728, -134113, -562823))]:
    print(' %s:' % name)
    for i in ins:
        if bb[0]-2000 <= i['x'] <= bb[2]+2000 and bb[1]-2000 <= i['y'] <= bb[3]+2000:
            print('   INSERT %s [%s] @(%.0f,%.0f)' % (i['blk'], i['layer'], i['x'], i['y']))
    for t in txt:
        if bb[0]-2000 <= t['x'] <= bb[2]+2000 and bb[1]-2000 <= t['y'] <= bb[3]+2000:
            print('   TEXT [%s] %s @(%.0f,%.0f)' % (t['layer'], t['s'][:60], t['x'], t['y']))

print('\n== 4. 块名含"摄像"的任意层 INSERT 汇总(层×块) ==')
c2 = Counter()
for i in ins:
    if '摄像' in i['blk'] or i['blk'] in ('$equip$00002965', '$equip$00002731', '$equip$00002969'):
        c2[(i['layer'], i['blk'])] += 1
for (lay, b), n in sorted(c2.items()):
    print('  %-24s %-24s %d' % (lay, b, n))
