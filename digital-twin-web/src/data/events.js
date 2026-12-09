const EVENT_TEMPLATES = [
  {
    level: "alarm",
    system: "消防",
    buildingId: "b9",
    message: "17F 茶水间烟感报警，已联动排烟",
  },
  {
    level: "warning",
    system: "门禁",
    buildingId: "b9",
    message: "1F 东闸机尾随通行告警",
  },
  {
    level: "info",
    system: "能耗",
    buildingId: "b9",
    message: "21F 空调进入节能策略，功率下降 18%",
  },
  {
    level: "warning",
    system: "设备",
    buildingId: "b7",
    message: "2 号客梯运行时长超阈值，已派单检修",
  },
  {
    level: "info",
    system: "视频",
    buildingId: "b8",
    message: "报告厅散场人流恢复正常密度",
  },
  {
    level: "alarm",
    system: "设备",
    buildingId: "b10a",
    message: "屋顶冷却塔 3 号机振动异常",
  },
  {
    level: "warning",
    system: "能耗",
    buildingId: "b1",
    message: "食堂 2F 排烟风机功率超基线 12%",
  },
  {
    level: "info",
    system: "门禁",
    buildingId: "b4",
    message: "健身房晚场开放，1F 门禁放行 42 人",
  },
  {
    level: "warning",
    system: "视频",
    buildingId: "b6",
    message: "青竹书院大堂检测到遗留物品",
  },
  {
    level: "info",
    system: "能耗",
    buildingId: "b5",
    message: "屋顶花园灌溉启动，用水 1.8t",
  },
  {
    level: "alarm",
    system: "消防",
    buildingId: "b10c",
    message: "C 座 2F 应急照明自检失败",
  },
  {
    level: "warning",
    system: "设备",
    buildingId: "b2",
    message: "连廊照明回路电流波动，待复核",
  },
  {
    level: "info",
    system: "视频",
    buildingId: "b3",
    message: "篮球场区域人流统计刷新",
  },
  {
    level: "warning",
    system: "门禁",
    buildingId: "b10b",
    message: "B 座访客二维码过期拦截",
  },
  {
    level: "info",
    system: "能耗",
    buildingId: "b9",
    message: "B1 车库充电区负荷调度完成",
  },
  {
    level: "alarm",
    system: "设备",
    buildingId: "b9",
    message: "6 号货梯门区光幕遮挡告警",
  },
];

const EVENT_HOURS = [
  6.6, 7.4, 8.1, 8.7, 9.2, 9.9, 10.6, 11.3, 12.1, 12.9, 13.7, 14.4, 15.2, 15.9, 16.6, 17.4, 18.2,
  19.1, 20.3, 21.6,
];

export const PARK_EVENTS = EVENT_HOURS.map((hour, index) => {
  const template = EVENT_TEMPLATES[index % EVENT_TEMPLATES.length];
  return {
    id: `ev-${index + 1}`,
    hour: hour,
    ...template,
  };
});
