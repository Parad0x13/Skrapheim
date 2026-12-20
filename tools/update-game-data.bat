@echo off
rem Reads building data and models from the installed game into public\. Run after a game update.
setlocal
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  echo First run: installing the Unity file reader...
  python -m venv .venv || goto fail
)
.venv\Scripts\python -c "import UnityPy, numpy" 2>nul || .venv\Scripts\python -m pip install --quiet --disable-pip-version-check --only-binary :all: UnityPy==1.25.2 numpy || goto fail
.venv\Scripts\python extract_building.py || goto fail
.venv\Scripts\python extract_models.py || goto fail
if not defined NOPAUSE pause
exit /b 0
:fail
echo.
echo It did not finish. The previous data was left as it was.
if not defined NOPAUSE pause
exit /b 1
