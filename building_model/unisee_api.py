import hashlib, base64, json, urllib.parse, sys, io
sys.stdout=io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
import requests
from vms_credentials import get_viid_credentials
VM="10.209.39.201"; PORT="8088"; USER, PWD=get_viid_credentials()
base=f"http://{VM}:{PORT}"
s=requests.Session(); s.trust_env=False
H={"Content-Type":"application/json; charset=utf8"}
r1=s.post(f"{base}/VIID/login/v2", headers=H, timeout=10); ac=r1.json()["AccessCode"]
pmd5=hashlib.md5(PWD.encode()).hexdigest()
sig=hashlib.md5((base64.b64encode(USER.encode()).decode()+ac+pmd5).encode()).hexdigest()
r2=s.post(f"{base}/VIID/login/v2", json={"UserName":USER,"AccessCode":ac,"LoginSignature":sig}, headers=H, timeout=10)
token=r2.json()["AccessToken"]
print("登录OK", bool(token))
cond={"ItemNum":3,"Condition":[{"QueryType":256,"LogicFlag":0,"QueryData":"1001"},{"QueryType":257,"LogicFlag":0,"QueryData":"1"},{"QueryType":1,"LogicFlag":5,"QueryData":""}],"QueryCount":1,"PageFirstRowNumber":0,"PageRowNum":200}
url=f"{base}/VIID/query?org=iccsid&condition="+urllib.parse.quote(json.dumps(cond))
d=s.get(url, headers={"Authorization":token}, timeout=20).json()
print("查相机 ErrCode:", d.get("ErrCode"), d.get("ErrMsg",""))
infos=d.get("Result",{}).get("InfoList",[])
print("本次返回相机数:", len(infos))
for i in infos[:30]:
    it=i.get("ResItemV1",{}); print("  ", it.get("ResCode"), "|", it.get("ResName"), "| 在线" if it.get("ResStatus")==1 else "| 离线")
json.dump([i.get("ResItemV1",{}) for i in infos], open("_相机编码.json","w",encoding="utf-8"), ensure_ascii=False, indent=2)
print("已存 _相机编码.json")
