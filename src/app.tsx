import { SignIn } from "./connection";
import type { Home } from "./home";
import { AuthNeeded } from "./browser";
import type { Catalog } from "./catalog";
import { native as sendNative, nativeVault, type ManagedView } from "./browser";
import {
  active as checkActive,
  lock,
  remember,
  resume,
  timeout,
} from "./session";
import { matches, update, StaleVault } from "./kitshn";
import { trust, openDevice } from "./device";
import { SharedView } from "./shared-view";
import { Appearance, Button, Choice, Hints } from "./appearance";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Users,
  Library,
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
  type LoginSummary,
  type PlanSummary,
  type Plan,
} from "./model";
import {
  create,
  createDevice,
  save,
  unlock,
  backup,
  type Vault,
  managedBackupLimit,
  type Envelope,
} from "./vault";
import {
  access,
  extension,
  popup,
  server,
  signIn,
  sync,
  target,
  type Target,
} from "./browser";
import type { RecordVersion } from "./kitshn";

const brand = (
  <div className="brand" data-tip="Kitpass protects your personal logins.">
    <img width="35" height="35" src="icon.png" alt="" />
    Kitpass
  </div>
);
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
  | "shared"
  | "vault"
  | "favorites"
  | "edit"
  | "import"
  | "security"
  | "generator";
type Gate =
  | "setup"
  | "device"
  | "link"
  | "rekey"
  | "unlock"
  | "create"
  | "recover"
  | "restore"
  | "rotate";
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
    <label data-tip={label + " for this vault or login."}>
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
        <Button
          tip={show ? "Hide the password." : "Reveal the password."}
          type="button"
          className="icon"
          aria-label={show ? "Hide" : "Show"}
          onClick={() => set(!show)}
        >
          {show ? <EyeOff /> : <Eye />}
        </Button>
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
    setup: "Create your vault",
    device: "Welcome back",
    link: "Link this browser",
    rekey: "Replace vault keys",
    create: "Create with a password",
    unlock: "Welcome back",
    recover: "Recover access",
    restore: "Restore a backup",
    rotate: "Change master password",
  }[mode];
  if (
    mode === "setup" ||
    mode === "device" ||
    mode === "link" ||
    mode === "rekey"
  ) {
    const setup = mode === "setup",
      link = mode === "link",
      rotate = mode === "rekey";
    return (
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          submit("", old, "");
        }}
      >
        <h1>{title}</h1>
        <p>
          {setup
            ? "Use your Kitshn session and trust this browser. Save a recovery key to link other devices."
            : link
              ? "Enter your recovery key once on this trusted browser."
              : rotate
                ? "Only this browser will stay linked. Save the new recovery key to reconnect your other devices."
                : "Use your Kitshn session on this trusted browser."}
        </p>
        {link && (
          <Password label="Recovery key" autoFocus value={old} onChange={O} />
        )}
        <Button
          className="primary"
          tip="Use your Kitshn access and device key."
        >
          <Unlock />
          {link
            ? "Link browser"
            : rotate
              ? "Replace keys"
              : "Continue with Kitshn"}
        </Button>
        {setup ? (
          <>
            <Button
              type="button"
              tip="Choose a separate vault password."
              onClick={() => change("create")}
            >
              Use a master password instead
            </Button>
            <Button
              type="button"
              tip="Open an encrypted backup."
              onClick={() => change("restore")}
            >
              Restore backup
            </Button>
          </>
        ) : (
          <Button
            type="button"
            tip="Choose how to unlock."
            onClick={() => change(rotate ? "unlock" : link ? "device" : "link")}
          >
            {link || rotate ? "Back" : "Use recovery key"}
          </Button>
        )}
      </form>
    );
  }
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
            ? "Use the recovery key for a Kitshn backup or the password for a password backup."
            : "Unlock your personal Kitshn vault."}
      </p>
      {mode === "restore" && (
        <input
          required
          type="file"
          aria-label="Backup file"
          data-tip="Choose an encrypted Kitpass backup."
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
        label={
          mode === "restore"
            ? "Recovery key or password"
            : reset
              ? "New master password"
              : "Master password"
        }
        value={pass}
        onChange={P}
        autoFocus={!["rotate", "recover"].includes(mode)}
      />
      {reset && <Password label="Repeat password" value={again} onChange={A} />}
      <Button
        tip={mode === "unlock" ? "Unlock this vault." : title + "."}
        className="primary"
      >
        <Unlock />
        {mode === "unlock" ? "Unlock" : title}
      </Button>
      <Button
        tip={
          mode === "unlock"
            ? "Reset your password with a recovery key."
            : mode === "create"
              ? "Return to Kitshn setup."
              : "Return to the previous screen."
        }
        type="button"
        className="quiet"
        onClick={() =>
          change(
            mode === "unlock"
              ? "recover"
              : mode === "create" || mode === "restore"
                ? "setup"
                : "unlock",
          )
        }
      >
        {mode === "unlock" ? "Use recovery key" : "Back"}
      </Button>
    </form>
  );
}

