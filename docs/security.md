# Security model

## Storage and keys

Kitpass stores one versioned JSON value. Personal mode uses `/_kitshn/kv/me/kitpass` under the site's signed-in principal. Dedicated card mode uses `site.kv_get` and `site.kv_set` in the joined CLI and `/_kitshn/kv/kitpass` in browsers. Card mode uses the card-wide key. Give it a separate private site. A viewer can read ciphertext and a writer can replace it. Kitpass never moves a vault between scopes on its own. Kitpass sends a complete encrypted snapshot with each write. It sends Kitshn's CSRF header and a version precondition. A conflict requires a fresh read. A network failure can leave the result of a write unknown. Reopen the vault and verify its contents before you retry.

For site requests, Kitpass checks the signed-in principal and use permission at `/_kitshn/me`. Before a write, it compares the principal, version and entire encrypted record with the previous read. The final site request checks the principal again. Kitshn checks the version atomically. Its API has no atomic principal precondition. A cookie change between the last identity check and the write can still select another personal namespace. Keep each account in a separate profile. Card operations use a fixed card ID and the joined caller.

**Format 2** is the default. A random 256-bit AES-GCM key encrypts compressed login data. A separate 256-bit recovery key wraps that key. Authenticated labels bind both ciphertexts to their purpose and a random vault ID. New device vaults also authenticate the recovery wrapper as additional data for the logins. The `bound` flag identifies those vaults. An earlier device preview can still open in this client. Replace its keys to gain the extra check. The server receives the ID, format flags, wrapped key and encrypted logins. It never receives the device key or recovery code for this operation.

The CLI and desktop share a key in the OS credential store through Bun's experimental secrets API. Browser clients use a non-exportable AES-GCM key in IndexedDB to protect their local copy. The browser link includes the site, principal and random vault ID. Clearing site data removes that link. An older preview profile needs its recovery key to link again. The extension and the site have separate origins. An attacker with code execution in the trusted profile can use its keys. Lock clears the session. It does not remove device trust. A Kitshn passkey policy controls access to Kitshn. It does not require a physical gesture on every use of a local key.

**Format 1** uses the platform Web Crypto implementation. A random 256-bit key protects the login array with AES-256-GCM. Each operation uses a fresh 96-bit nonce, a 128-bit authentication tag and a purpose-specific label. The client compresses UTF-8 JSON with gzip before encryption. The master password derives a key with PBKDF2-HMAC-SHA-256, 600,000 iterations and a random 128-bit salt. That key and a separate random 256-bit recovery key each encrypt the vault key. The recovery key uses Base64 for display.

The encrypted value must fit Kitshn's 256 KiB limit. The uncompressed document must fit 8 MiB. Oversized changes fail before a write. If a vault exceeds this limit, a future format needs an atomic index for multiple encrypted records.

Setup, restore, rekey and password changes stage new keys. The CLI writes a new private key file first. The desktop and browser wait for the user to confirm offline storage before they publish a replacement. A restore decrypts the backup locally, then creates a fresh device vault from its logins. Old device links and the previous recovery key cannot open the new data. A cancelled change leaves the current record intact. If confirmation fails, retain both recovery keys until a fresh read identifies the saved vault.

Rekey and password changes replace the vault key and recovery key. Device enrollment uses the current recovery key and leaves the record unchanged. Previous local key entries can still open matching old snapshots. A failed write after device enrollment can leave an unused local key entry. Retain each backup's original password or key. The server sees ciphertext size, access times and principal metadata. It can delete or replay older snapshots. AES-GCM detects edits to the data it authenticates. It cannot prove that a snapshot is the newest one.

Kitpass saves the theme and mode locally, outside the encrypted vault. Browser clients use the `kitpass.appearance` key in local storage. Desktop uses a plain text file. The preference contains only two identifiers, such as `ink:system`. It stays on the device when you lock the vault.

## Kitshn authority and shared logins

