# -*- coding: utf-8 -*-
"""云线批注审计 T4 · step3: 批注文字关键词 + 楼层区域(由编号文字聚类)"""
import sys, io, json, re, collections
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace', line_buffering=True)

RAW = r'C:\监控管理max\.claude\worktrees\wf_0a170caf-176-4\building_model\_cloudcheck_T4_raw.json'
d = json.load(open(RAW, encoding='utf-8'))
texts = d['texts']

KW = ('新增', '现场实际', '实际是', '实际为', '变更', '取消', '移位', '改为',
      '半球', '枪型', '枪机', '注:', '注：', '未安装', '放线', '修改', '增加', '补充')

print('== 关键词命中批注文字 ==')
hits = []
for t in texts:
    s = t['text']
    if any(k in s for k in KW):
        # 编号文字本身含 BQ/QX 系列不算批注; 但保留含中文关键词的
        hits.append(t)
        print(' [%s] (%.0f,%.0f) h=%.0f layer=%s path=%s' % (s, t['x'], t['y'], t['h'], t['layer'], t['path'][:50]))
print('total hits:', len(hits))

print('\n== 01情况说明 图层全部文字 ==')
for t in texts:
    if t['layer'] == '01情况说明':
        print(' [%s] (%.0f,%.0f) h=%.0f path=%s' % (t['text'], t['x'], t['y'], t['h'], t['path'][:50]))

print('\n== 楼层编号文字区域 ==')
pat = re.compile(r'^(1F|2F|3F|4F|夹层|屋面)-(BQ|QX|YY|OH|FY|QJ)-(\d+)$')
byfloor = collections.defaultdict(list)
for t in texts:
    if t['layer'] != '01监控点编号':
        continue
    m = pat.match(t['text'].strip())
    if m:
        byfloor[m.group(1)].append(t)
for fl in ('1F', '2F', '夹层', '3F', '4F', '屋面'):
    L = byfloor.get(fl, [])
    if not L:
        print(' %-4s 0 个' % fl); continue
    xs = [t['x'] for t in L]; ys = [t['y'] for t in L]
    print(' %-4s %3d 个  x[%.0f..%.0f] y[%.0f..%.0f]' % (fl, len(L), min(xs), max(xs), min(ys), max(ys)))

# 编号图层里不合格式的文字(可能是"新增"之类)
print('\n== 01监控点编号 图层里非标准格式文字 ==')
for t in texts:
    if t['layer'] == '01监控点编号' and not pat.match(t['text'].strip()):
        print(' [%s] (%.0f,%.0f) path=%s' % (t['text'], t['x'], t['y'], t['path'][:50]))
