import * as React from "react";
import { Icon } from "../ui/Icon";
import { PARK_EVENTS } from "../../data/events";
import { parkKpisAt } from "../../sim/simulation";
import { useTwinStore } from "../../store/useTwinStore";

const TIMELINE_SPEEDS = [1, 5, 10, 20, 50];

/** Day/night timeline with play, scrub and speed controls. */
export function TimelinePanel() {
  const hour = useTwinStore((state) => state.hour);

  const setHour = useTwinStore((state) => state.setHour);

  const tickHour = useTwinStore((state) => state.tickHour);

  const playing = useTwinStore((state) => state.playing);

  const setPlaying = useTwinStore((state) => state.setPlaying);

  const speed = useTwinStore((state) => state.speed);

  const setSpeed = useTwinStore((state) => state.setSpeed);

  const runwayRef = React.useRef(null);
  const draggingRef = React.useRef(false);
  React.useEffect(() => {
    if (!playing) {
      return;
    }
    const intervalId = window.setInterval(() => tickHour(speed / 240), 250);
    return () => window.clearInterval(intervalId);
  }, [playing, speed, tickHour]);
  const hourFromClientX = (clientX) => {
    const runway = runwayRef.current;
    if (!runway) {
      return 0;
    }
    const rect = runway.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * 24;
  };
  React.useEffect(() => {
    const onPointerMove = (pointerEvent) => {
      if (draggingRef.current) {
        setHour(hourFromClientX(pointerEvent.clientX));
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
  }, [setHour]);
  const hours = Math.floor(hour);
  const minutes = Math.round((hour - hours) * 60);
  const isNight = hour < 6 || hour >= 19;
  const alarmCount = parkKpisAt(hour).alarmsActive;
  return (
    <section aria-label="昼夜时间轴">
      <div className="dt-label">
        <span className="dt-label-en">TIMELINE</span>
        <span className="dt-label-zh">昼夜时间轴</span>
      </div>
      <div className="dt-tl-row">
        <button
          type="button"
          onClick={() => setPlaying(!playing)}
          aria-label={playing ? "暂停时间轴" : "播放时间轴"}
          aria-pressed={playing}
          className={`kd-button kd-button-light kd-button-icon kd-button-m dt-tl-play${
            playing ? " is-playing" : ""
          }`}
        >
          <Icon name="play" className="dt-rail-icon dt-icon-play" />
          <Icon name="pause" className="dt-rail-icon dt-icon-pause" />
        </button>
        <div className="dt-tl-main">
          <div className="dt-tl-time-row">
            <span className="dt-tl-time">
              {String(hours).padStart(2, "0")}:{String(minutes).padStart(2, "0")}
            </span>
            <span className="kd-tag kd-tag--small">
              <span className="kd-tag__prefix">{<Icon name="sun" />}</span>
              {isNight ? "夜间模式" : "日间模式"}
            </span>
          </div>
          <div
            className="kd-slider dt-tl-slider"
            role="slider"
            tabIndex={0}
            aria-label="昼夜时间轴"
            aria-valuemin={0}
            aria-valuemax={24}
            aria-valuenow={Number(hour.toFixed(2))}
            aria-valuetext={`${hours} 时 ${minutes} 分`}
            onPointerDown={(pointerEvent) => {
              draggingRef.current = true;
              document.body.style.cursor = "grabbing";
              setHour(hourFromClientX(pointerEvent.clientX));
            }}
            onKeyDown={(keyEvent) => {
              if (keyEvent.key === "ArrowLeft") {
                setHour(hour - 0.25);
              } else if (keyEvent.key === "ArrowRight") {
                setHour(hour + 0.25);
              } else if (keyEvent.key === "Home") {
                setHour(0);
              } else if (keyEvent.key === "End") {
                setHour(24);
              } else {
                return;
              }
              keyEvent.preventDefault();
            }}
          >
            {
              <div className="kd-slider-wrapper">
                {
                  <div className="kd-slider-runway" ref={runwayRef}>
                    <div
                      className="kd-slider-bar"
                      style={{
                        width: `${(hour / 24) * 100}%`,
                      }}
                    />
                    {PARK_EVENTS.map((mark, i) => (
                      <span
                        key={`${mark.hour}-${i}`}
                        className={`kd-slider-mark-dot dt-tick--${mark.level}`}
                        style={{
                          left: `${(mark.hour / 24) * 100}%`,
                        }}
                        title={`${String(Math.floor(mark.hour)).padStart(2, "0")}:${String(
                          Math.round((mark.hour % 1) * 60),
                        ).padStart(2, "0")} ${mark.message}`}
                      >
                        {`${mark.hour}-${i}`}
                      </span>
                    ))}
                    <div
                      className="kd-slider-button-wrapper"
                      style={{
                        left: `${(hour / 24) * 100}%`,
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
          <div className="dt-tl-scale">
            <span>00</span>
            <span>06</span>
            <span>12</span>
            <span>18</span>
            <span>24</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setHour(9.5)}
          aria-label="回到上班高峰 09:30"
          title="回到上班高峰 09:30"
          className="kd-button kd-button-light kd-button-icon kd-button-m"
        >
          {<Icon name="refresh" className="dt-rail-icon" />}
        </button>
      </div>
      <div className="dt-tl-speed">
        <span className="dt-tl-speed-label">倍速</span>
        <div
          className="kd-segmented-controller"
          data-deselectable="false"
          role="group"
          aria-label="时间轴倍速"
        >
          {TIMELINE_SPEEDS.map((speedOption) => (
            <span key={speedOption} className="kd-segmented-item">
              {
                <button
                  type="button"
                  onClick={() => setSpeed(speedOption)}
                  aria-pressed={speed === speedOption}
                  className={`kd-button kd-button-light kd-button-xs${
                    speed === speedOption ? " kd-button-highlight is-active" : ""
                  }`}
                >
                  {speedOption}x
                </button>
              }
            </span>
          ))}
        </div>
      </div>
      {alarmCount > 0 && (
        <p className="dt-alarm-line" role="status">
          <Icon name="bell" className="dt-inline-icon" />
          {"当前时刻累计 "}
          {alarmCount}
          {" 条告警，3D 场景中对应楼栋已红色爆闪"}
        </p>
      )}
    </section>
  );
}
