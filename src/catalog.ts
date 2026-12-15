import { check, message, Problem } from "./model";
import { contactFields } from "./contact";
import {
  ApprovalPending,
  op,
  lookup,
  enforced,
  vaultProof,
  managed,
  LoginRequired,
  KitshnUnavailable,
} from "./native";
import {
  identity,
  cardName,
  roomPath,
  live,
  privateStore,
  visibleVaults,
  type MapState,
} from "./sharing";

export type Kind = "secret" | "value";
type Card = MapState["cards"][number];
type Source = { cardId: string; card: string; room: string };
export type Entry = Source & {
  kind: Kind;
  key: string;
  access: "Copy" | "Ask" | "View only" | "Passkey" | "Passkey + Ask";
  protected: boolean;
};
type Store = { secrets: string[]; values: string[] };
export type Stores = Record<string, Store>;
export type Catalog = {
  entries: Entry[];
  notice?: string;
  // These are real, named cards. Never invent an item for a hidden key.
  requests: (Source & { access: "View only" | "Load names" })[];
  unlock: boolean;
  destinations: (Source & {
    audience: string[];
    revision: string;
    protected: boolean;
  })[];
  member: string;
  displayName: string;
  strong: boolean;
  scope: string;
};

function assertAccess(map: MapState) {
  if (!map.viewer?.memberId || map.viewer.memberId === "everyone")
    throw new LoginRequired("login");
  check(
    map.pauseMode === "off",
    "Kitshn is paused. Try again after access resumes.",
  );
}
function validKey(key: unknown): key is string {
  return (
    typeof key === "string" &&
    /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key) &&
    !key.startsWith("KITPASS_")
  );
}
const namespace = (kind: Kind) => (kind === "value" ? "values" : "secrets");
const protectedCard = (id?: string) =>
  enforced || (!!managed && id === managed && vaultProof);
const source = (map: MapState, card: Card): Source => ({
  cardId: card.id,
  card: cardName(card),
  room: roomPath(map, card.roomId),
});
function permissions(map: MapState, card: Card, strong: boolean) {
  const mine = card.grants.filter(
    (g) =>
      live(g) && (g.leafId === map.viewer.memberId || g.leafId === "everyone"),
  );
  const grants = mine.filter((g) => g.level === "control");
  const covers = (operation: string, source = grants) =>
    source.filter(
      (g) =>
        g.ops === null ||
        g.ops.some(
          (o) =>
            o === "*" ||
            o === operation ||
            (o.endsWith(".*") && operation.startsWith(o.slice(0, -1))),
        ),
    );
  const runs = (g: (typeof grants)[number]) =>
    !g.asks && (strong || !g.needsPasskey);
  // A member's map can omit group leaves. Only exclude known empty sets.
  function canAnswer(id: string, seen = new Set<string>()): boolean {
    if (seen.has(id)) return false;
    seen.add(id);
    const member = map.members.find((m) => m.id === id);
    return (
      !member ||
      member.kind === "leaf" ||
      member.memberIds.some((child) => canAnswer(child, seen))
    );
  }
  const list = covers("secrets.list");
  const plain = grants.some(
    (g) =>
      runs(g) &&
      (!g.ops ||
        g.ops.some(
          (op) =>
            op === "*" || op === "values.*" || op.startsWith("values.read."),
        )),
  );
  function entry(kind: Kind, key: string): Entry | undefined {
    if (!validKey(key)) return;
    const operation = namespace(kind) + ".read." + key;
    const reads = covers(operation).filter((g) => !g.asks || canAnswer(g.asks));
    if (
      !list.some((g) => !g.asks) &&
      !Object.hasOwn(card.capabilities.values_meta?.config.keys ?? {}, key) &&
      !reads.some((g) => g.ops?.includes(operation) || !g.asks)
    )
      return;
    // Prefer a normal immediate read. A stronger session can also remove an Ask.
    const active = reads.filter(
      (g) => (!g.needsPasskey && !protectedCard(card.id)) || strong,
    );
    const access = active.some((g) => !g.asks)
      ? "Copy"
      : active.length
        ? "Ask"
        : reads.some((g) => !g.asks)
          ? "Passkey"
          : reads.length
            ? "Passkey + Ask"
            : "View only";
    const protectedRead =
      reads.length > 0 &&
      (protectedCard(card.id) ||
        !reads.some((g) => !g.needsPasskey && (access !== "Copy" || !g.asks)));
    return {
      ...source(map, card),
      kind,
      key,
      access,
      protected: protectedRead,
    };
  }
  return {
    strong,
    grants,
    covers,
    canAnswer,
    runs,
    list,
    entry,
    plain,
    safeNames:
      !plain && (list.some(runs) || covers("secrets.read.*").some(runs)),
    seesIndex: covers("deploy.context", mine).some(runs),
  };
}

