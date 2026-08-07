# -*- coding: utf-8 -*-
"""实验: 用 concave_hull 算干净建筑外轮廓(直边), 对比不同 ratio"""
import json,sys,io,re
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection
import shapely
from shapely.geometry import MultiPoint
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace')
TAG=sys.argv[1] if len(sys.argv)>1 else "T1_4F"
Z=r"C:\监控管理max-shell\building_model\zip"
JZ=json.load(open(f"{Z}\\{TAG}_jingzhuang.json"))
def parse(d):
    segs=[]
    for chunk in d.split('M')[1:]:
        nums=re.findall(r'-?\d+\.?\d*',chunk)
        cs=[(float(nums[i]),float(nums[i+1])) for i in range(0,len(nums)-1,2)]
        for i in range(len(cs)-1): segs.append((cs[i],cs[i+1]))
    return segs
wsegs=[]; pts=set()
for g in ('wall','partition','glass','stair','door'):
    if JZ.get(g):
        for a,b in parse(JZ[g]):
            wsegs.append((a,b)); pts.add(a); pts.add(b)
mp=MultiPoint(list(pts))
print(TAG,"墙点",len(pts))
fig,axes=plt.subplots(1,3,figsize=(36,14))
for ax,ratio in zip(axes,[0.04,0.10,0.20]):
    ax.add_collection(LineCollection(wsegs,colors='#888',linewidths=0.5))
    try:
        hull=shapely.concave_hull(mp,ratio=ratio,allow_holes=True)
        gs=list(hull.geoms) if hull.geom_type=='MultiPolygon' else [hull]
        for p in gs:
            for ring in [p.exterior]+list(p.interiors):
                xs,ys=zip(*ring.coords); ax.plot(xs,ys,'-',color='#c0392b',lw=2.2)
        ax.set_title(f'ratio={ratio}')
    except Exception as e: ax.set_title(f'ratio={ratio} ERR {e}')
    ax.set_aspect('equal'); ax.invert_yaxis(); ax.axis('off')
out=fr"C:\chat_code\code_1\test_outline_{TAG}.png"
plt.savefig(out,dpi=70,facecolor='white',bbox_inches='tight'); print("->",out)
