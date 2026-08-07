# -*- coding: utf-8 -*-
"""B2 灰点二阶分析: 范围编号(~)展开、成对结构、特殊文字核对"""
import json, math, re, sys, io
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
import openpyxl

CAM = r'C:\监控管理max-shell\building_model\zip\D_B2_cam_symbols.json'
XLSX = r'C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx'

d = json.load(open(CAM, encoding='utf-8'))
cams = d['cameras']
bridged = [c for c in cams if c.get('gb')]
gray = [c for c in cams if not c.get('gb')]
used = set(c['label'] for c in bridged)

# 范围文字(来自一阶扫描结果, 局部坐标)
ranges = [
 ('B2-FY-25~28', 228270, 102069),
 ('B2-QX-105~106', 168840, 226878),
 ('B2-QX-108~109', 130174, 226994),
 ('B2-QX-110~111', 121450, 217442),
 ('B2-QX-24~25', 164737, 82576),
 ('B2-QX-27~28', 148346, 78472),
 ('B2-QX-31~32', 122896, 82533),
 ('B2-QX-33~34', 179596, 66109),
 ('B2-QX-41~42', 139517, 65674),
 ('B2-QX-54~55', 139158, 109244),
 ('B2-QX-56~57', 130995, 117657),
 ('B2-QX-61~62', 150135, 136476),
 ('B2-QX-72~73', 113436, 123697),
 ('B2-QX-86~87', 122108, 175159),
 ('B2-QX-88~89', 133071, 168221),
 ('B2-QX-90~91', 172109, 169326),
 ('B2-QX-96~97', 169516, 188263),
]
def expand(t):
    m = re.match(r'^(.*?-)(\d+)~(\d+)$', t)
    if not m: return []
    pre, a, b = m.group(1), int(m.group(2)), int(m.group(3))
    w = len(m.group(2))
    return ['%s%0*d' % (pre, w, i) for i in range(a, b+1)]

def dist(c, x, y): return math.hypot(c['x']-x, c['y']-y)

wb = openpyxl.load_workbook(XLSX, read_only=True, data_only=True)
ws = wb['地下']
rows = list(ws.iter_rows(values_only=True))
hdr = rows[1]
def col(k):
    for j, c in enumerate(hdr):
        if c and k in str(c): return j
led = {}
for r in rows[2:]:
    if r and r[col('施工点位')]:
        code = str(r[col('施工点位')]).strip()
        led[code] = (str(r[col('国标')] or '').strip(), str(r[col('IP')] or '').strip())

print('=== 范围编号文字逐个剖析 ===')
for t, tx, ty in ranges:
    mem = expand(t)
    near = sorted([(dist(c, tx, ty), c) for c in cams], key=lambda p: p[0])
    k = len(mem)
    print('\n%s  展开=%s  (文字@%.0f,%.0f)' % (t, mem, tx, ty))
    for lb in mem:
        st = '已用' if lb in used else ('台账有,未用' if lb in led else '台账无!')
        print('    %-12s %s  gb=%s' % (lb, st, led.get(lb, ('-',''))[0]))
    print('  距文字最近的 %d+2 台相机:' % k)
    for dd, c in near[:k+2]:
        tag = c['label'] if c['gb'] else 'GRAY cam-%d' % c['n']
        print('    %7.0f mm  %-16s (%.0f,%.0f) md=%s' % (dd, tag, c['x'], c['y'], c.get('matchdist')))

print('\n=== 已桥相机中 label 在图上找不到同名独立文字的(17台, 应=靠范围文字拿号的) ===')
# 一阶脚本算过 153/170 有同名文字; 这里重列
names = set()
for t, _, _ in ranges:
    names.update(expand(t))
for c in bridged:
    if c['label'] in names:
        print('  %-14s cam-n=%-4d md=%-6s (%.0f,%.0f)' % (c['label'], c['n'], c.get('matchdist'), c['x'], c['y']))

print('\n=== 特殊文字核对 ===')
# B4-YY-02 是否被 B4 层用掉
try:
    d4 = json.load(open(r'C:\监控管理max-shell\building_model\zip\D_B4_cam_symbols.json', encoding='utf-8'))
    u4 = [c['label'] for c in d4['cameras'] if c.get('label') == 'B4-YY-02']
    print('B4 层 json 中使用 B4-YY-02 的相机数:', len(u4))
except Exception as e:
    print('B4 json 读取失败:', e)
print('台账 B4-YY-02:', led.get('B4-YY-02'))
print('台账 B2-YY-02:', led.get('B2-YY-02'))
print('台账 B2-YY-03:', led.get('B2-YY-03'))
# 9#2F-BQ: 查台账所有 sheet
for sn in wb.sheetnames:
    ws2 = wb[sn]
    hit = []
    for r in ws2.iter_rows(values_only=True):
        for cell in (r or []):
            if cell and 'BQ-13' in str(cell) or (cell and 'BQ-28' in str(cell)):
                hit.append((sn, str(cell)))
                break
    if hit: print('sheet[%s] 含 BQ-13/28 的行: %d 例如 %s' % (sn, len(hit), hit[:4]))
