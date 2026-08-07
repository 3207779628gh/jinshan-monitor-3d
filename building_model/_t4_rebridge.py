# -*- coding: utf-8 -*-
"""T4 2F/夹层/屋面 11台: A类合法重桥。
关键: 编号文字多在 INSERT 块内, 必须递归展开并应用变换矩阵才能拿到世界坐标。"""
import sys,io,json,math
sys.stdout=io.TextIOWrapper(sys.stdout.buffer,encoding='utf-8',errors='replace',line_buffering=True)
import ezdxf
from ezdxf.math import Matrix44
import openpyxl

CAMTYPE=('BQ','QX','YY','OH','FY','QJ')   # 相机类型; 排除 MJ(门禁)
PREF={'T4_2F':'2F','T4_JC':'夹层','T4_WD':'屋面'}
found={k:{} for k in PREF}

print('读 T4 安防 DXF ...')
doc=ezdxf.readfile(r'dxf_out\2-secu-安防平面-T4.dxf')

def take(s,x,y):
    if not s or '-' not in s: return
    p=s.split('-')
    if len(p)<3 or p[1].upper() not in CAMTYPE: return
    for fl,pf in PREF.items():
        if p[0]==pf: found[fl][s]=(x,y)

def walk(layout, m, depth=0):
    if depth>8: return
    for e in layout:
        t=e.dxftype()
        if t=='INSERT':
            try: em=e.matrix44()
            except Exception: continue
            blk=doc.blocks.get(e.dxf.name)
            if blk is not None: walk(blk, m @ em, depth+1)
        elif t in ('TEXT','MTEXT'):
            try:
                if e.dxf.layer!='01监控点编号': continue
                s=(e.dxf.text if t=='TEXT' else e.text).strip()
                p=e.dxf.insert
                v=m.transform((p.x,p.y,0))     # <-- 关键: 套用累积变换
                take(s, v.x, v.y)
            except Exception: pass

walk(doc.modelspace(), Matrix44())
for fl in PREF:
    n=found[fl]
    if n:
        xs=[v[0] for v in n.values()]; ys=[v[1] for v in n.values()]
        print('  %-6s 编号文字 %d 个  世界坐标 x[%.0f..%.0f] y[%.0f..%.0f]'%(fl,len(n),min(xs),max(xs),min(ys),max(ys)))
    else:
        print('  %-6s 编号文字 0 个'%fl)

wb=openpyxl.load_workbook(r'C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx',read_only=True,data_only=True)
ws=wb['2#']; rows=list(ws.iter_rows(values_only=True)); hdr=rows[1]
ci=[j for j,c in enumerate(hdr) if c and '施工点位' in str(c)][0]
gi=[j for j,c in enumerate(hdr) if c and '国标' in str(c)][0]
ii=[j for j,c in enumerate(hdr) if c and 'IP' in str(c).upper()][0]
led={str(r[ci]).strip():(str(r[gi]).strip(),str(r[ii] or '').strip()) for r in rows[2:] if r and r[ci] and r[gi]}

for fl,pf in PREF.items():
    m=json.load(open('zip/%s_meta.json'%fl,encoding='utf-8')); X0,Y1=m['X0'],m['Y1']
    D=json.load(open('zip/%s_cam_symbols.json'%fl,encoding='utf-8')); cams=D['cameras']
    N=found[fl]
    pairs=[]
    for c in cams:
        xw=c['x']+X0; yw=Y1-c['y']
        for k,v in N.items(): pairs.append((math.dist((xw,yw),v),c['n'],k))
    pairs.sort()
    usedC=set(); usedN=set(); assign={}
    for dd,n,k in pairs:
        if n in usedC or k in usedN or dd>4500: continue
        assign[n]=(k,dd); usedC.add(n); usedN.add(k)
    ds=sorted(dd for _,dd in assign.values())
    print('\n=== %s: %d台, A类配上 %d  自洽中位=%.0fmm 最大=%.0fmm ==='%(
        fl,len(cams),len(assign), ds[len(ds)//2] if ds else -1, ds[-1] if ds else -1))
    for c in sorted(cams,key=lambda c:c['n']):
        n=c['n']; old=c.get('label') or ''
        if n in assign:
            k,dd=assign[n]; gb,ip=led.get(k,('',''))
            c['label']=k; c['gb']=gb; c['ip']=ip
            c['state']='online' if gb else 'unknown'
            c['status']='online' if gb else 'offline'
            c['reserved']= not bool(gb); c['draft']=False; c['place']=k
            c.pop('gb_draft_removed',None)
            print('   n=%-3s %-13s -> %-13s (%4.0fmm) gb=%-21s %s'%(n,old or '(空)',k,dd,gb or '台账无','⚠️旧label错' if old and old!=k else ''))
        else:
            c['label']=''; c['gb']=''; c['state']='unknown'; c['status']='offline'
            c['reserved']=True; c['draft']=True; c['place']='(图上无编号·待核)'
            print('   n=%-3s %-13s -> 配不上, 灰点不可调流'%(n,old or '(空)'))
    mm=D.setdefault('meta',{})
    mm['count']=len(cams); mm['online']=sum(1 for c in cams if c.get('state')=='online')
    mm['numbered']= len(assign)==len(cams); mm['draft']= len(assign)<len(cams)
    mm['note']='2026-07-10 A类合法重桥: 01监控点编号 图层确有编号文字(编号文字多在INSERT块内,需递归套变换矩阵)。'\
               '符号--<=4500mm-->编号文字(全对距离升序贪心一对一)--精确匹配-->台账2# 施工点位编号。'
    mm.pop('labels_stolen_by_legend',None)
    json.dump(D,open('zip/%s_cam_symbols.json'%fl,'w',encoding='utf-8'),ensure_ascii=False,indent=1)
