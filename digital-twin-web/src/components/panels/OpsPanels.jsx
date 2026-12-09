import { AiOpsQuickButton } from "../aiops/AiOpsButtons";
import {
  AdviceCard,
  DonutChart,
  EnvCard,
  HeroStat,
  HeroSub,
  HeroValue,
  HintText,
  ListRow,
  MiniKpi,
  RankBar,
  SectionLabel,
  Sparkline,
  UsageBar,
} from "./widgets";
import { BUILDINGS } from "../../data/buildings";
import {
  PARK_STATS,
  chargingStationsAt,
  cumulativeTrafficAt,
  elevatorStatesAt,
  environmentMetricsAt,
  garageStatusAt,
  gateTrafficAt,
  hourlyPowerSeries,
  hourlyTrafficProfile,
} from "../../sim/simulation";
import { useBuildingStates } from "../../store/aiOpsHooks";
import { useTwinStore } from "../../store/useTwinStore";

const getBuildingDisplayName = (buildingId) =>
  BUILDINGS.find((building) => building.id === buildingId)?.name ?? buildingId;

function toRowStatus(status) {
  return status === "alarm"
    ? "alarm"
    : status === "warning"
      ? "warning"
      : status === "offline"
        ? "offline"
        : "online";
}

const STATUS_SEVERITY = {
  alarm: 3,
  warning: 2,
  offline: 1,
  online: 0,
};

function compareByRisk(a, b) {
  return STATUS_SEVERITY[b.status] - STATUS_SEVERITY[a.status] || b.alarms - a.alarms;
}

export function TrafficPanel() {
  const hour = useTwinStore((state) => state.hour);

  const focusBuilding = useTwinStore((state) => state.focusBuilding);

  const selectedBuildingId = useTwinStore((state) => state.selectedBuildingId);

  const buildingStats = useBuildingStates(hour);
  const gates = gateTrafficAt(hour);
  const parkingLots = garageStatusAt(hour);
  const elevators = elevatorStatesAt(hour);
  const passSpark = hourlyTrafficProfile();

  const maxGateTotal = Math.max(...gates.map((state) => state.total), 1);

  return (
    <>
      <SectionLabel en="ACCESS GATE" title="门禁闸机" />
      <HeroStat spark={<Sparkline data={passSpark} width={92} height={24} />}>
        <HeroSub text="今日累计通行" />
        <HeroValue value={cumulativeTrafficAt(hour).toLocaleString("zh-CN")} unit="人次" />
      </HeroStat>
      {gates.length === 0 ? (
        <HintText text="暂无闸机数据" />
      ) : (
        gates.map((gate) => (
          <RankBar
            key={gate.id}
            label={gate.name}
            value={gate.total.toLocaleString("zh-CN")}
            unit="人次"
            pct={Math.round((gate.total / maxGateTotal) * 100)}
            warn={gate.total > maxGateTotal * 0.8}
          >
            {gate.id}
          </RankBar>
        ))
      )}
      <SectionLabel en="PARKING" title="车场占用" />
      {parkingLots.map((lot) => (
        <UsageBar
          key={lot.id}
          label={`${lot.name}${lot.external ? "（对外）" : ""}`}
          value={lot.occupancy}
          total={lot.capacity}
          unit="车位"
          warn={lot.occupancy / lot.capacity > 0.9}
        >
          {lot.id}
        </UsageBar>
      ))}
      <SectionLabel en="ELEVATOR" title="控梯状态" />
      {elevators.map((elevator) => (
        <ListRow
          key={elevator.id}
          icon="cube_24"
          primary={`${elevator.label} · ${elevator.floor}F`}
          secondary={`${elevator.windowLabel} · 停靠 ${elevator.stops.join("/")}F`}
          value={`${Math.round(elevator.load * 100)}`}
          unit="% 载重"
          status={elevator.controlled ? "warning" : "online"}
          onClick={() => {
            const building = BUILDINGS.find((candidate) =>
              candidate.name.includes(elevator.id.replace("el-", "")),
            );

            if (building) {
              focusBuilding(building.id);
            }
          }}
        >
          {elevator.id}
        </ListRow>
      ))}
      <SectionLabel en="SHUTTLE" title="班车 / 接驳" />
      <ListRow
        icon="clock"
        primary="园区接驳班车"
        secondary="每 20 分钟一班 · 往城轨珠海北站"
        value={`${Math.max(1, Math.round(20 - ((hour * 60) % 20)))}`}
        unit="分钟后"
      />
      <ListRow
        icon="people_double_24"
        primary="步行 / 骑行入园"
        secondary="东门与南门共享单车停放点"
        value={String(Math.round(PARK_STATS.staff * 0.06))}
        unit="人"
      />
      <ListRow
        icon="car"
        primary="员工班车预约"
        secondary="晚班 18:30 / 20:30 两班次"
        value="86"
        unit="人"
      />
      <SectionLabel en="BUILDING" title="楼栋在园人数（点击飞入）" />
      {buildingStats
        .slice()
        .sort((a, b) => b.people - a.people)
        .slice(0, 6)
        .map((stat) => (
          <ListRow
            key={stat.id}
            icon="building_24"
            primary={getBuildingDisplayName(stat.id)}
            secondary={`占编 ${(stat.occupancyRate * 100).toFixed(0)}%`}
            value={stat.people.toLocaleString("zh-CN")}
            unit="人"
            status={toRowStatus(stat.status)}
            active={selectedBuildingId === stat.id}
            onClick={() => focusBuilding(stat.id)}
          >
            {stat.id}
          </ListRow>
        ))}
    </>
  );
}

