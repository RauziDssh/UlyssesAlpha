import { createDefaultBalance, type TacticalCommandType } from './config/balance';
import { GameLoop } from './core/GameLoop';
import { Simulation } from './core/Simulation';
import { InputSystem } from './input/InputSystem';
import { SceneRenderer } from './rendering/SceneRenderer';
import { HUD } from './ui/HUD';
import { ResultsOverlay, type StartConfig } from './ui/Results';
import { DebugOverlay } from './debug/DebugOverlay';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const hudRoot = document.getElementById('hud-root') as HTMLElement;
const debugRoot = document.getElementById('debug-root') as HTMLElement;
const overlayRoot = document.getElementById('overlay-root') as HTMLElement;

let currentConfig: StartConfig = {
  seed: 12345,
  mode: 'D',
  zocEnabled: true,
  hpPenaltyEnabled: true,
};

let screenState: 'menu' | 'playing' | 'paused' | 'results' = 'menu';
let pendingUiCommand: TacticalCommandType | null = null;
let lastGamepadConnected = false;

const renderer = new SceneRenderer(canvas);
const resultsOverlay = new ResultsOverlay(overlayRoot);

let sim = createSimulation(currentConfig);

const input = new InputSystem(
  () => screenState === 'playing',
  sim.config.input.gamepadDeadzone,
  sim.config.input.triggerThreshold,
);
input.attach(canvas);

const debugOverlay = new DebugOverlay(debugRoot, {
  onToggle3DDebug: (enabled) => {
    renderer.debugDrawEnabled = enabled;
  },
  onTimeScaleChange: (scale) => {
    loop.setTimeScale(scale);
  },
});

const hud = new HUD(hudRoot, {
  onCommandClick: (cmd) => {
    if (screenState === 'playing') {
      pendingUiCommand = cmd;
    }
  },
  onToggleDebug: () => debugOverlay.toggle(),
  onTogglePause: () => togglePause(),
  onToggleMute: () => {
    renderer.effects.sfx.muted = !renderer.effects.sfx.muted;
  },
});

function createSimulation(cfg: StartConfig): Simulation {
  const balance = createDefaultBalance();
  balance.zocEnabled = cfg.zocEnabled;
  balance.hpPenaltyEnabled = cfg.hpPenaltyEnabled;
  const s = new Simulation({
    seed: cfg.seed,
    mode: cfg.mode,
    config: balance,
  });
  s.events.subscribe((ev) => {
    if (ev.type === 'combo_misfire') {
      hud.flashMisfire(ev.reason);
    } else if (ev.type === 'legion_parry_window') {
      hud.flashParryStatus('window');
    } else if (ev.type === 'parry_success') {
      hud.flashParryStatus('success', ev.unitId);
    } else if (ev.type === 'legion_parry_miss') {
      hud.flashParryStatus('miss');
    }
  });
  return s;
}

function startSession(cfg: StartConfig): void {
  currentConfig = { ...cfg };
  renderer.resetVisuals();
  sim = createSimulation(currentConfig);
  renderer.cameraController.snapTo(sim.legion.effectiveAnchor);
  input.reset();
  screenState = 'playing';
  loop.setPaused(false);
}

function togglePause(): void {
  if (screenState === 'playing') {
    screenState = 'paused';
    loop.setPaused(true);
    input.reset();
    resultsOverlay.showPauseScreen(
      () => {
        screenState = 'playing';
        loop.setPaused(false);
      },
      () => startSession(currentConfig),
      () => openMenu(),
    );
  } else if (screenState === 'paused') {
    screenState = 'playing';
    resultsOverlay.hide();
    loop.setPaused(false);
  }
}

function openMenu(): void {
  screenState = 'menu';
  loop.setPaused(true);
  input.reset();
  resultsOverlay.showStartScreen(currentConfig, (cfg) => startSession(cfg));
}

const loop = new GameLoop({
  fixedDt: sim.config.dt,
  onTick: () => {
    if (screenState !== 'playing') return;

    const polled = input.poll(
      renderer.cameraController.getYaw(),
      (ndc) => renderer.cameraController.raycastGround(ndc),
    );
    lastGamepadConnected = polled.gamepadConnected;
    if (sim.legion.combatMode === 'LeaderCombat') {
      renderer.cameraController.rotateYaw(polled.cameraYawDelta);
    }
    renderer.cameraController.applyZoom(polled.zoomDelta);

    if (polled.debugTogglePressed) {
      debugOverlay.toggle();
    }
    if (polled.pausePressed) {
      togglePause();
      return;
    }

    if (pendingUiCommand) {
      polled.simInput.tacticalCommand = pendingUiCommand;
      pendingUiCommand = null;
    }

    sim.step(polled.simInput);

    if (sim.isGameOver) {
      screenState = 'results';
      loop.setPaused(true);
      input.reset();
      resultsOverlay.showResultsScreen(
        sim,
        () => startSession(currentConfig),
        () => openMenu(),
      );
    }
  },
  onRender: (alpha, frameMs) => {
    // Allow Escape / Debug toggle even when paused
    if (screenState === 'paused') {
      const polled = input.poll(renderer.cameraController.getYaw());
      if (polled.pausePressed) togglePause();
      if (polled.debugTogglePressed) debugOverlay.toggle();
    }
    const dt = Math.min(frameMs / 1000, 0.05);
    renderer.render(sim, alpha, dt);
    hud.update(sim, dt, lastGamepadConnected);
    debugOverlay.update(sim, loop, renderer.cameraController.getModeBlend());
  },
  onAutoPause: () => {
    if (screenState === 'playing') {
      screenState = 'paused';
      input.reset();
      resultsOverlay.showPauseScreen(
        () => {
          screenState = 'playing';
          loop.setPaused(false);
        },
        () => startSession(currentConfig),
        () => openMenu(),
      );
    }
  },
});

window.addEventListener('resize', () => {
  renderer.resize(window.innerWidth, window.innerHeight);
});

// Start in menu state with live background scene
loop.setPaused(true);
loop.start();
openMenu();
