# Yoink setup + deploy for Windows PowerShell 5.1+.
#   .\scripts\setup.ps1 -Mode Provision   Cloudflare D1/R2/Queue/Pages + first Worker deploy (creates the workers.dev URL)
#   .\scripts\setup.ps1 -Mode Secrets     Prompts for secrets (hidden input) and pushes them to Cloudflare + GitHub Actions
#   .\scripts\setup.ps1 -Mode Deploy      Deploys Worker + Pages, prints the Interactions Endpoint URL and invite link
#   .\scripts\setup.ps1 -Mode All
# Prereqs: Node 24+, `npx wrangler login`, `gh auth login`.
[CmdletBinding()]
param(
  [ValidateSet('Provision', 'Secrets', 'Deploy', 'All')]
  [string]$Mode = 'All'
)
$ErrorActionPreference = 'Stop'
$env:WRANGLER_HIDE_BANNER = 'true'
Set-Location (Split-Path $PSScriptRoot -Parent)

$Repo = 'TylerBits/yoink'
$Db = 'yoink-db'
$Bucket = 'yoink-snapshots'
$Queue = 'yoink-alerts'
$Pages = 'yoink'
$Permissions = '309237730304'
$UuidPattern = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

# ---- guard: never run against the private bot ----
$remote = (git remote get-url origin) 2>$null
if ($remote -match 'bits-bot') { throw "Refusing to run: git remote points to bits-bot ($remote)." }
if ($remote -notmatch 'TylerBits/yoink') { throw "Refusing to run: expected remote $Repo, got '$remote'." }

function Write-Step([string]$Name) { Write-Host "`n== $Name" -ForegroundColor Green }

function Write-Utf8NoBom([string]$Path, [string]$Text) { [IO.File]::WriteAllText((Join-Path $PWD $Path), $Text) }

function Invoke-Native([scriptblock]$Block) {
  # Native tools write progress to stderr; only the exit code means failure.
  $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $out = & $Block 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $old }
  [pscustomobject]@{ Ok = ($LASTEXITCODE -eq 0); Text = ($out -join "`n") }
}

function Get-WorkerUrl {
  $m = Select-String -Path web/config.js -Pattern "api: '(https://[^']+)'"
  if ($m -and $m.Matches[0].Groups[1].Value -notmatch 'YOUR-SUBDOMAIN') { return $m.Matches[0].Groups[1].Value }
  return $null
}

function Get-AppId {
  $m = Select-String -Path web/config.js -Pattern "appId: '(\d+)'"
  if ($m) { return $m.Matches[0].Groups[1].Value }
  return $null
}

function Read-Secret([string]$Name, [switch]$Optional) {
  $secure = Read-Host -AsSecureString "$Name$(if ($Optional) { ' (optional, Enter to skip)' })"
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  $plain = $plain.Trim()
  if (-not $plain -and -not $Optional) { throw "$Name is required." }
  return $plain
}

function Deploy-Worker {
  $r = Invoke-Native { npx wrangler deploy }
  Write-Host $r.Text
  if (-not $r.Ok) { throw 'wrangler deploy failed.' }
  if ($r.Text -match '(https://yoink\.[\w-]+\.workers\.dev)') {
    $url = $Matches[1]
    $cfg = Get-Content web/config.js -Raw
    Write-Utf8NoBom 'web/config.js' ($cfg -replace "api: '[^']*'", "api: '$url'")
    return $url
  }
  return Get-WorkerUrl
}

# ---------------------------------------------------------------------------
function Invoke-Provision {
  Write-Step 'Cloudflare account'
  $who = Invoke-Native { npx wrangler whoami }
  Write-Host $who.Text
  if (-not $who.Ok) { throw 'Run `npx wrangler login` first.' }

  Write-Step "npm ci"
  $r = Invoke-Native { npm ci }; if (-not $r.Ok) { Write-Host $r.Text; throw 'npm ci failed.' }

  Write-Step "D1 $Db"
  $toml = Get-Content wrangler.toml -Raw
  if ($toml -match 'REPLACE_WITH_D1_ID') {
    $info = Invoke-Native { npx wrangler d1 info $Db --json }
    if (-not ($info.Ok -and $info.Text -match $UuidPattern)) {
      $create = Invoke-Native { npx wrangler d1 create $Db }
      Write-Host $create.Text
      if (-not ($create.Text -match $UuidPattern)) { throw 'Could not read the new D1 database id.' }
    }
    Write-Utf8NoBom 'wrangler.toml' ($toml -replace 'REPLACE_WITH_D1_ID', $Matches[0])
    Write-Host "database_id = $($Matches[0])"
  } else { Write-Host 'wrangler.toml already has a database_id.' }
  $r = Invoke-Native { npx wrangler d1 migrations apply $Db --remote }
  Write-Host $r.Text; if (-not $r.Ok) { throw 'D1 migrations failed.' }

  Write-Step "R2 $Bucket"
  $r = Invoke-Native { npx wrangler r2 bucket create $Bucket }
  if (-not $r.Ok -and $r.Text -notmatch 'already exists') { Write-Host $r.Text; throw 'R2 bucket create failed.' }
  Write-Host 'ok'

  Write-Step "Queue $Queue"
  $r = Invoke-Native { npx wrangler queues create $Queue }
  if (-not $r.Ok -and $r.Text -notmatch 'already (exists|taken)') { Write-Host $r.Text; throw 'Queue create failed.' }
  Write-Host 'ok'

  Write-Step "Pages project $Pages"
  $r = Invoke-Native { npx wrangler pages project create $Pages --production-branch main }
  if (-not $r.Ok -and $r.Text -notmatch 'already exists') { Write-Host $r.Text; throw 'Pages project create failed.' }
  Write-Host 'ok'

  # Non-secret vars live in wrangler.toml [vars]; the first deploy creates the Worker so secrets can attach to it.
  Write-Step 'First Worker deploy (creates the workers.dev URL)'
  $url = Deploy-Worker
  Write-Host "Worker URL: $url"
}

