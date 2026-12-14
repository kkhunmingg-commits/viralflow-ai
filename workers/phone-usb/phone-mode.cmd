@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PIP_CACHE_DIR=D:\cache\pip
set TEMP=D:\cache\tmp
set TMP=D:\cache\tmp
if not exist .venv\Scripts\python.exe (
  "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" -m venv .venv
  .venv\Scripts\python -m pip install -q uiautomator2
)
if "%~1"=="" (
  .venv\Scripts\python phone_agent.py status
  .venv\Scripts\python phone_agent.py check
  pause
) else (
  .venv\Scripts\python phone_agent.py %*
)