export function EnergyPanel() {
  const hour = useTwinStore((state) => state.hour);

  const focusBuilding = useTwinStore((state) => state.focusBuilding);

  const buildingStats = useBuildingStates(hour);
  const chargers = chargingStationsAt(hour);
  const envReadings = environmentMetricsAt(hour);

  const totalPowerKw = buildingStats.reduce((sum, stat) => sum + stat.powerKw, 0);

  const chargerPowerKw = chargers.reduce((sum, charger) => sum + charger.powerKw, 0);

  const baseShare = 1 - (totalPowerKw > 0 ? Math.min(0.3, chargerPowerKw / totalPowerKw) : 0);

  const energyMix = [
    {
      label: "空调暖通",
      value: totalPowerKw * baseShare * 0.4,
    },
    {
      label: "照明插座",
      value: totalPowerKw * baseShare * 0.24,
    },
    {
      label: "电梯扶梯",
      value: totalPowerKw * baseShare * 0.15,
    },
    {
      label: "充电桩",
      value: chargerPowerKw,
    },
    {
      label: "其他动力",
      value: totalPowerKw * baseShare * 0.21,
    },
  ];

  const maxBuildingPower = Math.max(...buildingStats.map((stat) => stat.powerKw), 1);

  const loadCurve = hourlyPowerSeries();
  const peakLoad = Math.max(...loadCurve, 1);
  const hourIndex = Math.min(23, Math.max(0, Math.round(hour)));
  return (
    <>
      <SectionLabel en="LOAD CURVE" title="全园负荷曲线" />
      <HeroStat spark={<Sparkline data={loadCurve} width={104} height={34} chart />}>
        <HeroValue value={totalPowerKw.toLocaleString("zh-CN")} unit="kW" />
        <HeroSub
          text={`峰值 ${peakLoad.toLocaleString("zh-CN")} kW · 当前 ${(
            (totalPowerKw / peakLoad) *
            100
          ).toFixed(0)}% 峰值`}
        />
      </HeroStat>
      <SectionLabel en="MIX" title="用能构成" />
      <DonutChart
        slices={energyMix}
        centerLabel="kW 实时"
        centerValue={totalPowerKw.toLocaleString("en-US")}
      />
      <SectionLabel en="RANKING" title="楼栋能耗排名（点击飞入）" />
      {buildingStats
        .slice()
        .sort((a, b) => b.powerKw - a.powerKw)
        .slice(0, 7)
        .map((stat) => (
          <RankBar
            key={stat.id}
            label={getBuildingDisplayName(stat.id)}
            value={String(Math.round(stat.powerKw))}
            unit="kW"
            pct={Math.round((stat.powerKw / maxBuildingPower) * 100)}
            warn={stat.powerKw > maxBuildingPower * 0.75}
            onClick={() => focusBuilding(stat.id)}
          >
            {stat.id}
          </RankBar>
        ))}
      <SectionLabel en="CHARGING" title="充电桩负荷" />
      {chargers.map((charger) => (
        <UsageBar
          key={charger.id}
          label={`${charger.name}${charger.faults ? " ⚠ 故障" : ""}`}
          value={charger.inUse}
          total={charger.total}
          unit={`枪 · ${charger.powerKw}kW`}
          warn={!!charger.faults}
        >
          {charger.id}
        </UsageBar>
      ))}
      <SectionLabel en="ENVIRONMENT" title="环境读数" />
      <div className="dt-env-grid">
        {envReadings.map((reading) => (
          <EnvCard
            key={reading.label}
            label={reading.label}
            value={reading.value.toFixed(reading.unit === "°C" ? 1 : 0)}
            unit={reading.unit}
            hint={reading.hint}
          >
            {reading.label}
          </EnvCard>
        ))}
      </div>
      <ListRow
        icon="lightning_24"
        primary="今日减碳"
        value={Math.round(
          buildingStats.reduce((sum, stat) => sum + stat.energyKwh, 0) * 0.581,
        ).toLocaleString("zh-CN")}
        unit="kgCO₂"
      />
      <p className="dt-kpi-note">
        {"负荷曲线采样点 "}
        {hourIndex + 1}/24 · 数据源：园区能源管理平台（模拟）
      </p>
    </>
  );
}

