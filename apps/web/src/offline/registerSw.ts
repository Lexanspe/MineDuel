export interface SwRegisterEnv {
  readonly isProd: boolean;
  readonly hasServiceWorker: boolean;
  readonly protocol: string;
  readonly hostname: string;
}

export function canRegisterServiceWorker(env: SwRegisterEnv): boolean {
  if (!env.isProd || !env.hasServiceWorker) return false;
  if (env.protocol === 'https:') return true;
  return (
    env.protocol === 'http:' &&
    (env.hostname === 'localhost' || env.hostname === '127.0.0.1')
  );
}

export function registerServiceWorker(): void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  const isProd = Boolean((import.meta as unknown as { env?: { PROD?: boolean } }).env?.PROD);
  const env: SwRegisterEnv = {
    isProd,
    hasServiceWorker: 'serviceWorker' in navigator && Boolean(navigator.serviceWorker),
    protocol: window.location?.protocol ?? '',
    hostname: window.location?.hostname ?? '',
  };
  if (!canRegisterServiceWorker(env)) return;

  const doRegister = () => {
    navigator.serviceWorker
      .register('./sw.js')
      .then((registration) => {
        window.addEventListener('online', () => {
          void registration.update().catch(() => {
            // ignore update errors while transitioning connectivity
          });
        });
      })
      .catch(() => {
        // Silently ignore in restricted WebViews or private browsing modes.
      });
  };

  if (typeof document !== 'undefined' && document.readyState === 'complete') {
    doRegister();
  } else {
    window.addEventListener('load', doRegister, { once: true });
  }
}
