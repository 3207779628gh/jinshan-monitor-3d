const AIOPS_DOMAIN_LABELS = {
  security: "安防与设备",
  energy: "能耗能效",
  comfort: "环境舒适",
};

export const MANUAL_BASELINE_MIN = 45;

const ETA_TIME_COMPRESSION = 20;

export const COMFORT_LIMITS = {
  temp: 27,
  co2: 1100,
};

const clampValue = (value, min, max) => Math.min(max, Math.max(min, value));

const BUILDING_POWER_SHARE = {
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

const AVG_POWER_SHARE = 0.0875;

function severityFromStatus(building) {
  return building.status === "alarm" ? "高" : building.status === "warning" ? "中" : "低";
}

/** AI-ops: KPI signals with threshold and verdict for one building. */
function buildAiopsSignals(building, parkAvgPowerKw) {
  const powerShare = BUILDING_POWER_SHARE[building.id] ?? 0.05;
  const baselineKw = parkAvgPowerKw * (powerShare / AVG_POWER_SHARE);
  const deviation = baselineKw > 0 ? building.powerKw / baselineKw : 1;
  return [
    {
      label: "未闭环告警",
      value: `${building.alarms} 条`,
      threshold: "0 条",
      verdict: building.alarms >= 2 ? "异常" : building.alarms === 1 ? "关注" : "正常",
    },
    {
      label: "楼内温度",
      value: `${building.temp.toFixed(1)}°C`,
      threshold: `舒适区间 22.0–${COMFORT_LIMITS.temp.toFixed(1)}°C`,
      verdict: building.temp >= 28 ? "异常" : building.temp > COMFORT_LIMITS.temp ? "关注" : "正常",
    },
    {
      label: "CO₂ 浓度",
      value: `${building.co2}ppm`,
      threshold: `${COMFORT_LIMITS.co2}ppm 需通风`,
      verdict: building.co2 >= 1250 ? "异常" : building.co2 > COMFORT_LIMITS.co2 ? "关注" : "正常",
    },
    {
      label: "用能偏离度",
      value: `${(deviation * 100).toFixed(0)}% 基线`,
      threshold: "≤115% 同类基线",
      verdict: deviation >= 1.5 ? "异常" : deviation > 1.15 ? "关注" : "正常",
    },
    {
      label: "在楼占编",
      value: `${(building.occupancyRate * 100).toFixed(0)}%`,
      threshold: "≤85% 承载",
      verdict:
        building.occupancyRate >= 0.95 ? "异常" : building.occupancyRate > 0.85 ? "关注" : "正常",
    },
  ];
}

/** AI-ops: rule-based cause attribution, sorted by confidence. */
function inferCauses(building, parkAvgPowerKw) {
  const causes = [];
  const powerShare = BUILDING_POWER_SHARE[building.id] ?? 0.05;
  const baselineKw = parkAvgPowerKw * (powerShare / AVG_POWER_SHARE);
  const deviation = baselineKw > 0 ? building.powerKw / baselineKw : 1;

  if (building.alarms >= 1) {
    causes.push({
      label: "楼内告警未闭环",
      confidence: building.alarms >= 2 ? 0.92 : 0.84,
      evidence: `${building.alarms} 条告警未闭环（消防烟感 / 设备回路 / 门禁异常）`,
      domain: "security",
    });
  }

  if (building.temp > COMFORT_LIMITS.temp) {
    causes.push({
      label: "空调制冷不足",
      confidence: building.temp >= 28 ? 0.86 : 0.74,
      evidence: `楼内温度 ${building.temp.toFixed(1)}°C 高于舒适上限 ${COMFORT_LIMITS.temp.toFixed(
        1,
      )}°C`,
      domain: "comfort",
    });
  }

  if (building.co2 > COMFORT_LIMITS.co2) {
    causes.push({
      label: "新风换气不足",
      confidence: building.co2 >= 1250 ? 0.88 : 0.78,
      evidence: `CO₂ ${building.co2}ppm 高于 ${COMFORT_LIMITS.co2}ppm，对应在楼 ${building.people} 人`,
      domain: "comfort",
    });
  }

  if (deviation > 1.15) {
    causes.push({
      label: "用能偏离同类基线",
      confidence: deviation >= 1.5 ? 0.8 : 0.7,
      evidence: `实时功率 ${building.powerKw}kW，为同类建筑基线的 ${(deviation * 100).toFixed(0)}%`,
      domain: "energy",
    });
  }

  if (building.occupancyRate > 0.85) {
    causes.push({
      label: "人流密度偏高",
      confidence: 0.7,
      evidence: `在楼占编 ${(building.occupancyRate * 100).toFixed(0)}%，高于 85% 承载水位`,
      domain: "comfort",
    });
  }

  if (causes.length === 0) {
    causes.push({
      label: "指标接近阈值",
      confidence: 0.66,
      evidence: `楼内温度 ${building.temp.toFixed(1)}°C、CO₂ ${
        building.co2
      }ppm，均接近阈值，建议提前干预`,
      domain: "comfort",
    });
  }

  return causes.sort((x, y) => y.confidence - x.confidence);
}

/** AI-ops: full diagnosis (causes, candidate plans, reasoning trace); null if nothing to do. */
export function diagnoseBuilding(building, parkAvgPowerKw, now = new Date()) {
  const mode = building.status === "online" ? "preventive" : "reactive";
  const causes = inferCauses(building, parkAvgPowerKw);
  const kind = building.alarms >= 1 ? "security" : causes[0].domain;
  if (mode === "preventive" && causes[0].confidence < 0.68) {
    return null;
  }
  const candidates = generatePlanCandidates(building, kind);

  const convergingPlans = candidates.filter(
    (plan) => predictPlanEffect(building, plan).statusTo === "online",
  );

  const bestPlan = (convergingPlans.length ? convergingPlans : candidates)
    .slice()
    .sort((planA, planB) => planB.score - planA.score)[0];

  for (const plan of candidates) {
    plan.recommended = plan.id === bestPlan.id;
  }
  const signals = buildAiopsSignals(building, parkAvgPowerKw);

  const forecast =
    mode === "preventive" && building.people > 0
      ? `按当前人流增速与负荷曲线，预计 ${Math.max(
          1,
          Math.round((COMFORT_LIMITS.co2 - building.co2) / 120) || 2,
        )} 小时后 CO₂ 触及 ${COMFORT_LIMITS.co2}ppm 需通风阈值`
      : undefined;

  const reasoning = [
    `采集 ${building.name} 运行指标：在楼 ${building.people} 人 · 实时功率 ${
      building.powerKw
    }kW · 温度 ${building.temp.toFixed(1)}°C · CO₂ ${building.co2}ppm · 未闭环告警 ${
      building.alarms
    } 条`,
    `特征归因：${causes
      .map((cause) => `${cause.label}(置信 ${(cause.confidence * 100).toFixed(0)}%)`)
      .join("、")}`,
    `影响面评估：${building.kind} · 在楼 ${building.people} 人 · 今日能耗 ${building.energyKwh}kWh${
      building.alarms > 0 ? "；存在未闭环告警，优先止血" : "；无未闭环告警"
    }`,
    `方案生成：基于「${AIOPS_DOMAIN_LABELS[kind]}」主因生成 ${candidates.length} 个候选编排，按效果/风险/耗时/影响面四维加权评分`,
    `决策推荐：${bestPlan.name}（评分 ${bestPlan.score}）—— ${bestPlan.reason}；已校验收敛目标（告警归零 · 温度 ≤${COMFORT_LIMITS.temp}°C · CO₂ ≤${COMFORT_LIMITS.co2}ppm）`,
  ];

  if (forecast) {
    reasoning.push(`趋势预测：${forecast}`);
  }

  return {
    buildingId: building.id,
    mode: mode,
    kind: kind,
    kindLabel: AIOPS_DOMAIN_LABELS[kind],
    severity: mode === "preventive" ? "低" : severityFromStatus(building),
    summary:
      mode === "preventive"
        ? `${building.name} 当前无告警，但${causes[0].evidence}，建议提前优化以避免转为告警。`
        : `${building.name} 判定为「${AIOPS_DOMAIN_LABELS[kind]}」问题（${severityFromStatus(building)}风险）：${
            causes[0].evidence
          }；建议以「${bestPlan.name}」处置。`,
    signals: signals,
    causes: causes,
    candidates: candidates,
    recommendedId: bestPlan.id,
    confidence:
      Math.round(
        clampValue(
          0.72 +
            (causes.reduce((sum, cause) => sum + cause.confidence, 0) /
              Math.max(causes.length, 1)) *
              0.24,
          0.72,
          0.97,
        ) * 100,
      ) / 100,
    reasoning: reasoning,
    blastRadius: `${building.kind} · 在楼 ${building.people} 人 · 今日能耗 ${building.energyKwh}kWh`,
    forecast: forecast,
    generatedAt: now.getTime(),
  };
}

/** Weighted plan score 0–100 from effect / risk / ETA / blast radius. */
function scorePlan(input) {
  const effectScore = clampValue(input.effect / Math.max(input.need, 1), 0, 1.25) / 1.25;
  const riskScore = input.risk === "低" ? 1 : input.risk === "中" ? 0.72 : 0.42;
  const speedScore = clampValue(1 - (input.etaMin - 8) / 40, 0.4, 1);
  const blastScore = clampValue(1 - input.blast * 0.18, 0.4, 1);
  return Math.round(
    (effectScore * 0.46 + riskScore * 0.26 + speedScore * 0.14 + blastScore * 0.14) * 100,
  );
}

/** Builds and scores the candidate plans for a problem domain. */
function generatePlanCandidates(building, kind) {
  const scalePower = (ratio) => Math.round(building.powerKw * ratio);

  const plans = [];

  const closeAlarm = {
    id: "close-alarm",
    title: "告警清点与闭环",
    detail: "逐条复核消防烟感 / 设备回路 / 门禁告警，确认无真实火情后联动物业闭环并归档",
    alarmCut: 1,
    powerCut: 0,
    tempDelta: 0,
    co2Delta: 0,
    risk: "低",
    etaMin: 14,
  };

  const isolateLoop = {
    id: "isolate",
    title: "异常回路隔离与重建",
    detail: "隔离抖动回路并切换备路，更换告警备件后灰度回挂；同步校核 UPS 与消防联动链路",
    alarmCut: 1,
    powerCut: 0,
    tempDelta: -0.6,
    co2Delta: 0,
    risk: "中",
    etaMin: 34,
  };

  const selfCheck = {
    id: "self-check",
    title: "消防与设备自检",
    detail: "触发一次全楼消防自检与设备心跳校验，消除误报源并把结果回写台账",
    alarmCut: 1,
    powerCut: 0,
    tempDelta: -0.4,
    co2Delta: 0,
    risk: "低",
    etaMin: 22,
  };

  const hvacTune = {
    id: "hvac-tune",
    title: "空调群控寻优",
    detail: "按回风温度与室外湿球温度整定冷机出水与末端阀位，在舒适区间内降低无效制冷",
    alarmCut: 0,
    powerCut: scalePower(0.14),
    tempDelta: 0.3,
    co2Delta: 0,
    risk: "低",
    etaMin: 18,
  };

  const loadShave = {
    id: "load-shave",
    title: "分时负荷调度",
    detail: "把非实时任务（渲染农场、镜像分发、备电充电）迁移至低谷时段，削峰但不降服务",
    alarmCut: 0,
    powerCut: scalePower(0.09),
    tempDelta: 0,
    co2Delta: 0,
    risk: "低",
    etaMin: 26,
  };

  const freshAir = {
    id: "fresh-air",
    title: "新风与温控联动",
    detail: "提升新风机组频率并与空调联调，按 CO₂ 反馈做需求化通风，兼顾换气与能耗",
    alarmCut: 0,
    powerCut: 0,
    tempDelta: -0.8,
    co2Delta: -420,
    risk: "低",
    etaMin: 16,
  };

  const crowdGuide = {
    id: "crowd-guide",
    title: "人流疏导与分区送风",
    detail: "引导密集楼层人员经连廊分流至低密区，并对高密区加送风、低密区降风量",
    alarmCut: 0,
    powerCut: 0,
    tempDelta: -0.4,
    co2Delta: -260,
    risk: "低",
    etaMin: 12,
  };

  if (kind === "security") {
    plans.push(
      {
        id: "security-close",
        name: "告警闭环优先",
        tagline: "先止血、零扰动",
        actions: [closeAlarm, freshAir],
        risk: "低",
        etaMin: 30,
        score: 0,
        recommended: false,
        reason: "分钟级完成告警复核与闭环，对业务零扰动",
        tradeoff: "未消除误报源，同回路浅层告警存在复发可能",
      },
      {
        id: "security-isolate",
        name: "隔离重建",
        tagline: "消除根因",
        actions: [isolateLoop, selfCheck],
        risk: "中",
        etaMin: 56,
        score: 0,
        recommended: false,
        reason: "从回路层消除异常来源，恢复质量最高",
        tradeoff: "需切换备路，隔离期间该回路承载能力临时下降",
      },
      {
        id: "security-combo",
        name: "闭环 + 根因治理组合",
        tagline: "AI 推荐：先闭环后根治",
        actions: [closeAlarm, isolateLoop, selfCheck, freshAir],
        risk: "中",
        etaMin: 86,
        score: 0,
        recommended: false,
        reason: "先闭环告警止血、再隔离重建根治，同时改善新风，复发风险最低",
        tradeoff: "涉及物业与设备两条链路协同，编排窗口最长",
      },
    );
  }

  if (kind === "energy") {
    plans.push(
      {
        id: "energy-hvac",
        name: "空调群控寻优",
        tagline: "低成本能效改善",
        actions: [hvacTune, freshAir],
        risk: "低",
        etaMin: 34,
        score: 0,
        recommended: false,
        reason: "不改业务架构，仅调整冷机与末端参数，风险最低",
        tradeoff: "削峰幅度有限，负荷增长后需再调",
      },
      {
        id: "energy-shave",
        name: "分时负荷调度",
        tagline: "削峰不降服务",
        actions: [loadShave, hvacTune],
        risk: "低",
        etaMin: 44,
        score: 0,
        recommended: false,
        reason: "把非实时任务移出高峰，峰荷下降的同时不影响在楼体验",
        tradeoff: "需业务侧配合确认可迁移任务清单",
      },
      {
        id: "energy-combo",
        name: "能效 + 舒适协同",
        tagline: "AI 推荐：能效与环境同治",
        actions: [hvacTune, loadShave, freshAir],
        risk: "低",
        etaMin: 60,
        score: 0,
        recommended: false,
        reason: "降温与削峰同时进行，避免能效改善被负荷增长抵消",
        tradeoff: "编排涉及能源平台与楼控两条链路",
      },
    );
  }

  if (kind === "comfort") {
    plans.push(
      {
        id: "comfort-fresh",
        name: "新风联动优先",
        tagline: "改善空气品质",
        actions: [freshAir],
        risk: "低",
        etaMin: 16,
        score: 0,
        recommended: false,
        reason: "直接针对 CO₂ 与温度，改动最小、见效最快",
        tradeoff: "新风频率提升会带来少量能耗上升",
      },
      {
        id: "comfort-crowd",
        name: "人流疏导 + 分区送风",
        tagline: "从源头降低负荷",
        actions: [crowdGuide, freshAir],
        risk: "低",
        etaMin: 28,
        score: 0,
        recommended: false,
        reason: "降低高密区人员负载，从源头改善舒适度",
        tradeoff: "依赖现场引导执行，效果受执行力度影响",
      },
      {
        id: "comfort-combo",
        name: "舒适 + 能效组合",
        tagline: "AI 推荐：舒适与能效兼顾",
        actions: [freshAir, crowdGuide, hvacTune],
        risk: "低",
        etaMin: 48,
        score: 0,
        recommended: false,
        reason: "换气、疏导、制冷寻优协同，冷暖与空气品质同时达标",
        tradeoff: "需两条链路协同，编排窗口较长",
      },
    );
  }

  const need = Math.max(
    building.alarms * 1 +
      (building.temp > COMFORT_LIMITS.temp ? 1 : 0) +
      (building.co2 > COMFORT_LIMITS.co2 ? 1 : 0),
    2,
  );
  for (const plan of plans) {
    const effect =
      plan.actions.reduce((sum, action) => sum + action.alarmCut, 0) +
      plan.actions.reduce(
        (sum, action) => sum + (action.co2Delta !== 0 ? 1 : 0) + (action.tempDelta < 0 ? 1 : 0),
        0,
      );
    plan.score = scorePlan({
      effect: effect,
      need: need,
      risk: plan.risk,
      etaMin: plan.etaMin,
      blast: plan.actions.length,
    });
  }

  plans.sort((planA, planB) => planB.score - planA.score);

  return plans;
}

/** Predicts building metrics after executing a plan. */
export function predictPlanEffect(building, plan) {
  const alarmCut = plan.actions.reduce((sum, action) => sum + action.alarmCut, 0);

  const powerCut = plan.actions.reduce((sum, action) => sum + action.powerCut, 0);

  const tempDelta = plan.actions.reduce((sum, action) => sum + action.tempDelta, 0);

  const co2Delta = plan.actions.reduce((sum, action) => sum + action.co2Delta, 0);

  const alarmsTo = Math.max(0, building.alarms - alarmCut);
  const powerTo = Math.max(Math.round(building.powerKw * 0.35), building.powerKw - powerCut);
  const tempTo = Math.round(clampValue(building.temp + tempDelta, 20, 34) * 10) / 10;
  const co2To = Math.max(480, building.co2 + co2Delta);

  const statusTo =
    alarmsTo >= 2 ? "alarm" : alarmsTo >= 1 || tempTo >= 28 || co2To >= 1250 ? "warning" : "online";

  return {
    alarmsFrom: building.alarms,
    alarmsTo: alarmsTo,
    statusFrom: building.status,
    statusTo: statusTo,
    powerFrom: building.powerKw,
    powerTo: powerTo,
    tempFrom: building.temp,
    tempTo: tempTo,
    co2From: building.co2,
    co2To: co2To,
  };
}

/** Maps a step ETA (minutes) to animation duration (ms). */
function etaToStepMs(etaMin) {
  return clampValue(Math.round((etaMin * 60 * 1000) /* 1e3 */ / ETA_TIME_COMPRESSION), 700, 2200);
}

/** Execution step list for a plan (snapshot → actions → verify → review). */
export function buildExecutionSteps(plan) {
  const steps = [
    {
      id: "snapshot",
      label: "采集处置前快照（告警台账、客流、环境读数）",
      ms: 1200,
      kind: "prepare",
    },
  ];

  plan.actions.forEach((action, index) => {
    steps.push({
      id: `act-${action.id}-${index}`,
      label: `下发 ${action.title}`,
      ms: etaToStepMs(action.etaMin),
      kind: "action",
    });
  });

  steps.push({
    id: "adaptive",
    label: "AI 自适应判定",
    ms: 1300,
    kind: "verify",
  });

  steps.push({
    id: "verify",
    label: "灰度校验与还原点确认（偏差 >5% 自动回滚）",
    ms: 1100,
    kind: "verify",
  });

  steps.push({
    id: "review",
    label: "AI 复盘与规则库回写",
    ms: 1100,
    kind: "review",
  });

  return steps;
}

export function describeAdaptiveCheck(plan, effect) {
  return effect.alarmsTo === 0 && effect.alarmsFrom > 0
    ? `实时复核未闭环告警 ${effect.alarmsFrom}→0 条，重点回路均已闭环，判定提前收敛，跳过冗余自检批次，节省现场工时`
    : effect.tempTo <= COMFORT_LIMITS.temp && effect.co2To <= COMFORT_LIMITS.co2
      ? `实时复核温度 ${effect.tempTo.toFixed(1)}°C、CO₂ ${
          effect.co2To
        }ppm，双指标均进入舒适区间，判定收敛`
      : `实时复核温度 ${effect.tempTo.toFixed(1)}°C、CO₂ ${
          effect.co2To
        }ppm，仍在阈值之上，判定按原编排继续执行并保留观察窗口`;
}

export function buildReviewSummary(effect, plan, savedMin) {
  const achieved =
    effect.alarmsTo === 0 &&
    effect.tempTo <= COMFORT_LIMITS.temp &&
    effect.co2To <= COMFORT_LIMITS.co2;
  return `收敛目标（告警 0 条 / 温度 ≤${COMFORT_LIMITS.temp}°C / CO₂ ≤${COMFORT_LIMITS.co2}ppm）${
    achieved ? "已达成" : "部分达成"
  }：告警 ${effect.alarmsFrom}→${effect.alarmsTo} 条，温度 ${effect.tempFrom.toFixed(
    1,
  )}°C→${effect.tempTo.toFixed(1)}°C，CO₂ ${effect.co2From}→${effect.co2To}ppm，功率 ${
    effect.powerFrom
  }→${effect.powerTo}kW；相比人工处置基线（判研+派单 ${MANUAL_BASELINE_MIN} 分钟，本编排预计 ${
    plan.etaMin
  } 分钟）节省约 ${savedMin} 分钟，本次编排特征已回写规则库，用于同类楼栋推荐`;
}

/** Applies an AI-ops override (post-remediation deltas) to a building state. */
export function applyOverride(building, override) {
  return override
    ? {
        ...building,
        status: override.status,
        alarms: override.alarms,
        powerKw: Math.max(0, building.powerKw + override.powerKwDelta),
        temp: Math.round((building.temp + override.tempDelta) * 10) / 10,
        co2: Math.max(480, building.co2 + override.co2Delta),
      }
    : building;
}