function sessionId(view: ManagedView) {
  return (view.passkey ? "passkey:" : "") + view.scope;
}
function App() {
  const [managed, setManaged] = useState<ManagedView>();
  const [catalog, setCatalog] = useState<Catalog>();
  const [secretQuery, filterSecrets] = useState("");
  const [home, setHome] = useState<Home>();
  const [auth, setAuth] = useState<"login" | "passkey">();
  const account = home?.account;
  const [locked, setLocked] = useState(false);
  function native<T>(action: string, fields: object = {}) {
    return sendNative<T>(action, {
      strong: managed?.passkey || account?.strong,
      ...fields,
    });
  }
  async function verify(strong = false, viewer = home?.viewer) {
    setLocked(false);
    setAuth(undefined);
    setHome(undefined);
    setCatalog(undefined);
    try {
      const result = await sendNative<{ home: Home }>("home", {
        strong,
        viewer,
      });
      activity.current = Date.now();
      await remember("home", "native");
      setHome(result.home);
      setCatalog(result.home.catalog);
    } catch (error) {
      if (error instanceof AuthNeeded && error.method === "passkey")
        setHome(home);
      else filterSecrets("");
      throw error;
    }
  }
  const [connection, setConnection] = useState<{
    vault?: string;
    secrets: boolean;
    passkey: boolean;
  }>();
  const csv = useRef("");
  async function openManaged(expected?: string) {
    const result = await native<ManagedView>(
      "open",
      expected
        ? {
            strong: expected.startsWith("passkey:"),
            scope: expected.split(":").at(-1),
          }
        : {
            viewer: home?.viewer,
            strong: account?.strong || home?.vaults[0]?.protected,
          },
    ).catch(async (error) => {
      if (expected) await lock();
      else if (!(error instanceof AuthNeeded)) {
        setCatalog(undefined);
        setHome(undefined);
        filterSecrets("");
      }
      throw error;
    });
    if (expected && sessionId(result) !== expected) return lock();
    activity.current = Date.now();
    await remember(sessionId(result), "native");
    setAuth(undefined);
    setHome(undefined);
    setCatalog(undefined);
    filterSecrets("");
    setManaged(result);
    change(result.owner ? "vault" : "shared");
  }
  async function changeManaged(action: string, params: object = {}, id = "") {
    const next = await native<ManagedView>(action, {
      stamp: managed!.stamp,
      ...params,
    });
    check(
      next.scope === managed!.scope,
      "Kitshn access changed. Unlock again.",
    );
    setManaged(next);
    change("vault");
    S(next.selected ?? id);
    N("Vault updated");
  }
  async function detail(item: LoginSummary) {
    if (managed) {
      const { item: fresh } = await native<{ item: Login }>("detail", {
        stamp: managed.stamp,
        key: item.id,
      });
      check(
        fresh.id === item.id &&
          fresh.origin === item.origin &&
          fresh.username === item.username,
        "Login changed. Refresh the vault.",
      );
      return login(fresh);
    }
    await currentAccess();
    const entry = vault?.items.find((e) => e.id === item.id);
    check(entry, "Refresh this login.");
    return entry;
  }
  const [record, R] = useState<RecordVersion>(),
    [vault, V] = useState<Vault>(),
    [gate, G] = useState<Gate>("unlock"),
    [pending, stage] = useState<Vault>(),
    [code, C] = useState("");
  const [busy, B] = useState(false),
    [error, E] = useState(""),
    [notice, N] = useState("");
  const [query, Q] = useState(""),
    [mode, M] = useState<Mode>("vault"),
    [selected, S] = useState(""),
    [draft, D] = useState<Login>();
  const [page, T] = useState<Target>(),
    [plan, I] = useState<Plan | (PlanSummary & { native: true })>(),
    [replace, U] = useState(false),
    [remove, A] = useState(false);
  const [length, L] = useState(24),
    [symbols, Y] = useState(true),
    [generated, H] = useState("");
  const activity = useRef(Date.now()),
    fileChoice = useRef(0),
    filter = useRef<HTMLInputElement>(null);
  const items = managed?.items ?? vault?.items ?? [];
  const list = search(items, query)
    .filter((e) => mode !== "favorites" || e.favorite)
    .sort(
      (a, b) =>
        Number(b.origin === page?.origin) - Number(a.origin === page?.origin),
    );
  const current = list.find((e) => e.id === selected) ?? list[0];
  const saved = items.find((e) => e.id === draft?.id);
  function change(next: Mode) {
    fileChoice.current++;
    csv.current = "";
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
      if (error instanceof AuthNeeded && !managed) {
        setAuth(error.method);
        return;
      }
      if (error instanceof StaleVault) {
        if (nativeVault)
          try {
            sessionStorage.setItem(
              "kitpass.lockReason",
              catalog
                ? error.message.includes("passkey")
                  ? "Sign in with a passkey and reopen Kitshn secrets."
                  : error.message.startsWith("Kitshn is paused")
                    ? "Kitshn is paused. Try again after access resumes."
                    : "Access changed. Reopen Kitshn secrets."
                : error.message.startsWith("Save unconfirmed.")
                  ? error.message.split(" operations returned.")[0] +
                    " operations returned. Check saved logins before retry."
                  : "Access or vault changed. Unlock again and check saved logins.",
            );
          } catch {
            /* Lock even if the browser disallows session storage. */
          }
        await lock();
      } else E(message(error));
    } finally {
      B(false);
    }
  }
  async function currentAccess() {
    if (managed) {
      const fresh = await native<ManagedView>("open", {
        scope: managed.scope,
      }).catch(() => null);
      if (fresh?.stamp !== managed.stamp)
        throw new StaleVault("Kitshn access changed. Unlock again.");
      return;
    }
    try {
      const fresh = await sync();
      check(
        record && matches(fresh, record),
        "The vault changed. Unlock again.",
      );
    } catch (error) {
      await lock();
      throw error;
    }
  }
  function copied(s: string, local = false) {
    void task(async () => {
      if (!local) await currentAccess();
      checkActive();
      await copy(s);
      N("Copied to clipboard");
    });
  }
  useEffect(() => {
    if (notice && !catalog) {
      const id = setTimeout(() => N(""), 2400);
      return () => clearTimeout(id);
    }
  }, [notice, catalog]);
  useEffect(() => {
    void task(async () => {
      T(await target());
      if (nativeVault) {
        setConnection(await native("status"));
        const scope = await resume("native");
        const reason = sessionStorage.getItem("kitpass.lockReason");
        sessionStorage.removeItem("kitpass.lockReason");
        try {
          if (scope === null) setLocked(true);
          else if (scope && scope !== "home") await openManaged(scope);
          else
            await verify(new URLSearchParams(location.search).has("confirm"));
          if (reason) E(reason);
        } catch (error) {
          if (!reason || error instanceof StaleVault) throw error;
          E(reason + " " + message(error));
        }
        return;
      }
      const record = await sync();
      const key = await resume(record.principal!);
      R(record);
      if (!record.box) {
        G("setup");
        return;
      }
      if (record.box.format === 2) G("device");

      if (key) {
        try {
          const opened = await unlock(record.box, key, "session");
          checkActive();
          V(opened);
        } catch {
          await lock();
        }
      }
    });
  }, []);
  useEffect(() => {
    if ((!vault && !pending && !managed && !catalog && !home) || auth) return;
    const expire = () => {
      if (Date.now() - activity.current >= timeout) {
        if (extension && (managed || vault || home)) {
          void lock(true);
          return true;
        }
        void lock();
        return true;
      }
    };
    function active(event: Event) {
      if (expire() || !event.isTrusted) return;
      activity.current = Date.now();
      if (home) void remember("home", "native", true).catch(() => {});
      if (managed)
        void remember(sessionId(managed), "native", true).catch(() => {});
      if (extension && vault)
        void remember(vault.key, record!.principal!, true).catch(() => {});
      if (event instanceof KeyboardEvent) {
        if (event.key === "Escape" && !busy && !home)
          change(managed && !managed.owner ? "shared" : "vault");
        if ((event.metaKey || event.ctrlKey) && event.key === "k") {
          event.preventDefault();
          filter.current?.focus();
        }
      }
    }
    function onRenew(changes: Record<string, chrome.storage.StorageChange>) {
      const value = changes.session?.newValue;
      if (!value || typeof value !== "object" || !("until" in value)) return;
      const until = value.until;
      if (typeof until === "number" && until > Date.now())
        activity.current = until - timeout;
    }
    if (extension) chrome.storage.session.onChanged.addListener(onRenew);
    const timer = setInterval(expire, 1000);
    window.addEventListener("keydown", active);
    window.addEventListener("pointerdown", active);
    document.addEventListener("visibilitychange", expire);
    return () => {
      if (extension) chrome.storage.session.onChanged.removeListener(onRenew);
      clearInterval(timer);
      window.removeEventListener("keydown", active);
      window.removeEventListener("pointerdown", active);
      document.removeEventListener("visibilitychange", expire);
    };
  }, [vault, busy, pending, managed, catalog, home, auth]);

  function prepare({ vault, code }: { vault: Vault; code: string }) {
    activity.current = Date.now();
    stage(vault);
    C(code);
  }
  async function accept(next: Vault, write: boolean) {
    checkActive();
    if (write) R(await update(sync, record!, next.box));
    checkActive();
    activity.current = Date.now();
    change("vault");
    V(next);
    stage(undefined);
    C("");
    await remember(next.key, record!.principal!);
  }
  useEffect(() => {
    if (!managed || busy) return;
    let active = true;
    function checkAccess() {
      if (document.visibilityState !== "visible") return;
      void native("check-access", { scope: managed!.scope }).catch(() => {
        if (active) void lock();
      });
    }
    document.addEventListener("visibilitychange", checkAccess);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", checkAccess);
    };
  }, [managed, busy]);
  function authorize(pass: string, secret: string, again: string, file?: File) {
    void task(async () => {
      if (gate === "setup" || gate === "rekey") {
        if (gate === "rekey") check(vault, "Unlock first.");
        return prepare(await createDevice(vault?.items));
      }
      if (gate === "device" || gate === "link") {
        const fresh = await sync();
        check(
          record?.principal === fresh.principal,
          "Account changed. Reload the vault.",
        );
        R(fresh);
        check(fresh.box?.format === 2, "Reload the vault.");
        const linked =
          gate === "link"
            ? await unlock(fresh.box, secret, "recovery")
            : await openDevice(fresh.box, fresh.principal!);
        if (gate === "link") await trust(linked, fresh.principal!);
        return accept(linked, false);
      }
      if (gate === "restore") {
        check(file && file.size <= fileLimit, "Choose an encrypted backup.");
        const snapshot = backup(await file.text());
        const next = await unlock(
          snapshot,
          pass,
          snapshot.format === 2 ? "recovery" : "master",
        );
        return prepare(await createDevice(next.items));
      }
      if (gate === "unlock") {
        const fresh = await sync();
        check(
          record?.principal === fresh.principal,
          "Account changed. Reload the vault.",
        );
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
      prepare(result);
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
  function fill(entry: LoginSummary) {
    void task(async () => {
      await access(page!, await detail(entry));
      N("Filled. Review the form before you submit.");
    });
  }
  function fileInput(file?: File) {
    const choice = ++fileChoice.current;
    I(undefined);
    U(false);
    if (file)
      void task(async () => {
        check(file.size <= fileLimit, "Choose a CSV file under 8 MiB.");
        const data = await file.text();
        const view = managed
          ? (
              await native<{ plan: PlanSummary & { native: true } }>(
                "preview",
                {
                  data,
                  stamp: managed.stamp,
                },
              )
            ).plan
          : preview(data, vault!.items);
        if (choice === fileChoice.current) {
          if (managed) csv.current = data;
          I(view);
        }
      });
  }
  const expand = popup && (
    <Button
      tip="Open the vault in a full tab."
      className="icon"
      aria-label="Open full vault"
      onClick={() =>
        chrome.tabs.create({ url: chrome.runtime.getURL("index.html?full") })
      }
    >
      <Expand />
    </Button>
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
  function browse(
    strong = catalog?.strong ??
      managed?.passkey ??
      account?.strong ??
      connection?.passkey,
  ) {
    void task(async () => {
      if (!managed) return verify(strong);
      const result = await native<{ catalog: Catalog }>("catalog", {
        strong,
        scope: strong && !catalog?.strong ? undefined : catalog?.scope,
      });
      activity.current = Date.now();
      setCatalog(result.catalog);
    });
  }
  const browseButton = connection?.secrets && (
    <Button
      aria-label="Kitshn secrets"
      disabled={busy}
      tip="List visible secret names across Kitshn cards."
      onClick={() => browse()}
    >
      <Library />
      <span>Kitshn secrets</span>
    </Button>
  );
  if (nativeVault && !auth && (home || catalog)) {
    const cards =
      home?.vaults.filter((v) =>
        (v.room + " / " + v.name)
          .toLowerCase()
          .includes(secretQuery.trim().toLowerCase()),
      ) ?? [];
    const rows = (catalog?.entries ?? []).filter((row) =>
      [row.room, row.card, row.cardId, row.key, row.access].some((value) =>
        value.toLowerCase().includes(secretQuery.trim().toLowerCase()),
      ),
    );
    return (
      <main className="gate catalog">
        <section>
          <div className="row mast">
            {brand}
            <Appearance />
            {expand}
            <Button
              aria-label="Lock"
              className="icon"
              tip="Lock Kitpass."
              onClick={() => void lock()}
            >
              <Lock />
            </Button>
          </div>
          <fieldset disabled={busy}>
            <div className="row">
              <h1>
                {home
                  ? connection?.secrets
                    ? "Vaults & secrets"
                    : "Vault"
                  : "Kitshn secrets"}
              </h1>
              {managed && (
                <Button
                  tip="Close the list."
                  onClick={() => {
                    setCatalog(undefined);
                    filterSecrets("");
                    N("");
                    E("");
                  }}
                >
                  Back
                </Button>
              )}
            </div>
            <p>
              {account
                ? [account.name, account.kind, account.zone].join(" · ")
                : catalog?.displayName}
            </p>
            {!catalog && !home?.notice ? null : (
              <>
                <div className="row">
                  <input
                    type="search"
                    aria-label="Search secrets"
                    ref={filter}
                    placeholder={
                      home ? "Search vaults and secrets" : "Search secrets"
                    }
                    value={secretQuery}
                    onChange={(e) => filterSecrets(e.target.value)}
                  />
                  <Button
                    className="icon"
                    aria-label="Refresh secrets"
                    tip="Refresh access."
                    onClick={() => browse()}
                  >
                    <RefreshCw />
                  </Button>
                </div>
              </>
            )}
            {feedback}
            {home?.notice && <p>{home.notice}</p>}
            {cards.map((v) => (
              <div key={v.choice} className="secret-row">
                <div>
                  <strong>{v.name}</strong>
                  <p>{v.room}</p>
                </div>
                <Button
                  className="primary"
                  tip="Check access and open this vault."
                  onClick={() => void task(() => openManaged())}
                >
                  {v.protected ? "Use passkey" : "Open vault"}
                </Button>
              </div>
            ))}
            {home && !home.vaults.length && (
              <p>
                {connection?.vault
                  ? "Check access to your linked vault in Kitpass desktop."
                  : "Choose a vault in Kitpass desktop and link Chrome again to save logins."}
              </p>
            )}
            {!cards.length &&
              !rows.length &&
              (secretQuery ? (
                <p>No matches.</p>
              ) : (
                catalog && <p>No visible secrets.</p>
              ))}
            {rows.map((row) => {
              const request = row.access === "View only";
              const proof = row.access.startsWith("Passkey");
              return (
                <div
                  className="secret-row"
                  key={JSON.stringify([row.cardId, row.key])}
                >
                  <div>
                    <strong>{row.key || "Key names hidden"}</strong>
                    <p>
                      {row.room} / {row.card}
                    </p>
                    <small>{row.access}</small>
                  </div>
                  <Button
                    tip={
                      request
                        ? "Copy a request for the card owner. This sends nothing."
                        : proof
                          ? "Refresh with a Kitshn passkey session."
                          : "Read once through Kitshn. Repeat after approval."
                    }
                    onClick={() =>
                      proof
                        ? browse(true)
                        : void task(async () => {
                            const result = await native<{
                              copy?: string;
                              notice?: string;
                            }>(request ? "wire-request" : "secret", {
                              home: !managed,
                              strong: catalog!.strong,
                              scope: catalog!.scope,
                              access: row.access,
                              cardId: row.cardId,
                              secretKey: row.key,
                            });
                            checkActive();
                            if (result.notice) return N(result.notice);
                            check(
                              typeof result.copy === "string",
                              "No result.",
                            );
                            await copy(result.copy);
                            N(
                              request
                                ? "Request copied. Send it to the card owner. No Ask was sent."
                                : "Secret copied to clipboard.",
                            );
                          })
                    }
                  >
                    {request
                      ? "Copy request"
                      : proof
                        ? "Use passkey"
                        : row.access === "Ask"
                          ? "Request & copy"
                          : "Copy secret"}
                  </Button>
                </div>
              );
            })}
          </fieldset>
        </section>
      </main>
    );
  }
  if (nativeVault && !managed)
    return (
      <main className="gate">
        <section>
          <div className="row mast">
            {brand}
            <Appearance />
            {expand}
          </div>
          <fieldset disabled={busy}>
            {connection ? (
              auth ? (
                <SignIn
                  strong={auth === "passkey"}
                  member={account?.email || account?.name}
                  verify={() => void task(() => verify(false))}
                  complete={(result) => {
                    if (!result.account)
                      return E(result.error || "Sign-in failed.");
                    void task(() => verify(result.account?.strong));
                  }}
                />
              ) : busy ? (
                <p>Checking Kitshn…</p>
              ) : (
                <>
                  <h1>{locked ? "Kitpass is locked" : "Kitshn unavailable"}</h1>
                  <Button
                    className="primary"
                    tip="Check current Kitshn access."
                    onClick={() => void task(() => verify())}
                  >
                    {locked ? "Unlock Kitpass" : "Try again"}
                  </Button>
                </>
              )
            ) : busy ? (
              <p>Checking Kitpass…</p>
            ) : (
              <>
                <h1>Link Chrome</h1>
                <p>
                  Open Kitpass desktop. Select Link Chrome beside your vaults.
                  Paste this extension’s link ID there.
                </p>
                <code>{chrome.runtime.id}</code>
                <Button
                  tip="Copy this extension’s link ID."
                  onClick={() => copied(chrome.runtime.id, true)}
                >
                  Copy link ID
                </Button>
                <p>
                  Choose whether to allow secrets across cards. You can use that
                  option without a vault.
                </p>
                <Button
                  className="primary"
                  tip="Check the desktop link."
                  onClick={() => location.reload()}
                >
                  Try again
                </Button>
              </>
            )}
            {feedback}
          </fieldset>
        </section>
      </main>
    );
  if ((!vault && !managed) || code)
    return (
      <main className="gate">
        <section>
          <div className="row mast">
            {brand}
            <Appearance />
            {expand}
          </div>
          <fieldset disabled={busy}>
            {code ? (
              <>
                <h1>Keep your recovery key</h1>
                <p>
                  Save this key offline. Kitpass will write the vault after you
                  confirm. Anyone with this key and the vault can read your
                  logins.
                </p>
                <code>{code}</code>
                <Button
                  tip="Copy your recovery key."
                  onClick={() => copied(code, true)}
                >
                  <Copy />
                  Copy key
                </Button>
                <Button
                  tip="Continue to the vault."
                  className="primary"
                  onClick={() =>
                    void task(async () => {
                      if (pending!.box.format === 2)
                        await trust(pending!, record!.principal!);
                      await accept(pending!, true);
                    })
                  }
                >
                  I saved the key
                  <ArrowRight />
                </Button>
                <Button
                  tip="Discard this key and lock the vault."
                  onClick={() => void lock()}
                >
                  Cancel
                </Button>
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
              <>
                <Button
                  tip="Open the Kitshn sign-in page."
                  onClick={() => {
                    const url = signIn;
                    if (extension) void chrome.tabs.create({ url });
                    else location.assign(url);
                  }}
                >
                  Sign in to Kitshn
                </Button>
                <Button
                  tip="Reconnect to Kitshn."
                  onClick={() => location.reload()}
                >
                  Try again
                </Button>
              </>
            )}
          </fieldset>
          {feedback}
          <footer data-tip="Kitshn site for this vault.">
            <span
              className="sticker ok"
              data-tip="Kitshn stores the encrypted vault."
            >
              <ShieldCheck /> Kitshn
            </span>
            <span>{new URL(server).host}</span>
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
      ["shared", "Shared", Users],
    ] as const
  )
    .filter(([key]) =>
      managed && !managed.owner
        ? key === "shared"
        : extension || key !== "shared",
    )
    .map(([key, name, Icon]) => (
      <Button
        tip={"Open " + name.toLowerCase() + "."}
        aria-label={name}
        aria-current={mode === key ? "page" : undefined}
        key={key}
        disabled={busy}
        className={mode === key ? "active" : ""}
        onClick={() => change(key)}
      >
        <Icon />
        <span>{name}</span>
      </Button>
    ));
  function actions(item: LoginSummary) {
    return (
      <div className="actions">
        {item.origin === page?.origin && (
          <Button
            tip="Fill this login on the current site."
            className="primary"
            onClick={() => fill(item)}
          >
            <MousePointerClick />
            Fill
          </Button>
        )}
        <Button
          tip="Copy the password."
          aria-label="Copy password"
          onClick={() =>
            void task(async () => {
              const fresh = await detail(item);
              checkActive();
              await copy(fresh.password);
              N("Copied to clipboard");
            })
          }
        >
          <Copy />
          {!popup && "Copy password"}
        </Button>
        <Button
          tip="Edit this login."
          onClick={() =>
            void task(async () => {
              edit(await detail(item));
            })
          }
        >
          Edit
        </Button>
      </div>
    );
  }
  return (
    <main className="shell">
      <aside>
        <div className="row mast">
          {brand}
          <Appearance />
          {expand}
          <Button
            tip="Lock the vault."
            className="icon mobile"
            aria-label="Lock"
            onClick={() => void lock()}
          >
            <Lock />
          </Button>
        </div>
        <nav>
          {nav}
          {browseButton}
        </nav>
        <div className="lower">
          <footer data-tip="The vault locks after five minutes of inactivity.">
            <ShieldCheck />
            Locks after 5 min
          </footer>
          <Button tip="Lock the vault." onClick={() => void lock()}>
            <Lock />
            Lock vault
          </Button>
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
                  if (managed)
                    return changeManaged("save", {
                      key: saved?.id,
                      entry: next,
                    });
                  await commit(
                    [...vault!.items.filter((e) => e !== saved), next],
                    next.id,
                  );
                });
              }}
            >
              <Button
                tip="Discard this draft and return to logins."
                type="button"
                className="quiet"
                onClick={() => change("vault")}
              >
                <ChevronLeft />
                All logins
              </Button>
              <h1>{saved ? "Edit login" : "New login"}</h1>
              {(["name", "origin", "username"] as const).map((key, i) => (
                <label
                  key={key}
                  data-tip={
                    [
                      "Name this login.",
                      "Use the full website URL.",
                      "Enter the account name or email.",
                    ][i]
                  }
                >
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
                <Button
                  tip="Generate a new password."
                  type="button"
                  className="quiet"
                  onClick={() =>
                    D({ ...draft, password: generate(length, symbols) })
                  }
                >
                  <Shuffle />
                  Generate
                </Button>
                <Button
                  tip="Copy this password."
                  className="quiet"
                  type="button"
                  onClick={() => copied(draft.password)}
                >
                  <Copy />
                  Copy
                </Button>
              </div>
              <label data-tip="Add a private note to this login.">
                Notes
                <textarea
                  value={draft.note}
                  onChange={(e) => D({ ...draft, note: e.target.value })}
                />
              </label>
              <Choice
                label="Favorite"
                tip="Show this login in Favorites."
                checked={draft.favorite}
                change={(favorite) => D({ ...draft, favorite })}
              />
              <div className="row">
                <Button tip="Save the login in your vault." className="primary">
                  {saved ? "Update login" : "Save login"}
                </Button>
                {saved && (
                  <Button
                    tip={
                      remove
                        ? "Permanently delete this login."
                        : "Ask to delete this login."
                    }
                    type="button"
                    className="danger"
                    onClick={() =>
                      remove
                        ? void task(() =>
                            managed
                              ? changeManaged("delete", { key: saved.id })
                              : commit(vault!.items.filter((e) => e !== saved)),
                          )
                        : A(true)
                    }
                  >
                    <Trash2 />
                    {remove ? "Confirm delete" : "Delete"}
                  </Button>
                )}
              </div>
            </form>
          ) : mode === "shared" ? (
            <SharedView
              strong={managed?.passkey}
              page={page}
              stamp={managed?.stamp}
            />
          ) : mode === "security" ? (
            <section className="tool">
              {managed ? (
                <>
                  <h1>Security</h1>
                  <p>
                    {managed.name} ·{" "}
                    {managed.passkey ? "Passkey session" : "Kitshn session"} ·
                    Locks after five minutes
                  </p>
                  <p>Vault access · {managed.readers.join(", ")}</p>
                  <p>
                    Kitshn protects backup keys. Restore to this vault while it
                    is empty. You need access to the original vault card.
                  </p>
                  <Button
                    tip="Save a backup with its key in Kitshn."
                    onClick={() =>
                      void task(async () => {
                        const { box } = await native<{ box: Envelope }>(
                          "backup",
                          { stamp: managed.stamp },
                        );
                        checkActive();
                        download(box);
                      })
                    }
                  >
                    <Download />
                    Encrypted backup
                  </Button>
                  {managed.restoring && (
                    <Button
                      tip="End restore and keep all logins already saved."
                      onClick={() =>
                        void task(() => changeManaged("stop-restore"))
                      }
                    >
                      Stop restore and keep saved logins
                    </Button>
                  )}
                  {(!items.length || managed.restoring) && (
                    <label>
                      {managed.restoring
                        ? "Resume with the same backup"
                        : "Restore backup"}
                      <input
                        type="file"
                        accept=".kitpass"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file)
                            void task(async () => {
                              check(
                                file.size <= managedBackupLimit,
                                "Choose a Kitpass backup.",
                              );
                              await changeManaged("restore", {
                                data: await file.text(),
                              });
                            });
                        }}
                      />
                    </label>
                  )}
                </>
              ) : gate === "rotate" || gate === "rekey" ? (
                <GateForm mode={gate} change={G} submit={authorize} />
              ) : (
                <>
                  <h1>Security</h1>
                  <p>
                    {server} · Automatic lock after five minutes of inactivity.
                  </p>
                  <Button
                    tip="Download an encrypted copy of the vault."
                    onClick={() =>
                      void task(async () => {
                        await currentAccess();
                        checkActive();
                        download(vault!.box);
                      })
                    }
                  >
                    <Download />
                    Encrypted backup
                  </Button>
                  <p>
                    Restore a backup to an empty vault. Keep the password or
                    recovery key that matches the backup.
                  </p>
                  <Button
                    tip="Replace encryption and recovery keys and trust only this browser."
                    onClick={() => G("rekey")}
                  >
                    <ShieldCheck />
                    {vault!.box.format === 2
                      ? "Replace vault keys"
                      : "Use a device key"}
                  </Button>
                  {vault!.box.format === 1 && (
                    <Button
                      tip="Choose a new password and recovery key."
                      onClick={() => G("rotate")}
                    >
                      <RefreshCw />
                      Change master password
                    </Button>
                  )}
                  <p>Save the new recovery key after any change.</p>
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
                data-tip="Preview a Chrome or Bitwarden export."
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
                          {plan.updates.some((e) => e.id === item.id)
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
                    <Choice
                      label="Update changed logins"
                      tip="Replace saved logins with changed values from the file."
                      checked={replace}
                      change={U}
                    />
                  )}
                  <Button
                    tip="Import the selected logins."
                    className="primary"
                    disabled={
                      !plan.additions.length &&
                      !(replace && plan.updates.length)
                    }
                    onClick={() =>
                      void task(() =>
                        "native" in plan
                          ? changeManaged("import", {
                              data: csv.current,
                              replace,
                            })
                          : commit(merge(vault!.items, plan, replace)),
                      )
                    }
                  >
                    Confirm import
                  </Button>
                </>
              )}
            </section>
          ) : mode === "generator" ? (
            <section className="tool">
              <h1>Password generator</h1>
              <code>{generated}</code>
              <label data-tip="Choose 12 to 128 characters.">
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
              <Choice
                label="Include symbols"
                tip="Include special characters in generated passwords."
                checked={symbols}
                change={(value) => {
                  Y(value);
                  H(generate(length, value));
                }}
              />
              <div className="row">
                <Button
                  tip="Copy the generated password."
                  className="primary"
                  onClick={() => copied(generated, true)}
                >
                  <Copy />
                  Copy
                </Button>
                <Button
                  tip="Create another password."
                  onClick={() => H(generate(length, symbols))}
                >
                  <Shuffle />
                  Regenerate
                </Button>
              </div>
            </section>
          ) : (
            <>
              <header>
                <h1>
                  {mode === "favorites" ? "Favorites" : "Logins"}{" "}
                  <small
                    className="sticker wait"
                    data-tip="Number of matching logins."
                  >
                    {list.length}
                  </small>
                </h1>
                <Button
                  tip="Create a login."
                  className="primary"
                  onClick={() => edit()}
                >
                  <Plus />
                  New login
                </Button>
              </header>
              {page && (
                <div className="site row">
                  <b data-tip="Active website for save and fill.">
                    {page.origin}
                  </b>
                  <Button
                    tip="Review the login from this page."
                    onClick={capture}
                  >
                    Save from page
                  </Button>
                </div>
              )}
              <div className="input">
                <Search />
                <input
                  type="search"
                  data-tip="Search by name, site, username or note."
                  aria-label="Search your vault"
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
                      <Button
                        tip="Choose a CSV to import."
                        onClick={() => change("import")}
                      >
                        <FileUp />
                        Import CSV
                      </Button>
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
                        <Button
                          tip="View login details."
                          className="entryMain"
                          aria-current={entry === current ? "true" : undefined}
                          onClick={() => S(entry.id)}
                        >
                          <strong>{entry.name[0].toUpperCase()}</strong>
                          <span>
                            {entry.name}
                            <small>{entry.username || entry.origin}</small>
                          </span>
                          {entry.favorite && <Star />}
                        </Button>
                        <div className="mobile">
                          {entry === current && (
                            <>
                              <div className="row">
                                <small>{entry.origin}</small>
                                <Button
                                  tip="Copy the username."
                                  className="icon"
                                  aria-label="Copy username"
                                  onClick={() => copied(entry.username)}
                                >
                                  <Copy />
                                </Button>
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
                      <Button
                        tip={
                          current.favorite
                            ? "Remove from favorites."
                            : "Add to favorites."
                        }
                        aria-label="Toggle favorite"
                        aria-pressed={current.favorite}
                        className="icon"
                        onClick={() =>
                          void task(() =>
                            managed
                              ? changeManaged(
                                  "favorite",
                                  { key: current.id },
                                  current.id,
                                )
                              : commit(
                                  vault!.items.map((e) =>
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
                      </Button>
                    </header>
                    <h2>{current.name}</h2>
                    <p>{current.origin}</p>
                    <div
                      className="caption"
                      data-tip="Account name for this login."
                    >
                      Username
                    </div>
                    <div className="row">
                      {current.username || "—"}
                      <Button
                        tip="Copy the username."
                        className="icon"
                        aria-label="Copy username"
                        onClick={() => copied(current.username)}
                      >
                        <Copy />
                      </Button>
                    </div>
                    <div
                      className="caption"
                      data-tip="Use Edit to reveal the password."
                    >
                      Password
                    </div>
                    <p>••••••••••••</p>
                    {current.note && (
                      <>
                        <div
                          className="caption"
                          data-tip="Private notes for this login."
                        >
                          Notes
                        </div>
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
  createRoot(document.getElementById("root")!).render(
    <>
      <Hints />
      <App />
    </>,
  );
}
