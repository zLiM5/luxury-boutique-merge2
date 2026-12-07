// 抖音小游戏 (tt) 与 Web/PWA 双端统一平台适配层
export interface TtInnerAudioContext {
  src: string;
  loop: boolean;
  volume: number;
  autoplay: boolean;
  playbackRate?: number;
  play: () => void;
  pause: () => void;
  stop: () => void;
  destroy: () => void;
  onError?: (cb: (err: unknown) => void) => void;
}

interface TtStorageApi {
  getStorageSync?: (key: string) => string;
  setStorageSync?: (key: string, data: string) => void;
  removeStorageSync?: (key: string) => void;
  vibrateShort?: (opts?: { type?: 'light' | 'medium' | 'heavy' }) => void;
  createInnerAudioContext?: () => TtInnerAudioContext;
  createRewardedVideoAd?: (opts: { adUnitId: string }) => {
    show: () => Promise<void>;
    load: () => Promise<void>;
    onClose: (cb: (res: { isEnded: boolean }) => void) => void;
    offClose: (cb: (res: { isEnded: boolean }) => void) => void;
  };
  loadSubpackage?: (opts: {
    name: string;
    success?: () => void;
    fail?: (err: unknown) => void;
  }) => void;
  showToast?: (opts: { title: string; icon?: string }) => void;
}

declare global {
  interface Window {
    tt?: TtStorageApi;
  }
}

export class PlatformAdapter {
  public readonly isDouyinMiniGame: boolean;

  constructor() {
    this.isDouyinMiniGame = typeof window !== 'undefined' && typeof window.tt !== 'undefined';
  }

  public getItem(key: string): string | null {
    try {
      if (this.isDouyinMiniGame && window.tt?.getStorageSync) {
        const val = window.tt.getStorageSync(key);
        return val || null;
      }
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  public setItem(key: string, value: string): void {
    try {
      if (this.isDouyinMiniGame && window.tt?.setStorageSync) {
        window.tt.setStorageSync(key, value);
        return;
      }
      localStorage.setItem(key, value);
    } catch {
      // ignore storage quota errors
    }
  }

  public removeItem(key: string): void {
    try {
      if (this.isDouyinMiniGame && window.tt?.removeStorageSync) {
        window.tt.removeStorageSync(key);
        return;
      }
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }

  /** 短促触觉震动反馈（合成、打假红章、奢护完成时触发） */
  public vibrate(style: 'light' | 'medium' | 'heavy' = 'light'): void {
    try {
      if (this.isDouyinMiniGame && window.tt?.vibrateShort) {
        window.tt.vibrateShort({ type: style });
        return;
      }
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        const ms = style === 'heavy' ? 28 : style === 'medium' ? 16 : 8;
        navigator.vibrate(ms);
      }
    } catch {
      // ignore unsupported browsers
    }
  }

  /** 抖音小游戏分包预加载（非阻塞，Web 端直接静默通过） */
  public preloadSubpackage(name: string): Promise<void> {
    return new Promise((resolve) => {
      if (this.isDouyinMiniGame && window.tt?.loadSubpackage) {
        window.tt.loadSubpackage({
          name,
          success: () => resolve(),
          fail: () => resolve()
        });
        return;
      }
      resolve();
    });
  }

  /** 抖音小游戏原生音频实例封装（Web 端返回 null，自动走 Web Audio 引擎） */
  public createMiniGameAudio(
    src: string,
    opts?: { loop?: boolean; volume?: number; autoplay?: boolean; playbackRate?: number }
  ): TtInnerAudioContext | null {
    if (this.isDouyinMiniGame && window.tt?.createInnerAudioContext) {
      try {
        const audio = window.tt.createInnerAudioContext();
        audio.src = src;
        audio.loop = !!opts?.loop;
        audio.volume = opts?.volume ?? 1;
        audio.autoplay = !!opts?.autoplay;
        if (typeof opts?.playbackRate === 'number' && 'playbackRate' in audio) {
          audio.playbackRate = opts.playbackRate;
        }
        return audio;
      } catch {
        return null;
      }
    }
    return null;
  }

  /** 统一激励视频调用接口：抖音端拉起 tt.createRewardedVideoAd，Web 端回调自定义弹窗 */
  public showRewardedAd(
    adUnitId: string,
    onReward: () => void,
    fallbackWebUi: () => void
  ): void {
    if (this.isDouyinMiniGame && window.tt?.createRewardedVideoAd) {
      try {
        const ad = window.tt.createRewardedVideoAd({ adUnitId });
        const onClose = (res: { isEnded: boolean }) => {
          ad.offClose(onClose);
          if (res?.isEnded) onReward();
        };
        ad.onClose(onClose);
        ad.show().catch(() => {
          ad.load()
            .then(() => ad.show())
            .catch(() => fallbackWebUi());
        });
        return;
      } catch {
        // fallback below
      }
    }
    fallbackWebUi();
  }
}

export const platform = new PlatformAdapter();
