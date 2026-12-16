import React, { useEffect, useRef, useState } from "react";
import {
  Copy,
  Eye,
  EyeOff,
  FilePenLine,
  KeyRound,
  LockKeyhole,
  MousePointerClick,
  Plus,
  RefreshCw,
  Search,
  TextCursorInput,
  UnlockKeyhole,
  User,
  X,
} from "lucide-react";
import type { Catalog, Entry, Kind } from "./catalog";
import type { Home } from "./home";
import { popup, type Target } from "./browser";
import type { LoginIndex } from "./session";
import { Button } from "./appearance";
import type { LoginSummary } from "./model";
import type { FormTarget } from "./form-field";
import { ContactReview } from "./contact-review";

export type EditItem = {
  action: "add-item" | "update-item" | "delete-item";
  kind: Kind;
  secretKey: string;
  value?: string;
  cardId: string;
  revision: string;
  strong: boolean;
};
type Source = Catalog["requests"][number];
type Facet = "All" | "Logins" | "Secrets" | "Values" | "Access";
export type FinderPosition = { facet: Facet; query: string; cursor?: string };
type Row = {
  id: string;
  title: string;
  sub: string;
  label: string;
  rank: number;
  action: () => void;
  kind: string;
  item?: Entry;
  login?: LoginSummary;
  canFill?: boolean;
};
export const itemId = (card: string, kind: Kind, key: string) =>
  [kind, card, key].join(":");
function ItemEditor({
  destinations,
  entry,
  plain,
  createLogin,
  busy,
  close,
  save,
}: {
  destinations: Catalog["destinations"];
  entry?: Entry;
  plain: boolean;
  createLogin?: () => void;
  busy: boolean;
  close: () => void;
  save: (request: EditItem) => void;
}) {
  const [key, setKey] = useState(entry?.key ?? "");
  const [value, setValue] = useState("");
  const [kind, setKind] = useState<Kind>(
    entry?.kind ?? (plain ? "value" : "secret"),
  );
  const [confirm, setConfirm] = useState(false);
  const [show, setShow] = useState(false);
  const card = destinations.find((d) => !entry || entry.cardId === d.cardId);
  if (!card)
    return (
      <Button tip="Return to the list." onClick={close}>
        Back to items
      </Button>
    );
  function submit(remove: boolean) {
    if (!card) return;
    save({
      action: remove ? "delete-item" : entry ? "update-item" : "add-item",
      secretKey: key.trim(),
      kind,
      cardId: card.cardId,
      revision: card.revision,
      strong: card.protected,
      ...(remove ? {} : { value }),
    });
  }
  return (
    <form
      autoComplete="off"
      className="item-editor"
      onSubmit={(e) => {
        e.preventDefault();
        submit(false);
      }}
    >
      <div className="row">
        <h2>{entry ? "Update item" : "New item"}</h2>
        <Button
          tip="Discard this draft."
          type="button"
          onClick={close}
          disabled={busy}
        >
          Cancel
        </Button>
      </div>
      <fieldset disabled={busy}>
        <strong>
          {card.room} / {card.card}
        </strong>
        <small>Control · {card.audience.join(", ")}</small>
        {entry ? (
          <h2>{key}</h2>
        ) : (
          <>
            <div className="segments" role="group" aria-label="Store as">
              {(["secret", "value"] as const).map((k) => (
                <Button
                  key={k}
                  type="button"
                  aria-pressed={k === kind}
                  tip={
                    k === "secret"
                      ? "Encrypt with Kitshn."
                      : "Save ordinary text for form fields."
                  }
                  onClick={() => {
                    if (k !== kind) {
                      setValue("");
                      setShow(false);
                      setKind(k);
                    }
                  }}
                >
                  {k === "secret" ? "Secret" : "Value"}
                </Button>
              ))}
              {createLogin && (
                <Button
                  type="button"
                  disabled={!!key || !!value}
                  tip="Save an account in your login vault."
                  onClick={createLogin}
                >
                  Login
                </Button>
              )}
            </div>
            <label>
              Key name
              <input
                autoFocus
                required
                spellCheck={false}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder={kind === "value" ? "HOME_CITY" : "API_KEY"}
              />
            </label>
          </>
        )}
        {kind === "value" ? (
          <label>
            Plain value
            <textarea
              required
              rows={3}
              autoFocus={!!entry}
              autoComplete="off"
              spellCheck={false}
              value={value}
              onChange={(e) => {
                setConfirm(false);
                setValue(e.target.value);
              }}
            />
          </label>
        ) : (
          <div>
            <label htmlFor="item-secret">Sealed secret</label>
            <span className="input">
              <input
                id="item-secret"
                required
                autoFocus={!!entry}
                type={show ? "text" : "password"}
                autoComplete="new-password"
                spellCheck={false}
                value={value}
                onChange={(e) => {
                  setConfirm(false);
                  setValue(e.target.value);
                }}
              />
              <Button
                className="icon"
                type="button"
                tip={show ? "Hide content." : "Reveal content."}
                aria-label={show ? "Hide" : "Show"}
                onClick={() => setShow(!show)}
              >
                {show ? <EyeOff /> : <Eye />}
              </Button>
            </span>
          </div>
        )}
        <small>
          {kind === "secret"
            ? "Kitshn encrypts this item. It stays out of form suggestions."
            : "Use this for everyday fields like email or city. Never store a password here."}
        </small>
        {confirm && (
          <p role="alert">Kitshn also deletes this key’s preview override.</p>
        )}
        <div className="row">
          <Button className="primary" tip="Save this item in the linked card.">
            {entry ? "Replace content" : "Save item"}
          </Button>
          {entry && (
            <Button
              type="button"
              className="danger"
              tip="Remove this key and its value."
              onClick={() => (confirm ? submit(true) : setConfirm(true))}
            >
              {confirm ? "Confirm delete" : "Delete"}
            </Button>
          )}
        </div>
      </fieldset>
    </form>
  );
}

