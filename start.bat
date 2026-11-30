@echo off
cd /d D:\Banner\server
set HOST=0.0.0.0
set JWT_SECRET=x7Kp9Qw2Rt5Vn8Zc3Fj6Hm1Ld4Sg0By9Eu2Ai5Ow7Tk3Pq6Z
set SEED_ADMIN_PASSWORD=Banner@2026Admin
set SEED_OPERATOR_PASSWORD=Banner@2026Oper
"C:\Users\34634\.workbuddy\binaries\node\versions\22.12.0.installing.3112.__extract_temp__\node-v22.12.0-win-x64\node.exe" --experimental-sqlite src/server.js
pause
