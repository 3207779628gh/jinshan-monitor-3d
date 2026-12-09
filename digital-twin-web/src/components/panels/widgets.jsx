import * as React from "react";
import { Icon } from "../ui/Icon";

export function SectionLabel({ en, title, action }) {
  const label = (
    <div className="dt-label">
      <span className="dt-label-en">{en}</span>
      {title && <span className="dt-label-zh">{title}</span>}
    </div>
  );
  return action ? (
    <div className="dt-head-row">
      {label}
      {action}
    </div>
  ) : (
    label
  );
}

function TrendBadge({ value, invert = false }) {
  const isUp = value > 0;
  const isGood = invert ? !isUp : isUp;
  return (
    <span className={`dt-trend dt-trend--${isGood ? "good" : "bad"}`}>
      <Icon name={isUp ? "arrow_up_s" : "arrow_down_s"} className="dt-inline-icon" />
      {Math.abs(value * 100).toFixed(1)}%
    </span>
  );
}

export function KpiCard({ label, value, unit, hint, alarm = false, trend, trendInvert, progress }) {
  return (
    <div className="dt-kpi-card">
      <span className="dt-kpi-card-label">
        {alarm && <Icon name="bell" className="dt-inline-icon dt-icon-alarm" />}
        {label}
      </span>
      <span className={`dt-kpi-card-value${alarm ? " is-alarm" : ""}`}>
        {value}
        {unit && <span className="dt-kpi-card-unit">{unit}</span>}
      </span>
      <span className="dt-kpi-card-foot">
        {trend !== undefined && <TrendBadge value={trend} invert={trendInvert} />}
        {hint && <span className="dt-kpi-hint">{hint}</span>}
      </span>
      {progress !== undefined && (
        <div className="kd-progress dt-progress">
          {
            <div className="kd-progress-bar">
              {
                <div className="kd-progress-bar__outer">
                  {
                    <div
                      className="kd-progress-bar__inner"
                      style={{
                        width: `${Math.round(progress)}%`,
                      }}
                    />
                  }
                </div>
              }
            </div>
          }
        </div>
      )}
    </div>
  );
}

