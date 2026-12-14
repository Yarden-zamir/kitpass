import { check, message } from "./model";
import {
  ApprovalPending,
  op,
  passkey,
  enforced,
  LoginRequired,
} from "./native";
import { identity, cardName, roomPath, live, type MapState } from "./sharing";

type Entry = {
  cardId: string;
  card: string;
  room: string;
  key: string;
  access: "Copy" | "Ask" | "View only" | "Passkey" | "Passkey + Ask";
};
export type Catalog = {
  entries: Entry[];
  member: string;
  displayName: string;
  strong: boolean;
  scope: string;
};
type Stores = Record<string, { secrets: string[] }>;
export function catalog(proof = false): Catalog {
  const strong = passkey || proof === true;
  return catalogFor(op("state.read", {}, strong), strong);
}
export function catalogFor(map: MapState, strong: boolean): Catalog {
  const member = map.viewer.memberId;
  check(member && member !== "everyone", "Sign in to Kitshn first.");
  check(
    map.pauseMode === "off",
    "Kitshn is paused. Try again after access resumes.",
  );
  // Only the recipe index separates encrypted names from values without returning any values.
  // Intersect it with this Member's visible names and Wires before sending metadata to any UI.
  const stores: Stores = op("deploy.context", {}, strong).stores;
  const entries: Entry[] = [];
  const members = new Map(map.members.map((m) => [m.id, m]));
  // Kitshn can hide a group's leaves. Only exclude approvers known to have none.
  function canAnswer(id: string, seen = new Set<string>()): boolean {
    if (seen.has(id)) return false;
    seen.add(id);
    const member = members.get(id);
    return (
      !member ||
      member.kind === "leaf" ||
      member.memberIds.some((child) => canAnswer(child, seen))
    );
  }
  for (const card of map.cards) {
    const cardId = card.id;
    const room = roomPath(map, card.roomId);
    const meta = card.capabilities.values_meta?.config;
    const grants = card.grants.filter(
      (g) =>
        live(g) &&
        g.level === "control" &&
        (g.leafId === member || g.leafId === "everyone"),
    );
    const covers = (operation: string) =>
      grants.filter(
        (g) =>
          g.ops === null ||
          g.ops.some(
            (o) =>
              o === "*" ||
              o === "secrets.*" ||
              o === operation ||
              (o === "secrets.read.*" && operation.startsWith("secrets.read.")),
          ),
      );
    const runs = (g: (typeof grants)[number]) =>
      !g.asks && (strong || !g.needsPasskey);
    const listGrants = covers("secrets.list");
    const wild = covers("secrets.read.*");
    const lists = listGrants.some(runs);
    const needsProof =
      !strong &&
      [...listGrants, ...wild].some((g) => g.needsPasskey && !g.asks);
    const mayReadPlain = grants.some(
      (g) =>
        runs(g) &&
        (g.ops === null ||
          g.ops.some(
            (o) =>
              o === "*" || o === "values.*" || o.startsWith("values.read."),
          )),
    );
    const start = entries.length;
    // A per-key Wire can name a secret without granting deploy.context on this card.
    const indexed = Object.hasOwn(stores, cardId);
    const names = new Set(
      indexed
        ? stores[cardId].secrets
        : grants.flatMap((g) =>
            (g.ops ?? [])
              .filter(
                (o) => o.startsWith("secrets.read.") && o !== "secrets.read.*",
              )
              .map((o) => o.slice(13)),
          ),
    );

    // A narrow Wire can allow listing but omit the card from deploy.context.
    // secrets.list can include plain values. Only use it when those reads are unavailable.
    if (!indexed && !mayReadPlain && (lists || wild.some(runs))) {
      const { keys } = op("secrets.list", { cardId }, strong) as {
        keys: { key: string; secret: boolean }[];
      };
      for (const item of keys) if (item.secret) names.add(item.key);
    }
    for (const key of names) {
      if (
        !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key) ||
        key.startsWith("KITPASS_")
      )
        continue;
      const operation = "secrets.read." + key;
      const reads = covers(operation).filter(
        (g) => !g.asks || canAnswer(g.asks),
      );
      if (
        !listGrants.some((g) => !g.asks) &&
        !Object.hasOwn(meta?.keys ?? {}, key) &&
        !reads.some((g) => g.ops?.includes(operation) || !g.asks)
      )
        continue;
      const active = reads.filter((g) => !g.needsPasskey || strong);
      const access = active.some((g) => !g.asks)
        ? "Copy"
        : active.length
          ? "Ask"
          : reads.some((g) => !g.asks)
            ? "Passkey"
            : reads.length
              ? "Passkey + Ask"
              : "View only";
      entries.push({ cardId, card: cardName(card), room, key, access });
    }
    if (
      (meta || names.size || needsProof) &&
      !lists &&
      entries.length === start
    )
      entries.push({
        cardId,
        card: cardName(card),
        room,
        key: "",
        access: needsProof ? "Passkey" : "View only",
      });
  }
  entries.sort(
    (a, b) =>
      a.room.localeCompare(b.room) ||
      a.card.localeCompare(b.card) ||
      a.key.localeCompare(b.key),
  );
  const scope = new Bun.CryptoHasher("sha256")
    .update(
      JSON.stringify([
        identity(map),
        strong,
        entries.map(({ access, ...row }) => row),
      ]),
    )
    .digest("hex");
  return {
    entries,
    member,
    displayName: map.viewer.name === member ? "Signed in" : map.viewer.name,
    strong,
    scope,
  };
}

