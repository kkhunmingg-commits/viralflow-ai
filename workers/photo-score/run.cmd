@echo off
rem ViralFlow photo scores (record only). Copied to D:\vf-photo\run.cmd; the task "ViralFlow Photo Score" runs it.
rem Off: create an empty file D:\vf-photo\OFF.
if exist D:\vf-photo\OFF exit /b 0
if not exist D:\vf-photo\venv\Scripts\python.exe exit /b 0
set /p LIVE=<D:\vf-host\current.txt
if not exist "%LIVE%\workers\photo-score\photo_score.py" exit /b 0
set TMP=D:\vf-photo\tmp
set TEMP=D:\vf-photo\tmp
start "" /low /b /wait D:\vf-photo\venv\Scripts\python.exe "%LIVE%\workers\photo-score\photo_score.py" >> D:\vf-photo\photo-score.log 2>&1