async function discover(
  strong: boolean,
  withIndex: boolean,
  upgradeFrom?: string,
) {
  const list = () =>
    withIndex
      ? lookup("deploy.context", strong).catch((error: unknown) => ({ error }))
      : undefined;
  // An absent passkey fails locally. Avoid starting a second helper until
  // the optional upgrade confirms the same person.
  const [map, initial] = await Promise.all([
    lookup("state.read", strong),
    upgradeFrom ? undefined : list(),
  ]);
  assertAccess(map);
  check(
    !upgradeFrom || identity(map) === upgradeFrom,
    "Kitshn account changed. Refresh and review access.",
  );
  const index = upgradeFrom ? await list() : initial;
  if (index && "error" in index && index.error instanceof LoginRequired)
    throw index.error;
  return {
    map,
    stores: index && "stores" in index ? index.stores : undefined,
    strong,
  };
}

export type Link = { secrets: boolean; values: boolean };

// Reserved login keys are handled by visibleVaults, including the difference
// between full control (owner) and a wildcard (recipient).
function catalogOp(op: string, values: boolean) {
  if (op === "*" || op === "secrets.list" || op === "secrets.*") return true;
  if (op === "values.*") return values;
  for (const kind of ["secret", "value"] as const) {
    const prefix = namespace(kind) + ".read.";
    if (op.startsWith(prefix) && (kind === "secret" || values)) {
      const key = op.slice(prefix.length);
      return key === "*" || validKey(key);
    }
  }
  return false;
}

// A single Room Wire can cover hundreds of cards. Check the current person's
// passkey once, and only for operations this client is allowed to show.
function canUnlock(map: MapState, link?: Link, vaultsOnly = false) {
  if (
    !map.members.some(
      (m) => m.id === map.viewer.memberId && m.verifier === "person",
    )
  )
    return false;
  const upgradesVault = visibleVaults(map, true).some(
    (v) =>
      (!link || v.id === managed) &&
      (v.requiresProof || (v.id === managed && vaultProof)),
  );
  if (upgradesVault || vaultsOnly || (link && !link.secrets))
    return upgradesVault;
  const showValues = !link || link.values;
  return map.cards.some((card) => {
    const { grants, covers, runs, canAnswer, seesIndex } = permissions(
      map,
      card,
      false,
    );
    if (!grants.length) return false;
    // The name index is a view-level operation. It can be gated even when
    // reading the individual keys needs no proof.
    const opensIndex = !seesIndex && permissions(map, card, true).seesIndex;
    const locked = protectedCard(card.id);
    return grants.some((g) => {
      if (!g.needsPasskey && !locked && !opensIndex) return false;
      if (g.asks && !canAnswer(g.asks)) return false;
      return (g.ops ?? ["*"]).some((op) => {
        if (!catalogOp(op, showValues) || (g.asks && op === "secrets.list"))
          return false;
        // An Ask-only wildcard cannot list names. A specific protected read
        // can be requested once its name is known.
        if (
          g.asks &&
          (op === "*" || op.endsWith(".*")) &&
          !covers("secrets.list").some((grant) => !grant.asks) &&
          !Object.keys(card.capabilities.values_meta?.config.keys ?? {}).length
        )
          return false;
        return opensIndex || locked || !covers(op).some(runs);
      });
    });
  });
}

