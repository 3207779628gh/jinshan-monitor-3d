# -*- coding: utf-8 -*-
"""云线批注审计 T4 · step4: 全部 INSERT 递归提取 + 图例解码(块名→型号) + 0-修改标注定位"""
import sys, io, json, math, collections
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
import ezdxf
from ezdxf.math import Matrix44

DXF = r'C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-T4.dxf'
OUT = r'C:\监控管理max\.claude\worktrees\wf_0a170caf-176-4\building_model\_cloudcheck_T4_inserts.json'
doc = ezdxf.readfile(DXF)

inserts = []
def sane(x, y): return abs(x) < 1e12 and abs(y) < 1e12

def walk(layout, m, depth=0, path='msp'):
    if depth > 6: return
    for e in layout:
        if e.dxftype() == 'INSERT':
            name = e.dxf.name
            try: em = e.matrix44()
            except Exception: continue
            v = (m @ em).transform((0, 0, 0))
            if sane(v.x, v.y):
                inserts.append(dict(block=name, layer=e.dxf.layer, x=round(v.x,1), y=round(v.y,1),
                                    rot=round(e.dxf.rotation,1), depth=depth, path=path))
            blk = doc.blocks.get(name)
            # 底图块内部不用深挖(家具), 但安防设备块要; 底图族名单:
            if blk is not None and ('底图' not in name and '图框' not in name and '图签' not in name):
                walk(blk, m @ em, depth+1, path+'/'+name)

walk(doc.modelspace(), Matrix44())
print('inserts total:', len(inserts))

# 0-修改标注 实体定位
msp = doc.modelspace()
print('\n== 0-修改标注 图层实体 ==')
for e in msp:
    if e.dxf.layer == '0-修改标注':
        t = e.dxftype()
        info = t
        try:
            if t in ('LWPOLYLINE',):
                pts = [(p[0],p[1]) for p in e.get_points()]
                xs=[p[0] for p in pts]; ys=[p[1] for p in pts]
                nb=sum(1 for p in e.get_points() if abs(p[4])>0.05)
                info += ' closed=%s nseg=%d bulge=%d bbox=(%.0f,%.0f)-(%.0f,%.0f)' % (e.closed,len(pts),nb,min(xs),min(ys),max(xs),max(ys))
            elif t in ('TEXT','MTEXT'):
                info += ' [%s]' % (e.dxf.text if t=='TEXT' else e.text)
        except Exception as ex: info += ' err'+str(ex)
        print(' ', info)

# 图例解码: E_Caption 文字(1F 图签区) -> 左侧最近 INSERT 块名
raw = json.load(open(r'C:\监控管理max\.claude\worktrees\wf_0a170caf-176-4\building_model\_cloudcheck_T4_raw.json', encoding='utf-8'))
texts = raw['texts']
legend_txt = [t for t in texts if t['layer']=='E_Caption' and t['x']>1920000 and -3395000<t['y']<-3300000]
print('\n== 1F 图签区 E_Caption 文字(y -3395k..-3300k) ==')
for t in sorted(legend_txt, key=lambda t:-t['y']):
    # 找最近 insert (左侧 3000mm 内)
    best=None; bd=1e18
    for i in inserts:
        dx=t['x']-i['x']; dy=t['y']-i['y']
        d=math.hypot(dx,dy)
        if d<bd and -500<dx<4000 and abs(dy)<800:
            bd=d; best=i
    bs = '%s @%.0fmm' % (best['block'], bd) if best else '-'
    print('  y=%.0f [%s]  <- %s' % (t['y'], t['text'], bs))

json.dump(inserts, open(OUT,'w',encoding='utf-8'), ensure_ascii=False)
print('\nsaved ->', OUT)
