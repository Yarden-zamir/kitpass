// One Kitshn map drives discovery in every client. No vault contents or
// approvals are needed to decide which actions to offer.
import { describeAccount } from "./auth";
import { browse, type Link } from "./catalog";
import { message } from "./model";
import { LoginRequired, managed, passkey } from "./native";
import { identity, visibleVaults } from "./sharing";
import { authority } from "./managed";

export type Home = Awaited<ReturnType<typeof home>>;
type HomeRequest = {
  strong?: boolean;
  viewer?: string;
  scope?: string;
  loadCard?: string;
  resume?: boolean;
};
export async function home({
  strong: requested = false,
  viewer: expected,
  scope: activeScope,
  loadCard,
  resume,
  chrome,
  strict,
}: HomeRequest & { chrome?: Link; strict?: boolean } = {}) {
  const { map, catalog, strong, unlock, notice } = await browse(requested, {
    link: chrome,
    expected,
    resume,
    loadCard,
    strict,
  });
  const viewer = identity(map);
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
  return { account, viewer, vaults, catalog, notice, resumeVault, unlock };
}
export async function homeCommand(input: HomeRequest, chrome?: Link) {
  try {
    return { home: await home({ ...input, chrome, strict: false }) };
  } catch (error) {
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
