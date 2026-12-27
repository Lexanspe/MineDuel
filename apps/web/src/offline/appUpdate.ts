export const DISMISSED_APP_UPDATE_KEY = 'mineduel.android.dismissedVersionCode.v1';

export interface InstalledAndroidAppInfo {
  readonly versionCode: number;
  readonly versionName: string;
}

export interface AppVersionAvailable {
  readonly available: true;
  readonly versionCode: number;
  readonly versionName: string;
  readonly downloadUrl: string;
  readonly apkSizeBytes?: number;
  readonly minSupportedVersionCode: number;
  readonly changelog?: string;
}

export type AppVersionResponse = { readonly available: false } | AppVersionAvailable;

export interface AppUpdateCheckResult {
  readonly installed: InstalledAndroidAppInfo;
  readonly latest: AppVersionAvailable;
  readonly updateAvailable: boolean;
  readonly required: boolean;
}

interface MineDuelAndroidBridge {
  getAppVersionCode?: () => number;
  getAppVersionName?: () => string;
  openExternalUrl?: (url: string) => boolean;
}

function getAndroidBridge(): MineDuelAndroidBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { MineDuelAndroid?: MineDuelAndroidBridge }).MineDuelAndroid;
  return bridge && typeof bridge === 'object' ? bridge : null;
}

/**
 * Returns the installed Android APK version info when running inside the Capacitor APK,
 * or null on desktop and mobile web browsers.
 */
export function getInstalledAndroidAppInfo(): InstalledAndroidAppInfo | null {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.getAppVersionCode !== 'function') {
    return null;
  }
  try {
    const rawCode = bridge.getAppVersionCode();
    if (typeof rawCode !== 'number' || !Number.isFinite(rawCode) || rawCode <= 0) {
      return null;
    }
    const rawName = typeof bridge.getAppVersionName === 'function' ? bridge.getAppVersionName() : '1.0';
    const versionName = typeof rawName === 'string' && rawName.trim().length > 0 ? rawName.trim() : '1.0';
    return {
      versionCode: Math.floor(rawCode),
      versionName,
    };
  } catch {
    return null;
  }
}

export function loadDismissedUpdateVersionCode(): number | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(DISMISSED_APP_UPDATE_KEY);
    if (!raw) return null;
    const num = Number(raw);
    return Number.isInteger(num) && num > 0 ? num : null;
  } catch {
    return null;
  }
}

export function saveDismissedUpdateVersionCode(versionCode: number): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (!Number.isInteger(versionCode) || versionCode <= 0) return;
    window.localStorage.setItem(DISMISSED_APP_UPDATE_KEY, String(versionCode));
  } catch {
    // ignore storage errors
  }
}

export function clearDismissedUpdateVersionCode(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(DISMISSED_APP_UPDATE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function evaluateAppUpdate(
  installed: InstalledAndroidAppInfo,
  latest: AppVersionResponse,
): AppUpdateCheckResult | null {
  if (!latest.available) return null;
  const updateAvailable = latest.versionCode > installed.versionCode;
  const required = updateAvailable && installed.versionCode < latest.minSupportedVersionCode;
  return {
    installed,
    latest,
    updateAvailable,
    required,
  };
}

export async function fetchLatestAppVersion(
  apiBaseUrl: string,
  fetchImpl?: typeof fetch,
): Promise<AppVersionResponse> {
  const fn = fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fn) return { available: false };
  const res = await fn(`${apiBaseUrl.replace(/\/+$/, '')}/api/app-version`, {
    method: 'GET',
    cache: 'no-store',
  });
  if (!res.ok) {
    return { available: false };
  }
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!data || data.available !== true) {
    return { available: false };
  }
  const versionCode = data.versionCode;
  const versionName = data.versionName;
  if (
    typeof versionCode !== 'number' ||
    !Number.isInteger(versionCode) ||
    versionCode <= 0 ||
    typeof versionName !== 'string' ||
    versionName.trim().length === 0
  ) {
    return { available: false };
  }
  const minSupportedVersionCode =
    typeof data.minSupportedVersionCode === 'number' &&
    Number.isInteger(data.minSupportedVersionCode) &&
    data.minSupportedVersionCode > 0
      ? data.minSupportedVersionCode
      : 1;
  const downloadUrl =
    typeof data.downloadUrl === 'string' && data.downloadUrl.trim().length > 0
      ? data.downloadUrl.trim()
      : '/api/app-download';
  const apkSizeBytes =
    typeof data.apkSizeBytes === 'number' && Number.isFinite(data.apkSizeBytes) && data.apkSizeBytes > 0
      ? Math.floor(data.apkSizeBytes)
      : undefined;
  const changelog =
    typeof data.changelog === 'string' && data.changelog.trim().length > 0
      ? data.changelog.trim()
      : undefined;
  return {
    available: true,
    versionCode,
    versionName: versionName.trim(),
    downloadUrl,
    minSupportedVersionCode,
    ...(apkSizeBytes !== undefined ? { apkSizeBytes } : {}),
    ...(changelog ? { changelog } : {}),
  };
}

export function openAppUpdateDownload(downloadUrl: string, origin: string): boolean {
  let resolved: string;
  try {
    resolved = new URL(downloadUrl, origin).toString();
  } catch {
    return false;
  }
  if (!resolved.startsWith('https://') && !resolved.startsWith('http://')) {
    return false;
  }
  const bridge = getAndroidBridge();
  if (bridge && typeof bridge.openExternalUrl === 'function') {
    try {
      return Boolean(bridge.openExternalUrl(resolved));
    } catch {
      // fall through to window.open
    }
  }
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(resolved, '_blank', 'noopener,noreferrer');
    return true;
  }
  return false;
}
