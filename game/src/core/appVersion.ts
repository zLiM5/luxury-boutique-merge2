export const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';
export const APP_BUILD_TIME = typeof __APP_BUILD_TIME__ !== 'undefined' ? __APP_BUILD_TIME__ : 'local';

export interface OnlineVersionCheckResult {
  status: 'latest' | 'outdated' | 'offline' | 'dev';
  remoteVersion?: string;
  remoteBuildTime?: string;
}

interface RemoteVersionPayload {
  appVersion?: string;
  buildTime?: string;
  version?: string;
}

export async function verifyOnlineVersion(): Promise<OnlineVersionCheckResult> {
  if (!import.meta.env.PROD || window.location.search.includes('qa=1')) {
    return { status: 'dev' };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, {
      cache: 'no-store',
      signal: controller.signal
    });
    if (!res.ok) {
      return { status: 'offline' };
    }
    const data = (await res.json()) as RemoteVersionPayload;
    const remoteVersion = data.appVersion || data.version || '';
    if (!remoteVersion) {
      return { status: 'offline' };
    }
    return {
      status: remoteVersion === APP_VERSION ? 'latest' : 'outdated',
      remoteVersion,
      remoteBuildTime: data.buildTime
    };
  } catch {
    return { status: 'offline' };
  } finally {
    window.clearTimeout(timer);
  }
}
