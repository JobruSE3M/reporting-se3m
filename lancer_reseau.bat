@echo off
cd /d "%~dp0"
if not exist .venv python -m venv .venv
.venv\Scripts\pip install -q -r requirements.txt
rem Autorise le port 8765 sur le reseau PRIVE (une seule fois, demande les droits admin)
netsh advfirewall firewall show rule name="Studio SE3M" >nul 2>&1 || powershell -Command "Start-Process netsh -Verb RunAs -ArgumentList 'advfirewall firewall add rule name=\"Studio SE3M\" dir=in action=allow protocol=TCP localport=8765 profile=private'"
.venv\Scripts\python run.py --reseau
pause
