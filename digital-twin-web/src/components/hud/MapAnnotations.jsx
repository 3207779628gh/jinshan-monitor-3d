import * as React from "react";
import { Vector3 } from "three";
import { projectToScreen } from "./projectToScreen";
import { Icon } from "../ui/Icon";
import { PARK_ANNOTATIONS, SURROUNDING_ANNOTATIONS } from "../../data/annotations";
import { useTwinStore } from "../../store/useTwinStore";

/** Road / POI annotations projected onto the canvas. */
export function MapAnnotations({ engineRef }) {
  const showLabels = useTwinStore((state) => state.layers.labels);

  const showSurroundings = useTwinStore((state) => state.layers.surroundings);

  const containerRef = React.useRef(null);
  const labelRefs = React.useRef([]);

  const annotations = React.useMemo(
    () => (showSurroundings ? [...PARK_ANNOTATIONS, ...SURROUNDING_ANNOTATIONS] : PARK_ANNOTATIONS),
    [showSurroundings],
  );

  React.useEffect(() => {
    if (!showLabels || !containerRef.current) {
      return;
    }
    const projected = new Vector3();
    const dirProjected = new Vector3();
    const cameraPos = new Vector3();
    const groundPos = new Vector3();
    let rafId = 0;
    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const engine = engineRef.current;
      if (!engine) {
        return;
      }
      engine.camera.getWorldPosition(cameraPos);
      const viewWidth = engine.renderer.domElement.clientWidth;
      const viewHeight = engine.renderer.domElement.clientHeight;
      annotations.forEach((annotation, i) => {
        const el = labelRefs.current[i];
        if (!el) {
          return;
        }
        const screen = projectToScreen(engine, annotation.x, annotation.y, annotation.z, projected);
        groundPos.set(annotation.x, 0, annotation.z);
        const distance = cameraPos.distanceTo(groundPos);
        if (
          !screen ||
          screen.x < -80 ||
          screen.x > viewWidth + 80 ||
          screen.y < -40 ||
          screen.y > viewHeight + 40
        ) {
          el.style.opacity = "0";
          el.style.pointerEvents = "none";
          return;
        }
        let angle = 0;
        if (annotation.dirTo) {
          const dirScreen = projectToScreen(
            engine,
            annotation.dirTo[0],
            annotation.y,
            annotation.dirTo[1],
            dirProjected,
          );

          if (dirScreen) {
            angle = (Math.atan2(dirScreen.y - screen.y, dirScreen.x - screen.x) * 180) / Math.PI;
            angle > 90 ? (angle -= 180) : angle < -90 && (angle += 180);
          }
        }

        el.style.transform = `translate3d(${screen.x}px, ${
          screen.y
        }px, 0) rotate(${angle.toFixed(1)}deg) translate(-50%, -50%)`;

        el.style.opacity = (distance > 700 ? 0.3 : distance > 420 ? 0.55 : 0.85).toFixed(2);

        el.style.zIndex = String(880 - Math.round(distance));
      });
    };
    tick();

    return () => cancelAnimationFrame(rafId);
  }, [showLabels, annotations, engineRef]);

  return showLabels ? (
    <div ref={containerRef} className="dt-annots">
      {annotations.map((annotation, i) => {
        const kindClass =
          annotation.kind === "gate"
            ? " dt-annot--gate"
            : annotation.kind === "garage"
              ? " dt-annot--garage"
              : annotation.kind === "water"
                ? " dt-annot--water"
                : "";
        return (
          <span
            key={annotation.id}
            ref={(el) => {
              labelRefs.current[i] = el;
            }}
            className={`dt-annot${kindClass}`}
            style={{
              left: 0,
              top: 0,
              opacity: 0,
              willChange: "transform, opacity",
            }}
          >
            {(annotation.kind === "gate" || annotation.kind === "garage") && <Icon name="locate" />}
            {annotation.text}
          </span>
        );
      })}
    </div>
  ) : null;
}
