import React, { useState } from "react";
import { Button } from "./appearance";
import { contactChoices, fieldName, type Usage } from "./contact";
import type { Entry } from "./catalog";

export function ContactReview({
  origin,
  fields,
  usage,
  entries,
  busy,
  cancel,
  fill,
}: {
  origin: string;
  fields: readonly string[];
  usage: Record<string, Usage>;
  entries: Entry[];
  busy: boolean;
  cancel: () => void;
  fill: (mapping: Record<string, Entry>) => void;
}) {
  const cards = contactChoices(fields, entries, usage);
  const [choice, choose] = useState(0);
  const [selection, select] = useState(cards[0]?.mapping ?? {});
  const card = cards[choice];
  if (!card)
    return (
      <Button tip="Return to your items." onClick={cancel}>
        Back to items
      </Button>
    );
  const selected: Record<string, Entry> = {};
  for (const field of fields) {
    const item = card.items.find((item) => item.key === selection[field]);
    if (item) selected[field] = item;
  }
  const count = Object.keys(selected).length;
  return (
    <form
      className="contact-review"
      onSubmit={(e) => {
        e.preventDefault();
        if (count) fill(selected);
      }}
    >
      <div className="row">
        <h2>Review form</h2>
        <Button
          tip="Leave the page unchanged."
          type="button"
          disabled={busy}
          onClick={cancel}
        >
          Cancel
        </Button>
      </div>
      <p>
        <bdi>{origin}</bdi> can read the fields you fill. Kitpass never submits
        the form.
      </p>
      {cards.length > 1 ? (
        <label className="source">
          From
          <select
            aria-label="Use values from"
            disabled={busy}
            value={choice}
            onChange={(e) => {
              const i = Number(e.target.value);
              choose(i);
              select(cards[i].mapping);
            }}
          >
            {cards.map((card, i) => (
              <option key={i} value={i}>
                {card.label}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <strong>{card.label}</strong>
      )}
      <div className="choices" role="group" aria-label="Contact fields">
        {fields.map((field) => (
          <label key={field}>
            {fieldName(field, usage[field])}
            <select
              disabled={busy}
              value={selection[field] ?? ""}
              onChange={(e) =>
                select({ ...selection, [field]: e.target.value })
              }
            >
              <option value="">Skip</option>
              {card.items.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.key}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <Button
        className="primary"
        disabled={!count || busy}
        tip="Read and insert the selected plain values."
      >
        {busy
          ? "Filling…"
          : count
            ? "Fill " +
              count +
              (count < fields.length ? " of " + fields.length : "") +
              (fields.length === 1 ? " field" : " fields")
            : "Choose fields"}
      </Button>
    </form>
  );
}
