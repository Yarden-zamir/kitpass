import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileUp,
  KeyRound,
  Lock,
  Plus,
  Search,
  ShieldCheck,
  Shuffle,
  Star,
  Trash2,
  Unlock,
  Expand,
  MousePointerClick,
  ChevronLeft,
  RefreshCw,
  Check,
} from "lucide-react";
import {
  fileLimit,
  check,
  generate,
  login,
  merge,
  message,
  preview,
  search,
  type Login,
  type Plan,
} from "./model";
import {
  create,
  save,
  unlock,
  backup,
  type Vault,
  type Envelope,
} from "./vault";
import {
  access,
  extension,
  popup,
  remember,
  resume,
  server,
  sync,
  target,
  timeout,
  type Target,
} from "./browser";
import type { RecordVersion } from "./kitshn";

const brand = (
  <div className="brand">
    <img width="35" height="35" src="icon.png" alt="" />
    Kitpass
  </div>
);
const locks = new BroadcastChannel("kitpass-lock");
function lock() {
  document.body.replaceChildren();
  locks.postMessage("lock");
  if (extension)
    void chrome.storage.session
      .remove("session")
      .finally(() => location.reload());
  else location.reload();
}
function copy(value: string) {
  return navigator.clipboard.writeText(value);
}
function download(box: Envelope) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(box)], { type: "application/octet-stream" }),
  );
  a.download = "vault-" + new Date().toISOString().slice(0, 10) + ".kitpass";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
type Mode =
  "vault" | "favorites" | "edit" | "import" | "security" | "generator";
type Gate = "unlock" | "create" | "recover" | "restore" | "rotate";
function Password({
  label,
  value,
  onChange,
  autoFocus = false,
}: {
  label: string;
  value: string;
  onChange: (s: string) => void;
  autoFocus?: boolean;
}) {
  const [show, set] = useState(false);
  return (
    <label>
      {label}
      <span className="input">
        <input
          autoFocus={autoFocus}
          required
          type={show ? "text" : "password"}
          autoComplete="new-password"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          className="icon"
          title={show ? "Hide" : "Show"}
          onClick={() => set(!show)}
        >
          {show ? <EyeOff /> : <Eye />}
        </button>
      </span>
    </label>
  );
}
function GateForm({
  mode,
  change,
  submit,
}: {
  mode: Gate;
  change: (gate: Gate) => void;
  submit: (pass: string, secret: string, confirm: string, file?: File) => void;
}) {
  const [pass, P] = useState(""),
    [old, O] = useState(""),
    [again, A] = useState(""),
    [file, F] = useState<File>();
  const title = {
    create: "Create your vault",
    unlock: "Welcome back",
    recover: "Recover access",
    restore: "Restore a backup",
    rotate: "Change master password",
  }[mode];
  const reset = ["create", "recover", "rotate"].includes(mode);
  return (
    <form
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        submit(pass, old, again, file);
      }}
    >
      <h1>{title}</h1>
      <p>
        {reset
          ? "Choose a unique phrase with at least 14 characters. Keep the new recovery key offline."
          : mode === "restore"
            ? "Select an encrypted Kitpass backup and enter its master password."
            : "Unlock your personal Kitshn vault."}
      </p>
      {mode === "restore" && (
        <input
          required
          type="file"
          accept=".kitpass"
          onChange={(e) => F(e.target.files?.[0])}
        />
      )}
      {["rotate", "recover"].includes(mode) && (
        <Password
          label={
            mode === "recover" ? "Recovery key" : "Current master password"
          }
          value={old}
          onChange={O}
        />
      )}
      <Password
        label={reset ? "New master password" : "Master password"}
        value={pass}
        onChange={P}
        autoFocus={!["rotate", "recover"].includes(mode)}
      />
      {reset && <Password label="Repeat password" value={again} onChange={A} />}
      <button className="primary">
        <Unlock />
        {mode === "unlock" ? "Unlock" : title}
      </button>
      <button
        type="button"
        className="quiet"
        onClick={() =>
          change(
            mode === "unlock"
              ? "recover"
              : mode === "create"
                ? "restore"
                : mode === "restore"
                  ? "create"
                  : "unlock",
          )
        }
      >
        {mode === "unlock"
          ? "Use recovery key"
          : mode === "create"
            ? "Restore backup"
            : "Back"}
      </button>
    </form>
  );
}