export function useSecret(
  list: Catalog,
  cardId: string,
  key: string,
  request: boolean,
) {
  const row = list.entries.find((e) => e.cardId === cardId && e.key === key);
  check(row, "Refresh Kitshn secrets and select a visible key or card.");
  if (request) {
    check(row.access === "View only", "This key already has a read Wire.");
    const need = key
      ? "an approval Wire at control level for secrets.read." + key + " only"
      : "a control Wire for secrets.list only so I can see the key names";
    const title = JSON.stringify(
      (row.room + " / " + row.card).replace(/[\p{Cc}\p{Cf}]/gu, ""),
    );
    return {
      copy:
        "Please grant Kitshn Member " +
        list.member +
        " " +
        need +
        " on " +
        title +
        ".",
      request: true,
    };
  }
  check(
    key && row.access !== "View only",
    "View only. Copy a Wire request for the card owner first.",
  );
  check(
    !row.access.startsWith("Passkey"),
    "Run kitshn login --passkey and reopen Secrets with --passkey.",
  );
  try {
    const { value } = op("secrets.read", { cardId, key }, list.strong);
    check(typeof value === "string", "Kitshn returned no secret.");
    return { copy: value };
  } catch (error) {
    if (error instanceof ApprovalPending)
      return { notice: error.message + " After approval, repeat this action." };
    throw error;
  }
}

export type CatalogCommand = {
  action: string;
  home?: boolean;
  strong?: boolean;
  scope?: string;
  cardId?: string;
  secretKey?: string;
  access?: Entry["access"];
};
function perform(input: CatalogCommand) {
  const list =
    input.home === true
      ? catalogFor(
          op("state.read", {}, enforced || input.strong === true),
          enforced || input.strong === true,
        )
      : catalog(input.strong);
  if (input.action === "catalog") return { catalog: list };
  check(
    (input.action === "secret" || input.action === "wire-request") &&
      input.scope === list.scope &&
      typeof input.cardId === "string" &&
      typeof input.secretKey === "string",
    "Access changed. Refresh Kitshn secrets.",
  );
  const row = list.entries.find(
    (e) => e.cardId === input.cardId && e.key === input.secretKey,
  );
  check(
    row &&
      (row.access === input.access ||
        (input.access === "Ask" && row.access === "Copy")),
    "Access changed. Refresh Kitshn secrets.",
  );
  return useSecret(
    list,
    input.cardId,
    input.secretKey,
    input.action === "wire-request",
  );
}

export function catalogCommand(input: CatalogCommand) {
  try {
    return perform(input);
  } catch (error) {
    return {
      error: message(error),
      auth: error instanceof LoginRequired ? error.method : undefined,
      lock: input.action !== "catalog" || !!input.scope,
    };
  }
}
