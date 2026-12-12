# Kitpass

Kitpass is a password manager for [Kitshn](https://github.com/Yarden-zamir/kitshn). A native Rust desktop app, a compiled CLI, a web app and a Manifest V3 Chrome extension share one encrypted vault per Kitshn identity.

**Use sample logins only.** This is an early build without an independent security audit. Local preview gives every local caller the same test identity.

## Try it locally

Use Node 24 or newer, npm, Bun 1.4 and the Kitshn v3 CLI. The desktop app also needs Rust and the [GPUI platform prerequisites](https://gpui.rs). On macOS, install Xcode and its Metal toolchain.

```sh
npm ci
npm run build
kitshn check
kitshn try --no-build --port 18787
```

Open [Kitpass](http://127.0.0.1:18787). Create a vault with a unique master password of at least 14 characters. Save the recovery key offline before you close the screen. **Kitshn removes preview data when you stop this command.** Use Security → Encrypted backup first.

For persistent local tests, point `KITSHN_SOURCE` at a trusted Kitshn checkout with its workspace dependencies installed. Use this command in place of `kitshn try`.

```sh
KITSHN_SOURCE=/absolute/path/to/kitshn npm start
```

This mode calls Kitshn's own Active Site router and SQLite adapter. It stores the local database under `~/.kitpass`. Set `KITPASS_DATA` to choose another directory. Keep the server on a trusted computer. It has no Access login. A local process can read, replace or delete the encrypted snapshot.

## Desktop

Leave the site open. In a second terminal, use `npm run desktop`. For an optimized build, run `npm run build:desktop` after `npm run build`, then start `./dist/kitpass-desktop`. Keep the two executables together.

The desktop UI uses Rust and [GPUI](https://gpui.rs) via GPUI Kit. [Discord's CTO identifies GPUI as the framework for its experimental desktop client](https://x.com/svishnevskiy/status/2118081920194203799). [His mobile follow-up describes native mobile views](https://x.com/svishnevskiy/status/2118753826815742254). The posts do not specify a GPUI revision. Kitpass uses the public GPUI snapshot in its Cargo lockfile. The web app and Chrome extension use React.

The desktop app calls the compiled Kitpass executable through private pipes. The CLI, web app and extension share the same TypeScript code for encryption, import, generation, validation and Kitshn requests.

## Chrome

1. Open `chrome://extensions` and enable **Developer mode**.
2. Choose **Load unpacked** and select `dist/extension` in this project.
3. Pin Kitpass or press **Alt+Shift+K**. Unlock your vault. The expand button opens a full tab for import and account management.
4. On a sign-in page, select a matching account and press **Fill**. Check the form before you submit it.
5. To save a password, enter it on the page first. Before you submit, choose **Save from page**. Review the proposed login and select **Save login** or **Update login**.

Kitpass reads a form only on request. It never submits a form or monitors other tabs. It matches the exact scheme, host and port. It requires HTTPS, except on loopback. It supports one visible password field in the top document. It refuses cross-origin or GET form targets, embedded frames and ambiguous password fields. Use copy or manual entry for other layouts. The destination page can read a filled password.

Chrome opens a temporary tab on the Kitshn site to read or write ciphertext under Kitshn's same-origin policy. The extension requests host access for that site. Chrome host patterns cover all ports on a host. Kitpass checks the exact origin in code and uses `activeTab` for the page you select.

## CLI

```sh
./dist/kitpass help
./dist/kitpass list
./dist/kitpass add
./dist/kitpass search
./dist/kitpass import /path/to/export.csv
./dist/kitpass backup "$HOME/sample.kitpass"
```

For an empty vault, use `./dist/kitpass init "$HOME/kitpass-recovery.key"`. Move that file to safe offline storage. Use a new path for each backup or recovery file. Password prompts hide input. The CLI exits after one command. It prints account metadata for list, search and import preview.

Use the ID from `list` with `edit`, `get`, `favorite` or `remove`. Pipe the output of `get` or `generate` to a trusted program. For example, on macOS, `./dist/kitpass generate 32 | pbcopy` copies a new password. Clipboard history and other apps can retain copied values.

## Import and recovery

- Select a Chrome or Bitwarden login CSV under 8 MiB. Use URL, username and password columns. Title and notes are optional. Kitpass keeps the website origin and discards paths and query parameters.
- Review the preview. Kitpass keeps the first valid row per origin and exact username. It skips identical rows. Choose whether to update changed logins. Check invalid rows and remove the plaintext export after import.
- To recover access, use **Recovery key** on the lock screen or `./dist/kitpass recover NEW_KEYFILE`. Supply the old key and choose a new password. A password change also replaces the recovery key. Keep the new one offline.
- To restore a backup, select **Restore backup** on an empty vault or use `./dist/kitpass restore FILE`. Use the password for that backup. The CLI also accepts its recovery key. Old backups retain their original keys.
- If you lose both the password and recovery key, Kitpass cannot decrypt the vault. A key alone cannot restore deleted data.

## Kitshn site

The [recipe](kitshn.recipe.ts) serves `dist/web` with personal KV. Use a private site with a `use` grant. Keep public access off. The browser uses the site's Access session. For the CLI and desktop, set `KITPASS_URL` to the trusted HTTPS origin. Supply `KITPASS_ACCESS_TOKEN` as a Cloudflare Access client ID and secret separated by a colon through a trusted secret provider. Keep it out of commands and configuration files. Map the browser and service identities to the same Kitshn principal.

Build the extension for the same site with `KITPASS_URL=https://kitpass.example.com npm run build`. Reload it in Chrome. No token belongs in the browser build. Live Access, identity links and deployment require separate verification.

Read the [security model and state transitions](docs/security.md) before you test with another site.

## Verification

Set `KITSHN_SOURCE` to the trusted checkout for the integration tests. The [Kitshn source used for the local tests](https://github.com/Yarden-zamir/kitshn/tree/93a93de2aa6d60ef9e7c782c82d03da435a92810) includes the Active Site adapter. The tests use temporary directories, synthetic accounts and a fresh browser profile.

```sh
npm run build
npm run check
npm test
npx playwright install chromium
npm run e2e
npm run e2e:native
kitshn try --no-build --check --port 18787
```

The native suite includes the browser suite and opens a real GPUI window. Set `KITPASS_SHOTS` to an existing temporary directory for test screenshots. The desktop test drives the view actions and checks the result. It does not automate the OS file picker.

[MIT license](LICENSE)
