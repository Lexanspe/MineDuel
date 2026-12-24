@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

if not "%~1"=="" set "ZEROTIER_IP=%~1"
if not defined ZEROTIER_IP set "ZEROTIER_IP=192.168.194.233"

if not "%~2"=="" set "PORT=%~2"
if not defined PORT set "PORT=3000"

set "HOST=0.0.0.0"
set "LOCAL_URL=http://localhost:%PORT%"
set "HEALTH_URL=http://localhost:%PORT%/api/health"
set "ZT_URL=http://%ZEROTIER_IP%:%PORT%"
set "ZT_HEALTH_URL=http://%ZEROTIER_IP%:%PORT%/api/health"

call :check_health "%HEALTH_URL%"
if not errorlevel 1 (
  echo [INFO] MineDuel server is already listening on %LOCAL_URL%.
  goto :server_ready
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
echo [INFO] Starting MineDuel server in a minimized window ("MineDuel Server") with HOST=%HOST% PORT=%PORT%...
start "MineDuel Server" /min /D "%~dp0" cmd /k npm start

echo [INFO] Waiting for %HEALTH_URL% to respond (up to 30s)...
set /a ATTEMPTS=0

:wait_loop
call :check_health "%HEALTH_URL%"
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
call :check_health "%ZT_HEALTH_URL%"
if not errorlevel 1 goto :show_banner
echo [WARN] %ZT_URL% did not respond locally on /api/health.
echo        Confirm ZeroTier is connected on %ZEROTIER_IP% and that any already-running
echo        server is bound to 0.0.0.0 instead of loopback 127.0.0.1.

:show_banner
echo.
echo ============================================================================
echo  MineDuel is ready to share over ZeroTier
echo  - Shareable URL:      %ZT_URL%
echo  - Private room links: %ZT_URL%/?room=CODE
echo  - Local URL:          %LOCAL_URL%
echo.
echo  Reminders:
echo  - Both players must be connected and authorized on the same ZeroTier network.
echo  - Allow inbound TCP port %PORT% in Windows Firewall on the ZeroTier adapter
echo    if peers cannot connect.
echo  - Closing the "MineDuel Server" window stops the server.
echo ============================================================================
echo.
pause
exit /b 0

:check_health
set "PROBE_URL=%~1"
where curl.exe >nul 2>&1
if not errorlevel 1 (
  curl.exe -fsS --max-time 2 "%PROBE_URL%" >nul 2>&1
  exit /b !ERRORLEVEL!
)
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri '%PROBE_URL%' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
exit /b !ERRORLEVEL!
