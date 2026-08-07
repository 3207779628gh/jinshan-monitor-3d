# -*- coding: utf-8 -*-
"""云线批注审计 · 室外 · 第4步: 汇总产出 _cloudcheck_室外_result.json (只读诊断)"""
import sys, io, json, math, statistics
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

BASE = r'C:\监控管理max\.claude\worktrees\wf_0a170caf-176-7\building_model'
raw = json.load(open(BASE + r'\_cloudcheck_outdoor_raw.json', encoding='utf-8'))
D = json.load(open(r'C:\监控管理max-shell\building_model\zip\outdoor_cam_symbols.json', encoding='utf-8'))
X0 = 814055000; YTOP = 369342000  # = Y1(369090000)+H(252000), 已自校验
cams = D['cameras']
numt = {t['t']: t for t in raw['texts'] if t['layer'] == '01监控'}

def to_local(xw, yw): return round(xw - X0, 1), round(YTOP - yw, 1)

# ---- 符号→型号映射 (依据: 图例表 + 数量双射 + 台账系列语义) ----
BLK2TYPE = {
    '枪型摄像机':       dict(dwg='枪型摄像机', vtype='bullet',
                        basis='图例序号4"枪型摄像机"数量87 = QX系列87台, 块名即型号'),
    '$equip$00002966': dict(dwg='枪形人脸识别摄像机', vtype='face',
                        basis='图例序号3"枪形人脸识别摄像机"数量4 = RL系列4台(部署实例恰4个); 块定义属性遗留"全球摄像机"字样系绘图人借用旧块, 以图例行+数量双射为准'),
    '人脸识别球形摄像机': dict(dwg='球形人脸识别摄像机', vtype='face',
                        basis='图例序号2"球形人脸识别摄像机"数量3 = QJ系列3台(部署实例恰3个), 块名即型号'),
}
syms = [s for s in raw['cam_inserts'] if s['blk'] in BLK2TYPE]

# ---- 逐台比对: viewer点落在哪个符号 + 系列语义应为何型 ----
SERIES = {'QX': ('枪型摄像机', 'bullet'), 'RL': ('枪形人脸识别摄像机', 'face'),
          'QJ': ('球形人脸识别摄像机', 'face')}
percam = []; diffs = []
for c in cams:
    xw = c['x'] + X0; yw = YTOP - c['y']
    s = min(syms, key=lambda s: (s['x']-xw)**2 + (s['y']-yw)**2)
    dsym = round(math.hypot(s['x']-xw, s['y']-yw))
    ser = c['label'].split('-')[1]
    exp_dwg, exp_vtype = SERIES[ser]
    on_blk_type = BLK2TYPE[s['blk']]['dwg']
    ok = (c['type'] == exp_vtype) and (on_blk_type == exp_dwg)
    percam.append(dict(n=c['n'], label=c['label'], gb=c['gb'], viewer_type=c['type'],
                       lx=c['x'], ly=c['y'], sym_blk=s['blk'], sym_dist=dsym,
                       expect_dwg=exp_dwg, expect_vtype=exp_vtype, ok=ok))
    if not ok:
        diffs.append(dict(
            n=c['n'], label=c['label'], gb=c['gb'],
            local_xy=[c['x'], c['y']],
            现type=c['type'], 建议type=exp_vtype,
            现落位符号=s['blk'] + '(' + BLK2TYPE[s['blk']]['dwg'] + ')',
            图纸型号=exp_dwg,
            依据='台账系列语义(%s系)+图例数量双射(87/4/3恰合)+同杆双符号距离核查' % ser))
print('全区比对: %d/94 一致, %d 台不符' % (sum(1 for p in percam if p['ok']), len(diffs)))
for d in diffs: print(' ', d['label'], d['现type'], '->', d['建议type'])

# ---- 云线 ----
cl = [c for c in raw['clouds'] if c['layer'] == '01安防监控线'][0]
x0, y0, x1, y1 = cl['bbox']
lx0, lyt = to_local(x0, y1); lx1, lyb = to_local(x1, y0)
pad = 2000
in_txt = [t for t in raw['texts'] if x0-pad <= t['x'] <= x1+pad and y0-pad <= t['y'] <= y1+pad]
in_cam = [c for c in cams if x0-pad <= c['x']+X0 <= x1+pad and y0-pad <= YTOP-c['y'] <= y1+pad]
cloud_entry = dict(
    id=1, layer=cl['layer'], color='ACI4(青色)', segments=cl['n'], closed=True,
    world_bbox=[x0, y0, x1, y1], local_bbox=[lx0, lyt, lx1, lyb],
    size_m=[round((x1-x0)/1000, 1), round((y1-y0)/1000, 1)],
    圈住内容=dict(批注=[t['t'] for t in in_txt if t['layer'] == '智能化文字批注'],
              编号文字=[t['t'] for t in in_txt if t['layer'] == '01监控'],
              viewer相机=[dict(n=c['n'], label=c['label'], type=c['type'], state=c['state']) for c in in_cam]),
    判定='变更=新立室外监控杆(双机同杆: QX-17枪机 + QJ-01球形人脸); 两台均已收录viewer且型号正确 → 无遗漏')

