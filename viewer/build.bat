@echo off
REM Build XSD Easy Viewer 1.4.1 for Windows (installer and portable)
echo Building XSD Easy Viewer...
where node >nul 2>nul || (echo Node.js is required: https://nodejs.org & pause & exit /b 1)
call npm install || (pause & exit /b 1)
call npm run build || (pause & exit /b 1)
echo.
echo Build complete. Check the dist folder.
pause
