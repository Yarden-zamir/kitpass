import { check, Problem } from "./model";
import { envelope, type Envelope } from "./vault";

export type RecordVersion = { box: Envelope | null; version: number };
export type Write = { box: Envelope; version: number };

// Chrome also injects this self-contained function in an isolated world at the configured Kitshn site.
export async function request(origin: string, write?: Write, token?: string) {
  if (typeof location !== "undefined" && location.origin !== origin)
    return { status: 403, data: null };
  const headers: Record<string, string> = {};
  if (write) {
    headers["x-kitshn-requested"] = "1";
    headers["content-type"] = "application/json";
    headers["if-match"] = '"v' + write.version + '"';
    if (typeof window === "undefined") headers.origin = origin;
  }
  if (token) {
    const colon = token.indexOf(":");
    if (colon < 1) return { status: 401, data: null };
    headers["cf-access-client-id"] = token.slice(0, colon);
    headers["cf-access-client-secret"] = token.slice(colon + 1);
  }
  const response = await fetch(origin + "/_kitshn/kv/me/kitpass", {
    method: write ? "PUT" : "GET",
    headers,
    body: write ? JSON.stringify(write.box) : undefined,
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  return {
    status: response.status,
    data: response.headers.get("content-type")?.includes("application/json")
      ? await response.json()
      : null,
  };
}
export function store(call: (write?: Write) => ReturnType<typeof request>) {
  return async (write?: Write): Promise<RecordVersion> => {
    const { status, data } = await call(write);
    if (
      status === 404 &&
      !write &&
      data?.error?.code === "not-found" &&
      data.error.message === "No key kitpass."
    )
      return { box: null, version: 0 };
    if (status === 409)
      throw new Problem(
        "Another client changed the vault. Lock and unlock again before you edit.",
      );
    if ([401, 403].includes(status))
      throw new Problem("Sign in to Kitshn with access to this site.");
    check(
      status === 200 && Number.isSafeInteger(data?.version) && data.version > 0,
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
    return { box: envelope(data.value), version: data.version };
  };
}
