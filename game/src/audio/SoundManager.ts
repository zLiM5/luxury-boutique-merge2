import { platform, TtInnerAudioContext } from '../sdk/PlatformAdapter';

export type BgmTrack = 'lobby' | 'board' | 'drama' | 'live' | 'care' | 'none';
export type AmbienceTrack = 'rain' | 'gala' | 'live' | 'none';

const BGM_STORAGE_KEY = 'luxury_merge2_bgm';
const SFX_STORAGE_KEY = 'luxury_merge2_sfx';

const BGM_FILES: Record<Exclude<BgmTrack, 'none'>, { url: string; volume: number }> = {
  lobby: { url: './assets/audio/bgm_lobby.wav', volume: 0.24 },
  board: { url: './assets/audio/bgm_board.wav', volume: 0.20 },
  drama: { url: './assets/audio/bgm_drama.wav', volume: 0.22 },
  live: { url: './assets/audio/bgm_live.wav', volume: 0.26 },
  care: { url: './assets/audio/bgm_care.wav', volume: 0.22 }
};

const AMBIENCE_FILES: Record<Exclude<AmbienceTrack, 'none'>, { url: string; volume: number }> = {
  rain: { url: './assets/audio/amb_rain.wav', volume: 0.16 },
  gala: { url: './assets/audio/amb_gala.wav', volume: 0.12 },
  live: { url: './assets/audio/amb_live.wav', volume: 0.12 }
};

const SFX_FILES: Record<string, string> = {
  brush_scrub: './assets/audio/sfx_brush_scrub.wav',
  care_spray: './assets/audio/sfx_care_spray.wav',
  care_cloth: './assets/audio/sfx_care_cloth.wav',
  cash_register: './assets/audio/sfx_cash_register.wav',
  stamp_slam: './assets/audio/sfx_stamp_slam.wav',
  polish_sparkle: './assets/audio/sfx_polish_sparkle.wav',
  crate_break: './assets/audio/sfx_crate_break.wav',
  merge_chime: './assets/audio/sfx_merge_chime.wav',
  ur_merge: './assets/audio/sfx_ur_merge.wav',
  gen_pop: './assets/audio/sfx_gen_pop.wav',
  crit_spawn: './assets/audio/sfx_crit_spawn.wav',
  bubble_pop: './assets/audio/sfx_bubble_pop.wav',
  bubble_spawn: './assets/audio/sfx_bubble_spawn.wav',
  live_tap: './assets/audio/sfx_live_tap.wav',
  live_hype: './assets/audio/sfx_live_hype.wav',
  countdown_tick: './assets/audio/sfx_countdown_tick.wav',
  ui_click: './assets/audio/sfx_ui_click.wav',
  drag_pick: './assets/audio/sfx_drag_pick.wav',
  drop_tile: './assets/audio/sfx_drop_tile.wav',
  error_buzz: './assets/audio/sfx_error_buzz.wav',
  unlock_dust: './assets/audio/sfx_unlock_dust.wav',
  uv_scan: './assets/audio/sfx_uv_scan.wav',
  coin_fly: './assets/audio/sfx_coin_fly.wav',
  star_get: './assets/audio/sfx_star_get.wav',
  energy_gain: './assets/audio/sfx_energy_gain.wav',
  drama_shock: './assets/audio/sfx_drama_shock.wav',
  drama_flash: './assets/audio/sfx_drama_flash.wav',
  renovate_magic: './assets/audio/sfx_renovate_magic.wav',
  staff_hire: './assets/audio/sfx_staff_hire.wav',
  chest_open: './assets/audio/sfx_chest_open.wav',
  level_up: './assets/audio/sfx_level_up.wav',
  vault_store: './assets/audio/sfx_vault_store.wav'
};

interface ActiveLoopNode {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export interface AudioDebugEvent {
  type: string;
  detail?: string;
  at: number;
  playbackRate?: number;
  volume?: number;
  sampleKey?: string;
  activeVoices?: number;
}

// 双轨混合商业音频引擎：真实 Foley WAV 预加载池 + 5首情景BGM与3条环境音淡入淡出 + 抖音小游戏双端适配
export class SoundManager {
  private ctx: AudioContext | null = null;
  private bgmBus: GainNode | null = null;
  private ambienceBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;

  public bgmEnabled = true;
  public sfxEnabled = true;

  private lastMergeTime = 0;
  private comboCount = 0;
  private lastTypeTickAt = 0;
  private noiseBuffer: AudioBuffer | null = null;

  private sampleBuffers = new Map<string, AudioBuffer>();
  private bgmBuffers = new Map<Exclude<BgmTrack, 'none'>, AudioBuffer>();
  private ambienceBuffers = new Map<Exclude<AmbienceTrack, 'none'>, AudioBuffer>();
  private inFlightLoads = new Map<string, Promise<AudioBuffer | null>>();
  private sfxPreloadStarted = false;

