# Instala el Visor de fotos para el usuario actual (sin administrador):
# copia el ejecutable a %LOCALAPPDATA%\Programs\Visor de fotos, crea el acceso
# en el menú Inicio, lo registra como aplicación de fotos y vídeos y abre su
# página en Configuración para elegirlo como predeterminado.
#
#   powershell -ExecutionPolicy Bypass -File instalar.ps1
#   powershell -ExecutionPolicy Bypass -File instalar.ps1 -Desinstalar

param([switch]$Desinstalar)

$ErrorActionPreference = 'Stop'
$destino = Join-Path $env:LOCALAPPDATA 'Programs\Visor de fotos'
$exe = Join-Path $destino 'visor-fotos.exe'
$acceso = Join-Path ([Environment]::GetFolderPath('Programs')) 'Visor de fotos.lnk'

if ($Desinstalar) {
    if (Test-Path $exe) { & $exe --unregister | Out-Null }
    Remove-Item $acceso -ErrorAction SilentlyContinue
    Remove-Item $destino -Recurse -Force -ErrorAction SilentlyContinue
    Write-Output 'Visor de fotos desinstalado.'
    return
}

$origen = Join-Path $PSScriptRoot 'src-tauri\target\release\visor-fotos.exe'
if (-not (Test-Path $origen)) { throw "Falta $origen. Compílalo antes con: npx tauri build --no-bundle" }

# Si el visor está abierto, la copia fallaría: se cierra primero.
$abiertos = Get-Process visor-fotos -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }
$abiertos | ForEach-Object { $_.CloseMainWindow() | Out-Null }
Start-Sleep 2
$abiertos | Where-Object { -not $_.HasExited } | Stop-Process -Force
New-Item -ItemType Directory -Force $destino | Out-Null
Copy-Item $origen $exe -Force

$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut($acceso)
$lnk.TargetPath = $exe
$lnk.WorkingDirectory = $destino
$lnk.Description = 'Ver las fotos y los vídeos de una carpeta'
$lnk.Save()

# Registra y abre Configuración → Aplicaciones predeterminadas → Visor de fotos.
& $exe --register | Out-Null
Write-Output "Instalado en $destino. En Configuración, escribe el tipo (.jpg, .mp4…) y elige «Visor de fotos» (la primera vez puede hacer falta «Elegir una aplicación en el PC»)."
