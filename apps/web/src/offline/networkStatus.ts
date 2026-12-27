const NETWORK_ERROR_PATTERN =
  /failed to fetch|networkerror|load failed|fetch failed|err_internet_disconnected|econnrefused|network request failed/i;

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

export class NetworkStatusTracker {
  private navigatorOffline: boolean;
  private networkFailureDetected = false;
  private readonly listeners = new Set<(offline: boolean) => void>();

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

  subscribe(listener: (offline: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitIfChanged(prevOffline: boolean): void {
    const nextOffline = this.isOffline();
    if (nextOffline === prevOffline) return;
    for (const listener of this.listeners) {
      listener(nextOffline);
    }
  }

  reportNavigatorStatus(online: boolean): void {
    const prev = this.isOffline();
    this.navigatorOffline = !online;
    if (online) {
      this.networkFailureDetected = false;
    }
    this.emitIfChanged(prev);
  }

  reportNetworkFailure(): void {
    const prev = this.isOffline();
    this.networkFailureDetected = true;
    this.emitIfChanged(prev);
  }

  reportNetworkSuccess(): void {
    const prev = this.isOffline();
    this.navigatorOffline = false;
    this.networkFailureDetected = false;
    this.emitIfChanged(prev);
  }

  attachWindowListeners(): () => void {
    if (typeof window === 'undefined') return () => {};
    const onOffline = () => this.reportNavigatorStatus(false);
    const onOnline = () => this.reportNavigatorStatus(true);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }
}
