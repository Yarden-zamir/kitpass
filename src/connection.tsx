import React, { useRef, useEffect, useState } from "react";
import type { Account } from "./auth";
import { Button } from "./appearance";
import { popup } from "./browser";
import { active, beforeSignIn } from "./session";

export function SignIn({
  member,
  strong,
  verify,
  complete,
}: {
  member?: string;
  strong: boolean;
  verify: (strong?: boolean) => void;
  complete: (result: { account?: Account; error?: string }) => void;
}) {
  const [code, progress] = useState<string>();
  const starting = useRef(false);
  const attempt = useRef<chrome.runtime.Port | undefined>(undefined);
  function cancel() {
    attempt.current?.disconnect();
    attempt.current = undefined;
    progress(undefined);
  }
  useEffect(
    () => () => {
      attempt.current?.disconnect();
    },
    [],
  );
  async function start(passkey: boolean) {
    if (attempt.current || starting.current) return;
    if (popup) {
      void chrome.tabs.create({
        url: chrome.runtime.getURL(
          "index.html?full" + (strong ? "&confirm" : ""),
        ),
      });
      return;
    }
    starting.current = true;
    try {
      await beforeSignIn();
    } catch {
      complete({
        error: "Could not lock Kitpass. Close the vault and try again.",
      });
      return;
    } finally {
      starting.current = false;
    }
    if (attempt.current) return;
    const port = chrome.runtime.connectNative("com.kitshn.kitpass");
    attempt.current = port;
    progress("");
    port.onMessage.addListener((result) => {
      if (attempt.current !== port) return;
      active();
      if (result.code) {
        progress(result.code);
        return;
      }
      cancel();
      complete(result);
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (attempt.current !== port) return;
      cancel();
      complete({
        error: "Kitpass disconnected. Check the desktop link and try again.",
      });
    });
    port.postMessage({ action: "vault.sign-in", strong: passkey });
  }
  if (code !== undefined)
    return (
      <>
        <h1>Finish in your browser</h1>
        <p role="status">Return here after you approve Kitshn sign-in.</p>
        {code && (
          <>
            <p>
              Use {member || "the same account"} in both prompts. If the
              accounts differ, cancel and retry in the matching browser profile.
              Approve only if the codes match.
            </p>
            <code>{code}</code>
          </>
        )}
        <Button
          tip="Stop this sign-in attempt."
          onClick={() => {
            cancel();
            verify();
          }}
        >
          Cancel sign-in
        </Button>
      </>
    );
  return (
    <>
      <h1>{strong ? "Confirm with a passkey" : "Sign in to Kitshn"}</h1>
      {strong && (
        <p>Use {member || "the same account"} in both browser prompts.</p>
      )}
      {popup ? (
        <Button
          tip="Keep Kitpass open during browser sign-in."
          onClick={() => start(strong)}
        >
          Open tab to sign in
        </Button>
      ) : (
        <Button
          className="primary"
          tip="Continue in your browser."
          onClick={() => start(strong)}
        >
          {strong ? "Confirm with passkey" : "Sign in with Kitshn"}
        </Button>
      )}
      <Button tip="Check Kitshn again." onClick={() => verify(false)}>
        {strong ? "Back" : "Try again"}
      </Button>
    </>
  );
}
