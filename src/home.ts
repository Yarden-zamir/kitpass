// One Kitshn map drives discovery in every client. No vault contents or
// approvals are needed to decide which actions to offer.
import { describeAccount } from "./auth";
import { catalogFor, type Catalog } from "./catalog";
import { check, message } from "./model";
import { enforced, LoginRequired, managed, op, passkey } from "./native";
import { identity, visibleVaults, type MapState } from "./sharing";

export type Home = ReturnType<typeof home>;
export function home(
  strong = false,
  chrome?: { secrets: boolean },
  expected?: string,
) {
  strong = enforced || strong === true;
  const map: MapState = op("state.read", {}, strong);
  const viewer = identity(map);
  check(
    !expected || viewer === expected,
    "Kitshn account changed. Refresh and review access.",
  );
  if (map.viewer.memberId === "everyone") throw new LoginRequired("login");
  const account = describeAccount(map, strong, managed);
  check(!account.paused, "Kitshn is paused. Try again after access resumes.");
  const available = visibleVaults(map, strong);
  const gated = strong
    ? []
    : visibleVaults(map, true).filter(
        (v) => !available.some((a) => a.id === v.id),
      );
  const vaults = [...available, ...gated]
    .filter((v) => !chrome || v.id === managed)
    .map(({ id, name, room, owner, audience, choice }) => ({
      name,
      room,
      owner,
      choice,
      audience: owner ? audience : [],
      connected: id === managed,
      protected:
        !strong &&
        (gated.some((g) => g.id === id) || (id === managed && passkey)),
    }))
    .sort((a, b) => Number(b.connected) - Number(a.connected));
  let catalog: Catalog | undefined;
  let notice = "";
  if (!chrome || chrome.secrets) {
    try {
      catalog = catalogFor(map, strong);
    } catch (error) {
      if (error instanceof LoginRequired) throw error;
      notice = "Could not list Kitshn secrets. Refresh to try again.";
    }
  }
  return { account, viewer, vaults, catalog, notice };
}
export function homeCommand(
  strong: boolean,
  chrome?: { secrets: boolean },
  expected?: string,
) {
  try {
    return { home: home(strong, chrome, expected) };
  } catch (error) {
    return {
      error: message(error),
      auth: error instanceof LoginRequired ? error.method : undefined,
    };
  }
}