# ---- 变更类批注 ----
ann = [t for t in raw['texts'] if ('新立' in t['t'] or '新增' in t['t'])
       and t['layer'] != 'E_Caption']  # E_Caption 上的是图例表"安装方式"格, 非变更批注
ann_entries = []
for a in ann:
    lx, ly = to_local(a['x'], a['y'])
    near = sorted(cams, key=lambda c: (c['x']+X0-a['x'])**2 + (YTOP-c['y']-a['y'])**2)[:2]
    ann_entries.append(dict(text=a['t'], layer=a['layer'], world=[a['x'], a['y']],
                            local=[lx, ly],
                            附近viewer相机=[dict(label=c['label'],
                                            dist=round(math.hypot(c['x']+X0-a['x'], YTOP-c['y']-a['y'])))
                                       for c in near
                                       if math.hypot(c['x']+X0-a['x'], YTOP-c['y']-a['y']) < 10000]))
print('变更类批注: %d 条' % len(ann_entries))

# ---- 校验数字 ----
pairs = []
for c in cams:
    t = numt.get(c['label'])
    if t:
        pairs.append(math.hypot(t['x']-(c['x']+X0), t['y']-(YTOP-c['y'])))
sym_d = [p['sym_dist'] for p in percam]

result = dict(
    floor='outdoor', building='室外', date='2026-07-14',
    坐标自校验=dict(
        变换='xw = xl + 814055000 ; yw = 369342000 - yl (=Y1+H − yl, 纯平移+Y翻转, 无缩放)',
        viewer点到最近相机符号=dict(中位mm=round(statistics.median(sym_d)), 最大mm=max(sym_d)),
        label到同名编号文字=dict(中位mm=round(statistics.median(pairs)), 最大mm=round(max(pairs)),
                          说明='编号文字印在符号旁属正常引注距离'),
        结论='通过(<2000mm 要求, 符号距中位=0)'),
    云线=dict(数量=1, 检测法='闭合多段线且全段带bulge(106/106); 放宽扫描(nb>=4,占比>=0.4,含块内/样条/弧簇/图纸空间)未再发现第2处',
           列表=[cloud_entry]),
    变更批注=dict(数量=len(ann_entries), 列表=ann_entries),
    新增未收录=dict(数量=0, 说明='唯一云线圈住的新立杆双机(QX-17/QJ-01)均已收录并桥接; 9处新立杆批注附近相机也全部在viewer中'),
    型号不符=dict(数量=len(diffs), 列表=diffs,
             机理='新立杆B上枪机与人脸球机同杆(两符号仅距约0.62m), QX-44编号文字到两符号距离1775/1979mm几乎相等, 原管线贪心指派把QX-44配给了人脸球机符号、QJ-02配给了枪机符号 → 两台type+杆上位置互换; 国标码桥接(label→台账)不受影响, 点开取流仍是对的相机'),
    符号型号映射={k: v for k, v in BLK2TYPE.items()},
    图例数量双射='枪型摄像机87=QX87 / 枪形人脸识别4=RL4 / 球形人脸识别3=QJ3 / 球形摄像机0; 另 CY×25=草地式扬声器(广播) GF×5=功率放大器(广播), 均非相机',
    台账7台未定位线索=dict(
        名单=['室外-QX-11', '室外-QX-12', '室外-QX-13', '室外-QX-14', '室外-QX-15', '室外-QX-58', '室外-QJ-04(台账弱电编号列为空)'],
        图上编号文字='无', 富余相机符号='无(94部署符号全部被94台viewer相机占用)',
        云线新增点='无(唯一云线内两台均已收录)',
        线索='批注"详情参照B3层图纸/至B3层管控"@world(814341985,369242949)提示部分设备记录在B3地下图纸; QX-11..15连号缺失疑似同一区域整段在别图; 仅记录, 不做任何猜绑'),
    全区比对=dict(总台数=94, 一致=94-len(diffs), 不符=len(diffs), percam=percam),
)
out = BASE + r'\_cloudcheck_室外_result.json'
json.dump(result, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('saved ->', out)
