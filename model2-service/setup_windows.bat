@echo off
cd /d "%~dp0"
py -3 -m venv .venv || goto :fail
call .venv\Scripts\activate.bat
python -m pip install --upgrade pip
pip install -r requirements.txt || goto :fail
echo Done. Install Tesseract with Odia data (see README), then run run_windows.bat
goto :eof
:fail
echo Setup failed.
exit /b 1
