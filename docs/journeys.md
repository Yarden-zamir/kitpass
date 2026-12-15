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
| Active session | Show named items and vaults together | No browser prompt | Read only selected content | Lock clears the list |
| No session | Offer ordinary or passkey sign-in on desktop and in a full Chrome tab | Start only after a click | Passkey sign-in shows protected names in one trip | Keep the saved connection |
| Protected item | Check for a current Kitshn passkey session | Show confirmation only if needed | Require a fresh action after browser approval | Return to discovery |
| All access inherited from a protected Room | Check the person's existing proof once, even when the name index is empty | Show one **Confirm with passkey** action if needed | List authorized names without opening a vault or reading a value | Keep the search and filter on cancellation |
| Ordinary and protected access together | Show usable items and **Use passkey** | Check the same account before switching | Ordinary actions keep ordinary access | Drop expired optional proof and refresh the list |
| Chrome confirmation tab | Check the ordinary caller before using a saved passkey hint | Restore the search, filter and selection only for the same Member | Never sign in from a URL alone | Back verifies the list again. Reload never repeats confirmation. |
| A protected check fails | Keep ordinary items and show a retry notice for a connection failure | Stop on Pause or a changed Member | Never retry a selected operation through weaker access | Refresh checks permissions again |
| A card changes while selected | Keep the selected item by identity | Preserve a missing selection until a new choice | **Load names** selects only a result from that card | Losing a request never selects another item |
| Hidden card names or keys | Show **Item names are hidden** when cards have separate listing actions | Offer **Load names** or **Copy request** in Access | Read names only on explicit selection if Kitshn might include plain content | Leave other cards available |
| Empty or unavailable index | Distinguish a successful empty result from a failed check | Keep failure and retry visible | Offer creation only when applicable | Refresh without starting a login |
| Machine or integration | Show the current Member type | Refuse personal passkey claims | Apply the caller’s Wires | Keep the caller unchanged |
| Locked | Wait for explicit unlock | Keep the Kitshn login | Hide metadata and drafts | Fresh launch checks the current caller |
| Browser open | Wait for result | Suppress repeats in this view | Keep closed | Drop the pipe and discard late replies |
| Passkey challenge | Show the current account if known and the comparison code | Wait for Kitshn | Keep closed | Remove code and stop the attempt |
| Different account | Discard the old list | Ask the user to check the browser profile | Do not replay the action | Start over with the current Member |
| Denied, timed out or unverified | Retry a read | Offer a fresh attempt | Keep closed | No automatic replay |
| Verified | Show actual Member, kind and zone | Invalidate other Chrome views before Chrome login | Check current access first | Keep Kitshn signed in |
| Paused | Show Pause | A login cannot override Pause | Refuse | Recheck on return |
| No vault | Browse authorized secrets and values | Check Member again | Choose or create by Room | Keep prior connection |
| First Room requires proof | Offer Use passkey in the Room picker | Return to Room selection after confirmation | Create only after a separate choice | Never replay creation |
| Empty card request interrupted | Inspect Room before retry | Never replay creation | Reject an existing name | Do not auto-connect |
| Chrome unlinked | Offer the matching Mac folder or manual setup | Require Link extension in desktop | Check the folder and selected vault again | Keep cross-card access off by default |
| Chrome link or vault changed | Show the change | Offer the same verified folder for a new vault | Require Replace link before activation | A stale panel cannot replace, update or unlink a newer choice |
| Chrome setup before sign-in or from a site | Get the target from Link Chrome | Leave unrelated sign-in state intact | Check the actual registration | Keep Try again clear of the error message |
| Chrome already linked | Show the current permission | Reuse the linked extension | Require Update access for a change | Leave the previous access intact |
| Independent site | Use site access | Use site browser flow | Keep independent encryption | Discard local session |

## Everyday actions

