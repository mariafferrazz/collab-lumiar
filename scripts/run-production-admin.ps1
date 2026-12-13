param(
  [switch]$Apply,
  [Parameter(Mandatory)][string]$CredentialFile
)

$ErrorActionPreference = 'Stop'
if (-not $Apply) { throw 'O provisionamento depende de autorização individual e do parâmetro -Apply.' }

$project = '0609ea19-1bcd-418e-8491-1864d27d11a7'
$environment = '7438b82c-ea33-49a2-8086-28651e15065d'
$databaseService = 'e5dd3687-4b3e-4a2d-b79a-5372c5a512f3'
$webService = '576f246e-ff02-4869-9497-f0a9190e4ae2'
$credential = (Resolve-Path -LiteralPath $CredentialFile).Path
$root = (Resolve-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'COLLAB\production-backup')).Path
if (-not $credential.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase) -or
    (Split-Path -Leaf $credential) -cne 'application.dpapi') {
  throw 'Use o arquivo DPAPI do papel da aplicação de produção.'
}

$query = @'
query VerifyProductionWeb($project: String!, $environment: String!, $service: String!) {
  variables(projectId: $project, environmentId: $environment, serviceId: $service, unrendered: true)
}
'@
$raw = @($query | railway.exe api --file - --compact --raw-var "project=$project" --raw-var "environment=$environment" --raw-var "service=$webService" 2>$null)
if ($LASTEXITCODE -ne 0) { throw 'Não foi possível conferir as proteções da Web de produção.' }
try { $web = ($raw -join "`n" | ConvertFrom-Json).data.variables }
catch { throw 'Resposta inesperada ao conferir a Web de produção.' }
if ($web.AUTH_PUBLIC_SIGNUP_ENABLED -cne 'false' -or $web.MERCADO_PAGO_CHECKOUT_ENABLED -cne 'false' -or
    $web.BETTER_AUTH_URL -cne 'https://www.collablumiar.com.br' -or $web.CATALOG_DATA_SOURCE -cne 'persisted-railway') {
  throw 'Proteções da Web ou origem canônica de produção divergentes.'
}
$raw = $null
$web = $null

$block = @(railway.exe ssh config --dry-run --project $project --environment $environment --service $databaseService)
if ($LASTEXITCODE -ne 0 -or "# BEGIN railway:${project}:${environment}:${databaseService}" -notin $block) {
  throw 'O destino SSH do PostgreSQL de produção não foi confirmado.'
}
$users = @($block | Where-Object { $_ -match '^\s+User [0-9a-f-]{36}$' })
if ($users.Count -ne 1) { throw 'Não foi possível identificar a instância de produção.' }
$target = ($users[0].Trim() -replace '^User ', '') + '@ssh.railway.com'
$key = Join-Path $env:USERPROFILE '.ssh/id_ed25519'
$ssh = @('-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=12','-i',$key)
$attest = @'
set -eu
[ "$RAILWAY_PROJECT_ID" = '0609ea19-1bcd-418e-8491-1864d27d11a7' ] && [ "$RAILWAY_ENVIRONMENT_ID" = '7438b82c-ea33-49a2-8086-28651e15065d' ] && [ "$RAILWAY_ENVIRONMENT_NAME" = 'production' ] && [ "$RAILWAY_SERVICE_ID" = 'e5dd3687-4b3e-4a2d-b79a-5372c5a512f3' ] && [ "$RAILWAY_PRIVATE_DOMAIN" = 'postgres.railway.internal' ] || exit 41
printf '%s\n' 'COLLAB_PRODUCTION_SSH_OK'
'@
$result = @($attest | ssh.exe -T @ssh $target 'bash -s')
if ($LASTEXITCODE -ne 0 -or -not ($result | Where-Object { $_.Trim() -eq 'COLLAB_PRODUCTION_SSH_OK' })) {
  throw 'A identidade privada da instância foi recusada.'
}

$approvedEmail = Read-Host 'E-mail individual autorizado para o primeiro ADMIN de produção'
$authSecret = Read-Host 'BETTER_AUTH_SECRET exclusivo que será configurado na Web de produção' -AsSecureString
$databaseSecret = ConvertTo-SecureString -String ([IO.File]::ReadAllText($credential))
$previous = Get-Location
$process = $null
$old = @{}
try {
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
  try { $listener.Start(); $port = $listener.LocalEndpoint.Port } finally { $listener.Stop() }
  $info = [Diagnostics.ProcessStartInfo]::new((Get-Command ssh.exe).Source)
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  foreach ($arg in ($ssh + @('-T','-N','-o','ExitOnForwardFailure=yes','-L',("127.0.0.1:" + $port + ":postgres.railway.internal:5432"),$target))) {
    $info.ArgumentList.Add($arg)
  }
  $process = [Diagnostics.Process]::Start($info)
  $ready = $false
  for ($n=0; $n -lt 50 -and -not $process.HasExited; $n++) {
    $probe = [Net.Sockets.TcpClient]::new()
    try { $probe.Connect('127.0.0.1', $port); $ready=$true; break }
    catch { Start-Sleep -Milliseconds 150 }
    finally { $probe.Dispose() }
  }
  if (-not $ready -or $process.HasExited) { throw 'Túnel privado indisponível.' }
  $dbPassword = [Net.NetworkCredential]::new('', $databaseSecret).Password
  $secret = [Net.NetworkCredential]::new('', $authSecret).Password
  if ($dbPassword -cnotmatch '^[a-f0-9]{64}$' -or $secret.Trim().Length -lt 32) { throw 'Credenciais protegidas inválidas.' }
  $environmentForCli = @{
    RAILWAY_PROJECT_ID=$project; RAILWAY_ENVIRONMENT_ID=$environment; RAILWAY_ENVIRONMENT_NAME='production'
    COLLAB_RAILWAY_DATABASE_MARKER='COLLAB_RAILWAY_PRODUCTION_7438B82C'
    CATALOG_DATA_SOURCE='persisted-railway'; AUTH_PUBLIC_SIGNUP_ENABLED='false'; MERCADO_PAGO_CHECKOUT_ENABLED='false'
    BETTER_AUTH_URL='https://www.collablumiar.com.br'; BETTER_AUTH_SECRET=$secret
    DATABASE_URL=('postgresql://collab_app_production:' + $dbPassword + '@postgres.railway.internal:5432/railway?sslmode=require')
    COLLAB_PRODUCTION_ADMIN_APPROVED_EMAIL=$approvedEmail; COLLAB_PRODUCTION_ADMIN_SSH_PORT=[string]$port
  }
  foreach ($name in $environmentForCli.Keys) {
    $old[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
    [Environment]::SetEnvironmentVariable($name, $environmentForCli[$name], 'Process')
  }
  Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
  node --conditions=react-server --import tsx scripts/provision-production-admin.ts --apply
  if ($LASTEXITCODE -ne 0) { throw 'Provisionamento recusado ou incompleto.' }
}
finally {
  foreach ($name in $old.Keys) { [Environment]::SetEnvironmentVariable($name, $old[$name], 'Process') }
  $authSecret.Dispose()
  $databaseSecret.Dispose()
  if ($process) {
    if (-not $process.HasExited) { $process.Kill(); $process.WaitForExit() }
    $process.Dispose()
  }
  Set-Location -LiteralPath $previous
}
