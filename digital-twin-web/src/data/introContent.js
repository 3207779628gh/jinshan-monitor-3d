export const INTRO_META = {
  title: "珠海金山软件园数字孪生交互系统",
  subtitle: "系统整体介绍",
  lead: "面向园区运行的实时态势载体：把人员、车辆、能耗、安防四类指标挂到三维空间上，一块屏完成查看、下钻与演示。",
  version: "1.1.0",
  updated: "2026-09-28",
};

export const INTRO_STATS = [
  {
    label: "建筑体量",
    value: "12",
    unit: "栋",
    hint: "9 栋楼 + 3 座连体，全部参数化生成",
  },
  {
    label: "分析分区",
    value: "7",
    unit: "个",
    hint: "总览 / 通行 / 能耗 / 安防 / 图层 / 剖切 / 视角",
  },
  {
    label: "场景图层",
    value: "9",
    unit: "个",
    hint: "周边路网、植被、设备标记等按需开关",
  },
  {
    label: "视角预设",
    value: "5",
    unit: "个",
    hint: "含总览、研发办公、洞见广场、中央绿地、南1门",
  },
  {
    label: "规范图标",
    value: "79",
    unit: "个",
    hint: "KDesign 官方图标原样内联，无自绘近似",
  },
  {
    label: "外部资源",
    value: "0",
    unit: "项",
    hint: "无外部模型与贴图，全部程序化生成",
  },
];

export const INTRO_SECTIONS = [
  {
    id: "overview",
    no: "01",
    en: "OVERVIEW",
    zh: "系统概览",
    lead: "这套系统是什么、处在什么位置。",
  },
  {
    id: "problems",
    no: "02",
    en: "PROBLEMS",
    zh: "解决的问题",
    lead: "上线前，这些事靠人工拼不齐。",
  },
  {
    id: "value",
    no: "03",
    en: "VALUE",
    zh: "系统价值",
    lead: "对业务、对工程、对设计分别意味着什么。",
  },
  {
    id: "tech",
    no: "04",
    en: "IMPLEMENTATION",
    zh: "技术实现逻辑",
    lead: "五层结构与四个关键机制，全部可由代码追溯。",
  },
  {
    id: "effect",
    no: "05",
    en: "EXPERIENCE",
    zh: "预期效果",
    lead: "一次完整演示会经历什么。",
  },
  {
    id: "todo",
    no: "06",
    en: "TODO",
    zh: "缺失与待办",
    lead: "当前还不成立的假设、尚未完成的工作。",
  },
  {
    id: "metrics",
    no: "07",
    en: "METRICS",
    zh: "工程指标",
    lead: "本轮的实测结果与已知边界。",
  },
];

export const INTRO_PROBLEMS = [
  {
    title: "运营数据与空间脱节",
    text: "人、车、电、安防指标分散在不同系统里，只能看到数字，看不到它发生在哪栋楼、哪一层、哪个门。",
    symptom: "现象：指标异常时需要人工核对位置",
  },
  {
    title: "汇报缺少可交互载体",
    text: "园区介绍与运营汇报长期依赖平面图纸与报表，无法按需切换视角、时刻与建筑。",
    symptom: "现象：同一份材料要讲多次，仍难对齐空间认知",
  },
  {
    title: "三维资产迭代成本高",
    text: "外包建模交付的是成品模型，改一栋楼的体量、层数或外立面都要重新制作与走流程。",
    symptom: "现象：模型体积大、周期长、无法随方案快速变化",
  },
  {
    title: "昼夜与天气状态无法演示",
    text: "夜景亮化、雾天能见度、傍晚安全疏散等场景，靠静态效果图只能各画一张。",
    symptom: "现象：设计成果与实际运行状态对不上",
  },
];

export const INTRO_VALUES = [
  {
    audience: "业务侧",
    title: "一块屏讲清园区运行",
    text: "把四类运营指标与三维空间绑定，汇报、接待、演练共用同一套画面。",
    points: [
      "总览同屏 4 项核心 KPI + 4 行设备速览",
      "点楼栋即下钻到楼层与指标",
      "时间轴覆盖全天时段演示",
    ],
  },
  {
    audience: "工程侧",
    title: "可复制的孪生底座",
    text: "程序化世界 + 数据驱动 + 单一状态源，换场地只需替换场地数据与生成参数。",
    points: [
      "零外部模型与贴图依赖",
      "建筑按参数生成，改数即改形态",
      "状态单向同步，UI 与 3D 不会各说各话",
    ],
  },
  {
    audience: "设计侧",
    title: "与规范同源",
    text: "界面样式由 KDesign 组件样式同源生成，设计稿改动可直接同步到运行时。",
    points: [
      "KD 组件 CSS 原样引入，不手抄",
      "图标取自官方图标库",
      "暗色 token 覆盖一层，组件保持原行为",
    ],
  },
];

