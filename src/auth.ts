import { spawn } from "node:child_process";
import { kitshn, op, passkey, managed } from "./native";
import { check, message } from "./model";
import type { MapState } from "./sharing";

export type Account = {
  name: string;
  email?: string;
  kind: string;
  zone: string;
  paused: boolean;
  strong: boolean;
  vault?: string;
};
export function account(strong = passkey, vault?: string): Account {
  const state = op("state.read", {}, strong) as MapState;
  return describeAccount(state, strong, vault);
}
export function describeAccount(
  state: MapState,
  strong: boolean,
  vault?: string,
): Account {
  const viewer = state.members.find((m) => m.id === state.viewer.memberId);
  check(viewer, "Kitshn could not confirm this Member. Check your connection.");
  const card = state.cards.find((c) => c.id === vault);
  return {
    name: state.viewer.name === viewer.id ? "Kitshn Member" : state.viewer.name,
    email:
      viewer.verifier === "person" &&
      viewer.externalId?.includes("@") &&
      !/[\s\p{Cc}\p{Cf}]/u.test(viewer.externalId)
        ? viewer.externalId
        : undefined,
    kind: viewer.verifier || "Member",
    zone: state.zone || "Kitshn",
    paused: state.pauseMode !== "off",
    strong,
    vault: card && card.id !== card.name ? card.name : undefined,
  };
}

// The parent keeps the input pipe open until cancel, lock or close. Only
// Kitshn handles browser redirects, tokens, and the system login store.
export async function signIn(
  strong: boolean,
  progress: (code: string) => void,
) {
  const { executable, path } = kitshn();
  const group = process.platform !== "win32";
  const child = spawn(executable, ["login", ...(strong ? ["--passkey"] : [])], {
    detached: group,
    env: { ...process.env, PATH: path },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let cancelled = false,
    expired = false,
    cloudflared = false,
    missingServer = false,
    badHelper = false,
    mismatch = false,
    challengeExpired = false;
  function stop() {
    if (cancelled) return;
    cancelled = true;
    if (group && child.pid) {
      try {
        process.kill(-child.pid, "SIGTERM");
        return;
      } catch {}
    }
    child.kill();
  }
  const timer = setTimeout(() => {
    expired = true;
    stop();
  }, 12 * 60_000);
  const exit = new Promise<boolean>((resolve) => {
    child.once("error", () => resolve(false));
    child.once("close", (status) => resolve(status === 0));
  });
  process.once("SIGTERM", stop);
  process.stdin.once("end", stop);
  process.stdin.once("data", stop);
  process.stdin.resume();
  let tail = "",
    confirm = false;
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (part: string) => {
    const lines = (tail + part).split("\n");
    tail = lines.pop()!.slice(-512);
    for (const line of lines) {
      if (
        line.includes("login --server") ||
        line.includes("no kitshn server named")
      )
        missingServer = true;
      if (line.includes("KITSHN_CLOUDFLARED names")) badHelper = true;
      if (
        line.includes("cloudflared") &&
        (line.includes("needs cloudflared") ||
          line.includes("not found") ||
          line.includes("install") ||
          line.includes("cannot run") ||
          line.includes("ENOENT"))
      )
        cloudflared = true;
      if (!strong || cancelled) continue;
      if (line.includes("different account than your kitshn login"))
        mismatch = true;
      if (line.includes("passkey login expired")) challengeExpired = true;
      if (line.startsWith("kitshn: confirm your passkey in a browser"))
        confirm = true;
      const code = confirm && /^  code: ([A-Z0-9-]{4,32})\r?$/.exec(line);
      if (code) {
        confirm = false;
        try {
          progress(code[1]);
        } catch {
          stop();
        }
      }
    }
  });
  const success = await exit;
  clearTimeout(timer);
  process.removeListener("SIGTERM", stop);
  process.stdin.removeListener("end", stop);
  process.stdin.removeListener("data", stop);
  process.stdin.pause();
  check(
    success || !mismatch,
    "The browser account differs from your Kitshn login. Use the same account in both prompts.",
  );
  check(
    success || !challengeExpired,
    "The code expired. Start again with the same account in both browser prompts.",
  );
  check(!expired, "Sign-in timed out. Start again.");
  check(!cancelled, "Sign-in cancelled.");
  check(
    success || !missingServer,
    "Join this computer to a Kitshn server first.",
  );
  check(
    success || !badHelper,
    "Check the cloudflared path in KITSHN_CLOUDFLARED.",
  );
  check(!cloudflared || success, "Install cloudflared to sign in with Kitshn.");
  check(
    success,
    "Kitshn did not complete sign-in. Check the browser and try again.",
  );
  try {
    return { account: account(strong, managed) };
  } catch (error) {
    return { error: "Could not verify the new session. " + message(error) };
  }
}
