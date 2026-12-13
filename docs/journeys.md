# Check a complete task

Start each check with the state a new user actually has. Use a temporary home, a fresh Chrome profile and disposable data. Keep macOS test windows hidden. Verify the result from another client where possible.

For each task, answer these questions before release.

1. Can someone find the action without the terminal, an internal ID or a preconfigured vault?
2. Which Member, Room, account and permissions does the person see before the action?
3. What happens with no results, a closed popup, a cancelled prompt or an expired session?
4. What changes on the server? What can the user verify after interruption, lock or restart?
5. Can the user retry without duplicate writes, lost edits or another approval?

## Sign-in and setup

| State | Check session | Sign in or renew | Open or change data | Cancel, lock or restart |
| --- | --- | --- | --- | --- |
| Missing Kitshn or server | Show setup guidance | Report missing dependency | Keep closed | Check again |
| No session or expired passkey | Show sign-in options | Start the chosen browser flow | Keep closed | Keep the saved connection |
| Browser open | Wait for result | Suppress repeats in this view | Keep closed | Drop the pipe and discard late replies |
| Passkey challenge | Display only the comparison code | Wait for Kitshn | Keep closed | Remove code and stop the attempt |
| Denied, timed out or unverified | Retry a read | Offer a fresh attempt | Keep closed | No automatic replay |
| Verified | Show actual Member, kind and zone | Invalidate other Chrome views before Chrome login | Check current access first | Keep Kitshn signed in |
| Paused | Show Pause | A login cannot override Pause | Refuse | Recheck on return |
| No vault | Browse authorized secrets | Check Member again | Choose or create by Room | Keep prior connection |
| Empty card request interrupted | Inspect Room before retry | Never replay creation | Reject an existing name | Do not auto-connect |
| Chrome unlinked or stale | Offer link ID | Link in desktop first | Keep closed | Keep cross-card access off by default |
| Independent site | Use site access | Use site browser flow | Keep independent encryption | Discard local session |

## Evidence

| Journey | Test | Check separately |
| --- | --- | --- |
| Start without a session, sign in, cancel and retry | [Login helper](../tests/login.mjs), [hidden desktop](../desktop/tests/visual.rs), [Chrome](../tests/card.mjs) | Browser launch, Cloudflare Access, hardware passkey and real expiry |
| Discover a Room, reject changed access, create one empty card, review, connect | [Card fixture](../tests/card.mjs) | Actual Room inheritance, hidden groups and concurrent creation |
| Link or unlink Chrome, opt in to cross-card secrets, change vault | [Desktop](../desktop/tests/visual.rs), [native messaging](../tests/card.mjs) | Load unpacked and check Chrome policy on a clean Mac |
| Browse, request access and copy after approval | [Card fixture](../tests/card.mjs) | Separate Members, real approval delivery and timed expiry |
| Save, edit, search, import, fill and lock | [Chrome](../tests/card.mjs), [site and device](../tests/flows.mjs) | OS clipboard and system lock notifications |
| Back up, interrupt restore, resume and verify | [Managed](../tests/card.mjs), [independent](../tests/flows.mjs) | Recover a separate test profile |
| Update, reject damaged bundles and retain settings | [Installer](../tests/bundle.mjs) | Distribution signature and notarization |

See [verification commands](../README.md#verification) and [release checks](release.md). Synthetic sign-in proves client behavior. Kitshn owns the session and browser prompts.
