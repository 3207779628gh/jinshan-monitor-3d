# ODA 往返验收

验收日期：2026-07-30

链路：

`T1_4F_ARCHITECTURE_BASELINES_WORLD.dxf → ACAD2018 DWG → ACAD2018 DXF`

两段 ODA File Converter 27.1 转换均正常退出。回读 DXF 已通过
`test_architecture_pilot_contract.py --dxf` 的独立几何验收：

- 12 条标准 H 型外墙基线；
- 89 条 CAD 直读内墙中线；
- 13 条程序补缺中线；
- 1 条闭合 12 顶点 H 型楼板边界；
- 73 个监控控制点与来源坐标偏移 `0.0 mm`；
- 单位保持为毫米。

文件哈希：

| 文件 | SHA-256 |
|---|---|
| 源 DXF | `B6A7184D63453009DD990B2CCA8E3DBEFF65BB0BE634D95ADB68F35648227CC3` |
| 中间 DWG | `9A29E0A5F52845E5136CB4C6B6FDF0F63C26771D77226C0924C7B2C54069A614` |
| 回读 DXF | `99239E9DE0CBFD94D297ED24D5E1A480BC98D7F3A0FA192571F019C0E399E77A` |

`oda-portable/` 是从本机已登记产品的 Windows Installer 缓存只读还原出的临时运行目录，
不进入 Git。它只做 DWG/DXF 格式往返，不负责识别墙或生成 Architecture 智能对象。
