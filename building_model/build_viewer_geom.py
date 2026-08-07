# -*- coding: utf-8 -*-
"""把各层 真几何(墙体/外轮廓/房间名/真实摄像头符号) 导成 viewer 用的 geom.js
   可扩展: FLOORS 配置里加 4F/5F 即可。1F 数据已就绪。"""
import json, os
from collections import Counter
Z=os.path.join(os.path.dirname(os.path.abspath(__file__)),"zip")  # 相对自身,搬家免疫
IMGVER="38"   # 底图缓存破除版本; 换底图时 +1  (38: 9号楼3F外墙重烘[0层建筑并入]+2F去顶部残框 + 1号楼1F/4F/5F全改金标准统一细线[外墙不加粗] 2026-07-17)

FLOORS=[
    {"id":"F1","prefix":"T1_1F","W":102000,"H":72000},
    {"id":"F4","prefix":"T1_4F","img":"T1-4F_base.png"},
    {"id":"F5","prefix":"T1_5F","img":"T1-5F_base.png"},
    # T6 楼(=监控8#): 底图/房间名/摄像头全从安防图同帧出, img 底图, W/H 读各层 meta
    {"id":"T6_1F","prefix":"T6_1F","img":"T6_1F_base.png"},
    {"id":"T6_2F","prefix":"T6_2F","img":"T6_2F_base.png"},
    # T6 标准层 3~13 共11层: 同底图(T6_3-13F_base.png)+ 同房间名/位置, 各接各楼层国标码
    {"id":"T6_3F","prefix":"T6_3F","img":"T6_3-13F_base.png"},
    {"id":"T6_4F","prefix":"T6_4F","img":"T6_3-13F_base.png"},
    {"id":"T6_5F","prefix":"T6_5F","img":"T6_3-13F_base.png"},
    {"id":"T6_6F","prefix":"T6_6F","img":"T6_3-13F_base.png"},
    {"id":"T6_7F","prefix":"T6_7F","img":"T6_3-13F_base.png"},
    {"id":"T6_8F","prefix":"T6_8F","img":"T6_3-13F_base.png"},
    {"id":"T6_9F","prefix":"T6_9F","img":"T6_3-13F_base.png"},
    {"id":"T6_10F","prefix":"T6_10F","img":"T6_3-13F_base.png"},
    {"id":"T6_11F","prefix":"T6_11F","img":"T6_3-13F_base.png"},
    {"id":"T6_12F","prefix":"T6_12F","img":"T6_3-13F_base.png"},
    {"id":"T6_13F","prefix":"T6_13F","img":"T6_3-13F_base.png"},
    {"id":"T6_14F","prefix":"T6_14F","img":"T6_14F_base.png"},
    {"id":"T6_15F","prefix":"T6_15F","img":"T6_15F_base.png"},
    # T4 楼(=监控2#)六层: 精装图全要素细线底图(金标准产地); 2F/夹层/屋面点位为草稿(图纸受限)
    {"id":"T4_1F","prefix":"T4_1F","img":"T4_1F_base.png"},
    {"id":"T4_2F","prefix":"T4_2F","img":"T4_2F_base.png"},
    {"id":"T4_JC","prefix":"T4_JC","img":"T4_JC_base.png"},
    {"id":"T4_3F","prefix":"T4_3F","img":"T4_3F_base.png"},
    {"id":"T4_4F","prefix":"T4_4F","img":"T4_4F_base.png"},
    {"id":"T4_WD","prefix":"T4_WD","img":"T4_WD_base.png"},
    # P1(监控楼栋 5#)五层: 细线全要素底图。
    # 1F/3F 用 _p1restyle(帧本就正确); 2F/4F/5F 旧帧按点位bbox框导致楼层被裁,
    # 已重构帧+刚性平移坐标 -> _p1fix_*(2026-07-10)。详见 _p1fix_报告.md
    # 相机身份: 1F/2F/3F 历史上按序号猜配(B类), 已重建 -> _p1fix3_*(A类, 自洽中位 883/575/1011mm)
    {"id":"P1_1F","prefix":"T1-P1_1F","cams_pfx":"_p1fix3_1F","img":"_p1restyle_1F_base.png","W":120000,"H":129267},
    {"id":"P1_2F","prefix":"_p1fix_2F","cams_pfx":"_p1fix3_2F","img":"_p1fix_2F_base.png","W":105630,"H":124336},
    # 3F 房名重抽(8->41, 旧的是流水线漏抓的残缺产物)
    {"id":"P1_3F","prefix":"T1-P1_3F","rooms_pfx":"_p1fix2_3F","cams_pfx":"_p1fix3_3F","img":"_p1restyle_3F_base.png","W":47612,"H":43284},
    {"id":"P1_4F","prefix":"_p1fix_4F","img":"_p1fix_4F_base.png","W":48841,"H":52424},
    {"id":"P1_5F","prefix":"_p1fix_5F","img":"_p1fix_5F_base.png","W":48824,"H":53066},
    # 地下车库(D = 地下): B2/B3/B4 三层, 2026-07-13 首次接入
    {"id":"D_B2","prefix":"D_B2","img":"D_B2_base.png"},
    {"id":"D_B3","prefix":"D_B3","img":"D_B3_base.png"},
    {"id":"D_B4","prefix":"D_B4","img":"D_B4_base.png"},
    # 9号楼(图纸号 T3, 食堂): 1F/2F/3F/屋面 四层
    {"id":"T3_1F","prefix":"T3_1F","img":"T3-1F_base.png"},
    {"id":"T3_2F","prefix":"T3_2F","img":"T3-2F_base.png"},
    {"id":"T3_3F","prefix":"T3_3F","img":"T3-3F_base.png"},
    {"id":"T3_WM","prefix":"T3_WM","img":"T3-WM_base.png"},
    # 室外总平面
    {"id":"outdoor","prefix":"outdoor","img":"outdoor_base.png"},
]
# 2026-07-17: 1F(仅存的jingzhuang路径层)改纯黑统一细线, 对齐金标准+其它烘焙楼层(原为灰蓝+外墙360超粗)
JZSTYLE=[('furn','#000000',32,0.85),('cabinet','#000000',36,0.9),('door','#000000',55,1.0),('partition','#000000',70,1.0),
         ('stair','#000000',65,1.0),('glass','#000000',65,1.0),('wall','#000000',90,1.0)]

