# -*- coding: utf-8 -*-
"""成品级校验: 读 jingzhuang+outline+rooms, 渲染成 viewer 实际样子(墙+加粗外墙+房间名左对齐)"""
import json,sys,io,re
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.collections import LineCollection
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace')
for fp in [r"C:\Windows\Fonts\msyh.ttc"]:
    try: font_manager.fontManager.addfont(fp); plt.rcParams['font.sans-serif']=[font_manager.FontProperties(fname=fp).get_name()]; break
    except: pass
plt.rcParams['axes.unicode_minus']=False
TAG=sys.argv[1]; Z=r"C:\监控管理max-shell\building_model\zip"
JZ=json.load(open(f"{Z}\\{TAG}_jingzhuang.json"))
OUT=json.load(open(f"{Z}\\{TAG}_outline.json"))['outline']
RM=json.load(open(f"{Z}\\{TAG}_rooms.json",encoding='utf-8'))
def parse(d):
    segs=[]
    for chunk in d.split('M')[1:]:
        nums=re.findall(r'-?\d+\.?\d*',chunk)
        cs=[(float(nums[i]),float(nums[i+1])) for i in range(0,len(nums)-1,2)]
        for i in range(len(cs)-1): segs.append((cs[i],cs[i+1]))
    return segs
allx=[];ally=[]
fig=plt.figure(figsize=(26,18),dpi=80); ax=fig.add_axes([0,0,1,1]); ax.set_aspect('equal')
STYLE={'wall':('#2b313c',1.4),'partition':('#7a828f',0.6),'glass':('#5b9bd5',0.8),
       'door':('#9aa3b0',0.5),'stair':('#8a93a0',0.7),'furn':('#cdd2da',0.4),'cabinet':('#e8772e',1.0)}
for g in ['furn','partition','door','stair','glass','wall','cabinet']:
    if JZ.get(g):
        s=parse(JZ[g]); col,w=STYLE[g]
        ax.add_collection(LineCollection(s,colors=col,linewidths=w))
        for a,b in s: allx+=[a[0],b[0]];ally+=[a[1],b[1]]
# 加粗外墙
os=parse(OUT)
ax.add_collection(LineCollection(os,colors='#161b24',linewidths=3.2))
for r in RM: ax.text(r['x'],r['y'],r['n'],fontsize=5,color='#1a3a8a',ha='left',va='bottom',weight='medium')
W=max(allx);H=max(ally)
ax.set_xlim(min(allx)-2000,W+2000); ax.set_ylim(min(ally)-2000,H+2000); ax.invert_yaxis(); ax.axis('off')
out=fr"C:\chat_code\code_1\verifyplan_{TAG}.png"
fig.savefig(out,dpi=80,facecolor='white',bbox_inches='tight'); print(f"{TAG}: 房间名{len(RM)} 外墙段{len(os)} -> {out}")
