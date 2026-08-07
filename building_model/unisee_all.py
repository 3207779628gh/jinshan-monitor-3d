import hashlib, base64, json, urllib.parse, sys, io, collections
sys.stdout=io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
import requests
from vms_credentials import get_viid_credentials
VM="10.209.39.201"; PORT="8088"; USER, PWD=get_viid_credentials()
base=f"http://{VM}:{PORT}"; s=requests.Session(); s.trust_env=False
H={"Content-Type":"application/json; charset=utf8"}
r1=s.post(f"{base}/VIID/login/v2", headers=H, timeout=10); ac=r1.json()["AccessCode"]
sig=hashlib.md5((base64.b64encode(USER.encode()).decode()+ac+hashlib.md5(PWD.encode()).hexdigest()).encode()).hexdigest()
token=s.post(f"{base}/VIID/login/v2", json={"UserName":USER,"AccessCode":ac,"LoginSignature":sig}, headers=H, timeout=10).json()["AccessToken"]
all_cams=[]; page=0
while True:
    cond={"ItemNum":3,"Condition":[{"QueryType":256,"LogicFlag":0,"QueryData":"1001"},{"QueryType":257,"LogicFlag":0,"QueryData":"1"},{"QueryType":1,"LogicFlag":5,"QueryData":""}],"QueryCount":1,"PageFirstRowNumber":page*200,"PageRowNum":200}
    url=f"{base}/VIID/query?org=iccsid&condition="+urllib.parse.quote(json.dumps(cond))
    d=s.get(url, headers={"Authorization":token}, timeout=20).json()
    infos=d.get("Result",{}).get("InfoList",[])
    if not infos: break
    all_cams+=[i.get("ResItemV1",{}) for i in infos]
    if len(infos)<200: break
    page+=1
    if page>30: break
print("全园区相机总数:", len(all_cams))
online=sum(1 for c in all_cams if c.get("ResStatus")==1)
print("在线:", online, " 离线:", len(all_cams)-online)
# 按名称里的楼栋/楼层粗分
import re
floors=collections.Counter()
for c in all_cams:
    n=c.get("ResName","")
    m=re.search(r'(\d+)#\s*([0-9A-Za-z]+F|B\d|室外|地下)', n)
    floors[m.group(0) if m else "其他"]+=1
print("按楼栋#楼层分布(top15):")
for k,v in floors.most_common(15): print("  ", k, ":", v)
json.dump(all_cams, open("_全园区相机.json","w",encoding="utf-8"), ensure_ascii=False, indent=2)
print("已存 _全园区相机.json (", len(all_cams), "个)")
