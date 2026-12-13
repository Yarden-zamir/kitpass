impl Kitpass {
    fn catalog_panel(&self, cx: &Context<Self>) -> Div {
        let p = self.palette;
        let query = self.read("Search secrets", cx).trim().to_lowercase();
        let rows = self.directory["entries"].as_array().unwrap();
        let mut list = column()
            .child(
                row()
                    .justify_between()
                    .child(title("Kitshn secrets"))
                    .child(
                        row()
                            .child(self.button("catalog", "Refresh", false, cx))
                            .child(self.button("cancel", "Back", false, cx)),
                    ),
            )
            .child(p.muted(format!(
                "{}   ·   {}   ·   Copy a request for the owner when you only have view access.",
                text(&self.directory["displayName"]),
                if self.directory["strong"] == true {
                    "Passkey"
                } else {
                    "Kitshn session"
                }
            )))
            .child(
                Input::new(&self.fields["Search secrets"])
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
        if !self.notice.is_empty() && !self.busy && self.directory["strong"] != true {
            list = list.child(self.button("lock", "Back to sign-in", false, cx));
        }
        let mut count = 0;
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
        if self.directory["strong"] != true {
            list = list.child(self.button("catalog-passkey", "Use passkey session", false, cx));
        }
        list
    }
}