function App() {
  const [record, R] = useState<RecordVersion>(),
    [vault, V] = useState<Vault>(),
    [gate, G] = useState<Gate>("unlock"),
    [code, C] = useState("");
  const [busy, B] = useState(false),
    [error, E] = useState(""),
    [notice, N] = useState("");
  const [query, Q] = useState(""),
    [mode, M] = useState<Mode>("vault"),
    [selected, S] = useState(""),
    [draft, D] = useState<Login>();
  const [page, T] = useState<Target>(),
    [plan, I] = useState<Plan>(),
    [replace, U] = useState(false),
    [remove, A] = useState(false);
  const [length, L] = useState(24),
    [symbols, Y] = useState(true),
    [generated, H] = useState("");
  const activity = useRef(Date.now()),
    filter = useRef<HTMLInputElement>(null);
  const items = vault?.items ?? [];
  const list = search(items, query)
    .filter((e) => mode !== "favorites" || e.favorite)
    .sort(
      (a, b) =>
        Number(b.origin === page?.origin) - Number(a.origin === page?.origin),
    );
  const current = list.find((e) => e.id === selected) ?? list[0];
  const saved = items.find((e) => e.id === draft?.id);
  function change(next: Mode) {
    M(next);
    G("unlock");
    D(undefined);
    S("");
    Q("");
    A(false);
    I(undefined);
    U(false);
    E("");
    N("");
    H(next === "generator" ? generate(length, symbols) : "");
  }
  async function task(action: () => Promise<void>) {
    if (busy) return;
    B(true);
    E("");
    N("");
    try {
      await action();
    } catch (error) {
      E(message(error));
    } finally {
      B(false);
    }
  }
  function copied(s: string) {
    void task(async () => {
      await copy(s);
      N("Copied to clipboard");
    });
  }
  useEffect(() => {
    if (notice) {
      const id = setTimeout(() => N(""), 2400);
      return () => clearTimeout(id);
    }
  }, [notice]);
  useEffect(() => {
    locks.onmessage = () => {
      if (extension)
        void chrome.storage.session
          .remove("session")
          .finally(() => location.reload());
      else location.reload();
    };
    void task(async () => {
      T(await target());
      const record = await sync();
      R(record);
      if (!record.box) {
        G("create");
        return;
      }
      const key = await resume();
      if (key) {
        try {
          V(await unlock(record.box, key, "session"));
          await remember(key);
        } catch {
          await chrome.storage.session.remove("session");
        }
      }
    });
    return () => {
      locks.onmessage = null;
    };
  }, []);
  useEffect(() => {
    if (!vault) return;
    const expire = () => {
      if (Date.now() - activity.current >= timeout) {
        lock();
        return true;
      }
    };
    function active(event: Event) {
      if (expire() || !event.isTrusted) return;
      activity.current = Date.now();
      if (extension) void remember(vault!.key);
      if (event instanceof KeyboardEvent) {
        if (event.key === "Escape" && !busy) change("vault");
        if ((event.metaKey || event.ctrlKey) && event.key === "k") {
          event.preventDefault();
          filter.current?.focus();
        }
      }
    }
    const timer = setInterval(expire, 1000);
    const hide = () => {
      if (!extension) document.body.replaceChildren();
    };
    const show = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    window.addEventListener("keydown", active);
    window.addEventListener("pointerdown", active);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    document.addEventListener("visibilitychange", expire);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", active);
      window.removeEventListener("pointerdown", active);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      document.removeEventListener("visibilitychange", expire);
    };
  }, [vault, busy]);

  async function accept(next: Vault, write: boolean, key = "") {
    if (write) R(await sync({ version: record!.version, box: next.box }));
    activity.current = Date.now();
    change("vault");
    V(next);
    C(key);
    await remember(next.key);
  }
  function authorize(pass: string, secret: string, again: string, file?: File) {
    void task(async () => {
      if (gate === "restore") {
        check(file && file.size <= fileLimit, "Choose an encrypted backup.");
        return accept(await unlock(backup(await file.text()), pass), true);
      }
      if (gate === "unlock") {
        const fresh = await sync();
        check(fresh.box, "Reload to create a vault.");
        R(fresh);
        return accept(await unlock(fresh.box, pass), false);
      }
      check(pass === again, "Passwords differ.");
      const data =
        gate === "create"
          ? []
          : (
              await unlock(
                record!.box!,
                secret,
                gate === "recover" ? "recovery" : "master",
              )
            ).items;
      const result = await create(pass, data);
      await accept(result.vault, true, result.code);
    });
  }
  async function commit(next: Login[], id = "") {
    const updated = await save(vault!, next);
    await accept(updated, true);
    S(id);
    N("Vault updated");
  }
  function edit(entry?: Login) {
    change("edit");
    D(
      entry ?? {
        id: crypto.randomUUID(),
        name: page ? new URL(page.origin).hostname : "",
        origin: page?.origin ?? "",
        username: "",
        password: "",
        note: "",
        favorite: false,
      },
    );
  }
  function capture() {
    void task(async () => {
      const data = await access(page!);
      check(data.password, "Enter a password on the page first.");
      const match = items.find(
        (e) => e.origin === page!.origin && e.username === data.username,
      );
      edit({
        ...(match ?? {
          name: new URL(page!.origin).hostname,
          id: crypto.randomUUID(),
          origin: page!.origin,
          note: "",
          favorite: false,
        }),
        ...data,
      });
    });
  }
  function fill(entry: Login) {
    void task(async () => {
      await access(page!, entry);
      N("Filled. Review the form before you submit.");
    });
  }
  function fileInput(file?: File) {
    I(undefined);
    U(false);
    if (file)
      void task(async () => {
        check(file.size <= fileLimit, "Choose a CSV file under 8 MiB.");
        I(preview(await file.text(), items));
      });
  }
  const expand = popup && (
    <button
      className="icon"
      title="Open full vault"
      onClick={() =>
        chrome.tabs.create({ url: chrome.runtime.getURL("index.html?full") })
      }
    >
      <Expand />
    </button>
  );
  const feedback = (
    <>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="notice">
          <Check />
          {notice}
        </div>
      )}
    </>
  );
  if (!vault || code)
    return (
      <main className="gate">
        <section>
          <div className="row">
            {brand}
            {expand}
          </div>
          <fieldset disabled={busy}>
            {code ? (
              <>
                <h1>Keep your recovery key</h1>
                <p>
                  Save this key offline. Anyone with this key and your vault can
                  read your logins.
                </p>
                <code>{code}</code>
                <button onClick={() => copied(code)}>
                  <Copy />
                  Copy key
                </button>
                <button className="primary" onClick={() => C("")}>
                  I saved the key
                  <ArrowRight />
                </button>
              </>
            ) : record ? (
              <GateForm
                key={gate}
                mode={gate}
                change={(gate) => {
                  E("");
                  G(gate);
                }}
                submit={authorize}
              />
            ) : busy ? (
              <p>Contacting Kitshn…</p>
            ) : (
              <button onClick={() => location.reload()}>Try again</button>
            )}
          </fieldset>
          {feedback}
          <footer>
            <ShieldCheck />
            {new URL(server).host}
          </footer>
        </section>
      </main>
    );

  const nav = (
    [
      ["vault", "Logins", KeyRound],
      ["favorites", "Favorites", Star],
      ["generator", "Generator", Shuffle],
      ["import", "Import", FileUp],
      ["security", "Security", ShieldCheck],
    ] as const
  ).map(([key, name, Icon]) => (
    <button
      title={name}
      key={key}
      className={mode === key ? "active" : ""}
      onClick={() => change(key)}
    >
      <Icon />
      <span>{name}</span>
    </button>
  ));
  function actions(item: Login) {
    return (
      <div className="actions">
        {item.origin === page?.origin && (
          <button className="primary" onClick={() => fill(item)}>
            <MousePointerClick />
            Fill
          </button>
        )}
        <button title="Copy password" onClick={() => copied(item.password)}>
          <Copy />
          {!popup && "Copy password"}
        </button>
        <button onClick={() => edit(item)}>Edit</button>
      </div>
    );
  }
  return (
    <main className="shell">
      <aside>
        <div className="row">
          {brand}
          {expand}
          <button className="icon mobile" title="Lock" onClick={lock}>
            <Lock />
          </button>
        </div>
        <nav>{nav}</nav>
        <div className="lower">
          <footer>
            <ShieldCheck />
            Locks after 5 min
          </footer>
          <button onClick={lock}>
            <Lock />
            Lock vault
          </button>
        </div>
      </aside>
      <div className="content">
        <fieldset disabled={busy}>
          {mode === "edit" && draft ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void task(async () => {
                  const next = login(draft);
                  await commit(
                    [...items.filter((e) => e !== saved), next],
                    next.id,
                  );
                });
              }}
            >
              <button
                type="button"
                className="quiet"
                onClick={() => change("vault")}
              >
                <ChevronLeft />
                All logins
              </button>
              <h1>{saved ? "Edit login" : "New login"}</h1>
              {(["name", "origin", "username"] as const).map((key, i) => (
                <label key={key}>
                  {["Title", "Website", "Username"][i]}
                  <input
                    required={key !== "username"}
                    type={key === "origin" ? "url" : "text"}
                    value={draft[key]}
                    autoComplete="off"
                    placeholder={key === "origin" ? "https://example.com" : ""}
                    onChange={(e) => D({ ...draft, [key]: e.target.value })}
                  />
                </label>
              ))}
              <Password
                label="Password"
                value={draft.password}
                onChange={(password) => D({ ...draft, password })}
              />
              <div className="row">
                <button
                  type="button"
                  className="quiet"
                  onClick={() =>
                    D({ ...draft, password: generate(length, symbols) })
                  }
                >
                  <Shuffle />
                  Generate
                </button>
                <button
                  className="quiet"
                  type="button"
                  onClick={() => copied(draft.password)}
                >
                  <Copy />
                  Copy
                </button>
              </div>
              <label>
                Notes
                <textarea
                  value={draft.note}
                  onChange={(e) => D({ ...draft, note: e.target.value })}
                />
              </label>
              <label className="row">
                <input
                  type="checkbox"
                  checked={draft.favorite}
                  onChange={(e) => D({ ...draft, favorite: e.target.checked })}
                />
                Favorite
              </label>
              <div className="row">
                <button className="primary">
                  {saved ? "Update login" : "Save login"}
                </button>
                {saved && (
                  <button
                    type="button"
                    className="danger"
                    onClick={() =>
                      remove
                        ? void task(() =>
                            commit(items.filter((e) => e !== saved)),
                          )
                        : A(true)
                    }
                  >
                    <Trash2 />
                    {remove ? "Confirm delete" : "Delete"}
                  </button>
                )}
              </div>
            </form>
          ) : mode === "security" ? (
            <section className="tool">
              {gate === "rotate" ? (
                <GateForm mode="rotate" change={G} submit={authorize} />
              ) : (
                <>
                  <h1>Security</h1>
                  <p>
                    {server} · Automatic lock after five minutes of inactivity.
                  </p>
                  <button onClick={() => download(vault.box)}>
                    <Download />
                    Encrypted backup
                  </button>
                  <p>
                    Restore a backup to an empty vault. Keep the password or
                    recovery key that matches the backup.
                  </p>
                  <button onClick={() => G("rotate")}>
                    <RefreshCw />
                    Change master password
                  </button>
                  <p>This also replaces your recovery key.</p>
                </>
              )}
            </section>
          ) : mode === "import" ? (
            <section className="tool">
              <h1>Import logins</h1>
              <p>
                Choose a Chrome or Bitwarden CSV. Kitpass reads it here. Delete
                the plaintext export after import.
              </p>
              <input
                aria-label="CSV file"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => fileInput(e.target.files?.[0])}
              />
              {plan && (
                <>
                  <h2>
                    {plan.additions.length} new · {plan.updates.length} changed
                  </h2>
                  <p>
                    {plan.same.length} identical · {plan.repeated.length}{" "}
                    repeated · {plan.invalid.length} invalid
                  </p>
                  {plan.invalid.length > 0 && (
                    <p>Invalid rows {plan.invalid.join(", ")}</p>
                  )}
                  <div className="preview">
                    {[...plan.additions, ...plan.updates].map((item) => (
                      <div className="row" key={item.id}>
                        <b>
                          {plan.updates.includes(item)
                            ? replace
                              ? "Update"
                              : "Skip"
                            : "Add"}
                        </b>
                        {item.origin} · {item.username}
                      </div>
                    ))}
                  </div>
                  {!!plan.updates.length && (
                    <label className="row">
                      <input
                        type="checkbox"
                        checked={replace}
                        onChange={(e) => U(e.target.checked)}
                      />
                      Update changed logins
                    </label>
                  )}
                  <button
                    className="primary"
                    disabled={
                      !plan.additions.length &&
                      !(replace && plan.updates.length)
                    }
                    onClick={() =>
                      void task(() => commit(merge(items, plan, replace)))
                    }
                  >
                    Confirm import
                  </button>
                </>
              )}
            </section>
          ) : mode === "generator" ? (
            <section className="tool">
              <h1>Password generator</h1>
              <code>{generated}</code>
              <label>
                Length · {length}
                <input
                  type="range"
                  min="12"
                  max="128"
                  value={length}
                  onChange={(e) => {
                    L(+e.target.value);
                    H(generate(+e.target.value, symbols));
                  }}
                />
              </label>
              <label className="row">
                <input
                  type="checkbox"
                  checked={symbols}
                  onChange={(e) => {
                    Y(e.target.checked);
                    H(generate(length, e.target.checked));
                  }}
                />
                Include symbols
              </label>
              <div className="row">
                <button className="primary" onClick={() => copied(generated)}>
                  <Copy />
                  Copy
                </button>
                <button onClick={() => H(generate(length, symbols))}>
                  <Shuffle />
                  Regenerate
                </button>
              </div>
            </section>
          ) : (
            <>
              <header>
                <h1>
                  {mode === "favorites" ? "Favorites" : "Logins"}{" "}
                  <small>{list.length}</small>
                </h1>
                <button className="primary" onClick={() => edit()}>
                  <Plus />
                  New login
                </button>
              </header>
              {page && (
                <div className="site row">
                  <b>{page.origin}</b>
                  <button onClick={capture}>Save from page</button>
                </div>
              )}
              <div className="input">
                <Search />
                <input
                  type="search"
                  ref={filter}
                  placeholder="Search your vault"
                  value={query}
                  onChange={(e) => {
                    Q(e.target.value);
                    S("");
                  }}
                />
              </div>
              {!current ? (
                <div className="empty">
                  <KeyRound />
                  <h2>
                    {items.length
                      ? "No matching logins"
                      : "Your vault is ready"}
                  </h2>
                  {!items.length && (
                    <>
                      <p>
                        Save your first login or bring your passwords across.
                      </p>
                      <button onClick={() => change("import")}>
                        <FileUp />
                        Import CSV
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div className="split">
                  <div className="list">
                    {list.map((entry) => (
                      <div
                        key={entry.id}
                        className={
                          "entry " + (entry === current ? "selected" : "")
                        }
                      >
                        <button
                          className="entryMain"
                          onClick={() => S(entry.id)}
                        >
                          <strong>{entry.name[0].toUpperCase()}</strong>
                          <span>
                            {entry.name}
                            <small>{entry.username || entry.origin}</small>
                          </span>
                          {entry.favorite && <Star />}
                        </button>
                        <div className="mobile">
                          {entry === current && (
                            <>
                              <div className="row">
                                <small>{entry.origin}</small>
                                <button
                                  className="icon"
                                  title="Copy username"
                                  onClick={() => copied(entry.username)}
                                >
                                  <Copy />
                                </button>
                              </div>
                              {actions(entry)}
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                  <article>
                    <header>
                      <strong>{current.name[0].toUpperCase()}</strong>
                      <button
                        title="Toggle favorite"
                        className="icon"
                        onClick={() =>
                          void task(() =>
                            commit(
                              items.map((e) =>
                                e === current
                                  ? { ...e, favorite: !e.favorite }
                                  : e,
                              ),
                              current.id,
                            ),
                          )
                        }
                      >
                        <Star
                          fill={current.favorite ? "currentColor" : "none"}
                        />
                      </button>
                    </header>
                    <h2>{current.name}</h2>
                    <p>{current.origin}</p>
                    <label>Username</label>
                    <div className="row">
                      {current.username || "—"}
                      <button
                        className="icon"
                        title="Copy username"
                        onClick={() => copied(current.username)}
                      >
                        <Copy />
                      </button>
                    </div>
                    <label>Password</label>
                    <p>••••••••••••</p>
                    {current.note && (
                      <>
                        <label>Notes</label>
                        <p className="notes">{current.note}</p>
                      </>
                    )}
                    {actions(current)}
                  </article>
                </div>
              )}
            </>
          )}
        </fieldset>
        {feedback}
      </div>
    </main>
  );
}
if (window === window.top) {
  if (popup) document.body.className = "popup";
  createRoot(document.getElementById("root")!).render(<App />);
}
