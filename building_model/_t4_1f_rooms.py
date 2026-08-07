# -*- coding: utf-8 -*-
"""T4 1F 房间名: 从精装 T4_1F.dxf 的 X6 簇 AR-文字标注 层抽中文 TEXT -> tx 坐标.
   帧 = zip\\T4_1F_meta.json (X0=4463694 Y1=2498681). tx=x-X0, ty=Y1-y.
   排除: FF-门编号(甲乙丙)、RC-灯具名称、尺寸/标高/纯符号. -> zip\\T4_1F_rooms.json"""
import ezdxf, sys, io, json, re, logging
logging.disable(logging.WARNING)
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
B = r"C:\监控管理max-shell\building_model"
SRC = B + r"\_dwg_t4_out\T4_1F.dxf"
META = json.load(open(B + r'\zip\T4_1F_meta.json', encoding='utf-8'))
X0, Y1, W, H = META['X0'], META['Y1'], META['W'], META['H']
# X6 簇窗口(略放宽, 只收 meta 帧内的)
ROOM_LAYERS = {'AR-文字标注', 'PUB_TEXT'}

def is_room(t):
    t = t.strip()
    if not any('一' <= c <= '鿿' for c in t):
        return False
    if len(t) > 10 or len(t) < 2:
        return False
    # 排除门防火标/方向/纯说明
    if re.match(r'^FM[甲乙丙]?\d', t):
        return False
    if t in {'上', '下', '左', '右', '上空', '设备自重', '钢结构马道'}:
        return False
    if re.search(r'\d{3,}', t):   # 含长数字=尺寸/标高
        return False
    return True

doc = ezdxf.readfile(SRC)
msp = doc.modelspace()
found = []
for e in msp.query('TEXT MTEXT'):
    if e.dxf.layer not in ROOM_LAYERS:
        continue
    p = e.dxf.insert
    if not (X0 <= p[0] <= X0 + W and Y1 - H <= p[1] <= Y1):
        continue
    txt = (e.dxf.text if e.dxftype() == 'TEXT' else e.text) or ''
    txt = re.sub(r'\\[A-Za-z][^;]*;', '', txt)      # MTEXT 格式码
    txt = re.sub(r'[{}]', '', txt).strip()
    if not is_room(txt):
        continue
    tx = round(p[0] - X0, 1); ty = round(Y1 - p[1], 1)
    found.append({'n': txt, 'x': tx, 'y': ty})

# 去重(同名同位)
seen = set(); uniq = []
for r in found:
    k = (r['n'], round(r['x'] / 500), round(r['y'] / 500))
    if k in seen:
        continue
    seen.add(k); uniq.append(r)
json.dump(uniq, open(B + r'\zip\T4_1F_rooms.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(f"房间名 {len(uniq)} 个 (精装帧) -> zip\\T4_1F_rooms.json")
for r in sorted(uniq, key=lambda r: (r['y'], r['x'])):
    print(f"  tx({r['x']:.0f},{r['y']:.0f}) {r['n']}")
