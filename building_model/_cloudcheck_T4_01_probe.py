# -*- coding: utf-8 -*-
"""云线批注审计 T4 · step1: DXF 概况探查 — 图层清单/文字图层/块名统计"""
import sys, io, collections
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf

DXF = r'C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T4.dxf'
doc = ezdxf.readfile(DXF)

print('== 图层(含 云/REV/批注/VA/修改/CLOUD 关键) ==')
kw = ('云', 'REV', '批注', 'VA', '修改', 'CLOUD', 'MARK', '变更')
for la in doc.layers:
    name = la.dxf.name
    up = name.upper()
    hit = any(k in up or k in name for k in kw)
    if hit:
        print('  [HIT]', name, 'color=', la.dxf.color)
print('全部图层数:', len(doc.layers))

msp = doc.modelspace()
tcnt = collections.Counter()
pl_by_layer = collections.Counter()
ins_by_block = collections.Counter()
for e in msp:
    t = e.dxftype()
    if t in ('TEXT', 'MTEXT'):
        tcnt[e.dxf.layer] += 1
    elif t in ('LWPOLYLINE', 'POLYLINE'):
        pl_by_layer[e.dxf.layer] += 1
    elif t == 'INSERT':
        ins_by_block[e.dxf.name] += 1

print('\n== modelspace 文字按图层 top30 ==')
for k, v in tcnt.most_common(30):
    print('  %-30s %d' % (k, v))
print('\n== modelspace 多段线按图层 top30 ==')
for k, v in pl_by_layer.most_common(30):
    print('  %-30s %d' % (k, v))
print('\n== modelspace INSERT 块名 top40 ==')
for k, v in ins_by_block.most_common(40):
    print('  %-40s %d' % (k, v))