| Start | Action | Expected result |
| --- | --- | --- |
| Current Kitshn session | Search by Room and key, then press Enter | Show only named results. Copy one item. |
| Search result selected | Refresh while the result moves or disappears | Keep the same item selected. Disable Enter if the item disappears. |
| Last card in Access | Lose the grant, refresh and press Enter | Leave all results unselected. Wait for a new choice. |
| Concurrent Chrome views | Start a vault open and a refresh, then save a login elsewhere | Keep the latest login labels. Recheck the current account before display. |
| Ordinary vault and a protected value | Confirm access to the value and reopen the Chrome popup | Offer Fill field. Keep the vault on its ordinary session. |
| Shared recipient with protected full control | Confirm the passkey and return to the vault | Drop the shared view. Open under the current role. |
| Hidden names | Open Access | Show a card and a useful action. Never invent a key. |
| A narrow grant with readable plain values | Choose Load names | Read one list and keep only names. Other cards remain available. |
| Optional passkey expired | Reopen the finder | Keep ordinary access. Ask for proof only for a protected item. |
| Login vault open | Copy a login or fill its site | Check grants and preview overrides. Read only the selected login. |
| CLI with multiline input | Add and replace a secret or value | Read back every line, with internal blank lines and spaces intact. |
| Item editor in another filter | Save a value under Secrets | Show the saved key in Values and keep its card selected. |
| New login | Start from a different search or filter and save a new login | Select the saved account. Return the previous query on cancel. |
| Approval-only shared login | Remove a different grant and refresh | Keep the same label and reference without a password read. |
| Value editor | Change types, replace, delete or cancel | Clear the previous draft on a type change. Require a new name for a duplicate. |
| Focused text input | Choose Fill field | Insert only the selected plain value after a destination check. |
| Country or region menu | Select an empty menu and try a matching name or code | Fill only a unique enabled option. Leave an existing selection alone. |
| Contact form | Review fields, change a key and skip one field | Respect home and work labels. Keep choices within one card. Read only selected keys. Never submit. |
| Idle managed editor | Leave a draft for five minutes and open a second view before the idle alarm | Discard the draft. Return to current Kitshn access. |
| Explicit lock or screen lock | Reopen Kitpass | Keep the list hidden until the user returns. |

## Evidence

| Journey | Test | Check separately |
| --- | --- | --- |
| Start without a session, sign in, cancel and retry | [Login helper](../tests/login.mjs), [hidden desktop](../desktop/tests/visual.rs), [Chrome](../tests/card.mjs) | Browser launch, Cloudflare Access, hardware passkey and real expiry |
| Discover a Room, reject changed access, create one empty card, review, connect | [Card fixture](../tests/card.mjs) | Actual Room inheritance, hidden groups and concurrent creation |
| Link or unlink Chrome, opt in to cross-card secrets, change vault | [Desktop](../desktop/tests/visual.rs), [bundle](../tests/bundle.mjs), [native messaging](../tests/card.mjs) | Load unpacked and check Chrome policy on a clean Mac |
| Browse, request access and copy after approval | [Card fixture](../tests/card.mjs) | Separate Members, real approval delivery and timed expiry |
| Search, copy a single login and reuse a session | [Delayed fixture](../tests/everyday.mjs) | Physical devices and real network conditions |
| Verify typed reads, writes, one-time Asks and session expiry | [Kitshn store and rule engine](../tests/kitshn-stores.mjs) | Live sign-in, production grants and remote persistence |
| Fill ordinary fields | [MV3 field tests](../tests/form-field.mjs), [popup](../tests/card.mjs) | Third-party form markup and browser policy |
| Save, edit, search, import, fill and lock | [Chrome](../tests/card.mjs), [site and device](../tests/flows.mjs) | OS clipboard and system lock notifications |
| Back up, interrupt restore, resume and verify | [Managed](../tests/card.mjs), [independent](../tests/flows.mjs) | Recover a separate test profile |
| Update, reject damaged bundles and retain settings | [Installer](../tests/bundle.mjs) | Distribution signature and notarization |

See [verification commands](../README.md#verification) and [release checks](release.md). Synthetic sign-in proves client behavior. Kitshn owns the session and browser prompts.
