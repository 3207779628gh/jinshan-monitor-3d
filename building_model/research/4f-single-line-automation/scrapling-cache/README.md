# Scrapling 官方资料抓取清单

- 抓取时间：2026-07-30
- 抓取器：Scrapling 0.4.8
- 范围：只抓 Autodesk Help 官方页面
- 方式：`scrapling extract get <URL> <FILE.txt> --ai-targeted`
- 目的：保留 Architecture 4F 智能墙方案所依据的可复核正文
- 说明：缓存只用于研究证据，不替代在线官方页面；未抓取登录态、Cookie 或个人数据

| 缓存文件 | Autodesk 官方页面 | 字节 | SHA-256 |
|---|---|---:|---|
| `create-walls-from-linework.txt` | [To Create Walls From Linework and 3D Objects](https://help.autodesk.com/cloudhelp/2025/ENU/AutoCAD-Architecture/files/GUID-F21A81B7-0E67-4201-BF9E-9DA79BF5FCB7.htm) | 2922 | `373cc7cbc9350335be54cfebd8acd7cbcc2a0b2d8a9ab2aa382724a98bffa83f` |
| `walladd-command.txt` | [WALLADD Command](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Architecture/files/GUID-DD528447-398B-4EDA-9FD6-29663496C451.htm) | 937 | `ccda4cb38497b07cd8c15261185ad06cb69b0c992da1dd3b734347a99323db52` |
| `slab-from-polyline.txt` | [Create a Slab From a Polyline](https://help.autodesk.com/cloudhelp/2022/ENU/AutoCAD-Architecture/files/GUID-4BF76D05-76A8-408A-9927-55010AB0C4F0.htm) | 2897 | `8c1c97882623261bd70cb47a4c7e8d5b0836972ef1c83a1e3f471f65c17ddb49` |
| `project-levels.txt` | [About Levels](https://help.autodesk.com/cloudhelp/2025/ENU/AutoCAD-Architecture/files/GUID-67BE542D-88D2-47B4-9C1E-3DF3A5D6BDF6.htm) | 1826 | `ab6b14e83c6300503893a32efdc31f9d6c879bf8051b07d370818e72366f9fd3` |
| `project-navigator.txt` | [About Project Navigator](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Architecture/files/GUID-BDA8F9DF-B9C2-4014-B783-E12C9CAC90CD.htm) | 1340 | `8c3631ccf3d2bfce3af06033b021a684891839d326e17481a4494a0e7c8af9bc` |
| `ifc-export.txt` | [About Exporting Drawing Files to IFC](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Architecture/files/GUID-4E70F535-6258-49D8-BCBA-041CBE6C0134.htm) | 3191 | `5d39e75705c810684f530405552b96ddefccf24d97f68f040b931b09043b67b3` |
| `export-to-autocad.txt` | [To Export a Drawing to AutoCAD](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-Architecture/files/GUID-A007AC42-9011-4CED-873F-1660492A03E5.htm) | 5644 | `b983320d264babcbc85d92af31431f2d57996b0c4429157e858db6f3167044ca` |
| `wall-cleanup-principles.txt` | [Guidelines for Successful Wall Cleanup](https://help.autodesk.com/cloudhelp/2019/ENU/AutoCAD-Architecture/files/GUID-D607C907-C06F-4CB7-A836-4C3874C4FCC1.htm) | 1476 | `28c6396f23e497e1a465502b7c383cfe609ff44cd3f51cecdb5d1c5178955412` |
| `wall-cleanup-settings.txt` | [Specify Cleanup for Individual Walls](https://help.autodesk.com/cloudhelp/2025/ENU/AutoCAD-Architecture/files/GUID-B340E45B-55A4-4B87-9FAB-A600E1AD02EF.htm) | 2043 | `f885cea89401b6ee69eb6e2709d23073e808ac7a4cda5aa6f2d635069b864101` |
| `wall-styles.txt` | [About Wall Styles](https://help.autodesk.com/cloudhelp/2025/ENU/AutoCAD-Architecture/files/GUID-A3FDD8B8-4818-4E80-80FC-58755AE0E8C7.htm) | 1871 | `12b54a61a6ce3aa64ac185e8bb8f4e8c702260985bdfad95a229981c3cc84c17` |
| `user-command-tools.txt` | [Use User-Defined Command Tools](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Architecture/files/GUID-6AD502DC-267A-4FB5-8347-6254B3C4615F.htm) | 2335 | `4a8bef0bada5b77016db7486af50ebf9e57885e0a99622b37e296aaf3951f5b7` |

## 本次从正文复核出的关键事实

- Architecture 可以把 `LINE / ARC / CIRCLE / POLYLINE` 转成墙，并允许保留原线条。
- 由 3D 实体转墙时必须选单构件墙样式；本项目采用 `MON-WALL-200` 单构件样式是正确方向。
- `WALLADD` 原生命令支持 Style、Group、Width、Height、Offset、Flip、Justify、Match 和 Arc。
- 清理半径为 0 时墙对正线必须真正相接；通用建议是半墙厚到一墙厚，且墙段长度必须大于清理半径。
- 墙样式控制构件、尺寸、端盖、材质和显示；可从墙样式创建带默认值的工具。
- 用户命令工具可执行 AutoCAD/Architecture 命令、AutoLISP、VBA 和脚本。
- 闭合多段线可以用 Direct 模式生成单块楼板，并能选择 Top/Center/Bottom 对正。
- Levels 管理楼层标高和层高；完全相同的楼层可引用同一个 Element，避免逐层重复修改。
- Project Navigator 管理的文件不能从资源管理器随意改名、移动或删除。
- IFC 导出依据当前显示配置；即使图层关闭或冻结，通常可显示的对象仍可能导出，所以导出副本需要真正删除无关对象。
- `EXPORTTOAUTOCAD` 会把 AEC 对象展开成大量基础图元，原文件不受影响，但导出文件不能恢复为智能 AEC 对象。
