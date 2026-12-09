# 金山园区监控可视化系统

本机面试版可以用账号密码登录，在三维园区选择楼栋、展开楼层、查看示例监控点，以及按楼层给其他账号授权。

## 本机启动

1. 准备 Python 3.10 或更高版本，建议使用 Google Chrome。在 GitHub 点 **Code → Download ZIP** 并解压，或克隆本仓库。
2. Windows 用户双击根目录的 **启动监控系统.bat**。首次启动需要联网安装 Python 依赖，服务运行时保持该窗口打开。
3. 打开 [本机登录页](http://127.0.0.1:18092/)。账号为 `admin`，初始密码与账号相同。首次登录可直接进入园区。

在 macOS 或 Linux 上，在仓库根目录执行以下命令，然后打开同一个本机登录页。

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r building_model/requirements.txt
.venv/bin/python building_model/serve_live.py
```

## 面试演示内容

- 选择楼栋后，可进入标为可用的楼层。此版本基于仓库原先公开的几何模型，包含 5 栋楼、33 个可进入的地上楼层及 3 层地下轮廓。
- 室内与室外共有 76 个示例点位，位置和设备编号专为演示生成。点击点位可查看监控面板，面板会显示离线状态。
- 点击园区侧栏的「用户」可创建本机账号并分配可见楼层。账号数据在首次启动时写入本机的 `building_model/config/interview/`。同一目录重启会保留账号设置。
- 应用只监听当前电脑。首次装好依赖后，浏览园区、楼层与权限管理均可离线使用。结束演示时，在服务窗口按 Ctrl+C。

## 在线数字孪生大屏

GitHub Pages 展示独立的静态三维大屏，支持昼夜切换、楼层剖切与告警演示。面试版的账号登录需要按上面的步骤启动本机服务。[在线预览](https://3207779628gh.github.io/jinshan-monitor-3d/) · [大屏源码与说明](digital-twin-web/README.md)

## 文档入口

| 文档 | 用途 |
|---|---|
| [CLAUDE.md](CLAUDE.md) | **项目唯一执行入口**：架构、关键路径、完整执行规则、故障排查 |
| [AGENTS.md](AGENTS.md) | 指向 CLAUDE.md 的指针（历史遗留，内容已合并） |
| [当前项目交接.md](当前项目交接.md) | 当前状态、断点和下一步 |
| [docs/项目实施与验收手册.md](docs/项目实施与验收手册.md) | 开发实施细则 |
| [docs/项目资料索引.md](docs/项目资料索引.md) | 图纸、台账、工具的权威路径 |
| [building_model/standards/CAD到监控3D全流程SOP.md](building_model/standards/CAD到监控3D全流程SOP.md) | CAD → 监控 3D 全流程标准作业 |
| [docs/历史文档索引.md](docs/历史文档索引.md) | 历史材料追溯入口 |
