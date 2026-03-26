@echo off
cd /d "%~dp0"

python --version >nul 2>&1
if errorlevel 1 (
    echo Python not found.
    echo Please install Python 3.8+ first.
    pause
    exit /b 1
)

python -m pip --version >nul 2>&1
if errorlevel 1 (
    echo pip not found.
    pause
    exit /b 1
)

echo Installing requirements...
python -m pip install -r requirements.txt -i https://pypi.tuna.tsinghua.edu.cn/simple

echo Starting server...
start "" cmd /c "timeout /t 2 >nul && start http://127.0.0.1:8000"
python server.py

pause