  private desiredBgm: BgmTrack = 'none';
  private activeBgm: BgmTrack = 'none';
  private activeBgmNode: ActiveLoopNode | null = null;

  private desiredAmbience: AmbienceTrack = 'none';
  private activeAmbience: AmbienceTrack = 'none';
  private activeAmbienceNode: ActiveLoopNode | null = null;

  // 抖音小游戏原生音频实例管理
  private ttBgmAudio: TtInnerAudioContext | null = null;
  private ttAmbienceAudio: TtInnerAudioContext | null = null;
  private ttSfxPool: TtInnerAudioContext[] = [];
  private ttSfxCursor = 0;

  private recentEvents: AudioDebugEvent[] = [];
  private activeSfxVoices = 0;
  private peakConcurrentVoices = 0;

  constructor() {
    this.bgmEnabled = platform.getItem(BGM_STORAGE_KEY) !== '0';
    this.sfxEnabled = platform.getItem(SFX_STORAGE_KEY) !== '0';
  }

  public get enabled(): boolean {
    return this.bgmEnabled || this.sfxEnabled;
  }

  private recordEvent(
    type: string,
    detail?: string,
    meta?: { playbackRate?: number; volume?: number; sampleKey?: string }
  ) {
    this.recentEvents.push({
      type,
      detail,
      at: Date.now(),
      playbackRate: meta?.playbackRate,
      volume: meta?.volume,
      sampleKey: meta?.sampleKey,
      activeVoices: this.activeSfxVoices
    });
    if (this.recentEvents.length > 200) {
      this.recentEvents.shift();
    }
  }

  public clearDebugEvents() {
    this.recentEvents = [];
    this.peakConcurrentVoices = this.activeSfxVoices;
  }

  private ensureCtx(): AudioContext | null {
    if (platform.isDouyinMiniGame) return null;
    if (!this.bgmEnabled && !this.sfxEnabled) return null;

    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
        this.bgmBus = this.ctx.createGain();
        this.ambienceBus = this.ctx.createGain();
        this.sfxBus = this.ctx.createGain();
        this.bgmBus.gain.value = this.bgmEnabled ? 1 : 0;
        this.ambienceBus.gain.value = this.bgmEnabled ? 1 : 0;
        this.sfxBus.gain.value = this.sfxEnabled ? 1 : 0;
        this.bgmBus.connect(this.ctx.destination);
        this.ambienceBus.connect(this.ctx.destination);
        this.sfxBus.connect(this.ctx.destination);
      }
    }

    if (this.ctx && this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
    }

    if (this.ctx && !this.noiseBuffer) {
      const len = Math.floor(this.ctx.sampleRate * 0.35);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;
    }

