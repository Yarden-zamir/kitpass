import { active, lock } from "./session";
import { useState } from "react";
import { Button } from "./appearance";
import { check, login, message, Problem, type Login } from "./model";
import { access, type Target } from "./browser";
type Row = {
  oneShot: boolean;
  otherAccess: string[];
  key: string;
  label: string;
  state: string;
  conditions: string[];
};
async function native(action: "list" | "read", stamp?: string, key?: string) {
  let result;
  try {
    result = await chrome.runtime.sendNativeMessage("com.kitshn.kitpass", {
      action,
      stamp,
      key,
    });
  } catch {
    if (stamp) await lock();
    throw new Problem("Connect this extension with the Kitpass CLI first.");
  }
  if (result?.lock) await lock();
  check(result && !result.error, result?.error || "Check Kitshn access.");
  return result;
}
export function SharedView({ page, stamp }: { page?: Target; stamp?: string }) {
  const [list, L] = useState<{ name: string; entries: Row[] }>(),
    [busy, B] = useState(false),
    [status, S] = useState(""),
    [preview, P] =
      useState<Pick<Login, "name" | "username" | "origin" | "id">>();
  async function run(action: () => Promise<void>) {
    B(true);
    S("");
    try {
      await action();
    } catch (e) {
      P(undefined);
      S(message(e));
    } finally {
      B(false);
    }
  }
  async function useLogin(
    { key, oneShot }: Row,
    action: "preview" | "fill" | "copy",
  ) {
    const item = login((await native("read", stamp, key)).item);
    active();
    check(item.id === key, "Refresh shared logins.");
    const { id, name, origin, username } = item;
    if (action === "preview") return P({ id, name, origin, username });
    check(
      oneShot ||
        (preview?.id === id &&
          preview.username === username &&
          preview.origin === origin),
      "The shared login changed. Review it again.",
    );
    if (action === "fill") {
      check(page?.origin === origin, "Open the exact website to fill.");
      await access(page, item);
      S("Filled. Check the form before you submit.");
    } else {
      await navigator.clipboard.writeText(item.password);
      S("Copied to clipboard.");
    }
  }
  return (
    <fieldset disabled={busy} className="tool">
      <h1>Shared logins</h1>
      <p>Kitshn checks access each time you open, copy or fill a login.</p>
      <Button
        className="primary"
        tip="List shared keys through Kitshn."
        onClick={() =>
          run(async () => {
            P(undefined);
            L(undefined);
            L(await native("list", stamp));
          })
        }
      >
        {list ? "Refresh access" : "Check Kitshn access"}
      </Button>
      {status && <p role="status">{status}</p>}
      {!list ? (
        stamp ? null : (
          <p>
            To link Chrome, run <code>kitpass chrome {chrome.runtime.id}</code>{" "}
            with your installed Kitpass CLI.
          </p>
        )
      ) : (
        <>
          <h2>{list.name}</h2>
          {!list.entries.length && <p>No shared logins.</p>}
          {list.entries.map((row) => (
            <div key={row.key}>
              {row.oneShot ? (
                <p>
                  {row.label} · Copy or fill directly. One approval can cover a
                  single read.
                </p>
              ) : (
                <Button
                  tip="Check access and show the website and username."
                  onClick={() => run(() => useLogin(row, "preview"))}
                >
                  {row.label}
                </Button>
              )}
              <small>
                {[row.state, ...row.conditions, ...row.otherAccess]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
              {(row.oneShot || preview?.id === row.key) && (
                <>
                  {preview?.id === row.key && (
                    <p>
                      {preview.name} · {preview.origin} · {preview.username}
                    </p>
                  )}
                  <div className="actions">
                    {page &&
                      (row.oneShot || page.origin === preview?.origin) && (
                        <Button
                          tip="Fill this shared login."
                          onClick={() => run(() => useLogin(row, "fill"))}
                        >
                          Fill
                        </Button>
                      )}
                    <Button
                      tip="Read this shared password from Kitshn now."
                      onClick={() => run(() => useLogin(row, "copy"))}
                    >
                      Copy password
                    </Button>
                  </div>
                </>
              )}
            </div>
          ))}
        </>
      )}
    </fieldset>
  );
}
