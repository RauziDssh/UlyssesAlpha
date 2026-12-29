import type { EvaluationMode } from './config/balance';
import { getActionDef } from './config/skills';
import { GameLoop } from './core/GameLoop';
import { type GameFieldMode, Simulation } from './core/Simulation';
import { DebugOverlay } from './debug/DebugOverlay';
import { InputRouter } from './input/InputRouter';
import { CameraController } from './rendering/CameraController';
import { CharacterRenderer } from './rendering/CharacterRenderer';
import { CinematicDirector } from './rendering/CinematicDirector';
import { SoundEffects } from './rendering/SoundEffects';
import { CombatHUD } from './ui/CombatHUD';
import { CommandHUD } from './ui/CommandHUD';
import { ResultOverlay } from './ui/Result';

function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function bootstrap(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const hudRoot = document.getElementById('hud-root') as HTMLElement;
  const commandRoot = document.getElementById('command-root') as HTMLElement;
  const debugRoot = document.getElementById('debug-root') as HTMLElement;
  const overlayRoot = document.getElementById('overlay-root') as HTMLElement;

  let sim = new Simulation({
    seed: 1337,
    evalMode: 'full',
    gameMode: 'operation',
    strategyEnvironmentEnabled: true,
  });
  const renderer = new CharacterRenderer(canvas);
  const cameraCtrl = new CameraController(window.innerWidth / Math.max(1, window.innerHeight));
  const cinematic = new CinematicDirector();
  const sfx = new SoundEffects();

  const inputRouter = new InputRouter(
    sim.config,
    () => !sim.modeManager.isSimulationFrozen(),
    () => {
      sim.setSystemPause(true, 'blur');
      inputRouter.resetAll();
    },
  );
  inputRouter.attach(canvas);

  const combatHUD = new CombatHUD(hudRoot);
  const commandHUD = new CommandHUD(commandRoot, {
    onSelectTab: (tab) => sim.commandController.setTab(tab),
    onSelectAction: (id) => sim.commandController.selectAction(id),
    onCycleActorSkill: (actorId, delta) => sim.commandController.cycleActorSkill(delta, actorId),
    onSelectEnemy: (id) => sim.commandController.setTargetEnemy(id),
    onAddDraft: () => {
      sim.addSelectedActionToQueue();
    },
    onRemoveDraft: (idx) => {
      sim.removeQueueEntryInPause(idx);
    },
    onMoveDraft: (idx, delta) => {
      sim.moveQueueEntryInPause(idx, delta);
    },
    onResetQueue: () => {
      sim.resetQueueInPause();
    },
    onSelectNode: (nodeId) => {
      sim.commandController.selectedNodeId = nodeId;
    },
    onSetWaypoint: (nodeId) => {
      sim.operation.selectedWaypointId = nodeId;
      sim.commandController.lastNotice = `目的マーカーを ${nodeId} に設定`;
    },
    onConfirmReversal: () => {
      sim.confirmReversalReservation();
    },
    onCancelReversal: () => {
      sim.cancelReversalReservation();
    },
  });
  const debugOverlay = new DebugOverlay(debugRoot);

  const wireSimEvents = (targetSim: Simulation) => {
    targetSim.events.subscribe((ev) => {
      switch (ev.type) {
        case 'damage_dealt':
          sfx.playHit(ev.isLink);
          renderer.effects.spawnRing(
            ev.position,
            ev.isWeakPoint ? 1.3 : 0.75,
            ev.isWeakPoint ? 0xfde047 : ev.isLink ? 0x38bdf8 : 0xf97316,
            0.22,
          );
          break;
        case 'global_combo_step':
          sfx.playManualRelay(ev.stepIndex + 1);
          renderer.effects.spawnTracer(ev.from, ev.to, ev.isFinish ? 0xfacc15 : 0xc084fc, 0.36);
          if (ev.isFinish) {
            renderer.effects.spawnRing(ev.to, 2.8, 0xfacc15, 0.4);
            cinematic.triggerGlobalComboFinish(targetSim, ev.actorId, ev.to, ev.damage, renderer.effects);
          }
          break;
        case 'queue_entry_started': {
          sfx.playCommand();
          const def = getActionDef(ev.actionDefId);
          if (def?.scope === 'Individual' && ev.actorId) {
            cinematic.triggerIndividualSkill(targetSim, ev.actorId, def, renderer.effects);
          } else if (def?.scope === 'GlobalCombo') {
            cinematic.triggerGlobalComboLaunch(
              targetSim,
              targetSim.globalCombo.state.targetEnemyId,
              renderer.effects,
            );
          }
          break;
        }
        case 'auto_link_triggered':
          sfx.playAutoLink();
          renderer.effects.spawnTracer(ev.from, ev.to, 0x10b981, 0.38, 1.35);
          break;
        case 'parry_success':
          sfx.playParry();
          renderer.effects.spawnRing(ev.position, 2.0, 0x38bdf8, 0.35);
          break;
        case 'evade_performed':
          sfx.playEvade();
          renderer.effects.spawnTracer(ev.from, ev.to, ev.isLegion ? 0x38bdf8 : 0xe2e8f0, 0.25, 0.5);
          break;
        case 'ghost_strike':
          renderer.effects.spawnMeleeGhostStrike(
            ev.origin,
            ev.targetPos,
            ev.role,
            ev.role === 'anchor' ? 0x60a5fa : 0xf97316,
            ev.durationSec,
          );
          break;
        case 'weapon_transformed': {
          const toRanged = ev.toMode === 'ranged';
          if (ev.phase === 'start') {
            if (ev.isLeader) sfx.playWeaponTransformStart(toRanged);
          } else {
            renderer.effects.spawnTransformSparks(
              ev.position,
              toRanged ? 0x38bdf8 : 0xf97316,
              toRanged,
              ev.isLeader,
            );
            if (ev.isLeader) {
              sfx.playWeaponTransformLock(toRanged);
              inputRouter.gamepad.triggerTransformHaptic(toRanged);
            }
          }
          break;
        }
        case 'territory_captured': {
          sfx.playParry();
          const capNode = targetSim.operation.getNode(ev.nodeId);
          renderer.effects.spawnRing(
            capNode ? capNode.position : targetSim.getLeader().position,
            6.0,
            0x38bdf8,
            0.9,
          );
          break;
        }
        case 'reversal_activated':
          sfx.playCommand();
          renderer.effects.spawnRing(ev.center, ev.radius * 0.45, 0x38bdf8, 0.85);
          break;
        case 'attack_started':
          if (!ev.isEnemy) {
            if (ev.kind === 'ally_auto' || ev.kind === 'ally_technique') {
              renderer.effects.spawnTracer(ev.origin, ev.targetPos, 0xfef08a, 0.14, 1.0);
            } else if (ev.kind === 'leader_normal') {
              if (targetSim.getLeader().weaponMode === 'ranged') {
                renderer.effects.spawnTracer(ev.origin, ev.targetPos, 0x38bdf8, 0.18, 1.05);
              } else {
                renderer.effects.spawnSlash(ev.origin, 2.4, 0x60a5fa, 0.16);
              }
            }
          }
          break;
      }
    });
  };
  wireSimEvents(sim);

  const resultOverlay = new ResultOverlay(overlayRoot, {
    onResume: () => {
      sim.setSystemPause(false);
      inputRouter.resetAll();
    },
    onRestart: (
      evalMode: EvaluationMode,
      startEncIdx: number,
      singleEnc: boolean,
      unlimitedEnergy: boolean,
      gameMode: GameFieldMode,
      strategyEnvironmentEnabled: boolean,
    ) => {
      cinematic.cancel();
      renderer.effects.clear();
      sim = new Simulation({
        seed: 1337,
        evalMode,
        gameMode,
        strategyEnvironmentEnabled,
        startEncounterIndex: startEncIdx,
        singleEncounterMode: singleEnc,
        unlimitedEnergy,
      });
      wireSimEvents(sim);
      inputRouter.resetAll();
    },
    onExportJSON: () => {
      const summary = sim.getTelemetrySummary();
      const json = sim.telemetry.exportJSON(summary, sim.config, sim.events);
      downloadText(`legion_arpg_v11_telemetry_${sim.evalMode}.json`, json, 'application/json');
    },
    onExportCSV: () => {
      const csv = sim.telemetry.exportCSV(sim.events);
      downloadText(`legion_arpg_v11_events_${sim.evalMode}.csv`, csv, 'text/csv');
    },
  });

  window.addEventListener('resize', () => {
    renderer.resize(window.innerWidth, window.innerHeight);
    cameraCtrl.resize(window.innerWidth, window.innerHeight);
  });

  const loop = new GameLoop();
  loop.start((realDt, frameMs) => {
    sim.telemetry.recordFrameTime(frameMs);

    const routed = inputRouter.poll(sim.modeManager.state.mode, cameraCtrl.getYaw());

    if (routed.gamepadDisconnected) {
      sim.setSystemPause(true, 'gamepad_disconnect');
      inputRouter.resetAll();
    }
    if (routed.pauseTogglePressed) {
      sim.setSystemPause(!sim.modeManager.isSystemPaused(), 'user');
      inputRouter.resetAll();
    }
    if (routed.debugTogglePressed) {
      debugOverlay.toggle();
    }

    if (!sim.modeManager.isSystemPaused() && !cinematic.isActive()) {
      cameraCtrl.rotateYaw(routed.cameraYawDelta);
      cameraCtrl.applyZoom(routed.zoomDelta);
    }

    // Cancel cut-in immediately if player opens CommandPause or SystemPause
    if (routed.simInput.commandPauseHeld || sim.modeManager.isSystemPaused()) {
      cinematic.cancel();
    }

    const cinematicPose = cinematic.update(realDt);
    sim.setCinematicPause(cinematicPose !== null);

    sim.stepFrame(realDt, routed.simInput);

    // Camera follows dedicated cinematic path during cut-in, or fixed Leader / CommandPause overview otherwise
    const controlled = sim.getControlledUnit();
    cameraCtrl.update(
      sim.modeManager.state.mode,
      controlled.id,
      controlled.role,
      controlled.position,
      sim.partyController.referenceFrame.origin,
      sim.config,
      realDt,
      cinematicPose,
    );

    renderer.syncAndRender(sim, cameraCtrl.camera, realDt);
    combatHUD.render(sim, routed.gamepadConnected, cinematic.active);
    commandHUD.render(sim);
    debugOverlay.render(sim);
    resultOverlay.render(sim);
  });
}

bootstrap();
