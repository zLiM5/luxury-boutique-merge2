/// <reference types="vite/client" />

let swRegistration: ServiceWorkerRegistration | null = null;
let pwaInitialized = false;

const INSTALL_TIP_DISMISSED_KEY = 'luxury_ios_install_tip_dismissed';

function isIosBrowserNeedingInstall(): boolean {
  const ua = navigator.userAgent || '';
  const isIosDevice =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIosDevice) return false;

  const isStandalone =
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone) ||
    window.matchMedia('(display-mode: standalone)').matches;
  if (isStandalone) return false;

  try {
    if (sessionStorage.getItem(INSTALL_TIP_DISMISSED_KEY) === '1') return false;
  } catch {
    // ignore storage restriction
  }
  return true;
}

function mountIosInstallTip(): void {
  if (!isIosBrowserNeedingInstall()) return;
  if (document.getElementById('ios-install-tip')) return;

  const shell = document.getElementById('phone-shell') || document.body;
  const tip = document.createElement('div');
  tip.id = 'ios-install-tip';
  tip.className = 'ios-install-tip';
  tip.innerHTML = `
    <span class="ios-install-tip-text">点底部分享 <b>⎋</b> → <b>添加到主屏幕</b>，全屏离线演示</span>
    <button type="button" class="ios-install-tip-close" aria-label="关闭提示">✕</button>
  `;

  tip.querySelector('.ios-install-tip-close')?.addEventListener('click', () => {
    try {
      sessionStorage.setItem(INSTALL_TIP_DISMISSED_KEY, '1');
    } catch {
      // ignore
    }
    tip.remove();
  });

  shell.appendChild(tip);
}

export async function checkForPwaUpdate(): Promise<'updated' | 'latest' | 'unsupported'> {
  if (!swRegistration) return 'unsupported';
  try {
    await swRegistration.update();
    if (swRegistration.waiting) {
      swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
      return 'updated';
    }
    return swRegistration.installing ? 'updated' : 'latest';
  } catch {
    return 'latest';
  }
}

export function initPwa(): void {
  if (pwaInitialized) return;
  pwaInitialized = true;
  if (window.location.search.includes('qa=1')) return;

  mountIosInstallTip();

  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !window.isSecureContext) {
    return;
  }

  let hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) {
      hadController = true;
      return;
    }
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });

  const registerSw = async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', {
        scope: './',
        updateViaCache: 'none'
      });
      swRegistration = reg;

      if (reg.waiting && hadController) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }

      reg.addEventListener('updatefound', () => {
        const nextWorker = reg.installing;
        if (!nextWorker) return;
        nextWorker.addEventListener('statechange', () => {
          if (nextWorker.state === 'installed' && navigator.serviceWorker.controller) {
            nextWorker.postMessage({ type: 'SKIP_WAITING' });
          }
        });
      });

      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
          reg.update().catch(() => {});
        }
      });

      window.setInterval(() => {
        reg.update().catch(() => {});
      }, 10 * 60 * 1000);
    } catch {
      // ignore registration errors on unsupported environments
    }
  };

  const scheduleRegisterSw = () => {
    window.setTimeout(() => {
      void registerSw();
    }, 2500);
  };

  if (document.readyState === 'complete') {
    scheduleRegisterSw();
  } else {
    window.addEventListener('load', scheduleRegisterSw, { once: true });
  }
}
