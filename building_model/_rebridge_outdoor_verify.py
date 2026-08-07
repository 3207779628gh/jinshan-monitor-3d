# -*- coding: utf-8 -*-
"""渲图验证室外贪心交叉纠正: 每个交叉簇画 编号文字(红) + 相机符号(蓝) +
旧绑定(灰虚线,greedy) vs 新绑定(绿实线,匈牙利)。人眼确认'上文字↔上符号'。
"""
import sys, io, json, math, os, re
from collections import defaultdict
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib import font_manager
# 中文字体
for fp in [r'C:\Windows\Fonts\msyh.ttc', r'C:\Windows\Fonts\simhei.ttf', r'C:\Windows\Fonts\simsun.ttc']:
    if os.path.exists(fp):
        font_manager.fontManager.addfont(fp)
        matplotlib.rcParams['font.family']=font_manager.FontProperties(fname=fp).get_name(); break
matplotlib.rcParams['axes.unicode_minus']=False

BASE=r"C:\监控管理max-shell\building_model"
dj=json.load(open(BASE+r'\_rebridge_outdoor_dryrun.json',encoding='utf-8'))
X0,YTOP=dj['X0'],dj['YTOP']
txts=dj['txts']; syms=dj['syms']; cams=dj['cams']
changes=dj['changes']
OUT=BASE+r'\_cloudverify\outdoor_rebridge'
os.makedirs(OUT,exist_ok=True)

# 相机世界坐标 + old label(相机当前label)
camw=[(c['label'], X0+c['x'], YTOP-c['y']) for c in cams]
# 每个符号 -> 最近相机(old label)
sym_old={}
for sj,(_,sx,sy) in enumerate(syms):
    best=min(camw,key=lambda c:(c[1]-sx)**2+(c[2]-sy)**2)
    if math.hypot(best[1]-sx,best[2]-sy)<1800: sym_old[sj]=best[0]
# 每个符号 -> 最近编号文字(new/正确 label, 用匈牙利? 这里近似用最近文字, 交叉簇内匈牙利=最近一对一)
# 直接复用 dryrun 的 changes 语义: old->new。构造 label->new映射
old2new={o:n for o,n,_ in changes}

# 交叉簇: 把互相牵连的 old/new label 用并查集连通
lab_pos_txt={t[0]:(t[1],t[2]) for t in txts}   # label -> text world pos
lab_pos_sym={}   # label(old) -> symbol world pos it sits on
for sj,ol in sym_old.items():
    lab_pos_sym[ol]=(syms[sj][1],syms[sj][2])

parent={}
def find(x):
    parent.setdefault(x,x)
    while parent[x]!=x: parent[x]=parent[parent[x]]; x=parent[x]
    return x
def union(a,b):
    parent[find(a)]=find(b)
for o,n,_ in changes: union(o,n)
clusters=defaultdict(set)
for o,n,_ in changes:
    clusters[find(o)].add(o); clusters[find(o)].add(n)

def basefloat(lbl): return lbl
count=0
for root,labs in clusters.items():
    labs=sorted(labs)
    # 收集相关文字与符号位置
    tp={l:lab_pos_txt[l] for l in labs if l in lab_pos_txt}
    sp={l:lab_pos_sym[l] for l in labs if l in lab_pos_sym}
    xs=[p[0] for p in list(tp.values())+list(sp.values())]
    ys=[p[1] for p in list(tp.values())+list(sp.values())]
    if not xs: continue
    pad=3000
    fig,ax=plt.subplots(figsize=(9,9))
    # 文字(红)
    for l,(x,y) in tp.items():
        ax.plot(x,y,'s',color='red',ms=9)
        ax.annotate(l.replace('室外-',''),(x,y),color='red',fontsize=11,fontweight='bold',
                    xytext=(6,6),textcoords='offset points')
    # 符号(蓝)
    for l,(x,y) in sp.items():
        ax.plot(x,y,'o',color='blue',ms=13,mfc='none',mew=2)
    # 旧绑定(灰虚): 符号(它现在的old label对应的相机位) -> 该符号old label的文字
    for l in labs:
        if l in sp and l in tp:
            (sx,sy)=sp[l]; (tx,ty)=tp[l]
            ax.plot([sx,tx],[sy,ty],'--',color='gray',lw=1.4,alpha=0.8)
    # 新绑定(绿实): 符号(old=l) -> 正确文字(new=old2new[l])
    for l in labs:
        n=old2new.get(l)
        if l in sp and n in tp:
            (sx,sy)=sp[l]; (tx,ty)=tp[n]
            ax.plot([sx,tx],[sy,ty],'-',color='green',lw=2.2)
    ax.set_xlim(min(xs)-pad,max(xs)+pad); ax.set_ylim(min(ys)-pad,max(ys)+pad)
    ax.set_aspect('equal'); ax.invert_yaxis()  # 世界y向上, 图像看着与viewer一致翻转
    ax.set_title('室外 交叉簇: '+', '.join(l.replace('室外-','') for l in labs)+
                 '\n红方=图纸编号文字  蓝圈=相机符号  灰虚=旧(greedy)  绿实=新(匈牙利/正确)',fontsize=10)
    ax.grid(True,alpha=0.3)
    fn=OUT+r'\cluster_'+'_'.join(l.replace('室外-','') for l in labs)+'.png'
    plt.savefig(fn,dpi=110,bbox_inches='tight'); plt.close()
    count+=1
    print('saved',fn,flush=True)
print('clusters rendered:',count,flush=True)
