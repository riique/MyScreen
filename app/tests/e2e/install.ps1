# Instala, abre e desinstala o pacote de verdade, e confere que o serviço UAC sai
# junto. Mexe no Windows inteiro (serviço como SYSTEM): só roda no GitHub.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Este teste só roda no GitHub Actions.' }
Set-Location (Join-Path $PSScriptRoot '..\..')

function Assert([bool] $ok, [string] $what) {
    if (-not $ok) { throw "FALHOU: $what" }
    Write-Host "ok   $what"
}

$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$setup = Resolve-Path "release/MyScreen-Setup-$version.exe"
$dir = Join-Path $env:LOCALAPPDATA 'Programs\MyScreen'
$exe = Join-Path $dir 'MyScreen.exe'

Start-Process $setup -ArgumentList '/S' -Wait
Assert (Test-Path $exe) 'instalou'
Assert (((Get-ChildItem (Join-Path $dir 'locales')).Name -join ',') -eq 'en-US.pak,pt-BR.pak') 'só os idiomas usados'

# O executável empacotado (asar, fuses, integridade) abre e registra a versão.
$userData = Join-Path $env:RUNNER_TEMP 'myscreen-installed'
$app = Start-Process $exe -ArgumentList "--user-data-dir=$userData" -PassThru
$log = Join-Path $userData 'logs\main.log'
$until = (Get-Date).AddSeconds(30)
while ((Get-Date) -lt $until -and -not ((Test-Path $log) -and (Select-String -Path $log -SimpleMatch "MyScreen $version iniciado" -Quiet))) { Start-Sleep -Milliseconds 300 }
Start-Sleep -Seconds 5
if (Test-Path $log) { Get-Content $log }
Assert (Test-Path $log) 'o app instalado abriu'
Assert (-not $app.HasExited) 'e continua aberto'
Assert (-not (Select-String -Path $log -Pattern 'Exceção não tratada|A interface caiu' -Quiet)) 'sem exceção na abertura'
& taskkill /T /F /PID $app.Id | Out-Null
Start-Sleep -Seconds 2

# O comando que o desinstalador roda como administrador, contra o serviço real.
$uac = Resolve-Path 'native/target/release/myscreen-uac.exe'
& scripts/manage-uac-service.ps1 -Source $uac -ExpectedSha256 (Get-FileHash $uac -Algorithm SHA256).Hash | Out-Null
Assert ((Get-Service MyScreenUac).Status -eq 'Running') 'serviço UAC instalado'
$line = (Get-Content build/installer.nsh -Encoding utf8 | Where-Object { $_ -match 'ExecShellWait' })
$command = [regex]::Match($line, '-Command \$\\"(.+)\$\\""').Groups[1].Value.Replace('$PROGRAMFILES64', $env:ProgramFiles)
Assert ($command -match 'MyScreenUac') 'comando lido do instalador'
$ps32 = Join-Path $env:SystemRoot 'SysWOW64\WindowsPowerShell\v1.0\powershell.exe'
Start-Process $ps32 -ArgumentList "-NoLogo -NoProfile -NonInteractive -Command `"$command`"" -Wait -WindowStyle Hidden
Assert (-not (Get-Service MyScreenUac -ErrorAction SilentlyContinue)) 'serviço UAC removido'
Assert (-not (Test-Path (Join-Path $env:ProgramFiles 'MyScreen UAC'))) 'pasta do serviço removida'

Start-Process (Join-Path $dir 'Uninstall MyScreen.exe') -ArgumentList '/S' -Wait
$until = (Get-Date).AddSeconds(30)
while ((Get-Date) -lt $until -and (Test-Path $exe)) { Start-Sleep -Milliseconds 300 }
Assert (-not (Test-Path $exe)) 'desinstalou'
Write-Host "`ninstalador ok"