Kitpass follows the [Kitshn design pillars](https://github.com/Yarden-zamir/kitshn/blob/main/docs/v3/pillars.md) and [access model](https://github.com/Yarden-zamir/kitshn/blob/main/docs/v3/architecture.md). The joined Kitshn executable chooses the caller. Kitpass never reads its machine token or upgrades the caller to the machine. The map owns Members, Rooms, card grants, approvals, Pause and expiry.

Sharing sends one selected login to a separate Kitshn secrets store. Kitshn seals that copy under its own authority. Anyone with sufficient existing store access can read it. This includes inherited grants. Use a dedicated restricted store. The preview lists broad readers visible to the caller and checks that the observed audience still matches before the write. Kitpass requires full control without an Ask for the sender so the map includes all readers. Kitshn decides access at each operation. It can change between the map read, secret write and Wire creation. A pending entry comes from the caller's own effective grants when the normal list hides a key. Its presence promises no access. Each read still goes through Kitshn.

An approver must already have access without another Ask. A timed or permanent approval can create an independent Wire. That Wire can outlast or exceed the original grant within the approver’s authority. Kitpass has no server guarantee of an absolute deadline across grants.

| Stage            | Confirmed result                                                | Interruption or refusal                                   |
| ---------------- | --------------------------------------------------------------- | --------------------------------------------------------- |
| Review           | Show the store, recipient, duration, passkey and approver       | Review changes again                                      |
| Store            | One new secret with a random name, without notes                | Check Activity and the key before retry                   |
| Grant            | One direct Wire restricted to that key, with an absolute expiry | Check both the secret and Wire. Their writes are separate |
| Read             | Fetch the selected secret with a new Kitshn call                | Fail closed. Review the Ask or renew the Kitshn session   |
| Expire or revoke | Kitshn drops that specific grant                                | Other Wires can still admit the same Member               |
| Remove copy      | Delete the secret separately after direct Wire removal          | Inspect the store before retry                            |

The extension can use an optional native messaging host on macOS and Linux. The host registers one extension ID and exposes a limited directory and individual Kitpass shared copies. Trust the extension before registration. Any code with that extension's privileges can call the host. The standalone site has no channel to it. Shared credentials never enter the personal login list automatically. Grant expiry cannot recall credentials that a recipient saw, saved or used to sign in.

## Session and write states

| State                        | Open or unlock                          | Edit or import                               | Create or restore                 | Recovery or password change                                  | Lock, timeout or restart |
| ---------------------------- | --------------------------------------- | -------------------------------------------- | --------------------------------- | ------------------------------------------------------------ | ------------------------ |
| Empty                        | Offer setup                             | Refuse                                       | Create only at version zero       | Refuse                                                       | Stay empty               |
| Locked                       | Check Kitshn and device key or password | Require unlock                               | Refuse                            | Check old key or password before replacement                 | Stay locked              |
| Open                         | Refresh on next unlock                  | Validate and write against the saved version | Refuse                            | Link with recovery or replace keys against the saved version | Discard session          |
| Import preview               | Keep current vault                      | Apply the selected changes or cancel         | Refuse                            | Leave preview first                                          | Discard preview          |
| Conflict or uncertain result | Read again                              | Refuse stale writes                          | Never overwrite an existing value | Read again before retry                                      | Discard local changes    |
| Invalid or inaccessible data | Report failure                          | Refuse                                       | Never treat as empty              | A valid recovery key can bypass a damaged password wrapper   | Leave remote data intact |

The CLI ends its session at process exit. The desktop and web app keep active sessions in memory. Device links persist separately. Chrome keeps the vault key in extension-only session storage so the popup can reopen. Kitpass checks the principal and expiry before reuse. Chrome alarms and explicit locks use the same Web Lock as session renewal. A lock clears the key and changes a random session identifier. A late renewal cannot revive the previous session. The idle interval is five minutes. macOS requests a lock on sleep, screen lock and session switch. Chrome listens for a locked idle state. Sleep and timer throttling can delay UI cleanup. Lock before you leave the computer. Each client has its own session. A password change cannot erase data another client already holds.

## Trust boundaries

Trust the endpoint, local programs, browser, extension, dependencies and site publisher. A compromised web build can read a password at unlock. Every client requires a live Kitshn read to open a vault. Active editors and visible metadata can outlive a grant until lock. Personal CLI commands read once at the start and recheck authority on writes. Website password changes and logout on other devices remain separate actions. The CLI takes password input from a hidden prompt or standard input. The native UI sends private JSON over pipes to its companion executable. Clipboard contents, screenshots, swap, crash dumps and a compromised operating system fall outside the protection of this design. JavaScript and Rust allocations do not guarantee prompt memory erasure.

Kitpass supports explicit form access and CSV import. It never inspects browser password databases. Do not use untrusted pages for autofill. A malicious script on an allowed origin can read any field you fill. Inspect the displayed origin and the account before each fill.

Use sample credentials until the [release checks](release.md) include an independent audit and real integration evidence.
