import {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  type ComponentProps,
} from "react";
import { createPortal } from "react-dom";
import { Palette, X } from "lucide-react";
import themes from "../themes.json";

const preference = "kitpass.appearance";
const modes = { system: "System", light: "Light", dark: "Dark" };
function read() {
  let value = "";
  try {
    value = localStorage.getItem(preference) ?? "";
  } catch {
    /* Use defaults if browser storage is off. */
  }
  const [theme, mode] = value.split(":");
  return {
    theme: Object.hasOwn(themes, theme) ? theme : "ink",
    mode: Object.hasOwn(modes, mode) ? mode : "system",
  };
}
function pop(element: HTMLElement) {
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
    element.animate([{ scale: 0.88 }, { scale: 1 }], {
      duration: 300,
      easing: "cubic-bezier(0.34,1.56,0.64,1)",
    });
}
export function Button({
  tip,
  ...props
}: ComponentProps<"button"> & { tip: string }) {
  return (
    <button
      data-tip={tip}
      {...props}
      onClick={(event) => {
        if (props["aria-pressed"] === false) pop(event.currentTarget);
        props.onClick?.(event);
      }}
    />
  );
}
export function Choice({
  label,
  tip,
  checked,
  change,
}: {
  label: string;
  tip: string;
  checked: boolean;
  change: (value: boolean) => void;
}) {
  return (
    <label className="choice" data-tip={tip}>
      <input
        className="check"
        type="checkbox"
        checked={checked}
        onChange={(e) => {
          if (e.target.checked) pop(e.target);
          change(e.target.checked);
        }}
      />
      {label}
    </label>
  );
}
export function Appearance() {
  const [value, set] = useState(read);
  const [open, toggle] = useState(false);
  const root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = value.theme;
    document.documentElement.dataset.mode = value.mode;
  }, [value]);
  useEffect(() => {
    const reload = (event: StorageEvent) => {
      if (!event.key || event.key === preference) set(read());
    };
    window.addEventListener("storage", reload);
    return () => window.removeEventListener("storage", reload);
  }, []);
  useEffect(() => {
    if (!open) return;
    function dismiss(e: Event) {
      if (!root.current?.contains(e.target as Node)) toggle(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);
  function options(
    field: "theme" | "mode",
    title: string,
    choices: Record<string, string>,
  ) {
    return (
      <div role="group" aria-label={title}>
        <div
          className="caption"
          data-tip={
            field === "theme"
              ? "Choose a color palette."
              : "Choose when to use dark colors."
          }
        >
          {title}
        </div>
        <div className="segments">
          {Object.entries(choices).map(([id, label]) => (
            <Button
              type="button"
              key={id}
              tip={
                id === "system"
                  ? "Follow the system appearance."
                  : "Use " +
                    label +
                    " " +
                    (field === "mode" ? "mode." : "colors.")
              }
              aria-pressed={value[field] === id}
              onClick={() => {
                if (value[field] === id) return;
                const next = { ...value, [field]: id };
                set(next);
                try {
                  localStorage.setItem(
                    preference,
                    next.theme + ":" + next.mode,
                  );
                } catch {
                  /* Retain the choice for this page. */
                }
              }}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div
      className="appearance"
      ref={root}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          toggle(false);
          trigger.current?.focus();
        }
      }}
    >
      <Button
        ref={trigger}
        className="icon"
        aria-label="Appearance"
        tip="Choose a theme and color mode."
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <Palette />
      </Button>
      {open && (
        <section aria-label="Appearance" className="panel">
          <div className="row">
            <h2>Appearance</h2>
            <Button
              className="icon"
              tip="Close appearance settings."
              aria-label="Close appearance"
              onClick={() => {
                toggle(false);
                trigger.current?.focus();
              }}
            >
              <X />
            </Button>
          </div>
          {options(
            "theme",
            "Theme",
            Object.fromEntries(
              Object.entries(themes).map(([key, t]) => [key, t.label]),
            ),
          )}
          {options("mode", "Mode", modes)}
        </section>
      )}
    </div>
  );
}

// A single overlay keeps hints out of scroll containers. Only static help text goes here.
export function Hints() {
  const [anchor, set] = useState<HTMLElement>();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer: number | undefined;
    let keyboard = false;
    const hide = () => {
      window.clearTimeout(timer);
      set(undefined);
    };
    function show(e: Event) {
      if (!(e.target instanceof HTMLElement || e.target instanceof SVGElement))
        return;
      const el = e.target.closest<HTMLElement>("[data-tip]");
      if (!el) return;
      if (e instanceof PointerEvent) {
        if (e.pointerType === "touch" || el.contains(e.relatedTarget as Node))
          return;
        hide();
        timer = window.setTimeout(() => {
          if (el.isConnected) set(el);
        }, 300);
      } else if (keyboard && e.target.matches(":focus-visible")) {
        hide();
        set(el);
      }
    }
    function leave(e: PointerEvent) {
      const el = (e.target as Element).closest?.("[data-tip]");
      if (el && !el.contains(e.relatedTarget as Node)) hide();
    }
    function pointer() {
      keyboard = false;
      hide();
    }
    function key(e: KeyboardEvent) {
      keyboard = e.key === "Tab";
      if (e.key === "Escape" && document.getElementById("hint")) {
        hide();
        e.stopPropagation();
      } else if (e.key !== "Tab") hide();
    }
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerover", show);
    document.addEventListener("pointerout", leave);
    document.addEventListener("focusin", show);
    document.addEventListener("focusout", hide);
    document.addEventListener("pointerdown", pointer);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerover", show);
      document.removeEventListener("pointerout", leave);
      document.removeEventListener("focusin", show);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("pointerdown", pointer);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, []);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!anchor || !node) return;
    const r = anchor.getBoundingClientRect();
    node.style.left =
      Math.max(
        8,
        Math.min(
          innerWidth - node.offsetWidth - 8,
          r.left + (r.width - node.offsetWidth) / 2,
        ),
      ) + "px";
    node.style.top =
      (r.top > node.offsetHeight + 16
        ? r.top - node.offsetHeight - 8
        : r.bottom + 8) + "px";
    const control = anchor.querySelector("input,textarea") ?? anchor;
    control.setAttribute("aria-describedby", "hint");
    return () => control.removeAttribute("aria-describedby");
  }, [anchor]);
  return (
    anchor &&
    createPortal(
      <div className="tooltip" ref={ref} role="tooltip" id="hint">
        {anchor.dataset.tip}
      </div>,
      document.body,
    )
  );
}
