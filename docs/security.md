# Security model

## Sign-in and setup

Desktop, Chrome and `kitpass home` use the same discovery code. It reads the current Kitshn map and eligible secret and value names. It skips login payloads and approval requests. A Chrome link limits discovery to the linked vault unless the user also enables cross-card access. The first screen can reveal names to someone at an unlocked computer.

Discovery checks the current person's effective permissions, including inherited Room Wires. When a passkey could reveal more items, Kitpass asks the installed CLI to reuse an existing passkey session. It checks the Member, verifier, external identity, zone, explicit server setting and Pause before fetching a replacement index. It never merges results from different callers. A vault-only Chrome link checks just that vault. A person with ordinary access keeps it when optional proof expires.

The finder may remember that it used a passkey and try that route first on refresh. A fresh Chrome view checks the ordinary caller before using that hint. Kitshn still verifies every call. Explicit `--passkey`, enforced proof, selected-card listing, item reads and mutations never fall back to weaker access. An ordinary item can still use its own ordinary permission. Kitpass refuses personal proof for machine and integration callers.

Some cards grant ordinary access to secret names and passkey access to plain contents. Kitpass can still list names using ordinary access after checking the same Member and both sets of permissions. A listing that might include plain contents waits for **Load names** on the chosen card. If the optional passkey check fails, discovery can show ordinary results and a retry notice. Pause or an identity mismatch stops discovery.

When available, the confirmation prompt shows the person's email from the Member record. Kitpass checks the identity again on return and discards pending actions. A browser confirmation can refresh names. Copy, fill, opening a vault and sending an Ask each require a separate action.

Kitpass asks the installed Kitshn CLI to open the browser only after a sign-in action. The CLI owns the browser URLs, tokens and session files. Kitpass discards login stdout and filters stderr for the passkey comparison code and known errors. It checks the actual Member with `state.read`. A successful browser login can leave a different caller active if the environment supplies a separate identity.

Sign-in can change the Kitshn account for other clients on this computer. Close open vaults first. Chrome clears its session and signals other extension views to lock before sign-in. Cancellation stops the local attempt. It cannot undo a session that Kitshn already saved. A new ordinary Kitshn login can replace an existing passkey session. Check the Member and your Wires after a change.

Desktop offers Rooms with full control and flags groups whose membership Kitshn hides. It excludes the built-in top Room, known public groups and incompatible control Wires. It checks the visible Room, parent and top-level Wires again before creation. Kitshn can hide group members. The server checks access at creation. Kitpass checks effective card grants after creation. A separate choice saves the connection. Creation and verification are separate operations. An interruption or concurrent change can leave an empty card in the Room.

See [sign-in states and actions](journeys.md).

## Kitshn vaults

The default clients trust the signed-in Kitshn caller, the local Kitshn executable and the Kitshn service. Kitshn seals the secrets and can decrypt them. Anyone with sufficient card access can read them through Kitshn. Lock hides local data. It does not revoke Kitshn access or demand a new biometric check. Secure every grant path to the card, including Room grants.

Desktop and Chrome use the CLI to read the current Member and grants. On first open, a full controller reads the vault with `secrets.list` and `secrets.inject`. A title, website, username and password share one encrypted record. The CLI sends only login labels, sites, usernames, IDs and favorites to the list.

A controller’s copy or fill checks the Member, card, grants and displayed account. Kitpass checks preview overrides through `secrets.list` and reads the selected login through `secrets.read`. Kitshn can include readable plain values from the same vault card in the list. The native process discards them. An editor reads the full record and private fields. Writes still compare the vault snapshot before they proceed. A shared recipient reads only the selected login. The clients use private pipes. They never put passwords in command arguments.

Chrome keeps the labels and a hint to recheck passkey access in extension session memory. The hint grants no access. The popup and tab check the latest shared labels before a refresh. An earlier reply cannot replace a newer list. A change of Member, vault scope or owner role discards the old list.

