import { check, login, Problem, message, type Login } from "./model";
import { op, shares, managed } from "./native";

export const keyPattern = /^KITPASS_[A-F0-9]{32}$/;
const minutes = { "15m": 15, "1h": 60, "24h": 1440 };
type Member = {
  id: string;
  name: string;
  kind: string;
  verifier: string | null;
  memberIds: string[];
};
type Wire = {
  id: string;
  ops: string[] | null;
  who: string;
  whoName: string;
  needsPasskey: boolean;
  level: string;
  asks: string | null;
  endsAt: number | null;
  targetKind: string;
  targetId: string;
};
type Meta = {
  allowInPreviews?: boolean;
  description?: string;
  expiresAt?: number;
  warnBeforeDays?: number;
  rotateUrl?: string;
  rotateAction?: string;
  testAction?: string;
};
type Effective = {
  name: string;
  verifier: string;
  leafId: string;
  on: string;
  wireId: string;
  ops: string[] | null;
  level: string;
  needsPasskey: boolean;
  asks: string | null;
  endsAt: number | null;
};
type Card = {
  roomId: string;
  grants: Effective[];
  id: string;
  name: string;
  publicView: boolean;
  wires: Wire[];
  capabilities: {
    values_meta?: {
      config: {
        keys?: Record<string, Meta>;
        offlineCacheTtl?: string;
        allowInPreviews?: boolean;
      };
    };
    workload?: unknown;
  };
};
type Ask = {
  id: string;
  op: string;
  cardId: string;
  callerName: string;
  approverName: string;
  expiresAt: number;
};
type MapState = {
  pauseMode: string;
  rooms: { id: string; name: string }[];
  cards: Card[];
  members: Member[];
  viewer: { memberId: string };
  myAsks: Ask[];
  asksToAnswer: Ask[];
};
export function vaults(strong?: boolean) {
  const map = op("state.read", {}, strong) as MapState;
  return map.cards
    .filter((card) =>
      card.grants.some(
        (g) =>
          g.leafId === map.viewer.memberId &&
          g.level === "control" &&
          (g.endsAt === null || g.endsAt > Date.now()) &&
          ((g.ops === null && g.asks === null && privateStore(card)) ||
            g.ops?.some(
              (op) =>
                op.startsWith("secrets.read.") && keyPattern.test(op.slice(13)),
            )),
      ),
    )
    .map((card) => ({
      id: card.id,
      name: card.name,
      room: map.rooms.find((r) => r.id === card.roomId)?.name ?? card.roomId,
    }));
}
export function context() {
  check(shares, "Set a dedicated Kitshn vault for shared logins first.");
  const map = op("state.read", {}) as MapState;
  const card = map.cards.find((c) => c.id === shares);
  check(card, "The shared vault is unavailable.");
  const wires = card.wires.filter(
    (w) =>
      w.targetKind === "card" &&
      w.targetId === shares &&
      w.level === "control" &&
      w.ops?.length === 1 &&
      w.ops[0].startsWith("secrets.read.") &&
      keyPattern.test(w.ops[0].slice(13)),
  );
  return { card, map, wires };
}
function timed(endsAt: number | null) {
  return endsAt === null
    ? "Permanent"
    : (endsAt <= Date.now() ? "Expired " : "Until ") +
        new Date(endsAt).toISOString().slice(0, 16).replace("T", " ") +
        " UTC";
}
export function privateStore(card: Card) {
  const config = card.capabilities.values_meta?.config;
  return (
    config?.allowInPreviews === false &&
    !Object.entries(config.keys ?? {}).some(
      ([key, meta]) => key.startsWith("KITPASS_") && meta.allowInPreviews,
    ) &&
    !config.offlineCacheTtl &&
    !card.capabilities.workload &&
    !card.publicView &&
    !readers(card).some((g) => g.verifier === "everyone")
  );
}
export function readers(card: Card) {
  return card.grants.filter(
    (g) =>
      g.level === "control" &&
      (!g.ops ||
        g.ops.some((o) => ["*", "secrets.*", "secrets.read.*"].includes(o))),
  );
}
function fingerprint({ card, map }: ReturnType<typeof context>) {
  return new Bun.CryptoHasher("sha256")
    .update(
      JSON.stringify([
        card.id,
        card.name,
        card.roomId,
        card.capabilities.values_meta,
        readers(card),
        map.members,
        map.pauseMode,
      ]),
    )
    .digest("hex");
}
export function directory() {
  const { card, map, wires } = context();
  // Kitshn omits keys that require an Ask or a stronger session from secrets.list.
  const restricted = new Set(
    card.grants
      .filter(
        (g) =>
          g.leafId === map.viewer.memberId &&
          g.level === "control" &&
          (g.asks || g.needsPasskey) &&
          (g.endsAt === null || g.endsAt > Date.now()),
      )
      .flatMap((g) => g.ops ?? [])
      .filter((o) => o.startsWith("secrets.read."))
      .map((o) => o.slice(13))
      .filter((key) => keyPattern.test(key)),
  );
  let keys: { key: string; secret: boolean }[] = [];
  try {
    keys = op("secrets.list", { cardId: shares }).keys;
  } catch (error) {
    if (!restricted.size) throw error;
  }
  for (const key of keys) restricted.delete(key.key);
  for (const key of restricted) keys.push({ key, secret: true });
  const members = map.members
    .filter((m) => m.id !== "everyone" && m.verifier !== "everyone")
    .map(({ id, name, kind, verifier, memberIds }) => ({
      id,
      name,
      kind: verifier ?? kind,
      memberIds,
    }));
  const entries = keys
    .filter((k) => k.secret && keyPattern.test(k.key))
    .map(({ key }) => {
      const meta = card.capabilities.values_meta?.config.keys?.[key];
      const expiry = meta?.expiresAt;
      const state = expiry
        ? (expiry <= Date.now()
            ? "Expired"
            : expiry - Date.now() <= (meta?.warnBeforeDays ?? 14) * 86400000
              ? "Expires soon"
              : "Active") +
          " · " +
          timed(expiry)
        : "";
      return {
        key,
        label: meta?.description || key.slice(-8),
        state: restricted.has(key)
          ? "Check access to request approval or use a passkey"
          : state,
        rotate: meta?.rotateAction,
        test: meta?.testAction,
        rotateUrl: meta?.rotateUrl,
      };
    });
  const requests = [...map.myAsks, ...map.asksToAnswer]
    .filter((a) => a.cardId === shares)
    .map(({ id, op, callerName, approverName, expiresAt }) => ({
      id,
      op,
      callerName,
      approverName,
      expiresAt,
    }));
  return {
    live: !!managed,
    name: card.name,
    room: map.rooms.find((r) => r.id === card.roomId)?.name ?? card.roomId,
    review: fingerprint({ card, map, wires }),
    pause: map.pauseMode,
    readers: readers(card).map((g) => ({
      name: g.name,
      source: g.on,
      proof: g.needsPasskey,
      asks: g.asks,
      lifetime: timed(g.endsAt),
    })),
    members,
    entries,
    requests,
    wires: wires.map((w) => ({
      id: w.id,
      key: w.ops![0].slice(13),
      who: w.whoName,
      endsAt: w.endsAt,
      description: [
        timed(w.endsAt),
        w.needsPasskey ? "Passkey" : "",
        w.asks ? "Approver " + w.asks : "",
      ]
        .filter(Boolean)
        .join(" · "),
    })),
  };
}
export type Grant = {
  review: string;
  who: string;
  duration: string;
  passkey: boolean;
  approver: string;
};
export function share(entry: Login, grant: Grant) {
  const current = context();
  const { card, map } = current;
  check(
    grant.review === fingerprint(current),
    "The audience changed. Review sharing again.",
  );
  check(
    map.pauseMode === "off" &&
      !readers(card).some((g) => g.verifier === "everyone"),
    "Check Pause and the vault audience.",
  );
  check(
    privateStore(card),
    "Use a private Kitshn vault with previews and offline caching off.",
  );
  const people = new Map(map.members.map((m) => [m.id, m]));
  function audience(id: string, path = new Set<string>()): boolean {
    const m = people.get(id);
    if (!m || path.has(id) || id === "everyone") return false;
    if (m.kind === "leaf")
      return (
        m.verifier !== "everyone" && (!grant.passkey || m.verifier === "person")
      );
    return (
      ["identity", "set"].includes(m.kind) &&
      m.memberIds.length > 0 &&
      m.memberIds.every((child) => audience(child, new Set([...path, id])))
    );
  }
  check(
    audience(grant.who) && (!grant.approver || audience(grant.approver)),
    "Choose a named Member. Passkey access needs a person.",
  );
  check(
    Object.hasOwn(minutes, grant.duration) &&
      typeof grant.passkey === "boolean",
    "Choose 15m, 1h or 24h.",
  );
  if (grant.approver) {
    const eligible = new Set(
      readers(card)
        .filter(
          (g) =>
            g.asks === null && (g.endsAt === null || g.endsAt > Date.now()),
        )
        .map((g) => g.leafId),
    );
    function canApprove(id: string): boolean {
      const member = people.get(id)!;
      return member.kind === "leaf"
        ? eligible.has(id)
        : member.memberIds.some(canApprove);
    }
    check(
      canApprove(grant.approver),
      "Choose an approver who can already read this store without approval.",
    );
  }
  check(
    card.grants.some(
      (g) =>
        g.leafId === map.viewer.memberId &&
        g.level === "control" &&
        g.ops === null &&
        g.asks === null &&
        (g.endsAt === null || g.endsAt > Date.now()),
    ),
    "Sharing requires full store access to review the audience.",
  );
  const key = managed
    ? entry.id
    : "KITPASS_" + crypto.randomUUID().replaceAll("-", "").toUpperCase();
  const { name, origin, username, password } = entry;
  const endsAt =
    Date.now() + minutes[grant.duration as keyof typeof minutes] * 60000;
  try {
    if (managed) {
      const latest = shared(key);
      check(
        latest.name === name &&
          latest.origin === origin &&
          latest.password === password &&
          latest.username === username,
        "Login changed. Review it again.",
      );
    } else
      op("secrets.set", {
        cardId: shares,
        key,
        preview: false,
        value: JSON.stringify({ name, origin, username, password }),
      });
    const result = op("wire.set", {
      targetKind: "card",
      targetId: shares,
      wireId: null,
      who: grant.who,
      level: "control",
      ops: ["secrets.read." + key],
      needsPasskey: grant.passkey,
      asks: grant.approver || null,
      endsAt,
    });
    check(typeof result?.wireId === "string", "Wire not confirmed.");
    const observed = context().wires.find((w) => w.id === result.wireId);
    check(
      observed?.who === grant.who &&
        observed.endsAt === endsAt &&
        observed.asks === (grant.approver || null) &&
        observed.needsPasskey === grant.passkey &&
        observed.ops?.[0] === "secrets.read." + key,
      "Check the Wire in Kitshn.",
    );
    return { key, wireId: result.wireId as string, endsAt };
  } catch (error) {
    throw new Problem(
      "Share incomplete. Check " +
        key +
        " and its Wires before you retry. " +
        message(error),
    );
  }
}
export function shared(key: string) {
  check(shares && keyPattern.test(key), "Choose a shared Kitpass key.");
  const { value } = op("secrets.read", { cardId: shares, key });
  const row = JSON.parse(value);
  return login({ ...row, id: key, favorite: false, note: "" });
}
export function revoke(wireId: string) {
  const { wires } = context();
  check(
    wires.some((w) => w.id === wireId),
    "Select a direct Kitpass Wire.",
  );
  op("wire.delete", { wireId });
  check(
    !context().wires.some((w) => w.id === wireId),
    "Revocation not confirmed. Refresh shared access.",
  );
}
export function removeShared(key: string) {
  check(!managed, "Use revoke to end a Wire. Use remove to delete a login.");
  const { wires } = context();
  check(
    keyPattern.test(key) &&
      !wires.some((w) => w.ops![0] === "secrets.read." + key),
    "Revoke this login’s Wires first.",
  );
  op("secrets.delete", { cardId: shares, key, preview: false });
}

