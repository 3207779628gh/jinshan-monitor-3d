# -*- coding: utf-8 -*-
"""上下文渲图: 每个交叉簇周边 ALL 编号文字(红) + ALL 相机符号(蓝), 不只改动的。
连线: 每个符号->当前label文字(灰,现状) 与 ->匈牙利文字(绿). 判断是真交叉还是浮标伪影。
"""
import sys, io, json, math, os, re
from collections import defaultdict
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib import font_manager
for fp in [r'C:\Windows\Fonts\msyh.ttc', r'C:\Windows\Fonts\simhei.ttf']:
    if os.path.exists(fp):
        font_manager.fontManager.addfont(fp)
        matplotlib.rcParams['font.family']=font_manager.FontProperties(fname=fp).get_name(); break
matplotlib.rcParams['axes.unicode_minus']=False

BASE=r"C:\监控管理max-shell\building_model"
dj=json.load(open(BASE+r'\_rebridge_outdoor_dryrun.json',encoding='utf-8'))
X0,YTOP=dj['X0'],dj['YTOP']
txts=dj['txts']            # [label,x,y] world  (all 124)
syms=dj['syms']            # [blk,x,y] world (98)
cams=dj['cams']            # local
changes=dj['changes']
OUT=BASE+r'\_cloudverify\outdoor_rebridge'; os.makedirs(OUT,exist_ok=True)

camw=[(c['label'],X0+c['x'],YTOP-c['y'],c.get('type')) for c in cams]

regions={
 'QX-28_30':['室外-QX-28','室外-QX-30'],
 'QX-31_34':['室外-QX-31','室外-QX-34'],
 'QX-37_39_40':['室外-QX-37','室外-QX-39','室外-QX-40'],
 'QX-84_85':['室外-QX-84','室外-QX-85'],
 'QX-90_91':['室外-QX-90','室外-QX-91'],
}
old2new={o:n for o,n,_ in changes}
tpos={t[0]:(t[1],t[2]) for t in txts}

for key,labs in regions.items():
    cx=sum(tpos[l][0] for l in labs)/len(labs); cy=sum(tpos[l][1] for l in labs)/len(labs)
    R=9000
    fig,ax=plt.subplots(figsize=(10,10))
    # all texts in window
    for l,x,y in txts:
        if abs(x-cx)<R and abs(y-cy)<R:
            hot=l in labs
            ax.plot(x,y,'s',color='red' if hot else '#f4a0a0',ms=10 if hot else 6)
            ax.annotate(l.replace('室外-',''),(x,y),color='red' if hot else '#c07070',
                        fontsize=10 if hot else 7,fontweight='bold' if hot else 'normal',
                        xytext=(5,5),textcoords='offset points')
    # all camera(=symbol) positions in window, label by current binding + type
    for l,x,y,ty in camw:
        if abs(x-cx)<R and abs(y-cy)<R:
            ax.plot(x,y,'o',color='blue',ms=13,mfc='none',mew=2)
            ax.annotate(l.replace('室外-','')+'\n['+str(ty)+']',(x,y),color='blue',fontsize=8,
                        xytext=(5,-14),textcoords='offset points')
            # gray: this cam -> its current label text
            if l in tpos:
                tx,tyy=tpos[l]; ax.plot([x,tx],[y,tyy],'--',color='gray',lw=1.3,alpha=.7)
            # green: if changed, cam -> new text
            if l in old2new and old2new[l] in tpos:
                tx,tyy=tpos[old2new[l]]; ax.plot([x,tx],[y,tyy],'-',color='green',lw=2.2)
    ax.set_xlim(cx-R,cx+R); ax.set_ylim(cy-R,cy+R); ax.set_aspect('equal'); ax.invert_yaxis()
    ax.set_title('室外 上下文 '+key+'  红方=编号文字 蓝圈=相机(当前label,[type]) 灰虚=现状绑定 绿实=拟改',fontsize=9)
    ax.grid(True,alpha=.3)
    fn=OUT+r'\ctx_'+key+'.png'; plt.savefig(fn,dpi=110,bbox_inches='tight'); plt.close()
    print('saved',fn,flush=True)
