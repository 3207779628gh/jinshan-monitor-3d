# -*- coding: utf-8 -*-
"""
诊断: 地下车库 B2 层 27 个灰点相机(gb="")的根本原因。
只读分析, 不改任何 viewer 数据文件。
步骤:
 1. 递归扫 DXF(展开 INSERT 块+套变换矩阵), 取 B2 帧内 01监控点编号 层全部文字
 2. 验证坐标换算方向(用已桥接相机 label vs 编号文字位置)
 3. 27 灰点 → 最近的未占用编号文字, <=4500mm 贪心一对一
 4. 补到的编号 → 台账地下sheet 施工点位编号精确匹配 → 国标码/IP
"""
import json, math, sys, io
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
import ezdxf
from ezdxf.math import Matrix44
import openpyxl

DXF = r'C:\监控管理max-shell\building_model\dxf_out\2-secu-安防平面-D.dxf'
CAM = r'C:\监控管理max-shell\building_model\zip\D_B2_cam_symbols.json'
XLSX = r'C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx'
X0, Y1, W, H = 842977, 552077, 274866, 250534
LAYER = '01监控点编号'
THR = 4500.0

# ---------- 1. 递归扫编号文字 ----------
doc = ezdxf.readfile(DXF)
texts = []   # (raw_text, world_x, world_y, source_type, depth)

def walk(layout, m, depth=0):
    if depth > 8: return
    for e in layout:
        t = e.dxftype()
        if t == 'INSERT':
            # 块引用上的属性 ATTRIB 也要扫
            try:
                for a in e.attribs:
                    if a.dxf.layer == LAYER:
                        p = a.dxf.insert
                        v = m.transform((p.x, p.y, 0))
                        texts.append((a.dxf.text.strip(), v.x, v.y, 'ATTRIB', depth))
            except Exception:
                pass
            try:
                em = e.matrix44()
            except Exception:
                continue
            blk = doc.blocks.get(e.dxf.name)
            if blk is not None:
                walk(blk, m @ em, depth + 1)
        elif t in ('TEXT', 'MTEXT'):
            try:
                if e.dxf.layer != LAYER: continue
                s = (e.dxf.text if t == 'TEXT' else e.plain_text()).strip()
                p = e.dxf.insert
                v = m.transform((p.x, p.y, 0))
                texts.append((s, v.x, v.y, t, depth))
            except Exception:
                pass

walk(doc.modelspace(), Matrix44())
print('全图 %s 层文字总数(递归): %d' % (LAYER, len(texts)))

# B2 帧过滤 (世界坐标: x in [X0,X0+W], y in [Y1-H, Y1])
inb2 = [t for t in texts if X0 <= t[1] <= X0+W and Y1-H <= t[2] <= Y1
        and abs(t[1]) < 1e19 and abs(t[2]) < 1e19]
print('B2 帧内编号文字: %d 条' % len(inb2))
from collections import Counter
c = Counter(t[0] for t in inb2)
dups = {k: v for k, v in c.items() if v > 1}
if dups: print('重复文字:', dups)

# 局部坐标: tx = x - X0, ty = Y1 - y
nums = []
for s, x, y, src, dep in inb2:
    nums.append({'text': s, 'tx': x - X0, 'ty': Y1 - y, 'src': src, 'depth': dep})
nums.sort(key=lambda n: n['text'])
print('\n全部编号列表(%d):' % len(nums))
for n in nums:
    print('  %-16s tx=%9.1f ty=%9.1f %s d%d' % (n['text'], n['tx'], n['ty'], n['src'], n['depth']))

# ---------- 2. 载相机 + 验证坐标方向 ----------
d = json.load(open(CAM, encoding='utf-8'))
cams = d['cameras']
bridged = [c for c in cams if c.get('gb')]
gray = [c for c in cams if not c.get('gb')]
print('\n相机: %d 台, 已桥 %d, 灰点 %d' % (len(cams), len(bridged), len(gray)))

def dist(a, b): return math.hypot(a[0]-b[0], a[1]-b[1])

# 验证: 已桥相机 label 应能在 nums 里找到同名文字且距离很近
byname = {}
for n in nums: byname.setdefault(n['text'], []).append(n)
ver = []
for c0 in bridged:
    lb = c0['label']
    if lb in byname:
        dmin = min(dist((c0['x'], c0['y']), (n['tx'], n['ty'])) for n in byname[lb])
        ver.append(dmin)
