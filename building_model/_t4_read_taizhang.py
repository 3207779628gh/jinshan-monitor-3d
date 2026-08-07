# -*- coding: utf-8 -*-
"""读台账 2# sheet: 表头/行数/楼层前缀分布/样本"""
import openpyxl, re, collections

wb = openpyxl.load_workbook(r'C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx',
                            read_only=True, data_only=True)
ws = wb['2#']
rows = list(ws.iter_rows(values_only=True))
print('总行数', len(rows))
for i, r in enumerate(rows[:3]):
    print('row', i, [str(c)[:18] if c is not None else '' for c in r])

hdr_i = None
for i, r in enumerate(rows[:5]):
    cells = [str(c) for c in r if c]
    if any('国标' in c for c in cells):
        hdr_i = i
        break
print('表头行 =', hdr_i)
hdr = [str(c).strip() if c else '' for c in rows[hdr_i]]
print('表头 =', hdr)

def col(name):
    for j, h in enumerate(hdr):
        if name in h:
            return j
    return None

c_label, c_ruodian, c_gb, c_ip = col('位置标签'), col('弱电'), col('国标'), col('IP')
print('列索引: 位置标签', c_label, '弱电编号', c_ruodian, '国标', c_gb, 'IP', c_ip)

data = [r for r in rows[hdr_i + 1:] if r and any(c is not None for c in r)]
print('数据行', len(data))

pref = collections.Counter()
samples = []
for r in data:
    lab = str(r[c_label]) if c_label is not None and r[c_label] else ''
    rd = str(r[c_ruodian]) if c_ruodian is not None and r[c_ruodian] else ''
    key = lab or rd
    m = re.match(r'(?:2#)?([^-]+)-', key)
    pref[m.group(1) if m else key[:10]] += 1
    if len(samples) < 15:
        samples.append((lab, rd, str(r[c_gb])[:22] if c_gb is not None and r[c_gb] else ''))

print('楼层前缀分布:', dict(pref))
print('样本(位置标签/弱电编号/国标):')
for s in samples:
    print(' ', s)
