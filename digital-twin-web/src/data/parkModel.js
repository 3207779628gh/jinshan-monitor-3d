/** Park model dataset (survey of real buildings / corridors). */
const PARK_MODEL_META = {
  version: "v14-2026-09-25（8号楼屋盖出挑3m+入口雨篷、连廊顶棚+斜柱、9号楼LED 4F起+创想馆门）",
};

const PARK_MODEL_BUILDINGS = [
  {
    id: "9",
    name: "9号楼",
    official: "研发办公楼（金山办公/西山居）",
    floors: 22,
    floor_height_m: 4,
    height_m: 88,
    footprint_m: [42, 22],
    pos: [-28.5, 37.4],
    rotation_deg: 49.4,
    roof: {
      type: "斜切（削角）收头 + 屋面构架",
      crown_light: "顶部沿边连续白色灯带",
    },
    facade: {
      lattice: "浅米色格构构件（竖梃+横梃，暖色格子灯）",
      led: {
        face: "东北面（朝《洞见》雕塑）",
        z_from_f: "4F",
        z0_m: 12,
        z1_m: 86,
        width_m: 20.5,
        note: "1–3F 不设 LED；正面墙（朝雕塑面）4F 及以上为 LED 媒体幕墙",
        confidence: "B",
      },
      crown: "塔冠连续灯带（冷白）+ 塔顶红色金山标识",
    },
    entrance: {
      face: "东北面（朝《洞见》雕塑）",
      lobby: "通高玻璃门厅 + 挑檐雨棚",
      door: {
        name: "创想馆入口门",
        level: "1F",
        width_m: 9,
        height_m: 5.2,
        faces: "雕塑方向",
      },
      confidence: "B",
    },
    night: "格构区格子灯光（偏暖）+ 玻璃面星闪点缀；塔顶红色 KINGSOFT 标识；LED 画面",
    sources: ["R1-02", "R1-04", "R3-02", "R3-06", "R3-08", "R5-01"],
    confidence: {
      floors: "A",
      height: "C",
      footprint: "C",
      pos: "C（按对齐规则推算，待实测）",
    },
  },
  {
    id: "8",
    name: "8号楼",
    official: "报告厅（千人会议场景）",
    floors: 1,
    floor_height_m: 8,
    height_m: 8,
    footprint_m: [40, 20],
    pos: [-55.1, 6.4],
    rotation_deg: 49.4,
    roof: {
      overhang_m: 3,
      thickness_m: 0.9,
      definition: "出挑 = 建筑外墙完成面至挑檐/雨篷外缘的水平投影距离（不含结构厚度）",
      note: "屋盖四周各出挑 3.0 m；入口上方另有从建筑伸出的挡雨雨篷，深 3.0 m、宽约 12 m",
      confidence: "B",
    },
    facade: {
      glass: "通高透明玻璃幕墙",
      solid: "白色实体墙垛",
      cornice: "檐口细窄白色饰面带",
    },
    entrance: {
      face: "SE（朝园区中心）",
      steps: "通长浅色石材大台阶（约 4–5 级）",
      canopy: {
        type: "入口雨篷（从建筑伸出的挡雨装置）",
        depth_m: 3,
        width_m: 12,
        z_m: [4.6, 5.3],
        faces: "园区中心方向",
      },
      door: {
        type: "玻璃门（双开+两侧固定扇）",
        width_m: 12,
        height_m: 5,
        faces: "园区中心方向",
      },
      confidence: "B",
    },
    relation: "与 7、9 号楼直接相连（低层连接体），无出挑",
    night: "室内暖光透出 + 檐口/顶棚灯带",
    sources: ["R1-02", "R3-02", "R3-04", "R5-01"],
    confidence: {
      floors: "A",
      height: "C",
      footprint: "C",
      pos: "C（按对齐规则推算，待实测）",
    },
    open_issue: "C1：附件4 照片中屋盖呈明显外挑，与“无出挑”不一致，待确认",
  },
  {
    id: "7",
    name: "7号楼",
    official: "研发办公楼（会议厅/党建活动室）",
    floors: 22,
    floor_height_m: 4,
    height_m: 88,
    footprint_m: [42, 22],
    pos: [-82.1, -25.2],
    rotation_deg: 49.4,
    roof: {
      type: "斜切（削角）收头 + 屋面构架",
      crown_light: "顶部沿边连续白色灯带",
    },
    facade: {
      grid: "浅米色金属格构（方格网）",
      glass: "深色玻璃幕墙",
    },
    entrance: {
      face: "SE（朝园区中心/南）",
    },
    night: "格构区格子灯光（偏暖）+ 玻璃面星闪点缀",
    sources: ["R1-02", "R3-02", "R3-06", "R3-09", "R5-01"],
    confidence: {
      floors: "A",
      height: "C",
      footprint: "C",
      pos: "C（按对齐规则推算，待实测）",
    },
  },
  {
    id: "6",
    name: "6号楼",
    official: "青竹书院（主题生态公寓）",
    floors: 5,
    floor_height_m: 3.6,
    height_m: 18,
    footprint_m: [40, 22],
    pos: [-108.8, -56.3],
    rotation_deg: 49.4,
    roof: {
      type: "5 层退台 + 泳池（约占屋顶 1/4）",
    },
    facade: {
      panel: "浅色（米白）石材/金属板",
      window: "深色玻璃横向窗带",
      canopy: "二层出挑挑檐（暖色灯带）",
      corner: "转角弧形/退台",
    },
    entrance: {
      face: "S（朝南）",
      lobby: "底层玻璃幕墙门厅（暖光内透）",
    },
    night: "横向 + 竖向暖色线条（窗间竖向灯带、檐口/腰线灯带）+ 底层暖光",
    sources: ["R3-05", "R3-09", "R5-01"],
    confidence: {
      floors: "A",
      pool_ratio: "A",
      footprint: "C",
      pos: "C（按对齐规则推算，待实测）",
    },
    open_issue: "C9：6 号楼立面为浅色石材+玻璃，是否独立于 1–5 号楼“深灰金属框+玻璃”体系待确认",
  },
  {
    id: "5",
    name: "5号楼",
    official: "研发办公楼（金山办公）",
    floors: 4,
    floor_height_m: 4,
    height_m: 16,
    footprint_m: [34, 22],
    pos: [-66.4, -70.9],
    rotation_deg: -14.5,
    roof: {
      type: "顶层退台 + 露台（约占屋顶 1/2）+ 屋面设备/构架",
    },
    facade: {
      frame: "深灰（近黑）金属框",
      glass: "通高玻璃",
      slab_edge: "每层白色/浅色楼板线条外露",
    },
    entrance: {
      face: "E（与 4 号楼相向，朝两栋之间连廊空间）",
    },
    night: "以横向线条为主（偏暖）",
    sources: ["R2-01", "R2-05", "R2-07", "R2-08", "R5-01"],
    confidence: {
      floors: "A",
      terrace_ratio: "A",
      footprint: "C",
      pos: "C（按对齐规则推算，待实测）",
    },
  },
  {
    id: "4",
    name: "4号楼",
    official: "研发办公楼（剑网科技）",
    floors: 4,
    floor_height_m: 4,
    height_m: 16,
    footprint_m: [34, 22],
    pos: [-25.1, -78.4],
    rotation_deg: -6.2,
    roof: {
      type: "顶层退台 + 露台（约占屋顶 1/2）+ 屋面设备/构架",
    },
    facade: {
      frame: "深灰（近黑）金属框",
      glass: "通高玻璃",
      slab_edge: "每层白色/浅色楼板线条外露",
    },
    entrance: {
      face: "W（与 5 号楼相向）",
    },
    night: "以横向线条为主（偏暖）",
    landmark: "南1门车行入口 KINGSOFT 立牌位于 3、4 号楼之间、靠 4 号楼侧",
    sources: ["R2-01", "R2-07", "R2-08", "R5-01"],
    confidence: {
      floors: "A",
      terrace_ratio: "A",
      footprint: "C",
      pos: "C（按对齐规则推算，待实测）",
    },
  },
  {
    id: "3",
    name: "3号楼",
    official: "研发办公楼（西山居）",
    floors: 4,
    floor_height_m: 4,
    height_m: 16,
    footprint_m: [34, 22],
    pos: [26.8, -79.4],
    rotation_deg: 4.1,
    roof: {
      type: "顶层退台 + 露台（约占屋顶 1/2）+ 屋面设备/构架",
    },
    facade: {
      frame: "深灰（近黑）金属框",
      glass: "通高玻璃",
      slab_edge: "每层白色/浅色楼板线条外露",
    },
    entrance: {
      face: "E（与 2 号楼相向）",
    },
    night: "以横向线条为主（偏暖）",
    sources: ["R2-01", "R2-07", "R5-01"],
    confidence: {
      floors: "A",
      terrace_ratio: "A",
      footprint: "C",
      pos: "C（按对齐规则推算，待实测）",
    },
  },
  {
    id: "2",
    name: "2号楼",
    official: "研发办公楼（西山居）",
    floors: 4,
    floor_height_m: 4,
    height_m: 16,
    footprint_m: [34, 22],
    pos: [68.3, -73.3],
    rotation_deg: 12.4,
    roof: {
      type: "顶层退台 + 露台（约占屋顶 1/2）+ 屋面设备/构架",
    },
    facade: {
      frame: "深灰（近黑）金属框",
      glass: "通高玻璃",
      slab_edge: "每层白色/浅色楼板线条外露",
    },
    entrance: {
      face: "W（与 3 号楼相向）",
    },
    night: "以横向线条为主（偏暖）",
    sources: ["R2-01", "R2-07", "R5-01"],
    confidence: {
      floors: "A",
      terrace_ratio: "A",
      footprint: "C",
      pos: "C（按对齐规则推算，待实测）",
    },
  },
  {
    id: "1",
    name: "1号楼",
    official: "研发办公楼（集团平台/西山居）",
    floors: 7,
    floor_height_m: 3.6,
    height_m: 25.2,
    footprint_m: [36, 24],
    pos: [109.5, -61],
    rotation_deg: -53.4,
    roof: {
      type: "6、7 层退台 + 退台/露台约占屋顶 1/2（含一半阳台）",
    },
    facade: {
      frame: "深灰金属框",
      glass: "玻璃",
      slab_edge: "白色/浅色楼板线条",
    },
    entrance: {
      face: "W（建筑左侧）",
    },
    night: "以横向线条为主（偏暖）",
    near: "东门（东南侧）",
    sources: ["R2-04", "R3-03", "R5-01"],
    confidence: {
      floors: "A",
      terrace_ratio: "A",
      footprint: "C",
      pos: "C（按对齐规则推算，待实测）",
    },
    open_issue: "C10：附件 R2-04 近景建筑观感约 4 层，与 7 层的关系待确认",
  },
  {
    id: "A",
    name: "A栋",
    official: "园区公寓（金山家）",
    floors: 22,
    floor_height_m: 3.5,
    height_m: 77,
    footprint_m: [24, 24],
    pos: [30.2, 45.8],
    rotation_deg: -53.4,
    roof: {
      type: "平屋面 + 屋面构架",
    },
    facade: {
      wall: "米黄/浅棕暖色墙面",
      balcony: "层层外凸阳台（含圆弧形阳台/圆角体量）",
      lines: "竖向深色线条",
    },
    entrance: {
      face: "无门厅",
    },
    night: "以竖向线条为主（竖向灯带）+ 屋顶金色轮廓光 + 阳台暖黄内透",
    sources: ["R1-03", "R1-04", "R2-03", "R2-04", "R3-06", "R5-01"],
    confidence: {
      floors: "A",
      height: "C",
      footprint: "C",
      pos: "C（按对齐规则推算，待实测）",
    },
  },
  {
    id: "B",
    name: "B栋",
    official: "园区公寓（金山家）— 高清鸟瞰图中标注为 11",
    floors: 22,
    floor_height_m: 3.5,
    height_m: 77,
    footprint_m: [24, 24],
    pos: [52.9, 15.3],
    rotation_deg: -53.4,
    roof: {
      type: "平屋面 + 屋面构架",
    },
    facade: {
      wall: "米黄/浅棕暖色墙面",
      balcony: "层层外凸阳台",
      lines: "竖向深色线条",
    },
    entrance: {
      face: "无门厅",
    },
    night: "竖向线条 + 屋顶轮廓光",
    sources: ["R1-03", "R2-03", "R3-06", "R5-01"],
    confidence: {
      floors: "A",
      height: "C",
      footprint: "C",
      pos: "C（按对齐规则推算，待实测）",
    },
  },
  {
    id: "C",
    name: "C栋",
    official: "园区公寓（金山家）",
    floors: 22,
    floor_height_m: 3.5,
    height_m: 77,
    footprint_m: [24, 24],
    pos: [75.5, -15.2],
    rotation_deg: -53.4,
    roof: {
      type: "平屋面 + 屋面构架",
    },
    facade: {
      wall: "米黄/浅棕暖色墙面",
      balcony: "层层外凸阳台",
      lines: "竖向深色线条",
    },
    entrance: {
      face: "无门厅",
    },
    night: "竖向线条 + 屋顶轮廓光",
    note: "C 栋与 A、B 栋保持一样高（用户口述）",
    sources: ["R1-03", "R2-03", "R3-06", "R5-01"],
    confidence: {
      floors: "A",
      height: "C",
      footprint: "C",
      pos: "C（按对齐规则推算，待实测）",
    },
  },
];