// Keep navigation while the browser confirms access. Never keep an item
// action or an editor draft to replay when the Member returns.
export function useFinder() {
  const [facet, setFacet] = useState<Facet>("All");
  const [cursor, setCursor] = useState<string>();
  const [query, search] = useState("");
  function restore(position?: FinderPosition) {
    setFacet(position?.facet ?? "All");
    setCursor(position?.cursor);
    search(position?.query ?? "");
  }
  return { facet, setFacet, cursor, setCursor, query, search, restore };
}

type Props = {
  home?: Home;
  managed?: LoginIndex;
  page?: Target;
  busy: boolean;
  navigation: ReturnType<typeof useFinder>;
  input: React.RefObject<HTMLInputElement | null>;
  refresh: (strong?: boolean, card?: Source, position?: FinderPosition) => void;
  use: (row: Entry | Source, fill: boolean) => void;
  open: (createLogin?: boolean) => void;
  useLogin: (item: LoginSummary, fill: boolean, username?: boolean) => void;
  save: (req: EditItem, done: () => void) => void;
  inspect: (show: (form: FormTarget) => void) => void;
  fill: (
    form: FormTarget,
    choices: Record<string, Entry>,
    close: () => void,
  ) => void;
  feedback: React.ReactNode;
  header: (canExpand: boolean) => React.ReactNode;
  linked: boolean;
  legacy: boolean;
};
export function Finder({
  home,
  managed,
  page,
  busy,
  navigation,
  input,
  refresh,
  use,
  open,
  useLogin,
  save,
  inspect,
  fill,
  feedback,
  header,
  linked,
  legacy,
}: Props) {
  const { facet, setFacet, cursor, setCursor, query, search } = navigation;
  const [editor, setEditor] = useState<{ entry?: Entry }>();
  const [form, setForm] = useState<FormTarget>();
  const [limit, show] = useState(40);
  const selected = useRef<HTMLDivElement>(null);
  const catalog = home?.catalog,
    account = home?.account,
    vault = home?.vaults[0];
  const q = query.toLowerCase().trim(),
    terms = q.split(/\s+/);
  const entries = catalog?.entries ?? [];
  const destinations = catalog?.destinations ?? [];
  const results: Row[] = [];
  function confirmAccess(id?: string) {
    setCursor(id);
    refresh(true, undefined, { query, facet, cursor: id });
  }
  function add(row: Row) {
    const name = row.title.toLowerCase();
    const haystack = [name, row.sub, row.kind, row.label]
      .join(" ")
      .toLowerCase();
    if (!terms.every((term) => haystack.includes(term))) return;
    if (q && name === q) row.rank = -2;
    else if (q && name.startsWith(q)) row.rank = -1;
    results.push(row);
  }
  if (facet === "All" || facet === "Logins") {
    for (const login of managed?.items ?? []) {
      const same = login.origin === page?.origin;
      add({
        id: "login:" + login.id,
        login,
        title: login.name,
        kind: "Login",
        sub: [login.username, login.origin].filter(Boolean).join(" · "),
        label: same ? "Fill" : "Copy password",
        rank: same ? 0 : login.favorite ? 1 : 2,
        action: () => useLogin(login, same),
      });
    }
    if (vault && !managed)
      add({
        id: "vault:" + vault.choice,
        title: vault.name,
        sub: vault.room,
        kind: "Vault",
        rank: 0,
        label: vault.protected ? "Passkey" : "Open vault",
        action: vault.protected
          ? () => confirmAccess("vault:" + vault.choice)
          : open,
      });
  }
  if (facet === "Access" || (facet === "All" && q)) {
    for (const card of catalog?.requests ?? [])
      add({
        id: "card:" + card.cardId + ":" + card.access,
        title: card.card,
        sub: card.room,
        kind: "Card",
        rank: 0,
        label: card.access === "Load names" ? "Load names" : "Copy request",
        action: () => {
          if (card.access === "View only") return use(card, false);
          refresh(account?.strong, card);
        },
      });
  }
  for (const item of entries) {
    const plain = item.kind === "value";
    if (facet !== "All" && facet !== (plain ? "Values" : "Secrets")) continue;
    const label = {
      "View only": "Copy request",
      Ask: "Request & copy",
      Copy: plain ? "Copy value" : "Copy secret",
      Passkey: "Passkey",
      "Passkey + Ask": "Passkey, then ask",
    }[item.access];
    const accessNote = {
      Copy: "",
      Ask: " · Approval needed",
      "View only": " · View only",
      Passkey: " · Passkey",
      "Passkey + Ask": " · Passkey & approval",
    }[item.access];
    add({
      id: itemId(item.cardId, item.kind, item.key),
      item,
      title: item.key,
      kind: plain ? "Value" : "Secret",
      sub: item.room + " / " + item.card + accessNote,
      label,
      rank: item.access === "Copy" ? 2 : 3,
      action: () =>
        item.access.startsWith("Passkey")
          ? confirmAccess(itemId(item.cardId, item.kind, item.key))
          : use(item, false),
      canFill: !!page && plain && item.access === "Copy",
    });
  }
  const onSite = (row: Row) =>
    Number(!!page && row.login?.origin === page.origin);
  results.sort((a, b) => onSite(b) - onSite(a) || a.rank - b.rank);
  // A missing selection leaves Enter inactive until the next choice.
  const index =
    cursor === undefined ? 0 : results.findIndex((row) => row.id === cursor);
  const visible = Math.max(index + 1, limit);
  useEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest" });
  }, [index, facet, query]);
  useEffect(() => {
    if (!editor && !form) input.current?.focus();
  }, [editor, form, input]);
  function reset(value: string) {
    search(value);
    setCursor(undefined);
    show(40);
  }
  function keyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || busy) return;
    if (e.key === "Escape") {
      e.preventDefault();
      reset("");
    }
    if (e.key === "Enter" && results[index]) {
      e.preventDefault();
      const row = results[index];
      if (e.shiftKey) {
        if (row.canFill && row.item) use(row.item, true);
        else if (row.login?.username) useLogin(row.login, false, true);
        return;
      }
      setCursor(row.id);
      row.action();
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const next = Math.min(
        Math.max(0, index + (e.key === "ArrowUp" ? -1 : 1)),
        Math.max(0, results.length - 1),
      );
      if (next >= limit) show(limit + 40);
      setCursor(results[next]?.id);
    }
  }
  const available: Facet[] = ["All"];
  if (vault || managed) available.push("Logins");
  if (catalog) available.push("Secrets");
  if (catalog && !legacy) available.push("Values");
  if (catalog?.requests.length) available.push("Access");
  const secretCount = entries.filter((e) => e.kind === "secret").length;
  const valueCount = entries.filter((e) => e.kind === "value").length;
  const loginCount = managed ? managed.items.length : vault ? 1 : 0;
  const counts: Record<Facet, number> = {
    All: loginCount + entries.length,
    Logins: loginCount,
    Secrets: secretCount,
    Values: valueCount,
    Access: catalog?.requests.length ?? 0,
  };
  useEffect(() => {
    if (!busy && !available.includes(facet)) {
      setFacet("All");
      // A vanished filter must not silently select the first unrelated row.
      setCursor((id) => id ?? "");
    }
  }, [busy, facet, catalog, managed, vault, legacy]);
  const close = () => setEditor(undefined);
  const cancel = () => setForm(undefined);
  const canAddLogin = managed?.owner ?? (vault?.owner && !vault.protected);
  const newLogin = canAddLogin && (facet === "Logins" || !destinations.length);
  const confirm = home?.unlock && facet !== "Access";
  const hidden = !q && facet === "All" && !!catalog?.requests.length;
  const empty = !results.length && !busy;
  return (
    <main className="finder">
      <div className="finder-content">
        {header(!editor && !form)}
        {form ? (
          <>
            <ContactReview
              origin={form.origin}
              fields={form.fields}
              usage={form.usage}
              entries={entries}
              busy={busy}
              cancel={cancel}
              fill={(mapping) => fill(form, mapping, cancel)}
            />
            {feedback}
          </>
        ) : editor ? (
          <>
            <ItemEditor
              entry={editor.entry}
              plain={facet === "Values"}
              createLogin={canAddLogin ? () => open(true) : undefined}
              busy={busy}
              destinations={destinations}
              close={close}
              save={(req) =>
                save(req, () => {
                  close();
                  setFacet(req.kind === "value" ? "Values" : "Secrets");
                  reset(req.action === "delete-item" ? "" : req.secretKey);
                  if (req.action !== "delete-item")
                    setCursor(itemId(req.cardId, req.kind, req.secretKey));
                })
              }
            />
            {feedback}
          </>
        ) : (
          <>
            <div className="row finder-detail">
              <small>
                {account
                  ? [
                      account.name,
                      account.kind,
                      account.zone,
                      account.strong && "Passkey",
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "Checking Kitshn…"}
              </small>
              {managed && (
                <Button
                  type="button"
                  tip="Open saved logins, import and sharing."
                  onClick={() => open()}
                  disabled={busy}
                >
                  Manage logins
                </Button>
              )}
              {(!!destinations.length || newLogin) && (
                <Button
                  className="icon"
                  aria-label={newLogin ? "New login" : "New item"}
                  tip={
                    newLogin
                      ? "Save an account in your login vault."
                      : "Save a new item."
                  }
                  disabled={busy}
                  onClick={() => (newLogin ? open(true) : setEditor({}))}
                >
                  <Plus />
                </Button>
              )}
            </div>
            <div className="input finder-search">
              <Search />
              <input
                type="search"
                autoComplete="off"
                autoFocus
                spellCheck={false}
                aria-label="Search items"
                placeholder="Search items"
                value={query}
                ref={input}
                onKeyDown={keyDown}
                onChange={(e) => reset(e.target.value)}
              />
              {!!query && (
                <Button
                  className="icon"
                  tip="Clear your search."
                  aria-label="Clear search"
                  onClick={() => {
                    reset("");
                    input.current?.focus();
                  }}
                >
                  <X />
                </Button>
              )}
              <Button
                className="icon"
                disabled={busy}
                tip="Refresh Kitshn access."
                aria-label="Refresh items"
                onClick={() => {
                  if (results[index]) setCursor(results[index].id);
                  refresh();
                  input.current?.focus();
                }}
              >
                <RefreshCw />
              </Button>
            </div>
            {available.length > 1 && (
              <div className="facets" role="group" aria-label="Item type">
                {available.map((name) => (
                  <Button
                    key={name}
                    aria-label={name}
                    tip={
                      name === "Access"
                        ? "Request access to key names."
                        : "Show " + name.toLowerCase() + " items."
                    }
                    aria-pressed={facet === name}
                    onClick={() => {
                      setFacet(name);
                      reset("");
                      input.current?.focus();
                    }}
                  >
                    {name}
                    {counts[name] > 0 && (
                      <span className="facet-count" aria-hidden="true">
                        {counts[name]}
                      </span>
                    )}
                  </Button>
                ))}
              </div>
            )}
            {page && (
              <div className="destination">
                <MousePointerClick />
                <span>{page.origin}</span>
                {entries.some(
                  (e) => e.kind === "value" && e.access === "Copy",
                ) && (
                  <Button
                    disabled={busy}
                    tip="Match your plain values to empty contact and address fields."
                    onClick={() => inspect(setForm)}
                  >
                    Review form
                  </Button>
                )}
              </div>
            )}
            {home?.notice && <p role="alert">{home.notice}</p>}
            {legacy && (
              <small>
                To use plain values, allow secrets and values in Kitpass desktop
                and replace the Chrome link.
              </small>
            )}
            {(facet === "Access" ||
              results.some((row) => row.label === "Load names")) && (
              <p>
                {catalog?.requests.some((c) => c.access === "Load names")
                  ? "Load names checks one card. Kitshn includes readable plain values. Kitpass keeps only their names."
                  : "These cards need more access to list key names."}
              </p>
            )}
            {confirm && (results.length > 0 || !busy) && (
              <div
                className={
                  empty ? "empty-state confirm-access" : "confirm-access"
                }
              >
                {empty ? (
                  <>
                    <h2>
                      {q ? "No matches in visible items" : "Passkey needed"}
                    </h2>
                    <p>Confirm with Kitshn to see protected items.</p>
                    <small>
                      Use {account?.email || "the same account"} in both browser
                      prompts.
                    </small>
                  </>
                ) : (
                  <span>
                    <KeyRound />
                    Some items need a passkey.
                  </span>
                )}
                <Button
                  disabled={busy}
                  className={empty ? "primary" : ""}
                  tip="Check your Kitshn session and confirm in the browser if needed."
                  onClick={() => confirmAccess(results[index]?.id ?? cursor)}
                >
                  {popup
                    ? "Open tab to confirm"
                    : empty
                      ? "Confirm with passkey"
                      : "Use passkey"}
                </Button>
              </div>
            )}
            {empty && !confirm && hidden && (
              <div className="empty-state">
                <h2>Item names are hidden</h2>
                <p>Check which cards let you load names or request access.</p>
                <Button
                  className="primary"
                  tip="Show cards with hidden names."
                  onClick={() => {
                    setFacet("Access");
                    reset("");
                    input.current?.focus();
                  }}
                >
                  Open access
                </Button>
              </div>
            )}
            {empty && !confirm && !hidden && !home?.notice && (
              <div className="empty-state">
                <h2>
                  {q
                    ? "No matches"
                    : facet === "Values"
                      ? "No plain values yet"
                      : facet === "Secrets"
                        ? "No secrets yet"
                        : "No items yet"}
                </h2>
                <p>
                  {q
                    ? "Try a website, account, key or card."
                    : facet !== "Logins" && destinations.length
                      ? "Choose New item to save a secret or a plain value."
                      : !vault && !managed
                        ? linked
                          ? "Check your linked vault in Kitpass desktop."
                          : "Check your access in Kitshn. You can add a login vault in Kitpass desktop."
                        : facet === "Values"
                          ? "Save a field like email or city as a plain value."
                          : "Open your vault to save a login."}
                </p>
              </div>
            )}
            <div
              className="finder-results"
              aria-label="Results"
              aria-busy={busy}
            >
              {results.slice(0, visible).map((row, i) => {
                const item = row.item;
                const canEdit =
                  item && destinations.some((d) => d.cardId === item.cardId);
                const Icon =
                  row.kind === "Value"
                    ? TextCursorInput
                    : row.kind === "Secret"
                      ? LockKeyhole
                      : row.kind === "Login"
                        ? KeyRound
                        : UnlockKeyhole;
                return (
                  <div
                    ref={i === index ? selected : undefined}
                    key={row.id}
                    className={"secret-row" + (i === index ? " chosen" : "")}
                  >
                    <Button
                      disabled={busy}
                      className="find-hit"
                      tip={row.label + " · " + row.title}
                      aria-label={
                        row.label + " · " + row.title + " · " + row.sub
                      }
                      onClick={() => {
                        setCursor(row.id);
                        row.action();
                      }}
                    >
                      <span
                        data-tip={row.kind}
                        aria-label={row.kind}
                        className={"token " + row.kind.toLowerCase()}
                      >
                        <Icon />
                      </span>
                      <span className="finding">
                        <strong>{row.title}</strong>
                        <small>{row.sub}</small>
                      </span>
                    </Button>
                    <div className="item-actions">
                      {!popup && row.login?.username && (
                        <Button
                          className="icon quiet"
                          disabled={busy}
                          tip="Copy username (⇧↵)."
                          aria-label={"Copy username · " + row.login.name}
                          onClick={() => useLogin(row.login!, false, true)}
                        >
                          <User />
                        </Button>
                      )}
                      {canEdit && (
                        <Button
                          className="icon"
                          disabled={busy}
                          tip="Replace or delete this item."
                          aria-label={"Edit " + item.key}
                          onClick={() => setEditor({ entry: item })}
                        >
                          <FilePenLine />
                        </Button>
                      )}
                      {item && row.canFill && (
                        <Button
                          disabled={busy}
                          className="primary"
                          tip={
                            "Insert this value into the focused field on " +
                            page!.origin +
                            "."
                          }
                          onClick={() => use(item, true)}
                        >
                          Fill field
                        </Button>
                      )}
                      <Button
                        disabled={busy}
                        aria-label={row.label}
                        className={
                          row.label === "Fill"
                            ? "primary"
                            : row.label.startsWith("Copy ") &&
                                row.label !== "Copy request"
                              ? "icon"
                              : ""
                        }
                        tip={
                          row.label === "Copy request"
                            ? "Copy a request for the card owner. This sends nothing."
                            : row.label + " · " + row.title
                        }
                        onClick={() => {
                          setCursor(row.id);
                          row.action();
                        }}
                      >
                        {row.label.startsWith("Copy ") &&
                        row.label !== "Copy request" ? (
                          <Copy />
                        ) : (
                          row.label
                        )}
                      </Button>
                    </div>
                  </div>
                );
              })}
              {results.length > visible && (
                <Button
                  tip="Show more matches."
                  onClick={() => show(visible + 40)}
                >
                  Show more
                </Button>
              )}
            </div>
            {feedback}
            {!empty && (
              <footer>
                <span role="status">
                  {busy
                    ? "Checking…"
                    : results.length +
                      (results.length === 1 ? " result" : " results")}
                </span>
                <span>
                  {results[index]?.canFill
                    ? "↵ Copy   ⇧↵ Fill field"
                    : results[index]?.login?.username
                      ? "↵ " + results[index].label + "   ⇧↵ Copy user"
                      : results[index]
                        ? "↑ ↓ Choose   ↵ " + results[index].label
                        : results.length > 0 && "↑ ↓ Choose an item"}
                </span>
              </footer>
            )}
          </>
        )}
      </div>
    </main>
  );
}
