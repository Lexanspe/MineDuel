@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

set "PORT=3000"
set "HEALTH_URL=http://localhost:%PORT%/api/health"
set "LOCAL_URL=http://localhost:%PORT%"

where cloudflared >nul 2>&1
if errorlevel 1 (
  echo [ERROR] cloudflared was not found in PATH.
  echo.
  echo Install it with:
  echo   winget install --id Cloudflare.cloudflared
  echo.
  echo After installing, open a new terminal window and run start-cloudflare.bat again.
  pause
  exit /b 1
)

call :check_health
if not errorlevel 1 (
  echo [INFO] MineDuel server is already listening on %LOCAL_URL%.
  goto :start_tunnel
)

if not exist "apps\server\dist\index.js" goto :build_first
if not exist "apps\web\dist\index.html" goto :build_first
goto :launch_server

:build_first
echo [INFO] Production build not found. Running npm run build...
call npm run build
if errorlevel 1 (
  echo [ERROR] Build failed. Fix build errors and try again.
  pause
  exit /b 1
)

:launch_server
echo [INFO] Starting MineDuel server in a minimized window ("MineDuel Server")...
start "MineDuel Server" /min /D "%~dp0" cmd /k npm start

echo [INFO] Waiting for %HEALTH_URL% to respond (up to 30s)...
set /a ATTEMPTS=0

:wait_loop
call :check_health
if not errorlevel 1 goto :server_ready
set /a ATTEMPTS+=1
if !ATTEMPTS! GEQ 30 (
  echo [ERROR] Server did not respond on %HEALTH_URL% within 30 seconds.
  echo         Check the "MineDuel Server" window for startup errors.
  pause
  exit /b 1
)
timeout /t 1 /nobreak >nul
goto :wait_loop

:server_ready
echo [INFO] Local server is ready on %LOCAL_URL%.

:start_tunnel
echo.
echo ============================================================================
echo  Starting Cloudflare Quick Tunnel to %LOCAL_URL%
echo  - Share the generated https://*.trycloudflare.com URL directly.
echo  - Private room links (https://*.trycloudflare.com/?room=CODE) work as-is.
echo  - Close this window (or press Ctrl+C) to stop the tunnel.
echo  - Close the "MineDuel Server" window to stop the local server.
echo ============================================================================
echo.
cloudflared tunnel --url %LOCAL_URL%
exit /b %ERRORLEVEL%

:check_health
where curl.exe >nul 2>&1
if not errorlevel 1 (
  curl.exe -fsS --max-time 2 "%HEALTH_URL%" >nul 2>&1
  exit /b !ERRORLEVEL!
)
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri '%HEALTH_URL%' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
exit /b !ERRORLEVEL!
