import * as React from "react";
import * as ReactDOM from "react-dom";
import { Icon } from "../ui/Icon";
import { ARTWORK_FACTS, ARTWORK_SECTIONS, ARTWORK_SOURCE } from "../../data/artwork";
import { useArtworkStore } from "../../store/useArtworkStore";
import { useTwinStore } from "../../store/useTwinStore";

/** Bottom drawer with details of the 《洞见》 sculpture. */
export function ArtworkDrawer() {
  const isOpen = useArtworkStore((state) => state.open);

  const collapse = useArtworkStore((state) => state.collapse);

  const drawerOpen = useTwinStore((state) => state.drawerOpen);

  React.useEffect(() => {
    if (!isOpen) {
      return;
    }
    const onKeyDown = (keyEvent) => {
      const target = keyEvent.target;

      const isTyping =
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);

      if (keyEvent.key === "Escape" && !isTyping) {
        collapse();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, collapse]);

  return ReactDOM.createPortal(
    <aside
      aria-label="《洞见》雕塑详情"
      aria-hidden={!isOpen}
      className="dt-aw"
      style={{
        position: "fixed",
        left: 72,
        right: drawerOpen ? 396 : 20,
        bottom: 20,
        zIndex: 30,
        opacity: isOpen ? 1 : 0,
        transform: isOpen ? "translateY(0)" : "translateY(calc(100% + 20px))",
        pointerEvents: isOpen ? "auto" : "none",
        willChange: "transform, opacity",
        transition: isOpen
          ? "transform 320ms cubic-bezier(0.2,0,0,1), opacity 260ms cubic-bezier(0.2,0,0,1), right 240ms cubic-bezier(0.2,0,0,1)"
          : "transform 220ms cubic-bezier(0.4,0,1,1), opacity 160ms cubic-bezier(0.4,0,1,1), right 200ms cubic-bezier(0.4,0,1,1)",
      }}
    >
      <div className="dt-aw-head">
        <span className="dt-aw-mark" aria-hidden />
        <span className="dt-aw-title-box">
          <span className="dt-aw-en">INSIGHT · SCULPTURE</span>
          <span className="dt-aw-title">《洞见》雕塑 · 详情展开</span>
        </span>
        <span className="dt-aw-channel">{ARTWORK_SOURCE.channel}</span>
        <button type="button" onClick={collapse} aria-label="收起雕塑详情" className="dt-aw-close">
          {<Icon name="close_shape" />}
        </button>
      </div>
      <div className="dt-aw-cols">
        {ARTWORK_SECTIONS.map((section, i) => (
          <section
            key={section.id}
            aria-label={section.title}
            className="dt-aw-col"
            style={{
              opacity: isOpen ? 1 : 0,
              transform: isOpen ? "translateY(0)" : "translateY(10px)",
              transition: isOpen
                ? `opacity 260ms cubic-bezier(0.2,0,0,1) ${
                    120 + i * 70
                  }ms, transform 300ms cubic-bezier(0.2,0,0,1) ${120 + i * 70}ms`
                : "opacity 120ms linear 0ms, transform 120ms linear 0ms",
            }}
          >
            <figure className="dt-aw-figure">
              <span
                className="dt-aw-no"
                style={{
                  zIndex: 2,
                }}
              >
                {String(i + 1).padStart(2, "0")}
              </span>
              <Icon name="pic" />
              <img
                src={section.image.src}
                alt={section.image.alt}
                loading="lazy"
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 1,
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                }}
                onError={(errorEvent) => {
                  errorEvent.currentTarget.style.display = "none";
                }}
              />
              <figcaption
                className="dt-aw-cap"
                style={{
                  zIndex: 2,
                }}
              >
                {section.image.caption}
              </figcaption>
            </figure>
            <div className="dt-aw-col-head">
              <span className="dt-aw-col-title">{section.title}</span>
              <span className="dt-aw-col-en">{section.en}</span>
            </div>
            <p className="dt-aw-col-sub">{section.subtitle}</p>
            <ul className="dt-aw-entries">
              {section.entries.map((entry) => (
                <li key={entry}>{entry}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="dt-aw-foot">
        {ARTWORK_FACTS.map((fact) => (
          <span key={fact.label}>
            {fact.label} <b>{fact.value}</b>
          </span>
        ))}
        <span title={`${ARTWORK_SOURCE.channel}：${ARTWORK_SOURCE.article}`}>
          文案出处：{ARTWORK_SOURCE.article}
        </span>
      </div>
    </aside>,
    document.body,
  );
}
