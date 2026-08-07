# -*- coding: utf-8 -*-
"""T6 15F 房间名: 从安防底图块 T6栋15F底图 递归炸出的中文 TEXT 取(安防frame, 与base/cam同帧).
   tx=x-X0, ty=Y1-y. 排除方向注记. -> zip\T6_15F_rooms.json"""
import ezdxf, sys, io, json, re, logging
logging.disable(logging.WARNING)
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
SECU=r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_secu.dxf"
META=json.load(open(r'C:\监控管理max-shell\building_model\zip\T6_15F_meta.json',encoding='utf-8'))
X0,Y1,W,H=META['X0'],META['Y1'],META['W'],META['H']
Y_LO,Y_HI,X_LO,X_HI=332000,356000,150000,205000
SKIP={'上','下','左','右','上空','下空'}
doc=ezdxf.readfile(SECU); msp=doc.modelspace()
rooms=[]
def recurse(ins, depth=0):
    try:
        for ve in ins.virtual_entities():
            t=ve.dxftype()
            if t=='INSERT': recurse(ve, depth+1); continue
            if t not in ('TEXT','MTEXT'): continue
            txt=((ve.dxf.text if t=='TEXT' else ve.text) or '').strip()
            txt=re.sub(r'[{}\\]','',txt); txt=re.sub(r'\\[A-Za-z][^;]*;','',txt).strip()
            if not txt or len(txt)>10 or txt in SKIP: continue
            if not any('一'<=c<='鿿' for c in txt): continue
            p=ve.dxf.insert; x,y=float(p[0]),float(p[1])
            if not(X_LO<=x<=X_HI and Y_LO<=y<=Y_HI): continue
            tx=round(x-X0,1); ty=round(Y1-y,1)
            if not(0<=tx<=W and 0<=ty<=H): continue
            rooms.append({'n':txt,'x':tx,'y':ty})
    except: pass
for ins in msp.query('INSERT'):
    if ins.dxf.layer!='01底图': continue
    if '15F底图' not in ins.dxf.name: continue
    recurse(ins)
seen=set(); uniq=[]
for r in rooms:
    k=(r['n'],round(r['x']/500),round(r['y']/500))
    if k in seen: continue
    seen.add(k); uniq.append(r)
json.dump(uniq,open(r'C:\监控管理max-shell\building_model\zip\T6_15F_rooms.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
print(f"房间名 {len(uniq)} 个 -> zip\\T6_15F_rooms.json")
for r in sorted(uniq,key=lambda r:r['x']): print(f"  tx({r['x']:.0f},{r['y']:.0f}) {r['n']}")