export function Sparkline({ data, width = 92, height = 24, chart = false }) {
  if (data.length < 2) {
    return <span className="dt-hero-sub">—</span>;
  }
  const maxValue = Math.max(...data, 1);

  const points = data
    .map((value, i) => [
      (i / (data.length - 1)) * width,
      height - 2 - (value / maxValue) * (height - 4),
    ])
    .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");

  return (
    <svg
      className="dt-spark"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <polygon
        className={`dt-spark-area${chart ? " dt-spark-area--chart" : ""}`}
        points={`0,${height} ${points} ${width},${height}`}
      />
      <polyline
        className={`dt-spark-line${chart ? " dt-spark-line--chart" : ""}`}
        points={points}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function RankBar({ label, value, unit, pct, warn = false, onClick }) {
  return (
    <button type="button" className="dt-rank" title={label} onClick={onClick}>
      <span className="dt-rank-name">{label}</span>
      <span className="dt-rank-track">
        {
          <span
            className={`dt-rank-fill${warn ? " dt-rank-fill--warn" : ""}`}
            style={{
              width: `${Math.max(0, Math.min(100, pct))}%`,
            }}
          />
        }
      </span>
      <span className="dt-rank-value">
        {value}
        {unit && <span className="dt-row-unit">{unit}</span>}
      </span>
    </button>
  );
}

export function UsageBar({ label, value, total, unit, warn = false }) {
  const pct = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <div className="dt-bar">
      <div className="dt-bar-head">
        <span className="dt-bar-name">{label}</span>
        <span className="dt-bar-tail">
          <b>{value}</b>
          {" / "}
          {total} {unit}
        </span>
      </div>
      <div className={`kd-progress dt-progress${warn ? " dt-progress--warn" : ""}`}>
        {
          <div className="kd-progress-bar">
            {
              <div className="kd-progress-bar__outer">
                {
                  <div
                    className="kd-progress-bar__inner"
                    style={{
                      width: `${pct}%`,
                    }}
                  />
                }
              </div>
            }
          </div>
        }
      </div>
    </div>
  );
}

export function DonutChart({ slices, centerLabel, centerValue }) {
  const circumference = 2 * Math.PI * 46;

  const total = slices.reduce((sum, slice) => sum + slice.value, 0) || 1;

  let offset = 0;
  return (
    <div className="dt-donut">
      <div className="dt-donut-wrap">
        <svg className="dt-donut-svg" viewBox="0 0 108 108" aria-hidden="true">
          <circle
            cx="54"
            cy="54"
            r={46}
            fill="none"
            stroke="var(--kd-color-line-regular)"
            strokeWidth="12"
          />
          {slices.map((slice, i) => {
            const segLength = (slice.value / total) * circumference;
            const dashOffset = -offset;
            offset += segLength;

            return (
              <circle
                key={slice.label}
                className={`dt-donut-seg dt-chart-${i + 1}s`}
                cx="54"
                cy="54"
                r={46}
                strokeDasharray={`${segLength.toFixed(1)} ${(circumference - segLength).toFixed(1)}`}
                strokeDashoffset={dashOffset.toFixed(1)}
                transform="rotate(-90 54 54)"
              >
                {slice.label}
              </circle>
            );
          })}
        </svg>
        <div className="dt-donut-center">
          <span className="dt-donut-total">{centerValue}</span>
          <span className="dt-donut-cap">{centerLabel}</span>
        </div>
      </div>
      <ul className="dt-legend">
        {slices.map((slice, i) => (
          <li key={slice.label} className="dt-legend-item">
            <span className={`dt-legend-swatch dt-chart-${i + 1}`} />
            <span className="dt-legend-name">{slice.label}</span>
            <span className="dt-legend-pct">{Math.round((slice.value / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ListRow({
  icon,
  primary,
  secondary,
  value,
  unit,
  status,
  active,
  onClick,
  action,
}) {
  const row = (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`dt-row${active ? " is-active" : ""}`}
      title={primary}
    >
      {icon && <Icon name={icon} className="dt-row-icon" />}
      <span className="dt-row-main">
        <span className="dt-row-label">{primary}</span>
        {secondary && <span className="dt-row-sub">{secondary}</span>}
      </span>
      {value !== undefined && (
        <span className="dt-row-value">
          {value}
          {unit && <span className="dt-row-unit">{unit}</span>}
        </span>
      )}
      {status && <span className={`dt-dot dt-dot--${status}`} />}
    </button>
  );
  return action ? (
    <div className="dt-row-wrap">
      {row}
      {action}
    </div>
  ) : (
    row
  );
}

export function HintText({ text }) {
  return <p className="dt-slider-hint">{text}</p>;
}

export function HeroStat({ spark, children }) {
  return (
    <div className="dt-hero">
      {spark}
      <div className="dt-hero-main">{children}</div>
    </div>
  );
}

export function HeroValue({ value, unit }) {
  return (
    <span className="dt-hero-value">
      {value}
      {unit && <span className="dt-hero-unit">{unit}</span>}
    </span>
  );
}

export function HeroSub({ text }) {
  return <span className="dt-hero-sub">{text}</span>;
}

export function MiniKpi({ value, tone, label }) {
  return (
    <div className="dt-kpi-mini">
      <span className={`dt-kpi-mini-value is-${tone}`}>{value}</span>
      <span className="dt-kpi-mini-label">
        <span className={`dt-dot dt-dot--${tone}`} />
        {label}
      </span>
    </div>
  );
}

export function EnvCard({ label, value, unit, hint }) {
  return (
    <div className="dt-env-card" title={hint}>
      <span className="dt-env-label">{label}</span>
      <span className="dt-env-value">
        {value}
        {unit && <span className="dt-env-unit">{unit}</span>}
      </span>
    </div>
  );
}

export function AdviceCard({ title, text }) {
  return (
    <div className="dt-advice">
      <p className="dt-advice-key">{title}</p>
      <p className="dt-advice-text">{text}</p>
    </div>
  );
}

export function TechList({ items }) {
  return (
    <ul className="dt-tech">
      {items.map((item) => (
        <li key={item.name} className="dt-tech-item">
          <Icon name="bulb_24" className="dt-inline-icon dt-icon-accent" />
          <span className="dt-tech-text">
            <span className="dt-tech-name">{item.name}</span>
            <span className="dt-tech-desc">{item.desc}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function SwitchRow({ icon, primary, secondary, on, onToggle }) {
  return (
    <label className="dt-switch-row">
      {icon && <Icon name={icon} className="dt-row-icon" />}
      <span className="dt-row-main">
        <span className="dt-row-label">{primary}</span>
        {secondary && <span className="dt-row-sub">{secondary}</span>}
      </span>
      <span className={`kd-switch${on ? " is-checked" : ""}`}>
        <input type="checkbox" className="kd-switch-original" checked={on} onChange={onToggle} />
        <span className="kd-switch-handle" />
      </span>
    </label>
  );
}

export function PresetButton({ text, active = false, title, onClick }) {
  return (
    <button
      type="button"
      className={`dt-preset${active ? " is-active" : ""}`}
      title={title}
      aria-pressed={active}
      onClick={onClick}
    >
      {text}
    </button>
  );
}

/** Pointer- and keyboard-driven slider. */
export function LabeledSlider({
  name,
  icon,
  display,
  min,
  max,
  value,
  text,
  disabled = false,
  onChange,
}) {
  const runwayRef = React.useRef(null);
  const draggingRef = React.useRef(false);
  const onChangeRef = React.useRef(onChange);
  onChangeRef.current = onChange;
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  React.useEffect(() => {
    const updateFromClientX = (clientX) => {
      const runway = runwayRef.current;
      if (!runway) {
        return;
      }
      const rect = runway.getBoundingClientRect();
      if (rect.width <= 0) {
        return;
      }
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      onChangeRef.current(min + ratio * (max - min));
    };

    const onPointerMove = (pointerEvent) => {
      if (draggingRef.current) {
        updateFromClientX(pointerEvent.clientX);
      }
    };

    const onPointerUp = () => {
      draggingRef.current = false;
      document.body.style.cursor = "";
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [min, max]);
  const step = (max - min) / 20;
  return (
    <div className={`dt-slider${disabled ? " is-disabled" : ""}`}>
      <div className="dt-slider-head">
        <span className="dt-slider-name">
          {icon && <Icon name={icon} className="dt-inline-icon dt-icon-muted" />}
          {name}
        </span>
        <span className="dt-slider-value">{display}</span>
      </div>
      <div
        className="kd-slider"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={name}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number(value.toFixed(4))}
        aria-valuetext={text}
        aria-disabled={disabled}
        onPointerDown={(pointerEvent) => {
          if (disabled) {
            return;
          }
          draggingRef.current = true;
          document.body.style.cursor = "grabbing";
          const rect = runwayRef.current?.getBoundingClientRect();
          if (!rect || rect.width <= 0) {
            return;
          }
          const ratio = Math.max(0, Math.min(1, (pointerEvent.clientX - rect.left) / rect.width));
          onChange(min + ratio * (max - min));
        }}
        onKeyDown={(keyEvent) => {
          if (!disabled) {
            if (keyEvent.key === "ArrowLeft" || keyEvent.key === "ArrowDown") {
              onChange(Math.max(min, value - step));
            } else if (keyEvent.key === "ArrowRight" || keyEvent.key === "ArrowUp") {
              onChange(Math.min(max, value + step));
            } else if (keyEvent.key === "Home") {
              onChange(min);
            } else if (keyEvent.key === "End") {
              onChange(max);
            } else {
              return;
            }
            keyEvent.preventDefault();
          }
        }}
      >
        {
          <div className="kd-slider-wrapper">
            {
              <div className="kd-slider-runway" ref={runwayRef}>
                <div
                  className="kd-slider-bar"
                  style={{
                    width: `${pct.toFixed(2)}%`,
                  }}
                />
                <div
                  className="kd-slider-button-wrapper"
                  style={{
                    left: `${pct.toFixed(2)}%`,
                  }}
                >
                  {
                    <button
                      type="button"
                      className="kd-slider-button"
                      tabIndex={-1}
                      aria-hidden="true"
                    />
                  }
                </div>
              </div>
            }
          </div>
        }
      </div>
    </div>
  );
}

export function AxisSelector({ axes, value, onChange }) {
  return (
    <div className="dt-axis" role="group" aria-label="剖切轴">
      {axes.map((axis) => (
        <button
          key={axis.id}
          type="button"
          className="dt-axis-btn"
          aria-pressed={value === axis.id}
          onClick={() => onChange(axis.id)}
        >
          {axis.label}
        </button>
      ))}
    </div>
  );
}
