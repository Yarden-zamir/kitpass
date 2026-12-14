// One Kitshn map drives discovery in every client. No vault contents or
// approvals are needed to decide which actions to offer.
import { describeAccount } from "./auth";
import { catalogFor, discover, type Catalog } from "./catalog";
import { check, message } from "./model";
import { enforced, LoginRequired, managed, passkey } from "./native";
import { identity, visibleVaults } from "./sharing";
import { authority } from "./managed";

type Link = { secrets: boolean; values: boolean };
export type Home = Awaited<ReturnType<typeof home>>;
export async function home(
  strong = false,
  chrome?: Link,
  expected?: string,
  activeScope?: string,
  loadCard?: string,
) {
  strong = enforced || strong === true;
  const { map, stores } = await discover(strong, !chrome || chrome.secrets);
  const viewer = identity(map);
  check(
    !expected || viewer === expected,
    "Kitshn account changed. Refresh and review access.",
  );
  const account = describeAccount(map, strong, managed);
  const available = visibleVaults(map, strong);
  const gated = strong
    ? []
    : visibleVaults(map, true).filter(
        (v) => !available.some((a) => a.id === v.id),
      );
  const vaults = [...available, ...gated]
    .filter((v) => !chrome || v.id === managed)
    .map(({ id, name, room, owner, audience, choice, requiresProof }) => ({
      name,
      room,
      owner,
      choice,
      audience: owner ? audience : [],
      connected: id === managed,
      requiresProof: requiresProof || (id === managed && passkey),
      protected:
        !strong &&
        (gated.some((g) => g.id === id) || (id === managed && passkey)),
    }))
    .sort((a, b) => Number(b.connected) - Number(a.connected));
  let catalog: Catalog | undefined;
  let notice = "";
  if (!chrome || chrome.secrets) {
    try {
      check(stores, "Missing item index.");
      check(!loadCard || expected === viewer, "Refresh before you load names.");
      catalog = await catalogFor(
        map,
        strong,
        stores,
        chrome && { values: chrome.values, vault: managed },
        loadCard,
      );
      notice = catalog.notice ?? "";
    } catch (error) {
      if (error instanceof LoginRequired || loadCard) throw error;
      notice = "Could not list Kitshn items. Refresh to try again.";
    }
  }
  let resumeVault = false;
  if (activeScope && managed && (!passkey || strong)) {
    try {
      const current = authority(viewer, map, strong);
      resumeVault = current.scope === activeScope;
      if (!resumeVault && strong && !passkey) {
        const ordinary = authority(viewer, map, false);
        resumeVault =
          current.owner === ordinary.owner && ordinary.scope === activeScope;
      }
    } catch {
      // A removed vault must not make unrelated items inaccessible.
    }
  }
  return { account, viewer, vaults, catalog, notice, resumeVault };
}
export async function homeCommand(
  strong: boolean,
  chrome?: Link,
  expected?: string,
  resume = false,
  activeScope?: string,
  loadCard?: string,
) {
  try {
    return {
      home: await home(strong, chrome, expected, activeScope, loadCard),
    };
  } catch (error) {
    // An expired optional passkey is not an expired Kitshn login. A background
    // refresh can drop the elevated view, never replay the requested action.
    if (
      resume &&
      !loadCard &&
      strong &&
      !enforced &&
      error instanceof LoginRequired &&
      error.method === "passkey"
    )
      return homeCommand(false, chrome, expected, false, activeScope);
    return {
      error: message(error),
      auth:
        error instanceof LoginRequired
          ? passkey && chrome && !chrome.secrets
            ? "passkey"
            : error.method
          : undefined,
    };
  }
}
