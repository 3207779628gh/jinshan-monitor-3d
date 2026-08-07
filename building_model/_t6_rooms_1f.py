# -*- coding: utf-8 -*-
"""T6 1F 房间名: 直接从安防底图块 T6栋01层底图 炸出的中文 TEXT 取(已在安防frame, 与base/cam同帧, 零变换).
   tx=x-X0, ty=Y1-y (安防meta). 排除 '上'/'下' 等单字方向注记. -> zip\T6_1F_rooms.json"""
import ezdxf, sys, io, json, re, logging
logging.disable(logging.WARNING)
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SECU=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_secu.dxf"
META=json.load(open(r'C:\监控管理max-shell\building_model\zip\T6_1F_meta.json',encoding='utf-8'))
X0,Y1,W,H=META['X0'],META['Y1'],META['W'],META['H']
Y_LO,Y_HI,X_LO,X_HI=28000,62000,125000,205000
SKIP={'上','下','左','右','上空'}  # 方向/剖面注记
doc=ezdxf.readfile(SECU); msp=doc.modelspace()
rooms=[]
for ins in msp.query('INSERT'):
    if ins.dxf.layer!='01底图': continue
    if '01层底图' not in ins.dxf.name and '01F底图' not in ins.dxf.name: continue
    try:
        for ve in ins.virtual_entities():
            if ve.dxftype() not in ('TEXT','MTEXT'): continue
            txt=((ve.dxf.text if ve.dxftype()=='TEXT' else ve.text) or '').strip()
            txt=re.sub(r'[{}]','',txt).strip()
            if not txt or len(txt)>10 or txt in SKIP: continue
            if not any('一'<=c<='鿿' for c in txt): continue
            p=ve.dxf.insert; x,y=float(p[0]),float(p[1])
            if not(X_LO<=x<=X_HI and Y_LO<=y<=Y_HI): continue
            tx=round(x-X0,1); ty=round(Y1-y,1)
            if not(0<=tx<=W and 0<=ty<=H): continue
            rooms.append({'n':txt,'x':tx,'y':ty})
    except: pass
# 去重(同名同位)
seen=set(); uniq=[]
for r in rooms:
    k=(r['n'],round(r['x']/500),round(r['y']/500))
    if k in seen: continue
    seen.add(k); uniq.append(r)
json.dump(uniq,open(r'C:\监控管理max-shell\building_model\zip\T6_1F_rooms.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
print(f"房间名 {len(uniq)} 个 (安防frame, 与base/cam同帧) -> zip\\T6_1F_rooms.json")
for r in sorted(uniq,key=lambda r:r['x']): print(f"  tx({r['x']:.0f},{r['y']:.0f}) {r['n']}")
