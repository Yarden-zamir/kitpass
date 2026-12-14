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
                .child(p.muted("Use your Kitshn account to see your vaults and secrets."))
                .child(self.button("sign-in", "Sign in with Kitshn", true, cx));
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
        let mut panel=p.card().w(px(470.)).gap_3().child(title("Link Chrome"))
            .child(p.muted("Open the Kitpass extension. Copy its link ID and paste it here. Only link your own installation."));
        if linked["linked"] == true {
            panel = panel
                .child(p.muted(if linked["current"] == true {
                    if linked["secrets"] == true {
                        "Linked · Includes secrets across cards"
                    } else {
                        "Linked · Vault only"
                    }
                } else {
                    "Connection changed. Link the extension again."
                }))
                .child(div().text_sm().child(text(&linked["extension"])))
                .child(self.button("chrome-unlink", "Unlink Chrome", false, cx));
        }
        panel = panel
            .child(self.input("Extension link ID"))
            .child(p.muted(if linked["vault"] == true {
                "The extension can open this vault and start Kitshn sign-in."
            } else {
                "Connect a vault first, or allow access to secrets across cards."
            }))
            .child(
                p.button(
                    "opt-in",
                    "Allow secrets across cards",
                    "Also allow access to Kitshn secrets outside this vault.",
                    if self.proof { Tone::On } else { Tone::Default },
                    cx,
                )
                .on_click(cx.listener(|v, _, _, cx| {
                    if !v.busy {
                        v.proof = !v.proof;
                        cx.notify()
                    }
                })),
            );
        if linked["vault"] == true || self.proof {
            panel = panel.child(self.button(
                "chrome-link",
                if linked["linked"] == true {
                    "Replace link"
                } else {
                    "Link extension"
                },
                true,
                cx,
            ));
        }
        panel.child(self.button("back-chrome", "Back", false, cx))
    }
}

impl Kitpass {
    fn new_vault_panel(&self, cx: &Context<Self>) -> Div {
        let p = self.palette;
        let rooms = self.directory["rooms"].as_array().unwrap();
        let mut panel=p.card().w(px(470.)).child(row().justify_between().child(title("New login vault")).child(self.button("home","Back",false,cx)))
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
        if rooms.is_empty() {
            return panel.child(p.muted("No eligible Rooms. Check your passkey session or ask a Room owner to create a private vault for you."));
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
