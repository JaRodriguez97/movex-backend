<#
.SYNOPSIS
    Respaldo diario desde Windows hacia el VPS de MOVEX vía SSH (streaming binario directo, cero temporales en VPS).

.DESCRIPTION
    Descarga mediante llave SSH:
      1. Volcado comprimido de PostgreSQL (`pg_dump -Fc`) -> movex-db-yyyy-MM-dd_HHmm.dump
      2. Archivo comprimido de uploads (`tar -czf -`)       -> movex-uploads-yyyy-MM-dd_HHmm.tar.gz
    Usa [System.Diagnostics.Process] con copia directa de BaseStream para evitar la corrupción
    UTF-16/CRLF que produce la redirección `>` en PowerShell.
    Elimina respaldos locales anteriores a `-RetentionDays` (por defecto 7 días).

.PARAMETER SshUser
    Usuario SSH en el VPS (por defecto "movex"). Si especificas un usuario distinto de "root",
    debe coincidir con -RemoteDbUser (por defecto "movex") para que PostgreSQL permita la
    autenticación local peer por socket Unix sin contraseña ni sudo.

.PARAMETER RemoteDbUser
    Usuario de PostgreSQL usado por pg_dump (por defecto "movex"). Cuando -SshUser no es "root",
    PostgreSQL exige por defecto autenticación peer en socket Unix (-SshUser == -RemoteDbUser).

.EXAMPLE
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "D:\projects\MOVEX\backend\deploy\backup-movex-vps.ps1" -VpsHost "203.0.113.10"

