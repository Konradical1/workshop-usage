param([switch] $Check)
$ErrorActionPreference = 'Stop'
# Windows OpenSSH may report WORKGROUP even for a local computer account.
$env:USERDOMAIN = ([Security.Principal.WindowsIdentity]::GetCurrent().Name -split '\\')[0]
$base = if ($env:T3CODE_HOME) { $env:T3CODE_HOME } else { Join-Path $HOME '.t3' }
$profileDir = Join-Path $base 'userdata'
$settingsPath = Join-Path $profileDir 'settings.json'
$runtime = Join-Path $profileDir 'server-runtime.json'
$env:Path = "$env:LOCALAPPDATA\Programs\OpenAI\Codex\bin;$HOME\.local\bin;$base\bin;$env:APPDATA\npm;$env:Path"
$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if ($npm) {
    $npmPrefix = & $npm.Source prefix -g
    if ($LASTEXITCODE -eq 0 -and $npmPrefix) { $env:Path += ";$npmPrefix" }
}
function Install-WorkshopTool([string]$Name,[string]$Package) {
    if (Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue) { return }
    if ([IO.Path]::IsPathRooted($Name)) { throw "Update the missing binary path in T3 provider settings: $Name" }
    if ($Check) { throw "$Name is missing. Install the provider or run Set up Windows." }
    if (!$npm) { throw 'Install Node.js 22 or newer with npm, then run setup again.' }
    Write-Host "Installing $Package through npm."
    & $npm.Source install --global $Package
    if ($LASTEXITCODE -ne 0) { throw "$Name install failed." }
    if (!(Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue)) { throw "Restart your terminal and rerun setup for $Name." }
}
function Expand-WorkshopHome([string]$Value) {
    if ($Value -eq '~') { return $HOME }
    if ($Value -match '^~[/\\]') { return Join-Path $HOME $Value.Substring(2) }
    return $Value
}
function Test-WorkshopClaude {
    $result = & $claude auth status --json | ConvertFrom-Json
    return ($result.loggedIn -and $result.authMethod -eq 'claude.ai')
}
function Test-WorkshopCodex {
    $ErrorActionPreference = 'Continue'
    $result = & $codex login status 2>&1 | Out-String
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
$providers = if (Test-Path -LiteralPath $settingsPath) {
    (Get-Content -LiteralPath $settingsPath -Raw | ConvertFrom-Json).providerInstances
}
$claudeConfig = $providers.claudeAgent.config
$codexConfig = $providers.codex.config
$claude = if ($claudeConfig.binaryPath) { Expand-WorkshopHome $claudeConfig.binaryPath } else { 'claude' }
$codex = if ($codexConfig.binaryPath) { Expand-WorkshopHome $codexConfig.binaryPath } else { 'codex' }
if ($claudeConfig.homePath) { $env:CLAUDE_CONFIG_DIR = Expand-WorkshopHome $claudeConfig.homePath }
if ($codexConfig.shadowHomePath) { $env:CODEX_HOME = Expand-WorkshopHome $codexConfig.shadowHomePath }
elseif ($codexConfig.homePath) { $env:CODEX_HOME = Expand-WorkshopHome $codexConfig.homePath }
Install-WorkshopTool $claude '@anthropic-ai/claude-code'
Install-WorkshopTool $codex '@openai/codex'
Install-WorkshopTool t3 t3
$claude = (Get-Command $claude -CommandType Application).Source
$codex = (Get-Command $codex -CommandType Application).Source
if (!$Check) {
    if (!(Test-WorkshopClaude)) { & $claude auth login --claudeai }
    if (!(Test-WorkshopCodex)) { & $codex login }
}
if (!(Test-WorkshopClaude)) { throw 'Claude subscription sign-in needed.' }
if (!(Test-WorkshopCodex)) { throw 'Sign in to Codex with ChatGPT.' }
Write-Host 'Claude subscription and ChatGPT sign-ins detected.'
if (!$Check) {
    if (!(Test-Path $settingsPath) -and !(Test-Path (Join-Path $profileDir 'statev2.sqlite')) -and !(Test-Path $runtime)) {
        New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
        $settings = '{"providerInstances":{"claudeAgent":{"driver":"claudeAgent","usageAccess":"allowed"},"codex":{"driver":"codex","usageAccess":"allowed"}}}'
        New-Item -ItemType File -Path $settingsPath -Value $settings | Out-Null
    }
}
Write-Host 'The t3 command and the T3 Code desktop app are separate installs.'
Write-Host 'Get the desktop app from https://t3.codes/download if you want it.'
Write-Host 'Use the running local T3 server. If the background service is running, keep the desktop app Local environment off and connect it to that service.'
Write-Host 'Allow Usage for Claude and Codex, then run Join Workshop.cmd with your Mac Workshop Pair code.'
if (Test-Path $runtime) {
    Write-Host 'Local T3 runtime found.'
} elseif ($Check) { throw 'Start local T3 first.' }
