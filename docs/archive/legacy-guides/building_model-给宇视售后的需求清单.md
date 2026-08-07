# 给宇视（Uniview）售后的需求清单 — 武汉金山软件园监控可视化（回放）

> 我方在自研网页里做「**Windows 端浏览器看历史录像（回放）**」，走贵方**跨浏览器播放 SDK（imosPlayer）**。
> **补丁已装、SDK 链路已全部打通、录像也确实存在——现在唯一卡点是 `playRecord` 报 `55030 解码错误`。**
- 凭据或认证值：`[REDACTED_SECRET]`（从本机安全配置读取，不写入文档）

---

## ★ 当前唯一卡点：回放 `playRecord` 返回 `ErrCode 55030 解码错误`

我方已用真 Chrome（装了 WEBPlayer 插件）实测，**整条 SDK 链路都通，只有最后解码这一步失败**：

| 环节 | 实测结果 |
|---|---|
| 补丁文件 `8093/static/imosPlayer.min.js` `cfgEdit.html` `imosCORSSafe.html` | ✅ 全 200（已装好） |
| 登录 `login/v2` + `imosPlayer.init` | ✅ ErrCode 0 |
| 建窗格 `createPanelWindow` + WEBPlayer 插件 | ✅ 成功，插件版本 **159.100.37.0，NeedUpdate=false（已最新）** |
| 检索录像 `searchRecord` / OpenAPI `record/retrieval` | ✅ ErrCode 0，**当天 0 点起 24h 连续录像查得到** |
| **实况 `playLive`** | ✅ `playStatus` 返回 Model:1、ErrCode 0（**实况能解码**） |
| **回放 `playRecord`** | ❌ **`ErrCode 55030 解码错误`** |

**关键对照：同一台相机、同一个窗格，实况能解码、回放报 55030。** 且我方把回放网络模式 **TCP / UDP × 过MS / 不过MS 四种组合全试了，都是 55030**。

> 即：**问题不在我方集成、不在网络模式、不在插件版本、不在"有没有录像"**，而在**回放码流的解码 / 服务端回放转发**这一层，只有贵方能排查。

---

## ★ 请贵方排查的三点（按怀疑度排序）

1. **MS 回放转发配置（最大嫌疑）**：贵方此前发我的《1.2.1 服务器配置》里，MS `/mnt/syncdata/svconfig/msconf/mpsyscfg.ini` 的 **`FwdNatAddr`**（回放转发地址，示例值 `192.169.15.68`）**是否已填成本现场 MS 的真实/公网 IP，并已 `msserver.sh restart`？** 若仍是示例值或没重启，回放流会被转到错误地址→客户端收到坏数据→`55030 解码错误`；**而实况走的是另一条路，所以实况正常、唯独回放坏**——与我方现象完全吻合。请确认这一步是否真正生效。
2. **录像编码格式 / 解扰**：当前录像是否为 **H.265（或某 profile）而 WEBPlayer 当前解码不支持**？或录像**已加扰**、回放需要传解扰参数/密钥？（实况若走子码流 H.264 能解、回放主码流 H.265 解不了，会出现此现象）
3. **回放专属端口/转发**：MS 回放端口段（`RRMinPort`~`RRMaxPort`，10000–30000）是否开放；跨网段是否需要 `SDNatAddr` 配置。

---

## 附：我方现状（说明对接姿势没问题，只差解码）

- ✅ `login/v2` 两步签名、`live/start` 实况、`record/retrieval` 录像检索（参数需补全 `Type/QueryCount/PageRowNum` 等，否则 50001）全部正常。
- ✅ 跨浏览器 SDK：`imosPlayer.min.js` 动态加载、`init`、`createPanelWindow`、`searchRecord` 全通。
- ❌ `vod/record/url`（OpenAPI 回放取流，要求 B3358P05）仍返回"目的端不存在"——故我方走 SDK 而非该接口；若贵方也能部署该模块，我方可改走无插件跨端方案（更优），但非必须。
- ❌ **`playRecord` → `55030 解码错误`**：即本文要解决的问题。

> 我方联系人：________ ｜ 期望完成时间：________
