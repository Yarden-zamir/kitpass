// Dropping this handle closes the pipe and cancels the Kitshn login.
struct LoginAttempt {
    _input: std::process::ChildStdin,
    events: std::sync::mpsc::Receiver<Value>,
    code: String,
}
impl LoginAttempt {
    fn start(strong: bool) -> Option<Self> {
        use std::io::{BufRead, BufReader};
        let mut command = Command::new(companion()?);
        command.arg("--sign-in");
        if strong {
            command.arg("--passkey");
        }
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let input = child.stdin.take()?;
        let output = child.stdout.take()?;
        let (tx, events) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                let Ok(event) = serde_json::from_str(&line) else {
                    break;
                };
                if tx.send(event).is_err() {
                    break;
                }
            }
            let _ = child.wait();
        });
        Some(Self {
            _input: input,
            events,
            code: String::new(),
        })
    }
}

impl Kitpass {
    fn poll_login(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some(attempt) = self.login.as_mut() else {
            return;
        };
        let result = match attempt.events.try_recv() {
            Err(std::sync::mpsc::TryRecvError::Empty) => return,
            Err(_) => json!({"error":"Sign-in stopped. Try again."}),
            Ok(event) if event["code"].is_string() => {
                attempt.code = text(&event["code"]);
                cx.notify();
                return;
            }
            Ok(event) => event,
        };
        self.activity = Instant::now();
        self.login = None;
        self.busy = false;
        self.receive(result, w, cx);
        cx.notify();
    }
    fn connection_panel(&self, cx: &Context<Self>) -> Div {
        let p = self.palette;
        let mut panel = p.card().w(px(470.)).gap_3();
        if let Some(attempt) = &self.login {
            panel = panel.child(title("Finish in your browser")).child(p.muted(
                "Use the browser window that Kitshn opened. Return here after you approve.",
            ));
            if !attempt.code.is_empty() {
                if self.account["name"].is_string() {
                    panel = panel.child(p.muted(format!(
                        "Current Kitshn Member · {}",
                        text(if self.account["email"].is_string() {
                            &self.account["email"]
                        } else {
                            &self.account["name"]
                        })
                    )));
                }
                panel = panel
                    .child(p.muted("Use the same account in both prompts. If the accounts differ, cancel and retry in the matching browser profile. Approve only if the codes match."))
                    .child(title(attempt.code.clone()));
            }
            return panel.child(self.button("cancel-login", "Cancel sign-in", false, cx));
        }
        if self.locked {
            return panel.child(title("Kitpass is locked")).child(self.button(
                "home",
                "Unlock Kitpass",
                true,
                cx,
            ));
        }
        if self.busy {
            return panel.child(title("Checking Kitshn…"));
        }
        if self.auth == "login" {
            panel = panel
                .child(title("Sign in to Kitshn"))
                .child(p.muted("Use a passkey to include protected items."))
                .child(self.button("sign-in", "Sign in with Kitshn", true, cx))
                .child(self.button("passkey-login", "Sign in with a passkey", false, cx));
        } else if self.auth == "passkey" {
            panel = panel.child(title("Verify with Kitshn")).child(self.button(
                "passkey-login",
                "Confirm with passkey",
                true,
                cx,
            ));
        } else {
            panel = panel.child(title("Kitshn unavailable"));
        }
        panel.child(self.button("home", "Check again", false, cx))
    }
    fn chrome_panel(&self, cx: &Context<Self>) -> Div {
        let p = self.palette;
        let linked = &self.directory;
        let current = linked["current"] == true;
        let mut panel = p.card().w(px(470.)).gap_3().child(title("Link Chrome"));
        if linked["vault"] == true
            && let Some(name) = linked["vaultLabel"].as_str()
        {
            panel = panel.child(p.muted(format!("Vault · {name}")));
        }
        if linked["linked"] == true {
            panel = panel
                .child(p.muted(if linked["current"] == true {
                    if linked["secrets"] == true {
                        if linked["values"] == true {
                            "Linked · Secrets and values"
                        } else {
                            "Linked · Secrets only"
                        }
                    } else {
                        "Linked · Vault only"
                    }
                } else {
                    "Connection changed. Link the extension again."
                }))
                .child(self.button("chrome-unlink", "Unlink Chrome", false, cx));
        }
        if linked["suggested"].is_string() {
            panel = panel
                .child(p.muted("Open chrome://extensions. Enable Developer mode and choose Load unpacked for the Kitpass folder."))
                .child(row().gap_2()
                    .child(self.button("copy-extension-path", "Copy folder path", false, cx))
                    .child(self.button("manual-extension", "Use another folder", false, cx)));
        } else if !current {
            panel = panel
                .child(p.muted("In the Kitpass extension, open “Need a link ID?” and copy the ID. Paste it here."))
                .child(self.input("Extension link ID"));
        }
        panel = panel
            .child(p.muted(if linked["vault"] == true {
                "Chrome can use logins in this vault. You can also let it read items across cards and edit items in this vault."
            } else {
                "Choose a vault or allow access to secrets and values across cards."
            }))
            .child(
                p.button(
                    "opt-in",
                    "Allow secrets and values",
                    "Read secrets and values across cards. Only this vault accepts edits.",
                    if self.proof { Tone::On } else { Tone::Default },
                    cx,
                )
                .toggled(self.proof)
                .on_click(cx.listener(|v, _, _, cx| {
                    if !v.busy {
                        v.proof = !v.proof;
                        cx.notify()
                    }
                })),
            );
        if (linked["vault"] == true || self.proof)
            && (!current || self.proof != (linked["values"] == true))
        {
            panel = panel.child(self.button(
                "chrome-link",
                if current {
                    "Update access"
                } else if linked["linked"] == true {
                    "Replace link"
                } else {
                    "Link extension"
                },
                true,
                cx,
            ));
        }
        if current {
            panel = panel.child(p.muted("To use a different extension, unlink this one first."));
        }
        panel.child(self.button("back-home", "Back", false, cx))
    }
}

