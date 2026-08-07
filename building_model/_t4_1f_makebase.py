# -*- coding: utf-8 -*-
"""T4(2号楼) 1F 底图 DXF 两件套(风格基准 style_T1_5F: 墙粗黑 + 家具细线全要素):
   ① T4_1F_wallmask.dxf  纯结构墙(墙/幕墙/柱/管井/窗) -> 渲后 png_clean 加粗 = 墙体掩膜; 也是 align_wall 的纯墙图
   ② T4_1F_full.dxf      全要素(墙+门+楼梯+电梯+家具+洁具+栏杆...) -> 细线层
   源 = _dwg_t4_out\\T4_1F.dxf 的 X6 簇(1F 平面布置图)
   meta 帧: zip\\T4_1F_meta.json"""
import ezdxf, sys, io, json, logging
logging.disable(logging.WARNING)
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)
B = r"C:\监控管理max-shell\building_model"
SRC = B + r"\_dwg_t4_out\T4_1F.dxf"

# 结构墙(加粗掩膜 + 配准锚)
WALLS = {
    'AR-墙体', 'AR-幕墙', 'AR-新增墙体', 'J-AR-新增墙体',
    'AR-柱体', 'COLUMN', 'COLU', 'WALL', 'CURTWALL',
    'AR-管井', 'AR-窗线', 'WINDOW', 'A_B_FAC_GLAS', 'A_B_STE',
    'AR-防火卷帘',
}
# 全要素 = 结构墙 + 门/楼梯/电梯/扶梯/台阶/家具/洁具/栏杆/玻璃隔断 + 门窗库块内部线(0层)
FULL = WALLS | {
    'AR-楼梯', 'STAIR', '4119_Exhibition_Hall$0$A_B_STAIR',
    'AR-电梯轿厢', 'AR-自动扶梯', 'AR-踏步台阶',
    'FF-门', 'FF-门套', 'FF-门槛线', 'FC-门槛线', '0',
    'FF-固定家具', 'FF-活动家具', 'J-FF-活动家具', 'F-活动家私',
    '1-Loose Furn 活動家俬', 'FF-FURN', 'FF-到顶隔断、家具',
    'FF-洁具', 'FF-洁具悬空', 'F-洁具厨具', 'TOILET',
    'FF-栏杆', 'FF-中庭玻璃', 'FF-中庭扶手', 'FF-中庭边框',
    'FF-商铺玻璃线', 'FF-驳接爪',
}
# 立面装饰/场地地形匿名块(内容是立面网格/地形, 会污染平面) -> 删插入
KILL_BLOCKS = {'A$C09CE6F41', 'A$C01343C89', 'A$C7f9c9ec4', 'A$C5D2440A9'}

# meta 帧(幕墙 bbox + 1200 边距)
X0, Y0 = 4464894 - 1200, 2444681 - 1200
X1, Y1 = 4517694 + 1200, 2497481 + 1200
meta = dict(X0=X0, X1=X1, Y0=Y0, Y1=Y1, W=X1 - X0, H=Y1 - Y0)
json.dump(meta, open(B + r'\zip\T4_1F_meta.json', 'w', encoding='utf-8'))
print('meta 帧:', meta)

print('读取', SRC, '...')
doc = ezdxf.readfile(SRC)
msp0 = doc.modelspace()
killed = 0
for e in list(msp0.query('INSERT')):
    if e.dxf.name in KILL_BLOCKS:
        msp0.delete_entity(e)
        killed += 1
print('删除立面/场地装饰块插入', killed, '个')

# 剔除所有文字实体: base 不含文字(房间名由 viewer 叠加), 避免缺字渲成 k/x/kkk 噪点
TEXT_TYPES = {'TEXT', 'MTEXT', 'ATTRIB', 'ATTDEF'}
nt = 0
for ins in msp0.query('INSERT'):
    try:
        if ins.attribs:
            ins.delete_all_attribs(); nt += 1
    except Exception:
        pass
for e in list(msp0):
    if e.dxftype() in TEXT_TYPES:
        try: msp0.delete_entity(e); nt += 1
        except Exception: pass
for blk in doc.blocks:
    for e in list(blk):
        if e.dxftype() in TEXT_TYPES:
            try: blk.delete_entity(e); nt += 1
            except Exception: pass
print('剔除文字/属性实体', nt, '处')

def fix_colors(d, white):
    n = 0
    for container in [d.modelspace()] + [d.blocks.get(b.name) for b in d.blocks]:
        if container is None:
            continue
        for e in container:
            try:
                if e.dxf.layer in white:
                    if e.dxf.hasattr('color') and e.dxf.color != 256:
                        e.dxf.color = 256; n += 1
                    if e.dxf.hasattr('true_color'):
                        del e.dxf.true_color; n += 1
            except Exception:
                pass
    return n

def emit(white, dst):
    n_on = n_off = 0
    for layer in doc.layers:
        if layer.dxf.name in white:
            layer.on(); layer.thaw(); layer.dxf.color = 7
            n_on += 1
        else:
            layer.off()
            n_off += 1
    doc.saveas(dst)
    print(f'  开{n_on}层/关{n_off}层 -> {dst}')

nfix = fix_colors(doc, FULL)
print('实体颜色修正', nfix, '处')
emit(WALLS, B + r'\_dwg_t4_out\T4_1F_wallmask.dxf')
emit(FULL, B + r'\_dwg_t4_out\T4_1F_full.dxf')