// Discovery is the only operation allowed to switch routes automatically.
// A saved proof hint is optional. A required proof, selected card, read or
// mutation must never be retried with weaker access.
export async function browse(
  requested: boolean,
  {
    link,
    expected,
    resume,
    loadCard,
    vaultsOnly,
    strict,
  }: {
    link?: Link;
    expected?: string;
    resume?: boolean;
    loadCard?: string;
    vaultsOnly?: boolean;
    strict?: boolean;
  } = {},
) {
  const withIndex = !vaultsOnly && (!link || link.secrets);
  async function load(strong: boolean, upgradeFrom?: string) {
    const result = await discover(strong, withIndex, upgradeFrom);
    check(
      !expected || expected === identity(result.map),
      "Kitshn account changed. Refresh and review access.",
    );
    return {
      ...result,
      unlock: !strong && canUnlock(result.map, link, vaultsOnly),
    };
  }
  type Discovery = Awaited<ReturnType<typeof load>>;
  async function finish(result: Discovery, baseline?: MapState, warning = "") {
    const { map, strong, stores, unlock } = result;
    check(
      !loadCard || expected === identity(map),
      "Refresh before you load names.",
    );
    let ordinaryCheck: Promise<MapState> | undefined;
    function ordinaryMap() {
      if (baseline) return Promise.resolve(baseline);
      // A refresh can start on the passkey route. Verify the same caller
      // before using an ordinary, names-only list for a mixed-access card.
      return (ordinaryCheck ??= discover(false, false, identity(map)).then(
        (r) => r.map,
      ));
    }
    const catalog =
      stores &&
      (await catalogFor(
        map,
        strong,
        stores,
        unlock,
        link && { values: link.values, vault: managed },
        loadCard,
        strong && !strict && !enforced ? ordinaryMap : undefined,
      ));
    const notice =
      withIndex && !catalog
        ? "Could not list Kitshn items. Refresh to try again."
        : warning || catalog?.notice || "";
    if ((loadCard || (withIndex && (strict || enforced))) && !catalog)
      throw new Problem(notice);
    if (warning && catalog) catalog.notice = warning;
    return { map, strong, unlock, catalog, notice };
  }
  const first = enforced || requested === true;
  if (enforced || loadCard || (first && !resume))
    return finish(await load(first));
  // Only a view with a known identity can resume on the stronger route.
  const ordinary = first && expected ? undefined : await load(false);
  if (ordinary && !ordinary.unlock) return finish(ordinary);
  let upgraded: Discovery | undefined;
  try {
    upgraded = await load(true, ordinary && identity(ordinary.map));
    if (withIndex && !upgraded.stores)
      throw new KitshnUnavailable("Protected item index unavailable.");
    return await finish(upgraded, ordinary?.map);
  } catch (error) {
    const expired =
      error instanceof LoginRequired && error.method === "passkey";
    if (!expired && !(error instanceof KitshnUnavailable)) throw error;
    // Proof can expire during a metadata-only secrets.list. Discard that
    // entire index and recheck identity and Pause before returning to normal.
    const fallback = upgraded
      ? await load(false, identity(upgraded.map))
      : (ordinary ?? (await load(false)));
    return finish(
      fallback,
      undefined,
      expired
        ? ""
        : "Could not check protected items. Showing ordinary access. Refresh to try again.",
    );
  }
}

