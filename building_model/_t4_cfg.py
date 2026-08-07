# -*- coding: utf-8 -*-
"""T4 各精装楼层生产配置(单一真相源). 4 个探测 agent (2026-07-03) 探明的每层参数.
   文件命名: zip\\T4_<FL>_base.png / _meta.json / _rooms.json / _cam_symbols.json (viewer 用, FL 大写)
             zip\\_t4_<fl>_full.png / _wallmask.png / _secuwall.png (中间产物, fl 小写)"""
B = r"C:\监控管理max-shell\building_model"

# 全楼层通用的"全要素"叠加层(墙以外的门/楼梯/电梯/家具/洁具/栏杆; 某层不存在则自动忽略)
COMMON_FULL = {
    'AR-楼梯', 'STAIR', '4119_Exhibition_Hall$0$A_B_STAIR',
    'AR-电梯轿厢', 'AR-自动扶梯', 'AR-踏步台阶',
    'FF-门', 'FF-门套', 'FF-门槛线', 'FC-门槛线',
    'FF-固定家具', 'FF-活动家具', 'J-FF-活动家具', 'F-活动家私',
    'FF-到顶隔断、家具', 'FF-FURN', '1-Loose Furn 活動家俬',
    'FF-洁具', 'FF-洁具悬空', 'F-洁具厨具', 'TOILET',
    'FF-栏杆', 'FF-中庭玻璃', 'FF-中庭扶手', 'FF-中庭边框',
    'FF-商铺玻璃线', 'FF-驳接爪',
    'AR-防火卷帘', '上空', '0',
}
# 注: 有意不含 AR-装饰完成面/FC-地面造型/RC-天花* -> 避免地面拼花/天花大面积填充盖住平面(2F展厅踩过)

FL = {
    '1F': dict(
        src='T4_1F.dxf', X0=4463694, Y0=2443481, W=55200, H=55200,
        walls={'AR-墙体', 'AR-幕墙', 'AR-新增墙体', 'J-AR-新增墙体', 'AR-柱体', 'COLUMN',
               'COLU', 'WALL', 'CURTWALL', 'AR-管井', 'AR-窗线', 'WINDOW',
               'A_B_FAC_GLAS', 'A_B_STE', 'AR-防火卷帘'},
        full_extra={'FF-门', 'FF-门套'},
        kill={'A$C09CE6F41', 'A$C01343C89', 'A$C7f9c9ec4', 'A$C5D2440A9'},
        rooms_layers={'AR-文字标注', 'PUB_TEXT'},
        secu_block='01底图', secu_band=(-3395000, -3325000),
        tz='1F', numbered=True),
    '2F': dict(
        src='T4_2F.dxf', X0=219095, Y0=29971, W=43400, H=43400,
        walls={'CURTWALL', 'WALL', 'STAIR', 'WINDOW', '4119_Exhibition_Hall$0$A_B_STAIR',
               'AR-管井', 'COLUMN'},
        full_extra={'A_0_HELP', 'A_B_STE'},
        kill=set(),
        rooms_layers={'AR-房间名', 'AR-文字标注', 'PUB_TEXT'},
        secu_block='T4栋2F底图', secu_band=(-3292000, -3250000),
        tz='2F', numbered=False),
    '3F': dict(
        src='T4_3F.dxf', X0=23221, Y0=16875, W=47651, H=47650,
        walls={'AR-幕墙', 'AR-新增墙体', 'AR-墙体', 'CURTWALL', 'COLUMN', 'WALL',
               'AR-窗线', 'WINDOW', '上空', 'AR-柱体', 'AR-管井'},
        full_extra=set(),
        kill={'element_plan_facade_vertical', 'A$C4bcdd73b', 'A$C1C5B33CC',
              'A$C101F6FEB', 'A$C5EB06D78', 'A$C5AD068CF', 'A$C9f761e08'},
        rooms_layers={'AR-房间名', 'AR-文字标注', 'PUB_TEXT'},
        secu_block='T4栋3F底图', secu_band=(-3145000, -3072000),
        tz='3F', numbered=True),
    '4F': dict(
        src='T4_4F.dxf', X0=162759, Y0=-70862, W=46800, H=46800,
        walls={'AR-墙体', 'AR-幕墙', 'AR-新增墙体', 'AR-柱体', 'WINDOW', '墙身窗户',
               'AR-楼梯', 'WALL', 'STAIR', 'AR-管井'},
        full_extra={'AR-窗帘'},
        kill={'element_plan_facade_vertical', 'vertical_profi', 'A$C19176A4A',
              'A$C5FEB4A74', 'A$Ccef89290', 'A$C06F42AA2', 'A$C42C6043A',
              'A$C78722052', 'A$C63F547D3'},
        rooms_layers={'AR-房间名', 'AR-文字标注', 'PUB_TEXT'},
        secu_block='T4栋4F层底图', secu_band=(-3060000, -2990000),
        tz='4F', numbered=True),
}

def full_layers(fl):
    c = FL[fl]
    return set(c['walls']) | set(c['full_extra']) | COMMON_FULL
