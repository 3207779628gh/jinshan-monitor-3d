# -*- coding: utf-8 -*-
import ezdxf, io, sys, time, numpy as np, pickle
from ezdxf.math import Matrix44
sys.stdout=io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
p=r"C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-室外.dxf"
t=time.time(); doc=ezdxf.readfile(p); msp=doc.modelspace()
print("loaded %.0fs"%(time.time()-t),flush=True)
X0,Y1=814055000,369090000
CURVE={"LINE","LWPOLYLINE","POLYLINE","ARC","CIRCLE","ELLIPSE","SPLINE"}
SKIP={"HATCH","3DFACE","SOLID","TEXT","MTEXT","ACAD_TABLE","ACAD_PROXY_ENTITY","LEADER","DIMENSION","WIPEOUT","OLE2FRAME","POINT","ATTDEF","REGION","ATTRIB"}
segs=[]   # x0,y0,x1,y1
lays=[]   # layer id
laymap={}
def lid(n):
    if n not in laymap: laymap[n]=len(laymap)
    return laymap[n]
def addpts(pts,layer,closed=False):
    if len(pts)<2: return
    li=lid(layer)
    for i in range(len(pts)-1):
        a=pts[i];b=pts[i+1]
        segs.append((a[0],a[1],b[0],b[1])); lays.append(li)
    if closed:
        a=pts[-1];b=pts[0]; segs.append((a[0],a[1],b[0],b[1])); lays.append(li)
cnt=[0]
def emit(e,layer):
    t=e.dxftype()
    try:
        if t=="LINE":
            s=e.dxf.start;en=e.dxf.end; addpts([(s.x,s.y),(en.x,en.y)],layer)
        elif t=="LWPOLYLINE":
            pts=[(x,y) for x,y,*_ in e.get_points('xy')]; addpts(pts,layer,e.closed)
        elif t=="POLYLINE":
            pts=[(v.dxf.location.x,v.dxf.location.y) for v in e.vertices]; addpts(pts,layer,e.is_closed)
        elif t in ("ARC","CIRCLE","ELLIPSE","SPLINE"):
            pts=[(pp.x,pp.y) for pp in e.flattening(distance=50)]; addpts(pts,layer,t in ("CIRCLE","ELLIPSE"))
    except Exception:
        pass
    cnt[0]+=1
def walk(entities,depth):
    for e in entities:
        t=e.dxftype()
        if t in SKIP: continue
        lay=e.dxf.layer
        if t=="INSERT":
            try: vs=e.virtual_entities()
            except Exception: continue
            # nested entities keep own layer; pass through
            walk(vs,depth+1)
        elif t in CURVE:
            emit(e,lay)
walk(msp,0)
print("processed %d , segments %d, layers %d, %.0fs"%(cnt[0],len(segs),len(laymap),time.time()-t),flush=True)
arr=np.array(segs,dtype=np.float64)
li=np.array(lays,dtype=np.int32)
np.savez_compressed(r"C:\Users\32077\AppData\Local\Temp\claude\C------max-shell\c3eb2b75-201f-4c54-b5fd-0431732ce154\scratchpad\_segs.npz",segs=arr,lays=li)
inv={v:k for k,v in laymap.items()}
pickle.dump(inv,open(r"C:\Users\32077\AppData\Local\Temp\claude\C------max-shell\c3eb2b75-201f-4c54-b5fd-0431732ce154\scratchpad\_laymap.pkl","wb"))
# per-layer seg count
import collections
c=collections.Counter(lays)
print("=== segs per layer ===")
for i,n in c.most_common():
    print("  %7d  %s"%(n,inv[i]))
print("DONE %.0fs"%(time.time()-t),flush=True)