export async function catalog(
  proof = false,
  load?: { cardId: string; scope: string },
) {
  const {
    map,
    catalog: list,
    strong,
  } = await browse(proof, {
    expected: load?.scope,
    loadCard: load?.cardId,
    strict: proof,
  });
  check(list, "Could not list Kitshn items. Refresh to try again.");
  // A CLI user can select a typed key from an earlier "access" listing.
  // Resolve its Wire from this map without listing other plain values again.
  return {
    ...list,
    requireProof: enforced || proof,
    unlocksDestination(name?: string) {
      return (
        list.unlock &&
        map.cards.some((card) => {
          const target = destination(map, card, true);
          return (
            target?.protected &&
            (name === undefined ||
              [target.card, target.room + " / " + target.card].includes(name))
          );
        })
      );
    },
    named(cardId: string, kind: Kind, key: string) {
      const card = map.cards.find((card) => card.id === cardId);
      return card && permissions(map, card, strong).entry(kind, key);
    },
  };
}

function destination(map: MapState, card: Card, strong: boolean) {
  const { grants, runs } = permissions(map, card, strong);
  const owners = grants.filter((g) => g.ops === null && runs(g));
  if (
    !owners.length ||
    !privateStore(card, true) ||
    !card.name?.trim() ||
    card.id === card.name
  )
    return;
  const audience = [
    ...new Set(
      card.grants
        .filter((g) => live(g) && g.level === "control")
        .map((g) => g.name),
    ),
  ].sort();
  const revision = new Bun.CryptoHasher("sha256")
    .update(
      JSON.stringify([
        identity(map),
        source(map, card),
        card.grants.filter(live),
        card.capabilities,
      ]),
    )
    .digest("hex");
  return {
    ...source(map, card),
    audience,
    revision,
    protected: protectedCard(card.id) || owners.every((g) => g.needsPasskey),
  };
}

