param([switch] $Check)
$ErrorActionPreference = 'Stop'
# Windows OpenSSH may report WORKGROUP even for a local computer account.
$env:USERDOMAIN = ([Security.Principal.WindowsIdentity]::GetCurrent().Name -split '\\')[0]
$env:Path = "$env:LOCALAPPDATA\Programs\OpenAI\Codex\bin;$HOME\.local\bin;$HOME\.t3\bin;$env:Path"
function Install-WorkshopTool([string]$Name,[string]$Url) {
    if (Get-Command $Name -ErrorAction SilentlyContinue) { return }
    if ($Check) { throw "$Name is missing. Run Set up Windows." }
    Write-Host "Installing $Name from $Url"
    $tempFolder = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
    New-Item -ItemType Directory -Path $tempFolder | Out-Null
    $script = Join-Path $tempFolder 'install.ps1'
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $script
        powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File $script
        if ($LASTEXITCODE -ne 0) { throw "$Name install failed." }
    } finally { Remove-Item -LiteralPath $tempFolder -Recurse -Force }
    if (!(Get-Command $Name -ErrorAction SilentlyContinue)) { throw "Restart your terminal and rerun setup for $Name." }
}
function Test-WorkshopClaude {
    $result = claude auth status --json | ConvertFrom-Json
    return ($result.loggedIn -and $result.authMethod -eq 'claude.ai')
}
function Test-WorkshopCodex {
    $ErrorActionPreference = 'Continue'
    $result = codex login status 2>&1 | Out-String
    return ($LASTEXITCODE -eq 0 -and $result -match 'Logged in using ChatGPT')
}
Write-Host 'Workshop / Personal computer setup'
if (!$Check) {
    Write-Host 'Uses local T3. No T3 Connect login or shared chat access is needed.'
    Write-Host 'Usage access is enabled for Claude and Codex on new profiles.'
    if ($env:ANTHROPIC_API_KEY -or $env:ANTHROPIC_AUTH_TOKEN -or $env:ANTHROPIC_BASE_URL -or $env:OPENAI_API_KEY -or $env:OPENAI_BASE_URL) {
        throw 'Provider overrides detected. Use a clean terminal for subscription sign-in.'
    }
}
$env:CODEX_NON_INTERACTIVE = '1'
Install-WorkshopTool claude https://claude.ai/install.ps1
Install-WorkshopTool codex https://chatgpt.com/codex/install.ps1
Install-WorkshopTool t3 https://t3.codes/install.ps1
if (!$Check) {
    if (!(Test-WorkshopClaude)) { claude auth login --claudeai }
    if (!(Test-WorkshopCodex)) { codex login }
}
if (!(Test-WorkshopClaude)) { throw 'Claude subscription sign-in needed.' }
if (!(Test-WorkshopCodex)) { throw 'Sign in to Codex with ChatGPT.' }
Write-Host 'Claude subscription and ChatGPT sign-ins detected.'
$base = if ($env:T3CODE_HOME) { $env:T3CODE_HOME } else { Join-Path $HOME '.t3' }
$profileDir = Join-Path $base 'userdata'
$settingsPath = Join-Path $profileDir 'settings.json'
$runtime = Join-Path $profileDir 'server-runtime.json'
if (!$Check) {
    if (!(Test-Path $settingsPath) -and !(Test-Path (Join-Path $profileDir 'statev2.sqlite')) -and !(Test-Path $runtime)) {
        New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
        $settings = '{"providerInstances":{"claudeAgent":{"driver":"claudeAgent","usageAccess":"allowed"},"codex":{"driver":"codex","usageAccess":"allowed"}}}'
        New-Item -ItemType File -Path $settingsPath -Value $settings | Out-Null
    }
}
Write-Host 'Open the T3 Code desktop app on this computer and work in its local environment.'
Write-Host 'If you use the standalone CLI, run t3 in a terminal to start it locally.'
Write-Host 'In Settings > Environments, switch off other computers here to keep their threads separate.'
Write-Host 'Allow Usage for Claude and Codex, then run Join Workshop.cmd to pair with your Mac over Tailscale.'
if (Test-Path $runtime) {
    Write-Host 'Local T3 runtime found.'
} elseif ($Check) { throw 'Start local T3 first.' }
