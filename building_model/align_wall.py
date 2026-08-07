# -*- coding: utf-8 -*-
"""通用墙锚定配准: 无家具精装墙图 vs 安防图 宽搜索 -> 精装=安防+(tx,ty)
   用法: py align_wall.py <floor> <secu_img> <jz_img> <sX0> <sY0> <jX0> <jY0> <W> <H> [searchpx=400]
   变换推导: tx = jX0 - sX0 - sx*MM ;  ty = jY0 - sY0 + sy*MM  (sx,sy=精装相对安防的最优像素位移)"""
import numpy as np, sys, io, json
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace')
from PIL import Image
fl=sys.argv[1]; secu_img=sys.argv[2]; jz_img=sys.argv[3]
sX0,sY0,jX0,jY0,W,H=map(float,sys.argv[4:10])
RPX=int(sys.argv[10]) if len(sys.argv)>10 else 400
S=np.array(Image.open(secu_img).convert('L')); J=np.array(Image.open(jz_img).convert('L'))
h=min(S.shape[0],J.shape[0]); w=min(S.shape[1],J.shape[1]); h-=h%4; w-=w%4
S=(S[:h,:w]<128); J=(J[:h,:w]<128); MM=W/w
def ds(m,k=4):
    H2,W2=m.shape; return m[:H2-H2%k,:W2-W2%k].reshape(H2//k,k,W2//k,k).max((1,3))
Sd=ds(S); Jd=ds(J)
def ov(s,j,sx,sy):
    H2,W2=s.shape; y0,y1=max(0,sy),H2+min(0,sy); x0,x1=max(0,sx),W2+min(0,sx)
    a=s[y0:y1,x0:x1]; b=j[max(0,-sy):H2-max(0,sy),max(0,-sx):W2-max(0,sx)]
    return int((a&b).sum())
r=RPX//4; best=(-1,0,0)
for sy in range(-r,r+1):
    for sx in range(-r,r+1):
        o=ov(Sd,Jd,sx,sy)
        if o>best[0]: best=(o,sx,sy)
o,csx,csy=best; csx*=4; csy*=4
best=(-1,csx,csy)
for sy in range(csy-8,csy+9):
    for sx in range(csx-8,csx+9):
        o=ov(S,J,sx,sy)
        if o>best[0]: best=(o,sx,sy)
o,sx,sy=best; o0=ov(S,J,0,0)
tx=jX0-sX0-sx*MM; ty=jY0-sY0+sy*MM
print(f"[{fl}] 墙锚定: shift=({sx},{sy}) 重合={o} (粗对齐0处={o0}) MM={MM:.2f}")
print(f">>> 精装=安防+({tx:.1f},{ty:.1f})")
print(f"    重合提升 {o/max(1,o0):.2f}x (应明显>1才是锚到墙)")
json.dump({'floor':fl,'tx':tx,'ty':ty,'sx':sx,'sy':sy,'overlap':o,'overlap0':o0,'MM':MM},
          open(f'wall_shift_{fl}.json','w'))
print(f"-> wall_shift_{fl}.json")
