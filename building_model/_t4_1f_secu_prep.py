# -*- coding: utf-8 -*-
"""T4 1F 安防侧准备: ① 炸 '01底图' 块的墙线 -> T4_secu_1f_wall.dxf (供 align_wall 渲墙图)
   ② 提 1F 摄像头(01监控 INSERT) + 编号(01监控点编号) -> _t4_secu_1f_cams.json
   安防 1F 带: Y[-3395000,-3325000]; 图例剔除 X>1925000; 孤点剔除 X<1700000"""
import ezdxf, sys, io, json, logging
from collections import Counter
logging.disable(logging.WARNING)
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
B = r"C:\监控管理max-shell\building_model"
SECU = B + r"\dxf_out\2-secu-安防平面-T4.dxf"

WALL_LAYERS = {'AR-墙体', 'AR-幕墙', 'AR-窗线', 'WALL', 'AR-新增墙体', 'AR-柱体',
               'COLUMN', '00-arch-T4$0$WALL', '00-arch-T4$0$COLUMN', 'AR-管井',
               'CURTWALL', 'WINDOW'}
Y_LO, Y_HI = -3395000, -3325000
X_LEG = 1925000   # 图例在此右侧
X_ORPHAN = 1700000

print('读取安防', SECU, '...')
doc = ezdxf.readfile(SECU)
msp = doc.modelspace()

# ---- ① 炸 01底图 块墙线 ----
new = ezdxf.new()
nmsp = new.modelspace()
xs, ys = [], []
laycnt = Counter()
n_add = 0
for ins in msp.query('INSERT'):
    if ins.dxf.name != '01底图':
        continue
    for ve in ins.virtual_entities():
        lay = ve.dxf.layer
        if lay not in WALL_LAYERS:
            continue
        try:
            t = ve.dxftype()
            if t == 'LINE':
                s, e = ve.dxf.start, ve.dxf.end
                if not (Y_LO <= s[1] <= Y_HI):
                    continue
                nmsp.add_line((s[0], s[1]), (e[0], e[1]))
                xs += [s[0], e[0]]; ys += [s[1], e[1]]
            elif t == 'LWPOLYLINE':
                pts = [(p[0], p[1]) for p in ve.get_points()]
                if not pts or not (Y_LO <= pts[0][1] <= Y_HI):
                    continue
                nmsp.add_lwpolyline(pts)
                xs += [p[0] for p in pts]; ys += [p[1] for p in pts]
            elif t == 'ARC':
                c = ve.dxf.center
                if not (Y_LO <= c[1] <= Y_HI):
                    continue
                nmsp.add_arc((c[0], c[1]), ve.dxf.radius, ve.dxf.start_angle, ve.dxf.end_angle)
                xs += [c[0] - ve.dxf.radius, c[0] + ve.dxf.radius]
                ys += [c[1] - ve.dxf.radius, c[1] + ve.dxf.radius]
            else:
                continue
            laycnt[lay] += 1
            n_add += 1
        except Exception:
            pass
if xs:
    print(f'安防 1F 墙线 {n_add} 段, 层构成 {dict(laycnt)}')
    print(f'  bbox X[{min(xs):.0f},{max(xs):.0f}] Y[{min(ys):.0f},{max(ys):.0f}] '
          f'尺寸 {max(xs)-min(xs):.0f} x {max(ys)-min(ys):.0f} mm')
new.saveas(B + r'\_dwg_t4_out\T4_secu_1f_wall.dxf')
print('  -> _dwg_t4_out\\T4_secu_1f_wall.dxf')

# ---- ② 摄像头 + 编号 ----
cams = []
for ins in msp.query('INSERT'):
    if ins.dxf.layer != '01监控':
        continue
    p = ins.dxf.insert
    if not (Y_LO <= p[1] <= Y_HI):
        continue
    if p[0] > X_LEG or p[0] < X_ORPHAN:
        continue
    cams.append(dict(x=float(p[0]), y=float(p[1]),
                     rot=float(getattr(ins.dxf, 'rotation', 0)), block=ins.dxf.name))
labs = []
for e in msp.query('TEXT MTEXT'):
    if e.dxf.layer != '01监控点编号':
        continue
    p = e.dxf.insert
    if not (Y_LO <= p[1] <= Y_HI):
        continue
    if p[0] > X_LEG or p[0] < X_ORPHAN:
        continue
    txt = ((e.dxf.text if e.dxftype() == 'TEXT' else e.text) or '').strip()
    labs.append(dict(x=float(p[0]), y=float(p[1]), t=txt))
blkcnt = Counter(c['block'] for c in cams)
print(f'\n安防 1F 摄像头 {len(cams)} 个, 块名 {dict(blkcnt)}')
print(f'安防 1F 编号 {len(labs)} 条, 样本: {[l["t"] for l in labs[:12]]}')
json.dump(dict(cams=cams, labs=labs), open(B + r'\_t4_secu_1f_cams.json', 'w', encoding='utf-8'),
          ensure_ascii=False, indent=1)
print('-> _t4_secu_1f_cams.json')
