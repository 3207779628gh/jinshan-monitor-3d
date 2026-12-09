export const SITE_FEATURES = {
  lawn: {
    center: [11, -44],
    size: [110, 60],
  },
  pitch: {
    center: [11, -42],
    size: [46, 30],
  },
  basketball: {
    center: [63, -30],
    size: [32, 18],
    rotation: -0.84,
  },
  plaza: {
    center: [17.3, -150],
    size: [30, 30],
  },
  art: {
    center: [17.3, -150],
  },
};

const ARC_ROAD_OFFSET = 23;

const ARC_ROAD_OFFSET_DIAG = ARC_ROAD_OFFSET * Math.SQRT2;

const ARC_ROAD_CENTER = [11, -168 - ARC_ROAD_OFFSET_DIAG];

export const PERIMETER_ARC = (() => {
  const center = ARC_ROAD_CENTER;
  const radius = 235 + ARC_ROAD_OFFSET_DIAG;
  const halfAngle = Math.PI / 4;
  const segments = 18;
  const points = [];
  for (let i = 0; i <= segments; i++) {
    const angle = -halfAngle + (2 * halfAngle * i) / segments;
    points.push([
      Number((center[0] + radius * Math.sin(angle)).toFixed(1)),
      Number((center[1] + radius * Math.cos(angle)).toFixed(1)),
    ]);
  }
  return {
    center: center,
    radius: radius,
    points: points,
  };
})();

export const ROADS = [
  {
    id: "qianwan-erlu",
    name: "前湾二路（东边界）",
    width: 18,
    arterial: true,
    points: [
      [11, -200.5],
      [200.2, -11.4],
    ],
  },
  {
    id: "qinglv-beilu",
    name: "情侣北路（西边界）",
    width: 18,
    arterial: true,
    points: [
      [11, -200.5],
      [-178.2, -11.4],
    ],
  },
  {
    id: "qiandao-huanlu",
    name: "前岛环路（南边界）",
    width: 18,
    arterial: true,
    points: [...PERIMETER_ARC.points],
  },
  {
    id: "inner-loop",
    name: "园区内部环路",
    width: 8,
    points: [
      [-131.7, 2.1],
      [-116.3, 13.9],
      [-100, 24.3],
      [-82.8, 33.2],
      [-64.9, 40.6],
      [-46.5, 46.4],
      [-27.5, 50.6],
      [-8.3, 53.2],
      [11, 54],
      [30.3, 53.2],
      [49.5, 50.6],
      [68.5, 46.4],
      [86.9, 40.6],
      [104.8, 33.2],
      [122, 24.3],
      [138.3, 13.9],
      [153.7, 2.1],
    ],
  },
  {
    id: "south-spur-a",
    name: "内部环路南支路 A（4 号楼西侧）",
    width: 7,
    points: [
      [-33.1, 18],
      [-33.1, 30],
      [-33.1, 40],
    ],
  },
  {
    id: "south-spur-b",
    name: "内部环路南支路 B（3 号楼东侧）",
    width: 7,
    points: [
      [56.8, 19],
      [56.8, 31],
      [56.8, 41],
    ],
  },
  {
    id: "podium-drive",
    name: "报告厅前车道",
    width: 8,
    points: [
      [-64.1, -95],
      [-50, -92],
      [-32, -88],
      [-17.5, -85],
    ],
  },
  {
    id: "north-drive",
    name: "北区车道（9 号楼—A 栋）",
    width: 9,
    points: [
      [-17.5, -95],
      [5, -104],
      [28, -110],
      [41.2, -104],
      [55, -96],
      [63.9, -100],
    ],
  },
];

export const ARTERIAL_ROADS = ROADS.filter((road) => road.arterial === true);

export const ROAD_LABELS = [
  {
    id: "qinglv",
    text: "情侣北路",
    at: [-88.7, -100.8],
    dir: [-0.707, 0.707],
  },
  {
    id: "qianwan-ne",
    text: "前湾二路",
    at: [110.7, -100.8],
    dir: [0.707, 0.707],
  },
  {
    id: "qiandao",
    text: "前岛环路",
    at: [11, 67],
    dir: [-1, 0],
  },
];

export const PARK_BOUNDARY = [PERIMETER_ARC.center, ...[...PERIMETER_ARC.points].reverse()];

export const LAWN_LOOP_PATH = [
  [66, -44],
  [58.6, -30],
  [38.5, -19.8],
  [11, -16],
  [-16.5, -19.8],
  [-36.6, -30],
  [-44, -44],
  [-36.6, -58],
  [-16.5, -68.2],
  [11, -72],
  [38.5, -68.2],
  [58.6, -58],
  [66, -44],
];

export const TREE_ZONES = [
  {
    center: [11, -44],
    size: [110, 60],
    count: 48,
  },
  {
    center: [11, 40],
    size: [260, 36],
    count: 20,
  },
  {
    center: [-150, -40],
    size: [56, 110],
    count: 14,
  },
  {
    center: [11, -100],
    size: [120, 40],
    count: 20,
  },
  {
    center: [150, -20],
    size: [64, 90],
    count: 12,
  },
  {
    center: [95, 40],
    size: [90, 56],
    count: 12,
  },
  {
    center: [-140, 60],
    size: [80, 36],
    count: 10,
  },
  {
    center: [-100, -60],
    size: [70, 40],
    count: 10,
  },
];

