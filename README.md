# Kitpass

Use your signed-in [Kitshn](https://github.com/Yarden-zamir/kitshn) account to open logins on desktop, in the CLI and in Chrome. Kitshn seals each login and checks each request. You need no Kitpass password, recovery key or device link.

**Use sample logins only.** Anyone with broad read access to the card can read your passwords. Check inherited Room grants first. A live test with separate Members and an independent audit remain open. See [release checks](docs/release.md).

## Get started

Install Node 24 or newer, npm, Bun 1.4 and the Kitshn v3 CLI. Desktop also needs Rust and the [GPUI platform prerequisites](https://gpui.rs). On macOS, install Xcode and its Metal toolchain.

```sh
npm ci
npm run build
npm run build:desktop
```

Open `dist/Kitpass.app` on macOS or start `dist/kitpass-desktop` on a computer that has joined Kitshn. With an active session, **Vaults & secrets** opens directly. Search by Room, vault, card or key. You can [use existing secrets](#browse-kitshn-secrets) without a vault. In a terminal, use `kitpass home`.

If Kitshn needs a session, select **Sign in with Kitshn**. Complete the browser prompt. Check the Member, type and zone in Kitpass. A machine or integration identity can take precedence over a personal session. Kitpass never switches to the machine identity on its own.

**Use passkey** first checks for an active Kitshn passkey session. If Kitshn needs a new one, select **Confirm with passkey**. Match the codes before approval. Then select the item again. Kitpass does not automatically copy, fill or send an Ask after sign-in.

**If the browser says the login belongs to another account**, cancel the attempt in Kitpass. Use the account shown in Kitpass for both Kitshn prompts. Switch the Access account in the browser profile that Kitshn opens, then retry. The browser can show a mismatch while Kitshn still waits for approval. If the browser never opens, check the default browser and `cloudflared`. The CLI fallback is `kitshn login` or `kitshn login --passkey`.

To save logins, select an existing vault or choose **New vault**. Choose a restricted Room you control. If Kitshn hides group members, verify access in Kitshn first. Review the control Wires, enter a name and select **Create empty vault**. Kitpass creates a card with only `values_meta`, previews off and no offline cache. It leaves Room permissions intact. If creation stops, check the Room before you retry.

Check everyone who can access the vault. Select **Connect & open** to set the default vault, or **Open vault** for the current one. If you change the default, link Chrome again. The CLI can connect to an existing vault.

```sh
./dist/kitpass vaults
./dist/kitpass connect
./dist/kitpass list
./dist/kitpass add
```

Enter the number beside the vault name. Existing scripts can still pass a card ID to `connect`. For a new computer, sign in to Kitshn and select the same card. A recipient with access to a single login uses **Shared logins** or `kitpass shares`.

To require a passkey, enforce it on the Kitshn Wires that grant access. Select **Use passkey** on a protected item. The CLI equivalent is `kitshn login --passkey` followed by `./dist/kitpass connect --passkey`. This reuses the Kitshn passkey session. Unlock does not ask for a fresh fingerprint. Lock clears the Kitpass view and leaves Kitshn signed in.

After a lock, choose **Unlock Kitpass**. The app waits for this action before it fetches your list again. A fresh app launch or browser session starts discovery again.

The desktop, CLI and Chrome native host share `~/.kitpass/connection.json`. It holds the card ID and passkey preference. Use `KITPASS_CONFIG_DIR` for a separate profile or `KITPASS_VAULT` for a temporary card choice. The CLI calls the installed Kitshn executable under the current caller. It never adds `--as-machine`.

**Upgrade from 0.2.** Existing site connections keep their independent encryption. Use `connect-site SITE_CARD_ID [SHARED_VAULT_ID]` for that setup. The `connect` command now selects a Kitshn secrets card. Kitpass never moves your old data automatically. Keep your old recovery material. See [independent vaults](#independent-vaults).

## Desktop

Quit the app before a rebuild. The build verifies the staged app before replacement. The macOS build uses an ad hoc signature. Keep the standalone executable beside `dist/kitpass`.

On macOS, use the key in the menu bar or **Control+Option+Command+K** to bring Kitpass forward. In the app, use **Command+K** for search, **Command+N** for a new login, and **Command+L** to lock. Quick actions leave an open draft in place. The macOS app locks on screen lock, sleep and user switch. It marks its clipboard writes as sensitive and clears them after 30 seconds or on lock if the clipboard still holds that copy.

The desktop UI uses Rust and [GPUI](https://gpui.rs) via GPUI Kit. [Discord's CTO identifies GPUI as the framework for its experimental desktop client](https://x.com/svishnevskiy/status/2118081920194203799). [His mobile follow-up describes native mobile views](https://x.com/svishnevskiy/status/2118753826815742254). The posts do not specify a GPUI revision. Kitpass uses the public GPUI snapshot in its Cargo lockfile. The web app and Chrome extension use React.

The desktop app calls the compiled Kitpass executable through private pipes. The CLI, web app and extension share the same TypeScript code for encryption, import, generation, validation and Kitshn requests.

## Appearance

Kitpass starts with **Ink**, a neo-brutalist theme with hard shadows, bold outlines and a dotted background. **Pine** uses green, rounded corners and a plain background. Both follow the system by default. Choose **Light** or **Dark** to override it.

Use **Theme** and **Mode** in the desktop sidebar. On the web and in Chrome, select the palette icon beside **Kitpass**. You can change the theme while the vault is locked.

Each client remembers its own choice. The Chrome popup and full tab share one preference. The web app stores it per origin. Desktop stores it in `~/.kitpass/appearance` or `$KITPASS_CONFIG_DIR/appearance`.

To add a palette, copy an entry in [themes.json](themes.json), give it a new ID and label, and set both sets of colors. Rebuild the clients and run `npm test` to check contrast. Kitpass bundles [Bricolage Grotesque](static/fonts/BricolageGrotesque-OFL.txt) and [JetBrains Mono](static/fonts/JetBrainsMono-OFL.txt) under the SIL Open Font License.

## Browse Kitshn secrets

Use **Vaults & secrets** on desktop. In Chrome, opt in to cross-card access when you link the extension. Search by Room, card, key or access. The list uses the signed-in Kitshn Member. It excludes plain values and the reserved `KITPASS_` namespace. You can only copy raw secrets. Kitpass never fills them into a page.

- **Copy secret** reads one key and copies its value.
- **Request & copy** starts a Kitshn Ask if the Wire requires approval. After approval, select it again. A one-shot approval covers one read. Refresh never spends it.
- **Copy request** drafts a message for the card owner. Send it yourself. View access alone cannot create an Ask. For a visible key, the message requests an approval Wire for that key alone. For a card with hidden keys, it requests permission to list names.
- **Use passkey** reopens the list with your Kitshn passkey session. If the session expired, choose **Confirm with passkey**.

```sh
kitpass secrets
kitpass secrets --passkey
kitpass wire-request "Room / Card" KEY
kitpass wire-request "Room / Card"
kitpass secret "Room / Card" KEY | trusted-consumer
```

Use the card name or its full Room path from `kitpass secrets`. Replace `trusted-consumer` with a program that accepts the value on standard input. Kitpass refuses to print the value to a terminal. The CLI reports a pending Ask on standard error. Repeat the command once Kitshn approves it. Use `--passkey` after the key for a passkey session.

## Chrome

1. On macOS or Linux, open `chrome://extensions` and enable **Developer mode**.
2. Choose **Load unpacked** and select `dist/extension`. Open the extension and select **Copy link ID**.
3. In Kitpass desktop, select **Link Chrome** from **Vaults & secrets**. Paste the ID from your own extension. Choose **Link extension**. Return to Chrome and choose **Try again**.
4. Pin Kitpass or press **Alt+Shift+K**. Unlock the vault. Use the expand button for CSV import, backups and account management.
5. Select an account and press **Fill**. Check the form before you submit it.
6. To save a password, enter it on the page. Choose **Save from page** before you submit. Review the login and confirm the change.

For cross-card access, select **Allow secrets across cards** before you link. This lets the extension read individual secrets even without a vault. Use **Unlink Chrome** to remove the local registration. Lock any open views first. The CLI equivalent is `kitpass chrome EXTENSION_ID`, optionally with `--secrets`.

If your Kitshn session expired, select **Open tab to sign in** in the popup. Start sign-in from that tab. The tab stays open while Kitshn opens its browser prompt. Return to the tab and verify your account.

Keep the executable in place. Register again after a card, executable path or extension ID change. Previous read-only registrations need a new registration for managed access. The default build requests no permanent website access. Chrome limits native replies to 1 MiB. Use desktop or CLI for larger lists, previews or backups.

Kitpass reads a form only on request. It never submits a form or monitors other tabs. It matches the exact scheme, host and port. It requires HTTPS, except on loopback. It supports one visible password field in the top document. It requires a same-origin POST form. It refuses embedded frames, ambiguous fields and cross-origin submit overrides. Fill also skips new-password fields. Use copy or manual entry for other layouts. The destination page can read a filled password.

## Shared logins and timed Wires

To share, use a Member with full control of a dedicated Kitshn vault card. Configure the card with `values_meta.allowInPreviews` set to false, no workload, no offline cache and restricted Room access. Review existing readers first. A full controller or a Member with broad secret access can already read new keys there.

1. In the desktop app, select **Share** beside a saved login. Choose a Member, duration, optional approver and optional passkey requirement.
2. Review the Room, card and existing access. Confirm **Share this login**. The Wire grants access to the saved login and future edits. Kitpass stores notes and favorites separately. A single-login Wire excludes them.
3. Under **Shared logins**, refresh access to see direct Wires, expiry and requests. **Review in Kitshn** opens the Ask for the exact effects and any approval options. Kitpass shows configured key expiry. On separate sharing cards in independent mode it also supports configured test and rotation Actions.
4. **Revoke** removes one direct Wire. Other Wires can still grant access. Expiry and revocation never erase a copy someone saved. Rotate the website password when necessary.

**The timer ends only the Wire you create.** An approver needs direct read access to the secret without another approval. Kitshn can let that approver create a broader or longer grant. For one-time access, select a one-shot approval in Kitshn and inspect the resulting Wires.

If a login requires approval, select **Copy password** or **Fill** to start the Ask. After approval, repeat that action. Kitpass skips the preview so a single approval covers the read. Check the site before you choose **Fill**. Even a failed fill can consume the approval.

Kitpass shows visible Members. A group requires visibility of all its members. If Kitshn hides part of a group, manage the Wire in Kitshn. Review inherited Room grants and Wires that cover several operations there too. Kitpass only revokes direct single-login Wires.

Revoke login Wires before you delete the login or change the website or username. A password update reaches everyone who still has access. Use `kitpass share ID` and `kitpass revoke WIRE` in the CLI. In Chrome, use **Shared** to review, copy or fill a shared login. Create and revoke Wires from desktop or CLI.

## CLI

```sh
./dist/kitpass help
./dist/kitpass list
./dist/kitpass add
./dist/kitpass search
./dist/kitpass import /path/to/export.csv
./dist/kitpass backup "$HOME/sample.kitpass"
```

Use new paths for backups. The CLI hides prompt input. It prints account metadata for list, search and import preview. It exits after one command.

Use the ID from `list` with `edit`, `get`, `favorite` or `remove`. Pipe the output of `get` or `generate` to a trusted program. For example, on macOS, `./dist/kitpass generate 32 | pbcopy` copies a new password. Clipboard history and other apps can retain copied values.

## Import and recovery

- Select a Chrome or Bitwarden login CSV up to 8 MiB. Use each column once. Use URL, username and password columns. Title and notes are optional. Kitpass keeps the website origin and discards paths and query parameters.
- Review the preview. Kitpass keeps the first valid row per origin and exact username. It skips identical rows. Choose whether to update changed logins. Check invalid rows and remove the plaintext export after import.

**Recovery.** To regain access, recover your Kitshn account and its grant. Use **Encrypted backup** to save a snapshot before you delete logins. Restore the file to the original empty vault with **Restore backup** or `./dist/kitpass restore FILE`. Kitpass assigns fresh login IDs. If restore stops, reopen the vault and choose the same file to resume. To stop and keep the saved entries, use **Keep restored logins** or `kitpass stop-restore`. Review Wires before you share again.

**Keep the original Kitshn card and its backup keys.** Each encrypted file needs its matching `KITPASS_BACKUP_…` secret. Loss of the card or key makes the file unusable. A backup does not provide independent recovery from loss of Kitshn.

## Independent vaults

The standalone web app uses an independently encrypted Active Site vault. [Kitshn excludes secret operations from site buttons](https://github.com/Yarden-zamir/kitshn/blob/main/docs/user/active-sites.md#L231). Kitpass exposes no daemon bridge to websites. Choose this mode if you want Kitshn to hold only ciphertext for the vault.

- For a private dedicated site with card-wide KV, use `./dist/kitpass connect-site SITE_CARD_ID SHARED_VAULT_ID`. Omit the second ID to disable sharing. Set `KITPASS_CARD` and `KITPASS_URL` at build time for the browser clients. Set `KITPASS_PASSKEY=1` to request a passkey site session.
- Personal site KV uses `/_kitshn/kv/me/kitpass`. It has separate data. The joined CLI cannot access it via card operations.
- For an empty site vault, use `kitpass init KEYFILE` or `kitpass init-password KEYFILE`. Keep the recovery file offline. Use `link` on another device. Desktop and CLI share an OS credential store. Each browser profile needs its own link.
- Choose **Use a device key** or `kitpass rekey NEW_KEYFILE` to replace the password and device links. Save the new key. A restore uses `kitpass restore FILE NEW_KEYFILE` and creates a fresh device vault.
- A shared login in this mode is a separate Kitshn copy without notes. Updates to the original stay separate. After revocation, use `kitpass unshare KEY` to remove the copy.

### Local site preview

```sh
kitshn check
kitshn try --no-build --port 18787
```

Open [Kitpass](http://127.0.0.1:18787). Choose **Continue with Kitshn**. The local preview simulates a signed-in user. Save the recovery key offline. Select **I saved the key** to write the new vault. **Cancel** discards the pending change. **Kitshn removes preview data when you stop this command.** Use Security → Encrypted backup first.

For persistent local tests, point `KITSHN_SOURCE` at a trusted Kitshn checkout with its workspace dependencies installed. Use this command in place of `kitshn try`.

```sh
KITSHN_SOURCE=/absolute/path/to/kitshn npm start
```

This mode calls Kitshn's own Active Site router and SQLite adapter. It stores the local database under `~/.kitpass`. Set `KITPASS_DATA` to choose another directory. Keep the server on a trusted computer. It has no Access login. A local process can read, replace or delete the encrypted snapshot.

## Kitshn site

The [recipe](kitshn.recipe.ts) serves `dist/web` with personal KV. Use a private site with a `use` grant. Keep public access off. The browser uses the site's Access session. For personal site access from CLI and desktop, set `KITPASS_URL` to the trusted HTTPS origin. Supply `KITPASS_ACCESS_TOKEN` as a Cloudflare Access client ID and secret separated by a colon through a trusted secret provider. Keep it out of commands and configuration files. Map the browser and service identities to the same Kitshn principal.

Build the extension for the same site with `KITPASS_URL=https://kitpass.example.com npm run build`. Reload it in Chrome. No token belongs in the browser build. Live Access, identity links and deployment require separate verification.

Read the [security model and state transitions](docs/security.md) before you test with another site.

## Verification

Set `KITSHN_SOURCE` to the trusted checkout for the integration tests. The [Kitshn source used for the local tests](https://github.com/Yarden-zamir/kitshn/tree/3dffea58b2d68c17e91ad3aaf96e00e889314da6) includes the Active Site adapter. The tests use temporary directories, synthetic accounts and a fresh browser profile.

```sh
npm run build
npm run check
npm test
npm run test:login
npm run test:site
npm run build:desktop
npm run test:bundle  # macOS
npx playwright install chromium
npm run e2e:native  # use npm run e2e for the browser and CLI only
KITPASS_NATIVE=1 KITPASS_CHROME=1 npm run test:managed
KITPASS_NATIVE=1 KITPASS_CHROME=1 npm run test:card
kitshn try --no-build --check --port 18787
```

See [user journeys](docs/journeys.md) and [release checks](docs/release.md) for the test boundaries and deployment steps. The card suite runs the installed Kitshn CLI against a disposable operation server. It simulates policy decisions and uses an isolated test key store. The native suite includes the browser suite. On macOS it renders GPUI in a hidden window and skips app activation, the menu bar item and the global shortcut. Each test step checks that the window stays hidden and inactive. Set `KITPASS_SHOTS` to an existing temporary directory for test screenshots. The desktop test drives the view actions and checks the result. It does not automate the OS file picker.

[MIT license](LICENSE)