impl Kitpass {
    fn new_vault_panel(&self, cx: &Context<Self>) -> Div {
        let p = self.palette;
        let rooms = self.directory["rooms"].as_array().unwrap();
        let mut panel=p.card().w(px(470.)).child(row().justify_between().child(title("New login vault")).child(self.button("back-home","Back",false,cx)))
            .child(p.muted("Choose a Room you control. Members with inherited control can read logins. Check each group in Kitshn."));
        for (i, room) in rooms.iter().enumerate() {
            let selected = room["choice"] == self.selected;
            panel = panel.child(
                p.surface().p_3().child(
                    column()
                        .gap_1()
                        .child(
                            row()
                                .justify_between()
                                .child(div().flex_1().child(text(&room["name"])))
                                .child(
                                    p.button(
                                        ("select-room", i),
                                        if selected { "Selected" } else { "Choose" },
                                        "Choose this Room.",
                                        if selected { Tone::On } else { Tone::Default },
                                        cx,
                                    )
                                    .on_click(cx.listener(
                                        move |v, _, _, cx| {
                                            if !v.busy {
                                                v.selected =
                                                    text(&v.directory["rooms"][i]["choice"]);
                                                cx.notify()
                                            }
                                        },
                                    )),
                                ),
                        )
                        .when(room["hidden"] == true, |panel| {
                            panel.child(p.muted(
                                "Kitshn hides some group members. Check access in Kitshn first.",
                            ))
                        })
                        .child(p.muted(format!(
                                "Control Wires · {}",
                                room["audience"]
                                    .as_array()
                                    .unwrap()
                                    .iter()
                                    .map(text)
                                    .collect::<Vec<_>>()
                                    .join(", ")
                            ))),
                ),
            );
        }
        if self.directory["protectedRooms"] == true && self.read("Vault name", cx).is_empty() {
            panel = panel
                .child(p.muted("A Room needs a Kitshn passkey."))
                .child(if self.auth == "passkey" {
                    self.button("passkey-login", "Confirm with passkey", true, cx)
                } else if self.auth == "login" {
                    self.button("sign-in", "Sign in with Kitshn", true, cx)
                } else {
                    self.button("rooms-passkey", "Use passkey", true, cx)
                });
            if rooms.is_empty() {
                return panel;
            }
        }
        if rooms.is_empty() {
            return panel.child(
                p.muted("No eligible Rooms. Ask a Room owner to create a private vault for you."),
            );
        }
        panel = panel.child(self.input("Vault name")).child(p.muted(
            "Kitpass creates an empty card. Review access on the next screen before you connect.",
        ));
        if !self.selected.is_empty() {
            panel = panel.child(self.button("create-vault", "Create empty vault", true, cx));
        }
        panel
    }
}
