import { check, login, Problem, message, type Login } from "./model";
import { op, shares, managed, passkey, enforced } from "./native";

export const keyPattern = /^KITPASS_[A-F0-9]{32}$/;
const minutes = { "15m": 15, "1h": 60, "24h": 1440 };
type Member = {
  id: string;
  name: string;
  kind: string;
  verifier: string | null;
  externalId?: string | null;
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
export type MapState = {
  zone: string | null;
  pauseMode: string;
  rooms: {
    wires: Wire[];
    id: string;
    name: string;
    parentRoomId?: string | null;
  }[];
  cards: Card[];
  members: Member[];
  viewer: { memberId: string; name: string };
  myAsks: Ask[];
  asksToAnswer: Ask[];
};
export const live = (g: { endsAt: number | null }) =>
  g.endsAt === null || g.endsAt > Date.now();
const broad = (g: Pick<Effective, "ops">) =>
  !g.ops || g.ops.some((o) => ["*", "secrets.*", "secrets.read.*"].includes(o));
export function grantsLogin(g: Effective) {
  return (
    g.level === "control" &&
    live(g) &&
    (broad(g) ||
      g.ops?.some(
        (o) => o.startsWith("secrets.read.") && keyPattern.test(o.slice(13)),
      ))
  );
}
export function roomPath(map: MapState, id: string) {
  const names: string[] = [];
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    const room = map.rooms.find((r) => r.id === id);
    if (!room) break;
    if (room.name?.trim() && room.name !== id) names.unshift(room.name.trim());
    id = room.parentRoomId ?? "";
  }
  return names.join(" / ") || "Kitshn";
}
export function cardName(card: Card) {
  return card.name?.trim() && card.name !== card.id
    ? card.name.trim()
    : "Kitshn";
}
export function identity(map: MapState) {
  const viewer = map.members.find((m) => m.id === map.viewer.memberId);
  return new Bun.CryptoHasher("sha256")
    .update(
      JSON.stringify([
        process.env.KITSHN_SERVER,
        map.zone,
        map.viewer.memberId,
        viewer?.verifier,
        viewer?.externalId,
      ]),
    )
    .digest("hex");
}
export function vaults(strong = false) {
  strong = enforced || strong;
  return visibleVaults(op("state.read", {}, strong), strong);
}
export function visibleVaults(map: MapState, strong: boolean) {
  check(
    map.pauseMode === "off",
    "Kitshn is paused. Try again after access resumes.",
  );
  return map.cards
    .flatMap((card) => {
      if (!card.name?.trim() || card.name === card.id) return [];
      const mine = card.grants.filter(
        (g) =>
          g.leafId === map.viewer.memberId &&
          grantsLogin(g) &&
          (!g.needsPasskey || strong),
      );
      const owner = mine.some((g) => g.ops === null && !g.asks);
      if (
        owner
          ? !privateStore(card, true)
          : !mine.some(
              (g) => g.ops !== null && (!broad(g) || privateStore(card, true)),
            )
      )
        return [];
      const name = cardName(card),
        room = roomPath(map, card.roomId);
      const audience = readers(card)
        .map((g) => g.name)
        .sort();
      const choice = new Bun.CryptoHasher("sha256")
        .update(
          JSON.stringify([
            identity(map),
            strong,
            card.id,
            room,
            name,
            owner,
            audience,
            card.grants.filter(live),
          ]),
        )
        .digest("hex");
      const requiresProof = mine.every(
        (g) => g.needsPasskey || (owner && (g.ops !== null || !!g.asks)),
      );
      return [
        { id: card.id, name, room, choice, owner, audience, requiresProof },
      ];
    })
    .sort(
      (a, b) => a.room.localeCompare(b.room) || a.name.localeCompare(b.name),
    );
}
export function selectedVault(choice: string, strong: boolean) {
  const selected = vaults(strong).find((card) => card.choice === choice);
  check(selected, "Vault access changed. Refresh the list and choose again.");
  return selected;
}
export function context(state?: MapState) {
  check(shares, "Set a dedicated Kitshn vault for shared logins first.");
  const map: MapState = state ?? op("state.read", {});
  const card = map.cards.find((c) => c.id === shares);
  check(card, "The shared vault is unavailable.");
  if (managed) {
    check(
      map.pauseMode === "off",
      "Kitshn is paused. Try again after access resumes.",
    );
    if (
      card.grants.some(
        (g) =>
          g.leafId === map.viewer.memberId &&
          g.ops === null &&
          g.level === "control" &&
          !g.asks &&
          live(g),
      )
    )
      check(
        privateStore(card),
        "Use a dedicated private vault. Check capabilities, grants, previews and offline caching.",
      );
  }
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
export function conflictsWithVault(g: Pick<Effective, "level" | "ops">) {
  return (
    g.level === "control" &&
    g.ops?.some(
      (o) =>
        (o.startsWith("secrets.read.KITPASS_") &&
          !keyPattern.test(o.slice(13))) ||
        (!broad(g) &&
          [
            "secrets.set",
            "secrets.delete",
            "card.*",
            "card.set_capability",
            "card.move",
            "wire.*",
            "wire.set",
          ].includes(o)),
    )
  );
}
export function privateStore(card: Card, dedicated = !!managed) {
  const config = card.capabilities.values_meta?.config;
  return (
    config?.allowInPreviews === false &&
    !Object.entries(config.keys ?? {}).some(
      ([key, meta]) => key.startsWith("KITPASS_") && meta.allowInPreviews,
    ) &&
    !config.offlineCacheTtl &&
    (!dedicated
      ? !card.capabilities.workload
      : Object.keys(card.capabilities).every((key) => key === "values_meta")) &&
    !card.grants.some(
      (g) =>
        live(g) &&
        g.level === "control" &&
        (g.verifier === "everyone" ||
          g.leafId === "everyone" ||
          conflictsWithVault(g)),
    ) &&
    !card.publicView
  );
}
export function readers(card: Card) {
  return card.grants.filter(
    (g) => live(g) && g.level === "control" && broad(g),
  );
}
function fingerprint({ card, map }: ReturnType<typeof context>) {
  return new Bun.CryptoHasher("sha256")
    .update(
      JSON.stringify([
        map.zone,
        card.id,
        card.name,
        card.roomId,
        card.capabilities,
        card.grants.filter(live),
        map.viewer.memberId,
        map.members,
        map.pauseMode,
      ]),
    )
    .digest("hex");
}
// An approval can hide even the site's name. Let the sender and recipient
// match the same login without reading it or using its position in a list.
function shareReference(key: string) {
  const hex = new Bun.CryptoHasher("sha256")
    .update(key)
    .digest("hex")
    .slice(0, 8)
    .toUpperCase();
  return hex.slice(0, 4) + " " + hex.slice(4);
}
export function directory(logins: Pick<Login, "id" | "name">[] = []) {
  const { card, map, wires } = context();
  const titles = new Map(logins.map((item) => [item.id, item.name]));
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
  const mine = card.grants.filter(
    (g) => g.leafId === map.viewer.memberId && g.level === "control" && live(g),
  );
  const canList = mine.some(
    (g) =>
      !g.asks &&
      (!g.needsPasskey || passkey) &&
      (broad(g) || g.ops?.includes("secrets.list") || grantsLogin(g)),
  );
  const keys: { key: string; secret: boolean }[] =
    restricted.size && !canList
      ? []
      : op("secrets.list", { cardId: shares }).keys;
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
  const sourceName = (source: string) =>
    source.startsWith("room:")
      ? roomPath(map, source.slice(5))
      : cardName(card);
  const entries = keys
    .filter((k) => k.secret && keyPattern.test(k.key))
    .map(({ key }) => {
      const meta = card.capabilities.values_meta?.config.keys?.[key];
      const reference = shareReference(key);
      const approval = mine.find(
        (g) => g.asks && (broad(g) || g.ops?.includes("secrets.read." + key)),
      );
      const approver = members.find((m) => m.id === approval?.asks)?.name;
      const title = titles.get(key) || meta?.description?.trim();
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
        reference,
        named: !!title,
        oneShot: !!approval,
        otherAccess: card.grants
          .filter(
            (g) =>
              live(g) &&
              g.ops?.includes("secrets.read." + key) &&
              !wires.some((w) => w.id === g.wireId),
          )
          .map(
            (g) =>
              g.name +
              " via " +
              sourceName(g.on) +
              " · " +
              timed(g.endsAt) +
              " · Manage in Kitshn",
          ),
        label:
          title ||
          [
            cardName(card),
            approver ? "Ask " + approver : "Shared login",
            reference,
          ].join(" · "),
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
    name: cardName(card),
    room: roomPath(map, card.roomId),
    review: fingerprint({ card, map, wires }),
    pause: map.pauseMode,
    readers: readers(card).map((g) => ({
      name: g.name,
      source: sourceName(g.on),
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
        w.asks
          ? "Approver " +
            (members.find((m) => m.id === w.asks)?.name ?? "in Kitshn")
          : "",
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
    "Check the private vault’s capabilities, access, previews and offline cache.",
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
    "Choose a visible Member. Kitpass must see every person in a group. Passkeys need a person.",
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
        (!g.needsPasskey || passkey) &&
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
    return {
      key,
      wireId: result.wireId as string,
      endsAt,
      reference: shareReference(key),
    };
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
  let proof = passkey;
  if (managed) {
    const { card, map } = context();
    const routes = card.grants.filter(
      (g) =>
        live(g) &&
        g.level === "control" &&
        (g.leafId === map.viewer.memberId || g.leafId === "everyone") &&
        (broad(g) || g.ops?.includes("secrets.read." + key)),
    );
    if (!proof && routes.length && routes.every((g) => g.needsPasskey)) {
      check(
        map.members.find((m) => m.id === map.viewer.memberId)?.verifier ===
          "person",
        "Sign in as a person to use a Kitshn passkey.",
      );
      const verified = context(op("state.read", {}, true));
      check(
        identity(verified.map) === identity(map),
        "Kitshn account changed. Refresh shared logins.",
      );
      proof = true;
    }
  }
  const { value } = op("secrets.read", { cardId: shares, key }, proof);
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
