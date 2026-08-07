# 1号楼(T1) 贪心交叉重桥 — 报告

## 结论: 无真正交叉, 未改动任何文件 (fixed=0)

历史桥接对 1号楼 1F/4F/5F **是正确的(A类合法)**。局部最优(匈牙利)算法初筛出 7 个
"疑似交叉"候选, 但**逐簇渲图 + 全局双射校验均证明是误报(artifact)**, 全部跳过。
按铁律"宁可没有, 不要错的", 不应用任何改动。

## 方法
- 帧无关做法: 用 label 与"图纸编号文字"匹配对, 鲁棒迭代剔除拟合 viewer局部->安防DXF世界 仿射变换。
  - 三层残差中位: 1F=606mm / 4F=612mm / 5F=629mm (均<2000mm, 帧可靠, 自校验通过)。
  - 注: 4F/5F 的 meta 帧(精装 _dwg_out DXF)与安防 DXF 差一个 ~148m 平移, 直接用 meta 帧自校验中位达 14.8万mm; 故改用数据拟合帧。
- 编号文字层 = `01监控`(不是 T3 的 `01监控点编号`); label 系列 = JK(如 5F-1JK36), 无前导零。
- 相机符号块: 半球摄像机/预留摄像头/防油烟摄像机/人脸识别球形摄像机/快速球型摄像机 (递归展开 INSERT 套变换矩阵)。
- 在安防 DXF 内做 编号->符号 匈牙利最优(truth), 再把每台 cam 映射到最近符号取 truth label 对比当前 label。

## 为什么 7 个候选都是误报
1. **全局双射校验失败**: 三层的候选改动集合都**不是干净置换** — 应用后会产生重复 label 且丢失 label:
   - 1F: 会重复 {1JK67, 1JK47}, 丢失 {1JK69, 1JK46}
   - 5F: 会重复 {2JK12, 2JK28, 1JK53}, 丢失 {5F-1JK52, 2JK29, 财办5F-2JK4}
   真正的交叉是干净 2-循环(A<->B), 双射校验必过; 这里全是非双射链, 说明不是交叉。
2. **渲图人眼确认**: 每个候选簇里, 绿点(cam当前绑定)都**正落在同号红色编号文字 + 蓝色符号上**;
   箭头指向的"新 label"位置已被它自己正确的 cam 占据。即当前绑定正确, 提议改动是错的。
   代表簇截图见 `_cloudverify/T1_rebridge/`:
   - zoom_T1_1F_0_1F-1JK68.png (cam 1JK68 就在 文字1JK68 下)
   - zoom_T1_5F_0_5F-2JK11.png (cam 2JK11 就在 文字2JK11 上, 箭头误指右侧已占用的 2JK12)
   - zoom_T1_5F_2_5F-2JK4.png (cam 2JK4 在自己符号上, 箭头误跨 2600mm)
   - 另有 1F_JK46, 5F_JK29, 5F_JK52 等, signature 一致。
3. 根因: 相机符号(半球219+预留34...)数量 > 编号文字数, cam 映射最近符号时会落到 Hungarian 分给邻居文字的符号上, 造成"偏移一格"式的假交叉。label->文字中位仅 ~600mm 说明文字都紧贴自己相机, 贪心=最优, 本就不会交叉。

## 附带发现(非本任务范围, 需主agent/人工处理)
**T1_4F 现存 5 对重复 label/gb(历史遗留, 非我引入)**: 4F-1JK39 / 4F-2JK33 / 4F-2JK19 /
4F-1JK42 / 4F-2JK22 各出现 2 次, 每对 gb/ip/place 完全相同、坐标相同或相距 <1300mm。
像是**符号被重复提取**(一台物理相机在 json 里存了两份同身份记录), 其中 2JK33 两条坐标完全一致(真叠放)。
这是重复缺陷, 不是交叉绑反; 修复需删掉每对中的一条(非双射置换), 我未处理。
1F/5F 无重复。

## 落地方式
- **未修改任何 *_cam_symbols.json**, 因此未创建 .bak_rebridge。
- 脚本已落主工作区 `building_model/`: `_rebridge_T1_scan.py` `_rebridge_T1_localopt.py`
  `_rebridge_T1_audit.py` `_rebridge_T1_render.py` `_rebridge_T1_render2.py`
- 校验图 + `_rebridge_T1_detail.json` 在主工作区 `building_model/_cloudverify/T1_rebridge/`。
- 主 agent 无需拷回数据文件(无改动); 如需复现: `python building_model/_rebridge_T1_localopt.py` (dry-run)。
