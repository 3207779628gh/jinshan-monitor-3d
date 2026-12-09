import * as React from "react";
import { useTwinStore } from "../../store/useTwinStore";

const COMPASS_TICKS = Array.from(
  {
    length: 24,
  },
  (_, i) => i * 15,
);

/** Compass rotating with the camera heading; click resets to overview. */
export function Compass({ engineRef }) {
  const ringRef = React.useRef(null);
  const degreeRef = React.useRef(null);

  const applyViewPreset = useTwinStore((state) => state.applyViewPreset);

  React.useEffect(() => {
    const dir = {
      x: 0,
      z: 0,
    };
    let rafId = 0;
    let lastDegree = -1;
    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const engine = engineRef.current;
      const ring = ringRef.current;
      if (!engine || !ring) {
        return;
      }
      const camera = engine.camera;
      dir.x = engine.controls.target.x - camera.position.x;
      dir.z = engine.controls.target.z - camera.position.z;

      if (Math.abs(dir.x) < 0.000001 /* 1e-6 */ && Math.abs(dir.z) < 0.000001 /* 1e-6 */) {
        return;
      }

      const heading = (Math.atan2(dir.x, -dir.z) * 180) / Math.PI;
      ring.style.transform = `rotate(${(-heading).toFixed(2)}deg)`;
      const degree = Math.round((heading + 360) % 360);

      if (degree !== lastDegree && degreeRef.current) {
        lastDegree = degree;
        degreeRef.current.textContent = `${degree}°`;
      }
    };
    tick();

    return () => cancelAnimationFrame(rafId);
  }, [engineRef]);

  return (
    <button
      type="button"
      className="dt-compass"
      onClick={() => applyViewPreset("overview")}
      title="点击回到正北鸟瞰"
    >
      <div className="dt-compass-dial" role="img" aria-label="指北针，指针随相机方位角反转">
        <div ref={ringRef} className="dt-compass-ring">
          {COMPASS_TICKS.map((angle, i) => (
            <span
              key={angle}
              className={`dt-compass-tick${i % 6 === 0 ? " is-major" : ""}`}
              style={{
                transform: `rotate(${angle}deg)`,
              }}
            >
              {angle}
            </span>
          ))}
          <span className="dt-compass-cardinal is-north dt-compass-cardinal--n">N</span>
          <span className="dt-compass-cardinal dt-compass-cardinal--e">E</span>
          <span className="dt-compass-cardinal dt-compass-cardinal--s">S</span>
          <span className="dt-compass-cardinal dt-compass-cardinal--w">W</span>
        </div>
        <span className="dt-compass-needle-n" aria-hidden="true" />
        <span className="dt-compass-needle-s" aria-hidden="true" />
        <span className="dt-compass-hub" aria-hidden="true" />
        <span className="dt-compass-cursor" aria-hidden="true" />
      </div>
      <span ref={degreeRef} className="dt-compass-deg">
        0°
      </span>
    </button>
  );
}