To continue passkey confirmation in a tab, Chrome puts the search, filter, selected row and a Member fingerprint in extension session memory. The URL carries only a random reference. The tab consumes it once within 30 seconds and checks the current Member before restoring the selection. Lock and sign-in clear pending transfers. No draft, item content or action moves with the search.

A login uses `KITPASS_<id>`, with a random 128-bit UUID suffix. Notes and favorites use `KITPASS_PRIVATE_<id>`. Kitpass never includes them in a login Wire. Broad grants still apply to these fields, restore progress and backup keys. Use a dedicated private card. Kitpass checks preview policy at card and key level, including preview overrides. For full controllers, Kitpass requires a dedicated card with only `values_meta`. It rejects offline caching, public access, direct private-key grants and narrow grants to mutate secrets or change card policy. Treat all broad readers and controllers as trusted. A recipient sees only the grants Kitshn discloses to them. The server remains the authority for each read.

| Operation       | Successful result                                               | Refusal or interruption                                                 |
| --------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Connect         | Save the card ID and passkey preference                         | Correct the card selection or renew the session                         |
| Unlock          | Open the current logins or the shared view                      | Keep the vault closed                                                   |
| Save or import  | Validate the snapshot, write changed keys and verify the result | Lock on stale access. Reload and inspect any partial changes            |
| Back up         | Save a random key on the card, verify it and export ciphertext  | A failed local write can leave an unused key                            |
| Restore         | Recover into the original empty vault with fresh IDs            | Reopen and select the same file to resume. A conflict stops the restore |
| Lock or timeout | Discard the open view and drafts                                | The Kitshn session keeps its original lifetime                          |

Kitpass checks the caller, deployment zone, explicit server override, card, passkey preference, broad readers and login values before writes. If two installations share a zone and IDs, use a separate profile and explicit server for each. Kitshn checks each operation separately. It offers no atomic compare-and-swap for secrets. Concurrent writes can overwrite each other. Avoid simultaneous edits. A long import or restore can continue on the server after the screen locks. Reopen and check the result before another attempt. Deletion removes private fields first. If the second operation fails, the login can remain without its note. Check Activity after an uncertain result. Each secret must fit 32,768 characters. The managed vault supports 8 MiB of uncompressed login data.

Backups use the format 2 encryption below. The original card holds the wrapping key under `KITPASS_BACKUP_<id>`. The backup never includes this key. Without the card and matching key the file cannot restore data. During restore, `KITPASS_RESTORE` holds a backup ID and random nonce. These give retries stable new IDs. Kitpass checks all existing records against the backup before it resumes. It removes the marker after verification. If another writer changes the data, inspect the card before further writes. Stop restore removes only the progress marker. It keeps all entries already written. A new restore still requires an empty vault.

## Kitshn items across cards

The finder requests `state.read` and `deploy.context` in parallel. Neither operation returns key contents. It filters the key names by current grants and visible metadata. A direct Wire can name a key even if Kitshn omits the card from the index. The Wire alone cannot prove that the key still exists. Conflicting types stay hidden until Kitshn supplies the actual type. Find cards with hidden names under **Access** or search by card name. Kitpass filters out its own `KITPASS_` keys.

On cards outside the index, `secrets.list` can include readable plain values. The finder can list automatically when the map rules out plain reads. Otherwise, choose **Load names** on that card. The native process discards any content in the response. A concurrent grant change can affect the response between the access check and the list. A refusal for one empty card leaves other cards available.

Copy and fill check the current Member, zone, explicit server setting and grants on the selected card. Kitpass calls `secrets.read` for a secret and `values.read` for a plain value. Kitshn checks the stored type. Kitpass never sends a raw secret to a form. To save, replace or delete generic items, choose a named private card under direct control. Kitpass rechecks the card, grants, key presence and type. A concurrent write can still win. Deletion includes the preview override. Login backup and restore exclude generic items.