ver.sort()
import statistics
print('坐标方向验证: %d/%d 已桥相机的 label 在图上找到同名编号文字' % (len(ver), len(bridged)))
if ver:
    print('  相机→同名文字距离: 中位 %.0f mm, 最大 %.0f mm' % (statistics.median(ver), ver[-1]))

# ---------- 3. 已用编号 vs 未用编号 ----------
used_labels = set(c0['label'] for c0 in bridged)
unused = [n for n in nums if n['text'] not in used_labels]
print('\n已桥接消费的编号: %d 个; 图上未被占用的编号文字: %d 个' % (len(used_labels), len(unused)))
for n in unused: print('  未用:', n['text'], '(tx=%.0f, ty=%.0f)' % (n['tx'], n['ty']))

# 灰点 → 未用编号, 全对距离升序贪心一对一
pairs = []
for g in gray:
    for n in unused:
        dd = dist((g['x'], g['y']), (n['tx'], n['ty']))
        pairs.append((dd, g['n'], n['text']))
pairs.sort()
gtaken, ntaken, assign = set(), set(), {}
for dd, gn, nt in pairs:
    if dd > THR: break
    if gn in gtaken or nt in ntaken: continue
    gtaken.add(gn); ntaken.add(nt); assign[gn] = (nt, dd)

print('\n--- 灰点分类 ---')
fixable, noid = [], []
for g in gray:
    if g['n'] in assign:
        nt, dd = assign[g['n']]
        fixable.append((g, nt, dd))
    else:
        # 最近未用编号距离(仅参考)
        nd = min((dist((g['x'], g['y']), (n['tx'], n['ty'])), n['text']) for n in unused) if unused else (float('inf'), '-')
        noid.append((g, nd))
print('可补桥(附近有未用编号 <=%.0fmm): %d 台' % (THR, len(fixable)))
for g, nt, dd in fixable:
    print('  cam-%-3d (%.0f,%.0f) -> %-14s %5.0f mm' % (g['n'], g['x'], g['y'], nt, dd))
print('真无编号(附近无任何未用编号): %d 台' % len(noid))
for g, (nd, nt) in noid:
    print('  cam-%-3d (%.0f,%.0f)  最近未用编号 %s @%.0f mm' % (g['n'], g['x'], g['y'], nt, nd))

# ---------- 4. 台账交叉 ----------
wb = openpyxl.load_workbook(XLSX, read_only=True, data_only=True)
ws = wb['地下']
rows = list(ws.iter_rows(values_only=True))
hdr = rows[1]
print('\n台账表头:', hdr)
def col(key):
    for j, cell in enumerate(hdr):
        if cell and key in str(cell): return j
    return None
ci, gi, ii, pi = col('施工点位'), col('国标'), col('IP'), col('位置标签')
led = {}
for r in rows[2:]:
    if not r or not r[ci]: continue
    code = str(r[ci]).strip()
    if code.startswith('B2-'):
        led[code] = {'gb': str(r[gi] or '').strip(), 'ip': str(r[ii] or '').strip(),
                     'pos': str(r[pi] or '').strip()}
print('台账 B2- 行: %d' % len(led))
remaining = {k: v for k, v in led.items() if k not in used_labels}
print('未被 170 已桥消费的台账行: %d' % len(remaining))
for k, v in sorted(remaining.items()):
    print('  %-14s gb=%s ip=%-15s %s' % (k, v['gb'], v['ip'], v['pos']))

print('\n--- 补桥清单(相机→图上编号→台账精确匹配) ---')
final = []
for g, nt, dd in fixable:
    if nt in led:
        v = led[nt]
        final.append({'n': g['n'], 'x': g['x'], 'y': g['y'], 'label': nt,
                      'dist_mm': round(dd), 'gb': v['gb'], 'ip': v['ip'], 'pos': v['pos']})
        print('  cam-%-3d -> %-14s (%4.0fmm) gb=%s ip=%s %s' % (g['n'], nt, dd, v['gb'], v['ip'], v['pos']))
    else:
        print('  cam-%-3d -> %-14s (%4.0fmm) !! 台账无此编号 → 归入真无编号' % (g['n'], nt, dd))

print('\nJSON 补桥片段:')
print(json.dumps(final, ensure_ascii=False, indent=1))
print('\n汇总: 编号文字 %d | 可补桥 %d | 真无编号 %d | 台账剩余 %d' %
      (len(nums), len(final), len(gray)-len(final), len(remaining)))
