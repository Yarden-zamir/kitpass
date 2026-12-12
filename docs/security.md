# Security model

## Storage and keys

Kitpass stores a versioned JSON value at `/_kitshn/kv/me/kitpass`. The client's Kitshn principal determines the personal namespace. Kitpass sends a complete encrypted snapshot with each write. It sends Kitshn's CSRF header and a version precondition. A conflict requires a fresh read. A network failure can leave the result of a write unknown. Reopen the vault and verify its contents before you retry.

Format 1 uses the platform Web Crypto implementation. A random 256-bit key protects the login array with AES-256-GCM. Each operation uses a fresh 96-bit nonce, a 128-bit authentication tag and a purpose-specific label. The client compresses UTF-8 JSON with gzip before encryption. The master password derives a key with PBKDF2-HMAC-SHA-256, 600,000 iterations and a random 128-bit salt. That key and a separate random 256-bit recovery key each encrypt the vault key. The recovery key uses Base64 for display.

The encrypted value must fit Kitshn's 256 KiB limit. The uncompressed document must fit 8 MiB. Oversized changes fail before a write. If a vault exceeds this limit, a future format needs an atomic index for multiple encrypted records.

Every password change or recovery produces a new vault key, salt and recovery key. Retain each backup's original password or key. The server sees ciphertext size, access times and principal metadata. It can delete or replay older snapshots. AES-GCM detects edits to the data it authenticates. It cannot prove that a snapshot is the newest one.

## Session and write states

| State                        | Open or unlock                        | Edit or import                               | Create or restore                 | Recovery or password change                                | Lock, timeout or restart |
| ---------------------------- | ------------------------------------- | -------------------------------------------- | --------------------------------- | ---------------------------------------------------------- | ------------------------ |
| Empty                        | Offer setup                           | Refuse                                       | Create only at version zero       | Refuse                                                     | Stay empty               |
| Locked                       | Check password and authenticated data | Require unlock                               | Refuse                            | Check old key or password before replacement               | Stay locked              |
| Open                         | Refresh on next unlock                | Validate and write against the saved version | Refuse                            | Replace keys against the saved version                     | Discard session          |
| Import preview               | Keep current vault                    | Apply the selected changes or cancel         | Refuse                            | Leave preview first                                        | Discard preview          |
| Conflict or uncertain result | Read again                            | Refuse stale writes                          | Never overwrite an existing value | Read again before retry                                    | Discard local changes    |
| Invalid or inaccessible data | Report failure                        | Refuse                                       | Never treat as empty              | A valid recovery key can bypass a damaged password wrapper | Leave remote data intact |

The CLI ends its session at process exit. The desktop and web app keep secrets in memory. Chrome keeps the vault key in extension-only session storage so the popup can reopen. Kitpass checks the expiry before reuse and sets an alarm to remove the key. The idle interval is five minutes. Sleep and timer throttling can delay UI cleanup. Lock before you leave the computer. Each client has its own session. A password change cannot erase data another client already holds.

## Trust boundaries

Trust the endpoint, local programs, browser, extension, dependencies and site publisher. A compromised web build can read a password at unlock. The CLI takes password input from a hidden prompt or standard input. The native UI sends private JSON over pipes to its companion executable. Clipboard contents, screenshots, swap, crash dumps and a compromised operating system fall outside the protection of this design. JavaScript and Rust allocations do not guarantee prompt memory erasure.

Kitpass supports explicit form access and CSV import. It never inspects browser password databases. Do not use untrusted pages for autofill. A malicious script on an allowed origin can read any field you fill. Inspect the displayed origin and the account before each fill.

Use test credentials until an independent security review covers the cryptographic format, browser integration and Kitshn access configuration.
