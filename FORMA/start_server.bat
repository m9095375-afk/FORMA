@echo off
cd /d "%~dp0"

python --version >nul 2>&1
if not errorlevel 1 goto use_python

py --version >nul 2>&1
if not errorlevel 1 goto use_launcher

if exist "C:\msys64\mingw64\bin\python.exe" goto use_msys_python

echo Python was not found. Install Python or add it to PATH.
pause
exit /b 1

:use_python
python server.py
goto finished

:use_launcher
py server.py
goto finished

:use_msys_python
"C:\msys64\mingw64\bin\python.exe" server.py

:finished
if errorlevel 1 pause