export const INTRO_ARCH_LAYERS = [
  {
    layer: "表现层",
    tech: "React 19 + Vite + KDesign 样式层",
    files: "pages/ · components/twin/ · styles/kd.css",
    duty: "外壳六区（导轨 / 视口 / 品牌 / 视角条 / 状态 / 仪表）与抽屉七分区",
  },
  {
    layer: "三维层",
    tech: "three.js（WebGL2）+ 自研 GLSL",
    files: "three/engine.ts · three/world/ · three/buildings/",
    duty: "程序化场景与渲染管线：天空、海面、地形、铺装、植被、建筑、连廊、灯光",
  },
  {
    layer: "状态层",
    tech: "zustand",
    files: "store/twinStore.ts · components/twin/artworkStoryStore.ts",
    duty: "时刻、图层、剖切、选中、视角等状态，经订阅单向同步给引擎",
  },
  {
    layer: "数据层",
    tech: "TypeScript 常量 + JSON",
    files: "data/twinData.ts · data/siteLayout.ts · data/v14/",
    duty: "KPI 序列、事件脚本、楼栋指标、场地几何与建筑体量参数",
  },
  {
    layer: "工程层",
    tech: "Vite 构建 + Nitro 服务端",
    files: "client/ · server/ · comate.json",
    duty: "前端产出静态包；服务端提供能力代理路由，当前页面未依赖后端接口",
  },
];

export const INTRO_MECHANISMS = [
  {
    no: "M1",
    name: "程序化建筑生成",
    en: "PARAMETRIC BUILDING",
    summary: "12 栋楼不是建模文件，而是由体量风格、楼层平面与收分曲线算出来的。",
    points: [
      "每栋按 6 种体量风格之一生成楼层平面，逐层挤出楼板、玻璃带、阳台与翼板",
      "一栋 21 层塔楼有上千个构件，按材质分桶合并后只剩 6-7 个绘制调用",
      "窗格亮灯、楼层爆炸与聚焦通过材质钩子注入着色器，不重建网格",
    ],
  },
  {
    no: "M2",
    name: "真实裁剪切剖切",
    en: "GPU SECTION",
    summary: "剖切不是把楼藏起来，而是在渲染管线里做真实裁剪平面。",
    points: [
      "启用局部裁剪，支持东西 X / 南北 Z / 水平 Y 三轴与位置滑块",
      "楼层爆炸与楼层聚焦同样在材质层实现，可叠加使用",
      "提供整体复位、东西对半、南北对半、拦腰剖开、竖向拆解 5 个预设",
    ],
  },
  {
    no: "M3",
    name: "昼夜与分时段天气",
    en: "DAY·NIGHT · WEATHER",
    summary: "两套主题插值出昼夜，再叠加一张天气关键帧表，得到全天的光与雾。",
    points: [
      "昼 / 夜两套主题按小时权重插值，控制雾色、日光、天空与自发光强度",
      "9 段天气关键帧描述雾密度、云量与云色：清晨薄雾、午后蓝天白云、傍晚晚霞",
      "天空为四阶 fBm 程序化云层，随时间缓慢漂移，靠近地平线自动变薄",
    ],
  },
  {
    no: "M4",
    name: "分级后处理与自适应画质",
    en: "POST FX · QUALITY",
    summary: "抗锯齿、描边与泛光按画质档位分级启用，帧率不足时自动降档。",
    points: [
      "后处理链：渲染 → 选中描边 → 泛光 → 输出，抗锯齿走 MSAA 硬件 resolve",
      "泛光阈值定得很高，只让灯带、幕墙与路灯晕开，避免整栋楼糊成白光",
      "帧率低于 32 FPS 并持续 2.5 秒自动降一档，画质可手动切高 / 中 / 低",
    ],
  },
];

export const INTRO_TECH_STACK = [
  {
    name: "React 19",
    note: "页面与组件",
  },
  {
    name: "Vite 6",
    note: "构建与本地预览",
  },
  {
    name: "TypeScript",
    note: "全量类型约束",
  },
  {
    name: "three.js",
    note: "WebGL2 三维渲染",
  },
  {
    name: "zustand",
    note: "全局状态",
  },
  {
    name: "Tailwind 4",
    note: "版式与间距",
  },
  {
    name: "KDesign 样式层",
    note: "组件与 token（同源生成）",
  },
  {
    name: "Nitro 2",
    note: "服务端能力代理",
  },
];

