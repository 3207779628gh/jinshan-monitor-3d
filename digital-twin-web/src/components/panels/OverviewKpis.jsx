import { KpiCard } from "./widgets";
import { PARK_STATS, liveParkKpisAt, parkKpisAt } from "../../sim/simulation";
import { useTwinStore } from "../../store/useTwinStore";

export function OverviewKpis() {
  const hour = useTwinStore((state) => state.hour);

  const kpis = parkKpisAt(hour);
  const yesterdayKpis = liveParkKpisAt(hour);
  const occupancyTrend =
    (kpis.occupancy - yesterdayKpis.occupancy) / Math.max(1, yesterdayKpis.occupancy);
  const powerTrend = (kpis.powerKw - yesterdayKpis.powerKw) / Math.max(1, yesterdayKpis.powerKw);
  const trafficTrend =
    (kpis.trafficToday - yesterdayKpis.trafficToday) / Math.max(1, yesterdayKpis.trafficToday);
  return (
    <section aria-label="核心指标">
      <div className="dt-kpi-grid">
        <KpiCard
          label="在园人数"
          value={kpis.occupancy.toLocaleString("zh-CN")}
          unit="人"
          trend={occupancyTrend}
          hint={`占编 ${(kpis.occupancyRate * 100).toFixed(
            0,
          )}% / ${PARK_STATS.staff.toLocaleString("zh-CN")}`}
          progress={kpis.occupancyRate * 100}
        />
        <KpiCard
          label="今日通行"
          value={kpis.trafficToday.toLocaleString("zh-CN")}
          unit="人次"
          trend={trafficTrend}
          hint={`当前 ${kpis.trafficNow} 人/时`}
        />
        <KpiCard
          label="实时功率"
          value={kpis.powerKw.toLocaleString("zh-CN")}
          unit="kW"
          trend={powerTrend}
          trendInvert
          hint={`累计 ${kpis.energyKwh.toLocaleString("zh-CN")} kWh`}
        />
        <KpiCard
          label="告警"
          value={String(kpis.alarmsActive)}
          unit="条"
          alarm={kpis.alarmsActive > 0}
          hint={`充电桩 ${kpis.chargerInUse}/${kpis.chargerTotal}`}
        />
      </div>
      <p className="dt-kpi-note">涨跌为同比昨日同一时刻</p>
    </section>
  );
}