export function requestStatus(id: string) {
  const { map } = context();
  check(
    [...map.myAsks, ...map.asksToAnswer].some(
      (a) => a.id === id && a.cardId === shares,
    ),
    "Refresh the Kitshn Inbox.",
  );
  const { askUrl, state, expiresAt, requestedDuration } = op("ask.read", {
    askId: id,
  });
  check(typeof askUrl === "string", "Check the Kitshn Inbox.");
  const url = new URL(askUrl);
  check(
    url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      url.pathname === "/ask/" + encodeURIComponent(id) &&
      !url.search &&
      !url.hash,
    "Open this request in the Kitshn Inbox.",
  );
  return { url: url.href, state, expiresAt, requestedDuration };
}
export function keyAction(
  key: string,
  kind: "test" | "rotate",
  expected: string,
) {
  const entry = directory().entries.find((e) => e.key === key);
  const action = entry?.[kind];
  check(
    action && action === expected,
    "The Kitshn Action changed. Refresh shared logins.",
  );
  const result = op("action.run", {
    cardId: shares,
    action,
    params: {},
    detach: true,
  });
  check(
    result.kind === "started" && typeof result.jobId === "string",
    "Check the Action in Kitshn Activity before you retry.",
  );
  return "Kitshn started " + action + ". Check Activity for its result.";
}
