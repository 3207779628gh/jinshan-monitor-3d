# -*- coding: utf-8 -*-
"""
T6 restyle 1F 图层普查:探查安防图 T6_secu.dxf 结构,确认换全要素底图的数据源。
目标回答 3 个问题:
 1) msp 顶层有没有 `T6栋01层底图` 块? 它内部递归各图层实体数(有没有 F-FURN/F-SAN/STAIR 家具洁具楼梯)?
 2) msp 里 BASE 层(recipe v2 §1F 说含完整闭合外墙 4488线)在哪、多少段、bbox?
 3) 中文 TEXT(房间名候选)有哪些、世界坐标落点?
安防帧 X0=129500 Y0=31500 W=73000 H=31000 (与既有 cam_symbols 同帧)。只读,不改任何坐标。
"""
import sys, io, time, re
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf
from collections import defaultdict, Counter

SRC = r"C:\监控管理max-shell\building_model\_dwg_t6_out\T6_secu.dxf"
BASE_BLOCK = 'T6栋01层底图'
FR = (129500.0, 31500.0, 73000.0, 31000.0)   # X0,Y0,W,H
FRAMEBOX = (FR[0], FR[1], FR[0]+FR[2], FR[1]+FR[3])
GEOM = ('LINE','LWPOLYLINE','ARC','CIRCLE','POLYLINE','ELLIPSE','SPLINE','HATCH','SOLID','3DFACE')
CJK = re.compile(r'[一-鿿]')

def inb(x,y,box): return box[0]<=x<=box[2] and box[1]<=y<=box[3]
def xf(m,x,y):
    v=m.transform((x,y,0)); return (v.x,v.y)

class Acc:
    __slots__=('n','nin','mnx','mny','mxx','mxy','types')
    def __init__(self):
        self.n=0;self.nin=0;self.mnx=self.mny=1e18;self.mxx=self.mxy=-1e18;self.types=Counter()
    def track(self,x,y):
        if x<self.mnx:self.mnx=x
        if y<self.mny:self.mny=y
        if x>self.mxx:self.mxx=x
        if y>self.mxy:self.mxy=y

def rep_point(e,m):
    t=e.dxftype()
    try:
        if t=='LINE': return xf(m,e.dxf.start.x,e.dxf.start.y)
        if t=='LWPOLYLINE':
            p=e.get_points()[0]; return xf(m,p[0],p[1])
        if t=='POLYLINE':
            v=e.vertices[0]; return xf(m,v.dxf.location.x,v.dxf.location.y)
        if t in ('ARC','CIRCLE','ELLIPSE'):
            c=e.dxf.center; return xf(m,c.x,c.y)
        if t=='SPLINE':
            cp=list(e.control_points)[0]; return xf(m,cp[0],cp[1])
        if t in ('SOLID','3DFACE'): return xf(m,e.dxf.vtx0.x,e.dxf.vtx0.y)
        if t=='HATCH':
            try:
                for v in e.paths[0].vertices: return xf(m,v[0],v[1])
            except Exception: return None
    except Exception: return None
    return None

blocklayers=defaultdict(Acc)   # 块内递归图层
blocks_seen=Counter()
texts=[]                       # (content, wx, wy, layer)

def recurse(doc,blk,m,depth=0):
    if depth>9: return
    for e in blk:
        t=e.dxftype()
        if t=='INSERT':
            nm=e.dxf.name; blocks_seen[nm]+=1
            try: em=e.matrix44()
            except Exception: continue
            try: sub=doc.blocks.get(nm)
            except Exception: sub=None
            if sub is not None: recurse(doc,sub,m@em,depth+1)
        elif t in ('TEXT','MTEXT'):
            try:
                c=e.plain_text() if t=='MTEXT' else e.dxf.text
            except Exception:
                c=getattr(e.dxf,'text','')
            if c and CJK.search(c):
                try:
                    ip=e.dxf.insert; p=xf(m,ip.x,ip.y)
                except Exception:
                    p=(0,0)
                texts.append((c.strip(),p[0],p[1],e.dxf.layer))
        elif t in GEOM:
            a=blocklayers[e.dxf.layer]; a.n+=1; a.types[t]+=1
            p=rep_point(e,m)
            if p is not None:
                a.track(p[0],p[1])
                if inb(p[0],p[1],FRAMEBOX): a.nin+=1

