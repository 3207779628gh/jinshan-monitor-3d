# -*- coding: utf-8 -*-
"""B2 灰点终版: 生成补桥 JSON 清单 (16 台范围补号 + 2 台 9#食堂 跨栋)"""
import json, sys, io
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
import openpyxl

XLSX = r'C:\Users\32077\Documents\武汉金山软件园监控信息表202501-V1.xlsx'
CAM = r'C:\监控管理max-shell\building_model\zip\D_B2_cam_symbols.json'
wb = openpyxl.load_workbook(XLSX, read_only=True, data_only=True)

def sheet_map(sn, key='施工点位'):
    ws = wb[sn]
    rows = list(ws.iter_rows(values_only=True))
    hdr = rows[1]
    def col(k):
        for j, c in enumerate(hdr):
            if c and k in str(c): return j
    ci, gi, ii, pi = col(key), col('国标'), col('IP'), col('位置标签')
    m = {}
    for r in rows[2:]:
        if r and ci is not None and r[ci]:
            m[str(r[ci]).strip()] = {'gb': str(r[gi] or '').strip(), 'ip': str(r[ii] or '').strip(), 'pos': str(r[pi] or '').strip()}
    return m

dixia = sheet_map('地下')
canteen = sheet_map('9#食堂', key='位置标签')  # 该sheet施工点位列不带9#前缀, 图纸文字=位置标签
print('9#2F-BQ-13:', canteen.get('9#2F-BQ-13'))
print('9#2F-BQ-28:', canteen.get('9#2F-BQ-28'))

# (cam_n, label, dist_mm, range_text)  16 台高置信
HIGH = [
 (26,  'B2-QX-28',  2147, 'B2-QX-27~28'),
 (45,  'B2-QX-42',  1410, 'B2-QX-41~42'),
 (47,  'B2-QX-34',   722, 'B2-QX-33~34'),
 (49,  'B2-QX-32',   953, 'B2-QX-31~32'),
 (55,  'B2-QX-73',  2802, 'B2-QX-72~73'),
 (59,  'B2-QX-55',  4327, 'B2-QX-54~55'),
 (61,  'B2-QX-57',  2346, 'B2-QX-56~57'),
 (66,  'B2-QX-62',  2829, 'B2-QX-61~62'),
 (73,  'B2-QX-91',  1886, 'B2-QX-90~91'),
 (80,  'B2-QX-89',  1790, 'B2-QX-88~89'),
 (84,  'B2-QX-87',  3008, 'B2-QX-86~87'),
 (88,  'B2-QX-111', 3246, 'B2-QX-110~111'),
 (91,  'B2-QX-109', 2358, 'B2-QX-108~109'),
 (93,  'B2-QX-106', 2126, 'B2-QX-105~106'),
 (183, 'B2-QX-25',  2149, 'B2-QX-24~25'),
 (184, 'B2-QX-97',  1587, 'B2-QX-96~97'),
]
COND = [
 (196, '9#2F-BQ-28', 991,  '9#2F-BQ-28'),
 (197, '9#2F-BQ-13', 1942, '9#2F-BQ-13'),
]
d = json.load(open(CAM, encoding='utf-8'))
byn = {c['n']: c for c in d['cameras']}
out = []
for n, lb, dd, src in HIGH:
    v = dixia[lb]; c = byn[n]
    out.append({'n': n, 'x': c['x'], 'y': c['y'], 'label': lb, 'gb': v['gb'], 'ip': v['ip'],
                'place': v['pos'] or ('D#'+lb), 'matchdist': dd, 'via_text': src, 'confidence': 'high'})
for n, lb, dd, src in COND:
    v = canteen[lb]; c = byn[n]
    out.append({'n': n, 'x': c['x'], 'y': c['y'], 'label': lb, 'gb': v['gb'], 'ip': v['ip'],
                'place': v['pos'] or lb, 'matchdist': dd, 'via_text': src, 'confidence': 'conditional-9#食堂跨栋'})
print(json.dumps(out, ensure_ascii=False, indent=1))
open(r'C:\Users\32077\AppData\Local\Temp\claude\C------max-shell\c3eb2b75-201f-4c54-b5fd-0431732ce154\scratchpad\_b2_bridge_list.json', 'w', encoding='utf-8').write(json.dumps(out, ensure_ascii=False, indent=1))