    if (this.ctx && !this.sfxPreloadStarted) {
      this.preloadSamples();
    }
    return this.ctx;
  }

  private async fetchAndDecode(url: string): Promise<AudioBuffer | null> {
    const ctx = this.ctx;
    if (!ctx) return null;
    const existing = this.inFlightLoads.get(url);
    if (existing) return existing;

    const task = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const ab = await res.arrayBuffer();
        return await ctx.decodeAudioData(ab);
      } catch {
        return null;
      } finally {
        this.inFlightLoads.delete(url);
      }
    })();

    this.inFlightLoads.set(url, task);
    return task;
  }

  private async preloadSamples() {
    this.sfxPreloadStarted = true;
    await Promise.all(
      Object.entries(SFX_FILES).map(async ([key, url]) => {
        const decoded = await this.fetchAndDecode(url);
        if (decoded) {
          this.sampleBuffers.set(key, decoded);
        }
      })
    );
  }

  public unlockAndStartBgm(defaultTrack?: BgmTrack) {
    if (defaultTrack && this.desiredBgm === 'none') {
      this.desiredBgm = defaultTrack;
    }

    if (platform.isDouyinMiniGame) {
      if (this.bgmEnabled) {
        if (this.desiredBgm !== 'none') this.applyTtBgm(this.desiredBgm);
        if (this.desiredAmbience !== 'none') this.applyTtAmbience(this.desiredAmbience);
      }
      return;
    }

    const ctx = this.ensureCtx();
    if (!ctx) return;

    if (this.bgmEnabled) {
      if (this.desiredBgm !== 'none' && (this.activeBgm !== this.desiredBgm || !this.activeBgmNode)) {
        void this.playWebBgm(this.desiredBgm);
      }
      if (
        this.desiredAmbience !== 'none' &&
        (this.activeAmbience !== this.desiredAmbience || !this.activeAmbienceNode)
      ) {
        void this.playWebAmbience(this.desiredAmbience);
      }
    }
  }

  public setBgm(track: BgmTrack) {
    this.desiredBgm = track;
    this.recordEvent('bgm', track);

    if (platform.isDouyinMiniGame) {
      if (!this.bgmEnabled || track === 'none') {
        this.stopTtBgm();
        this.activeBgm = 'none';
      } else if (this.activeBgm !== track || !this.ttBgmAudio) {
        this.applyTtBgm(track);
      }
      return;
    }

    if (!this.bgmEnabled || track === 'none') {
      this.fadeOutLoopNode(this.activeBgmNode, 0.35);
      this.activeBgmNode = null;
      this.activeBgm = 'none';
      return;
    }

    if (this.activeBgm === track && this.activeBgmNode) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    void this.playWebBgm(track);
  }

  public setAmbience(track: AmbienceTrack) {
    this.desiredAmbience = track;
    this.recordEvent('ambience', track);

    if (platform.isDouyinMiniGame) {
      if (!this.bgmEnabled || track === 'none') {
        this.stopTtAmbience();
        this.activeAmbience = 'none';
      } else if (this.activeAmbience !== track || !this.ttAmbienceAudio) {
        this.applyTtAmbience(track);
      }
      return;
    }

    if (!this.bgmEnabled || track === 'none') {
      this.fadeOutLoopNode(this.activeAmbienceNode, 0.35);
      this.activeAmbienceNode = null;
      this.activeAmbience = 'none';
      return;
    }

    if (this.activeAmbience === track && this.activeAmbienceNode) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    void this.playWebAmbience(track);
  }

  private async playWebBgm(track: Exclude<BgmTrack, 'none'>) {
    const ctx = this.ensureCtx();
    if (!ctx || !this.bgmBus || !this.bgmEnabled) return;

    let buf = this.bgmBuffers.get(track);
    if (!buf) {
      const decoded = await this.fetchAndDecode(BGM_FILES[track].url);
      if (!decoded) return;
      this.bgmBuffers.set(track, decoded);
      buf = decoded;
    }

    if (this.desiredBgm !== track || !this.bgmEnabled || !this.ctx || !this.bgmBus) return;
    if (this.activeBgm === track && this.activeBgmNode) return;

    this.fadeOutLoopNode(this.activeBgmNode, 0.4);
    const nextNode = this.startLoopNode(buf, this.bgmBus, BGM_FILES[track].volume, 0.5);
    this.activeBgmNode = nextNode;
    this.activeBgm = track;
  }

  private async playWebAmbience(track: Exclude<AmbienceTrack, 'none'>) {
    const ctx = this.ensureCtx();
    if (!ctx || !this.ambienceBus || !this.bgmEnabled) return;

    let buf = this.ambienceBuffers.get(track);
    if (!buf) {
      const decoded = await this.fetchAndDecode(AMBIENCE_FILES[track].url);
      if (!decoded) return;
      this.ambienceBuffers.set(track, decoded);
      buf = decoded;
    }

    if (this.desiredAmbience !== track || !this.bgmEnabled || !this.ctx || !this.ambienceBus) return;
    if (this.activeAmbience === track && this.activeAmbienceNode) return;

    this.fadeOutLoopNode(this.activeAmbienceNode, 0.35);
    const nextNode = this.startLoopNode(buf, this.ambienceBus, AMBIENCE_FILES[track].volume, 0.45);
    this.activeAmbienceNode = nextNode;
    this.activeAmbience = track;
  }

  private startLoopNode(
    buffer: AudioBuffer,
    bus: GainNode,
    targetVol: number,
    fadeInSec: number
  ): ActiveLoopNode {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(targetVol, t0 + fadeInSec);

    source.connect(gain);
    gain.connect(bus);
    source.start(t0);
    return { source, gain };
  }

  private fadeOutLoopNode(node: ActiveLoopNode | null, fadeSec = 0.35) {
    if (!node || !this.ctx) return;
    const t0 = this.ctx.currentTime;
    try {
      node.gain.gain.cancelScheduledValues(t0);
      node.gain.gain.setValueAtTime(Math.max(0.0001, node.gain.gain.value), t0);
      node.gain.gain.linearRampToValueAtTime(0.0001, t0 + fadeSec);
      node.source.stop(t0 + fadeSec + 0.04);
      node.source.onended = () => {
        try {
          node.source.disconnect();
          node.gain.disconnect();
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore
    }
  }

  private applyTtBgm(track: Exclude<BgmTrack, 'none'>) {
    this.stopTtBgm();
    const meta = BGM_FILES[track];
    const audio = platform.createMiniGameAudio(meta.url, {
      loop: true,
      volume: meta.volume,
      autoplay: true
    });
    if (audio) {
      audio.play();
      this.ttBgmAudio = audio;
      this.activeBgm = track;
    }
  }

  private stopTtBgm() {
    if (this.ttBgmAudio) {
      try {
        this.ttBgmAudio.stop();
        this.ttBgmAudio.destroy();
      } catch {
        // ignore
      }
      this.ttBgmAudio = null;
    }
  }

  private applyTtAmbience(track: Exclude<AmbienceTrack, 'none'>) {
    this.stopTtAmbience();
    const meta = AMBIENCE_FILES[track];
    const audio = platform.createMiniGameAudio(meta.url, {
      loop: true,
      volume: meta.volume,
      autoplay: true
    });
    if (audio) {
      audio.play();
      this.ttAmbienceAudio = audio;
      this.activeAmbience = track;
    }
  }

  private stopTtAmbience() {
    if (this.ttAmbienceAudio) {
      try {
        this.ttAmbienceAudio.stop();
        this.ttAmbienceAudio.destroy();
      } catch {
        // ignore
      }
      this.ttAmbienceAudio = null;
    }
  }

  private playTtSfx(url: string, vol: number, rate = 1) {
    if (!this.sfxEnabled) return;
    if (this.ttSfxPool.length < 6) {
      const ctx = platform.createMiniGameAudio(url, {
        loop: false,
        volume: Math.min(1, vol),
        autoplay: false,
        playbackRate: rate
      });
      if (ctx) {
        this.ttSfxPool.push(ctx);
        ctx.play();
        return;
      }
    }
    if (this.ttSfxPool.length > 0) {
      const slot = this.ttSfxPool[this.ttSfxCursor % this.ttSfxPool.length];
      this.ttSfxCursor++;
      try {
        slot.stop();
        slot.src = url;
        slot.volume = Math.min(1, vol);
        if ('playbackRate' in slot) slot.playbackRate = rate;
        slot.play();
      } catch {
        // ignore
      }
    }
  }

  public suspendForBackground() {
    if (platform.isDouyinMiniGame) {
      this.ttBgmAudio?.pause();
      this.ttAmbienceAudio?.pause();
      return;
    }
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  public resumeFromBackground() {
    if (platform.isDouyinMiniGame) {
      if (this.bgmEnabled) {
        this.ttBgmAudio?.play();
        this.ttAmbienceAudio?.play();
      }
      return;
    }
    if (this.enabled && this.ctx && this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
    }
  }

  public toggleBgm(): boolean {
    this.bgmEnabled = !this.bgmEnabled;
    platform.setItem(BGM_STORAGE_KEY, this.bgmEnabled ? '1' : '0');
    this.recordEvent('toggle_bgm', String(this.bgmEnabled));

    if (platform.isDouyinMiniGame) {
      if (!this.bgmEnabled) {
        this.stopTtBgm();
        this.stopTtAmbience();
        this.activeBgm = 'none';
        this.activeAmbience = 'none';
      } else {
        if (this.desiredBgm !== 'none') this.applyTtBgm(this.desiredBgm);
        if (this.desiredAmbience !== 'none') this.applyTtAmbience(this.desiredAmbience);
      }
      return this.bgmEnabled;
    }

    const ctx = this.ensureCtx();
    if (ctx && this.bgmBus && this.ambienceBus) {
      const t0 = ctx.currentTime;
      this.bgmBus.gain.setValueAtTime(this.bgmEnabled ? 1 : 0, t0);
      this.ambienceBus.gain.setValueAtTime(this.bgmEnabled ? 1 : 0, t0);
    }

    if (!this.bgmEnabled) {
      this.fadeOutLoopNode(this.activeBgmNode, 0.25);
      this.activeBgmNode = null;
      this.activeBgm = 'none';
      this.fadeOutLoopNode(this.activeAmbienceNode, 0.25);
      this.activeAmbienceNode = null;
      this.activeAmbience = 'none';
    } else {
      if (this.desiredBgm !== 'none') void this.playWebBgm(this.desiredBgm);
      if (this.desiredAmbience !== 'none') void this.playWebAmbience(this.desiredAmbience);
    }
    return this.bgmEnabled;
  }

  public toggleSfx(): boolean {
    this.sfxEnabled = !this.sfxEnabled;
    platform.setItem(SFX_STORAGE_KEY, this.sfxEnabled ? '1' : '0');
    this.recordEvent('toggle_sfx', String(this.sfxEnabled));

    if (!platform.isDouyinMiniGame) {
      const ctx = this.ensureCtx();
      if (ctx && this.sfxBus) {
        this.sfxBus.gain.setValueAtTime(this.sfxEnabled ? 1 : 0, ctx.currentTime);
      }
    }
    return this.sfxEnabled;
  }

  public toggleMute(): boolean {
    const next = !this.enabled;
    if (this.bgmEnabled !== next) this.toggleBgm();
    if (this.sfxEnabled !== next) this.toggleSfx();
    return this.enabled;
  }

  private playSample(key: string, vol = 0.65, rateJitter = 0, baseRate = 1.0): boolean {
    if (!this.sfxEnabled) return false;
    const rate =
      rateJitter > 0 ? baseRate * (1 + (Math.random() - 0.5) * rateJitter) : baseRate;

    if (platform.isDouyinMiniGame) {
      const url = SFX_FILES[key];
      if (!url) return false;
      this.playTtSfx(url, vol, rate);
      return true;
    }

    const ctx = this.ensureCtx();
    const buf = this.sampleBuffers.get(key);
    if (!ctx || !buf || !this.sfxBus) return false;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const gain = ctx.createGain();
    gain.gain.value = vol;
    src.connect(gain);
    gain.connect(this.sfxBus);
    this.activeSfxVoices += 1;
    if (this.activeSfxVoices > this.peakConcurrentVoices) {
      this.peakConcurrentVoices = this.activeSfxVoices;
    }
    src.onended = () => {
      this.activeSfxVoices = Math.max(0, this.activeSfxVoices - 1);
      try {
        src.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
    };
    src.start();
    return true;
  }

  private marimbaNote(freq: number, dur = 0.22, vol = 0.14, delay = 0) {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureCtx();
    if (!ctx || !this.sfxBus) return;
    const t0 = ctx.currentTime + delay;

    const partials: [number, number, number][] = [
      [1, vol, dur],
      [2, vol * 0.28, dur * 0.55],
      [3.98, vol * 0.16, dur * 0.28]
    ];

    partials.forEach(([mult, amp, d]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq * mult, t0);

      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(amp, t0 + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + d);

      osc.connect(gain);
      gain.connect(this.sfxBus!);
      osc.start(t0);
      osc.stop(t0 + d + 0.02);
    });
  }

  private noiseHit(centerFreq: number, q: number, dur: number, vol = 0.08, delay = 0) {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureCtx();
    if (!ctx || !this.noiseBuffer || !this.sfxBus) return;
    const t0 = ctx.currentTime + delay;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(centerFreq, t0);
    filter.Q.setValueAtTime(q, t0);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  // ==================== 棋盘交互音效 ====================

  public uiClick() {
    if (!this.sfxEnabled) return;
    this.recordEvent('ui_click');
    if (!this.playSample('ui_click', 0.62, 0.08)) {
      this.marimbaNote(680, 0.08, 0.09);
      this.noiseHit(1800, 3.0, 0.03, 0.04);
    }
  }

  public genPop() {
    if (!this.sfxEnabled) return;
    this.recordEvent('gen_pop');
    if (this.playSample('gen_pop', 0.68, 0.1)) return;
    const ctx = this.ensureCtx();
    if (!ctx || !this.sfxBus) return;
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(310, t0);
    osc.frequency.exponentialRampToValueAtTime(790, t0 + 0.085);
    gain.gain.setValueAtTime(0.001, t0);
    gain.gain.linearRampToValueAtTime(0.15, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.start(t0);
    osc.stop(t0 + 0.12);
    this.noiseHit(1400, 2.5, 0.04, 0.05);
  }

  public critSpawn() {
    if (!this.sfxEnabled) return;
    this.recordEvent('crit_spawn');
    if (!this.playSample('crit_spawn', 0.70, 0.05)) {
      this.marimbaNote(783.99, 0.16, 0.12, 0);
      this.marimbaNote(1046.5, 0.2, 0.13, 0.05);
      this.marimbaNote(1567.98, 0.26, 0.14, 0.1);
    }
  }

  public dragPick() {
    if (!this.sfxEnabled) return;
    this.recordEvent('drag_pick');
    if (!this.playSample('drag_pick', 0.56, 0.08)) {
      this.marimbaNote(520, 0.07, 0.07);
      this.noiseHit(1200, 2.2, 0.035, 0.04);
    }
  }

  public dropTile() {
    if (!this.sfxEnabled) return;
    this.recordEvent('drop_tile');
    if (!this.playSample('drop_tile', 0.58, 0.08)) {
      this.marimbaNote(340, 0.09, 0.08);
      this.noiseHit(750, 2.0, 0.045, 0.06);
    }
  }

  public error() {
    if (!this.sfxEnabled) return;
    this.recordEvent('error_buzz');
    if (!this.playSample('error_buzz', 0.65)) {
      this.marimbaNote(220, 0.14, 0.09);
      this.marimbaNote(196, 0.18, 0.09, 0.07);
    }
  }

  public merge(lv: number) {
    if (!this.sfxEnabled) return;
    const now = Date.now();
    if (now - this.lastMergeTime < 2400) {
      this.comboCount = Math.min(8, this.comboCount + 1);
    } else {
      this.comboCount = 0;
    }
    this.lastMergeTime = now;

    // 随合成等级与连击动态升调（五声音阶半音偏移）
    const pentatonicSemi = [0, 2, 4, 7, 9, 12, 14, 16, 19];
    const idx = Math.min(
      pentatonicSemi.length - 1,
      Math.max(0, Math.floor((lv - 2) * 0.7) + this.comboCount)
    );
    const rate = Math.min(1.85, Math.max(0.88, Math.pow(2, pentatonicSemi[idx] / 12)));
    this.recordEvent('merge', `lv=${lv},combo=${this.comboCount},rate=${rate.toFixed(2)}`, {
      playbackRate: Number(rate.toFixed(4)),
      sampleKey: lv >= 8 ? 'ur_merge' : 'merge_chime'
    });

    const played = this.playSample('merge_chime', 0.68, 0.03, rate);
    if (lv >= 8) {
      this.duckBgm(0.32, 0.3, 0.48);
      this.recordEvent('ur_merge', `lv=${lv}`, { playbackRate: 1.0, sampleKey: 'ur_merge' });
      if (!this.playSample('ur_merge', 0.62, 0.02, 1.0)) {
        this.renovateMagic();
      }
    }
    if (played) {
      if (lv >= 5 && lv < 8 && this.comboCount >= 2) {
        const pentatonicFreq = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.5, 1567.98];
        this.marimbaNote(pentatonicFreq[idx] * 1.5, 0.24, 0.05, 0.055);
      }
      return;
    }

    const pentatonic = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.5, 1567.98];
    const root = pentatonic[idx];
    this.noiseHit(2200, 2.5, 0.05, 0.05);
    this.marimbaNote(root, 0.24, 0.15, 0);
    this.marimbaNote(root * 1.25, 0.26, 0.11, 0.045);
    if (lv >= 5 || this.comboCount >= 2) {
      this.marimbaNote(root * 1.5, 0.32, 0.10, 0.09);
    }
  }

  public unlockDust() {
    if (!this.sfxEnabled) return;
    this.recordEvent('unlock_dust');
    if (!this.playSample('unlock_dust', 0.68, 0.05)) {
      this.noiseHit(2800, 2.0, 0.12, 0.07);
      this.marimbaNote(659.25, 0.2, 0.12, 0);
      this.marimbaNote(987.77, 0.24, 0.12, 0.055);
      this.marimbaNote(1318.5, 0.32, 0.13, 0.11);
    }
  }

  public crateBreak() {
    if (!this.sfxEnabled) return;
    this.recordEvent('crate_break');
    if (!this.playSample('crate_break', 0.72, 0.1)) {
      this.noiseHit(620, 1.4, 0.12, 0.14, 0);
      this.marimbaNote(784, 0.2, 0.1, 0.04);
    }
  }

  public bubbleSpawn() {
    if (!this.sfxEnabled) return;
    this.recordEvent('bubble_spawn');
    if (!this.playSample('bubble_spawn', 0.62, 0.08)) {
      this.marimbaNote(880, 0.14, 0.08, 0);
      this.marimbaNote(1318.5, 0.16, 0.09, 0.05);
    }
  }

  public bubblePop() {
    if (!this.sfxEnabled) return;
    this.recordEvent('bubble_pop');
    if (!this.playSample('bubble_pop', 0.64, 0.12)) {
      this.genPop();
      this.marimbaNote(1174.66, 0.18, 0.1, 0.05);
    }
  }

  public uvScan() {
    if (!this.sfxEnabled) return;
    this.recordEvent('uv_scan');
    if (!this.playSample('uv_scan', 0.60, 0.06)) {
      this.marimbaNote(880, 0.16, 0.09, 0);
      this.marimbaNote(1244.5, 0.2, 0.09, 0.06);
    }
  }

  public stampSlam() {
    if (!this.sfxEnabled) return;
    this.duckBgm(0.28, 0.25, 0.42);
    this.recordEvent('stamp_slam');
    if (!this.playSample('stamp_slam', 0.78)) {
      this.noiseHit(280, 1.1, 0.14, 0.18, 0);
      this.marimbaNote(146.8, 0.18, 0.16, 0);
    }
  }

  public cashRegister() {
    if (!this.sfxEnabled) return;
    this.recordEvent('cash_register');
    if (!this.playSample('cash_register', 0.75)) {
      this.noiseHit(3200, 3.5, 0.06, 0.07, 0);
      this.marimbaNote(1046.5, 0.18, 0.14, 0);
      this.marimbaNote(1567.98, 0.32, 0.15, 0.12);
    }
  }

  public coinTick() {
    if (!this.sfxEnabled) return;
    this.recordEvent('coin_fly');
    if (!this.playSample('coin_fly', 0.42, 0.1)) {
      const jitter = 1 + (Math.random() - 0.5) * 0.08;
      this.marimbaNote(2349 * jitter, 0.09, 0.065, 0);
      this.marimbaNote(3680 * jitter, 0.06, 0.035, 0.008);
    }
  }

  public starTick() {
    if (!this.sfxEnabled) return;
    this.recordEvent('star_get');
    if (!this.playSample('star_get', 0.52, 0.08)) {
      this.marimbaNote(1567.98, 0.14, 0.09, 0);
      this.marimbaNote(2093.0, 0.18, 0.09, 0.04);
    }
  }

  public energyTick() {
    if (!this.sfxEnabled) return;
    this.recordEvent('energy_gain');
    if (!this.playSample('energy_gain', 0.56, 0.08)) {
      this.marimbaNote(880, 0.12, 0.09, 0);
      this.marimbaNote(1318.5, 0.16, 0.1, 0.04);
    }
  }

  public vaultStore() {
    if (!this.sfxEnabled) return;
    this.recordEvent('vault_store');
    if (!this.playSample('vault_store', 0.66, 0.06)) {
      this.noiseHit(900, 2.0, 0.05, 0.06);
      this.marimbaNote(659.25, 0.12, 0.1);
    }
  }

  // ==================== 奢护翻新小游戏音效 ====================

  private duckBgm(depth = 0.34, holdSec = 0.24, releaseSec = 0.45) {
    if (!this.bgmEnabled || !this.ctx || !this.bgmBus) return;
    const t0 = this.ctx.currentTime;
    const clampedDepth = Math.max(0.15, Math.min(0.9, depth));
    try {
      this.bgmBus.gain.cancelScheduledValues(t0);
      this.bgmBus.gain.setValueAtTime(this.bgmBus.gain.value, t0);
      this.bgmBus.gain.linearRampToValueAtTime(clampedDepth, t0 + 0.04);
      this.bgmBus.gain.setValueAtTime(clampedDepth, t0 + 0.04 + holdSec);
      this.bgmBus.gain.linearRampToValueAtTime(1.0, t0 + 0.04 + holdSec + releaseSec);

      if (this.ambienceBus) {
        const ambDepth = Math.min(1.0, clampedDepth + 0.18);
        this.ambienceBus.gain.cancelScheduledValues(t0);
        this.ambienceBus.gain.setValueAtTime(this.ambienceBus.gain.value, t0);
        this.ambienceBus.gain.linearRampToValueAtTime(ambDepth, t0 + 0.04);
        this.ambienceBus.gain.setValueAtTime(ambDepth, t0 + 0.04 + holdSec);
        this.ambienceBus.gain.linearRampToValueAtTime(1.0, t0 + 0.04 + holdSec + releaseSec);
      }
    } catch {
      // ignore web audio scheduling race
    }
  }

  public brushScrub(progress = 0) {
    if (!this.sfxEnabled) return;
    this.recordEvent('brush_scrub');
    const rate = 0.94 + Math.max(0, Math.min(1, progress)) * 0.22;
    if (!this.playSample('brush_scrub', 0.46, 0.14, rate)) {
      this.noiseHit(2400 * rate, 1.4, 0.1, 0.08);
    }
  }

  public careSpray(progress = 0) {
    if (!this.sfxEnabled) return;
    this.recordEvent('care_spray');
    const rate = 0.94 + Math.max(0, Math.min(1, progress)) * 0.22;
    if (!this.playSample('care_spray', 0.50, 0.1, rate)) {
      this.noiseHit(3600 * rate, 1.1, 0.12, 0.09);
    }
  }

  public careCloth(progress = 0) {
    if (!this.sfxEnabled) return;
    this.recordEvent('care_cloth');
    const rate = 0.94 + Math.max(0, Math.min(1, progress)) * 0.22;
    if (!this.playSample('care_cloth', 0.48, 0.1, rate)) {
      this.noiseHit(1800 * rate, 1.8, 0.12, 0.07);
    }
  }

  public polishStep(pctIdx: number) {
    if (!this.sfxEnabled) return;
    this.recordEvent('polish_step', String(pctIdx));
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.5, 1567.98];
    const f = scale[Math.min(scale.length - 1, Math.max(0, pctIdx))];
    this.marimbaNote(f, 0.18, 0.12);
  }

  public polishComplete() {
    if (!this.sfxEnabled) return;
    this.recordEvent('polish_sparkle');
    if (!this.playSample('polish_sparkle', 0.72)) {
      this.renovateMagic();
    }
  }

  // ==================== 短剧演出音效 ====================

  public dramaShock() {
    if (!this.sfxEnabled) return;
    this.duckBgm(0.32, 0.24, 0.44);
    this.recordEvent('drama_shock');
    if (!this.playSample('drama_shock', 0.72)) {
      this.noiseHit(420, 1.5, 0.15, 0.12);
      this.marimbaNote(261.63, 0.25, 0.12);
    }
  }

  public dramaFlash() {
    if (!this.sfxEnabled) return;
    this.recordEvent('drama_flash');
    if (!this.playSample('drama_flash', 0.68)) {
      this.noiseHit(2400, 1.8, 0.09, 0.09);
      this.marimbaNote(1046.5, 0.22, 0.12);
    }
  }

  public dramaSparkle() {
    if (!this.sfxEnabled) return;
    this.recordEvent('drama_sparkle');
    if (!this.playSample('polish_sparkle', 0.65)) {
      this.renovateMagic();
    }
  }

  public evidenceReveal() {
    if (!this.sfxEnabled) return;
    this.recordEvent('evidence_reveal');
    if (!this.playSample('chest_open', 0.58)) {
      this.marimbaNote(783.99, 0.18, 0.11, 0);
      this.marimbaNote(1174.66, 0.24, 0.12, 0.06);
    }
  }

  public typeTick() {
    if (!this.sfxEnabled) return;
    const now = performance.now();
    if (now - this.lastTypeTickAt < 58) return;
    this.lastTypeTickAt = now;
    if (!this.playSample('ui_click', 0.16, 0.18, 1.35)) {
      this.marimbaNote(1120, 0.035, 0.025);
    }
  }

  // ==================== 大堂养成与直播间音效 ====================

  public renovateMagic() {
    if (!this.sfxEnabled) return;
    this.duckBgm(0.36, 0.26, 0.46);
    this.recordEvent('renovate_magic');
    if (!this.playSample('renovate_magic', 0.72)) {
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
      notes.forEach((n, i) => this.marimbaNote(n, 0.3, 0.11, i * 0.06));
    }
  }

  public staffHire() {
    if (!this.sfxEnabled) return;
    this.recordEvent('staff_hire');
    if (!this.playSample('staff_hire', 0.72)) {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, i) => this.marimbaNote(n, 0.28, 0.12, i * 0.06));
    }
  }

  public chestOpen() {
    if (!this.sfxEnabled) return;
    this.recordEvent('chest_open');
    if (!this.playSample('chest_open', 0.68)) {
      this.renovateMagic();
    }
  }

  public levelUp() {
    if (!this.sfxEnabled) return;
    this.duckBgm(0.32, 0.3, 0.48);
    this.recordEvent('level_up');
    if (!this.playSample('level_up', 0.74)) {
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
      notes.forEach((n, i) => this.marimbaNote(n, 0.3, 0.12, i * 0.07));
    }
  }

  public liveTap() {
    if (!this.sfxEnabled) return;
    this.recordEvent('live_tap');
    if (!this.playSample('live_tap', 0.58, 0.14)) {
      const jitter = 1 + (Math.random() - 0.5) * 0.08;
      this.marimbaNote(1760 * jitter, 0.1, 0.075, 0);
      this.marimbaNote(2349.32 * jitter, 0.08, 0.05, 0.025);
    }
  }

  public liveHypeMax() {
    if (!this.sfxEnabled) return;
    this.recordEvent('live_hype');
    if (!this.playSample('live_hype', 0.75)) {
      this.renovateMagic();
    }
  }

  public countdownTick() {
    if (!this.sfxEnabled) return;
    this.recordEvent('countdown_tick');
    if (!this.playSample('countdown_tick', 0.65)) {
      this.marimbaNote(1244.5, 0.08, 0.1);
    }
  }

  public bossVoicePop() {
    if (!this.sfxEnabled) return;
    this.recordEvent('boss_voice_pop');
    if (!this.playSample('bubble_spawn', 0.54, 0.12, 1.1)) {
      this.marimbaNote(880, 0.12, 0.09);
    }
  }

  public gachaEnvelopeOpen() {
    if (!this.sfxEnabled) return;
    this.recordEvent('gacha_envelope_open');
    if (!this.playSample('chest_open', 0.58, 0.04, 1.08)) {
      this.marimbaNote(659.25, 0.14, 0.09, 0);
      this.marimbaNote(987.77, 0.18, 0.1, 0.05);
    }
  }

  public gachaReveal(rarity: 'R' | 'SR' | 'SSR') {
    if (!this.sfxEnabled) return;
    this.recordEvent('gacha_reveal', rarity);
    if (rarity === 'SSR') {
      this.duckBgm(0.32, 0.3, 0.45);
      if (!this.playSample('ur_merge', 0.72)) {
        [523.25, 659.25, 783.99, 1046.5, 1567.98].forEach((n, i) =>
          this.marimbaNote(n, 0.34, 0.12, i * 0.06)
        );
      }
      return;
    }
    if (rarity === 'SR') {
      if (!this.playSample('polish_sparkle', 0.65)) {
        [587.33, 739.99, 880, 1174.66].forEach((n, i) =>
          this.marimbaNote(n, 0.25, 0.1, i * 0.05)
        );
      }
      return;
    }
    this.staffHire();
  }

  public staffStarUp() {
    if (!this.sfxEnabled) return;
    this.recordEvent('staff_star_up');
    if (!this.playSample('level_up', 0.68)) {
      [659.25, 783.99, 987.77, 1318.5].forEach((n, i) =>
        this.marimbaNote(n, 0.24, 0.11, i * 0.05)
      );
    }
  }

  // ==================== QA 调试状态导出 ====================

  public getDebugState() {
    return {
      bgmEnabled: this.bgmEnabled,
      sfxEnabled: this.sfxEnabled,
      desiredBgm: this.desiredBgm,
      activeBgm: this.activeBgm,
      desiredAmbience: this.desiredAmbience,
      activeAmbience: this.activeAmbience,
      loadedSamplesCount: this.sampleBuffers.size,
      totalSamplesCount: Object.keys(SFX_FILES).length,
      loadedBgmKeys: Array.from(this.bgmBuffers.keys()),
      loadedAmbienceKeys: Array.from(this.ambienceBuffers.keys()),
      ctxState: this.ctx?.state ?? 'uninitialized',
      activeSfxVoices: this.activeSfxVoices,
      peakConcurrentVoices: this.peakConcurrentVoices,
      recentEvents: [...this.recentEvents]
    };
  }
}

export const sound = new SoundManager();