def main():
    t0=time.time()
    print(f"loading {SRC} (79MB)...")
    doc=ezdxf.readfile(SRC)
    print(f"loaded {time.time()-t0:.0f}s")
    msp=doc.modelspace()

    # msp 顶层 INSERT 名 + 顶层图层实体数
    top_ins=Counter(); top_layers=defaultdict(Acc)
    base_inserts=[]
    for e in msp:
        t=e.dxftype()
        if t=='INSERT':
            top_ins[e.dxf.name]+=1
            if e.dxf.name==BASE_BLOCK: base_inserts.append(e)
        elif t in GEOM:
            a=top_layers[e.dxf.layer]; a.n+=1; a.types[t]+=1
            p=rep_point(e,e.matrix44() if hasattr(e,'matrix44') else None) if False else None
            # 顶层几何无变换,直接取原坐标
            try:
                if t=='LINE': p=(e.dxf.start.x,e.dxf.start.y)
                elif t=='LWPOLYLINE': q=e.get_points()[0]; p=(q[0],q[1])
                elif t in ('ARC','CIRCLE','ELLIPSE'): p=(e.dxf.center.x,e.dxf.center.y)
                else: p=None
            except Exception: p=None
            if p:
                a.track(p[0],p[1])
                if inb(p[0],p[1],FRAMEBOX): a.nin+=1

    print("\n=== msp 顶层 INSERT 名 top30 ===")
    for nm,c in top_ins.most_common(30):
        mark=' <== BASE_BLOCK' if nm==BASE_BLOCK else ''
        print(f"  {c:5d}  {nm}{mark}")

    print("\n=== msp 顶层图层(直接实体, sorted by n_in_frame) top30 ===")
    for ly,a in sorted(top_layers.items(),key=lambda kv:-kv[1].nin)[:30]:
        bb=f"X[{a.mnx:.0f},{a.mxx:.0f}] Y[{a.mny:.0f},{a.mxy:.0f}]" if a.mxx>-1e17 else "(nobbox)"
        print(f"  in={a.nin:6d} tot={a.n:7d}  {ly!r:40s} {bb}")

    if not base_inserts:
        print(f"\n!!! BASE_BLOCK {BASE_BLOCK} 顶层未找到. 见上面 INSERT 名单挑正确块名.")
    else:
        print(f"\n找到 {len(base_inserts)} 个 {BASE_BLOCK} INSERT. 递归第1个...")
        ins=base_inserts[0]
        recurse(doc,doc.blocks.get(BASE_BLOCK),ins.matrix44())
        print("\n=== 底图块内递归图层(sorted by n_in_frame) top40 ===")
        for ly,a in sorted(blocklayers.items(),key=lambda kv:-kv[1].nin)[:40]:
            bb=f"X[{a.mnx:.0f},{a.mxx:.0f}] Y[{a.mny:.0f},{a.mxy:.0f}]" if a.mxx>-1e17 else "(nobbox)"
            tp=','.join(f"{k}:{v}" for k,v in a.types.most_common(3))
            print(f"  in={a.nin:6d} tot={a.n:7d}  {ly!r:44s} {tp:22s} {bb}")
        print("\n=== 底图块内递归 INSERT 名 top20 ===")
        for nm,c in blocks_seen.most_common(20):
            print(f"  {c:5d}  {nm}")

    # 中文 TEXT (房间名候选) —— 落在帧内的
    print(f"\n=== 中文 TEXT 房间名候选(块内,落帧内) 全部 ===")
    infr=[t for t in texts if inb(t[1],t[2],FRAMEBOX)]
    for c,x,y,ly in sorted(infr,key=lambda z:(-z[2],z[1]))[:80]:
        print(f"  '{c}'  ({x:.0f},{y:.0f})  layer={ly}")
    print(f"  (帧内中文TEXT共 {len(infr)}, 块内中文TEXT总 {len(texts)})")
    print(f"\ntotal {time.time()-t0:.0f}s")

main()
