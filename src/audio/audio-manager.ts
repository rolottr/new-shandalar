/**
 * New Shandalar — Audio Manager
 *
 * Manages:
 *  - Deferred, Firefox/Mobile-safe AudioContext unlock (strictly on completed
 *    `click` / `keydown` events, deferred across 2x requestAnimationFrame +
 *    requestIdleCallback({ timeout: 250 }) — NEVER inside `pointerdown`).
 *  - Compressed Ogg Opus (40k/24k) + AAC M4A (64k/32k) codec selection via
 *    `canPlayType` + `decodeAudioData` probing, memoized failure fallback
 *    (single retry to AAC on unsupported codec/decode error only; NEVER
 *    downloads both codecs in parallel; NEVER retries on mute/autoplay denial).
 *  - Seamless Web Audio `AudioBufferSourceNode` BGM looping (`loopStart = 0`,
 *    `loopEnd = min(buffer.duration, intendedSeconds)` — 80s boss, 75s others),
 *    preserving pause offset modulo `loopEnd`, smooth equal-power crossfades,
 *    and strict memory release (at most 1 current + 1 fading `AudioBuffer`).
 *  - Dramatic voice stinger playback with automatic BGM ducking and a 2.5s
 *    per-ID deduplication window (prevents double-triggered victory voice).
 *  - Zero-latency procedural Web Audio tabletop & RPG SFX with pitch jitter,
 *    a strict -0.49 dBFS brickwall limiter ceiling, and a 6-voice cap.
 *  - LocalStorage-persisted mute / musicVolume / sfxVolume + visibilitychange / pagehide handling.
 */

import {
  publicUrl,
  type MusicTrackId,
  type SfxId,
  type VoiceStingerId,
} from '../contracts/assets.ts';
import type { AudioManagerPort } from '../contracts/content.ts';

export type { AudioManagerPort, MusicTrackId, SfxId, VoiceStingerId };
export type VoiceId = VoiceStingerId;
export type AudioCueId = `music-${MusicTrackId}` | `vo-${VoiceStingerId}`;
export type AudioCodec = 'ogg' | 'm4a';

export interface AudioCodecUrls {
  readonly ogg: string;
  readonly m4a: string;
}

export type AudioUrlResolver = (id: AudioCueId) => AudioCodecUrls;

export interface AudioSettings {
  muted: boolean;
  musicVolume: number;
  sfxVolume: number;
}

export interface AudioState extends AudioSettings {
  unlocked: boolean;
  currentMusic: MusicTrackId | null;
  activeVoice: VoiceId | null;
  hidden: boolean;
}

export interface PlayMusicOptions {
  fadeMs?: number;
  forceRestart?: boolean;
}

export interface PlayVoiceOptions {
  duckFactor?: number;
  interrupt?: boolean;
}

export interface PlaySfxOptions {
  gain?: number;
  pitchJitter?: number;
}

export interface AudioManagerOptions {
  baseUrl?: string;
  urlResolver?: AudioUrlResolver | null;
}

type AudioStateListener = (state: AudioState) => void;

interface ActiveSfxVoice {
  id: number;
  startedAt: number;
  stop: () => void;
}

interface WebAudioBgmSlot {
  kind: 'webaudio';
  track: MusicTrackId;
  buffer: AudioBuffer | null;
  source: AudioBufferSourceNode | null;
  gainNode: GainNode;
  loopEnd: number;
  offsetSec: number;
  startedAtCtxTime: number;
  paused: boolean;
  fadeLevel: number;
  targetFade: number;
  fadeStartLevel: number;
  fadeStartTime: number;
  fadeDurationMs: number;
  stopping: boolean;
}

interface StreamingBgmSlot {
  kind: 'streaming';
  track: MusicTrackId;
  audio: HTMLAudioElement;
  codec: AudioCodec;
  retriedFallback: boolean;
  fadeLevel: number;
  targetFade: number;
  fadeStartLevel: number;
  fadeStartTime: number;
  fadeDurationMs: number;
  stopping: boolean;
}

type BgmSlot = WebAudioBgmSlot | StreamingBgmSlot;

interface ActiveVoicePlayback {
  id: VoiceId;
  controller: AbortController | null;
  source: AudioBufferSourceNode | null;
  audio: HTMLAudioElement | null;
  resolve: () => void;
  cleanupTimer: number | null;
}

const STORAGE_KEY = 'new-shandalar:audio:v1';
const DEFAULT_MUSIC_VOLUME = 0.55;
const DEFAULT_SFX_VOLUME = 0.75;
const MAX_SFX_VOICES = 6;
// -0.49 dBFS linear amplitude ceiling = 10^(-0.49 / 20) ≈ 0.945148
const LIMITER_CEILING = Math.pow(10, -0.49 / 20);
const DEFAULT_CROSSFADE_MS = 1100;
const VOICE_DUCK_FACTOR = 0.28;
const VOICE_DUCK_ATTACK_MS = 120;
const VOICE_DUCK_RELEASE_MS = 460;
const VOICE_DEDUPE_WINDOW_MS = 2500;

export const MUSIC_INTENDED_DURATION_SEC: Readonly<Record<MusicTrackId, number>> = {
  overworld: 75,
  town: 75,
  duel: 75,
  dungeon: 75,
  boss: 80,
};

export const MUSIC_URLS: Record<MusicTrackId, string> = {
  overworld: '/assets/audio/music-overworld.ogg',
  town: '/assets/audio/music-town.ogg',
  duel: '/assets/audio/music-duel.ogg',
  dungeon: '/assets/audio/music-dungeon.ogg',
  boss: '/assets/audio/music-boss.ogg',
};

export const VOICE_URLS: Record<VoiceId, string> = {
  siege: '/assets/audio/vo-siege.ogg',
  alsadim: '/assets/audio/vo-alsadim.ogg',
  starcryst: '/assets/audio/vo-starcryst.ogg',
  skavius: '/assets/audio/vo-skavius.ogg',
  kzzyn: '/assets/audio/vo-kzzyn.ogg',
  morgane: '/assets/audio/vo-morgane.ogg',
  arzakon: '/assets/audio/vo-arzakon.ogg',
  victory: '/assets/audio/vo-victory.ogg',
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function wrapOffset(offsetSec: number, loopEnd: number): number {
  if (!Number.isFinite(offsetSec) || !Number.isFinite(loopEnd) || loopEnd <= 0) return 0;
  return ((offsetSec % loopEnd) + loopEnd) % loopEnd;
}

function scheduleIdle(fn: () => void, timeoutMs = 250): void {
  if (typeof window === 'undefined') {
    fn();
    return;
  }
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof win.requestIdleCallback === 'function') {
    win.requestIdleCallback(() => fn(), { timeout: timeoutMs });
  } else {
    window.setTimeout(fn, 32);
  }
}

/**
 * Defer audio unlock across 2x requestAnimationFrame + requestIdleCallback({ timeout: 250 })
 * so Firefox & mobile browsers never stall or reject AudioContext creation during click paint.
 */
function scheduleDeferredUnlock(fn: () => void): void {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    fn();
    return;
  }
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      scheduleIdle(fn, 250);
    });
  });
}

function createCeilingCurve(ceiling: number): Float32Array<ArrayBuffer> {
  const samples = 2048;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  // Smooth soft-knee saturation approaching exact `ceiling` (-0.49 dBFS)
  const kneeStart = ceiling * 0.86;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    const ax = Math.abs(x);
    let y: number;
    if (ax <= kneeStart) {
      y = x;
    } else {
      const excess = (ax - kneeStart) / (1 - kneeStart);
      const shaped = kneeStart + (ceiling - kneeStart) * Math.tanh(excess * 1.8);
      y = Math.sign(x) * Math.min(ceiling, shaped);
    }
    curve[i] = y;
  }
  return curve;
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof DOMException
      ? err.name === 'AbortError'
      : typeof err === 'object' &&
        err !== null &&
        'name' in err &&
        (err as { name?: unknown }).name === 'AbortError'
  );
}

export class AudioManager implements AudioManagerPort {
  private settings: AudioSettings;
  private ctx: AudioContext | null = null;
  private sfxMasterGain: GainNode | null = null;
  private sfxBusInput: GainNode | null = null;
  private bgmDuckGain: GainNode | null = null;
  private bgmMasterGain: GainNode | null = null;
  private voiceMasterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private unlocked = false;
  private unlockScheduled = false;
  private unlockResolvers: Array<() => void> = [];
  private listenersInstalled = false;
  private pageHidden = false;

