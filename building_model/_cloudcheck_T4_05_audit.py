# -*- coding: utf-8 -*-
"""云线批注审计 T4 · step5: 主审计
1) 各层 世界->局部 拟合自校验 (label ↔ 图上编号文字)
2) 云线归楼层 + 云内相机核查 + 批注关联
3) 全楼型号比对: DXF 符号块 vs viewer type (几何一对一贪心, 阈值3000mm)
产物: _cloudcheck_T4_result.json
"""
import sys, io, json, math, re, collections
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)

BM_W = r'C:\监控管理max\.claude\worktrees\wf_0a170caf-176-4\building_model'   # worktree(写)
BM_R = r'C:\监控管理max-shell\building_model'                                  # 主工作区(读)

raw = json.load(open(BM_W + r'\_cloudcheck_T4_raw.json', encoding='utf-8'))
inserts = json.load(open(BM_W + r'\_cloudcheck_T4_inserts.json', encoding='utf-8'))
texts = raw['texts']

# ---------- 楼层 sheet 带(由每张图签"注:云线圈"文字 y=note±42050 推得, pitch=84100) ----------
SHEET = {  # fl: (ylo, yhi)
    'T4_1F': (-3415195, -3331095),
    'T4_2F': (-3331095, -3246995),
    'T4_JC': (-3246995, -3162895),
    'T4_3F': (-3162895, -3078795),
    'T4_4F': (-3078795, -2994695),
    'T4_WD': (-2994695, -2910595),
}
PREF = {'T4_1F': '1F', 'T4_2F': '2F', 'T4_JC': '夹层', 'T4_3F': '3F', 'T4_4F': '4F', 'T4_WD': '屋面'}
def floor_of(y):
    for fl, (lo, hi) in SHEET.items():
        if lo <= y < hi:
            return fl
    return None

# ---------- 编号文字 ----------
pat = re.compile(r'^(1F|2F|夹层|3F|4F|屋面)-(BQ|QX|YY|OH|FY|QJ)-(\d+)$')
numtexts = {}   # label -> (x,y)
for t in texts:
    if t['layer'] == '01监控点编号' and pat.match(t['text'].strip()):
        numtexts[t['text'].strip()] = (t['x'], t['y'])
print('编号文字合计:', len(numtexts))

# ---------- 图纸符号块 -> 型号 ----------
BLOCK2TYPE = {
    '半球摄像机':        ('半球',           'dome'),
    '$equip$00002965':  ('枪型',           'bullet'),
    '$equip$00002731':  ('鱼眼',           'fisheye'),
    '人脸识别球形摄像机': ('球形人脸识别',    'ptz'),
    '快速球型摄像机':     ('快速球',         'ptz'),
    '防油烟摄像机':       ('防油烟(枪式)',   'bullet-fume'),
    '电梯摄像机':         ('电梯半球',       'dome-elevator'),
    '预留摄像头':         ('预留点位',       'reserved'),
    '$equip$00002969':  ('屋面室外鹰眼',    'eagle-eye'),
}
CODE_EXPECT = {'BQ': '半球摄像机', 'QX': '$equip$00002965', 'YY': '$equip$00002731',
               'QJ': '人脸识别球形摄像机', 'FY': '防油烟摄像机', 'OH': '$equip$00002969'}

camins = [i for i in inserts if i['block'] in BLOCK2TYPE and i['x'] < 1920000 and i['depth'] == 0]
byfl_ins = collections.defaultdict(list)
for i in camins:
    fl = floor_of(i['y'])
    if fl: byfl_ins[fl].append(i)
print('\n== 平面区相机符号块按层 ==')
for fl in SHEET:
    c = collections.Counter(i['block'] for i in byfl_ins[fl])
    print(' %-6s %2d 台  %s' % (fl, len(byfl_ins[fl]), dict(c)))

# ---------- viewer 数据 + 世界->局部拟合自校验 ----------
def load_cams(fl):
    b = open(BM_R + r'\zip\%s_cam_symbols.json' % fl, 'rb').read()
    try: d = json.loads(b.decode('utf-8'))
    except UnicodeDecodeError: d = json.loads(b.decode('gbk', errors='replace'))
    return d['cameras']

