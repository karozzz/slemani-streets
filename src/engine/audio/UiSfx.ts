import type { AudioManager } from './AudioManager';

export type UiSoundKind = 'move' | 'select' | 'back' | 'open' | 'error' | 'confirm';

/** Notes (Hz) per sound: soft plucked tones, a gentle rising pair for confirm, a low falling pair for back/error. */
const VOICES: Readonly<Record<UiSoundKind, ReadonlyArray<{ f: number; at: number; gain: number }>>> = {
  move: [{ f: 880, at: 0, gain: 0.05 }],
  select: [
    { f: 660, at: 0, gain: 0.08 },
    { f: 990, at: 0.05, gain: 0.06 },
  ],
  open: [
    { f: 523, at: 0, gain: 0.06 },
    { f: 784, at: 0.06, gain: 0.05 },
  ],
  back: [
    { f: 587, at: 0, gain: 0.06 },
    { f: 440, at: 0.06, gain: 0.05 },
  ],
  error: [
    { f: 220, at: 0, gain: 0.08 },
    { f: 196, at: 0.09, gain: 0.08 },
  ],
  confirm: [
    { f: 523, at: 0, gain: 0.07 },
    { f: 659, at: 0.07, gain: 0.06 },
    { f: 784, at: 0.14, gain: 0.06 },
  ],
};

/** Minimum time between two `move` ticks (s), so holding an arrow key doesn't buzz. */
const MOVE_GAP = 0.045;

/** Short procedural interface sounds on the `ui` bus (no audio files). Silent until the context is unlocked. */
export class UiSfx {
  private lastMove = 0;

  constructor(private readonly manager: AudioManager) {}

  play(kind: UiSoundKind): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('ui');
    if (!ctx || !out || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (kind === 'move') {
      if (now - this.lastMove < MOVE_GAP) return;
      this.lastMove = now;
    }
    for (const v of VOICES[kind]) {
      const t = now + v.at;
      const osc = ctx.createOscillator();
      osc.type = kind === 'error' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(v.f, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(v.gain, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + 0.18);
      osc.onended = () => {
        osc.disconnect();
        g.disconnect();
      };
    }
  }
}
