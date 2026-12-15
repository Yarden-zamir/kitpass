# Kitpass 0.7.1 release checks

**Use sample logins only.** Independent source reviews covered the site and managed designs. The managed review found gaps in desktop and Chrome lock behavior, large backups, restore retries and preview overrides. A second design review found additional problems with one-time approvals, access checks and partial writes. Local tests cover a single approved read, missing fingerprints, deployment changes, preview and capability restrictions, interrupted saves, oversized Chrome backups and restore cancellation. Live policy checks and an independent audit remain open.

## Local evidence

Check the [user journeys](journeys.md) from a fresh installation and after session expiry. Use the [verification commands](../README.md#verification) on a disposable profile. The browser suite needs a trusted Kitshn checkout. The card suite needs the installed Kitshn executable.

| Boundary          | What the tests check                                                                                                                                        | What remains                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Sign-in and setup | Inherited Room grants, ordinary and protected items, silent reuse, expiry, simulated browser confirmation, cancellation, changed Member, persistent lock, protected Room selection, empty vault creation and Chrome linking | Personal browser and hardware passkey, server permissions and Chrome policy |
| Secrets and values | Named items, isolated card errors, direct reads, Ask retry, private-card edits, passkey routes, Chrome opt-in and stale callers | Real approval delivery and cross-Member access changes |
| Everyday use | One login read per copy, parallel discovery, text fields, address menus, React forms, changed destinations, concurrent Chrome views and idle drafts | Timing on remote installations and third-party form behavior |
| Kitshn vaults     | Discovery, normal and passkey routes, per-key preview checks, session loss, real Chrome toolbar action, Wire updates, large backups and interrupted restore | Real passkey enrollment and independent server enforcement                                     |
| Vault and backups | Wrong keys, edited ciphertext, malformed data, version conflicts, fresh keys on restore, old links rejected                                                 | External cryptography review and a restore drill on a second physical device                   |
| Site identity     | Real Active Site router and SQLite, anonymous and view restrictions, Pause, CSRF, account switch before a save                                              | Live Access identity mapping and an atomic principal check on personal writes                  |
| Chrome            | Actual MV3 popup and full tab in Chromium, form refusals, CSV confirmation, download and restore, competing lock and renewal                                | Signed extension updates, real profile and machine lock events                                 |
| Kitshn cards      | Installed CLI and Chrome native messaging against simulated operations, shared account references, timed Wires, expiry, Ask and passkey routes, partial writes                         | Enforcement by a private test deployment with separate Members                                 |
| macOS             | Hidden GPUI window and focus checks, private pasteboard, signed local package, bundled CLI and version checks                                                                       | Keychain prompts, sleep, user switch, shortcut conflicts, file picker and distribution signing |

## Local update checks

Quit Kitpass. Build the CLI and app from the same trusted checkout. Run `KITPASS_CHROME=1 npm run test:bundle` on macOS. Chromium uses a disposable home and the native registration from the packaged app. The test checks the folder ID, permission scope, changed files, vault changes and unlink.

The build stages an app under `dist`. It checks the ad hoc signature, identifier, icon, version, build number and executable names. It checks the CLI protocol with a temporary home. It keeps the previous bundle until the replacement passes inspection. A failed final inspection restores the previous bundle. An interrupted process can leave a staging directory with `Previous.app`. Inspect both bundles before recovery. The tests use disposable copies for an upgrade, a rebuild, a changed icon, a wrong identifier and a downgrade.

The build uses ad hoc signatures for local integrity. Anyone can produce one. The script executes locally built binaries. Never use it to approve a downloaded app. Kitpass has no network updater.

## Before distribution

1. Audit the final code and dependencies. Review browser key storage, native messaging permissions, recovery and account transitions. Resolve the personal namespace race with Kitshn or exclude that mode from release.
2. Use a separate authorized Kitshn test installation. Create a dedicated vault card with previews and offline caching off. Keep the optional site private. Confirm the exact audience, Room inheritance, passkey policy and Pause behavior. Match the site and extension build settings.
3. Build the [site recipe](../kitshn.recipe.ts) from a clean checkout. Run `kitshn check` and `kitshn try --no-build --check --port 18787` after the build. Verify only the web assets enter the site. Keep credentials out of build inputs.
4. Test separate non-admin controller, recipient and approver accounts. Include hidden group members, inherited Room Wires and grants with several operations. Check visibility before approval, one-shot access, independent grants, expiry, revocation and rotation. Verify Activity after an interrupted share. Verify that a removed Member cannot read again.
5. Test Keychain access and changes in signing identity on a disposable Mac account. Restore a managed backup on the original card. Verify a second restore creates new login IDs. Test the independent site backup in a second profile. Verify the old key fails, then link with the new key.
6. Sign the nested CLI and desktop app with the intended Developer ID. Review entitlements and hardened runtime compatibility. Notarize and staple the app. Check Gatekeeper on a clean Mac. Require a pinned publisher identity and authenticated version metadata before any automatic update.
7. Test a stable Chrome extension ID and native host registration across updates. Recheck the exact site origin and every permission. Keep the previous build and its matching encrypted backup for rollback.

Get explicit authorization for deployment, store publication or distribution. Never use a local preview as a production endpoint.