def canon_label(lab, fl):
    """JC/WD 文件里中文前缀已损坏(U+FFFD), 用后缀 + 层前缀重建"""
    if not lab: return ''
    m = re.search(r'(BQ|QX|YY|OH|FY|QJ)-(\d+)$', lab)
    if m: return PREF[fl] + '-' + m.group(1) + '-' + m.group(2)
    return lab

fits = {}
print('\n== 各层 世界<->局部 拟合自校验 ==')
for fl in SHEET:
    cams = load_cams(fl)
    pairs = []
    for c in cams:
        lab = canon_label(c.get('label', ''), fl)
        if lab and lab in numtexts:
            wx, wy = numtexts[lab]
            pairs.append((c['x'], c['y'], wx, wy, lab))
    if len(pairs) >= 3:
        A = sorted(wx - x for x, y, wx, wy, _ in pairs)[len(pairs)//2]
        B = sorted(wy + y for x, y, wx, wy, _ in pairs)[len(pairs)//2]
        res = sorted(math.hypot(x + A - wx, B - y - wy) for x, y, wx, wy, _ in pairs)
        med = res[len(res)//2]
        fits[fl] = dict(A=A, B=B, n=len(pairs), med=round(med), mx=round(res[-1]))
        print(' %-6s 配对%2d  A=%.0f B=%.0f  中位残差=%.0fmm 最大=%.0fmm %s' % (
            fl, len(pairs), A, B, med, res[-1], 'OK' if med < 2000 else '!! 超限'))
    else:
        fits[fl] = None
        print(' %-6s 配对不足(%d) — 拟合受限' % (fl, len(pairs)))

# ---------- 相机世界坐标 + 全楼几何匹配 ----------
result = dict(building='2号楼', tower='T4', clouds=[], annotations=[], floors={},
              new_missing=[], type_mismatch=[], legend={}, notes=[])

TYPE_CN = {v[1]: v[0] for v in BLOCK2TYPE.values()}
mismatches = []
newmiss = []
floors_out = {}
for fl in SHEET:
    cams = load_cams(fl)
    fit = fits[fl]
    fo = dict(viewer_count=len(cams), dxf_count=len(byfl_ins[fl]), fit=fit,
              matched=[], dxf_only=[], viewer_only=[])
    if fit:
        A, B = fit['A'], fit['B']
        wc = [(c['x'] + A, B - c['y'], c) for c in cams]
        pairs = []
        for ii, i in enumerate(byfl_ins[fl]):
            for jj, (wx, wy, c) in enumerate(wc):
                d = math.hypot(i['x'] - wx, i['y'] - wy)
                if d < 3000: pairs.append((d, ii, jj))
        pairs.sort()
        ui, uj = set(), set()
        match = {}
        for d, ii, jj in pairs:
            if ii in ui or jj in uj: continue
            ui.add(ii); uj.add(jj); match[ii] = (jj, d)
        for ii, i in enumerate(byfl_ins[fl]):
            cn, ty = BLOCK2TYPE[i['block']]
            if ii in match:
                jj, d = match[ii]
                c = wc[jj][2]
                lab = canon_label(c.get('label', ''), fl)
                rec = dict(n=c['n'], label=lab, gb=c.get('gb', ''), lx=c['x'], ly=c['y'],
                           block=i['block'], dxf_type=cn, viewer_type=c.get('type', ''), d=round(d))
                fo['matched'].append(rec)
                if ty not in ('reserved',) and c.get('type', '') != ty:
                    mismatches.append(dict(floor=fl, **rec, suggest_type=ty))
                # 编号系列 vs 符号块 交叉核对
                m = re.match(r'^.+-(BQ|QX|YY|OH|FY|QJ)-\d+$', lab or '')
                if m and CODE_EXPECT.get(m.group(1)) != i['block']:
                    rec['code_vs_block'] = '编号系列%s 但符号块=%s(以符号块为准)' % (m.group(1), i['block'])
            else:
                rec = dict(block=i['block'], dxf_type=cn, wx=i['x'], wy=i['y'],
                           lx=round(i['x'] - A, 1), ly=round(B - i['y'], 1))
                fo['dxf_only'].append(rec)
                if ty != 'reserved':
                    newmiss.append(dict(floor=fl, **rec))
        for jj, (wx, wy, c) in enumerate(wc):
            if jj not in uj:
                fo['viewer_only'].append(dict(n=c['n'], label=canon_label(c.get('label',''),fl),
                                              gb=c.get('gb',''), lx=c['x'], ly=c['y']))
    floors_out[fl] = fo

print('\n== 全楼几何匹配 ==')
for fl, fo in floors_out.items():
    print(' %-6s viewer=%2d dxf=%2d 配上=%2d  dxf独有=%d viewer独有=%d' % (
        fl, fo['viewer_count'], fo['dxf_count'], len(fo['matched']),
        len(fo['dxf_only']), len(fo['viewer_only'])))
    for r in fo['dxf_only']:
        print('    DXF独有: %-18s %s w=(%.0f,%.0f) local=(%.0f,%.0f)' % (r['block'], r['dxf_type'], r['wx'], r['wy'], r['lx'], r['ly']))
    for r in fo['viewer_only']:
        print('    viewer独有: n=%s %s gb=%s local=(%.0f,%.0f)' % (r['n'], r['label'], r['gb'], r['lx'], r['ly']))

# ---------- 云线(真云线) ----------
REAL_CLOUD_LAYERS = ('CLOUD', 'TEL_MODI', '01监控放线未安装')
clouds = [c for c in raw['clouds'] if c['layer'] in REAL_CLOUD_LAYERS and c['path'] == 'msp']
ann_kw = ('新增', '现场实际', '实际是', '实际为', '变更', '取消', '移位', '改为', '未安装',
          '开槽', '封堵', '吊顶', '机柜', '弱电井')
anns = [t for t in texts if t['layer'] == '01情况说明'] + \
       [t for t in texts if t['layer'] == '01监控点编号' and not pat.match(t['text'].strip())]

print('\n== 云线 %d 条 ==' % len(clouds))
cl_out = []
for k, c in enumerate(sorted(clouds, key=lambda c: (c['cy'], c['cx']))):
    fl = floor_of(c['cy'])
    # 关联批注: 云 bbox 外扩3500 内的批注文字
    near_ann = [t['text'] for t in anns
                if c['bbox'][0]-3500 < t['x'] < c['bbox'][2]+3500 and c['bbox'][1]-3500 < t['y'] < c['bbox'][3]+3500]
    # 云内相机符号
    inside = [i for i in camins
              if c['bbox'][0]-200 < i['x'] < c['bbox'][2]+200 and c['bbox'][1]-200 < i['y'] < c['bbox'][3]+200]
    # 云内 viewer 相机
    vin = []
    if fl and fits.get(fl):
        A, B = fits[fl]['A'], fits[fl]['B']
        for cc in load_cams(fl):
            wx, wy = cc['x'] + A, B - cc['y']
            if c['bbox'][0]-200 < wx < c['bbox'][2]+200 and c['bbox'][1]-200 < wy < c['bbox'][3]+200:
                vin.append(canon_label(cc.get('label',''), fl) or ('n=%s无label' % cc['n']))
    rec = dict(id='C%02d' % (k+1), floor=fl, layer=c['layer'], cx=round(c['cx']), cy=round(c['cy']),
               w=round(c['w_mm']), h=round(c['h_mm']),
               dxf_cams_inside=[i['block'] for i in inside], viewer_cams_inside=vin, annotations=near_ann)
    cl_out.append(rec)
    print(' %s %-6s %-14s c=(%.0f,%.0f) %dx%d 内DXF符号=%s viewer=%s 批注=%s' % (
        rec['id'], fl, c['layer'], c['cx'], c['cy'], rec['w'], rec['h'],
        rec['dxf_cams_inside'], vin, near_ann))

result['clouds'] = cl_out
result['annotations'] = [dict(text=t['text'], x=t['x'], y=t['y'], layer=t['layer'], floor=floor_of(t['y'])) for t in anns]
result['floors'] = floors_out
result['new_missing'] = newmiss
result['type_mismatch'] = mismatches
result['legend'] = {b: dict(type_cn=v[0], type=v[1]) for b, v in BLOCK2TYPE.items()}
result['legend_note'] = '注：图中云线圈标注的表示预留点位，特别标注除外。(每张图签重复, 共6处)'

print('\n型号不符合计: %d' % len(mismatches))
print('DXF独有(疑新增/未收录, 排除预留): %d' % len(newmiss))
json.dump(result, open(BM_W + r'\_cloudcheck_T4_result.json', 'w', encoding='utf-8'),
          ensure_ascii=False, indent=1)
print('saved ->', BM_W + r'\_cloudcheck_T4_result.json')
