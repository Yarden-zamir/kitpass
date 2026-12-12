import { check, Problem } from "./model";
import { envelope, type Envelope } from "./vault";

type Identity = { principal?: string };
export type RecordVersion = Identity & {
  box: Envelope | null;
  version: number;
};
export type Write = Identity & { box: Envelope; version: number };

// Chrome also injects this self-contained function in an isolated world at the configured Kitshn site.
export async function request(
  origin: string,
  write?: Write | null,
  token?: string | null,
  card = false,
  strong = false,
) {
  if (typeof location !== "undefined" && location.origin !== origin)
    return { status: 403, data: null };
  const headers: Record<string, string> = {};
  if (token) {
    const colon = token.indexOf(":");
    if (colon < 1) return { status: 401, data: null };
    headers["cf-access-client-id"] = token.slice(0, colon);
    headers["cf-access-client-secret"] = token.slice(colon + 1);
  }
  const me = await fetch(origin + "/_kitshn/me", {
    headers,
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  const identity = me.ok ? await me.json() : null;
  const principal = identity?.principalId;
  if (
    identity?.signedIn !== true ||
    identity.canUse !== true ||
    typeof principal !== "string" ||
    !principal ||
    (write && write.principal !== principal) ||
    (strong && identity.passkey !== true)
  )
    return { status: 403, data: null };
  if (write) {
    headers["x-kitshn-requested"] = "1";
    headers["content-type"] = "application/json";
    headers["if-match"] = '"v' + write.version + '"';
    if (typeof window === "undefined") headers.origin = origin;
  }
  const response = await fetch(
    origin + (card ? "/_kitshn/kv/kitpass" : "/_kitshn/kv/me/kitpass"),
    {
      method: write ? "PUT" : "GET",
      headers,
      body: write ? JSON.stringify(write.box) : undefined,
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    },
  );
  return {
    principal,
    status: response.status,
    data: response.headers.get("content-type")?.includes("application/json")
      ? await response.json()
      : null,
  };
}
export function store(
  call: (
    write?: Write,
  ) => Promise<{ status: number; principal?: string; data: unknown }>,
) {
  return async (write?: Write): Promise<RecordVersion> => {
    const { status, data, principal } = (await call(write)) as {
      status: number;
      principal?: string;
      data: {
        error?: { code: string; message: string };
        version: number;
        value: Record<string, unknown>;
      } | null;
    };
    if (
      status === 404 &&
      !write &&
      data?.error?.code === "not-found" &&
      data.error.message === "No key kitpass."
    )
      return { principal, box: null, version: 0 };
    if (status === 409)
      throw new Problem(
        "Another client changed the vault. Lock and unlock again before you edit.",
      );
    if ([401, 403].includes(status))
      throw new Problem("Sign in to Kitshn with access to this site.");
    check(
      status === 200 &&
        data &&
        Number.isSafeInteger(data?.version) &&
        data.version > 0,
      "Check your Kitshn connection and reload the vault.",
    );
    if (write)
      check(
        data.version === write.version + 1 &&
          Object.entries(write.box).every(
            ([name, value]) => data.value?.[name] === value,
          ),
        "Save unconfirmed. Reload the vault.",
      );
    return { principal, box: envelope(data.value), version: data.version };
  };
}

export function matches(a: RecordVersion, b: RecordVersion) {
  return (
    a.principal === b.principal &&
    a.version === b.version &&
    (a.box === b.box ||
      (!!a.box &&
        !!b.box &&
        Object.entries(a.box).every(([k, v]) => Reflect.get(b.box!, k) === v)))
  );
}

export class StaleVault extends Problem {}
export async function update(
  sync: ReturnType<typeof store>,
  previous: RecordVersion,
  box: Envelope,
) {
  if (!matches(previous, await sync()))
    throw new StaleVault(
      "The account or vault changed. Lock and unlock again.",
    );
  return sync({
    version: previous.version,
    principal: previous.principal,
    box,
  });
}