const PARK_MODEL_CORRIDORS = [
  {
    id: "L23",
    name: "2-3 号楼之间连廊（系统一）",
    type: "3 楼标高处的略窄平台，仅限两栋楼之间，不向外延伸",
    level: "3F 标高（约 8–12 m）",
    platform: {
      center: [47.5, -76.3],
      size_m: [41.9, 8],
      z0: 8,
      z1: 11.5,
      rotation_deg: -171.6,
    },
    span_between: ["2", "3"],
    sources: ["R2-01", "R2-07"],
    confidence: "A（用户口述）+ C（尺寸）",
  },
  {
    id: "L45",
    name: "4-5 号楼之间连廊（系统一）",
    type: "3 楼标高处的略窄平台，仅限两栋楼之间，不向外延伸",
    level: "3F 标高（约 8–12 m）",
    platform: {
      center: [-45.8, -74.7],
      size_m: [42, 8],
      z0: 8,
      z1: 11.5,
      rotation_deg: 169.7,
    },
    span_between: ["4", "5"],
    sources: ["R2-01", "R2-07"],
    confidence: "A（用户口述）+ C（尺寸）",
  },
  {
    id: "13",
    name: "风雨连廊（系统二）",
    type: "园区中心与四周楼栋之间的独立连廊；不跟任意楼栋连接；地面一层、宽约 3 m、仅示意；走向：自 1 号楼附近起，沿南侧 2–5 号楼外侧（园区中心一侧）绕行，向广场中心等比例集中，延伸至 9 号楼附近；起终点均与楼栋不接触",
    width_m: 3,
    level: "地面一层",
    route: [
      {
        node: "起点（1 号楼附近）",
        pos: [72.2, -39],
      },
      {
        pos: [71.6, -39.2],
      },
      {
        pos: [70.9, -39.5],
      },
      {
        pos: [70.1, -39.7],
      },
      {
        pos: [69.1, -40.1],
      },
      {
        pos: [68.1, -40.4],
      },
      {
        pos: [67, -40.8],
      },
      {
        pos: [65.9, -41.2],
      },
      {
        pos: [64.6, -41.6],
      },
      {
        pos: [63.4, -42],
      },
      {
        pos: [62.1, -42.5],
      },
      {
        pos: [60.8, -42.9],
      },
      {
        pos: [59.5, -43.3],
      },
      {
        pos: [58.2, -43.7],
      },
      {
        pos: [56.7, -44.2],
      },
      {
        pos: [55.2, -44.7],
      },
      {
        pos: [53.7, -45.2],
      },
      {
        pos: [52.1, -45.7],
      },
      {
        pos: [50.5, -46.2],
      },
      {
        pos: [48.9, -46.7],
      },
      {
        pos: [47.3, -47.2],
      },
      {
        pos: [45.6, -47.6],
      },
      {
        pos: [44, -48.1],
      },
      {
        pos: [42.4, -48.5],
      },
      {
        pos: [40.8, -48.8],
      },
      {
        pos: [39.3, -49.1],
      },
      {
        pos: [37.9, -49.4],
      },
      {
        pos: [36.7, -49.6],
      },
      {
        pos: [35.4, -49.9],
      },
      {
        pos: [34.2, -50.1],
      },
      {
        pos: [32.9, -50.3],
      },
      {
        pos: [31.5, -50.4],
      },
      {
        pos: [30, -50.6],
      },
      {
        pos: [28.4, -50.7],
      },
      {
        pos: [26.5, -50.8],
      },
      {
        pos: [24.5, -50.9],
      },
      {
        pos: [22.1, -51],
      },
      {
        pos: [19.4, -51.1],
      },
      {
        pos: [16.3, -51.1],
      },
      {
        pos: [13, -51.2],
      },
      {
        pos: [9.5, -51.3],
      },
      {
        pos: [5.7, -51.3],
      },
      {
        pos: [1.9, -51.3],
      },
      {
        pos: [-1.9, -51.3],
      },
      {
        pos: [-5.7, -51.2],
      },
      {
        pos: [-9.5, -51.1],
      },
      {
        pos: [-13.1, -50.9],
      },
      {
        pos: [-16.5, -50.7],
      },
      {
        pos: [-19.6, -50.4],
      },
      {
        pos: [-22.6, -50.1],
      },
      {
        pos: [-25.6, -49.7],
      },
      {
        pos: [-28.6, -49.4],
      },
      {
        pos: [-31.5, -49],
      },
      {
        pos: [-34.3, -48.5],
      },
      {
        pos: [-37.1, -48],
      },
      {
        pos: [-39.6, -47.5],
      },
      {
        pos: [-42, -46.8],
      },
      {
        pos: [-44.2, -46.1],
      },
      {
        pos: [-46.2, -45.2],
      },
      {
        pos: [-47.9, -44.3],
      },
      {
        pos: [-49.3, -43.2],
      },
      {
        pos: [-50.4, -42],
      },
      {
        pos: [-51.2, -40.5],
      },
      {
        pos: [-51.7, -38.9],
      },
      {
        pos: [-52, -37.2],
      },
      {
        pos: [-52.1, -35.4],
      },
      {
        pos: [-52, -33.6],
      },
      {
        pos: [-51.7, -31.7],
      },
      {
        pos: [-51.3, -29.8],
      },
      {
        pos: [-50.9, -27.9],
      },
      {
        pos: [-50.4, -26.1],
      },
      {
        pos: [-49.8, -24.5],
      },
      {
        pos: [-49.3, -22.9],
      },
      {
        pos: [-48.7, -21.4],
      },
      {
        pos: [-47.9, -20],
      },
      {
        pos: [-47, -18.6],
      },
      {
        pos: [-45.9, -17.2],
      },
      {
        pos: [-44.8, -15.9],
      },
      {
        pos: [-43.6, -14.6],
      },
      {
        pos: [-42.4, -13.4],
      },
      {
        pos: [-41.1, -12.1],
      },
      {
        pos: [-39.9, -10.9],
      },
      {
        pos: [-38.7, -9.8],
      },
      {
        pos: [-37.5, -8.7],
      },
      {
        pos: [-36.5, -7.6],
      },
      {
        pos: [-35.5, -6.6],
      },
      {
        pos: [-34.6, -5.7],
      },
      {
        pos: [-33.6, -4.8],
      },
      {
        pos: [-32.7, -4],
      },
      {
        pos: [-31.8, -3.2],
      },
      {
        pos: [-30.9, -2.5],
      },
      {
        pos: [-30.1, -1.8],
      },
      {
        pos: [-29.2, -1],
      },
      {
        pos: [-28.3, -0.2],
      },
      {
        pos: [-27.4, 0.7],
      },
      {
        pos: [-26.4, 1.6],
      },
      {
        pos: [-25.5, 2.6],
      },
      {
        pos: [-24.5, 3.7],
      },
      {
        pos: [-23.4, 5],
      },
      {
        pos: [-22.3, 6.4],
      },
      {
        pos: [-21.2, 7.9],
      },
      {
        pos: [-20, 9.4],
      },
      {
        pos: [-18.9, 10.9],
      },
      {
        pos: [-17.8, 12.4],
      },
      {
        pos: [-16.7, 13.7],
      },
      {
        pos: [-15.8, 15],
      },
      {
        pos: [-14.9, 16.2],
      },
      {
        pos: [-14.2, 17.1],
      },
      {
        pos: [-13.6, 17.9],
      },
    ],
    sources: ["R2-05", "R2-09", "R5-01"],
    confidence: "A（起终点与独立不连楼）+ C（节点坐标）",
    route_control_points: [
      [72.2, -39],
      [59.5, -43.3],
      [40.8, -48.8],
      [22.1, -51],
      [-19.6, -50.4],
      [-49.3, -43.2],
      [-49.3, -22.9],
      [-36.5, -7.6],
      [-25.5, 2.6],
      [-13.6, 17.9],
    ],
    clearance_min_m: 7.06,
    concentrate: {
      method: "以园区中心 (0,-28) 为基准等比例集中",
      factor: 0.85,
    },
    roof: {
      z0: 3.4,
      thickness_m: 0.4,
      overhang_m: 0.6,
      side: "无侧边（开敞）",
      note: "有顶棚、无侧墙",
      confidence: "A",
    },
    columns: {
      type: "斜向立柱",
      spacing_m: 6,
      size_m: 0.5,
      lean_m: 1,
      note: "两侧斜向立柱支撑顶棚，柱底内收、柱顶外张至顶棚边缘",
      confidence: "A",
    },
  },
];

