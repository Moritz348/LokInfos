@echo off
cd /d "%~dp0"
where pythonw >nul 2>nul && (start "" pythonw "%~dp0lokinfos\app.py") || (start "" pyw "%~dp0lokinfos\app.py")
