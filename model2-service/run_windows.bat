@echo off
cd /d "%~dp0"
call .venv\Scripts\activate.bat
set PYTHONUTF8=1
uvicorn model2.api:create_app --factory --host 127.0.0.1 --port 8000
