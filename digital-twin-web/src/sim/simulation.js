import { BUILDINGS } from "../data/buildings";
import { PARK_EVENTS } from "../data/events";
import {
  B9_ELEVATORS,
  CHARGING_STATIONS,
  ELEVATOR_CONTROL_WINDOWS,
  ENTRANCES,
  GARAGES,
} from "../data/parkLayout";
import { applyOverride } from "./aiops";

/** Deterministic pseudo-random in [0,1) from a seed. */
function hashNoise(seed) {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

/** Hermite smoothstep. */
function smoothstep(edge0, edge1, x) {
  const ratio = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return ratio * ratio * (3 - 2 * ratio);
}

/** Unnormalised Gaussian bump. */
function gaussian(x, mean, width) {
  const z = (x - mean) / width;
  return Math.exp(-z * z);
}

const clampRange = (value, min, max) => Math.max(min, Math.min(max, value));

export const PARK_STATS = {
  staff: 4200,
  buildings: BUILDINGS.length,
  meetingRooms: 37,
  chargers: 81,
};

/** Simulated people on site at a fractional hour. */
function occupancyAt(hour) {
  if (hour < 6.5 || hour > 23) {
    return 240;
  }
  const arrival = smoothstep(6.8, 10.4, hour);
  const departure = smoothstep(17.8, 20.6, hour);
  const lunchDip = gaussian(hour, 12.2, 0.7) * 0.16;
  const presence = arrival * (1 - departure);
  return Math.round(
    PARK_STATS.staff * clampRange(presence * (1 - lunchDip) * 0.92 + 0.055, 0.05, 0.92),
  );
}

/** 24-hour gate traffic profile (morning / noon / evening peaks). */
export function hourlyTrafficProfile(scale = 1) {
  const flows = [];
  for (let hour = 0; hour < 24; hour++) {
    const morningPeak = gaussian(hour, 8.9, 0.85) * 1450;
    const noonPeak = gaussian(hour, 12.3, 0.55) * 520;
    const eveningPeak = gaussian(hour, 18.5, 0.8) * 1250;
    flows.push(Math.round((morningPeak + noonPeak + eveningPeak) * scale));
  }
  return flows;
}

export function cumulativeTrafficAt(hour) {
  const hourlyFlows = hourlyTrafficProfile();
  let total = 0;
  for (let h = 0; h < Math.floor(hour); h++) {
    total += hourlyFlows[h];
  }
  const fraction = hour - Math.floor(hour);
  total += hourlyFlows[Math.min(23, Math.floor(hour))] * fraction;
  return Math.round(total);
}

/** Simulated park power draw (kW) at a fractional hour. */
function parkPowerAt(hour) {
  const workLoad = smoothstep(7.2, 9.4, hour) * (1 - smoothstep(18, 21, hour)) * 2150;
  const lunchLoad = gaussian(hour, 12.2, 0.6) * 260;
  const afternoonLoad = gaussian(hour, 14.5, 3.4) * 420;
  return Math.round(620 + workLoad + lunchLoad + afternoonLoad);
}

export function hourlyPowerSeries() {
  return Array.from(
    {
      length: 24,
    },
    (_, h) => parkPowerAt(h + 0.5),
  );
}

function energyToDateAt(hour) {
  let total = 0;
  const fullHours = Math.floor(hour);
  for (let h = 0; h < fullHours; h++) {
    total += parkPowerAt(h + 0.5);
  }
  total += parkPowerAt(hour) * (hour - fullHours);
  return Math.round(total);
}

/** Park-level KPIs at a fractional hour. */
export function parkKpisAt(hour) {
  const occupancy = occupancyAt(hour);
  const hourlyFlows = hourlyTrafficProfile();
  const hourIndex = clampRange(Math.round(hour), 0, 23);

  const chargersInUse = CHARGING_STATIONS.reduce(
    (sum, station) => sum + Math.round(station.count * chargerUtilizationAt(station.id, hour)),
    0,
  );

  const meetingsInUse = Math.round(
    gaussian(hour, 10.5, 1.5) * 18 +
      gaussian(hour, 15.5, 1.6) * 14 +
      (hour > 9 && hour < 18 ? 3 : 0),
  );

  return {
    occupancy: occupancy,
    occupancyRate: occupancy / PARK_STATS.staff,
    trafficToday: cumulativeTrafficAt(hour),
    trafficNow: Math.round(hourlyFlows[hourIndex] / 2),
    powerKw: parkPowerAt(hour),
    energyKwh: energyToDateAt(hour),
    co2Kg: Math.round(energyToDateAt(hour) * 0.581),
    chargerInUse: Math.min(PARK_STATS.chargers, chargersInUse),
    chargerTotal: PARK_STATS.chargers,
    meetingInUse: clampRange(meetingsInUse, 0, PARK_STATS.meetingRooms),
    alarmsActive: activeAlarmsAt(hour).length,
    avgTemp: 25.4 + Math.sin(((hour - 6) / 24) * Math.PI * 2) * 3.6,
    avgHumidity: 68 - Math.sin(((hour - 6) / 24) * Math.PI * 2) * 9,
    pm25: Math.round(18 + gaussian(hour, 9, 2.5) * 12 + hashNoise(Math.floor(hour) + 3) * 4),
  };
}

const KPI_JITTER_SEEDS = {
  occupancy: 11,
  trafficToday: 23,
  powerKw: 37,
  energyKwh: 41,
  chargerInUse: 53,
};

function jitterFactor(seed, hour, amplitude) {
  return 1 + (hashNoise(seed + Math.floor(hour) * 1.73) - 0.5) * 2 * amplitude;
}

/** Park KPIs with small deterministic jitter. */
export function liveParkKpisAt(hour) {
  const base = parkKpisAt(hour);
  const occupancyJitter = jitterFactor(KPI_JITTER_SEEDS.occupancy, hour, 0.04);
  const trafficJitter = jitterFactor(KPI_JITTER_SEEDS.trafficToday, hour, 0.06);
  const powerJitter = jitterFactor(KPI_JITTER_SEEDS.powerKw, hour, 0.05);
  const energyJitter = jitterFactor(KPI_JITTER_SEEDS.energyKwh, hour, 0.035);
  const chargerJitter = jitterFactor(KPI_JITTER_SEEDS.chargerInUse, hour, 0.07);
  return {
    ...base,
    occupancy: Math.round(base.occupancy * occupancyJitter),
    occupancyRate: base.occupancyRate * occupancyJitter,
    trafficToday: Math.round(base.trafficToday * trafficJitter),
    powerKw: Math.round(base.powerKw * powerJitter),
    energyKwh: Math.round(base.energyKwh * energyJitter),
    co2Kg: Math.round(base.co2Kg * energyJitter),
    chargerInUse: Math.round(base.chargerInUse * chargerJitter),
  };
}

const GATE_TRAFFIC_SHARE = {
  "gate-east": 0.42,
  "gate-b9-1f": 0.21,
  "gate-b7-1f": 0.13,
  "gate-b1-1f": 0.1,
  "gate-b4-1f": 0.08,
  "gate-b6-1f": 0.06,
};

export function gateTrafficAt(hour) {
  return ENTRANCES.map((gate) => {
    const share = GATE_TRAFFIC_SHARE[gate.id] ?? 1 / ENTRANCES.length;
    const trend = hourlyTrafficProfile(share);

    const inbound = trend.reduce((sum, flow, h) => sum + (h <= hour ? flow * 0.62 : 0), 0);

    const outbound = trend.reduce((sum, flow, h) => sum + (h <= hour ? flow * 0.38 : 0), 0);

    let peakHour = 0;
    let peakFlow = -1;

    trend.forEach((flow, h) => {
      if (flow > peakFlow) {
        peakFlow = flow;
        peakHour = h;
      }
    });

    return {
      id: gate.id,
      name: gate.name,
      inbound: Math.round(inbound),
      outbound: Math.round(outbound),
      total: Math.round(inbound + outbound),
      peakHour: peakHour,
      trend: trend,
    };
  }).sort((gateA, gateB) => gateB.total - gateA.total);
}

export function garageStatusAt(hour) {
  return GARAGES.map((lot, index) => {
    const capacity = lot.external ? 180 : 220;
    const activity = smoothstep(7.2, 10, hour) * (1 - smoothstep(18.5, 21.5, hour) * 0.82);
    const occupancy = Math.round(
      capacity * clampRange(activity * (0.72 + hashNoise(index + 11) * 0.3) + 0.05, 0, 1),
    );
    return {
      id: lot.id,
      name: lot.name,
      external: lot.external,
      occupancy: occupancy,
      capacity: capacity,
      inbound: Math.round(gaussian(hour, 8.9, 0.9) * (lot.external ? 46 : 62)),
    };
  });
}

const BUILDING_LOAD_SHARE = {
  b1: 0.05,
  b2: 0.05,
  b3: 0.05,
  b4: 0.07,
  b5: 0.07,
  b6: 0.09,
  b7: 0.16,
  b8: 0.06,
  b9: 0.2,
  b10a: 0.07,
  b10b: 0.05,
  b10c: 0.07,
};

/** Simulated per-building states at a fractional hour. */
export function buildingStatesAt(hour) {
  const parkPowerKw = parkPowerAt(hour);
  const parkOccupancy = occupancyAt(hour);
  return BUILDINGS.map((spec, index) => {
    const share = BUILDING_LOAD_SHARE[spec.id] ?? 0.05;
    const baseLoad = spec.height > 60 ? 0.42 : 0.18;
    const workFactor = smoothstep(7.2, 9.6, hour) * (1 - smoothstep(18.2, 21.2, hour));
    const powerKw = parkPowerKw * share * (baseLoad + (1 - baseLoad) * workFactor);
    const people = Math.round(parkOccupancy * (share / 0.3) * (0.6 + hashNoise(index + 5) * 0.5));
    const alarms = buildingAlarmCountAt(spec.id, hour);

    const temp =
      24.2 + Math.sin(((hour - 5) / 24) * Math.PI * 2) * 2.4 + hashNoise(index + 31) * 1.6;

    const status =
      alarms >= 2 ? "alarm" : alarms >= 1 ? "warning" : hour < 6 ? "offline" : "online";
    return {
      id: spec.id,
      name: spec.name,
      kind: spec.kind,
      people: people,
      occupancyRate: clampRange(people / Math.max(1, PARK_STATS.staff * share * 3.4), 0, 1),
      powerKw: Math.round(powerKw),
      energyKwh: Math.round((powerKw * hour) / 1),
      temp: temp,
      humidity: 62 + hashNoise(index + 17) * 12 - workFactor * 6,
      co2: Math.round(520 + people * 0.42),
      alarms: alarms,
      status: status,
    };
  });
}

function buildingAlarmCountAt(buildingId, hour) {
  const roll = hashNoise(buildingId.charCodeAt(1) * 13 + Math.floor(hour) * 7);
  return roll > 0.94 ? 2 : roll > 0.78 ? 1 : 0;
}

function chargerUtilizationAt(stationId, hour) {
  const bias = hashNoise(stationId.charCodeAt(3) * 3.7 + 1.3);
  const activity = smoothstep(7, 9.8, hour) * (1 - smoothstep(17.5, 20.5, hour) * 0.75);
  return clampRange(activity * (0.55 + bias * 0.55) + 0.04, 0.03, 1);
}

export function chargingStationsAt(hour) {
  return CHARGING_STATIONS.map((station) => {
    const utilization = chargerUtilizationAt(station.id, hour);
    const inUse = Math.round(station.count * utilization);
    return {
      id: station.id,
      name: station.name,
      kind: station.kind,
      total: station.count,
      inUse: inUse,
      fast: station.fast ?? 0,
      powerKw: Math.round(inUse * (station.fast ? 60 : 7) * 0.82),
      faults: hashNoise(station.id.charCodeAt(3) + Math.floor(hour)) > 0.96 ? 1 : 0,
    };
  });
}

export function eventsUntil(hour) {
  return PARK_EVENTS.filter((event) => event.hour <= hour).sort(
    (eventA, eventB) => eventB.hour - eventA.hour,
  );
}

function activeAlarmsAt(hour) {
  return PARK_EVENTS.filter((event) => event.hour <= hour && event.level === "alarm");
}

/** Simulated building-9 elevator states and controlled-lift windows. */
export function elevatorStatesAt(hour) {
  return B9_ELEVATORS.map((elevator, index) => {
    const phase = (hour * 1.7 + index * 0.9) % 2;
    const goingUp = phase < 1;
    const progress = goingUp ? phase : 2 - phase;
    const topFloor = 21;
    const floor = Math.max(
      1,
      Math.round(1 + progress * (topFloor - 1) * (0.35 + hashNoise(index + 2) * 0.6)),
    );
    const direction = progress < 0.06 || progress > 0.94 ? "idle" : goingUp ? "up" : "down";

    const controlWindow = ELEVATOR_CONTROL_WINDOWS.find(
      (slot) => hour >= slot.start && hour <= slot.end,
    );

    const isEvening = controlWindow?.evening ?? false;
    return {
      id: elevator.id,
      label: elevator.label,
      floor: Math.min(topFloor, floor),
      direction: direction,
      load: Math.round(0.2 + hashNoise(index + 40) * 0.75 * (controlWindow ? 1 : 0.55)),
      stops: [...(isEvening ? elevator.eveningStops : elevator.stops)],
      controlled: !!controlWindow,
      windowLabel: controlWindow?.label ?? "非控梯时段",
    };
  });
}

export function environmentMetricsAt(hour) {
  const park = parkKpisAt(hour);
  return [
    {
      label: "园区均温",
      value: park.avgTemp,
      unit: "°C",
      status: park.avgTemp > 30 || park.avgTemp < 12 ? "warn" : "good",
      hint: "来自 12 栋建筑 36 个温湿度传感器均值",
    },
    {
      label: "相对湿度",
      value: park.avgHumidity,
      unit: "%",
      status: park.avgHumidity > 85 ? "warn" : "good",
      hint: "沿海园区，湿度常年偏高",
    },
    {
      label: "PM2.5",
      value: park.pm25,
      unit: "μg/m³",
      status: park.pm25 > 45 ? "bad" : park.pm25 > 30 ? "warn" : "good",
      hint: "国家一级标准限值 35 μg/m³",
    },
    {
      label: "CO₂ 均值",
      value: 620,
      unit: "ppm",
      status: "good",
      hint: "新风系统按 800 ppm 阈值自动加大风量",
    },
    {
      label: "噪声",
      value: Math.round(48 + gaussian(hour, 8.9, 1.1) * 12),
      unit: "dB(A)",
      status: "good",
      hint: "中央绿地监测点，昼间限值 60 dB(A)",
    },
    {
      label: "光伏出力",
      value: Math.round(
        Math.max(0, Math.sin(((hour - 6) / 13) * Math.PI)) *
          186 *
          (1 - gaussian(hour, 14, 2) * 0.25),
      ),
      unit: "kW",
      status: "good",
      hint: "9 号楼屋顶 + 车棚光伏，装机 240 kWp",
    },
  ];
}

export function avgBuildingPowerAt(hour) {
  const buildings = buildingStatesAt(hour);
  return (
    buildings.reduce((sum, building) => sum + building.powerKw, 0) / Math.max(buildings.length, 1)
  );
}

export function needsAttention(building) {
  return building.alarms > 0 || building.status === "alarm" || building.status === "warning";
}

export function buildingStatesWithOverrides(hour, overrides) {
  return buildingStatesAt(hour).map((building) => applyOverride(building, overrides[building.id]));
}
