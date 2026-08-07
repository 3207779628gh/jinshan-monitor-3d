# -*- coding: utf-8 -*-
"""T6 3-13F 房间名: 从【总平底图】T6_3-13F.dxf 下簇 Y[-95000,-75000] 炸出中文 TEXT(核心筒房间名).
   总平帧 = 与新 base/cam 同帧(已 align_wall 配准到此帧). tx=x-X0, ty=Y1-y (总平 meta).
   排除: 门号防火标(FM丙/FM甲...)、方向注记、纯设备无意义条目. -> zip\T6_3-13F_rooms.json"""
import ezdxf, sys, io, json, re, logging
logging.disable(logging.WARNING)
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
B=r"C:\监控管理max-shell\building_model"
SRC=B+r"\_dwg_t6_out\T6_3-13F.dxf"
META=json.load(open(B+r'\zip\T6_3-13F_meta.json',encoding='utf-8'))
X0,Y1,W,H=META['X0'],META['Y1'],META['W'],META['H']
YLO,YHI=-95000,-75000
SKIP={'上','下','左','右','上空','盲道提示牌'}
# 门号防火标 FM甲/FM乙/FM丙 + 数字, 不是房间名
def is_room(t):
    if t in SKIP: return False
    if re.match(r'^FM[甲乙丙]?\d',t): return False   # 防火门编号
    if not any('一'<=c<='鿿' for c in t): return False
    if len(t)>10 or len(t)<2: return False
    return True
doc=ezdxf.readfile(SRC); msp=doc.modelspace()
found=[]
def grab(e,depth=0):
    t=e.dxftype()
    if t in ('TEXT','MTEXT'):
        try:
            txt=((e.dxf.text if t=='TEXT' else e.text) or '').strip()
            txt=re.sub(r'[{}\\][^;]*;?','',txt); txt=re.sub(r'[{}]','',txt).strip()
            p=e.dxf.insert
            if YLO<=p[1]<=YHI and is_room(txt):
                tx=round(p[0]-X0,1); ty=round(Y1-p[1],1)
                if 0<=tx<=W and 0<=ty<=H: found.append({'n':txt,'x':tx,'y':ty})
        except Exception: pass
    elif t=='INSERT' and depth<3:
        try:
            for ve in e.virtual_entities(): grab(ve,depth+1)
        except Exception: pass
for e in msp: grab(e)
# 去重(同名同位)
seen=set(); uniq=[]
for r in found:
    k=(r['n'],round(r['x']/400),round(r['y']/400))
    if k in seen: continue
    seen.add(k); uniq.append(r)
json.dump(uniq,open(B+r'\zip\T6_3-13F_rooms.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
print(f"房间名 {len(uniq)} 个 (总平帧, 与base/cam同帧) -> zip\\T6_3-13F_rooms.json")
for r in sorted(uniq,key=lambda r:r['x']): print(f"  tx({r['x']:.0f},{r['y']:.0f}) {r['n']}")
