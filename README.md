# Workshop Usage

A private, self-hosted usage dashboard for your own [T3 Code](https://github.com/pingdotgg/t3code) computers. Keep each computer's chat list separate. See GPT / Codex, Claude and Fable usage together, then set optional limits for each machine. This is an independent companion to T3 Code.

[Download the latest ZIP](https://github.com/Konradical1/workshop-usage/releases/latest/download/Workshop.zip) · [Setup instructions](START%20HERE.txt)

## Connect a Mac and a Windows computer

Install T3 Code and its `t3` command on both computers. Start T3, sign in to your own providers locally, and allow Claude and Codex usage access. Install [Node.js 22+](https://nodejs.org/) and connect both devices to the same private [Tailscale network](https://tailscale.com/download). The Mac also needs Python 3 and the Tailscale CLI.

1. Extract the ZIP on both computers. On the Mac, run **Install Mac dashboard.command**. It installs two per-user launch agents and Desktop shortcuts. Tailscale Serve must be available on HTTPS port 10000. Leave the Mac awake for updates.
2. Open **Workshop Pair** on your Mac desktop. Run **Join Workshop.cmd** on Windows. Enter the HTTPS address and one-time code shown on the Mac. Codes expire after 15 minutes. A new code invalidates the previous one.
3. Open **Workshop Usage** on the Mac. Reload the page for a fresh snapshot. Reports update every five minutes when T3 is running. Use **Workshop Limits → 3** to manage paired computers.
4. In T3 **Settings → Environments**, turn off any remote computer whose chats you don't want in this device's sidebar. This is a display and connection preference on that device. For separate workspaces, use local T3 environments and leave T3 Connect disabled. Workshop does not require a T3 Connect login or a shared folder.

Windows needs permission to register a current-user scheduled task. If that fails, leave the foreground reporter running. **Repair reporting.cmd** reinstalls the task. If downloaded scripts are blocked by system policy, use a trusted local build or the foreground command below.

## What travels over the network

The Mac receiver listens on loopback and uses Tailscale Serve for private HTTPS. Never expose it with Funnel or a public reverse proxy. Every paired device gets its own revocable credential. The public ZIP has no configured receiver, login or pairing code.

The reporter submits the computer name, pseudonymous device and account identifiers, scan status, timestamps, daily model token totals, weekly meter data, estimated usage and applied limits. It sends no prompts, replies, thread titles, project names, file contents or provider credentials. The reply contains only the paired computer's rules and usage estimates. Local collection uses short-lived T3 sessions to read provider configuration and usage summaries. Store the local **Workshop Usage** directory privately. It contains local credentials and device history.

Pair only computers you control. A paired computer can supply inaccurate totals. The Mac can change local prompt limits on paired computers. The network protocol has no endpoint for reading chats, listing other computers or running terminal commands. Sharing the code does not share your account or grant access to your dashboard.

## What a limit means

Select providers, optional exact model IDs and weekly percentage or whole-token caps. A blank cap means unrestricted, zero blocks that meter. Choose **pause** to block both providers or **off** to remove Workshop rules. Confirm your choices with **apply**. Rules reach the device at its next successful refresh. The dashboard indicates changes waiting for acknowledgment.

After installing or changing rules, check **/hooks** in Codex and trust the Workshop hook. Approve Claude hooks if prompted. Start fresh sessions and verify a blocked prompt. Only clients that run those hooks enforce limits. These voluntary guardrails can pause a new prompt. They cannot interrupt work in progress or govern websites or other profiles. Active turns and reporting delays can cause overshoot.

- Token caps count local inputs, cached tokens and outputs during each provider's weekly window. Fable counts toward both Claude overall and Fable.
- Percentage caps are estimates. Workshop learns from measured changes in the shared weekly allowance and T3's relative cost weights. It needs at least two observed percentage points of matching activity. Workloads, pricing, other clients, rounding and missing history can affect accuracy.
- During calibration, percentage caps use the account total as an upper bound. Capped prompts pause if readings are missing, expired or older than 20 minutes. Offline devices retain their last limits. Acknowledgment confirms the rule was saved, not that a client trusted the hook.
- Manual JSON imports and optional folder sync are display-only on the receiving computer. Local dashboard token targets are reminders.

## Build and test

From the repository root on macOS or Linux, with npm, zip and a working local T3 CLI:

```sh
npm ci
sh build.sh
node --test *.test.mjs
```

The distributable is `build/Workshop.zip`. Integration tests use temporary profiles and two isolated loopback T3 instances. Run `node workshop.cjs --watch --network --no-open` from the extracted directory for a foreground Windows reporter after pairing. For a single computer, use the **Machine usage** launcher. The optional setup scripts install missing provider tools from their vendors and initiate local sign-ins.

## Disconnect or remove

On Windows, run **Disconnect Workshop.cmd** and close any foreground reporter. Use **Workshop Limits → off** locally to remove any remaining hooks. On the Mac use **Workshop Limits → 3**, select the computer and choose **disconnect** to revoke access and remove the cached network report. Regenerate the dashboard.

To stop the Mac services, first remove any local limits, then run:

```sh
tailscale serve --https=10000 off
launchctl bootout "gui/$(id -u)/com.workshop.receiver"
launchctl bootout "gui/$(id -u)/com.workshop.usage"
```

Remove the two corresponding `com.workshop.*.plist` launch agents from your user Library, the Workshop Desktop shortcuts and the bundle in `~/Library/Application Support/Workshop`. Keep or delete the local reports separately. T3 and the provider clients remain installed.
