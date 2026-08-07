# -*- coding: utf-8 -*-
"""从安防DXF的4F框窗口[146000,226000,-49000,33000]重提摄像头(原始安防坐标)+ 最近标签"""
import ezdxf,sys,io,json,math
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
print("载入安防DXF...")
doc=ezdxf.readfile(r'dxf_out\2-secu-安防平面-T1.dxf'); msp=doc.modelspace()
BX0,BX1,BY0,BY1=146000,226000,-49000,33000
def inb(x,y): return BX0<=x<=BX1 and BY0<=y<=BY1
# 1) 摄像头 INSERT (层 01监控)
cams=[]
for e in msp.query('INSERT'):
    if e.dxf.layer!='01监控': continue
    try: x,y=e.dxf.insert.x,e.dxf.insert.y
    except: continue
    if not inb(x,y): continue
    cams.append({'x':x,'y':y,'rot':float(getattr(e.dxf,'rotation',0) or 0),'block':e.dxf.name,'label':None})
print("01监控摄像头:",len(cams))
# 2) 所有TEXT/MTEXT (含层) 作为候选标签
texts=[]
for e in msp.query('TEXT MTEXT'):
    try:
        x,y=(e.dxf.insert.x,e.dxf.insert.y)
    except: continue
    if not inb(x,y): continue
    t=e.plain_text() if e.dxftype()=='MTEXT' else e.dxf.text
    t=(t or '').strip()
    if t: texts.append((x,y,t,e.dxf.layer))
print("候选文字:",len(texts))
# 3) 每个摄像头匹配最近的"像点位号"的文字(含 JK/F- 或纯编号), 半径4000
import re
def looks_label(t): return bool(re.search(r'[A-Za-z]{1,3}[-]?\d', t)) or bool(re.search(r'\dJK\d', t,re.I)) or ('JK' in t.upper())
for c in cams:
    best=None;bd=4000
    for (x,y,t,lay) in texts:
        if not looks_label(t): continue
        d=math.hypot(x-c['x'],y-c['y'])
        if d<bd: bd=d;best=t
    c['label']=best
labeled=sum(1 for c in cams if c['label'])
print(f"匹配到标签 {labeled}/{len(cams)}")
# 原始坐标范围
xs=[c['x'] for c in cams]; ys=[c['y'] for c in cams]
print(f"原始安防X[{min(xs):.0f},{max(xs):.0f}] Y[{min(ys):.0f},{max(ys):.0f}]")
print("样例标签:",[c['label'] for c in cams if c['label']][:12])
print("block分布:")
from collections import Counter
for b,n in Counter(c['block'] for c in cams).most_common(): print(f"   {n:3d} {b}")
json.dump(cams,open('raw_cam_4f.json','w',encoding='utf-8'),ensure_ascii=False)
print("-> raw_cam_4f.json")