.NOTES
    Registrar tarea diaria en el Programador de tareas de Windows (03:00 AM) desde PowerShell:

        $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument '-NoProfile -ExecutionPolicy Bypass -File "D:\projects\MOVEX\backend\deploy\backup-movex-vps.ps1" -VpsHost "TU_IP_DEL_VPS" -LocalBackupDir "D:\backups\MOVEX"'
        $trigger = New-ScheduledTaskTrigger -Daily -At 3:00am
        $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
        Register-ScheduledTask -TaskName "MOVEX-VPS-Backup-Diario" -Action $action -Trigger $trigger -Settings $settings -Description "Respaldo diario PostgreSQL y uploads del VPS MOVEX" -Force

    Alternativa en una línea con schtasks.exe (ejecutar en cmd.exe):
        schtasks /Create /TN "MOVEX-VPS-Backup-Diario" /TR "powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"D:\projects\MOVEX\backend\deploy\backup-movex-vps.ps1\" -VpsHost \"TU_IP_DEL_VPS\" -LocalBackupDir \"D:\backups\MOVEX\"" /SC DAILY /ST 03:00 /F

    Alternativa con schtasks.exe (ejecutar en PowerShell, usando comillas simples externas en /TR; si la ruta del script o -LocalBackupDir contiene espacios, se recomienda Register-ScheduledTask arriba, ya que PowerShell 5.1 elimina comillas dobles internas en argumentos de ejecutables nativos salvo que se escapen como \"):
        schtasks.exe /Create /TN "MOVEX-VPS-Backup-Diario" /TR 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "D:\projects\MOVEX\backend\deploy\backup-movex-vps.ps1" -VpsHost "TU_IP_DEL_VPS" -LocalBackupDir "D:\backups\MOVEX"' /SC DAILY /ST 03:00 /F
#>

[CmdletBinding()]
param(
    [string]$VpsHost = "REEMPLAZAR_IP_DEL_VPS",
    [int]$SshPort = 22,
    [string]$SshUser = "movex",
    [string]$SshKeyPath = (Join-Path $env:USERPROFILE ".ssh\id_ed25519"),
    [string]$RemoteDbName = "movex",
    [string]$RemoteDbUser = "movex",
    [string]$RemoteUploadsParent = "/var/lib/movex",
    [string]$RemoteUploadsDirName = "uploads",
    [string]$LocalBackupDir = "D:\backups\MOVEX",
    [int]$RetentionDays = 7
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($VpsHost) -or $VpsHost -eq "REEMPLAZAR_IP_DEL_VPS") {
    throw "Debes especificar -VpsHost con la IP (o dominio) real del VPS."
}

if (-not (Test-Path -LiteralPath $SshKeyPath -PathType Leaf)) {
    throw "No se encontró la llave privada SSH en: $SshKeyPath"
}

if ($RetentionDays -lt 1) {
    throw "RetentionDays debe ser mayor o igual a 1."
}

$sshCmd = Get-Command ssh.exe -ErrorAction Stop

if (-not (Test-Path -LiteralPath $LocalBackupDir -PathType Container)) {
    New-Item -ItemType Directory -Path $LocalBackupDir -Force | Out-Null
}

function Invoke-SshBinaryStream {
    param(
        [Parameter(Mandatory = $true)][string]$SshExecutable,
        [Parameter(Mandatory = $true)][string[]]$SshArguments,
        [Parameter(Mandatory = $true)][string]$RemoteCommand,
        [Parameter(Mandatory = $true)][string]$OutputPath,
        [Parameter(Mandatory = $true)][byte[]]$ExpectedMagicBytes
    )

    $tempPath = "$OutputPath.tmp"
    if (Test-Path -LiteralPath $tempPath) {
        Remove-Item -LiteralPath $tempPath -Force
    }

    $allArgs = @($SshArguments) + @($RemoteCommand)
    $escapedArgs = @()
    foreach ($arg in $allArgs) {
        if ($arg -match '[\s"]') {
            $escaped = $arg -replace '(\\*)"', '$1$1\"'
            $escaped = $escaped -replace '(\\+)$', '$1$1'
            $escapedArgs += ('"' + $escaped + '"')
        }
        else {
            $escapedArgs += $arg
        }
    }

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $SshExecutable
    $psi.Arguments = ($escapedArgs -join ' ')
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true

    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $psi

    $fileStream = $null
    $stderrText = ""
    $exitCode = -1

    try {
        [void]$proc.Start()
        # Leer stderr de forma asíncrona antes de copiar stdout para evitar deadlock de buffers
        $stderrTask = $proc.StandardError.ReadToEndAsync()

        $fileStream = [System.IO.File]::Create($tempPath)
        $proc.StandardOutput.BaseStream.CopyTo($fileStream)
        $fileStream.Flush()
        $fileStream.Dispose()
        $fileStream = $null

        $proc.WaitForExit()
        $stderrText = $stderrTask.GetAwaiter().GetResult()
        $exitCode = $proc.ExitCode
    }
    finally {
        if ($null -ne $fileStream) {
            $fileStream.Dispose()
        }
        $proc.Dispose()
    }

    if ($exitCode -ne 0) {
        if (Test-Path -LiteralPath $tempPath) {
            Remove-Item -LiteralPath $tempPath -Force
        }
        throw "Fallo al ejecutar comando SSH remoto (exit $exitCode): $stderrText"
    }

    $fileInfo = Get-Item -LiteralPath $tempPath
    if ($fileInfo.Length -lt $ExpectedMagicBytes.Length) {
        Remove-Item -LiteralPath $tempPath -Force
        throw "El archivo descargado está vacío o incompleto ($($fileInfo.Length) bytes): $OutputPath"
    }

    $headerBytes = New-Object byte[] $ExpectedMagicBytes.Length
    $readStream = [System.IO.File]::OpenRead($tempPath)
    try {
        $bytesRead = $readStream.Read($headerBytes, 0, $ExpectedMagicBytes.Length)
    }
    finally {
        $readStream.Dispose()
    }

    if ($bytesRead -lt $ExpectedMagicBytes.Length) {
        Remove-Item -LiteralPath $tempPath -Force
        throw "No se pudo verificar la cabecera binaria del respaldo: $OutputPath"
    }

    for ($i = 0; $i -lt $ExpectedMagicBytes.Length; $i++) {
        if ($headerBytes[$i] -ne $ExpectedMagicBytes[$i]) {
            Remove-Item -LiteralPath $tempPath -Force
            throw "Cabecera binaria inválida en $OutputPath (posible corrupción de flujo SSH)."
        }
    }

    Move-Item -LiteralPath $tempPath -Destination $OutputPath -Force
    return $fileInfo.Length
}

$timestamp = Get-Date -Format "yyyy-MM-dd_HHmm"
$dbBackupPath = Join-Path $LocalBackupDir ("movex-db-{0}.dump" -f $timestamp)
$uploadsBackupPath = Join-Path $LocalBackupDir ("movex-uploads-{0}.tar.gz" -f $timestamp)

$sshArgs = @(
    "-i", $SshKeyPath,
    "-p", $SshPort.ToString(),
    "-o", "BatchMode=yes",
    "-o", "StrictHostKeyChecking=accept-new",
    "-o", "ConnectTimeout=15",
    "-o", "ServerAliveInterval=30",
    "-o", "ServerAliveCountMax=3",
    ("{0}@{1}" -f $SshUser, $VpsHost)
)

# Validar nombres simples para evitar caracteres inesperados en shell remoto
if ($RemoteDbName -notmatch '^[A-Za-z0-9_]+$' -or $RemoteDbUser -notmatch '^[A-Za-z0-9_]+$') {
    throw "RemoteDbName y RemoteDbUser solo pueden contener letras, números y guion bajo."
}

if ($SshUser -eq "root") {
    $remotePgDumpCmd = "su - postgres -c 'pg_dump -Fc $RemoteDbName'"
}
else {
    # Usuario movex utiliza autenticación local peer por socket Unix sin contraseña ni sudo
    $remotePgDumpCmd = "pg_dump -Fc -U $RemoteDbUser -d $RemoteDbName"
}

$safeUploadsParent = $RemoteUploadsParent -replace "'", "'""'""'"
$safeUploadsDir = $RemoteUploadsDirName -replace "'", "'""'""'"
$remoteUploadsCmd = "tar -czf - -C '$safeUploadsParent' '$safeUploadsDir'"

Write-Host "==> [1/3] Descargando respaldo de PostgreSQL ($RemoteDbName)..."
$pgMagic = [byte[]]@(0x50, 0x47, 0x44, 0x4D, 0x50) # "PGDMP"
$dbBytes = Invoke-SshBinaryStream `
    -SshExecutable $sshCmd.Source `
    -SshArguments $sshArgs `
    -RemoteCommand $remotePgDumpCmd `
    -OutputPath $dbBackupPath `
    -ExpectedMagicBytes $pgMagic
Write-Host ("    OK: {0} ({1:N2} MB)" -f $dbBackupPath, ($dbBytes / 1MB))

Write-Host "==> [2/3] Descargando respaldo de uploads ($RemoteUploadsParent/$RemoteUploadsDirName)..."
$gzipMagic = [byte[]]@(0x1F, 0x8B)
$uploadsBytes = Invoke-SshBinaryStream `
    -SshExecutable $sshCmd.Source `
    -SshArguments $sshArgs `
    -RemoteCommand $remoteUploadsCmd `
    -OutputPath $uploadsBackupPath `
    -ExpectedMagicBytes $gzipMagic
Write-Host ("    OK: {0} ({1:N2} MB)" -f $uploadsBackupPath, ($uploadsBytes / 1MB))

Write-Host "==> [3/3] Aplicando retención de $RetentionDays días en $LocalBackupDir..."
$cutoffDate = (Get-Date).AddDays(-$RetentionDays)
$expiredFiles = @(
    Get-ChildItem -LiteralPath $LocalBackupDir -Filter "movex-db-*.dump" -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt $cutoffDate }
) + @(
    Get-ChildItem -LiteralPath $LocalBackupDir -Filter "movex-uploads-*.tar.gz" -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt $cutoffDate }
)

foreach ($file in $expiredFiles) {
    if ($null -ne $file) {
        Remove-Item -LiteralPath $file.FullName -Force
        Write-Host ("    Eliminado respaldo antiguo: {0}" -f $file.Name)
    }
}

Write-Host "[OK] Respaldo MOVEX completado correctamente."