export const PARK_MODEL = {
  meta: PARK_MODEL_META,
  buildings: PARK_MODEL_BUILDINGS,
  corridors: PARK_MODEL_CORRIDORS,
};

export const PARK_MODEL_INFO = {
  version: PARK_MODEL.meta.version,
};

export const CONFIDENCE_LABEL = "估算 / 可替换";

export const COORDINATE_DISCLAIMER =
  "全部坐标为 C 级估算值（来源为图片，无实测 / CAD）。拿到总平 CAD 后替换 park_model_data.json 与 client/public/v14 下的 OBJ 重跑生成脚本即可定版。";

/** Keep only string-valued confidence entries (drop nested notes). */
function pickStringFields(confidence) {
  return Object.fromEntries(
    Object.entries(confidence).filter((entry) => typeof entry[1] == "string"),
  );
}

const PARK_BUILDING_SPECS = PARK_MODEL.buildings.map((building) => ({
  id: building.id,
  official: building.official ?? building.name,
  name: building.name,
  floors: building.floors,
  floorHeight: building.floor_height_m,
  height: building.height_m,
  footprint: [building.footprint_m[0], building.footprint_m[1]],
  pos: [building.pos[0], building.pos[1]],
  rotationDeg: building.rotation_deg,
  confidence: pickStringFields(building.confidence),
}));

/** Count estimated (C-level) vs confirmed (A-level) coordinate fields across buildings. */
export function countConfidenceFields() {
  let estimated = 0;
  let confirmed = 0;
  for (const building of PARK_BUILDING_SPECS) {
    for (const level of Object.values(building.confidence)) {
      if (level.startsWith("A")) {
        confirmed += 1;
      }

      if (level.startsWith("C")) {
        estimated += 1;
      }
    }
  }
  return {
    estimatedFields: estimated,
    confirmedFields: confirmed,
  };
}
