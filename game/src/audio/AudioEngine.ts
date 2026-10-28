/**
 * Procedural flight audio.
 *
 * Every sound here is synthesised at runtime from oscillators and filtered
 * noise. No sample library, no recorded music bed, no AI-generated audio —
 * REALISM.md §5 rules out copyrighted mission music and asks for an
 * original score, and the fastest way to guarantee that is to never load a
 * byte of audio at all.
 *
 * The one rule that shapes every method below: **airless bodies carry no
 * sound outside the hull.** The engine and the RCS jets are heard only as
 * structure-borne vibration conducted through the cabin, at a loudness that
 * does not depend on the outside world — that part is the same on Luna and
 * on Venus. Where there IS an atmosphere outside (Mars's thin CO2, Titan's
 * thick N2, Venus's crushing CO2), the same thrust additionally drives a
 * real aerodynamic roar whose loudness and brightness scale with ambient
 * density, because that is the physical difference between flying through
 * nothing and flying through something. This is "the audio identity of the
 * whole game" the design doc asks for, implemented as DSP instead of a
 * sound designer's guess.
 *
 * One `AudioContext` for the whole session. Scenes are created and torn
 * down constantly as the player moves between menu, briefing, flight and
 * result — rebuilding the audio graph on every transition is where clicks,
 * dropouts and "why did the alarm cut off" bugs live, so this module is a
 * session-lifetime singleton that scenes borrow rather than own.
 *
 * Mute is a single master-gain flag on that same singleton, persisted via
 * ../store/settings — a first-time player on a public demo page (itch.io, the
 * web link in a browser tab) needs to be able to silence an engine bed and a
 * master alarm they did not expect the instant they land on the page, and
 * needs that choice to still hold the next time they open it.
 */
import { isMuted as readMutedSetting, setMuted as writeMutedSetting } from "../store/settings";

/** Normal, unmuted master volume. */
const UNMUTED_GAIN = 0.5;

/** Reference density for Earth sea level, kg/m^3. Used only to scale "how much roar". */
const EARTH_SEA_LEVEL_KGM3 = 1.225;

type Grade = "clean" | "hard" | "crash" | "none";
type ContingencyOutcome = "clean" | "damaged" | "aborted" | "lost";

class FlightAudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // --- continuous engine bed -------------------------------------------
  private engineNoiseSrc: AudioBufferSourceNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineRoarGain: GainNode | null = null;
  private structureOsc: OscillatorNode | null = null;
  private structureGain: GainNode | null = null;
  private engineRunning = false;

  // --- master alarm -------------------------------------------------------
  private alarmOsc: OscillatorNode | null = null;
  private alarmLfo: OscillatorNode | null = null;
  private alarmGain: GainNode | null = null;
  private alarmRunning = false;

  // --- caution-light de-dupe -----------------------------------------------
  private chimedIds = new Set<string>();

  // --- mute --------------------------------------------------------------
  // Read once at construction (module load), not lazily inside `unlock()`,
  // so a muted player who taps the menu before their first keypress still
  // sees the badge read "muted" instead of a one-frame flash of "sound on".
  private muted = readMutedSetting();

  /**
   * Create (once) and resume the audio context.
   *
   * Must be called from inside a real user gesture handler — a click or a
   * keydown — because every modern browser refuses to let a page make sound
   * before the user has interacted with it at all. Calling this from a
   * non-gesture context is harmless: the context is simply created
   * suspended and silently stays that way until a gesture calls this again.
   */
  unlock(): void {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!Ctor) return; // No Web Audio support: the game stays silent, never throws.
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : UNMUTED_GAIN;
      this.master.connect(this.ctx.destination);
      this.noiseBuffer = this.buildNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  /** Current mute state, for drawing the toggle badge. */
  isMuted(): boolean {
    return this.muted;
  }

  /** Flip the mute flag, persist it, and apply it immediately. Returns the new state. */
  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** Set the mute flag explicitly, persist it, and apply it immediately. */
  setMuted(muted: boolean): void {
    this.muted = muted;
    writeMutedSetting(muted);
    if (this.master) this.master.gain.value = muted ? 0 : UNMUTED_GAIN;
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const seconds = 2;
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  private noiseSource(): AudioBufferSourceNode | null {
    if (!this.ctx || !this.noiseBuffer) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    return src;
  }

  // -----------------------------------------------------------------------
  // Continuous engine bed, driven once per rendered frame from FlightScene.
  // -----------------------------------------------------------------------

  /**
   * Update the engine's sound for this frame.
   *
   * `throttle` is 0-1, exactly what the HUD shows. `density_kgm3` is the
   * ambient density at the vehicle's current altitude, straight off
   * `FlightState` — zero on Luna and Phobos, ~65 on Venus.
   */
  setThrust(throttle: number, density_kgm3: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;

    if (throttle <= 0.002) {
      this.stopThrust();
      return;
    }

    if (!this.engineRunning) this.startThrustGraph(ctx);
    const now = ctx.currentTime;
    const t = Math.min(1, throttle);

    // Structure-borne component: always present, independent of outside air.
    // A low, slightly-detuning tone that rises with throttle — the thing you
    // would feel through the airframe on the Moon exactly as much as on Mars.
    if (this.structureOsc && this.structureGain) {
      this.structureOsc.frequency.setTargetAtTime(55 + t * 40, now, 0.05);
      this.structureGain.gain.setTargetAtTime(0.05 + t * 0.22, now, 0.08);
    }

    // Atmospheric roar: zero with no air outside, and scales with the square
    // root of density so Titan's thick-but-light nitrogen and Venus's dense
    // CO2 both read as "more air", not just "more mass".
    const roarFactor = Math.sqrt(Math.max(0, density_kgm3) / EARTH_SEA_LEVEL_KGM3);
    if (this.engineRoarGain && this.engineFilter) {
      this.engineRoarGain.gain.setTargetAtTime(roarFactor * t * 0.5, now, 0.08);
      this.engineFilter.frequency.setTargetAtTime(500 + t * 2200, now, 0.08);
    }
  }

  private startThrustGraph(ctx: AudioContext): void {
    this.engineRunning = true;

    const structureOsc = ctx.createOscillator();
    structureOsc.type = "sawtooth";
    const structureGain = ctx.createGain();
    structureGain.gain.value = 0;
    structureOsc.connect(structureGain).connect(this.master!);
    structureOsc.start();
    this.structureOsc = structureOsc;
    this.structureGain = structureGain;

    const noiseSrc = this.noiseSource();
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 800;
    filter.Q.value = 0.7;
    const roarGain = ctx.createGain();
    roarGain.gain.value = 0;
    if (noiseSrc) {
      noiseSrc.connect(filter).connect(roarGain).connect(this.master!);
      noiseSrc.start();
    }
    this.engineNoiseSrc = noiseSrc;
    this.engineFilter = filter;
    this.engineRoarGain = roarGain;
  }

  /** Cuts the engine bed immediately — flame-out, touchdown, or leaving the scene. */
  stopThrust(): void {
    if (!this.engineRunning) return;
    this.engineRunning = false;
    const now = this.ctx?.currentTime ?? 0;

    fadeAndStop(this.structureGain, this.structureOsc, now);
    fadeAndStop(this.engineRoarGain, this.engineNoiseSrc, now);
    this.structureOsc = null;
    this.structureGain = null;
    this.engineNoiseSrc = null;
    this.engineFilter = null;
    this.engineRoarGain = null;
  }

  // -----------------------------------------------------------------------
  // RCS — short structure-borne puffs. Always audible: the jets are bolted
  // to the same hull the pilot is sitting in, atmosphere or not.
  // -----------------------------------------------------------------------

  rcsPuff(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const src = this.noiseSource();
    if (!src) return;
    const filter = ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = 1800;
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(now);
    src.stop(now + 0.1);
  }

  // -----------------------------------------------------------------------
  // Master alarm — latched caution/warning tone, cadence matched to the
  // Annunciator panel's own flash rate so the ear and the eye agree.
  // -----------------------------------------------------------------------

  /** Flashes per second, shared with render/Annunciator.ts's FLASH_HZ. */
  private static readonly ALARM_HZ = 2.5;

  setMasterAlarm(active: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;

    if (!active) {
      if (this.alarmRunning) {
        this.alarmRunning = false;
        const now = ctx.currentTime;
        fadeAndStop(this.alarmGain, this.alarmOsc, now);
        this.alarmLfo?.stop(now + 0.05);
        this.alarmGain = null;
        this.alarmOsc = null;
        this.alarmLfo = null;
      }
      return;
    }

    if (this.alarmRunning) return;
    this.alarmRunning = true;

    const osc = ctx.createOscillator();
    osc.type = "square";
    osc.frequency.value = 900;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    // An LFO toggling the alarm's own gain between silent and on, at the same
    // rate the lamp flashes, is what makes the tone read as "a light ringing"
    // rather than a continuous siren the pilot tunes out in two seconds.
    const lfo = ctx.createOscillator();
    lfo.type = "square";
    lfo.frequency.value = FlightAudioEngine.ALARM_HZ;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.16;
    lfo.connect(lfoGain).connect(gain.gain);

    osc.connect(gain).connect(this.master);
    osc.start();
    lfo.start();

    this.alarmOsc = osc;
    this.alarmGain = gain;
    this.alarmLfo = lfo;
  }

  // -----------------------------------------------------------------------
  // Caution chime — one short attention tone the first instant a NEW lamp
  // lights, separate from the continuous master alarm.
  // -----------------------------------------------------------------------

  /**
   * Call once per frame with the ids currently lit. Chimes once per id, the
   * first time it is ever seen — the panel itself already decides which
   * lamp counts as "fresh" for 2.5 seconds, but that is a visual flash
   * window, not an audio event, and re-triggering a chime every frame a
   * lamp stays fresh would make the cockpit sound like it was falling apart.
   */
  noteActiveFaultIds(ids: readonly string[]): void {
    for (const id of ids) {
      if (this.chimedIds.has(id)) continue;
      this.chimedIds.add(id);
      this.playCautionChime();
    }
  }

  /** Reset the de-dupe set. Call when a new flight starts. */
  resetFaultMemory(): void {
    this.chimedIds.clear();
  }

  private playCautionChime(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const now = ctx.currentTime;
    this.blip(660, now, 0.09, 0.18);
    this.blip(880, now + 0.11, 0.09, 0.18);
  }

  // -----------------------------------------------------------------------
  // Burn-now callout — one shot, fired the instant a coasting descent passes
  // the solver's ignition point without the pilot having throttled up yet.
  // Distinct from the caution chime (which flags a new fault lamp) and from
  // the master alarm (which latches for the rest of the descent): this is a
  // single confident two-tone cue, closer to a flight-director "ignition"
  // call than a warning, because arriving here is the plan working, not a
  // fault.
  // -----------------------------------------------------------------------

  playIgnitionCallout(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const now = ctx.currentTime;
    this.blip(392, now, 0.1, 0.24);
    this.blip(587, now + 0.1, 0.18, 0.28);
  }

  // -----------------------------------------------------------------------
  // Touchdown / crash impact.
  // -----------------------------------------------------------------------

  /**
   * Play the impact for this descent's ending.
   *
   * Impact force transmits through the airframe regardless of what is
   * outside it, so the mechanical thump itself does not depend on
   * atmosphere — but a crash with air outside also kicks up an audible
   * shockwave tail that a vacuum world's silent crater cannot have.
   */
  playTouchdown(grade: Grade, verticalSpeed_ms: number, density_kgm3: number): void {
    this.stopThrust();
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const now = ctx.currentTime;
    const impact = Math.min(1, Math.max(0.2, verticalSpeed_ms / 12));

    if (grade === "clean") {
      this.thump(now, 70, 0.22 * impact, 0.22);
      return;
    }
    if (grade === "hard") {
      this.thump(now, 55, 0.4 * impact, 0.32);
      this.noiseBurst(now + 0.02, 0.18 * impact, 2200, 0.12);
      return;
    }
    if (grade === "crash") {
      this.thump(now, 38, 0.65, 0.5);
      this.noiseBurst(now, 0.5, 4000, 0.3);
      if (density_kgm3 > 0.01) {
        // Airborne shockwave tail — only a world with a medium to carry it.
        this.noiseBurst(now + 0.05, 0.3, 1200, 0.5);
      }
    }
  }

  // -----------------------------------------------------------------------
  // Outcome stingers — flight result and contingency report screens.
  // -----------------------------------------------------------------------

  playOutcome(grade: Grade): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    if (grade === "clean") {
      this.blip(523, now, 0.12, 0.2);
      this.blip(659, now + 0.13, 0.12, 0.2);
      this.blip(784, now + 0.26, 0.16, 0.22);
    } else if (grade === "hard") {
      this.blip(523, now, 0.12, 0.18);
      this.blip(493, now + 0.13, 0.18, 0.2);
    } else {
      this.blip(220, now, 0.3, 0.22);
      this.blip(174, now + 0.16, 0.4, 0.24);
    }
  }

  playContingencyOutcome(outcome: ContingencyOutcome): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    if (outcome === "clean" || outcome === "aborted") {
      this.blip(587, now, 0.12, 0.2);
      this.blip(784, now + 0.13, 0.18, 0.22);
    } else if (outcome === "damaged") {
      this.blip(493, now, 0.12, 0.18);
      this.blip(440, now + 0.13, 0.2, 0.2);
    } else {
      this.blip(220, now, 0.3, 0.22);
      this.blip(146, now + 0.18, 0.45, 0.24);
    }
  }

  /** A short, neutral tick for menu navigation and button presses. */
  playClick(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.blip(760, ctx.currentTime, 0.04, 0.12);
  }

  // -----------------------------------------------------------------------
  // Primitive one-shots shared by the outcome/chime/click methods above.
  // -----------------------------------------------------------------------

  private blip(freq: number, at: number, duration: number, peak: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(gain).connect(this.master);
    osc.start(at);
    osc.stop(at + duration + 0.02);
  }

  private thump(at: number, freq: number, peak: number, duration: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, at);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.5, at + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, peak), at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(gain).connect(this.master);
    osc.start(at);
    osc.stop(at + duration + 0.02);
  }

  private noiseBurst(at: number, peak: number, filterFreq: number, duration: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noiseBuffer) return;
    const src = this.noiseSource();
    if (!src) return;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = filterFreq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0.001, peak), at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(at);
    src.stop(at + duration + 0.02);
  }
}

/** Fade a gain to silence over 60ms, then stop the source feeding it. */
function fadeAndStop(
  gain: GainNode | null,
  source: OscillatorNode | AudioBufferSourceNode | null,
  now: number
): void {
  if (gain) {
    gain.gain.cancelScheduledValues(now);
    gain.gain.setTargetAtTime(0.0001, now, 0.02);
  }
  if (source) {
    try {
      source.stop(now + 0.08);
    } catch {
      // Already stopped or never started — nothing to do.
    }
  }
}

/** One instance for the whole session. Every scene imports this. */
export const audio = new FlightAudioEngine();
