export type ActiveCombatMode = 'LeaderAction' | 'CommandPause' | 'AllyAction';

export interface CombatModeState {
  mode: ActiveCombatMode;
  /** The mode to return to when leaving CommandPause (LeaderAction or AllyAction) */
  resumeMode: 'LeaderAction' | 'AllyAction';
  /** Managed separately from CommandPause (Section 5.1) */
  systemPaused: boolean;
  /** Reason for system pause if active */
  systemPauseReason: 'user' | 'blur' | 'gamepad_disconnect' | null;
}

export class CombatModeManager {
  state: CombatModeState = {
    mode: 'LeaderAction',
    resumeMode: 'LeaderAction',
    systemPaused: false,
    systemPauseReason: null,
  };

  reset(): void {
    this.state = {
      mode: 'LeaderAction',
      resumeMode: 'LeaderAction',
      systemPaused: false,
      systemPauseReason: null,
    };
  }

  isCommandPaused(): boolean {
    return this.state.mode === 'CommandPause';
  }

  isSystemPaused(): boolean {
    return this.state.systemPaused;
  }

  isSimulationFrozen(): boolean {
    return this.state.systemPaused || this.state.mode === 'CommandPause';
  }

  enterCommandPause(): boolean {
    if (this.state.systemPaused || this.state.mode === 'CommandPause') return false;
    this.state.resumeMode = this.state.mode === 'AllyAction' ? 'AllyAction' : 'LeaderAction';
    this.state.mode = 'CommandPause';
    return true;
  }

  exitCommandPause(overrideMode?: 'LeaderAction' | 'AllyAction'): ActiveCombatMode {
    if (this.state.mode !== 'CommandPause') return this.state.mode;
    const next = overrideMode ?? this.state.resumeMode;
    this.state.mode = next;
    this.state.resumeMode = next;
    return next;
  }

  enterAllyAction(): void {
    this.state.mode = 'AllyAction';
    this.state.resumeMode = 'AllyAction';
  }

  returnToLeaderAction(): void {
    this.state.mode = 'LeaderAction';
    this.state.resumeMode = 'LeaderAction';
  }

  setSystemPause(paused: boolean, reason: 'user' | 'blur' | 'gamepad_disconnect' | null = 'user'): void {
    if (paused) {
      this.state.systemPaused = true;
      this.state.systemPauseReason = reason;
    } else {
      this.state.systemPaused = false;
      this.state.systemPauseReason = null;
      // Section 5.1: Cancel CommandPause on resume from SystemPause if needed
      if (this.state.mode === 'CommandPause') {
        this.state.mode = this.state.resumeMode;
      }
    }
  }
}
