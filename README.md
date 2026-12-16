# Kitpass

Kitpass brings [Kitshn](https://github.com/Yarden-zamir/kitshn) logins, secrets and everyday form values into one search on desktop and in Chrome. It also has a native CLI. Kitpass uses your current Kitshn identity. You need no extra password or recovery key for a Kitshn vault.

**Use sample data for now.** Anyone with broad read access to a card can read its passwords. Check inherited Room grants first. Live tests with separate Members and an independent audit remain open. See [release checks](docs/release.md).

## Choose what to save

| Item | Example | What you can do |
| --- | --- | --- |
| Login | A website account | Generate a password, save, search, fill on the exact site or share through a timed Wire |
| Secret | A private key for a service | Copy the selected content or request access through a Kitshn Ask |
| Plain value | A contact email, city or address | Copy it, fill a focused text field or choose fields on a contact form |

A login vault is a private Kitshn card. Kitpass can find existing [secrets and values](#secrets-and-values) without one. Use plain values only for text you intend to share with a page.

## Get started

Install Node 24 or newer, npm, Bun 1.4 and the Kitshn v3 CLI. Desktop also needs Rust and the [GPUI platform prerequisites](https://gpui.rs). On macOS, install Xcode and its Metal toolchain.

```sh
npm ci
npm run build
npm run build:desktop
```

Open `dist/Kitpass.app` on macOS or start `dist/kitpass-desktop` on a computer that has joined Kitshn. **All items** searches the secrets and plain values your Kitshn account can see. Start typing while the list loads. You can use existing items without creating a login vault. In a terminal, use `./dist/kitpass home`.

If Kitshn needs a session, choose **Sign in with a passkey** to include protected items in the same sign-in. For ordinary access, choose **Sign in with Kitshn**. Complete the browser prompt and check the Member, type and zone in Kitpass. A machine or integration identity can take precedence over a personal session. Kitpass never switches to the machine identity on its own.

Kitpass reuses your current Kitshn passkey session. **Passkey** appears beside your account while it is in use.

- **Passkey needed** means Kitshn requires confirmation to check protected items. Select **Confirm with passkey**. In the Chrome popup, select **Open tab to confirm** first so the tab can stay open during sign-in.
- **Some items need a passkey** means you can already use the visible items. Select **Use passkey** when you need the rest.
- **Item names are hidden** means you can see cards whose keys Kitshn did not list. Open **Card access** on desktop or **Access** in Chrome to load names or copy a request for the owner.

Match the codes before approving a passkey prompt. Kitpass returns to your search. Choose the item to copy, fill or send an Ask. In the terminal, run `kitshn login --passkey` only when prompted, then repeat `kitpass home`.

**If the browser says the login belongs to another account**, cancel the attempt in Kitpass. Use the account shown in Kitpass for both Kitshn prompts. Switch the Access account in the browser profile that Kitshn opens, then retry. The browser can show a mismatch while Kitshn still waits for approval. If the browser never opens, check the default browser and `cloudflared`. The CLI fallback is `kitshn login` or `kitshn login --passkey`.

To save logins, open **Login vaults**. Select an existing vault or choose **New vault**. Choose a restricted Room you control. If a Room needs a passkey, select **Use passkey** in the picker. If Kitshn hides group members, verify access in Kitshn first. Review the control Wires, enter a name and select **Create empty vault**. Kitpass creates a card with only `values_meta`, previews off and no offline cache. It leaves Room permissions intact. If creation stops, check the Room before you retry.

Check everyone who can access the vault. Select **Connect & open** to set the default vault, or **Open vault** for the current one. If you change the default, link Chrome again. The CLI can connect to an existing vault.

```sh
./dist/kitpass vaults
./dist/kitpass connect
./dist/kitpass list
./dist/kitpass add
```

Enter the number beside the vault name. Existing scripts can still pass a card ID to `connect`. For a new computer, sign in to Kitshn and select the same card. A recipient with access to a single login uses **Shared logins** or `kitpass shares`.

To require a passkey, enforce it on the Kitshn Wires that grant access. Use `./dist/kitpass connect --passkey` to require a passkey for your local vault connection too. **Lock** clears the Kitpass view and leaves Kitshn signed in. **Unlock Kitpass** can reuse an active session.

After a lock, choose **Unlock Kitpass**. The app waits for this action before it fetches your list again. A fresh app launch or browser session starts discovery again.

The desktop, CLI and Chrome native host share `~/.kitpass/connection.json`. It holds the card ID and passkey preference. Use `KITPASS_CONFIG_DIR` for a separate profile or `KITPASS_VAULT` for a temporary card choice. The CLI calls the installed Kitshn executable under the current caller. It never adds `--as-machine`.

**Upgrade from 0.2.** Existing site connections keep their independent encryption. Use `connect-site SITE_CARD_ID [SHARED_VAULT_ID]` for that setup. The `connect` command now selects a Kitshn secrets card. Kitpass never moves your old data automatically. Keep your old recovery material. See [independent vaults](#independent-vaults).

## Desktop

Quit the app before a rebuild. The build verifies the staged app before replacement. The macOS build uses an ad hoc signature. Keep the standalone executable beside `dist/kitpass`.

On macOS, use the key in the menu bar or **Control+Option+Command+K** to bring Kitpass forward. In the app, use **Command+K** for search, **Command+R** to refresh items, **Command+N** for a new item or login, **Command+S** to save an edit, **Shift+Enter** to copy a login username and **Command+L** to lock. Click a result to select it or double-click to run its main action. Quick actions leave an open draft in place. The macOS app locks on screen lock, sleep and user switch. It marks its clipboard writes as sensitive and clears them after 30 seconds or on lock if the clipboard still holds that copy.

The desktop UI uses Rust and [GPUI](https://gpui.rs) via GPUI Kit. [Discord's CTO identifies GPUI as the framework for its experimental desktop client](https://x.com/svishnevskiy/status/2118081920194203799). [His mobile follow-up describes native mobile views](https://x.com/svishnevskiy/status/2118753826815742254). The posts do not specify a GPUI revision. Kitpass uses the public GPUI snapshot in its Cargo lockfile. The web app and Chrome extension use React.

The desktop app calls the compiled Kitpass executable through private pipes. The CLI, web app and extension share the same TypeScript code for encryption, import, generation, validation and Kitshn requests.

## Appearance

Kitpass starts with **Ink**, a neo-brutalist theme with hard shadows, bold outlines and a dotted background. **Pine** uses green, rounded corners and a plain background. Both follow the system by default. Choose **Light** or **Dark** to override it.

Use **Appearance** in the desktop sidebar. On the web and in Chrome, select the palette icon beside **Kitpass**. You can change the theme while the vault is locked.

Each client remembers its own choice. The Chrome popup and full tab share one preference. The web app stores it per origin. Desktop stores it in `~/.kitpass/appearance` or `$KITPASS_CONFIG_DIR/appearance`.

To add a palette, copy an entry in [themes.json](themes.json), give it a new ID and label, and set both sets of colors. Rebuild the clients and run `npm test` to check contrast. Kitpass bundles [Bricolage Grotesque](static/fonts/BricolageGrotesque-OFL.txt) and [JetBrains Mono](static/fonts/JetBrainsMono-OFL.txt) under the SIL Open Font License.

## Secrets and values

Start in **All items**. Type part of a key, Room, website or account. Use ↑ and ↓ to choose a result. Press Enter for the action on that row. Open your login vault once to include its accounts. Kitpass keeps cards with hidden keys in **Access**.

- **Copy** reads one item through Kitshn.
- **Request & copy** starts an Ask. After approval, repeat the action. Refresh never spends a one-time approval.
- **Copy request** drafts a message to a card owner. Send it yourself. Only a Wire with an approver can start an Ask.
- **Use passkey** checks for an active passkey session. If Kitshn asks you to sign in, finish that step and select the item again.
- **Load names** lists one card when Kitshn omits it from the normal index. Kitshn can include readable plain values in this response. Kitpass discards their contents.

Use **New item** to save a secret or value on a private card you control. With your login vault open, choose **Login** on a blank item to save a website account. Check the Room and audience. Use key names such as `EMAIL`, `HOME_CITY` or `POSTAL_CODE`. Choose **Edit** to replace the content or delete the item. Kitshn removes any preview override with the key. Avoid edits from two clients at once.

```sh
kitpass home
kitpass values
kitpass secrets
kitpass access
kitpass access "Room / Card"
kitpass add-item value
kitpass update-item "Room / Card" HOME_CITY
kitpass wire-request "Room / Card" KEY
kitpass value "Room / Card" HOME_CITY | trusted-consumer
kitpass secret "Room / Card" KEY | trusted-consumer
```

Replace `trusted-consumer` with a program that accepts standard input. Kitpass refuses to print content to a terminal. A pending Ask goes to standard error. A protected read tries your active Kitshn passkey session first. Use `--passkey` to require that session.

If you found a key through **Load names**, append its type to the request, for example `kitpass wire-request "Room / Card" HOME_CITY value`. This avoids another read of the card’s plain values.

The interactive CLI takes one line per prompt. For a multiline plain value, use desktop or Chrome. You can also pipe a multiline secret or value to `add-item` or `update-item`. Kitpass joins the lines with LF and treats the final newline as the end of the input.

## Chrome

1. In Kitpass desktop, select **Link Chrome**.
2. Open `chrome://extensions` and enable **Developer mode**. Choose **Load unpacked** or **Reload** for an existing copy.
3. On a Mac with **Copy folder path**, use that button. In the folder picker, press **Shift+Command+G** and paste the path. For a local build, select `dist/extension`.
4. If desktop asks for an ID, open the extension and select **Need a link ID?** then **Copy link ID**. Paste it in desktop. Choose **Use another folder** first if you loaded a different copy.
5. To browse other cards and fill ordinary fields, select **Allow secrets and values**. Choose **Link extension** or **Replace link**.
6. Return to Chrome and select **Try again**. Pin the extension or press **Alt+Shift+K**.

The default link covers only the selected vault. Kitpass registers the native host for Google Chrome and any installed Chrome Canary, Chrome Beta, Chrome Dev, Chromium, Brave, Arc, Edge, Vivaldi or Opera profile on the same user account, and **Unlink Chrome** removes all of them. The optional permission lets the extension read individual secrets and values across cards. It also lets you edit items on the linked private card. Existing secret-only links keep their previous scope. To change a current link, open **Link Chrome**, select **Allow secrets and values**, then select **Update access**. Select **Unlink Chrome** to remove the registration or link a different extension. The CLI equivalents are `kitpass chrome EXTENSION_ID`, `--secrets` for secret reads and `--items` for both types.

### Fill and save

- **Use a login.** Open your vault once. Choose **Fill** beside the matching account. The popup puts exact site matches first.
- **Save a login.** In the login manager, choose **Save from page** before you submit. Check the site and account, then save or update.
- **Fill one field.** Focus a text, email, phone, URL, search or address field. Open Kitpass, find a plain value and choose **Fill field**. Shift+Enter also fills the selected value. For a country or region menu, choose a value that matches one option by name or code.
- **Fill contact details.** Choose **Review form**. Select one source card. Check the destination and each field, then skip or change any suggestions. Choose **Fill** to insert the selected values. A work email field suggests `WORK_EMAIL`, and a home email field suggests `HOME_EMAIL`.
- **Import or back up.** Expand Kitpass into a tab. Open the vault or select **Manage logins**.

Kitpass accesses a form only on request. It never submits the form. A page can read any value you insert. Check the displayed site before you fill. The extension uses the top document on HTTPS or local loopback. Login fill needs one visible password field and a same-origin POST form. It skips new-password fields. Contact suggestions use 28 HTML autocomplete labels for names, addresses, organizations, email and phone numbers. Kitpass skips duplicate and nonempty fields in **Review form**. It skips menus with an existing selection. If a name or code matches several options, Kitpass leaves the menu unchanged. If several forms appear, focus one first. Use **Fill field** for other ordinary text inputs. Raw secrets stay out of form suggestions.

If your Kitshn login expired, choose **Open tab to sign in**. Return to that tab and verify your account. Keep the executable in place. Link Chrome again after a card, executable path or extension ID change. The default build requests no permanent website access. Use desktop or CLI for replies over Chrome’s 1 MiB limit.

## Shared logins and timed Wires

To share, use a Member with full control of a dedicated Kitshn vault card. Configure the card with `values_meta.allowInPreviews` set to false, no workload, no offline cache and restricted Room access. Review existing readers first. A full controller or a Member with broad secret access can already read new keys there.

1. In the desktop app, select **Share** beside a saved login. Choose a Member, duration, optional approver and optional passkey requirement.
2. Review the Room, card and existing access. Confirm **Share this login**. The Wire grants access to the saved login and future edits. Kitpass stores notes and favorites separately. A single-login Wire excludes them.
3. Under **Shared logins**, refresh access to see direct Wires, expiry and requests. **Review in Kitshn** opens the Ask for the exact effects and any approval options. Kitpass shows configured key expiry. On separate sharing cards in independent mode it also supports configured test and rotation Actions.
4. **Revoke** removes one direct Wire. Other Wires can still grant access. Expiry and revocation never erase a copy someone saved. Rotate the website password when necessary.

**The timer ends only the Wire you create.** An approver needs direct read access to the secret without another approval. Kitshn can let that approver create a broader or longer grant. For one-time access, select a one-shot approval in Kitshn and inspect the resulting Wires.

If Kitshn hides the account name, match the share reference with the sender. The reference stays the same when another grant expires. It grants no access.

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

Set `KITSHN_SOURCE` to the trusted checkout for the integration tests. The [Kitshn source used for the local tests](https://github.com/Yarden-zamir/kitshn/tree/e5c5a14bc2d40590d769777773d6a4228fb8933d) includes the Active Site adapter. The tests use temporary directories, synthetic accounts and a fresh browser profile.

```sh
npm run build
npm run check
npm test
npm run test:login
npm run test:everyday
npx playwright install chromium
npm run test:fields
npm run test:stores
npm run test:site
npm run build:desktop
KITPASS_CHROME=1 npm run test:bundle  # macOS
npm run e2e:native  # use npm run e2e for the browser and CLI only
KITPASS_NATIVE=1 KITPASS_CHROME=1 npm run test:managed
KITPASS_NATIVE=1 KITPASS_CHROME=1 npm run test:card
kitshn try --no-build --check --port 18787
```

See [user journeys](docs/journeys.md) and [release checks](docs/release.md) for the test boundaries and deployment steps. The store suite builds the Kitshn CLI and uses its session checks, store and permission rules with disposable identities and SQLite. The card suite runs the installed Kitshn CLI against a disposable operation server. It simulates policy decisions and uses an isolated test key store. The native suite includes the browser suite. On macOS it renders GPUI in a hidden window and skips app activation, the menu bar item and the global shortcut. Each test step checks that the window stays hidden and inactive. Set `KITPASS_SHOTS` to an existing temporary directory for test screenshots. The desktop test drives the view actions and checks the result. It does not automate the OS file picker.

[MIT license](LICENSE)