| Access at refresh | Browse | Copy or request | Lock or retry |
| --- | --- | --- | --- |
| Direct | Show the key | Read one key | Recheck access before each copy |
| Ask required | Show a visible key | Request one read, or use an existing approval | Repeat after one-time or timed approval. A pending Ask stays in Kitshn |
| View only | Show the visible key or card | Draft an owner request without a read | Refresh after the owner adds a Wire |
| Passkey required | Show the passkey action | Refresh under the passkey session | A failed upgrade keeps the original list. Select the key again after success |
| Expired or revoked | Omit the grant | Reject a stale selection | Reopen and check remaining Wires |
| Paused, disconnected or identity changed | Refuse access or show the new Member on refresh | Reject a stale selection | Discard the old view and reopen |

The login vault picker shows eligible cards by Room and rechecks the selected card, Member, zone and reader names before it saves a connection. It stores the card ID internally.

The map and final operation use separate CLI calls. Kitshn cannot atomically bind them to the same Member. A clipboard error after an approved read can consume one-time access.

Only the default Chrome build supports the finder. The native registration allows access to the linked vault. The optional `--secrets` permission adds single secret reads across cards. The `--items` permission adds plain values and item edits on the linked private card. Neither a configuration upgrade nor an old secret-only link grants the wider permission. Lock clears the view. It does not revoke the extension registration. Chrome uses the system clipboard without automatic expiry. Desktop applies its password clipboard protections to all items. The independent website has no access to this interface.

### Ordinary fields

On macOS, **Link Chrome** compares the files under `~/Library/Application Support/Kitpass/Chrome` with the copy in the app bundle. Kitpass derives the unpacked extension ID from the canonical folder path. It checks the folder again at **Link extension**. Before desktop links, updates or unlinks Chrome, it compares the selected vault and registration with those from the start of setup. If either changed, reopen **Link Chrome**. It never reads a browser profile to find the ID. A matching folder cannot prove that Chrome loaded the current files. Reload the extension after each update. Manual setup trusts the ID you supply. Protect the folder and the app from changes after you link them.

Chrome gets access to the current tab after the user invokes the extension. A field action checks the active tab, top document, visible field and form destination. An isolated script holds a short-lived reference to the selected control. It does not read text from the field. For country and address menus it checks the available labels and codes. It accepts a single choice only when the menu has no selection or an empty placeholder. Exactly one enabled option must match. The extension checks the destination again before insertion. It accepts only plain values that Kitshn can return immediately. Contact suggestions use fixed autocomplete tokens and one named card. The review shows key names. A separate click reads the selected values. A changed field or page can interrupt a fill. Check every field before submission.

A site can disguise a field or read inserted text. Treat the page as a recipient. Never use a plain value for a password, one-time code, payment detail or other secret. Use the separate login action on the exact site for passwords.

## Independent Active Site vaults

Kitpass stores one versioned JSON value. Personal mode uses `/_kitshn/kv/me/kitpass` under the site's signed-in principal. Dedicated card mode uses `site.kv_get` and `site.kv_set` in the joined CLI and `/_kitshn/kv/kitpass` in browsers. Card mode uses the card-wide key. Give it a separate private site. A viewer can read ciphertext and a writer can replace it. Kitpass never moves a vault between scopes on its own. Kitpass sends a complete encrypted snapshot with each write. It sends Kitshn's CSRF header and a version precondition. A conflict requires a fresh read. A network failure can leave the result of a write unknown. Reopen the vault and verify its contents before you retry.

For site requests, Kitpass checks the signed-in principal and use permission at `/_kitshn/me`. Before a write, it compares the principal, version and entire encrypted record with the previous read. The final site request checks the principal again. Kitshn checks the version atomically. Its API has no atomic principal precondition. A cookie change between the last identity check and the write can still select another personal namespace. Keep each account in a separate profile. Card operations use a fixed card ID and the joined caller.

**Format 2** is the default for site vaults. A random 256-bit AES-GCM key encrypts compressed login data. A separate 256-bit recovery key wraps that key. Authenticated labels bind both ciphertexts to their purpose and a random vault ID. New device vaults also authenticate the recovery wrapper as additional data for the logins. The `bound` flag identifies those vaults. An earlier device preview can still open in this client. Replace its keys to gain the extra check. The server receives the ID, format flags, wrapped key and encrypted logins. It never receives the device key or recovery code for this operation.

