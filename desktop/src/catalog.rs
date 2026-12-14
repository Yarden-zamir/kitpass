impl Kitpass {
    fn catalog_panel(&self, cx: &Context<Self>) -> Div {
        let p = self.palette;
        let query = self
            .read("Search vaults and secrets", cx)
            .trim()
            .to_lowercase();
        let rows = self.directory["entries"].as_array().unwrap();
        let home = self.directory["vaults"].is_array();
        let mut list = column()
            .child(
                row()
                    .justify_between()
                    .child(title(if home {
                        "Vaults & secrets"
                    } else {
                        "Kitshn secrets"
                    }))
                    .child(
                        row()
                            .child(self.button(
                                if home { "home" } else { "catalog" },
                                "Refresh",
                                false,
                                cx,
                            ))
                            .when(!home, |s| s.child(self.button("cancel", "Back", false, cx))),
                    ),
            )
            .child(p.muted(if home {
                format!(
                    "{}  ·  {}  ·  {}",
                    text(&self.account["name"]),
                    text(&self.account["kind"]),
                    text(&self.account["zone"])
                )
            } else {
                text(&self.directory["displayName"])
            }))
            .child(
                Input::new(&self.fields["Search vaults and secrets"])
                    .cleanable(true)
                    .bg(p.surface)
                    .border(p.width())
                    .h(px(44.)),
            );
        if self.busy || !self.notice.is_empty() {
            list = list.child(p.surface().p_3().text_sm().child(if self.busy {
                "Checking Kitshn…".to_string()
            } else {
                self.notice.clone()
            }));
        }
        if !self.busy && self.auth == "passkey" {
            return list
                .child(self.button("passkey-login", "Confirm with passkey", true, cx))
                .child(self.button(
                    if home { "cancel-proof" } else { "cancel" },
                    "Back",
                    false,
                    cx,
                ));
        }
        let mut count = 0;
        if let Some(vaults) = self.directory["vaults"].as_array() {
            for (i, card) in vaults.iter().enumerate() {
                let room = text(&card["room"]);
                let name = text(&card["name"]);
                if !format!("{room} / {name}").to_lowercase().contains(&query) {
                    continue;
                }
                count += 1;
                let protected = card["protected"] == true;
                let connected = card["connected"] == true;
                let choice = text(&card["choice"]);
                let readers = if card["owner"] == true {
                    format!(
                        "Access · {}",
                        card["audience"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .map(text)
                            .collect::<Vec<_>>()
                            .join(", ")
                    )
                } else {
                    "Shared logins".into()
                };
                let (action, label) = if protected {
                    (
                        if connected {
                            "open-protected"
                        } else {
                            "catalog-passkey"
                        },
                        "Use passkey",
                    )
                } else if connected {
                    ("unlock", "Open vault")
                } else {
                    ("connect", "Connect & open")
                };
                list = list.child(
                    p.card()
                        .gap_1()
                        .child(
                            row()
                                .justify_between()
                                .child(
                                    column()
                                        .gap_1()
                                        .flex_1()
                                        .min_w_0()
                                        .child(p.muted(room))
                                        .child(div().font_weight(FontWeight::BOLD).child(name)),
                                )
                                .child(
                                    p.button(
                                        ("vault", i),
                                        label,
                                        if connected {
                                            "Open this vault."
                                        } else {
                                            "Make this your default vault and open it. Link Chrome again if you switch vaults."
                                        },
                                        if connected {
                                            Tone::Action
                                        } else {
                                            Tone::Default
                                        },
                                        cx,
                                    )
                                    .on_click(cx.listener(
                                        move |v, _, w, cx| {
                                            if !v.busy {
                                                v.selected = choice.clone();
                                                v.perform(action, w, cx);
                                            }
                                        },
                                    )),
                                ),
                        )
                        .child(p.muted(readers)),
                );
            }
            if vaults.is_empty() && query.is_empty() {
                list =
                    list.child(p.muted("No login vaults yet. Create one in a Room you control."));
            }
        }
        for (i, item) in rows.iter().enumerate() {
            if !["card", "cardId", "room", "key", "access"]
                .iter()
                .any(|k| text(&item[k]).to_lowercase().contains(&query))
            {
                continue;
            }
            count += 1;
            let key = text(&item["key"]);
            let access = text(&item["access"]);
            let (action, label, tip) = match access.as_str() {
                "View only" => (
                    "wire-request",
                    "Copy request",
                    "Copy a request for the card owner. This sends nothing.",
                ),
                "Ask" => (
                    "secret",
                    "Request & copy",
                    "Ask Kitshn for access. Repeat after approval to copy the secret.",
                ),
                "Copy" => (
                    "secret",
                    "Copy secret",
                    "Read this secret once from Kitshn.",
                ),
                _ => (
                    "catalog-passkey",
                    "Use passkey",
                    "Refresh the list with your Kitshn passkey session.",
                ),
            };
            list = list.child(
                p.surface()
                    .flex()
                    .items_center()
                    .gap_3()
                    .p_3()
                    .child(p.sticker(if key.is_empty() { "?" } else { "#" }, i))
                    .child(
                        column()
                            .gap_1()
                            .min_w_0()
                            .flex_1()
                            .child(
                                div()
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .child(if key.is_empty() {
                                        "Key names hidden".to_string()
                                    } else {
                                        key
                                    })
                                    .truncate(),
                            )
                            .child(
                                p.muted(format!(
                                    "{}  /  {}",
                                    text(&item["room"]),
                                    text(&item["card"])
                                ))
                                .truncate(),
                            ),
                    )
                    .child(p.muted(access))
                    .child(
                        p.button(("secret", i), label, tip, Tone::Default, cx)
                            .on_click(cx.listener(move |v, _, w, cx| {
                                if !v.busy {
                                    v.secret_index = i;
                                    v.perform(action, w, cx);
                                }
                            })),
                    ),
            );
        }
        if count == 0 {
            list=list.child(p.card().child(title(if rows.is_empty(){"No visible secrets"}else{"No matches"}))
                .child(p.muted(if rows.is_empty(){"Check your Kitshn Member and Wires. This list excludes plain values and saved logins."}else{"Search by Room, card, key or access."})));
        }

        list
    }
}
