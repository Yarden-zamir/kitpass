# Kitpass

Kitpass is a password manager for [Kitshn](https://github.com/Yarden-zamir/kitshn). A native Rust desktop app, a compiled CLI, a web app and a Manifest V3 Chrome extension work with the same encrypted vault. New vaults use your Kitshn access and a trusted device.

**Use sample logins only.** A separate source review identified problems in recovery, account changes, Chrome locks and sharing. The fixes have local tests. A full security audit and live integration checks remain open. Local preview gives every local caller the same test identity.

## Try it locally

Use Node 24 or newer, npm, Bun 1.4 and the Kitshn v3 CLI. The desktop app also needs Rust and the [GPUI platform prerequisites](https://gpui.rs). On macOS, install Xcode and its Metal toolchain.

```sh
npm ci
npm run build
kitshn check
kitshn try --no-build --port 18787
```

Open [Kitpass](http://127.0.0.1:18787). Choose **Continue with Kitshn**. The local preview simulates a signed-in user. Save the recovery key offline. Select **I saved the key** to write the new vault. **Cancel** discards the pending change. **Kitshn removes preview data when you stop this command.** Use Security → Encrypted backup first.

For persistent local tests, point `KITSHN_SOURCE` at a trusted Kitshn checkout with its workspace dependencies installed. Use this command in place of `kitshn try`.

```sh
KITSHN_SOURCE=/absolute/path/to/kitshn npm start
```

This mode calls Kitshn's own Active Site router and SQLite adapter. It stores the local database under `~/.kitpass`. Set `KITPASS_DATA` to choose another directory. Keep the server on a trusted computer. It has no Access login. A local process can read, replace or delete the encrypted snapshot.

## Desktop

Leave the site open. In a second terminal, use `npm run desktop` and choose **Try the local preview**. For a local optimized build, use `npm run build:desktop` after `npm run build`. On macOS, open `dist/Kitpass.app`. This local build has an ad hoc signature. Quit the app before a rebuild. The build verifies the staged app before replacement. See [release checks](docs/release.md) for the limits. For the standalone executable, keep `dist/kitpass-desktop` beside `dist/kitpass`.

On macOS, use the key in the menu bar or **Control+Option+Command+K** to bring Kitpass forward. In the app, use **Command+K** for search, **Command+N** for a new login, and **Command+L** to lock. Quick actions leave an open draft in place. The macOS app locks on screen lock, sleep and user switch. It marks its clipboard writes as sensitive and clears them after 30 seconds or on lock if the clipboard still holds that copy.

The desktop UI uses Rust and [GPUI](https://gpui.rs) via GPUI Kit. [Discord's CTO identifies GPUI as the framework for its experimental desktop client](https://x.com/svishnevskiy/status/2118081920194203799). [His mobile follow-up describes native mobile views](https://x.com/svishnevskiy/status/2118753826815742254). The posts do not specify a GPUI revision. Kitpass uses the public GPUI snapshot in its Cargo lockfile. The web app and Chrome extension use React.

The desktop app calls the compiled Kitpass executable through private pipes. The CLI, web app and extension share the same TypeScript code for encryption, import, generation, validation and Kitshn requests.

## Connect your Kitshn account

Choose the same storage scope on every client. The two scopes have separate data.

- **Dedicated card**. Use a private Active Site with KV for one vault. The joined Kitshn CLI calls `site.kv_get` and `site.kv_set`. These operations use card-wide KV. Readers of the card can read ciphertext. Writers can replace it. Limit the card and inherited Room Wires accordingly.
- **Personal site**. The default web build uses `/_kitshn/kv/me/kitpass` under your site identity. This also works for local preview. The daemon operations cannot reach that namespace.

For a dedicated card, sign in with `kitshn login`. In Kitpass, enter the site card ID and optionally a separate vault card ID for shared logins. Or save the same choices from the CLI.

```sh
./dist/kitpass connect SITE_CARD_ID SHARED_VAULT_ID
```

The desktop and CLI share `~/.kitpass/connection.json`. It stores IDs and the passkey preference. `KITPASS_CARD` or `KITPASS_URL` overrides the saved connection. Use `KITPASS_SHARES` to override the shared vault. Kitpass uses the Kitshn caller's credentials and never adds `--as-machine`.

For a passkey requirement, enforce it on the appropriate Kitshn Wires. Run `kitshn login --passkey` and append `--passkey` to `kitpass connect`. Kitpass can also request the passkey route with `KITPASS_PASSKEY=1`. This uses the Kitshn passkey session. It does not prompt for a fresh biometric check at each unlock.

For the web app and Chrome, set `KITPASS_CARD` at build time to choose card-wide KV. Set `KITPASS_URL` to that card's site origin. Set `KITPASS_PASSKEY=1` at build time to require a passkey site session. Reload the extension after each build. The default recipe builds the personal site. To publish a card-wide site, use the same build settings for the site assets.

### Link another device

Choose **Use recovery key** on the new device. Enter the recovery key once. Desktop and CLI share the OS credential store. The web app and Chrome extension each need their own link. A lock clears the active session and preserves trust. Anyone with access to both the signed-in session and the trusted profile can reopen it.

Existing password vaults still use their password. To switch, unlock and choose **Switch to Kitshn** in desktop or under **Security**. Save the new recovery key. The new vault replaces the old encryption keys and needs a fresh link on other devices.

## Appearance

Kitpass starts with **Ink**, a neo-brutalist theme with hard shadows, bold outlines and a dotted background. **Pine** uses green, rounded corners and a plain background. Both follow the system by default. Choose **Light** or **Dark** to override it.

Use **Theme** and **Mode** in the desktop sidebar. On the web and in Chrome, select the palette icon beside **Kitpass**. You can change the theme while the vault is locked.

Each client remembers its own choice. The Chrome popup and full tab share one preference. The web app stores it per origin. Desktop stores it in `~/.kitpass/appearance` or `$KITPASS_CONFIG_DIR/appearance`.

To add a palette, copy an entry in [themes.json](themes.json), give it a new ID and label, and set both sets of colors. Rebuild the clients and run `npm test` to check contrast. Kitpass bundles [Bricolage Grotesque](static/fonts/BricolageGrotesque-OFL.txt) and [JetBrains Mono](static/fonts/JetBrainsMono-OFL.txt) under the SIL Open Font License.

## Chrome

1. Open `chrome://extensions` and enable **Developer mode**.
2. Choose **Load unpacked** and select `dist/extension` in this project.
3. Pin Kitpass or press **Alt+Shift+K**. Unlock your vault. The expand button opens a full tab for import and account management.
4. On a sign-in page, select a matching account and press **Fill**. Check the form before you submit it.
5. To save a password, enter it on the page first. Before you submit, choose **Save from page**. Review the proposed login and select **Save login** or **Update login**.

Kitpass reads a form only on request. It never submits a form or monitors other tabs. It matches the exact scheme, host and port. It requires HTTPS, except on loopback. It supports one visible password field in the top document. It requires a same-origin POST form. It refuses embedded frames, ambiguous fields and cross-origin submit overrides. Fill also skips new-password fields. Use copy or manual entry for other layouts. The destination page can read a filled password.

Chrome opens a temporary tab on the Kitshn site to read or write ciphertext under Kitshn's same-origin policy. The extension requests host access for that site. Chrome host patterns cover all ports on a host. Kitpass checks the exact origin in code and uses `activeTab` for the page you select.

## Shared logins and timed Wires

To share, use a Member with full control of a dedicated Kitshn vault card. Configure the card with `values_meta.allowInPreviews` set to false, no workload, no offline cache and restricted Room access. Review existing readers first. A full controller or a Member with broad secret access can already read new keys there.

1. In the desktop app, select **Share** beside a saved login. Choose a Member, duration, optional approver and optional passkey requirement.
2. Review the Room, card and existing access. Confirm **Share this login**. Kitpass writes a separate Kitshn secret with the site, title, username and password. Your notes stay private.
3. Under **Shared logins**, refresh access to see direct Wires, expiry and requests. **Review in Kitshn** opens the Ask for the exact effects and any approval options. Kitpass also shows configured key expiry, test and rotation Actions.
4. **Revoke** removes one direct Wire. Other Wires can still grant access. Expiry and revocation never erase a copy someone saved. Rotate the website password when necessary.

**The timer ends only the Wire you create.** An approver needs direct read access to the secret without another approval. Kitshn can let that approver create a broader or longer grant. For one-time access, select a one-shot approval in Kitshn and inspect the resulting Wires.

If a shared key requires approval, select **Show account** to start the Ask. Kitpass can find restricted keys from your Kitshn grants even when the normal key list excludes them.

Each shared copy is a snapshot. Edits to the personal login do not update it. If Kitshn saves a secret but the Wire fails, inspect the named key and Activity before retry. Use `kitpass unshare KEY` after its direct Wires are gone to remove that copy.

For Chrome on macOS or Linux, open **Shared** and use the displayed `kitpass chrome EXTENSION_ID` command with the trusted extension ID from `chrome://extensions`. Use a stable path for the compiled executable. This registers a read-only Chrome native messaging host for that extension. Chrome checks the Wire again for each account preview, copy and fill. Other websites and the standalone web app cannot call this helper.

## CLI

```sh
./dist/kitpass help
./dist/kitpass list
./dist/kitpass add
./dist/kitpass search
./dist/kitpass import /path/to/export.csv
./dist/kitpass backup "$HOME/sample.kitpass"
```

For an empty vault, use `./dist/kitpass init "$HOME/kitpass-recovery.key"`. For a password vault, use `init-password` instead. Use `link` to trust another computer, `rekey KEYFILE` to replace keys, and `help` for shared login commands. Move that file to safe offline storage. Use a new path for each backup or recovery file. Password prompts hide input. The CLI exits after one command. It prints account metadata for list, search and import preview.

Use the ID from `list` with `edit`, `get`, `favorite` or `remove`. Pipe the output of `get` or `generate` to a trusted program. For example, on macOS, `./dist/kitpass generate 32 | pbcopy` copies a new password. Clipboard history and other apps can retain copied values.

## Import and recovery

- Select a Chrome or Bitwarden login CSV up to 8 MiB. Use each column once. Use URL, username and password columns. Title and notes are optional. Kitpass keeps the website origin and discards paths and query parameters.
- Review the preview. Kitpass keeps the first valid row per origin and exact username. It skips identical rows. Choose whether to update changed logins. Check invalid rows and remove the plaintext export after import.
- To trust another device, choose **Use recovery key** or `kitpass link`. To remove existing links, choose **Replace vault keys** or use `kitpass recover NEW_KEYFILE` with your recovery key.
- Restore to an empty account with **Restore backup** or `kitpass restore BACKUP NEW_KEYFILE`. Every restore creates a new device vault. Save its new recovery key somewhere separate from the backup. Link each other device again. Use the recovery key that matches that backup. Password backups use their original password. The CLI also accepts the recovery key for password backups.
- If you lose every trusted device and the recovery key, Kitpass cannot decrypt a device vault. A key alone cannot restore deleted data.

## Kitshn site

The [recipe](kitshn.recipe.ts) serves `dist/web` with personal KV. Use a private site with a `use` grant. Keep public access off. The browser uses the site's Access session. For personal site access from CLI and desktop, set `KITPASS_URL` to the trusted HTTPS origin. Supply `KITPASS_ACCESS_TOKEN` as a Cloudflare Access client ID and secret separated by a colon through a trusted secret provider. Keep it out of commands and configuration files. Map the browser and service identities to the same Kitshn principal.

Build the extension for the same site with `KITPASS_URL=https://kitpass.example.com npm run build`. Reload it in Chrome. No token belongs in the browser build. Live Access, identity links and deployment require separate verification.

Read the [security model and state transitions](docs/security.md) before you test with another site.

## Verification

Set `KITSHN_SOURCE` to the trusted checkout for the integration tests. The [Kitshn source used for the local tests](https://github.com/Yarden-zamir/kitshn/tree/ea64801ed49fdc66adbefcbe279daca7969b579d) includes the Active Site adapter. The tests use temporary directories, synthetic accounts and a fresh browser profile.

```sh
npm run build
npm run check
npm test
npm run test:site
npm run build:desktop
npm run test:bundle  # macOS
npx playwright install chromium
npm run e2e:native  # use npm run e2e for the browser and CLI only
KITPASS_NATIVE=1 KITPASS_CHROME=1 npm run test:card
kitshn try --no-build --check --port 18787
```

See [release checks](docs/release.md) for the test boundaries and deployment steps. The card suite runs the installed Kitshn CLI against a disposable operation server. It simulates policy decisions and uses an isolated test key store. The native suite includes the browser suite and opens a real GPUI window. Set `KITPASS_SHOTS` to an existing temporary directory for test screenshots. The desktop test drives the view actions and checks the result. It does not automate the OS file picker.

[MIT license](LICENSE)
