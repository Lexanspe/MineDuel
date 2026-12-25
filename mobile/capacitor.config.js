/** @type {import('@capacitor/cli').CapacitorConfig} */
const rawUrl = (process.env.APP_URL || '').trim();
const appUrl = rawUrl || 'https://example.com';

const server = {
  url: appUrl,
  androidScheme: 'https',
};

if (appUrl.startsWith('http://')) {
  server.cleartext = true;
}

const config = {
  appId: 'com.mineduel.app',
  appName: 'MineDuel',
  webDir: 'www',
  backgroundColor: '#262522',
  server,
  android: {
    backgroundColor: '#262522',
    allowMixedContent: false,
    // captureInput: true uses Capacitor's BaseInputConnection wrapper, which breaks Android IME Backspace/composition.
    captureInput: false,
    // MainActivity handles edge-to-edge system bar, display cutout, and IME insets natively.
    adjustMarginsForEdgeToEdge: 'disable',
  },
};

module.exports = config;
