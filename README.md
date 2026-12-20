# Workshop Usage

A private, self-hosted usage dashboard for your own [T3 Code](https://github.com/pingdotgg/t3code) computers. Keep each computer's chat list separate. See GPT / Codex, Claude and Fable usage together, then set optional limits for each machine. This is an independent companion to T3 Code.

[Windows setup with only this PC’s chats](WINDOWS.md) · [Download the latest ZIP](https://github.com/Konradical1/workshop-usage/releases/latest/download/Workshop.zip) · [Quick start](START%20HERE.txt)

**Keep Windows and Mac chats separate.** In the Windows T3 Code desktop app, open **Settings → Environments → List**. Keep the Windows PC’s named entry on and switch off the Mac and any other PCs. When the Windows background service runs T3, keep the separate **Local environment** switch off so the desktop app uses that service. Workshop can still send the Windows usage report to the Mac. See the [full Windows setup](WINDOWS.md) for the service, desktop, separate Codex sign-in, and reporter steps.

## Join with one code

If you already have a Workshop internet hub, you need [Node.js 22+](https://nodejs.org/), local T3 Code and its `t3` command. Start T3, sign in to your own providers locally and allow usage access. There is no VPN or shared folder requirement.

1. On your Mac, open **Workshop Pair**. Keep the one-time code private. A new code replaces the previous one and expires after 15 minutes.
2. Extract the ZIP on Windows. Run **Join Workshop.cmd**. Enter the short code for a preconfigured ZIP or paste the full code with the `@hostname` suffix for the public ZIP. Both use a single field. Enter a code only from a trusted dashboard you control. Pairing allows that controller to update local Workshop limits.
3. Open **Workshop Usage** on the Mac to refresh the dashboard. Use **Workshop Limits → 3** to manage paired computers. The Windows task sends an initial report and updates every five minutes while signed in with local T3 running. If task registration fails, leave the foreground reporter open. **Repair reporting.cmd** reinstalls the background task.
4. For a Windows-only sidebar, follow [Show only this PC’s chats](WINDOWS.md#show-only-this-pcs-chats). The Environments list is a client preference. Workshop report pairing works independently of it.

### Windows setup and troubleshooting

- The `t3` CLI and the **T3 Code (Beta)** Start menu app are separate installs. Use the [official Windows desktop installer](https://t3.codes/download) for the app. If a T3 background service already runs for this profile, leave **Local environment** off in the desktop app and connect it to that service as a saved environment. Turning on the desktop backend while the service owns the same T3 home causes **This T3 home is unavailable**. See [Desktop app as a remote only](https://t3.codes/docs/remote-access#desktop-app-as-a-remote-only).
- If Windows blocks a PowerShell helper from the downloaded ZIP, install missing tools through the desktop app or with `npm install --global t3 @anthropic-ai/claude-code @openai/codex`. Reopen the terminal after installation. **Machine usage** verifies that Workshop can read the local T3 server. If task registration is blocked, leave the foreground reporter open for five-minute refreshes.
- To use a different Codex account in T3, configure a separate **CODEX_HOME path** under **Settings → Providers → Codex** and sign in to that profile. Workshop reads usage from T3 and applies its hooks to the configured provider homes. A Codex shadow home shares hooks with its base home. Use a separate home for account and hook isolation.

## Host your own dashboard

The public ZIP contains no login, hub address or pairing credential. Each owner runs their own hub. A single computer can use **Machine usage** without any hub.

### Internet mode

Use an always-on computer with Node.js 22+ and a dedicated HTTPS hostname. The hub collects usage even when the Mac is asleep. Subscription calibration across computers resumes when the Mac refreshes.

1. Extract the ZIP on the hub in a private directory. Generate a **private** `controller.json` beside `workshop.cjs` with the command below. Replace the example hostname with your own. Transfer the file securely to `~/Library/Application Support/Workshop/controller.json` on the Mac, creating that directory if necessary. Restrict both copies to the owner and the hub service. Never include this file in a release or send it to a reporter.

   ```sh
   node -e "const fs=require('node:fs'),crypto=require('node:crypto');fs.writeFileSync('controller.json',JSON.stringify({id:'controller',url:'https://sync.example.org',token:crypto.randomBytes(32).toString('hex')}),{flag:'wx',mode:384})"
   ```

2. On the hub, run `node workshop.cjs --sync-hub` as an unprivileged service at startup. It listens on `127.0.0.1:41784` and needs write access to the adjacent `data` folder. Keep this folder private. Set the service to restart on failure.
3. Configure a [dedicated Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/) or HTTPS reverse proxy for **only** `POST /v2/sync` on that hostname. Forward the request body and headers to the loopback listener. A Cloudflare ingress example follows. Use a separate configuration and tunnel-specific credentials. Keep the tunnel running at startup.

   ```yaml
   ingress:
     - hostname: sync.example.org
       path: ^/v2/sync$
       service: http://127.0.0.1:41784
     - service: http_status:404
   ```

4. With the controller file in place, run **Install Mac dashboard.command** on the Mac. This requires Python 3, Node.js and T3. It creates a five-minute refresh job and desktop shortcuts. Open **Workshop Pair** and use the full code on each new device. Optionally include a plain `receiver.txt` containing your HTTPS origin in a private reporter ZIP to enable short codes.

### Optional private-network mode

For a Mac-hosted setup without an internet hub, leave out the controller file and install Tailscale on both devices. With the Tailscale CLI on the Mac, **Install Mac dashboard.command** configures a private Tailscale Serve listener. Keep the Mac awake and use the single V1 code Workshop Pair displays. Never expose the legacy listener on port 41783 to the internet.

## Privacy and trust

The internet hub uses HTTPS and authenticated JWE encryption with a per-device key. Only the controller can list computers, create invitations, revoke a pairing and queue limits. A reporter can submit its own summary and receive its own rules and calibration. Network intermediaries can see routing metadata, pseudonymous device IDs and timing. The hub decrypts and stores the latest reports and settings locally, so secure its disk and service account.

A report contains the computer name, pseudonymous device and account identifiers, scan status, timestamps, daily model token totals, weekly meter readings, estimates and applied limits. It excludes prompts, replies, thread titles, project names, source files and provider credentials. Collection uses short-lived local T3 sessions. Protect the **Workshop Usage** directory on each computer. A paired device can supply inaccurate totals. The protocol provides no remote shell or chat access.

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

The distributable is `build/Workshop.zip`. Integration tests use temporary profiles and two isolated loopback T3 instances. Run `node workshop.cjs --watch --network --no-open` from the extracted directory for a foreground Windows reporter after pairing. For a single computer, use the **Machine usage** launcher. The optional setup scripts install missing provider tools and initiate local sign-ins.

## Disconnect or remove

On Windows, run **Disconnect Workshop.cmd** and close any foreground reporter. Use **Workshop Limits → off** locally to remove any remaining hooks. On the Mac use **Workshop Limits → 3**, select the computer and choose **disconnect** to revoke access and remove the cached network report. Regenerate the dashboard.

To stop internet mode, disable the dedicated tunnel and hub services on their host and unload the Mac usage job. Revoke any old controller credentials by replacing the controller file on both ends. Remove local rules first. Only in legacy Tailscale mode should you also turn off the Workshop Serve route and receiver. For that mode, run:

```sh
tailscale serve --https=10000 off
launchctl bootout "gui/$(id -u)/com.workshop.receiver"
launchctl bootout "gui/$(id -u)/com.workshop.usage"
```

Remove the two corresponding `com.workshop.*.plist` launch agents from your user Library, the Workshop Desktop shortcuts and the bundle in `~/Library/Application Support/Workshop`. Keep or delete the local reports separately. T3 and the provider clients remain installed.
