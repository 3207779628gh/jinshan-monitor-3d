/** Project a world point to canvas pixel coords; null if behind the camera. */
export function projectToScreen(engine, x, y, z, target) {
  target.set(x, y, z).project(engine.camera);

  if (target.z > 1) {
    return null;
  }

  const canvas = engine.renderer.domElement;
  return {
    x: (target.x * 0.5 + 0.5) * canvas.clientWidth,
    y: (-target.y * 0.5 + 0.5) * canvas.clientHeight,
  };
}
