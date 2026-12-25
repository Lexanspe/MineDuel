# MineDuel Android Wrapper

Lightweight Capacitor WebView wrapper for MineDuel, isolated in `mobile/` so the root npm workspaces, server build, and production deploy remain untouched.

## Configuration

The live server URL is never hardcoded in this repository. It is injected at `cap sync android` time through the `APP_URL` environment variable (falling back to `https://example.com` if unset).

1. Go to **GitHub Repository Settings → Secrets and variables → Actions**.
2. Add a new repository secret named `APP_URL` pointing to your live MineDuel origin (for example, `https://your-mineduel-domain.example`).

## Build via GitHub Actions

1. Open the **Actions** tab and select **Build Android APK**.
2. Click **Run workflow** (optionally override `app_url`, or leave it blank to use the `APP_URL` repository secret).
3. Download the `app-debug` artifact (`app-debug.apk`) once the run finishes.

## Build Locally

Requirements: Node.js 22, Java 21, and Android SDK (`compileSdk 35` / `build-tools 35.0.0`).

```bash
cd mobile
npm ci
APP_URL=https://your-mineduel-domain.example npx cap sync android
cd android
./gradlew assembleDebug
```

The debug APK is written to `mobile/android/app/build/outputs/apk/debug/app-debug.apk`.