export function SecurityPanel() {
  const hour = useTwinStore((state) => state.hour);

  const focusBuilding = useTwinStore((state) => state.focusBuilding);

  const selectedBuildingId = useTwinStore((state) => state.selectedBuildingId);

  const buildingStats = useBuildingStates(hour);
  const rankedStats = buildingStats.slice().sort(compareByRisk);

  const alarmCount = buildingStats.filter((stat) => stat.status === "alarm").length;

  const warningCount = buildingStats.filter((stat) => stat.status === "warning").length;

  return (
    <>
      <div className="dt-kpi-grid dt-kpi-grid--3">
        <MiniKpi value={String(alarmCount)} tone="alarm" label="告警楼栋" />
        <MiniKpi value={String(warningCount)} tone="warning" label="预警楼栋" />
        <MiniKpi value="148" tone="online" label="在线设备" />
      </div>
      <SectionLabel en="DEVICE" title="子系统在线率" />
      <UsageBar label="视频监控（14 路球机）" value={14} total={14} unit="路" />
      <UsageBar label="门禁闸机（6 组）" value={6} total={6} unit="组" />
      <UsageBar label="消防主机（12 台）" value={11} total={12} unit="台" warn />
      <UsageBar label="充电桩（13 桩）" value={12} total={13} unit="桩" warn />
      <SectionLabel en="RISK" title="楼栋风险排序（行内可 AI 处置）" />
      {rankedStats.slice(0, 6).map((stat) => (
        <ListRow
          key={stat.id}
          icon="building_24"
          primary={getBuildingDisplayName(stat.id)}
          secondary={stat.alarms > 0 ? `${stat.alarms} 条告警未闭环` : "无异常"}
          value={String(stat.alarms)}
          unit="条"
          status={toRowStatus(stat.status)}
          active={selectedBuildingId === stat.id}
          onClick={() => focusBuilding(stat.id)}
          action={
            stat.status === "alarm" || stat.status === "warning" || stat.alarms > 0 ? (
              <AiOpsQuickButton buildingId={stat.id} hour={hour} />
            ) : undefined
          }
        >
          {stat.id}
        </ListRow>
      ))}
      <SectionLabel en="CAMERA" title="重点视频点位" />
      <ListRow
        icon="video_24"
        primary="9 号楼 1F 东闸机球机"
        secondary="人流密度 0.62 人/㎡ · 正常"
        status="online"
      />
      <ListRow
        icon="video_24"
        primary="B1 车库充电区球机"
        secondary="充电区无占位违停"
        status="online"
      />
      <ListRow
        icon="video_24"
        primary="青竹书院大堂球机"
        secondary={hour >= 8 && hour <= 20 ? "检测到遗留物品，待复核" : "夜间低照度增强中"}
        status={hour >= 8 && hour <= 20 ? "warning" : "offline"}
      />
      <AdviceCard
        title="安防处置建议"
        text={
          alarmCount > 0
            ? `当前 ${alarmCount} 栋楼处于告警状态，建议优先核查 ${getBuildingDisplayName(
                rankedStats[0].id,
              )} 的消防与设备回路，并在 3D 场景中点击对应楼栋下钻到楼层。`
            : "全园无告警，安防系统运行正常。可将时间轴拖到 17:00 后观察晚高峰的设备告警演进。"
        }
      />
    </>
  );
}