def state2status(s):
    return "online" if s=="online" else "offline"

GEOM={}
for f in FLOORS:
    fid,pfx=f["id"],f["prefix"]
    if not f.get("img") and not os.path.exists(f"{Z}\\{pfx}_jingzhuang.json"):
        print(f"跳过 {fid}: 无 {pfx}_jingzhuang.json"); continue
    if f.get("img") and not os.path.exists(f"{Z}\\{f['img']}"):
        print(f"跳过 {fid}: 无底图 {f['img']}(未完成)"); continue
    if f.get("W") is None:
        try: m=json.load(open(f"{Z}\\{pfx}_meta.json",encoding='utf-8')); f["W"],f["H"]=m["W"],m["H"]
        except: print(f"跳过 {fid}: 无 meta.json"); continue
    # rooms_pfx/cams_pfx: 房名与点位可来自不同产物(修复期常见), 缺省跟 prefix
    rpfx=f.get("rooms_pfx",pfx); cpfx=f.get("cams_pfx",pfx)
    try: RM=json.load(open(f"{Z}\\{rpfx}_rooms.json",encoding='utf-8'))
    except: RM=[]
    try: SYM=json.load(open(f"{Z}\\{cpfx}_cam_symbols.json",encoding='utf-8'))
    except: SYM=[]
    if f.get("img"):
        # PNG 底图(QCAD 渲, 按 meta 窗口与 tx 坐标对齐)
        base=f'<image href="{f["img"]}?v={IMGVER}" x="0" y="0" width="{f["W"]}" height="{f["H"]}" preserveAspectRatio="none"/>'
    else:
        JZ=json.load(open(f"{Z}\\{pfx}_jingzhuang.json",encoding='utf-8'))
        try: OUT=json.load(open(f"{Z}\\{pfx}_outline.json",encoding='utf-8'))["outline"]
        except: OUT=""
        base=''.join(f'<path d="{JZ[g]}" stroke="{c}" stroke-width="{w}" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="{o}"/>'
                     for g,c,w,o in JZSTYLE if JZ.get(g))
        if OUT: base+=f'<path d="{OUT}" fill="none" stroke="#000000" stroke-width="90" stroke-linejoin="round" stroke-linecap="round"/>'
    # 摄像头: 新格式 {meta,cameras:[已格式化]} 直接用; 旧格式(1F list)重建
    if isinstance(SYM,dict) and "cameras" in SYM:
        cams=SYM["cameras"]
    else:
        cams=[{"n":i+1,"x":s["cx"],"y":s["cy"],"d":s["d"],"state":s["state"],
               "status":state2status(s["state"]),"place":s.get("room") or s.get("label") or "未标注",
               "gb":s.get("gb",""),"label":s.get("label",""),"ip":s.get("ip",""),
               "rot":s.get("rot",0),"dir":s.get("rot",0),"type":s.get("type") or "dome","reserved":s["state"]!="online"}
              for i,s in enumerate(SYM)]
    GEOM[fid]={"W":f["W"],"H":f["H"],"base":base,
               "rooms":[{"n":r["n"],"x":r["x"],"y":r["y"]} for r in RM],
               "cams":cams}
    print(f"{fid}: 房间名{len(RM)} 摄像头{len(cams)} 状态{dict(Counter(c['state'] for c in cams))} img={'是' if f.get('img') else '否'}")

# ★视觉令牌单一真相源: 注入 design_tokens.json -> window.DTOK (wall.jsx/floor.jsx 引用)
try: TOK=json.load(open(f"{Z}\\..\\design_tokens.json",encoding='utf-8'))
except Exception as _e: TOK={}; print("⚠️ design_tokens.json 读取失败",_e)
out="window.DTOK="+json.dumps(TOK,ensure_ascii=False)+";\n"+"window.FLOOR_GEOM="+json.dumps(GEOM,ensure_ascii=False)+";\n"
open(f"{Z}\\geom.js","w",encoding='utf-8').write(out)
print("已写出 zip\\geom.js",len(out)//1024,"KB, 楼层:",list(GEOM.keys()))