export const FENCED_ZONES = [];

export const CHARGING_STATIONS = [
  {
    id: "cg-1",
    name: "东区地面充电站",
    center: [95, -25],
    count: 5,
    kind: "ground",
    fast: 2,
  },
  {
    id: "cg-2",
    name: "北区地面充电站",
    center: [0, -135],
    count: 4,
    kind: "ground",
    fast: 2,
  },
  {
    id: "cg-3",
    name: "P1 地库充电区",
    center: [-17.5, -82],
    count: 24,
    kind: "underground",
  },
  {
    id: "cg-4",
    name: "P2 地库充电区",
    center: [60, -8],
    count: 22,
    kind: "underground",
  },
  {
    id: "cg-5",
    name: "P3 地库充电区",
    center: [-50, -52],
    count: 14,
    kind: "underground",
  },
  {
    id: "cg-6",
    name: "P4 地库充电区",
    center: [-105.4, 3.9],
    count: 12,
    kind: "underground",
  },
];

export const GARAGES = [
  {
    id: "P1",
    name: "P1 地库口（内部）",
    center: [-17.5, -86],
    external: false,
  },
  {
    id: "P2",
    name: "P2 地库口（内部）",
    center: [60, -12],
    external: false,
  },
  {
    id: "P3",
    name: "P3 地库口（内部）",
    center: [-50, -56],
    external: false,
  },
  {
    id: "P4",
    name: "P4 地库口（内部）",
    center: [-105.4, -0.1],
    external: false,
  },
  {
    id: "P5",
    name: "P5 地库口（对外）",
    center: [5, -145],
    external: true,
  },
  {
    id: "P6",
    name: "P6 地库口（对外）",
    center: [-70, -90],
    external: true,
  },
];

export const ENTRANCES = [
  {
    id: "gate-north",
    name: "北门",
    center: [17.3, -162],
    rotation: 0,
    kind: "gate",
  },
  {
    id: "gate-east",
    name: "东门",
    center: [109.7, -36.5],
    rotation: -0.785,
    kind: "gate",
  },
  {
    id: "gate-south1",
    name: "南 1 门",
    center: [11.8, 6.9],
    rotation: 0,
    kind: "gate",
  },
  {
    id: "gate-south2",
    name: "南 2 门",
    center: [-80.4, -8],
    rotation: 0.6,
    kind: "gate",
  },
  {
    id: "garage-p5",
    name: "地库入口 P5",
    center: [5, -145],
    rotation: 0,
    kind: "garage",
  },
  {
    id: "garage-p6",
    name: "地库入口 P6",
    center: [-70, -90],
    rotation: 0,
    kind: "garage",
  },
  {
    id: "gate-b9-1f",
    name: "9 号楼 1F 主入口",
    center: [-4.971, -115.229],
    rotation: Math.PI / 4,
    kind: "building",
  },
  {
    id: "gate-b7-1f",
    name: "7 号楼 1F 主入口",
    center: [-63.671, -33.929],
    rotation: Math.PI / 4,
    kind: "building",
  },
  {
    id: "gate-b1-1f",
    name: "1 号楼食堂入口",
    center: [111.336, -14.764],
    rotation: -Math.PI / 4,
    kind: "building",
  },
  {
    id: "gate-b4-1f",
    name: "4 号楼入口",
    center: [-34.933, 16.231],
    rotation: -0.108,
    kind: "building",
  },
  {
    id: "gate-b6-1f",
    name: "6 号楼青竹书院入口",
    center: [-105.4, 7.2],
    rotation: Math.PI / 4,
    kind: "building",
  },
];

export const B9_ELEVATORS = [
  {
    id: "e1",
    label: "1 号梯",
    stops: [0, 1, 16, 19],
    eveningStops: [0, 1, 16, 19],
  },
  {
    id: "e2",
    label: "2 号梯",
    stops: [0, 1, 8, 17, 20],
    eveningStops: [0, 1, 8, 17, 20],
  },
  {
    id: "e3",
    label: "3 号梯",
    stops: [0, 1, 15, 18, 21],
    eveningStops: [0, 1, 15, 18, 21],
  },
  {
    id: "e5",
    label: "5 号梯",
    stops: [0, 1, 7, 11, 13],
    eveningStops: [0, 1, 7, 10, 13, 14],
  },
  {
    id: "e6",
    label: "6 号货梯",
    stops: [1, 8, 11, 13, 16, 18, 20],
    eveningStops: [1, 8, 11, 13, 16, 18, 20],
  },
];

export const ELEVATOR_CONTROL_WINDOWS = [
  {
    start: 8.833,
    end: 9.833,
    label: "上午上班高峰",
    evening: false,
  },
  {
    start: 11.833,
    end: 12.667,
    label: "午间下班高峰",
    evening: true,
  },
  {
    start: 13.833,
    end: 14.5,
    label: "午间上班高峰",
    evening: false,
  },
  {
    start: 18,
    end: 18.833,
    label: "下午下班高峰",
    evening: true,
  },
];