# ---------------------------------------------------------------------------
function Invoke-Secrets {
  $url = Get-WorkerUrl
  if (-not $url) { throw 'Worker URL unknown. Run -Mode Provision first.' }

  Write-Host "Paste each value when asked (input is hidden). Nothing is written to disk or shown." -ForegroundColor Yellow
  $appId = Read-Secret 'DISCORD_APPLICATION_ID'
  if ($appId -notmatch '^\d{17,20}$') { throw 'DISCORD_APPLICATION_ID must be the numeric Application ID.' }
  $worker = [ordered]@{
    DISCORD_APPLICATION_ID = $appId
    DISCORD_PUBLIC_KEY     = Read-Secret 'DISCORD_PUBLIC_KEY'
    DISCORD_BOT_TOKEN      = Read-Secret 'DISCORD_BOT_TOKEN'
    GITHUB_DISPATCH_TOKEN  = Read-Secret 'GITHUB_DISPATCH_TOKEN'
    ITAD_API_KEY           = Read-Secret 'ITAD_API_KEY'
    STEAM_API_KEY          = Read-Secret 'STEAM_API_KEY'
  }
  $dropsKey = Read-Secret 'DROPSALERTS_API_KEY' -Optional

  # Shared Worker <-> Actions secret: generated once, written identically to both sides.
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $worker['WORKER_SYNC_SECRET'] = -join ($bytes | ForEach-Object { $_.ToString('x2') })

  Write-Step 'Cloudflare Worker secrets (wrangler secret bulk, via stdin)'
  $json = $worker | ConvertTo-Json -Compress
  $r = Invoke-Native { $json | npx wrangler secret bulk }
  $json = $null
  if (-not $r.Ok) { Write-Host $r.Text; throw 'wrangler secret bulk failed.' }
  Write-Host ($worker.Keys -join ', ')

  Write-Step "GitHub Actions secrets ($Repo)"
  $gh = [ordered]@{
    WORKER_URL         = $url
    WORKER_SYNC_SECRET = $worker['WORKER_SYNC_SECRET']
    ITAD_API_KEY       = $worker['ITAD_API_KEY']
    STEAM_API_KEY      = $worker['STEAM_API_KEY']
  }
  if ($dropsKey) { $gh['DROPSALERTS_API_KEY'] = $dropsKey }
  foreach ($name in $gh.Keys) {
    $value = $gh[$name]
    $r = Invoke-Native { gh secret set $name --repo $Repo --body $value }
    if (-not $r.Ok) { Write-Host $r.Text; throw "gh secret set $name failed." }
    Write-Host "set $name"
  }

  # The Application ID is public; the web invite buttons need it.
  $cfg = Get-Content web/config.js -Raw
  Write-Utf8NoBom 'web/config.js' ($cfg -replace "appId: '[^']*'", "appId: '$appId'")
  $worker.Clear(); $gh.Clear(); $dropsKey = $null
  Write-Host "`nSecrets set on Cloudflare and GitHub. web/config.js now has the Application ID (public)." -ForegroundColor Green
}

# ---------------------------------------------------------------------------
function Invoke-Deploy {
  Write-Step 'Typecheck + tests'
  $r = Invoke-Native { npm run check }; if (-not $r.Ok) { Write-Host $r.Text; throw 'Typecheck failed.' }
  $r = Invoke-Native { npm test }; if (-not $r.Ok) { Write-Host $r.Text; throw 'Tests failed.' }

  Write-Step 'Worker'
  $url = Deploy-Worker

  Write-Step 'Pages (web/)'
  $r = Invoke-Native { npm run deploy:web }
  Write-Host $r.Text
  if (-not $r.Ok) { throw 'Pages deploy failed.' }
  $pagesUrl = if ($r.Text -match '(https://[\w.-]+\.pages\.dev)') { $Matches[1] } else { "https://$Pages.pages.dev" }

  # Slash commands (Guild 0 + User 1 install types) are registered by the Worker itself with its own bot token:
  # on Discord's endpoint PING and every cron, only when worker/commands.ts changed. No token needed here.
  $appId = Get-AppId
  Write-Host "`n== Done" -ForegroundColor Green
  Write-Host "Interactions Endpoint URL: $url/interactions"
  Write-Host "Pages:                     $pagesUrl"
  if ($appId) {
    Write-Host "Server invite:             https://discord.com/oauth2/authorize?client_id=$appId&permissions=$Permissions&integration_type=0&scope=bot+applications.commands"
    Write-Host "User install:              https://discord.com/oauth2/authorize?client_id=$appId&integration_type=1&scope=applications.commands"
  } else { Write-Host 'Run -Mode Secrets to set the Application ID, then redeploy for invite links.' }
}

switch ($Mode) {
  'Provision' { Invoke-Provision }
  'Secrets' { Invoke-Secrets }
  'Deploy' { Invoke-Deploy }
  'All' { Invoke-Provision; Invoke-Secrets; Invoke-Deploy }
}
