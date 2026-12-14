# Security model

## Sign-in and setup

Desktop, Chrome and `kitpass home` use the same discovery code. It reads the current Kitshn map and eligible secret names. It skips login payloads and approval requests. A Chrome link limits discovery to the linked vault unless the user also enables cross-card secrets. The first screen can reveal names to someone at an unlocked computer.

A protected action checks for an existing passkey session first. Kitpass rejects a non-person Member on this path. When available, the prompt shows the current person's email from the Member record. Kitpass binds the return to the Member, verifier, external identity, zone and explicit server setting. It discards pending actions on account changes.

Kitpass asks the installed Kitshn CLI to open the browser only after a sign-in action. The CLI owns the browser URLs, tokens and session files. Kitpass discards login stdout and filters stderr for the passkey comparison code and known errors. It checks the actual Member with `state.read`. A successful browser login can leave a different caller active if the environment supplies a separate identity.

Sign-in can change the Kitshn account for other clients on this computer. Close open vaults first. Chrome clears its session and signals other extension views to lock before sign-in. Cancellation stops the local attempt. It cannot undo a session that Kitshn already saved. A new ordinary Kitshn login can replace an existing passkey session. Check the Member and your Wires after a change.

Desktop offers Rooms with full control and flags groups whose membership Kitshn hides. It excludes the built-in top Room, known public groups and incompatible control Wires. It checks the visible Room, parent and top-level Wires again before creation. Kitshn can hide group members. The server checks access at creation. Kitpass checks effective card grants after creation. A separate choice saves the connection. Creation and verification are separate operations. An interruption or concurrent change can leave an empty card in the Room.

See [sign-in states and actions](journeys.md).

## Kitshn vaults

The default clients trust the signed-in Kitshn caller, the local Kitshn executable and the Kitshn service. Kitshn seals the secrets and can decrypt them. Anyone with sufficient card access can read them through Kitshn. Lock hides local data. It does not revoke Kitshn access or demand a new biometric check. Secure every grant path to the card, including Room grants.

The CLI uses `state.read` for discovery and grant checks. Full controllers use `secrets.list` and `secrets.inject` with explicit keys. After you open a vault, a snapshot reads all Kitpass login values into the CLI process. Titles, sites and passwords share an encrypted record. The home screen lists vault names until you open one. The list sent to Chrome or desktop omits passwords. Each password request checks a fresh snapshot. A Member with a per-key Wire gets a shared directory and uses `secrets.read` for a selected login. Kitpass sends values over private pipes and never places passwords in command arguments.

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

## Kitshn secrets across cards

Opening Secrets uses `state.read` and `deploy.context`. Neither operation reads secret values into Kitpass. The second operation can name more keys than the map shows. Kitpass only displays a name with a list grant, a direct read grant, visible key metadata or an explicit per-key Wire. A Wire can name a key even if the deployment index omits the card. A Wire alone cannot prove that the key still exists. A card with hidden names can appear without a key. A plain value never qualifies for a secret read.

A card with a narrow Wire can fall outside the deployment index. Kitpass falls back to `secrets.list` for a direct list or wildcard read grant only when the current grants exclude all plain-value reads. It keeps encrypted key names only. If the same Member can also read plain values and the card stays outside the index, Kitpass can miss keys. An exact read Wire still supplies the key name. Kitpass skips known empty approver groups. Kitshn decides when group membership is hidden.

| Access at refresh | Browse | Copy or request | Lock or retry |
| --- | --- | --- | --- |
| Direct | Show the key | Read one key | Recheck access before each copy |
| Ask required | Show a visible key | Request one read, or use an existing approval | Repeat after one-time or timed approval. A pending Ask stays in Kitshn |
| View only | Show the visible key or card | Draft an owner request without a read | Refresh after the owner adds a Wire |
| Passkey required | Show the passkey action | Refresh under the passkey session | A failed upgrade keeps the original list. Select the key again after success |
| Expired or revoked | Omit the grant | Reject a stale selection | Reopen and check remaining Wires |
| Paused, disconnected or identity changed | Refuse access or show the new Member on refresh | Reject a stale selection | Discard the old view and reopen |

The login vault picker shows eligible cards by Room and rechecks the selected card, Member, zone and reader names before it saves a connection. It stores the card ID internally.

The native clients recheck the Member, zone, explicit server override, passkey route and visible list before each action. Kitshn checks the final read. The calls are separate. A concurrent account change between calls has no atomic identity check. A clipboard failure after an approved read can consume a one-shot approval.

Only the default Chrome build supports this view. The native host requires explicit `--secrets` registration. The extension is trusted to read individual secrets across cards with that permission. Lock clears the UI. It does not revoke that permission or end the Kitshn session. Chrome uses the system clipboard without automatic expiry. The desktop uses the same clipboard protections as saved logins. The web app has no access to this interface.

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

The CLI ends its session at process exit. The desktop and web app keep active sessions in memory. Device links persist separately. Chrome keeps a discovery marker, a scope fingerprint for a managed vault or the key for a site vault in extension-only session storage. Kitpass checks the principal and expiry before reuse. Chrome alarms and explicit locks use the same Web Lock as session renewal. A lock clears the key and changes a random session identifier. A late renewal cannot revive the previous session. The idle interval is five minutes. macOS requests a lock on sleep, screen lock and session switch. Chrome listens for a locked idle state. Sleep and timer throttling can delay UI cleanup. Lock before you leave the computer. Each client has its own session. A password change cannot erase data another client already holds.

## Trust boundaries

Trust the endpoint, local programs, browser, extension, dependencies and site publisher. A compromised web build can read a password at unlock. Every client requires a live Kitshn read to open a vault. Desktop checks an open managed vault when its window regains focus. Chrome checks when a hidden vault tab becomes visible. These checks skip busy clients. Active editors and visible metadata can outlive a grant until the next check or lock. Personal CLI commands read once at the start and recheck authority on writes. Website password changes and logout on other devices remain separate actions. The CLI takes password input from a hidden prompt or standard input. The native UI sends private JSON over pipes to its companion executable. Clipboard contents, screenshots, swap, crash dumps and a compromised operating system fall outside the protection of this design. JavaScript and Rust allocations do not guarantee prompt memory erasure.

Kitpass supports explicit form access and CSV import. It never inspects browser password databases. Do not use untrusted pages for autofill. A malicious script on an allowed origin can read any field you fill. Inspect the displayed origin and the account before each fill.

Use sample credentials until the [release checks](release.md) include an independent audit and real integration evidence.
