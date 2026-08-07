# 1号楼五层炸开验收页

这是“园区总览 → 1号楼五层炸开 → 权威楼层 3D”的隔离验收页。

## 启动

在 `building_model` 目录启动静态服务器：

```powershell
python -m http.server 18122 --bind 127.0.0.1
```

浏览：

```text
http://127.0.0.1:18122/research/t1-campus-floor-explosion/
```

## 复用边界

- 当前页只实现交互编排，不复制或改写 1F、4F、5F 的几何数据。
- 详情通过同源 `iframe` 打开现有权威 3D 页面。
- 2F、3F 只有不可用状态，不进入全局楼层、设备树或相机统计。
- 正式集成时应把本页的 `T1_FLOORS` 可用性合同和状态机移入正式园区
  `viewer.html`，而不是复制一份 CAD 数据。

## 合同测试

```powershell
python building_model\research\t1-campus-floor-explosion\test_contract.py
```
