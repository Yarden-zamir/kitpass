import { check, Problem } from "./model";
import { op, ApprovalPending, passkey } from "./native";
import {
  conflictsWithVault,
  identity,
  roomPath,
  live,
  vaults,
  type MapState,
} from "./sharing";

function rooms(strong: boolean, map: MapState = op("state.read", {}, strong)) {
  check(
    map.pauseMode === "off",
    "Kitshn is paused. Try again after access resumes.",
  );
  const members = new Map(map.members.map((m) => [m.id, m]));
  const myWires = new Set(
    map.cards.flatMap((c) =>
      c.grants
        .filter((g) => g.leafId === map.viewer.memberId && live(g))
        .map((g) => g.wireId),
    ),
  );
  function group(id: string) {
    const ids = new Set([id]);
    let hidden = false;
    for (const key of ids) {
      const member = members.get(key);
      if (!member) hidden = true;
      else for (const child of member.memberIds) ids.add(child);
    }
    return { ids, hidden };
  }
  return map.rooms
    .flatMap((room) => {
      // The built-in Room supplies inherited Wires but cannot contain cards.
      if (room.id === "kitshn") return [];
      const wires = map.rooms
        .filter((r) => [room.id, room.parentRoomId, "kitshn"].includes(r.id))
        .flatMap((r) => r.wires)
        .filter(live);
      const access = wires.map((w) => ({ ...group(w.who), w }));
      if (
        access.some(
          ({ ids, w }) => ids.has("everyone") || conflictsWithVault(w),
        )
      )
        return [];
      // A non-admin can see a group Wire without the intermediate identity.
      // Show uncertain group access for server confirmation, never as proof.
      const owners = access.filter(
        ({ w }) =>
          w.level === "control" &&
          w.ops === null &&
          !w.asks &&
          (!w.needsPasskey || strong),
      );
      const confirmed = owners.some(
        ({ ids, w }) => ids.has(map.viewer.memberId) || myWires.has(w.id),
      );
      if (!confirmed && !owners.some(({ hidden }) => hidden)) return [];
      const hidden = access.some((a) => a.hidden);
      const name = roomPath(map, room.id);
      const audience = [
        ...new Set(
          wires.filter((w) => w.level === "control").map((w) => w.whoName),
        ),
      ].sort();
      const names = map.cards
        .filter((c) => c.roomId === room.id)
        .map((c) => c.name);
      const choice = new Bun.CryptoHasher("sha256")
        .update(
          JSON.stringify([
            process.env.KITSHN_SERVER,
            map.zone,
            map.viewer.memberId,
            strong,
            room.id,
            name,
            wires,
            access.map((a) => [...a.ids].sort()),
            hidden,
            confirmed,
          ]),
        )
        .digest("hex");
      return [{ id: room.id, choice, name, audience, names, hidden }];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
export function roomChoices(strong = passkey, viewer?: string) {
  const map: MapState = op("state.read", {}, strong);
  check(
    !viewer || identity(map) === viewer,
    "Kitshn account changed. Check your session again.",
  );
  const visible = rooms(strong, map);
  const protectedRooms =
    !strong &&
    map.members.some(
      (m) => m.id === map.viewer.memberId && m.verifier === "person",
    ) &&
    rooms(true, map).length > visible.length;
  return {
    protectedRooms,
    rooms: visible.map(({ choice, name, audience, hidden }) => ({
      choice,
      name,
      audience,
      hidden,
    })),
  };
}
export function createVault(choice: string, raw: string, strong = passkey) {
  const name = raw.trim();
  check(
    name && name.length <= 120 && !/[\p{Cc}\p{Cf}]/u.test(name),
    "Choose a vault name of 1 to 120 characters.",
  );
  const room = rooms(strong).find((r) => r.choice === choice);
  check(room, "Room access changed. Choose the Room again.");
  check(
    !room.names.some((n) => n.toLowerCase() === name.toLowerCase()),
    "That card already exists. Refresh your vault list.",
  );
  let card;
  try {
    card = op(
      "card.create",
      {
        name,
        roomId: room.id,
        placeId: null,
        capabilities: { values_meta: { allowInPreviews: false } },
      },
      strong,
    );
  } catch (error) {
    if (error instanceof ApprovalPending) throw error;
    throw new Problem(
      "Creation unconfirmed. Check the Room and refresh the vault list before you retry.",
    );
  }
  try {
    const list = vaults(strong);
    check(
      list.some((c) => c.id === card.cardId && c.owner),
      "",
    );
    return { vaults: list, created: name };
  } catch {
    throw new Problem(
      "Kitshn created the empty card. Check its access in Kitshn before you connect.",
    );
  }
}