async function catalogFor(
  map: MapState,
  strong: boolean,
  stores: Stores,
  unlock: boolean,
  chrome?: { values: boolean; vault?: string },
  loadCard?: string,
  ordinaryMap?: () => Promise<MapState>,
): Promise<Catalog> {
  const entries: Entry[] = [],
    requests: Catalog["requests"] = [],
    destinations: Catalog["destinations"] = [];
  const member = map.viewer.memberId;
  const showValues = !chrome || chrome.values;
  if (loadCard) check(showValues, "Choose a visible card with value access.");
  let notice =
    loadCard && !map.cards.some((c) => c.id === loadCard)
      ? "This card is no longer available. Check your Kitshn access."
      : undefined;

  async function collect(card: Card) {
    const cardId = card.id;
    const meta = card.capabilities.values_meta?.config;
    const access = permissions(map, card, strong);
    const { grants, covers, runs, list, entry, seesIndex, plain } = access;
    const wildcard = covers("secrets.read.*");
    const values = covers("values.read.*");
    const indexed = Object.hasOwn(stores, cardId);
    const names = new Map<string, Kind>();
    const ambiguous = new Set<string>();
    const all = list.some(runs);
    const needsProof =
      !strong &&
      !all &&
      [list, wildcard, ...(showValues ? [values] : [])].some(
        (group) =>
          !group.some(runs) && group.some((g) => g.needsPasskey && !g.asks),
      );
    let more = false;
    if (indexed) {
      for (const k of stores[cardId].secrets) names.set(k, "secret");
      for (const k of stores[cardId].values) names.set(k, "value");
    } else if (!seesIndex) {
      // Kitshn omits empty cards from deploy.context, even for owners.
      // A Wire can name a restricted key even when deploy.context omits its card.
      // Conflicting Wires do not establish the stored type.
      for (const g of grants)
        for (const operation of g.ops ?? []) {
          for (const kind of ["secret", "value"] as const) {
            const prefix = namespace(kind) + ".read.";
            if (!operation.startsWith(prefix)) continue;
            const key = operation.slice(prefix.length);
            if (!validKey(key) || ambiguous.has(key)) continue;
            if (names.has(key) && names.get(key) !== kind) {
              names.delete(key);
              ambiguous.add(key);
            } else names.set(key, kind);
          }
        }
      const canList =
        all || wildcard.some(runs) || values.some(runs) || ambiguous.size > 0;
      // A list can include every readable plain value. Only request that form
      // after the person chooses this card. Never return the contents to the UI.
      more = canList && plain && showValues;
      let listing =
        canList && (!plain || loadCard === cardId) ? access : undefined;
      // Stronger permissions can turn a names-only operation into a plain
      // content read. Keep ordinary secrets discoverable without that read.
      if (
        !listing &&
        canList &&
        ordinaryMap &&
        !protectedCard(cardId) &&
        permissions(map, card, false).safeNames
      ) {
        const current = await ordinaryMap();
        const same = current.cards.find((c) => c.id === cardId);
        if (same) {
          const ordinary = permissions(current, same, false);
          if (ordinary.safeNames) listing = ordinary;
        }
      }
      if (listing) {
        try {
          const complete = listing.list.some(listing.runs);
          const { keys } = await lookup("secrets.list", listing.strong, {
            cardId,
          });
          for (const [key, kind] of names) {
            if (
              complete ||
              listing
                .covers(namespace(kind) + ".read." + key)
                .some(listing.runs)
            )
              names.delete(key);
          }
          for (const { key, secret } of keys)
            names.set(key, secret ? "secret" : "value");
          if (complete || listing.strong === strong) more = false;
        } catch (error) {
          if (error instanceof LoginRequired) throw error;
          if (error instanceof KitshnUnavailable && listing.strong && !loadCard)
            throw error;
          if (loadCard === cardId)
            notice =
              "Could not list " +
              cardName(card) +
              ". Check the card in Kitshn and try again.";
          else if (error instanceof KitshnUnavailable)
            notice ??= "Could not list all Kitshn items. Refresh to try again.";
          // Kitshn refuses a wildcard-only list when no keys match it.
          // Other cards and explicit approval Wires are still useful.
        }
      }
    }
    let count = 0;
    for (const [key, kind] of names) {
      if (kind === "value" && !showValues) continue;
      const row = entry(kind, key);
      if (row) {
        entries.push(row);
        count++;
      }
    }
    if (card.name?.trim() && card.name !== card.id) {
      if (more) requests.push({ ...source(map, card), access: "Load names" });
      if (
        !more &&
        !needsProof &&
        !all &&
        !count &&
        ((meta && !seesIndex) || names.size)
      )
        requests.push({ ...source(map, card), access: "View only" });
    }
    if (!chrome || (chrome.values && card.id === chrome.vault)) {
      const target = destination(map, card, strong);
      if (target) destinations.push(target);
    }
  }
  // Limit the number of simultaneous CLI helpers on maps with many narrow grants.
  for (let start = 0; start < map.cards.length; start += 4)
    await Promise.all(map.cards.slice(start, start + 4).map(collect));
  const bySource = (a: Source, b: Source) =>
    a.room.localeCompare(b.room) || a.card.localeCompare(b.card);
  entries.sort((a, b) => bySource(a, b) || a.key.localeCompare(b.key));
  requests.sort(bySource);
  destinations.sort(bySource);
  return {
    entries,
    requests,
    unlock,
    destinations,
    member,
    notice,
    displayName: map.viewer.name === member ? "Signed in" : map.viewer.name,
    strong,
    scope: identity(map),
  };
}

function wireRequest(member: string, row: Source, kind?: Kind, key?: string) {
  const need =
    key && kind
      ? "an approval Wire at control level for " +
        namespace(kind) +
        ".read." +
        key +
        " only"
      : "a control Wire for secrets.list only so I can see the key names";
  const title = JSON.stringify(
    (row.room + " / " + row.card).replace(/[\p{Cc}\p{Cf}]/gu, ""),
  );
  return {
    copy:
      "Please grant Kitshn Member " +
      member +
      " " +
      need +
      " on " +
      title +
      ".",
    request: true,
  };
}

