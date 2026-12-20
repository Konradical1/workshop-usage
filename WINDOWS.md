# Windows setup with only this PC’s chats

This setup runs one T3 server as a Windows background service. The T3 desktop app connects to that service through T3 Connect and shows only the Windows PC’s threads. Workshop sends Windows usage summaries to the Mac’s Workshop hub over a separate connection. The Mac’s chats stay on the Mac.

This setup was verified with Windows x64, Node.js 22.20.0, T3 Code desktop and CLI 0.1.17, Claude Code 2.1.353, and Codex CLI 0.179.0.

## 1. Install the tools and sign in to each provider

Install [Node.js 22 or newer](https://nodejs.org/), [Git for Windows](https://gitforwindows.org/), and the [signed T3 Code Windows desktop app](https://t3.codes/download). If the desktop app opens during installation, close it before setting up the background service.

Run the following in a regular PowerShell window. Keep that window open for the next steps. Claude uses its subscription sign-in. Codex gets a dedicated install and a fresh profile under `%LOCALAPPDATA%\Workshop`, so the account already used by your normal Codex app can stay signed in.

```powershell
$workshop = Join-Path $env:LOCALAPPDATA 'Workshop'
$codexTools = Join-Path $workshop 'tools'
$codexHome = Join-Path $workshop 'codex-profile'
New-Item -ItemType Directory -Force -Path $codexTools,$codexHome | Out-Null

npm.cmd install --global t3@0.1.17 @anthropic-ai/claude-code@2.1.353
npm.cmd install --prefix $codexTools --no-save --package-lock=false @openai/codex@0.179.0

$npmBin = (npm.cmd prefix -g).Trim()
$claudeExe = Join-Path $npmBin 'node_modules\@anthropic-ai\claude-code\bin\claude.exe'
$codexExe = (Get-ChildItem -LiteralPath (Join-Path $codexTools 'node_modules\@openai') -Recurse -File -Filter 'codex.exe' | Select-Object -First 1).FullName
$codexConfig = Join-Path $codexHome 'config.toml'
if (!(Test-Path -LiteralPath $codexConfig)) {
    Set-Content -LiteralPath $codexConfig -Encoding ascii -Value 'cli_auth_credentials_store = "file"'
}

& $claudeExe auth login --claudeai
$previousCodexHome = $env:CODEX_HOME
try {
    $env:CODEX_HOME = $codexHome
    & $codexExe login
    & $codexExe login status
} finally {
    $env:CODEX_HOME = $previousCodexHome
}
```

Choose the ChatGPT account you want T3 to use in the Codex browser prompt. Keep this profile private because its `auth.json` stores the sign-in. See [T3’s Codex setup and account isolation](https://t3.codes/docs/providers-codex#use-multiple-accounts).

## 2. Start the Windows service and open T3 Code

With the T3 desktop app closed, set its startup preference before launching the service. Use the default T3 data directory for both steps.

```powershell
$t3Userdata = Join-Path $env:USERPROFILE '.t3\userdata'
New-Item -ItemType Directory -Force -Path $t3Userdata | Out-Null
$desktopSettings = Join-Path $t3Userdata 'desktop-settings.json'
$desktop = if (Test-Path -LiteralPath $desktopSettings) {
    Get-Content -LiteralPath $desktopSettings -Raw | ConvertFrom-Json
} else {
    [pscustomobject]@{}
}
$desktop | Add-Member -NotePropertyName localEnvironmentEnabled -NotePropertyValue $false -Force
[IO.File]::WriteAllText($desktopSettings, ($desktop | ConvertTo-Json -Depth 50))

$t3 = Join-Path $npmBin 't3.cmd'
& $t3 up --connect --no-lan
& $t3 connect status
```

Approve the restart if prompted. Press Enter when the CLI offers to open the authorization page, then complete T3 Connect sign-in. Confirm that the service is installed and T3 Connect is reachable. The flags keep direct LAN access off. The service remains available while you are signed in to Windows, even with the desktop app closed. See [T3’s background service guide](https://t3.codes/docs/background-service).

Open **T3 Code (Beta)** from the Start menu and choose **Sign in to T3 Connect** with the same T3 account. This makes the Windows service available as a named environment. In **Settings → Providers**, select the Windows PC and configure:

| Provider | Settings |
| --- | --- |
| **Codex** | Use the existing CLI. Set **Binary path** to the value of `$codexExe` and **CODEX_HOME path** to the value of `$codexHome`. Leave **Shadow home path** blank. Allow **Usage**. |
| **Claude** | Use the signed-in local CLI. Set **Binary path** to the value of `$claudeExe`. Allow **Usage**. |

Print the paths in PowerShell with `$codexExe; $codexHome; $claudeExe` if you need to copy them. Confirm the two providers are signed in and ready on the Windows environment.

## Show only this PC’s chats

1. In the Windows **T3 Code (Beta)** app, open **Settings → Environments** and select **List**.
2. Leave the entry named for this Windows PC **on**. Switch **off** the Mac and every other computer in that list.
3. Leave the separate **Local environment** switch **off**. That switch would start a second local server. The named Windows entry connects to the background service you already started.
4. Close Settings. Confirm that the sidebar shows only threads from the Windows PC and that a new thread targets that PC.

These switches apply to this T3 desktop client. To make the Mac sidebar Mac-only, set its Environments list on the Mac. T3 Connect can add newly linked computers automatically, so switch off new entries here when needed. The Mac’s Workshop usage dashboard can still show both computers even while each T3 sidebar shows only its own threads. See [T3’s per-device environment settings](https://t3.codes/docs/remote-access#t3-connect-recommended).

If you see **This T3 home is unavailable**, close the desktop app and reapply the desktop startup preference in step 2. Reopen it and use the named Windows environment.

## 3. Build and install Workshop from GitHub

Use a clean checkout for the same Windows fixes as this setup. Run these commands from a directory where you want to keep the source. If you already have a checkout, update it and start at `npm.cmd ci` from its root.

```powershell
git clone https://github.com/Konradical1/workshop-usage.git
Set-Location workshop-usage
npm.cmd ci
& '.\node_modules\.bin\esbuild.cmd' main.mjs --bundle --platform=node --target=node22 --format=cjs --loader:.html=text "--outfile=$workshop\workshop.cjs"

$files = 'Join Workshop.cmd','Machine usage.cmd','Repair reporting.cmd','Disconnect Workshop.cmd',
    'Set up Windows.cmd','Sync reports.cmd','Workshop Limits.cmd','reporter.ps1','setup.ps1',
    'README.md','WINDOWS.md','START HERE.txt'
Copy-Item -LiteralPath $files -Destination $workshop
Copy-Item -LiteralPath '.\node_modules\ws\LICENSE' -Destination (Join-Path $workshop 'ws-LICENSE.txt')
Copy-Item -LiteralPath '.\node_modules\jose\LICENSE.md' -Destination (Join-Path $workshop 'jose-LICENSE.md')

& (Join-Path $workshop 'Set up Windows.cmd') -Check
& (Join-Path $workshop 'Machine usage.cmd') --no-open
```

The first check verifies the provider sign-ins and finds the local T3 runtime. The second generates a report and dashboard in **Workshop Usage** in your user folder. If Windows blocks a PowerShell helper from a downloaded ZIP, the clean checkout above is the source build used for this setup.

## 4. Pair reporting with the Mac

If the Mac does not have a Workshop hub yet, follow [Host your own dashboard](README.md#host-your-own-dashboard) first.

1. On the Mac, open **Workshop Pair**. In Windows, open `%LOCALAPPDATA%\Workshop\Join Workshop.cmd` and enter the full code including `@hostname`. Enter it in the local prompt. The code expires after 15 minutes and grants the trusted hub permission to receive this PC’s reports and send it optional Workshop limits.
2. Wait for **Usage report accepted by Workshop** and **Reporting enabled**. The launcher registers **Workshop-Network-Usage**, which sends an initial report and then refreshes every five minutes while you are signed in to Windows.
3. Reopen **Workshop Usage** on the Mac and find the Windows PC. On Windows, run `Get-ScheduledTaskInfo -TaskName 'Workshop-Network-Usage'`. After a run completes, check for `LastTaskResult` of `0` and a future `NextRunTime`.

Run **Repair reporting.cmd** from the same folder when an already-paired installation needs its scheduled task or bundle refreshed. If task registration fails, the launcher offers a foreground reporter.

### Optional Start menu shortcuts

Keep the installed folder in place and run this once to add the same **Workshop** Start menu folder used on the verified PC.

```powershell
$programs = Join-Path ([Environment]::GetFolderPath('Programs')) 'Workshop'
New-Item -ItemType Directory -Force -Path $programs | Out-Null
$shell = New-Object -ComObject WScript.Shell
$launchers = [ordered]@{
    'Workshop Usage' = 'Machine usage.cmd'
    'Workshop Setup' = 'Set up Windows.cmd'
    'Join Workshop' = 'Join Workshop.cmd'
    'Repair Workshop Reporting' = 'Repair reporting.cmd'
}
foreach ($name in $launchers.Keys) {
    $shortcut = $shell.CreateShortcut((Join-Path $programs ($name + '.lnk')))
    $shortcut.TargetPath = $env:ComSpec
    $shortcut.Arguments = '/d /s /c ""' + (Join-Path $workshop $launchers[$name]) + '""'
    $shortcut.WorkingDirectory = $workshop
    $shortcut.Save()
}
```
