@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
set "FLOW_APP="
if defined DSH_DESKTOP_NODE_EXECUTABLE for %%I in ("%DSH_DESKTOP_NODE_EXECUTABLE%") do if exist "%%~dpIresources\runtime\primary-runtime\dependencies\node\bin\node.exe" set "FLOW_APP=%%~dpI."
for %%H in (HKCU HKLM) do if not defined FLOW_APP for /f "tokens=2,*" %%A in ('reg query "%%H\Software\Microsoft\Windows\CurrentVersion\Uninstall\1bf39983-50d0-5fe0-9ef4-cece76f67c5e" /v InstallLocation 2^>nul') do if /i "%%A"=="REG_SZ" if exist "%%B\DeepSeek Harness.exe" set "FLOW_APP=%%B"
for %%D in ("%LOCALAPPDATA%\Programs\DeepSeek Harness" "%ProgramFiles%\DeepSeek Harness" "%ProgramW6432%\DeepSeek Harness") do if not defined FLOW_APP if exist "%%~D\DeepSeek Harness.exe" set "FLOW_APP=%%~D"
if not defined FLOW_APP for /f "delims=" %%I in ('where dsh.cmd 2^>nul') do if exist "%%~dpI..\..\..\..\DeepSeek Harness.exe" set "FLOW_APP=%%~dpI..\..\..\.."
if not defined FLOW_APP goto missing
if not exist "%FLOW_APP%\resources\runtime\primary-runtime\dependencies\node\bin\node.exe" goto missing
"%FLOW_APP%\resources\runtime\primary-runtime\dependencies\node\bin\node.exe" "%~dp0install-flow.cjs" "%FLOW_APP%"
set "FLOW_EXIT=%ERRORLEVEL%"
goto finish
:missing
echo 找不到 Windows DSH。请先安装并打开一次 DeepSeek Harness，或按使用说明在插件页添加本地 TGZ。
set "FLOW_EXIT=1"
:finish
if not defined FLOW_INSTALL_NONINTERACTIVE pause
exit /b %FLOW_EXIT%
