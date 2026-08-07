# -*- coding: utf-8 -*-
"""云线批注审计 T4 · step6: 汇总富化 result JSON(台账交叉/图例数量表/孤儿剔除/电梯相机/结论)"""
import sys, io, json
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)

BM = r'C:\监控管理max\.claude\worktrees\wf_0a170caf-176-4\building_model'
r = json.load(open(BM + r'\_cloudcheck_T4_result.json', encoding='utf-8'))

# 图例数量表(x=1944286 数量列, 已核对)
r['legend_qty'] = {
    'T4_1F': {'球形': 0, '球形人脸识别': 3, '鱼眼': 3, '半球': 23, '防油烟': 0, '枪型': 1, '预留': 0, '屋面鹰眼': 0},
    'T4_2F': {'球形': 0, '球形人脸识别': 0, '鱼眼': 2, '半球': 1, '防油烟': 0, '枪型': 2, '预留': 0, '屋面鹰眼': 0},
    'T4_JC': {'球形': 0, '球形人脸识别': 0, '鱼眼': 1, '半球': 0, '防油烟': 0, '枪型': 2, '预留': 0, '屋面鹰眼': 0},
    'T4_3F': {'球形': 0, '球形人脸识别': 0, '鱼眼': 2, '半球': 18, '防油烟': 0, '枪型': 5, '预留': 0, '屋面鹰眼': 0},
    'T4_4F': {'球形': 0, '球形人脸识别': 0, '鱼眼': 2, '半球': 25, '防油烟': 10, '枪型': 2, '预留': 0, '屋面鹰眼': 0},
    'T4_WD': {'球形': 0, '球形人脸识别': 0, '鱼眼': 1, '半球': 0, '防油烟': 0, '枪型': 2, '预留': 0, '屋面鹰眼': 0},
}
r['ledger_check'] = {
    'sheet': '2#', 'rows_by_floor': {'1F': 30, '2F': 5, '夹层': 3, '3F': 25, '4F': 39, '屋面': 3},
    'viewer_by_floor': {'1F': 30, '2F': 5, '夹层': 3, '3F': 25, '4F': 39, '屋面': 3},
    'findings': [
        '台账 4F 有 39 行, 其中含 4F-QX-02(gb=42011100001320022090, ip=10.209.22.91) — 旧记录"4F新增相机台账无行"不成立',
        '台账"位置标签"列把枪型(QX)记成 BQ 系列续号: 1F-QX-01→2#1F-BQ-24, 3F-QX-05→2#3F-BQ-23, 4F-QX-01→2#4F-BQ-26, 4F-QX-02→2#4F-BQ-27 (平台侧型号身份丢失的源头之一)',
        '3F: 图纸编号文字有 3F-BQ-23, 台账施工点位列无此行(已知问题三-1); 台账 2#3F-BQ-23 位置标签属于 3F-QX-05 行, 两者是不同位置的两台相机, 勿混同',
    ],
}
# new_missing 重整: 孤儿半球剔除(证据=3F图例半球数量18=图内实数), 电梯摄像机3台保留
nm = []
for x in r['new_missing']:
    if x['block'] == '半球摄像机' and x['wx'] < 1800000:
        r['notes'].append('3F band x=1619412 的孤儿半球符号=绘图残留(远离六张图纸幅面, 3F图例半球数量18与图内实数吻合, 不含它), 不计入漏收')
    else:
        x['class'] = '电梯轿厢半球(块名=电梯摄像机, 属性字="电梯用半球摄像机", 画在1F电梯井)'
        x['identity'] = '待补身份: 图上无点位编号, 台账2#无对应行, 图例数量表也不含电梯摄像机 — 疑属电梯随机配套, 需现场/合同确认归属'
        nm.append(x)
r['new_missing'] = nm

# 4F 无编号枪型: 候选身份说明(不桥接)
r['unnumbered_4F_QX'] = {
    'viewer': 'T4_4F n=1 (灰点 label="" gb="" state=unknown) local=(31937.2,27954.4)',
    'dxf': '枪型摄像机符号($equip$00002965) 世界=(1898111,-3020492) 距 viewer 点 699mm; 图上无编号文字',
    'candidate': '台账 4F-QX-02(gb=42011100001320022090) 是 4F 唯一未绑行; 图例 4F 枪型数量=2 与符号数吻合',
    'rule': '按"严禁猜身份"铁律不自动绑定, 建议现场确认后人工补录; 旧记录称此台为"新增半球"系误记, 实为枪型',
}
# 云线-viewer 补充: C12/C13 因换算噪声 bbox 未罩住, 实际对应相机
for c in r['clouds']:
    if c['id'] == 'C12':
        c['viewer_cams_inside'] = ['3F-QX-05(bbox外~1km内,换算噪声)']
        c['note'] = '云内符号=枪型$equip$00002965, 即 3F-QX-05(n=25), 现 viewer 在线'
    if c['id'] == 'C13':
        c['viewer_cams_inside'] = ['3F-YY-02(bbox外~1km内,换算噪声)']
        c['note'] = '云内符号=鱼眼$equip$00002731, 即 3F-YY-02(n=24), 现 viewer 在线'
    if c['id'] == 'C09':
        c['note'] = 'CLOUD 图层小云(597mm), 无相机符号, 圈的是 1F-BQ-19/20 旁的施工做法说明(开槽穿线并封堵/高于吊顶高度)'
    if c['id'] == 'C18':
        c['note'] = 'TEL_MODI 小云, 无相机, 圈"安装至已有机柜内"接线说明(新增相机的配套施工)'

# 图签级批注(每张图重复): 云线圈=预留点位
for k, fl in enumerate(['T4_1F', 'T4_2F', 'T4_JC', 'T4_3F', 'T4_4F', 'T4_WD']):
    r['annotations'].append(dict(text='注：图中云线圈标注的表示预留点位，特别标注除外。',
                                 x=1929344, y=-3373145 + k * 84100, layer='E_Caption', floor=fl))

# 放线未安装云 与 当前在线状态 的对照
r['reserved_cloud_status'] = [
    {'cloud': 'C01', 'cam': '1F-YY-03', 'now': 'online'},
    {'cloud': 'C02', 'cam': '1F-BQ-15', 'now': 'offline'},
    {'cloud': 'C03', 'cam': '1F-BQ-14', 'now': 'offline'},
    {'cloud': 'C04', 'cam': '1F-BQ-13', 'now': 'offline'},
    {'cloud': 'C05', 'cam': '1F-BQ-12', 'now': 'offline'},
    {'cloud': 'C06', 'cam': '1F-QX-01', 'now': 'online'},
    {'cloud': 'C07', 'cam': '1F-BQ-17', 'now': 'offline'},
    {'cloud': 'C08', 'cam': '1F-BQ-20', 'now': 'offline'},
    {'cloud': 'C10', 'cam': '1F-BQ-19', 'now': 'offline'},
    {'cloud': 'C11', 'cam': '1F-QJ-01', 'now': 'offline'},
    {'cloud': 'C12', 'cam': '3F-QX-05', 'now': 'online'},
    {'cloud': 'C13', 'cam': '3F-YY-02', 'now': 'online'},
]
r['summary'] = {
    'clouds': len(r['clouds']),
    'annotations': len(r['annotations']),
    'new_missing': len(r['new_missing']),
    'type_mismatch': len(r['type_mismatch']),
}
json.dump(r, open(BM + r'\_cloudcheck_T4_result.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('summary:', r['summary'])
print('saved ->', BM + r'\_cloudcheck_T4_result.json')
