impl Kitpass {
    fn access_panel(&self, cx: &Context<Self>) -> Div {
        let p = self.palette;
        let d = &self.directory;
        let mut body = column()
            .child(
                row()
                    .justify_between()
                    .child(title(if self.screen == Share {
                        "Share a saved login"
                    } else {
                        "Shared logins"
                    }))
                    .child(self.button("cancel", "Back", false, cx)),
            )
            .child(p.muted(format!(
                "{}  /  {}    ·    {}",
                text(&d["room"]),
                text(&d["name"]),
                match d["pause"].as_str() {
                    Some("off") => "Active",
                    Some("pause") => "Paused",
                    _ => "Lockdown",
                }
            )));
        if self.screen == Share {
            let mut panel=p.card().child(title(self.share_title.clone()))
       .child(p.muted(if d["live"]==true {"This Wire grants access to this login and future edits. This Wire excludes notes. The timer ends only this Wire."}else{"Kitshn stores a copy without notes. The timer ends this Wire only. Copies and other grants can remain."}));
            let members = d["members"].as_array().unwrap();
            let input = self.read("Find a member", cx);
            let query = input.trim().to_lowercase();
            let ambiguous = |m: &Value| {
                members.iter().any(|other| {
                    other["id"] != m["id"]
                        && other["name"] == m["name"]
                        && other["kind"] == m["kind"]
                })
            };
            let label = |m: &Value| {
                let name = text(&m["name"]);
                if members
                    .iter()
                    .any(|other| other["id"] != m["id"] && other["name"] == m["name"])
                {
                    format!("{name} ({})", text(&m["kind"]))
                } else {
                    name
                }
            };
            let recipient = members.iter().find(|m| m["id"] == self.who);
            panel = panel.child(self.input("Find a member"));
            let mut duplicate = false;
            for (i, m) in members
                .iter()
                .enumerate()
                .filter(|(_, m)| {
                    text(&m["name"]).to_lowercase().contains(&query) || m["id"] == input.trim()
                })
                .filter(|(_, m)| {
                    let needs_id = ambiguous(m) && m["id"] != input.trim();
                    duplicate |= needs_id;
                    !needs_id
                })
                .take(4)
            {
                let id = text(&m["id"]);
                let mut line = row().child(
                    p.muted(format!("{} · {}", text(&m["name"]), text(&m["kind"])))
                        .flex_1()
                        .min_w_0()
                        .truncate(),
                );
                for (action, verb, selected) in [
                    ("who", "Give access", id == self.who),
                    ("asks", "Ask first", id == self.approver),
                ] {
                    let member = id.clone();
                    line = line.child(
                        p.button(
                            (action, i),
                            verb,
                            if action == "who" {
                                "Choose the recipient."
                            } else {
                                "Require this Member’s approval."
                            },
                            if selected {
                                Tone::Selected
                            } else {
                                Tone::Default
                            },
                            cx,
                        )
                        .toggled(selected)
                        .accessibility_label(format!("{verb} · {}", label(m)))
                        .on_click(cx.listener(move |v, _, _, cx| {
                            let target = if action == "who" {
                                &mut v.who
                            } else {
                                &mut v.approver
                            };
                            if target == &member {
                                target.clear()
                            } else {
                                *target = member.clone()
                            }
                            cx.notify();
                        })),
                    );
                }
                panel = panel.child(line);
            }
            if duplicate {
                panel = panel.child(p.muted(
                    "Several members share a name. Paste the member ID from Kitshn to choose one.",
                ));
            }
            let mut timing = row();
            for span in ["15m", "1h", "24h"] {
                timing = timing.child(
                    p.button(
                        span,
                        span,
                        "Choose when this Wire ends.",
                        if self.duration == span {
                            Tone::Selected
                        } else {
                            Tone::Default
                        },
                        cx,
                    )
                    .on_click(cx.listener(move |v, _, _, cx| {
                        v.duration = span;
                        cx.notify()
                    })),
                );
            }
            panel = panel.child(
                timing.child(
                    p.button(
                        "proof",
                        "Passkey",
                        "Require Kitshn passkey proof.",
                        if self.proof { Tone::On } else { Tone::Default },
                        cx,
                    )
                    .on_click(cx.listener(|v, _, _, cx| {
                        v.proof = !v.proof;
                        cx.notify()
                    })),
                ),
            );
            if !self.approver.is_empty() {
                panel = panel.child(p.muted(
                    "An approver can give broader or longer access through a separate Wire.",
                ));
            }
            for r in d["readers"].as_array().unwrap() {
                panel = panel.child(p.muted(format!(
                    "Store access · {} via {} · {}",
                    text(&r["name"]),
                    text(&r["source"]),
                    text(&r["lifetime"])
                )));
            }
            if let Some(member) = recipient {
                let summary = format!(
                    "{} · read one login for {} · {} · {}",
                    label(member),
                    self.duration,
                    if self.proof {
                        "Passkey required"
                    } else {
                        "No added passkey"
                    },
                    if self.approver.is_empty() {
                        "No approver".to_owned()
                    } else {
                        format!(
                            "Ask {}",
                            members
                                .iter()
                                .find(|m| m["id"] == self.approver)
                                .map(label)
                                .unwrap_or_default()
                        )
                    }
                );
                panel = panel
                    .child(div().font_weight(FontWeight::BOLD).child(summary))
                    .child(self.button("share", "Share this login", true, cx));
            }
            return body.child(panel);
        }
        body=body.child(p.muted("Kitshn checks the Wire at each read. Removing one Wire leaves all other grants in place."))
      .child(self.button("shares","Refresh access",false,cx));
        let entries = d["entries"].as_array().unwrap();
        if entries.is_empty() {
            body = body.child(p.card().child(title("No shared logins")).child(
                p.muted("Select Share beside a saved login to give a Member temporary access."),
            ))
        }
        for (i, item) in entries.iter().enumerate() {
            let key = text(&item["key"]);
            let mut panel = p.card().child(
                row()
                    .justify_between()
                    .child(title(text(&item["label"])))
                    .child(
                        p.button(
                            ("shared", i),
                            "Copy password",
                            "Read this shared password from Kitshn now.",
                            Tone::Action,
                            cx,
                        )
                        .on_click(cx.listener({
                            let key = key.clone();
                            move |v, _, w, cx| {
                                if !v.busy {
                                    v.selected = key.clone();
                                    v.perform("shared", w, cx)
                                }
                            }
                        })),
                    ),
            );
            let info = &d["info"];
            if item["named"] == true && rows(&d["wires"]).iter().any(|wire| wire["key"] == key) {
                panel =
                    panel.child(p.muted(format!("Share reference {}", text(&item["reference"]))));
            }
            if let Some(grants) = item["otherAccess"].as_array() {
                for g in grants {
                    panel = panel.child(p.muted(text(g)));
                }
            }
            if item["oneShot"] == true {
                panel=panel.child(p.muted("Use Copy password to request access. After approval, copy again to use one read."));
            } else if info["key"] == key {
                panel = panel.child(p.muted(format!(
                    "{} · {} · {}",
                    text(&info["name"]),
                    text(&info["origin"]),
                    text(&info["username"])
                )));
            } else {
                panel = panel.child(
                    p.button(
                        ("identify", i),
                        "Show account",
                        "Check access and read the site and username.",
                        Tone::Default,
                        cx,
                    )
                    .on_click(cx.listener({
                        let key = key.clone();
                        move |v, _, w, cx| {
                            if !v.busy {
                                v.selected = key.clone();
                                v.perform("identify", w, cx)
                            }
                        }
                    })),
                );
            }
            if !text(&item["state"]).is_empty() {
                panel = panel.child(p.muted(text(&item["state"])))
            }
            for (property, action, verb) in
                [("test", "test", "Test"), ("rotate", "rotate-key", "Rotate")]
            {
                if let Some(name) = item[property].as_str() {
                    let key = key.clone();
                    panel = panel.child(
                        row()
                            .child(p.muted(format!("Kitshn Action · {name}")))
                            .child(
                                p.button(
                                    (action, i),
                                    verb,
                                    "Start this Kitshn Action.",
                                    Tone::Default,
                                    cx,
                                )
                                .on_click(cx.listener(
                                    move |v, _, w, cx| {
                                        if !v.busy {
                                            v.selected = key.clone();
                                            v.perform(action, w, cx)
                                        }
                                    },
                                )),
                            ),
                    );
                }
            }
            for (j, wire) in d["wires"]
                .as_array()
                .unwrap()
                .iter()
                .enumerate()
                .filter(|(_, wire)| wire["key"] == key)
            {
                let id = text(&wire["id"]);
                panel = panel.child(
                    row()
                        .child(
                            column()
                                .flex_1()
                                .child(text(&wire["who"]))
                                .child(p.muted(text(&wire["description"]))),
                        )
                        .child(
                            p.button(
                                ("revoke", j),
                                "Revoke",
                                "Withdraw only this direct Wire.",
                                Tone::Danger,
                                cx,
                            )
                            .on_click(cx.listener(
                                move |v, _, w, cx| {
                                    if !v.busy {
                                        v.selected = id.clone();
                                        v.perform("revoke", w, cx)
                                    }
                                },
                            )),
                        ),
                );
            }
            body = body.child(panel);
        }
        for (i, ask) in d["requests"].as_array().unwrap().iter().enumerate() {
            let id = text(&ask["id"]);
            let operation = text(&ask["op"]);
            let request = if let Some(key) = operation.strip_prefix("secrets.read.") {
                let label = entries
                    .iter()
                    .find(|item| item["key"] == key)
                    .and_then(|item| item["label"].as_str())
                    .unwrap_or("a shared login");
                format!("access to {label}")
            } else {
                "access in Kitshn".into()
            };
            body = body.child(
                p.card()
                    .child(title("Kitshn Inbox"))
                    .child(p.muted(format!(
                        "{} requests {} · Approver {}",
                        text(&ask["callerName"]),
                        request,
                        text(&ask["approverName"])
                    )))
                    .child(
                        p.button(
                            ("ask", i),
                            "Review in Kitshn",
                            "Open the request and its exact effects.",
                            Tone::Default,
                            cx,
                        )
                        .on_click(cx.listener(move |v, _, w, cx| {
                            if !v.busy {
                                v.selected = id.clone();
                                v.perform("ask", w, cx)
                            }
                        })),
                    ),
            );
        }
        body
    }
}
