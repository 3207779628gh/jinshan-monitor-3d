import { Color, Vector2 } from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutlinePass } from "three/examples/jsm/postprocessing/OutlinePass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { FXAAShader } from "three/examples/jsm/shaders/FXAAShader.js";

/** EffectComposer: render → outline → bloom → output → FXAA, with quality levels. */
export function createPostProcessing(renderer, scene, camera, theme) {
  const bufferSize = renderer.getDrawingBufferSize(new Vector2());
  const composer = new EffectComposer(renderer);
  composer.setSize(bufferSize.x, bufferSize.y);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);
  const outlinePass = new OutlinePass(new Vector2(bufferSize.x, bufferSize.y), scene, camera);
  outlinePass.edgeStrength = 3.6;
  outlinePass.edgeGlow = 0.5;
  outlinePass.edgeThickness = 1.2;
  outlinePass.pulsePeriod = 2.2;
  outlinePass.visibleEdgeColor = new Color("#35D0E8");
  outlinePass.hiddenEdgeColor = new Color("#123E48");
  outlinePass.enabled = false;
  composer.addPass(outlinePass);

  const isNightTheme = (palette) => palette.emissive.sailStrip.intensity > 0.5;

  const bloomPass = new UnrealBloomPass(
    new Vector2(bufferSize.x, bufferSize.y),
    isNightTheme(theme) ? 0.42 : 0.12,
    0.55,
    isNightTheme(theme) ? 0.82 : 0.95,
  );

  composer.addPass(bloomPass);
  const outputPass = new OutputPass();
  composer.addPass(outputPass);
  const fxaaPass = new ShaderPass(FXAAShader);
  fxaaPass.enabled = false;
  composer.addPass(fxaaPass);
  let quality = "high";
  let bloomReady = false;
  let hasSelection = false;

  const setSamples = (samples) => {
    composer.renderTarget1.samples = samples;
    composer.renderTarget2.samples = samples;
    composer.renderTarget1.dispose();
    composer.renderTarget2.dispose();
  };

  const setQuality = (level) => {
    quality = level;

    if (level === "high") {
      setSamples(4);
      fxaaPass.enabled = false;
    } else if (level === "medium") {
      setSamples(2);
      fxaaPass.enabled = false;
    } else {
      setSamples(0);
      fxaaPass.enabled = true;
    }

    bloomPass.enabled = bloomReady && level !== "low";
    outlinePass.enabled = hasSelection;
  };

  setQuality(quality);

  return {
    composer: composer,
    setSize(width, height, pixelRatio) {
      composer.setSize(width, height);
      outlinePass.setSize(width, height);
      bloomPass.setSize(width, height);
      fxaaPass.material.uniforms.resolution.value.set(
        1 / (width * pixelRatio),
        1 / (height * pixelRatio),
      );
    },
    setQuality: setQuality,
    setTheme(palette) {
      const isNight = isNightTheme(palette);
      bloomReady = true;
      bloomPass.strength = isNight ? 0.42 : 0.12;
      bloomPass.threshold = isNight ? 0.82 : 0.95;
      bloomPass.radius = isNight ? 0.55 : 0.45;
      bloomPass.enabled = bloomReady && quality !== "low";
    },
    setSelection(objects) {
      hasSelection = objects.length > 0;
      outlinePass.selectedObjects = objects;
      outlinePass.enabled = hasSelection;
    },
    dispose() {
      composer.dispose();
      outlinePass.dispose();
      bloomPass.dispose();
      fxaaPass.dispose();
      outputPass.dispose();
      renderPass.dispose();
    },
  };
}