export function useItem(
  list: Awaited<ReturnType<typeof catalog>>,
  cardId: string,
  key: string,
  request: boolean,
  kind?: Kind,
) {
  if (request && !key) {
    const card = list.requests.find(
      (c) => c.cardId === cardId && c.access === "View only",
    );
    check(card, "Choose a card that needs a listing Wire.");
    return wireRequest(list.member, card);
  }
  let row = list.entries.find((e) => e.cardId === cardId && e.key === key);
  if (
    !row &&
    list.requests.some((c) => c.cardId === cardId && c.access === "Load names")
  ) {
    check(
      kind,
      "Add secret or value after the key name. Use kitpass access for the stored type.",
    );
    row = list.named(cardId, kind, key);
  }
  check(row && (!kind || row.kind === kind), "Choose a visible Kitshn item.");
  if (!request && row.access.startsWith("Passkey"))
    return selected(
      {
        action: "secret",
        scope: list.scope,
        cardId,
        kind: row.kind,
        secretKey: key,
        access: row.access,
      },
      true,
    );
  return read(list.member, row, request, list.requireProof || row.protected);
}

function read(member: string, row: Entry, request: boolean, strong: boolean) {
  const { cardId, key, kind, access } = row;
  if (request) {
    check(access === "View only", "This key already has a read Wire.");
    return wireRequest(member, row, kind, key);
  }
  check(
    access !== "View only",
    "View only. Copy a Wire request for the card owner first.",
  );
  check(!access.startsWith("Passkey"), "Use a Kitshn passkey first.");
  try {
    const { value } = op(namespace(kind) + ".read", { cardId, key }, strong);
    check(typeof value === "string", "Kitshn returned no value.");
    return { copy: value };
  } catch (error) {
    if (error instanceof ApprovalPending)
      return { notice: error.message + " After approval, repeat this action." };
    throw error;
  }
}

export type CatalogCommand = {
  action: string;
  strong?: boolean;
  scope?: string;
  cardId?: string;
  secretKey?: string;
  kind?: Kind;
  access?: Entry["access"];
  revision?: string;
  value?: string;
  keys?: string[];
};

async function readFields(input: CatalogCommand) {
  const { cardId, keys } = input;
  check(
    cardId &&
      Array.isArray(keys) &&
      keys.length > 0 &&
      keys.length <= contactFields.length &&
      new Set(keys).size === keys.length &&
      keys.every(validKey),
    "Choose ordinary fields from one card.",
  );
  const strong = protectedCard(cardId) || input.strong === true;
  const map = await lookup("state.read", strong);
  assertAccess(map);
  const card = map.cards.find((c) => c.id === cardId);
  check(
    card && input.scope === identity(map),
    "Kitshn account or card changed. Refresh items.",
  );
  const { entry } = permissions(map, card, strong);
  check(
    keys.every((key) => entry("value", key)?.access === "Copy"),
    "Access changed. Refresh before you fill.",
  );
  // values.read cannot return a secret if a key changed type after selection.
  const values: string[] = [];
  for (let i = 0; i < keys.length; i += 4) {
    const batch = await Promise.all(
      keys
        .slice(i, i + 4)
        .map((key) => lookup("values.read", strong, { cardId, key })),
    );
    for (const { value } of batch) {
      check(
        typeof value === "string" && value.length,
        "A field has no content. Review your selections.",
      );
      values.push(value);
    }
  }
  return { values };
}

// A copy checks this card's live permissions and reads just this key. A change
// elsewhere on the map cannot invalidate this selection or consume an approval.
function selected(input: CatalogCommand, strong: boolean) {
  const map: MapState = op("state.read", {}, strong);
  assertAccess(map);
  const card = map.cards.find((c) => c.id === input.cardId);
  check(
    input.scope === identity(map),
    "Kitshn account changed. Refresh items.",
  );
  if (!card)
    throw new ChangedItem("This card is no longer available. Refresh items.");
  const kind = input.kind ?? "secret";
  check(kind === "value" || kind === "secret", "Choose a secret or value.");
  const key = input.secretKey;
  if (input.action === "wire-request" && !key)
    return wireRequest(map.viewer.memberId, source(map, card));
  check(validKey(key), "Choose a named Kitshn item.");
  const row = permissions(map, card, strong).entry(kind, key);
  const access =
    input.access === "Passkey"
      ? "Copy"
      : input.access === "Passkey + Ask"
        ? "Ask"
        : input.access;
  if (
    !row ||
    !(row.access === access || (access === "Ask" && row.access === "Copy"))
  )
    throw new ChangedItem("Access to this item changed. Refresh items.");
  return read(
    map.viewer.memberId,
    row,
    input.action === "wire-request",
    strong,
  );
}
class ChangedItem extends Problem {}