  private preferredCodec: AudioCodec | null = null;
  private failedCodecs = new Set<AudioCodec>();

  private currentMusic: MusicTrackId | null = null;
  private pendingMusic: { track: MusicTrackId; opts?: PlayMusicOptions } | null = null;
  private pendingBgmLoad: {
    track: MusicTrackId;
    token: number;
    controller: AbortController;
  } | null = null;
  private bgmLoadToken = 0;
  private bgmSlots: BgmSlot[] = [];
  private fadeRafId: number | null = null;

  private duckLevel = 1;
  private duckStartLevel = 1;
  private duckTarget = 1;
  private duckStartTime = 0;
  private duckDurationMs = 0;

  private activeVoice: ActiveVoicePlayback | null = null;
  private lastVoicePlayedAt = new Map<VoiceId, number>();

  private activeVoices = new Set<ActiveSfxVoice>();
  private nextVoiceSeq = 1;

  private stateListeners = new Set<AudioStateListener>();
  private baseUrl: string;
  private urlResolver: AudioUrlResolver | null = null;

  private readonly handleUnlockGesture: () => void;
  private readonly handleVisibilityChange: () => void;
  private readonly handlePageHide: () => void;
  private readonly handlePageShow: () => void;

  constructor(baseUrlOrOptions: string | AudioManagerOptions = '') {
    if (typeof baseUrlOrOptions === 'string') {
      this.baseUrl = baseUrlOrOptions.replace(/\/+$/, '');
      this.urlResolver = null;
    } else {
      this.baseUrl = (baseUrlOrOptions.baseUrl ?? '').replace(/\/+$/, '');
      this.urlResolver = baseUrlOrOptions.urlResolver ?? null;
    }

    this.settings = this.loadSettings();
    this.pageHidden = typeof document !== 'undefined' ? Boolean(document.hidden) : false;

    this.handleUnlockGesture = () => {
      this.requestDeferredUnlock();
    };
    this.handleVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      this.setHidden(Boolean(document.hidden));
    };
    this.handlePageHide = () => {
      this.setHidden(true);
    };
    this.handlePageShow = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        this.setHidden(false);
      }
    };

    this.installLifecycleListeners();
  }

  public setAudioUrlResolver(resolver: AudioUrlResolver | null): void {
    this.urlResolver = resolver;
  }

  private resolveCodecUrls(cueId: AudioCueId): AudioCodecUrls {
    if (this.urlResolver) {
      return this.urlResolver(cueId);
    }
    const oggRel = `assets/audio/${cueId}.ogg`;
    const m4aRel = `assets/audio/${cueId}.m4a`;
    if (this.baseUrl) {
      return {
        ogg: `${this.baseUrl}/${oggRel}`,
        m4a: `${this.baseUrl}/${m4aRel}`,
      };
    }
    return {
      ogg: publicUrl(oggRel),
      m4a: publicUrl(m4aRel),
    };
  }

  private selectInitialCodec(): AudioCodec {
    if (this.failedCodecs.has('ogg')) return 'm4a';
    if (this.preferredCodec !== null) return this.preferredCodec;

    if (typeof Audio !== 'undefined') {
      try {
        const probe = new Audio();
        const support = probe.canPlayType('audio/ogg; codecs="opus"');
        this.preferredCodec = support === 'probably' || support === 'maybe' ? 'ogg' : 'm4a';
      } catch {
        this.preferredCodec = 'm4a';
      }
    } else {
      this.preferredCodec = 'ogg';
    }
    return this.preferredCodec;
  }

  private isConstrainedDevice(): boolean {
    if (typeof navigator === 'undefined') return false;
    const nav = navigator as Navigator & { deviceMemory?: number };
    return typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 1;
  }

  private installLifecycleListeners(): void {
    if (this.listenersInstalled || typeof window === 'undefined') return;
    this.listenersInstalled = true;

    // Strictly completed `click` and `keydown` — NEVER `pointerdown`!
    window.addEventListener('click', this.handleUnlockGesture, { capture: true, passive: true });
    window.addEventListener('keydown', this.handleUnlockGesture, { capture: true, passive: true });

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange, { passive: true });
    }
    window.addEventListener('pagehide', this.handlePageHide, { passive: true });
    window.addEventListener('pageshow', this.handlePageShow, { passive: true });
  }

  public dispose(): void {
    if (typeof window !== 'undefined' && this.listenersInstalled) {
      window.removeEventListener('click', this.handleUnlockGesture, { capture: true });
      window.removeEventListener('keydown', this.handleUnlockGesture, { capture: true });
      window.removeEventListener('pagehide', this.handlePageHide);
      window.removeEventListener('pageshow', this.handlePageShow);
    }
    if (typeof document !== 'undefined' && this.listenersInstalled) {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.listenersInstalled = false;

    if (this.fadeRafId !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(this.fadeRafId);
      this.fadeRafId = null;
    }

    this.cancelPendingBgmLoad();
    this.stopVoice();
    for (const slot of this.bgmSlots) {
      this.destroyBgmSlot(slot);
    }
    this.bgmSlots = [];
    this.currentMusic = null;
    this.pendingMusic = null;

    for (const v of this.activeVoices) {
      v.stop();
    }
    this.activeVoices.clear();
    this.lastVoicePlayedAt.clear();

    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.sfxMasterGain = null;
      this.sfxBusInput = null;
      this.bgmDuckGain = null;
      this.bgmMasterGain = null;
      this.voiceMasterGain = null;
      this.noiseBuffer = null;
    }
    this.stateListeners.clear();
  }

  /**
   * Requests the Firefox/mobile-safe deferred unlock (`2x rAF + rIC`).
   * Safe to call from a `click` or `keydown` handler.
   */
  public unlock(): Promise<void> {
    if (this.unlocked) return Promise.resolve();
    return new Promise((resolve) => {
      this.unlockResolvers.push(resolve);
      this.requestDeferredUnlock();
    });
  }

  public unlockFromGesture(): void {
    this.requestDeferredUnlock();
  }

  private requestDeferredUnlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended' && !this.pageHidden) {
        void this.ctx.resume().catch(() => {});
      }
      this.flushUnlockResolvers();
      return;
    }
    if (this.unlockScheduled) return;
    this.unlockScheduled = true;

    scheduleDeferredUnlock(() => {
      this.unlockScheduled = false;
      this.performUnlock();
    });
  }

  private performUnlock(): void {
    if (this.unlocked) {
      this.flushUnlockResolvers();
      return;
    }

    this.ensureAudioContext();
    if (this.ctx && this.ctx.state === 'suspended' && !this.pageHidden) {
      void this.ctx.resume().catch(() => {});
    }

    this.unlocked = true;
    // Unlock gestures are no longer needed once unlocked.
    if (typeof window !== 'undefined') {
      window.removeEventListener('click', this.handleUnlockGesture, { capture: true });
      window.removeEventListener('keydown', this.handleUnlockGesture, { capture: true });
    }

    this.flushUnlockResolvers();

    if (this.pendingMusic && !this.pageHidden && !this.settings.muted) {
      const pending = this.pendingMusic;
      this.pendingMusic = null;
      this.startBgmTrack(pending.track, pending.opts);
    } else if (!this.pageHidden && !this.settings.muted) {
      this.resumeActiveBgmSlots();
    }

    this.emitState();
  }

  private flushUnlockResolvers(): void {
    if (this.unlockResolvers.length === 0) return;
    const pending = this.unlockResolvers.splice(0);
    for (const resolve of pending) {
      resolve();
    }
  }

  private ensureAudioContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;

    const AudioCtx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx({ latencyHint: 'interactive' });

      // SFX bus: sfxBusInput -> sfxMasterGain -> compressor -> -0.49 dBFS limiter -> destination
      const busInput = ctx.createGain();
      busInput.gain.value = 1;

      const sfxMasterGain = ctx.createGain();
      sfxMasterGain.gain.value = this.settings.muted || this.pageHidden ? 0 : this.settings.sfxVolume;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-6, ctx.currentTime);
      compressor.knee.setValueAtTime(6, ctx.currentTime);
      compressor.ratio.setValueAtTime(12, ctx.currentTime);
      compressor.attack.setValueAtTime(0.002, ctx.currentTime);
      compressor.release.setValueAtTime(0.08, ctx.currentTime);

      const ceilingLimiter = ctx.createWaveShaper();
      ceilingLimiter.curve = createCeilingCurve(LIMITER_CEILING);
      ceilingLimiter.oversample = '2x';

      busInput.connect(sfxMasterGain);
      sfxMasterGain.connect(compressor);
      compressor.connect(ceilingLimiter);
      ceilingLimiter.connect(ctx.destination);

      // Dedicated BGM bus: slot.gainNode -> bgmDuckGain -> bgmMasterGain -> destination
      const bgmDuckGain = ctx.createGain();
      bgmDuckGain.gain.value = this.duckLevel;

      const bgmMasterGain = ctx.createGain();
      bgmMasterGain.gain.value =
        this.settings.muted || this.pageHidden ? 0 : this.settings.musicVolume;

      bgmDuckGain.connect(bgmMasterGain);
      bgmMasterGain.connect(ctx.destination);

      // Dedicated Voice bus: voiceSource -> voiceMasterGain -> destination
      const voiceMasterGain = ctx.createGain();
      voiceMasterGain.gain.value =
        this.settings.muted || this.pageHidden ? 0 : this.settings.sfxVolume;
      voiceMasterGain.connect(ctx.destination);

      this.ctx = ctx;
      this.sfxBusInput = busInput;
      this.sfxMasterGain = sfxMasterGain;
      this.bgmDuckGain = bgmDuckGain;
      this.bgmMasterGain = bgmMasterGain;
      this.voiceMasterGain = voiceMasterGain;
      this.noiseBuffer = this.buildNoiseBuffer(ctx);
      return ctx;
    } catch {
      return null;
    }
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 1.5);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Deterministic xorshift32 white noise so buffer builds fast & clean
    let seed = 0x5f3759df;
    for (let i = 0; i < length; i++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      data[i] = ((seed >>> 0) / 0xffffffff) * 2 - 1;
    }
    return buffer;
  }

  // ---------------------------------------------------------------------------
  // Single-Codec Fetch + Decode with Memoized AAC Fallback
  // ---------------------------------------------------------------------------

  private async fetchAndDecodeSingleCodec(
    ctx: AudioContext,
    cueId: AudioCueId,
    codec: AudioCodec,
    signal: AbortSignal
  ): Promise<
    | { ok: true; buffer: AudioBuffer }
    | { ok: false; kind: 'abort' | 'network' | 'decode' }
  > {
    const urls = this.resolveCodecUrls(cueId);
    const url = urls[codec];

    let arrayBuffer: ArrayBuffer;
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) {
        return { ok: false, kind: 'network' };
      }
      arrayBuffer = await res.arrayBuffer();
    } catch (err) {
      if (signal.aborted || isAbortError(err)) {
        return { ok: false, kind: 'abort' };
      }
      return { ok: false, kind: 'network' };
    }

    if (signal.aborted) {
      return { ok: false, kind: 'abort' };
    }

    try {
      const buffer = await ctx.decodeAudioData(arrayBuffer);
      if (signal.aborted) {
        return { ok: false, kind: 'abort' };
      }
      return { ok: true, buffer };
    } catch (err) {
      if (signal.aborted || isAbortError(err)) {
        return { ok: false, kind: 'abort' };
      }
      return { ok: false, kind: 'decode' };
    }
  }

  /**
   * Downloads and decodes ONLY one codec URL at a time.
   * On an unsupported codec / decodeAudioData failure for `'ogg'`, memoizes `'ogg'`
   * as unsupported and retries `'m4a'` ONCE. Never retries on abort, mute, or autoplay.
   */
  private async fetchAndDecodeCue(
    ctx: AudioContext,
    cueId: AudioCueId,
    signal: AbortSignal
  ): Promise<AudioBuffer | null> {
    const primary = this.selectInitialCodec();
    if (this.failedCodecs.has(primary)) {
      return null;
    }

    const first = await this.fetchAndDecodeSingleCodec(ctx, cueId, primary, signal);
    if (first.ok) {
      return first.buffer;
    }
    if (first.kind === 'abort') {
      return null;
    }

    if (first.kind === 'decode' && primary === 'ogg' && !this.failedCodecs.has('m4a')) {
      this.failedCodecs.add('ogg');
      this.preferredCodec = 'm4a';
      const fallback = await this.fetchAndDecodeSingleCodec(ctx, cueId, 'm4a', signal);
      if (fallback.ok) {
        return fallback.buffer;
      }
      if (fallback.kind === 'decode') {
        this.failedCodecs.add('m4a');
      }
      return null;
    }

    if (first.kind === 'decode') {
      this.failedCodecs.add(primary);
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Settings & Persistence
  // ---------------------------------------------------------------------------

  private loadSettings(): AudioSettings {
    const fallback: AudioSettings = {
      muted: false,
      musicVolume: DEFAULT_MUSIC_VOLUME,
      sfxVolume: DEFAULT_SFX_VOLUME,
    };
    if (typeof window === 'undefined') return fallback;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw) as Partial<AudioSettings>;
      return {
        muted: typeof parsed.muted === 'boolean' ? parsed.muted : fallback.muted,
        musicVolume:
          typeof parsed.musicVolume === 'number'
            ? clamp01(parsed.musicVolume)
            : fallback.musicVolume,
        sfxVolume:
          typeof parsed.sfxVolume === 'number' ? clamp01(parsed.sfxVolume) : fallback.sfxVolume,
      };
    } catch {
      return fallback;
    }
  }

  private saveSettings(): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // Ignore quota / private-browsing storage errors.
    }
  }

  public getState(): AudioState {
    return {
      ...this.settings,
      unlocked: this.unlocked,
      currentMusic: this.currentMusic,
      activeVoice: this.activeVoice?.id ?? null,
      hidden: this.pageHidden,
    };
  }

  public subscribe(listener: AudioStateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.getState());
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private emitState(): void {
    const snapshot = this.getState();
    for (const listener of this.stateListeners) {
      try {
        listener(snapshot);
      } catch {
        // Never allow subscriber errors to break audio scheduling.
      }
    }
  }

  public isMuted(): boolean {
    return this.settings.muted;
  }

  public setMuted(muted: boolean): void {
    const next = Boolean(muted);
    if (this.settings.muted === next) return;
    this.settings.muted = next;
    this.saveSettings();
    this.applyVolumesImmediate();

    if (!next && this.unlocked && !this.pageHidden && this.pendingMusic) {
      const pending = this.pendingMusic;
      this.pendingMusic = null;
      this.startBgmTrack(pending.track, pending.opts);
    }

    this.emitState();
  }

  public toggleMute(): boolean {
    this.setMuted(!this.settings.muted);
    return this.settings.muted;
  }

  public getMusicVolume(): number {
    return this.settings.musicVolume;
  }

  public setMusicVolume(volume: number): void {
    const next = clamp01(volume);
    if (Math.abs(this.settings.musicVolume - next) < 0.001) return;
    this.settings.musicVolume = next;
    this.saveSettings();
    this.applyVolumesImmediate();
    this.emitState();
  }

  public getSfxVolume(): number {
    return this.settings.sfxVolume;
  }

  public setSfxVolume(volume: number): void {
    const next = clamp01(volume);
    if (Math.abs(this.settings.sfxVolume - next) < 0.001) return;
    this.settings.sfxVolume = next;
    this.saveSettings();
    this.applyVolumesImmediate();
    this.emitState();
  }

  private setHidden(hidden: boolean): void {
    if (this.pageHidden === hidden) return;
    this.pageHidden = hidden;

    if (hidden) {
      this.pauseActiveBgmSlots();
      if (this.activeVoice?.audio) {
        try {
          this.activeVoice.audio.pause();
        } catch {
          // ignore
        }
      }
      if (this.ctx && this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {});
      }
    } else if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      if (this.pendingMusic && !this.settings.muted) {
        const pending = this.pendingMusic;
        this.pendingMusic = null;
        this.startBgmTrack(pending.track, pending.opts);
      } else {
        this.resumeActiveBgmSlots();
      }
      if (this.activeVoice?.audio && !this.activeVoice.audio.ended) {
        void this.activeVoice.audio.play().catch(() => {});
      }
    }

    this.applyVolumesImmediate();
    this.emitState();
  }

  private pauseActiveBgmSlots(): void {
    for (const slot of this.bgmSlots) {
      if (slot.kind === 'webaudio') {
        if (!slot.paused && slot.source && this.ctx) {
          const elapsed = Math.max(0, this.ctx.currentTime - slot.startedAtCtxTime);
          slot.offsetSec = wrapOffset(slot.offsetSec + elapsed, slot.loopEnd);
          try {
            slot.source.stop();
          } catch {
            // ignore
          }
          try {
            slot.source.disconnect();
          } catch {
            // ignore
          }
          slot.source = null;
          slot.paused = true;
        }
      } else {
        try {
          slot.audio.pause();
        } catch {
          // ignore
        }
      }
    }
  }

  private resumeActiveBgmSlots(): void {
    for (const slot of this.bgmSlots) {
      if (slot.stopping) continue;
      if (slot.kind === 'webaudio') {
        if (slot.paused && slot.buffer && this.ctx) {
          this.startWebAudioSlotSource(this.ctx, slot);
        }
      } else if (slot.audio.paused) {
        void slot.audio.play().catch(() => {});
      }
    }
  }

  private applyVolumesImmediate(): void {
    const effectiveSfx = this.settings.muted || this.pageHidden ? 0 : this.settings.sfxVolume;
    const effectiveMusicMaster =
      this.settings.muted || this.pageHidden ? 0 : this.settings.musicVolume;

    if (this.ctx) {
      const t = this.ctx.currentTime;
      if (this.sfxMasterGain) {
        this.sfxMasterGain.gain.setTargetAtTime(effectiveSfx, t, 0.015);
      }
      if (this.voiceMasterGain) {
        this.voiceMasterGain.gain.setTargetAtTime(effectiveSfx, t, 0.015);
      }
      if (this.bgmMasterGain) {
        this.bgmMasterGain.gain.setTargetAtTime(effectiveMusicMaster, t, 0.015);
      }
      if (this.bgmDuckGain) {
        this.bgmDuckGain.gain.setTargetAtTime(this.duckLevel, t, 0.015);
      }
    }

    const effectiveStreamingBase = effectiveMusicMaster * this.duckLevel;
    for (const slot of this.bgmSlots) {
      if (slot.kind === 'webaudio') {
        if (this.ctx) {
          slot.gainNode.gain.setValueAtTime(clamp01(slot.fadeLevel), this.ctx.currentTime);
        }
      } else {
        slot.audio.volume = clamp01(effectiveStreamingBase * slot.fadeLevel);
      }
    }

    if (this.activeVoice?.audio) {
      this.activeVoice.audio.volume = clamp01(effectiveSfx);
    }
  }

  // ---------------------------------------------------------------------------
  // Seamless Web Audio Crossfading BGM
  // ---------------------------------------------------------------------------

  public playMusic(track: MusicTrackId | null, options?: PlayMusicOptions): void {
    if (track === null) {
      this.stopMusic(options?.fadeMs ?? DEFAULT_CROSSFADE_MS);
      return;
    }

    if (
      !options?.forceRestart &&
      this.currentMusic === track &&
      (this.pendingMusic?.track === track ||
        this.pendingBgmLoad?.track === track ||
        this.bgmSlots.some((s) => s.track === track && !s.stopping))
    ) {
      return;
    }

    this.currentMusic = track;

    if (!this.unlocked || this.pageHidden || this.settings.muted) {
      this.cancelPendingBgmLoad();
      this.pendingMusic = { track, opts: options };
      if (this.bgmSlots.length > 0) {
        this.fadeOutAllSlots(this.pageHidden ? 0 : (options?.fadeMs ?? 300));
      }
      this.emitState();
      return;
    }

    this.pendingMusic = null;
    this.startBgmTrack(track, options);
    this.emitState();
  }

  public stopMusic(fadeMs = DEFAULT_CROSSFADE_MS): void {
    this.currentMusic = null;
    this.pendingMusic = null;
    this.cancelPendingBgmLoad();
    this.fadeOutAllSlots(fadeMs);
    this.emitState();
  }

  private cancelPendingBgmLoad(): void {
    if (!this.pendingBgmLoad) return;
    this.pendingBgmLoad.controller.abort();
    this.pendingBgmLoad = null;
  }

  private destroyBgmSlot(slot: BgmSlot): void {
    if (slot.kind === 'webaudio') {
      if (slot.source) {
        try {
          slot.source.stop();
        } catch {
          // ignore
        }
        try {
          slot.source.disconnect();
        } catch {
          // ignore
        }
        slot.source = null;
      }
      try {
        slot.gainNode.disconnect();
      } catch {
        // ignore
      }
      // Explicitly release decoded Float32 AudioBuffer memory (~28.8 MB per track)
      slot.buffer = null;
    } else {
      try {
        slot.audio.pause();
        slot.audio.currentTime = 0;
        slot.audio.removeAttribute('src');
        slot.audio.load();
      } catch {
        // ignore
      }
    }
  }

  private fadeOutAllSlots(fadeMs: number): void {
    const dur = Math.max(0, fadeMs);
    if (dur === 0) {
      for (const slot of this.bgmSlots) {
        this.destroyBgmSlot(slot);
      }
      this.bgmSlots = [];
      return;
    }
    const t = nowMs();
    for (const slot of this.bgmSlots) {
      slot.stopping = true;
      slot.fadeStartLevel = slot.fadeLevel;
      slot.targetFade = 0;
      slot.fadeStartTime = t;
      slot.fadeDurationMs = dur;
    }
    this.ensureFadeLoop();
  }

  /**
   * Enforce the memory cap of at most 1 current + 1 fading decoded buffer.
   * Before adding a new slot, immediately destroy any already-stopping slots
   * beyond a single outgoing crossfade candidate.
   */
  private trimExcessStoppingSlots(maxRetained: number): void {
    while (this.bgmSlots.length > maxRetained) {
      let dropIdx = this.bgmSlots.findIndex((s) => s.stopping);
      if (dropIdx === -1) dropIdx = 0;
      const [removed] = this.bgmSlots.splice(dropIdx, 1);
      if (removed) {
        this.destroyBgmSlot(removed);
      }
    }
  }

  private startWebAudioSlotSource(ctx: AudioContext, slot: WebAudioBgmSlot): void {
    if (!slot.buffer) return;
    if (slot.source) {
      try {
        slot.source.stop();
        slot.source.disconnect();
      } catch {
        // ignore
      }
      slot.source = null;
    }

    const source = ctx.createBufferSource();
    source.buffer = slot.buffer;
    source.loop = true;
    source.loopStart = 0;
    source.loopEnd = slot.loopEnd;
    source.connect(slot.gainNode);

    const startOffset = wrapOffset(slot.offsetSec, slot.loopEnd);
    source.start(0, startOffset);
    slot.source = source;
    slot.offsetSec = startOffset;
    slot.startedAtCtxTime = ctx.currentTime;
    slot.paused = false;
  }

  private startBgmTrack(track: MusicTrackId, options?: PlayMusicOptions): void {
    const fadeMs = Math.max(0, options?.fadeMs ?? DEFAULT_CROSSFADE_MS);
    const t = nowMs();

    // Reuse an existing in-memory slot for this track if still crossfading out
    let reusedSlot: BgmSlot | null = null;
    for (const slot of this.bgmSlots) {
      if (slot.track === track && !options?.forceRestart && !reusedSlot) {
        reusedSlot = slot;
        slot.stopping = false;
        slot.fadeStartLevel = slot.fadeLevel;
        slot.targetFade = 1;
        slot.fadeStartTime = t;
        slot.fadeDurationMs = fadeMs;
        if (slot.kind === 'webaudio') {
          if (slot.paused && slot.buffer && this.ctx) {
            this.startWebAudioSlotSource(this.ctx, slot);
          }
        } else if (slot.audio.paused) {
          void slot.audio.play().catch(() => {});
        }
      } else {
        slot.stopping = true;
        slot.fadeStartLevel = slot.fadeLevel;
        slot.targetFade = 0;
        slot.fadeStartTime = t;
        slot.fadeDurationMs = fadeMs;
      }
    }

    if (reusedSlot) {
      this.cancelPendingBgmLoad();
      this.applyVolumesImmediate();
      this.ensureFadeLoop();
      return;
    }

    // Cancel any obsolete in-flight track download
    this.cancelPendingBgmLoad();

    const ctx = this.isConstrainedDevice() ? null : this.ensureAudioContext();
    if (!ctx || !this.bgmDuckGain) {
      this.startStreamingBgmTrack(track, fadeMs, options);
      return;
    }

    // Keep at most 1 active slot while loading the new track so memory never exceeds 2 buffers
    this.trimExcessStoppingSlots(1);

    const token = ++this.bgmLoadToken;
    const controller = new AbortController();
    this.pendingBgmLoad = { track, token, controller };

    const cueId: AudioCueId = `music-${track}`;
    void this.fetchAndDecodeCue(ctx, cueId, controller.signal).then((buffer) => {
      if (this.pendingBgmLoad?.token === token) {
        this.pendingBgmLoad = null;
      }
      if (!buffer) return;
      if (token !== this.bgmLoadToken || this.currentMusic !== track) {
        // Discarded because another track became active while decoding
        return;
      }
      if (!this.unlocked || this.pageHidden || this.settings.muted || !this.ctx || !this.bgmDuckGain) {
        this.pendingMusic = { track, opts: options };
        return;
      }

      // Enforce at most 1 fading slot alongside the new current slot
      this.trimExcessStoppingSlots(1);

      const startTime = nowMs();
      for (const existing of this.bgmSlots) {
        existing.stopping = true;
        existing.fadeStartLevel = existing.fadeLevel;
        existing.targetFade = 0;
        existing.fadeStartTime = startTime;
        existing.fadeDurationMs = fadeMs;
      }

      const gainNode = this.ctx.createGain();
      const initialFade = fadeMs === 0 ? 1 : 0;
      gainNode.gain.setValueAtTime(initialFade, this.ctx.currentTime);
      gainNode.connect(this.bgmDuckGain);

      const intendedSec = MUSIC_INTENDED_DURATION_SEC[track];
      const loopEnd = Math.min(buffer.duration, intendedSec);

      const slot: WebAudioBgmSlot = {
        kind: 'webaudio',
        track,
        buffer,
        source: null,
        gainNode,
        loopEnd,
        offsetSec: 0,
        startedAtCtxTime: this.ctx.currentTime,
        paused: true,
        fadeLevel: initialFade,
        targetFade: 1,
        fadeStartLevel: initialFade,
        fadeStartTime: startTime,
        fadeDurationMs: fadeMs,
        stopping: false,
      };

      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      this.startWebAudioSlotSource(this.ctx, slot);
      this.bgmSlots.push(slot);
      this.applyVolumesImmediate();
      this.ensureFadeLoop();
    });
  }

  private startStreamingBgmTrack(
    track: MusicTrackId,
    fadeMs: number,
    options?: PlayMusicOptions
  ): void {
    if (typeof Audio === 'undefined') return;

    this.trimExcessStoppingSlots(1);
    const t = nowMs();
    for (const existing of this.bgmSlots) {
      existing.stopping = true;
      existing.fadeStartLevel = existing.fadeLevel;
      existing.targetFade = 0;
      existing.fadeStartTime = t;
      existing.fadeDurationMs = fadeMs;
    }

    const cueId: AudioCueId = `music-${track}`;
    const codec = this.selectInitialCodec();
    const urls = this.resolveCodecUrls(cueId);
    const audio = new Audio(urls[codec]);
    audio.loop = true;
    audio.preload = 'auto';
    audio.volume = 0;

    const slot: StreamingBgmSlot = {
      kind: 'streaming',
      track,
      audio,
      codec,
      retriedFallback: false,
      fadeLevel: fadeMs === 0 ? 1 : 0,
      targetFade: 1,
      fadeStartLevel: fadeMs === 0 ? 1 : 0,
      fadeStartTime: t,
      fadeDurationMs: fadeMs,
      stopping: false,
    };

    // Single fallback to AAC ONLY on media decode/format error for Ogg (never on mute/autoplay)
    audio.addEventListener('error', () => {
      if (slot.stopping || slot.retriedFallback) return;
      if (slot.codec === 'ogg' && !this.failedCodecs.has('m4a')) {
        slot.retriedFallback = true;
        slot.codec = 'm4a';
        this.failedCodecs.add('ogg');
        this.preferredCodec = 'm4a';
        audio.src = this.resolveCodecUrls(cueId).m4a;
        if (!this.pageHidden && !this.settings.muted) {
          void audio.play().catch(() => {});
        }
      }
    });

    this.bgmSlots.push(slot);
    if (!this.pageHidden && !this.settings.muted) {
      void audio.play().catch(() => {
        if (!this.unlocked) {
          this.pendingMusic = { track, opts: options };
        }
      });
    }

    this.applyVolumesImmediate();
    this.ensureFadeLoop();
  }

  private setDuckTarget(target: number, durationMs: number): void {
    this.duckStartLevel = this.duckLevel;
    this.duckTarget = clamp01(target);
    this.duckStartTime = nowMs();
    this.duckDurationMs = Math.max(0, durationMs);
    this.ensureFadeLoop();
  }

  private ensureFadeLoop(): void {
    if (this.fadeRafId !== null || typeof window === 'undefined') return;
    const step = () => {
      this.fadeRafId = null;
      const t = nowMs();
      let needsMoreFrames = false;

      // Update ducking envelope
      if (this.duckDurationMs > 0 && Math.abs(this.duckLevel - this.duckTarget) > 0.001) {
        const progress = Math.min(1, (t - this.duckStartTime) / this.duckDurationMs);
        this.duckLevel =
          this.duckStartLevel + (this.duckTarget - this.duckStartLevel) * progress;
        if (progress < 1) {
          needsMoreFrames = true;
        } else {
          this.duckLevel = this.duckTarget;
        }
      } else {
        this.duckLevel = this.duckTarget;
      }

      if (this.ctx && this.bgmDuckGain) {
        this.bgmDuckGain.gain.setValueAtTime(clamp01(this.duckLevel), this.ctx.currentTime);
      }

      const effectiveStreamingBase =
        this.settings.muted || this.pageHidden ? 0 : this.settings.musicVolume * this.duckLevel;

      const remainingSlots: BgmSlot[] = [];
      for (const slot of this.bgmSlots) {
        if (slot.fadeDurationMs <= 0) {
          slot.fadeLevel = slot.targetFade;
        } else {
          const progress = Math.min(1, (t - slot.fadeStartTime) / slot.fadeDurationMs);
          // Smooth equal-power-ish cosine curve
          const eased = 0.5 - 0.5 * Math.cos(progress * Math.PI);
          slot.fadeLevel =
            slot.fadeStartLevel + (slot.targetFade - slot.fadeStartLevel) * eased;
          if (progress < 1) {
            needsMoreFrames = true;
          } else {
            slot.fadeLevel = slot.targetFade;
          }
        }

        if (slot.kind === 'webaudio') {
          if (this.ctx) {
            slot.gainNode.gain.setValueAtTime(clamp01(slot.fadeLevel), this.ctx.currentTime);
          }
        } else {
          slot.audio.volume = clamp01(effectiveStreamingBase * slot.fadeLevel);
        }

        if (slot.stopping && slot.fadeLevel <= 0.002) {
          this.destroyBgmSlot(slot);
        } else {
          remainingSlots.push(slot);
        }
      }
      this.bgmSlots = remainingSlots;

      if (needsMoreFrames) {
        this.fadeRafId = window.requestAnimationFrame(step);
      }
    };

    this.fadeRafId = window.requestAnimationFrame(step);
  }

  // ---------------------------------------------------------------------------
  // Voice Stingers with Automatic BGM Ducking & 2.5s Deduplication
  // ---------------------------------------------------------------------------

  public playVoice(rawId: VoiceId | `vo-${VoiceId}`, options?: PlayVoiceOptions): Promise<void> {
    const id = (rawId.startsWith('vo-') ? rawId.slice(3) : rawId) as VoiceId;
    if (!(id in VOICE_URLS)) return Promise.resolve();
    if (!this.unlocked || this.pageHidden) return Promise.resolve();
    if (this.settings.muted || this.settings.sfxVolume <= 0.001) return Promise.resolve();

    // Deduplicate identical voice triggers within a 2.5s window
    const now = nowMs();
    const lastPlayed = this.lastVoicePlayedAt.get(id);
    if (lastPlayed !== undefined && now - lastPlayed < VOICE_DEDUPE_WINDOW_MS) {
      return Promise.resolve();
    }

    const interrupt = options?.interrupt !== false;
    if (this.activeVoice) {
      if (!interrupt) return Promise.resolve();
      this.stopVoice(false);
    }

    this.lastVoicePlayedAt.set(id, now);
    const duckFactor = clamp01(options?.duckFactor ?? VOICE_DUCK_FACTOR);
    this.setDuckTarget(duckFactor, VOICE_DUCK_ATTACK_MS);

    const cueId: AudioCueId = `vo-${id}`;
    const ctx = this.ensureAudioContext();

    return new Promise<void>((resolve) => {
      const controller = new AbortController();
      const playback: ActiveVoicePlayback = {
        id,
        controller,
        source: null,
        audio: null,
        resolve,
        cleanupTimer: null,
      };
      this.activeVoice = playback;
      this.emitState();

      const finish = () => {
        if (this.activeVoice !== playback) return;
        this.clearActiveVoice(true);
      };

      if (typeof window !== 'undefined') {
        playback.cleanupTimer = window.setTimeout(finish, 20_000);
      }

      if (ctx && this.voiceMasterGain) {
        void this.fetchAndDecodeCue(ctx, cueId, controller.signal).then((buffer) => {
          if (this.activeVoice !== playback) return;
          if (!buffer || !this.ctx || !this.voiceMasterGain || this.pageHidden) {
            finish();
            return;
          }

          if (this.ctx.state === 'suspended') {
            void this.ctx.resume().catch(() => {});
          }

          const source = this.ctx.createBufferSource();
          source.buffer = buffer;
          source.connect(this.voiceMasterGain);
          playback.source = source;

          source.onended = () => {
            source.buffer = null;
            finish();
          };

          try {
            source.start(0);
          } catch {
            finish();
          }
        });
        return;
      }

      // Fallback when AudioContext is unavailable: single-codec HTMLAudioElement
      if (typeof Audio === 'undefined') {
        finish();
        return;
      }

      let codec = this.selectInitialCodec();
      let retriedFallback = false;
      const audio = new Audio(this.resolveCodecUrls(cueId)[codec]);
      audio.preload = 'auto';
      audio.volume = this.settings.muted || this.pageHidden ? 0 : clamp01(this.settings.sfxVolume);
      playback.audio = audio;

      audio.addEventListener('ended', finish, { once: true });
      audio.addEventListener('error', () => {
        if (this.activeVoice !== playback) return;
        if (!retriedFallback && codec === 'ogg' && !this.failedCodecs.has('m4a')) {
          retriedFallback = true;
          codec = 'm4a';
          this.failedCodecs.add('ogg');
          this.preferredCodec = 'm4a';
          audio.src = this.resolveCodecUrls(cueId).m4a;
          void audio.play().catch(() => finish());
          return;
        }
        finish();
      });

      void audio.play().catch(() => finish());
    });
  }

  public stopVoice(restoreDuck = true): void {
    if (!this.activeVoice) {
      if (restoreDuck) this.setDuckTarget(1, VOICE_DUCK_RELEASE_MS);
      return;
    }
    this.clearActiveVoice(restoreDuck);
  }

  private clearActiveVoice(restoreDuck: boolean): void {
    const playback = this.activeVoice;
    this.activeVoice = null;

    if (playback) {
      if (playback.cleanupTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(playback.cleanupTimer);
      }
      if (playback.controller) {
        playback.controller.abort();
      }
      if (playback.source) {
        playback.source.onended = null;
        try {
          playback.source.stop();
        } catch {
          // ignore
        }
        try {
          playback.source.disconnect();
        } catch {
          // ignore
        }
        playback.source.buffer = null;
      }
      if (playback.audio) {
        try {
          playback.audio.pause();
          playback.audio.removeAttribute('src');
          playback.audio.load();
        } catch {
          // ignore
        }
      }
      playback.resolve();
    }

    if (restoreDuck) {
      this.setDuckTarget(1, VOICE_DUCK_RELEASE_MS);
    }
    this.emitState();
  }

  // ---------------------------------------------------------------------------
  // Zero-Latency Procedural Web Audio SFX (6-Voice Cap, -0.49 dBFS Limiter)
  // ---------------------------------------------------------------------------

  public playSfx(id: SfxId, options?: PlaySfxOptions): void {
    if (this.settings.muted || this.pageHidden || this.settings.sfxVolume <= 0.001) return;
    if (!this.unlocked) return;

    const ctx = this.ensureAudioContext();
    if (!ctx || !this.sfxBusInput) return;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
      return;
    }

    // Enforce strict 6-voice cap by stealing the oldest active voice with a 5ms de-click ramp
    while (this.activeVoices.size >= MAX_SFX_VOICES) {
      let oldest: ActiveSfxVoice | null = null;
      for (const v of this.activeVoices) {
        if (!oldest || v.startedAt < oldest.startedAt) oldest = v;
      }
      if (!oldest) break;
      oldest.stop();
    }

    const t0 = ctx.currentTime + 0.002;
    const voiceGain = ctx.createGain();
    const userGain = clamp01(options?.gain ?? 1);
    voiceGain.gain.setValueAtTime(userGain, t0);
    voiceGain.connect(this.sfxBusInput);

    const stopFns: Array<() => void> = [];
    const jitterAmt = options?.pitchJitter ?? 0.04;
    const pitchScale = 1 + (Math.random() * 2 - 1) * jitterAmt;

    const trackNode = (node: AudioScheduledSourceNode) => {
      stopFns.push(() => {
        try {
          node.stop();
        } catch {
          // already stopped
        }
      });
    };

    const durationSec = this.synthesizeSfx(ctx, voiceGain, id, t0, pitchScale, trackNode);

    let cleaned = false;
    const voice: ActiveSfxVoice = {
      id: this.nextVoiceSeq++,
      startedAt: nowMs(),
      stop: () => {
        if (cleaned) return;
        cleaned = true;
        this.activeVoices.delete(voice);
        const now = ctx.currentTime;
        try {
          voiceGain.gain.cancelScheduledValues(now);
          voiceGain.gain.setValueAtTime(Math.max(0.0001, voiceGain.gain.value), now);
          voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.006);
        } catch {
          // ignore
        }
        for (const fn of stopFns) fn();
        window.setTimeout(() => {
          try {
            voiceGain.disconnect();
          } catch {
            // ignore
          }
        }, 25);
      },
    };

    this.activeVoices.add(voice);
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        if (!cleaned) {
          cleaned = true;
          this.activeVoices.delete(voice);
          try {
            voiceGain.disconnect();
          } catch {
            // ignore
          }
        }
      }, Math.ceil((durationSec + 0.08) * 1000));
    }
  }

  private playTone(
    ctx: AudioContext,
    dest: AudioNode,
    track: (n: AudioScheduledSourceNode) => void,
    cfg: {
      type: OscillatorType;
      freq: number;
      endFreq?: number;
      start: number;
      duration: number;
      peak: number;
      attack?: number;
      filterFreq?: number;
      filterType?: BiquadFilterType;
      filterQ?: number;
    }
  ): void {
    const osc = ctx.createOscillator();
    osc.type = cfg.type;
    osc.frequency.setValueAtTime(Math.max(20, cfg.freq), cfg.start);
    if (cfg.endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, cfg.endFreq),
        cfg.start + cfg.duration
      );
    }

    const env = ctx.createGain();
    const attack = Math.min(cfg.attack ?? 0.008, cfg.duration * 0.4);
    env.gain.setValueAtTime(0.0001, cfg.start);
    env.gain.linearRampToValueAtTime(cfg.peak, cfg.start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, cfg.start + cfg.duration);

    if (cfg.filterFreq !== undefined) {
      const filter = ctx.createBiquadFilter();
      filter.type = cfg.filterType ?? 'lowpass';
      filter.frequency.setValueAtTime(cfg.filterFreq, cfg.start);
      if (cfg.filterQ !== undefined) filter.Q.setValueAtTime(cfg.filterQ, cfg.start);
      osc.connect(filter);
      filter.connect(env);
    } else {
      osc.connect(env);
    }

    env.connect(dest);
    osc.start(cfg.start);
    osc.stop(cfg.start + cfg.duration + 0.015);
    track(osc);
  }

  private playNoise(
    ctx: AudioContext,
    dest: AudioNode,
    track: (n: AudioScheduledSourceNode) => void,
    cfg: {
      start: number;
      duration: number;
      peak: number;
      attack?: number;
      filterType: BiquadFilterType;
      freqStart: number;
      freqEnd?: number;
      q?: number;
    }
  ): void {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = cfg.filterType;
    filter.frequency.setValueAtTime(cfg.freqStart, cfg.start);
    if (cfg.freqEnd !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(40, cfg.freqEnd),
        cfg.start + cfg.duration
      );
    }
    filter.Q.setValueAtTime(cfg.q ?? 1.2, cfg.start);

    const env = ctx.createGain();
    const attack = Math.min(cfg.attack ?? 0.006, cfg.duration * 0.4);
    env.gain.setValueAtTime(0.0001, cfg.start);
    env.gain.linearRampToValueAtTime(cfg.peak, cfg.start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, cfg.start + cfg.duration);

    src.connect(filter);
    filter.connect(env);
    env.connect(dest);

    const maxOffset = Math.max(0, this.noiseBuffer.duration - cfg.duration - 0.05);
    const offset = Math.random() * maxOffset;
    src.start(cfg.start, offset, cfg.duration + 0.02);
    track(src);
  }

  private synthesizeSfx(
    ctx: AudioContext,
    dest: GainNode,
    id: SfxId,
    t0: number,
    p: number,
    track: (n: AudioScheduledSourceNode) => void
  ): number {
    switch (id) {
      case 'cardDraw': {
        this.playNoise(ctx, dest, track, {
          start: t0,
          duration: 0.095,
          peak: 0.34,
          attack: 0.012,
          filterType: 'bandpass',
          freqStart: 1350 * p,
          freqEnd: 3400 * p,
          q: 2.1,
        });
        this.playTone(ctx, dest, track, {
          type: 'triangle',
          freq: 420 * p,
          endFreq: 210 * p,
          start: t0 + 0.01,
          duration: 0.045,
          peak: 0.12,
          attack: 0.003,
        });
        return 0.12;
      }

      case 'cardPlay': {
        this.playTone(ctx, dest, track, {
          type: 'sine',
          freq: 155 * p,
          endFreq: 58 * p,
          start: t0,
          duration: 0.085,
          peak: 0.48,
          attack: 0.003,
        });
        this.playNoise(ctx, dest, track, {
          start: t0,
          duration: 0.055,
          peak: 0.38,
          attack: 0.002,
          filterType: 'bandpass',
          freqStart: 1900 * p,
          freqEnd: 950 * p,
          q: 1.4,
        });
        return 0.11;
      }

      case 'landTap': {
        this.playTone(ctx, dest, track, {
          type: 'triangle',
          freq: 310 * p,
          endFreq: 170 * p,
          start: t0,
          duration: 0.04,
          peak: 0.28,
          attack: 0.002,
        });
        this.playTone(ctx, dest, track, {
          type: 'triangle',
          freq: 460 * p,
          endFreq: 250 * p,
          start: t0 + 0.028,
          duration: 0.045,
          peak: 0.24,
          attack: 0.002,
        });
        this.playTone(ctx, dest, track, {
          type: 'sine',
          freq: 1180 * p,
          start: t0 + 0.02,
          duration: 0.14,
          peak: 0.09,
          attack: 0.008,
        });
        return 0.18;
      }

      case 'manaSpend': {
        this.playTone(ctx, dest, track, {
          type: 'triangle',
          freq: 660 * p,
          endFreq: 880 * p,
          start: t0,
          duration: 0.16,
          peak: 0.24,
          attack: 0.005,
        });
        this.playTone(ctx, dest, track, {
          type: 'sine',
          freq: 1320 * p,
          start: t0 + 0.015,
          duration: 0.22,
          peak: 0.14,
          attack: 0.006,
        });
        return 0.26;
      }

      case 'spellWhite': {
        const notes = [587.33, 739.99, 880, 1174.66]; // D5 F#5 A5 D6
        notes.forEach((n, idx) => {
          this.playTone(ctx, dest, track, {
            type: idx % 2 === 0 ? 'triangle' : 'sine',
            freq: n * p,
            start: t0 + idx * 0.035,
            duration: 0.42,
            peak: 0.18,
            attack: 0.02,
          });
        });
        this.playNoise(ctx, dest, track, {
          start: t0,
          duration: 0.28,
          peak: 0.11,
          attack: 0.03,
          filterType: 'highpass',
          freqStart: 4200,
          q: 0.8,
        });
        return 0.56;
      }

      case 'spellBlue': {
        this.playNoise(ctx, dest, track, {
          start: t0,
          duration: 0.34,
          peak: 0.22,
          attack: 0.025,
          filterType: 'bandpass',
          freqStart: 700 * p,
          freqEnd: 2900 * p,
          q: 3.8,
        });
        const notes = [659.25, 987.77, 1318.51, 1567.98];
        notes.forEach((n, idx) => {
          this.playTone(ctx, dest, track, {
            type: 'sine',
            freq: n * p,
            endFreq: n * 1.03 * p,
            start: t0 + idx * 0.045,
            duration: 0.26,
            peak: 0.16,
            attack: 0.008,
          });
        });
        return 0.45;
      }

      case 'spellBlack': {
        this.playTone(ctx, dest, track, {
          type: 'sawtooth',
          freq: 146.83 * p,
          endFreq: 92.5 * p,
          start: t0,
          duration: 0.46,
          peak: 0.28,
          attack: 0.025,
          filterFreq: 520,
          filterType: 'lowpass',
          filterQ: 2.4,
        });
        this.playTone(ctx, dest, track, {
          type: 'sawtooth',
          freq: 207.65 * p, // ominous tritone
          endFreq: 138.59 * p,
          start: t0 + 0.04,
          duration: 0.4,
          peak: 0.16,
          attack: 0.03,
          filterFreq: 680,
          filterType: 'lowpass',
        });
        this.playNoise(ctx, dest, track, {
          start: t0,
          duration: 0.38,
          peak: 0.17,
          attack: 0.03,
          filterType: 'bandpass',
          freqStart: 900,
          freqEnd: 320,
          q: 2.2,
        });
        return 0.5;
      }

      case 'spellRed': {
        this.playTone(ctx, dest, track, {
          type: 'sine',
          freq: 140 * p,
          endFreq: 42 * p,
          start: t0,
          duration: 0.22,
          peak: 0.5,
          attack: 0.004,
        });
        this.playNoise(ctx, dest, track, {
          start: t0,
          duration: 0.36,
          peak: 0.44,
          attack: 0.008,
          filterType: 'lowpass',
          freqStart: 2600 * p,
          freqEnd: 380 * p,
          q: 1.6,
        });
        this.playTone(ctx, dest, track, {
          type: 'sawtooth',
          freq: 330 * p,
          endFreq: 110 * p,
          start: t0 + 0.01,
          duration: 0.24,
          peak: 0.2,
          attack: 0.005,
          filterFreq: 1200,
        });
        return 0.4;
      }

      case 'spellGreen': {
        const chord = [293.66, 440, 587.33, 739.99]; // D4 A4 D5 F#5
        chord.forEach((n, idx) => {
          this.playTone(ctx, dest, track, {
            type: idx < 2 ? 'triangle' : 'sine',
            freq: n * p,
            start: t0 + idx * 0.04,
            duration: 0.4,
            peak: 0.2,
            attack: 0.02,
            filterFreq: 1600,
          });
        });
        this.playNoise(ctx, dest, track, {
          start: t0,
          duration: 0.25,
          peak: 0.12,
          attack: 0.02,
          filterType: 'bandpass',
          freqStart: 620,
          freqEnd: 1100,
          q: 1.5,
        });
        return 0.54;
      }

      case 'counterspell': {
        this.playTone(ctx, dest, track, {
          type: 'square',
          freq: 1480 * p,
          endFreq: 310 * p,
          start: t0,
          duration: 0.22,
          peak: 0.24,
          attack: 0.003,
          filterFreq: 2600,
        });
        this.playTone(ctx, dest, track, {
          type: 'triangle',
          freq: 2217 * p,
          endFreq: 1760 * p,
          start: t0 + 0.02,
          duration: 0.28,
          peak: 0.2,
          attack: 0.003,
        });
        this.playNoise(ctx, dest, track, {
          start: t0,
          duration: 0.14,
          peak: 0.3,
          attack: 0.002,
          filterType: 'highpass',
          freqStart: 3200,
          q: 1.8,
        });
        return 0.34;
      }

      case 'swordClash': {
        this.playNoise(ctx, dest, track, {
          start: t0,
          duration: 0.12,
          peak: 0.42,
          attack: 0.002,
          filterType: 'bandpass',
          freqStart: 3400 * p,
          freqEnd: 1800 * p,
          q: 3.0,
        });
        const partials = [1840, 2735, 3690];
        partials.forEach((f, idx) => {
          this.playTone(ctx, dest, track, {
            type: idx === 0 ? 'square' : 'triangle',
            freq: f * p,
            endFreq: f * 0.96 * p,
            start: t0,
            duration: 0.24 - idx * 0.04,
            peak: 0.15 / (idx + 1),
            attack: 0.002,
            filterFreq: 4800,
          });
        });
        return 0.28;
      }

      case 'playerHurt': {
        this.playTone(ctx, dest, track, {
          type: 'sine',
          freq: 118 * p,
          endFreq: 38 * p,
          start: t0,
          duration: 0.26,
          peak: 0.56,
          attack: 0.003,
        });
        this.playTone(ctx, dest, track, {
          type: 'sawtooth',
          freq: 165 * p,
          endFreq: 72 * p,
          start: t0,
          duration: 0.22,
          peak: 0.26,
          attack: 0.004,
          filterFreq: 420,
        });
        this.playNoise(ctx, dest, track, {
          start: t0,
          duration: 0.14,
          peak: 0.28,
          attack: 0.003,
          filterType: 'lowpass',
          freqStart: 900,
          freqEnd: 240,
        });
        return 0.3;
      }

      case 'heal': {
        const arp = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6
        arp.forEach((f, idx) => {
          this.playTone(ctx, dest, track, {
            type: 'sine',
            freq: f * p,
            start: t0 + idx * 0.06,
            duration: 0.34,
            peak: 0.22,
            attack: 0.012,
          });
        });
        return 0.55;
      }

      case 'goldCoin': {
        this.playTone(ctx, dest, track, {
          type: 'sine',
          freq: 2637 * p,
          start: t0,
          duration: 0.18,
          peak: 0.22,
          attack: 0.002,
        });
        this.playTone(ctx, dest, track, {
          type: 'triangle',
          freq: 3951 * p,
          start: t0 + 0.055,
          duration: 0.22,
          peak: 0.2,
          attack: 0.002,
        });
        return 0.3;
      }

      case 'questComplete': {
        const fanfare = [
          { f: 392.0, s: 0.0, d: 0.16 }, // G4
          { f: 523.25, s: 0.11, d: 0.18 }, // C5
          { f: 659.25, s: 0.22, d: 0.2 }, // E5
          { f: 783.99, s: 0.34, d: 0.5 }, // G5
        ];
        for (const note of fanfare) {
          this.playTone(ctx, dest, track, {
            type: 'sawtooth',
            freq: note.f * p,
            start: t0 + note.s,
            duration: note.d,
            peak: 0.2,
            attack: 0.012,
            filterFreq: 1850,
          });
          this.playTone(ctx, dest, track, {
            type: 'triangle',
            freq: note.f * 2 * p,
            start: t0 + note.s,
            duration: note.d * 0.9,
            peak: 0.09,
            attack: 0.01,
          });
        }
        return 0.88;
      }

      case 'chestOpen': {
        // Wooden lid latch + golden sparkle cascade
        this.playTone(ctx, dest, track, {
          type: 'triangle',
          freq: 195 * p,
          endFreq: 120 * p,
          start: t0,
          duration: 0.11,
          peak: 0.32,
          attack: 0.004,
        });
        const chimes = [783.99, 987.77, 1174.66, 1567.98, 2093.0];
        chimes.forEach((f, idx) => {
          this.playTone(ctx, dest, track, {
            type: 'sine',
            freq: f * p,
            start: t0 + 0.08 + idx * 0.055,
            duration: 0.32,
            peak: 0.16,
            attack: 0.005,
          });
        });
        return 0.65;
      }

      case 'footstep': {
        const stepPitch = 1 + (Math.random() * 2 - 1) * 0.12;
        this.playTone(ctx, dest, track, {
          type: 'sine',
          freq: 92 * stepPitch,
          endFreq: 48 * stepPitch,
          start: t0,
          duration: 0.055,
          peak: 0.22,
          attack: 0.003,
        });
        this.playNoise(ctx, dest, track, {
          start: t0,
          duration: 0.05,
          peak: 0.14,
          attack: 0.004,
          filterType: 'lowpass',
          freqStart: 620 * stepPitch,
          freqEnd: 240,
        });
        return 0.08;
      }

      case 'teleport': {
        this.playNoise(ctx, dest, track, {
          start: t0,
          duration: 0.45,
          peak: 0.26,
          attack: 0.04,
          filterType: 'bandpass',
          freqStart: 420 * p,
          freqEnd: 3600 * p,
          q: 3.4,
        });
        const spiral = [440, 587.33, 783.99, 1046.5, 1396.91, 1760];
        spiral.forEach((f, idx) => {
          this.playTone(ctx, dest, track, {
            type: 'sine',
            freq: f * p,
            endFreq: f * 1.18 * p,
            start: t0 + idx * 0.045,
            duration: 0.2,
            peak: 0.14,
            attack: 0.01,
          });
        });
        return 0.52;
      }

      case 'siegeHorn': {
        // Deep ominous war horn in F2 + C3 fifth
        this.playTone(ctx, dest, track, {
          type: 'sawtooth',
          freq: 87.31 * p,
          endFreq: 85.8 * p,
          start: t0,
          duration: 1.05,
          peak: 0.34,
          attack: 0.11,
          filterFreq: 480,
          filterQ: 2.2,
        });
        this.playTone(ctx, dest, track, {
          type: 'sawtooth',
          freq: 130.81 * p,
          endFreq: 129.0 * p,
          start: t0 + 0.05,
          duration: 0.98,
          peak: 0.24,
          attack: 0.12,
          filterFreq: 760,
          filterQ: 1.8,
        });
        this.playTone(ctx, dest, track, {
          type: 'triangle',
          freq: 174.61 * p,
          start: t0 + 0.08,
          duration: 0.9,
          peak: 0.14,
          attack: 0.1,
        });
        return 1.12;
      }

      case 'victoryFanfare': {
        const notes = [
          { f: 523.25, s: 0.0, d: 0.18 }, // C5
          { f: 659.25, s: 0.13, d: 0.18 }, // E5
          { f: 783.99, s: 0.26, d: 0.2 }, // G5
          { f: 1046.5, s: 0.4, d: 0.65 }, // C6
        ];
        for (const n of notes) {
          this.playTone(ctx, dest, track, {
            type: 'sawtooth',
            freq: n.f * p,
            start: t0 + n.s,
            duration: n.d,
            peak: 0.2,
            attack: 0.014,
            filterFreq: 2100,
          });
          this.playTone(ctx, dest, track, {
            type: 'triangle',
            freq: n.f * 0.5 * p,
            start: t0 + n.s,
            duration: n.d,
            peak: 0.16,
            attack: 0.014,
          });
        }
        // Final triumphant harmony fifth
        this.playTone(ctx, dest, track, {
          type: 'triangle',
          freq: 783.99 * p,
          start: t0 + 0.4,
          duration: 0.65,
          peak: 0.16,
          attack: 0.02,
        });
        return 1.1;
      }

      case 'defeatSting': {
        const notes = [
          { f: 293.66, s: 0.0, d: 0.28 }, // D4
          { f: 277.18, s: 0.24, d: 0.28 }, // C#4
          { f: 220.0, s: 0.48, d: 0.34 }, // A3
          { f: 146.83, s: 0.76, d: 0.7 }, // D3
        ];
        for (const n of notes) {
          this.playTone(ctx, dest, track, {
            type: 'sawtooth',
            freq: n.f * p,
            endFreq: n.f * 0.985 * p,
            start: t0 + n.s,
            duration: n.d,
            peak: 0.24,
            attack: 0.025,
            filterFreq: 680,
          });
        }
        return 1.5;
      }
    }
  }
}

export const audioManager = new AudioManager();

export function setAudioUrlResolver(resolver: AudioUrlResolver | null): void {
  audioManager.setAudioUrlResolver(resolver);
}