The CLI and desktop share a key in the OS credential store through Bun's experimental secrets API. Browser clients use a non-exportable AES-GCM key in IndexedDB to protect their local copy. The browser link includes the site, principal and random vault ID. Clearing site data removes that link. An older preview profile needs its recovery key to link again. The extension and the site have separate origins. An attacker with code execution in the trusted profile can use its keys. Lock clears the session. It does not remove device trust. A Kitshn passkey policy controls access to Kitshn. It does not require a physical gesture on every use of a local key.

**Format 1** uses the platform Web Crypto implementation. A random 256-bit key protects the login array with AES-256-GCM. Each operation uses a fresh 96-bit nonce, a 128-bit authentication tag and a purpose-specific label. The client compresses UTF-8 JSON with gzip before encryption. The master password derives a key with PBKDF2-HMAC-SHA-256, 600,000 iterations and a random 128-bit salt. That key and a separate random 256-bit recovery key each encrypt the vault key. The recovery key uses Base64 for display.

The encrypted value must fit Kitshn's 256 KiB limit. The uncompressed document must fit 8 MiB. Oversized changes fail before a write. If a vault exceeds this limit, a future format needs an atomic index for multiple encrypted records.

Setup, restore, rekey and password changes stage new keys. The CLI writes a new private key file first. The desktop and browser wait for the user to confirm offline storage before they publish a replacement. A restore decrypts the backup locally, then creates a fresh device vault from its logins. Old device links and the previous recovery key cannot open the new data. A cancelled change leaves the current record intact. If confirmation fails, retain both recovery keys until a fresh read identifies the saved vault.

Rekey and password changes replace the vault key and recovery key. Device enrollment uses the current recovery key and leaves the record unchanged. Previous local key entries can still open matching old snapshots. A failed write after device enrollment can leave an unused local key entry. Retain each backup's original password or key. The server sees ciphertext size, access times and principal metadata. It can delete or replay older snapshots. AES-GCM detects edits to the data it authenticates. It cannot prove that a snapshot is the newest one.

Kitpass saves the theme and mode locally, outside the encrypted vault. Browser clients use the `kitpass.appearance` key in local storage. Desktop uses a plain text file. The preference contains only two identifiers, such as `ink:system`. It stays on the device when you lock the vault.

## Kitshn authority and shared logins

