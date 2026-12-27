# MineDuel Android Wrapper

Lightweight Capacitor WebView wrapper for MineDuel, isolated in `mobile/` so the root npm workspaces, server build, and production deploy remain untouched.

## Configuration

The live server URL is never hardcoded in this repository. It is injected at `cap sync android` time through the `APP_URL` environment variable (falling back to `https://example.com` if unset).

1. Go to **GitHub Repository Settings → Secrets and variables → Actions**.
2. Add a new repository secret named `APP_URL` pointing to your live MineDuel origin (for example, `https://your-mineduel-domain.example`).

## Build via GitHub Actions

1. Open the **Actions** tab and select **Build Android APK**.
2. Click **Run workflow** (optionally override `app_url`, or leave it blank to use the `APP_URL` repository secret).
3. Download the uploaded `mineduel-release-v1.0.<versionCode>` artifact (or `mineduel-debug-v1.0.<versionCode>` if signing secrets are not yet configured).

Every workflow run automatically sets a monotonically increasing `versionCode` (`10 + github.run_number`) and `versionName` (`1.0.<versionCode>`).

## Persistent Signing (In-Place APK Updates)

Without a persistent keystore, each GitHub Actions runner signs debug APKs with a random ephemeral key, which forces Android users to uninstall before installing a newer build.

Generate a keystore locally (do **not** commit it):

```bash
keytool -genkeypair -v \
  -keystore mineduel-release.keystore \
  -alias mineduel \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000
```

Base64-encode it (single line, no line breaks):

```bash
# macOS / Linux
base64 -i mineduel-release.keystore | tr -d '\r\n'

# Windows PowerShell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("mineduel-release.keystore"))
```

Add these four secrets under **GitHub Repository Settings → Secrets and variables → Actions**:
- `ANDROID_KEYSTORE_BASE64`: the base64-encoded keystore string
- `ANDROID_KEYSTORE_PASSWORD`: keystore password
- `ANDROID_KEY_ALIAS`: key alias (e.g. `mineduel`)
- `ANDROID_KEY_PASSWORD`: key password

Keep a secure offline backup of the `.keystore` file and passwords. When switching from an older ephemeral `app-debug.apk` to the first persistently signed `app-release.apk`, uninstall the old APK once; all subsequent builds will update cleanly in-place.

## Build Locally

Requirements: Node.js 22, Java 21, and Android SDK (`compileSdk 35` / `build-tools 35.0.0`).

```bash
cd mobile
npm ci
APP_URL=https://your-mineduel-domain.example npx cap sync android
cd android
./gradlew assembleDebug
```

When the four `ANDROID_KEYSTORE_*` / `ANDROID_KEY_*` environment variables are unset locally, Gradle falls back cleanly to the default debug signing config and `versionCode 1` / `versionName "1.0"`. You can override version values with `-PversionCode=12 -PversionName=1.0.12`.

The debug APK is written to `mobile/android/app/build/outputs/apk/debug/app-debug.apk`.

## Self-Hosted In-App APK Updates

The server exposes two public read-only endpoints backed by `<DATA_DIR>/releases/` (override via `APP_RELEASE_DIR`; `data/` is already ignored by git):

- `GET /api/app-version` (alias `/api/mobile/version`): returns `{ available: false }` when no release is uploaded, or `{ available: true, versionCode, versionName, downloadUrl, apkSizeBytes, minSupportedVersionCode, changelog? }`.
- `GET /api/app-download` (alias `/downloads/mineduel-latest.apk`): streams the APK with `Content-Type: application/vnd.android.package-archive` and `Content-Disposition: attachment; filename="MineDuel-latest.apk"`.

Each **Build Android APK** workflow run automatically bumps `versionCode` (`10 + github.run_number`) and `versionName` (`1.0.<versionCode>`), and bundles a matching `version.json` alongside the APK in the uploaded artifact.

To publish a new release on the server:

1. Download the `mineduel-release-v1.0.<versionCode>` artifact from GitHub Actions.
2. Upload both `app-release.apk` and `version.json` into `<DATA_DIR>/releases/` on the server (or set `APP_RELEASE_DIR` to another non-git directory).
   - Example `version.json`:
     ```json
     {
       "versionCode": 15,
       "versionName": "1.0.15",
       "apkFileName": "app-release.apk",
       "downloadUrl": "/api/app-download",
       "minSupportedVersionCode": 1,
       "changelog": "Bug fixes and stability improvements."
     }
     ```
3. Players running an older Android APK see a non-intrusive `Update available (vX.Y)` banner (or a blocking modal only if their `versionCode` is below `minSupportedVersionCode`). Tapping **Update** opens `/api/app-download` in the system browser so Android downloads and prompts the standard installer. Desktop and mobile web browsers never show APK update prompts.
