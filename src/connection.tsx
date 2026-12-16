import React, { useRef, useEffect, useState } from "react";
import { User } from "lucide-react";
import type { Account } from "./auth";
import { Button } from "./appearance";
import { popup } from "./browser";
import { active, beforeSignIn } from "./session";

export function SignIn({
  member,
  strong,
  startConfirmation,
  openConfirmation,
  verify,
  complete,
}: {
  member?: string;
  strong: boolean;
  startConfirmation: boolean;
  openConfirmation?: () => void;
  verify: (strong?: boolean) => void;
  complete: (result: { account?: Account; error?: string }) => void;
}) {
  const [code, progress] = useState<string>();
  const starting = useRef<AbortController | undefined>(undefined);
  const attempt = useRef<chrome.runtime.Port | undefined>(undefined);
  function cancel() {
    starting.current?.abort();
    starting.current = undefined;
    attempt.current?.disconnect();
    attempt.current = undefined;
    progress(undefined);
  }
  useEffect(() => {
    if (startConfirmation) void start(true);
    return () => {
      starting.current?.abort();
      attempt.current?.disconnect();
    };
  }, []);
  async function start(passkey: boolean) {
    if (attempt.current || starting.current) return;
    if (popup) {
      if (passkey && openConfirmation) return openConfirmation();
      void chrome.tabs.create({
        url: chrome.runtime.getURL("index.html?full"),
      });
      return;
    }
    const pending = new AbortController();
    starting.current = pending;
    progress("");
    try {
      await beforeSignIn();
    } catch {
      if (pending.signal.aborted) return;
      progress(undefined);
      complete({
        error: "Could not lock Kitpass. Close the vault and try again.",
      });
      return;
    } finally {
      if (starting.current === pending) starting.current = undefined;
    }
    if (pending.signal.aborted || attempt.current) return;
    const port = chrome.runtime.connectNative("com.kitshn.kitpass");
    attempt.current = port;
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
        <p role="status">
          Approve in the browser window Kitshn opened, then return here.
        </p>
        {code && (
          <>
            {member && (
              <div className="account-chip">
                <User />
                <span>{member}</span>
              </div>
            )}
            <code className="verify-code">{code}</code>
            <p>
              Match this code before approving, and use{" "}
              {member || "the same account"} in both prompts. If the accounts
              differ, cancel and retry in the matching browser profile.
            </p>
          </>
        )}
        <Button
          className="quiet"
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
        <div className="account-chip">
          <User />
          <span>Use {member || "the same account"} in both browser prompts.</span>
        </div>
      )}
      {!strong && !popup && <p>Use a passkey to include protected items.</p>}
      {popup ? (
        <Button
          tip="Keep Kitpass open during browser sign-in."
          onClick={() => start(strong)}
        >
          {strong ? "Open tab to confirm" : "Open tab to sign in"}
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
      {!strong && !popup && (
        <Button
          tip="Include protected items in this sign-in."
          onClick={() => start(true)}
        >
          Sign in with a passkey
        </Button>
      )}
      <Button
        className="quiet"
        tip="Check Kitshn again."
        onClick={() => verify(false)}
      >
        {strong ? "Back" : "Try again"}
      </Button>
    </>
  );
}
