import * as React from "react";
import { AiOpsQuickButton } from "../aiops/AiOpsButtons";
import { BUILDINGS } from "../../data/buildings";
import { eventsUntil } from "../../sim/simulation";
import { useBuildingNeedsAction } from "../../store/aiOpsHooks";
import { useTwinStore } from "../../store/useTwinStore";

const EVENT_LEVEL_LABELS = {
  alarm: "告警",
  warning: "预警",
  info: "提示",
};

const shortBuildingName = (buildingId) =>
  BUILDINGS.find((building) => building.id === buildingId)?.name.split(" · ")[0] ?? buildingId;

const formatHourClock = (hour) =>
  `${String(Math.floor(hour)).padStart(2, "0")}:${String(Math.round((hour % 1) * 60)).padStart(
    2,
    "0",
  )}`;

/** Live event stream list with auto-scroll. */
export function EventStream({ maxRows = 50, expanded = false, onToggleExpand }) {
  const hour = useTwinStore((state) => state.hour);

  const focusBuilding = useTwinStore((state) => state.focusBuilding);

  const events = React.useMemo(() => eventsUntil(hour).slice(0, maxRows), [hour, maxRows]);

  const listRef = React.useRef(null);
  const [autoScroll, setAutoScroll] = React.useState(true);

  React.useEffect(() => {
    const list = listRef.current;

    if (list && autoScroll) {
      list.scrollTop = 0;
    }
  }, [events, autoScroll]);

  return (
    <div className={`dt-events${expanded ? " is-expanded" : ""}`}>
      <div className="dt-events-head">
        <div className="dt-label">
          <span className="dt-label-en">EVENT STREAM</span>
          <span className="dt-label-zh">
            {"实时事件 · "}
            {events.length}
            {" 条"}
          </span>
        </div>
        <span className="dt-events-actions">
          <button
            type="button"
            onClick={() => setAutoScroll((prev) => !prev)}
            aria-pressed={autoScroll}
            aria-label="自动滚动开关"
            className={`kd-button kd-button-light kd-button-xs dt-events-pin${
              autoScroll ? " kd-button-highlight" : " dt-toggle-off"
            }`}
          >
            {
              <span className="kd-button-children">
                <span className="dt-swap dt-swap--on">自动滚动</span>
                <span className="dt-swap dt-swap--off">已暂停</span>
              </span>
            }
          </button>
          {onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              aria-expanded={expanded}
              aria-controls="dt-events-list"
              aria-label={expanded ? "收起事件流" : "展开事件流"}
              className={`kd-button kd-button-light kd-button-xs${
                expanded ? " dt-toggle-off" : ""
              }`}
            >
              {
                <span className="kd-button-children">
                  <span className="dt-swap dt-swap--on">展开</span>
                  <span className="dt-swap dt-swap--off">收起</span>
                </span>
              }
            </button>
          )}
        </span>
      </div>
      <div
        ref={listRef}
        id="dt-events-list"
        onScroll={(scrollEvent) => setAutoScroll(scrollEvent.currentTarget.scrollTop <= 4)}
        className="dt-events-list kd-scrollbar dt-scroll"
        tabIndex={0}
        aria-live="polite"
        aria-relevant="additions"
        aria-label="实时事件列表"
      >
        {events.length === 0 ? (
          <p className="px-1 py-3 text-center text-[11px] text-[var(--fg-muted)]">
            暂无数据 · 当前时刻之前没有事件，试试把时间轴拖到 07:00 之后
          </p>
        ) : (
          events.map((eventItem, i) => (
            <EventItem
              key={eventItem.id}
              event={eventItem}
              index={i}
              hour={hour}
              onPick={() => focusBuilding(eventItem.buildingId)}
            >
              {eventItem.id}
            </EventItem>
          ))
        )}
      </div>
    </div>
  );
}

function EventItem({ event, index, hour, onPick }) {
  const [isVisible, setIsVisible] = React.useState(false);
  React.useEffect(() => {
    const timerId = window.setTimeout(() => setIsVisible(true), Math.min(index, 8) * 40);
    return () => window.clearTimeout(timerId);
  }, [index]);
  const isAlarm = event.level === "alarm";
  const needsAction = useBuildingNeedsAction(event.buildingId, hour);

  const eventButton = (
    <button
      type="button"
      onClick={onPick}
      className={`dt-event${isAlarm ? " is-alarm" : ""}`}
      style={{
        opacity: isVisible ? 1 : 0,
        transform: isVisible ? "translateY(0)" : "translateY(-3px)",
        transition: "opacity 260ms ease-out, transform 260ms ease-out",
      }}
    >
      <span className="dt-event-line">
        <span className="dt-event-time">{formatHourClock(event.hour)}</span>
        <span className="dt-event-msg">{event.message}</span>
      </span>
      <span className="dt-event-meta">
        <span className={`dt-chip dt-chip--${event.level}`}>
          <span className="dt-dot" />
          {EVENT_LEVEL_LABELS[event.level]}
        </span>
        <span className="dt-chip">{event.system}</span>
        <span className="dt-chip">{shortBuildingName(event.buildingId)}</span>
      </span>
    </button>
  );

  return isAlarm ? (
    <div
      className="dt-event-wrap"
      style={{
        opacity: isVisible ? 1 : 0,
      }}
    >
      {eventButton}
      {needsAction ? (
        <AiOpsQuickButton buildingId={event.buildingId} hour={hour} label="处置" />
      ) : (
        <span className="dt-aiops-chip is-closed" title="该事件所属楼栋当前无未闭环问题">
          已闭环
        </span>
      )}
    </div>
  ) : (
    eventButton
  );
}