export const INTRO_WALKTHROUGH = [
  {
    step: "①",
    action: "打开系统",
    result: "园区全景与今日概览同时到位：在园人数、今日通行、实时功率、告警一屏可见",
  },
  {
    step: "②",
    action: "拖动昼夜时间轴",
    result: "光、雾、云与自发光随时刻连续变化，从清晨薄雾一直看到夜间亮化",
  },
  {
    step: "③",
    action: "点击楼栋",
    result: "信息卡浮现：层数、高度、在园人数、实时功率，并可就地查看能耗或进入楼层视图",
  },
  {
    step: "④",
    action: "切换分析分区",
    result: "通行、能耗、安防三块面板切换，底部事件流按时间倒序滚动，尚可展开查看全天 20 条事件",
  },
  {
    step: "⑤",
    action: "使用图层与剖切",
    result: "9 个图层按需开关；剖面沿三轴移动，配合楼层爆炸查看竖向功能分区",
  },
  {
    step: "⑥",
    action: "进入演示姿态",
    result: "预设视角一键飞入，自动环绕与巡航接管镜头，倍速控制演示节奏",
  },
];

export const INTRO_TODO_GROUPS = [
  {
    group: "数据与资产",
    en: "DATA & ASSETS",
    items: [
      {
        text: "场地与建筑坐标为 C 级估算",
        tag: "阻塞",
        note: "唯一来源是图片，无实测与 CAD；拿到总平 CAD 后替换建模参数 JSON 即可定版",
      },
      {
        text: "运营指标仍为确定性模拟推导",
        tag: "待接入",
        note: "KPI 与事件脚本由时间轴推导，尚未对接能源、门禁、安防的真实系统",
      },
      {
        text: "十余处地面停车位与场地设施未落位",
        tag: "待补齐",
        note: "含跑道与篮球场缺对应物、足球场位置偏差、6/7/9 号楼闸机位置偏差",
      },
      {
        text: "品牌标识仅完成一处",
        tag: "待补齐",
        note: "8 处园区 KINGSOFT 标识中已完成 7 号楼塔冠",
      },
    ],
  },
  {
    group: "功能",
    en: "FEATURES",
    items: [
      {
        text: "能耗面板两处功率数值不同源",
        tag: "缺陷",
        note: "负荷曲线与实时功率卡分别取自两条序列，同屏数值不一致，需统一数据来源",
      },
      {
        text: "剖切位置初始值偏离设计稿",
        tag: "待确认",
        note: "运行时从 0 m 起算，设计稿预设为 -42 m，需确认取哪一个作为默认",
      },
      {
        text: "巡航相关交互仅做过静态验证",
        tag: "待手测",
        note: "开关、预设切换与滑块拖拽尚未逐项点击验证",
      },
      {
        text: "雕塑详情动效与中央公园下沉未实现",
        tag: "暂缓",
        note: "已列入待办但因优先级靠后暂缓",
      },
    ],
  },
  {
    group: "工程化",
    en: "ENGINEERING",
    items: [
      {
        text: "前端包体积逼近网关上限",
        tag: "风险",
        note: "构建产物约 9.8 MB，网关上限约 10 MB，继续增加资源极易发布失败",
      },
      {
        text: "主包未做代码分割",
        tag: "优化",
        note: "主 chunk 约 1.19 MB（gzip 约 324 KB），可按分区拆分为动态导入",
      },
      {
        text: "缺少自动化测试",
        tag: "待建设",
        note: "当前验收依赖本地预览与逐屏截图比对，回归成本高",
      },
    ],
  },
  {
    group: "产品化",
    en: "PRODUCT",
    items: [
      {
        text: "无真实数据接入与刷新机制",
        tag: "待建设",
        note: "当前为一次性加载的演示态，缺少轮询或推送接入点",
      },
      {
        text: "无权限与多园区能力",
        tag: "待建设",
        note: "单园区单实例，尚无租户隔离、角色权限与多园区切换",
      },
      {
        text: "未适配移动端与信创环境",
        tag: "待验证",
        note: "当前按桌面宽屏设计，触屏与国产化浏览器的兼容性尚未验证",
      },
      {
        text: "无数据导出与报告生成",
        tag: "待规划",
        note: "面板数据暂不支持导出为图表或报告文档",
      },
    ],
  },
];

export const INTRO_METRICS = [
  {
    label: "代码检查",
    value: "0 警告 / 0 错误",
    note: "前端与服务端全量扫描",
  },
  {
    label: "类型检查",
    value: "0 错误",
    note: "TypeScript 严格模式",
  },
  {
    label: "页面运行错误",
    value: "0",
    note: "逐屏截图巡检期间无控制台异常",
  },
  {
    label: "场景规模",
    value: "约 31.4 万三角面",
    note: "12 栋建筑与全部环境构件",
  },
  {
    label: "绘制调用",
    value: "约 214 次",
    note: "材质分桶合并后的整帧合计",
  },
  {
    label: "构建产物",
    value: "约 9.8 MB",
    note: "前端静态包，距网关上限余量很小",
  },
];

export const getIntroSection = (sectionId) =>
  INTRO_SECTIONS.find((section) => section.id === sectionId);