Kitpass follows the [Kitshn design pillars](https://github.com/Yarden-zamir/kitshn/blob/main/docs/v3/pillars.md) and [access model](https://github.com/Yarden-zamir/kitshn/blob/main/docs/v3/architecture.md). The joined Kitshn executable chooses the caller. Kitpass never reads its machine token or upgrades the caller to the machine. The map owns Members, Rooms, card grants, approvals, Pause and expiry.

A sender and recipient can match a shared login without a password read. If Kitshn hides the title, Kitpass shows the card, any visible approver and a short reference derived from the random login key. The reference only helps identify the login. Kitshn checks access on every read.

Managed sharing grants access to an existing secret and its future edits. Independent site vaults send a separate copy to a Kitshn secrets card. Anyone with sufficient existing store access can read it. This includes inherited grants. Use a dedicated restricted store. The preview lists broad readers visible to the caller and checks that the observed audience still matches before the write. Kitpass requires full control without an Ask for the sender so the map includes all readers. Kitshn decides access at each operation. It can change between the map read, secret write and Wire creation. A pending entry comes from the caller's own effective grants when the normal list hides a key. Its presence promises no access. Each read still goes through Kitshn.

An approver must already have access without another Ask. A timed or permanent approval can create an independent Wire. That Wire can outlast or exceed the original grant within the approver’s authority. Kitpass has no server guarantee of an absolute deadline across grants.

| Stage            | Confirmed result                                                      | Interruption or refusal                                   |
| ---------------- | --------------------------------------------------------------------- | --------------------------------------------------------- |
| Review           | Show the store, recipient, duration, passkey and approver             | Review changes again                                      |
| Store            | Verify the existing login or write a separate site copy without notes | Check Activity and the key before retry                   |
| Grant            | One direct Wire restricted to that key, with an absolute expiry       | Check both the secret and Wire. Their writes are separate |
| Read             | Fetch the selected secret with a new Kitshn call                      | Fail closed. Review the Ask or renew the Kitshn session   |
| Expire or revoke | Kitshn drops that specific grant                                      | Other Wires can still admit the same Member               |
| Remove copy      | Only for independent site copies, after direct Wire removal           | Inspect the store before retry                            |

The default extension requires a native messaging host on macOS or Linux. The manifest binds it to one trusted extension ID, executable path and selected vault. Managed list and read requests require a current vault fingerprint. This detects stale state. It does not authenticate a person. Any code with that extension's privileges can request a new fingerprint, read logins and write to the vault through the current Kitshn session. The host exposes no arbitrary Kitshn operations. The independent extension only uses the host for shared logins. The standalone site has no channel to it. Grant expiry cannot recall credentials that a recipient saw, saved or used to sign in.

## Independent vault states

| State                        | Open or unlock                          | Edit or import                               | Create or restore                 | Recovery or password change                                  | Lock, timeout or restart |
| ---------------------------- | --------------------------------------- | -------------------------------------------- | --------------------------------- | ------------------------------------------------------------ | ------------------------ |
| Empty                        | Offer setup                             | Refuse                                       | Create only at version zero       | Refuse                                                       | Stay empty               |
| Locked                       | Check Kitshn and device key or password | Require unlock                               | Refuse                            | Check old key or password before replacement                 | Stay locked              |
| Open                         | Refresh on next unlock                  | Validate and write against the saved version | Refuse                            | Link with recovery or replace keys against the saved version | Discard session          |
| Import preview               | Keep current vault                      | Apply the selected changes or cancel         | Refuse                            | Leave preview first                                          | Discard preview          |
| Conflict or uncertain result | Read again                              | Refuse stale writes                          | Never overwrite an existing value | Read again before retry                                      | Discard local changes    |
| Invalid or inaccessible data | Report failure                          | Refuse                                       | Never treat as empty              | A valid recovery key can bypass a damaged password wrapper   | Leave remote data intact |

The CLI exits after each command. Desktop and web clients keep open sessions in memory. Device links for independent vaults persist separately.

Chrome session storage holds either the key for an independent site vault or an index of managed login labels, IDs, usernames, sites and favorites. The managed index omits passwords, private notes, generic values and the vault content fingerprint. The extension verifies the current Member and access scope before it uses the index. A delayed open or refresh cannot replace newer login labels. A passive refresh does not extend the idle timer. The five-minute idle interval clears drafts and the open vault. Managed labels can survive idle in extension memory until lock or browser exit. An expired optional proof drops the protected view during passive discovery. A passkey rule still applies to protected actions.

Explicit lock or system lock clears the Chrome session. Chrome serializes lock and renewal through one Web Lock and invalidates late responses. macOS requests a lock on sleep, screen lock and user switch. Chrome listens for device lock. Sleep and timer throttling can delay cleanup. Each client has its own session.

## Trust boundaries

Trust the endpoint, local programs, browser, extension, dependencies and site publisher. A compromised web build can read a password at unlock. Every client requires a live Kitshn read to open a vault. Desktop checks an open managed vault when its window regains focus. Chrome checks when a hidden vault tab becomes visible. These checks skip busy clients. Active editors and visible metadata can outlive a grant until the next check or lock. Personal CLI commands read once at the start and recheck authority on writes. Website password changes and logout on other devices remain separate actions. The CLI takes password input from a hidden prompt or standard input. The native UI sends private JSON over pipes to its companion executable. Clipboard contents, screenshots, swap, crash dumps and a compromised operating system fall outside the protection of this design. JavaScript and Rust allocations do not guarantee prompt memory erasure.

Kitpass supports explicit form access and CSV import. It never inspects browser password databases. Do not use untrusted pages for autofill. A malicious script on an allowed origin can read any field you fill. Inspect the displayed origin and the account before each fill.

Use sample credentials until the [release checks](release.md) include an independent audit and real integration evidence.
