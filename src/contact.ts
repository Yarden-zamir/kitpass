import type { Entry } from "./catalog";

// HTML autocomplete tokens define the destination. A user's key is only a
// suggestion: review each mapping before Kitpass reads anything from Kitshn.
const names: Record<string, string[]> = {
  name: ["Full name", "name"],
  "honorific-prefix": ["Title", "honorific_prefix"],
  "given-name": ["First name", "given_name"],
  "additional-name": ["Middle name", "additional_name"],
  "family-name": ["Last name", "family_name", "surname"],
  "honorific-suffix": ["Suffix", "honorific_suffix"],
  email: ["Email", "email_address"],
  tel: ["Phone", "tel", "phone_number"],
  "tel-country-code": ["Dial code", "tel_country_code"],
  "tel-national": ["National number", "tel_national"],
  "tel-area-code": ["Area code", "tel_area_code"],
  "tel-local": ["Local number", "tel_local"],
  "tel-local-prefix": ["Phone prefix", "tel_local_prefix"],
  "tel-local-suffix": ["Phone suffix", "tel_local_suffix"],
  "tel-extension": ["Phone extension", "tel_extension"],
  organization: ["Company", "organization"],
  "organization-title": ["Job title", "organization_title"],
  "street-address": ["Street address", "address"],
  "address-line1": ["Address line 1", "address_line1", "address_1"],
  "address-line2": ["Address line 2", "address_line2", "address_2"],
  "address-line3": ["Address line 3", "address_line3", "address_3"],
  "address-level1": [
    "State or region",
    "state",
    "region",
    "province",
    "address_level1",
  ],
  "address-level2": ["City", "town", "address_level2"],
  "address-level3": ["District", "address_level3"],
  "address-level4": ["Neighborhood", "address_level4"],
  "postal-code": ["Postal code", "zip", "zip_code"],
  "country-name": ["Country", "country_name"],
  country: ["Country code"],
};
export const contactFields = Object.keys(names);
export type Usage = "work" | "home";
export function fieldName(token: string, usage?: Usage) {
  const label = Object.hasOwn(names, token) ? names[token][0] : token;
  return usage
    ? (usage === "work" ? "Work " : "Home ") + label.toLowerCase()
    : label;
}
function matches(token: string, key: string, usage?: Usage) {
  if (!Object.hasOwn(names, token)) return false;
  const name = key.toLowerCase();
  return names[token].some((alias) => {
    const normalized = alias.toLowerCase().replaceAll(" ", "_");
    if (usage) return name === usage + "_" + normalized;
    return (
      name === normalized ||
      name === "home_" + normalized ||
      name === "work_" + normalized
    );
  });
}
export function contactChoices(
  fields: readonly string[],
  entries: Entry[],
  usage: Record<string, Usage> = {},
) {
  const cards = new Map<string, Entry[]>();
  for (const item of entries) {
    if (item.kind !== "value" || item.access !== "Copy") continue;
    const group = cards.get(item.cardId) ?? [];
    group.push(item);
    cards.set(item.cardId, group);
  }
  return [...cards.values()]
    .map((items) => {
      const mapping: Record<string, string> = {};
      for (const token of fields) {
        const candidates = items.filter((item) =>
          matches(token, item.key, usage[token]),
        );
        if (candidates.length === 1) mapping[token] = candidates[0].key;
      }
      return { label: items[0].room + " / " + items[0].card, items, mapping };
    })
    .sort(
      (a, b) => Object.keys(b.mapping).length - Object.keys(a.mapping).length,
    );
}
