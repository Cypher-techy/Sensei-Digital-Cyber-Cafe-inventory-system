@echo off
rem ============================================================================
rem  Sensei Digital Cyber Cafe - database setup for Windows Command Prompt
rem ----------------------------------------------------------------------------
rem  Applies supabase\schema.sql (and, optionally, the owner bootstrap) to a
rem  Supabase project using psql. No Supabase CLI, no SQL Editor, no browser.
rem
rem  Run it from anywhere inside the repository:
rem      scripts\windows\setup-database.cmd
rem
rem  Or skip the prompts by setting the connection first:
rem      set DATABASE_URL=postgresql://postgres.REF:PASSWORD@aws-0-REGION.pooler.supabase.com:5432/postgres
rem      scripts\windows\setup-database.cmd
rem
rem  The SQL is idempotent and applied in a single transaction: if anything
rem  fails, the database is left exactly as it was.
rem ============================================================================
setlocal

set "ROOT=%~dp0..\.."
pushd "%ROOT%" || goto :no_repo

echo.
echo  Sensei Digital Cyber Cafe - database setup
echo  =========================================
echo.

if not exist "supabase\schema.sql" goto :no_sql

where psql >nul 2>&1
if errorlevel 1 goto :no_psql

rem --- Build the connection ---------------------------------------------------
if defined DATABASE_URL goto :run

echo  Find these in Supabase: Project Settings -^> Database.
echo  Use the "Connection pooling" values (host ends in pooler.supabase.com).
echo.
set "SUPA_HOST="
set /p "SUPA_HOST=Host  : "
if not defined SUPA_HOST goto :cancelled

set "SUPA_PORT="
set /p "SUPA_PORT=Port  [6543]: "
if not defined SUPA_PORT set "SUPA_PORT=6543"

set "SUPA_USER="
set /p "SUPA_USER=User  : "
if not defined SUPA_USER goto :cancelled

call :ask_password || goto :cancelled
set "PGHOST=%SUPA_HOST%"
set "PGPORT=%SUPA_PORT%"
set "PGUSER=%SUPA_USER%"
set "PGDATABASE=postgres"

:run
echo.
echo  Applying supabase\schema.sql ... (about 5 seconds)
echo.

rem The bundle is applied inside an explicit transaction with ON_ERROR_STOP, so a
rem failure rolls back completely instead of leaving a half-built schema. The
rem ORDER BY keeps files consistent if this is ever pointed at the folder instead.
if defined DATABASE_URL (
  psql "%DATABASE_URL%" -v ON_ERROR_STOP=1 -q -1 -P pager=off -f "supabase\schema.sql"
) else (
  psql -v ON_ERROR_STOP=1 -q -1 -P pager=off -f "supabase\schema.sql"
)
if errorlevel 1 goto :apply_failed

echo  Schema applied.
echo.
echo  Promoting the first account to owner (skips itself if one exists) ...
echo.
if defined DATABASE_URL (
  psql "%DATABASE_URL%" -v ON_ERROR_STOP=1 -q -P pager=off -f "supabase\bootstrap-owner.sql"
) else (
  psql -v ON_ERROR_STOP=1 -q -P pager=off -f "supabase\bootstrap-owner.sql"
)
if errorlevel 1 goto :owner_failed

echo.
echo  Done.
echo.
echo  Remaining setup lives in the Supabase dashboard (browser):
echo    1. Authentication -^> URL Configuration -^> Site URL = your Vercel domain,
echo       and add that domain's /login to Redirect URLs.
echo    2. Optional, if staff sign up at the counter: Authentication -^>
echo       Providers -^> Email -^> turn off "Confirm email".
echo.
echo  Then open the app and sign in.
goto :done


:ask_password
rem Read the password without echoing it. PowerShell is part of Windows, so this
rem needs nothing installed. psql reads the value from PGPASSWORD.
set "PGPASSWORD="
for /f "usebackq delims=" %%P in (`powershell -NoProfile -Command "$s = Read-Host -AsSecureString 'Database password'; $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)"`) do set "PGPASSWORD=%%P"
if not defined PGPASSWORD (
  echo  No password entered.
  exit /b 1
)
exit /b 0


:no_repo
echo  Could not locate the repository root from this file.
echo  Run it from inside the repository:
echo      scripts\windows\setup-database.cmd
goto :done

:no_sql
echo  supabase\schema.sql is missing.
echo  Regenerate it from the repository root with:
echo      npm run db:bundle
goto :done

:no_psql
echo  psql was not found on PATH.
echo.
echo  Install the PostgreSQL client (the server is not needed):
echo      winget install -e --id PostgreSQL.PostgreSQL
echo.
echo  Then open a NEW Command Prompt so PATH refreshes, and run this again.
goto :done

:cancelled
echo.
echo  Cancelled. Nothing was changed.
goto :done

:apply_failed
echo.
echo  The schema did not apply, and the transaction was rolled back - the
echo  database is unchanged.
echo.
echo  This is almost always the connection, not the SQL:
echo    * Use the Connection pooling host (ends in pooler.supabase.com) on port
echo      6543. The direct host db.REF.supabase.co is IPv6-only and often
echo      unreachable from a home connection.
echo    * With pooling the user is postgres.REF - including the project ref.
echo    * Re-copy the password from Project Settings -^> Database.
echo.
echo  Retry by running this script again. The password is never written to disk.
goto :done

:owner_failed
echo.
echo  The schema applied, but the owner step failed - usually because no account
echo  exists yet.
echo    1. Open the app and register at /register
echo    2. Run this script again; it is safe to repeat.
goto :done

:done
popd
echo.
pause
endlocal
