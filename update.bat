@echo off
cd /d "%~dp0"

git --version >nul 2>&1
if errorlevel 1 (
    echo Git not found.
    echo Please install Git first.
    pause
    exit /b 1
)

if not exist ".git" (
    echo This folder is not a Git repository.
    echo update.bat can only be used after git clone.
    pause
    exit /b 1
)

echo Fetching latest code...
git pull

if errorlevel 1 (
    echo Git pull failed.
    pause
    exit /b 1
)

echo Update completed successfully.
pause