export async function writeItem(input: CatalogCommand, chromeVault?: string) {
  const strong = protectedCard(input.cardId) || input.strong === true;
  const { map, stores } = await discover(strong, true);
  const card = map.cards.find((c) => c.id === input.cardId);
  const target = card && destination(map, card, strong);
  check(
    stores &&
      target &&
      target.revision === input.revision &&
      (chromeVault === undefined || target.cardId === chromeVault),
    "Card or access changed. Refresh items before saving.",
  );
  const { kind, secretKey: key, value, action } = input;
  check(
    validKey(key),
    "Use letters, numbers and underscores. Start with a letter or underscore. KITPASS_ is reserved.",
  );
  check(kind === "value" || kind === "secret", "Choose a secret or value.");
  const store = Object.hasOwn(stores, target.cardId)
    ? stores[target.cardId]
    : undefined;
  const existing = store?.secrets.includes(key)
    ? "secret"
    : store?.values.includes(key)
      ? "value"
      : undefined;
  check(
    action === "add-item" ? !existing : existing === kind,
    existing
      ? "That key already exists. Choose Update on the existing item."
      : "That key changed. Refresh first.",
  );
  const remove = action === "delete-item";
  check(
    remove || action === "add-item" || action === "update-item",
    "Choose an item action.",
  );
  check(
    remove ||
      (typeof value === "string" && value.length > 0 && value.length <= 32768),
    "Enter a value of 1 to 32,768 characters.",
  );
  try {
    op(
      namespace(kind) + (remove ? ".delete" : ".set"),
      {
        cardId: target.cardId,
        key,
        preview: false,
        ...(remove ? {} : { value }),
      },
      strong,
    );
    return { notice: remove ? "Item deleted." : "Item saved." };
  } catch (error) {
    if (error instanceof ApprovalPending || error instanceof LoginRequired)
      throw error;
    throw new Problem("Change unconfirmed. Refresh before you retry.");
  }
}

export async function catalogCommand(
  input: CatalogCommand,
  chrome?: { values: boolean; vault?: string },
) {
  try {
    if (input.action === "catalog") {
      const { catalog } = await browse(input.strong === true, {
        link: chrome && { secrets: true, values: chrome.values },
        expected: input.scope,
      });
      check(catalog, "Could not list Kitshn items. Refresh to try again.");
      return { catalog };
    }
    if (["add-item", "update-item", "delete-item"].includes(input.action)) {
      check(
        !chrome || (chrome.values && chrome.vault),
        "Choose the linked vault in Kitpass desktop.",
      );
      return await writeItem(input, chrome?.vault);
    }
    if (input.action === "form-values") {
      check(chrome?.values, "Link Chrome with access to plain values.");
      return await readFields(input);
    }
    check(
      input.action === "secret" || input.action === "wire-request",
      "Unknown item action.",
    );
    check(
      input.kind !== "value" || !chrome || chrome.values,
      "Link Chrome with access to values.",
    );
    return selected(
      input,
      (input.action === "secret" && protectedCard(input.cardId)) ||
        enforced ||
        input.strong === true,
    );
  } catch (error) {
    return {
      error: message(error),
      auth: error instanceof LoginRequired ? error.method : undefined,
      lock:
        !(error instanceof ChangedItem) &&
        !(error instanceof LoginRequired && error.method === "passkey") &&
        (input.action === "secret" ||
          input.action === "wire-request" ||
          (input.action === "catalog" && !!input.scope)),
    };
  }
}
