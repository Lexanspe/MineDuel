const NETWORK_ERROR_PATTERN =
  /failed to fetch|networkerror|load failed|fetch failed|err_internet_disconnected|econnrefused|network request failed/i;

const DEFAULT_RECONNECT_DELAYS_MS: readonly number[] = [5000, 7500, 10000];

export function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (err instanceof TypeError) {
    return true;
  }
  if (err instanceof Error && NETWORK_ERROR_PATTERN.test(err.message)) {
    return true;
  }
  return false;
}

export function formatOfflineAwareError(
  err: unknown,
  offlineMessage: string,
  fallbackMessage: string,
  forceOffline = false,
): string {
  if (forceOffline || isLikelyNetworkError(err)) {
    return offlineMessage;
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return fallbackMessage;
}

export async function probeServerHealth(
  apiBaseUrl: string,
  fetchImpl?: typeof fetch,
  timeoutMs = 4500,
): Promise<boolean> {
  const fn = fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fn) return false;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller && timeoutMs > 0
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null;
  try {
    const res = await fn(`${apiBaseUrl.replace(/\/+$/, '')}/api/health`, {
      method: 'GET',
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
    return Boolean(res.ok);
  } catch {
    return false;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export interface NetworkReconnectOptions {
  readonly probe: () => Promise<boolean>;
  readonly onReconnected?: () => void;
  readonly delaysMs?: readonly number[];
}

export class NetworkStatusTracker {
  private navigatorOffline: boolean;
  private networkFailureDetected = false;
  private reconnecting = false;
  private probeFn: (() => Promise<boolean>) | null = null;
  private onReconnectedFn: (() => void) | null = null;
  private delaysMs: readonly number[] = DEFAULT_RECONNECT_DELAYS_MS;
  private backoffIndex = 0;
  private probeTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlightProbe: Promise<boolean> | null = null;
  private detachListenersFn: (() => void) | null = null;
  private readonly listeners = new Set<(offline: boolean, reconnecting: boolean) => void>();

  constructor(initialNavigatorOnline?: boolean) {
    if (typeof initialNavigatorOnline === 'boolean') {
      this.navigatorOffline = !initialNavigatorOnline;
    } else if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
      this.navigatorOffline = !navigator.onLine;
    } else {
      this.navigatorOffline = false;
    }
  }

  isOffline(): boolean {
    return this.navigatorOffline || this.networkFailureDetected;
  }

  isReconnecting(): boolean {
    return this.reconnecting;
  }

  subscribe(listener: (offline: boolean, reconnecting: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitIfChanged(prevOffline: boolean, prevReconnecting: boolean): void {
    const nextOffline = this.isOffline();
    const nextReconnecting = this.reconnecting;
    if (nextOffline === prevOffline && nextReconnecting === prevReconnecting) return;
    for (const listener of this.listeners) {
      listener(nextOffline, nextReconnecting);
    }
  }

  private clearProbeTimer(): void {
    if (this.probeTimer !== null) {
      clearTimeout(this.probeTimer);
      this.probeTimer = null;
    }
  }

  private isDocumentHidden(): boolean {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  }

  configureReconnect(opts: NetworkReconnectOptions): void {
    this.probeFn = opts.probe;
    this.onReconnectedFn = opts.onReconnected ?? null;
    this.delaysMs =
      opts.delaysMs && opts.delaysMs.length > 0 ? opts.delaysMs : DEFAULT_RECONNECT_DELAYS_MS;
    if (this.isOffline()) {
      this.ensureProbeScheduled();
    }
  }

  ensureProbeScheduled(): void {
    if (!this.probeFn || !this.isOffline() || this.isDocumentHidden()) return;
    if (this.probeTimer !== null || this.inFlightProbe !== null) return;
    const delay =
      this.delaysMs[Math.min(this.backoffIndex, this.delaysMs.length - 1)] ?? 5000;
    this.probeTimer = setTimeout(() => {
      this.probeTimer = null;
      if (!this.isOffline() || this.isDocumentHidden()) return;
      void this.attemptReconnect();
    }, delay);
  }

  attemptReconnect(): Promise<boolean> {
    if (this.inFlightProbe) return this.inFlightProbe;
    if (!this.probeFn) return Promise.resolve(!this.isOffline());

    this.clearProbeTimer();
    const prevOffline = this.isOffline();
    const prevReconnecting = this.reconnecting;
    this.reconnecting = true;
    this.emitIfChanged(prevOffline, prevReconnecting);

    const run = this.probeFn()
      .then((ok) => {
        const curOffline = this.isOffline();
        const curReconnecting = this.reconnecting;
        this.reconnecting = false;
        if (ok) {
          this.navigatorOffline = false;
          this.networkFailureDetected = false;
          this.backoffIndex = 0;
          this.emitIfChanged(curOffline, curReconnecting);
          this.onReconnectedFn?.();
          return true;
        }
        this.networkFailureDetected = true;
        this.backoffIndex = Math.min(this.backoffIndex + 1, this.delaysMs.length - 1);
        this.emitIfChanged(curOffline, curReconnecting);
        this.ensureProbeScheduled();
        return false;
      })
      .catch(() => {
        const curOffline = this.isOffline();
        const curReconnecting = this.reconnecting;
        this.reconnecting = false;
        this.networkFailureDetected = true;
        this.backoffIndex = Math.min(this.backoffIndex + 1, this.delaysMs.length - 1);
        this.emitIfChanged(curOffline, curReconnecting);
        this.ensureProbeScheduled();
        return false;
      })
      .finally(() => {
        this.inFlightProbe = null;
      });

    this.inFlightProbe = run;
    return run;
  }

  reportNavigatorStatus(online: boolean): void {
    const prevOffline = this.isOffline();
    const prevReconnecting = this.reconnecting;
    this.navigatorOffline = !online;
    if (online) {
      this.backoffIndex = 0;
      if (this.probeFn) {
        this.emitIfChanged(prevOffline, prevReconnecting);
        void this.attemptReconnect();
        return;
      }
      this.networkFailureDetected = false;
      this.clearProbeTimer();
    } else {
      this.ensureProbeScheduled();
    }
    this.emitIfChanged(prevOffline, prevReconnecting);
  }

  reportNetworkFailure(): void {
    const prevOffline = this.isOffline();
    const prevReconnecting = this.reconnecting;
    this.networkFailureDetected = true;
    this.emitIfChanged(prevOffline, prevReconnecting);
    this.ensureProbeScheduled();
  }

  reportNetworkSuccess(): void {
    const prevOffline = this.isOffline();
    const prevReconnecting = this.reconnecting;
    this.navigatorOffline = false;
    this.networkFailureDetected = false;
    this.reconnecting = false;
    this.backoffIndex = 0;
    this.clearProbeTimer();
    this.emitIfChanged(prevOffline, prevReconnecting);
  }

  attachWindowListeners(): () => void {
    if (this.detachListenersFn) return this.detachListenersFn;
    if (typeof window === 'undefined') return () => {};
    const onOffline = () => this.reportNavigatorStatus(false);
    const onOnline = () => this.reportNavigatorStatus(true);
    const onVisibility = () => {
      if (this.isDocumentHidden()) {
        this.clearProbeTimer();
      } else if (this.isOffline()) {
        this.backoffIndex = 0;
        if (this.probeFn) {
          void this.attemptReconnect();
        } else {
          this.ensureProbeScheduled();
        }
      }
    };
    const navConn = (
      typeof navigator !== 'undefined'
        ? (navigator as unknown as { connection?: EventTarget }).connection
        : undefined
    );
    const onConnChange = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.reportNavigatorStatus(false);
      } else if (this.isOffline() && this.probeFn) {
        this.backoffIndex = 0;
        void this.attemptReconnect();
      }
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    navConn?.addEventListener?.('change', onConnChange);
    const detach = () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
      navConn?.removeEventListener?.('change', onConnChange);
      this.detachListenersFn = null;
    };
    this.detachListenersFn = detach;
    return detach;
  }

  destroy(): void {
    this.clearProbeTimer();
    this.detachListenersFn?.();
  }
}
