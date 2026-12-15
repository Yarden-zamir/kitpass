const FIND: &str = "Search items";
const FIND_LOGINS: &str = "Search logins";

#[derive(Clone, Copy, Default, PartialEq, Eq)]
enum Filter {
    #[default]
    All,
    Secrets,
    Values,
    Vaults,
    Access,
}
impl Filter {
    fn label(self) -> &'static str {
        match self {
            Self::All => "All items",
            Self::Secrets => "Secrets",
            Self::Values => "Values",
            Self::Vaults => "Login vaults",
            Self::Access => "Card access",
        }
    }
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum Hit {
    Item(usize),
    Login(usize),
    Vault(usize),
    Request(usize),
}
#[derive(PartialEq, Eq)]
enum Selection {
    Missing,
    Item(String, String, String),
    Login(String),
    Vault(String),
    Request(String, String),
}
#[derive(Default)]
struct Finder {
    filter: Filter,
    cursor: Option<usize>,
    saved: Option<Selection>,
    scroll: UniformListScrollHandle,
    request: bool,
    edit: Option<usize>,
    destination: usize,
    plain: bool,
}
impl Finder {
    fn select(&mut self, index: usize) {
        self.cursor = Some(index);
        self.scroll.scroll_to_item(index, ScrollStrategy::Nearest);
    }
    fn reset(&mut self) {
        self.saved = None;
        self.select(0);
    }
}
fn rows(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn names(value: &Value) -> String {
    rows(value)
        .iter()
        .filter_map(Value::as_str)
        .collect::<Vec<_>>()
        .join(", ")
}
fn card_path(card: &Value) -> String {
    format!("{} / {}", text(&card["room"]), text(&card["card"]))
}

impl Kitpass {
    fn search_field(&self) -> Option<&'static str> {
        match self.screen {
            Secrets => Some(FIND),
            Logins | Favorites if self.can_manage_logins() => Some(FIND_LOGINS),
            _ => None,
        }
    }
    fn can_manage_logins(&self) -> bool {
        !self.session.is_null()
            && (self.session["managed"] != true || self.session["owner"] == true)
    }
    fn focus_search(&self, w: &mut Window, cx: &mut Context<Self>) {
        if let Some(input) = self.search_field().and_then(|name| self.fields.get(name)) {
            input.update(cx, |state, cx| {
                state.focus(w, cx);
                state.select_all(w, cx);
            });
        }
    }
    fn filter_items(&mut self, filter: Filter, w: &mut Window, cx: &mut Context<Self>) {
        if self.busy || self.expire(w, cx) || self.screen != Secrets {
            return;
        }
        self.activity = Instant::now();
        self.finder.filter = filter;
        self.finder.reset();
        self.auth.clear();
        self.notice.clear();
        self.focus_search(w, cx);
        cx.notify();
    }
    fn hits(&self, cx: &App) -> Vec<Hit> {
        let Some(field) = self.search_field() else {
            return vec![];
        };
        let query = self.read(field, cx).trim().to_lowercase();
        let words: Vec<_> = query.split_whitespace().collect();
        let mut found = Vec::new();
        let mut include = |hit: Hit, label: &Value, context: &[&str], priority: usize| {
            let Some(name) = label.as_str().map(str::trim).filter(|s| !s.is_empty()) else {
                return;
            };
            let weight = if query.is_empty() {
                priority
            } else {
                let name = name.to_lowercase();
                if name == query {
                    0
                } else if name.starts_with(&query) {
                    1
                } else {
                    let detail = context.join(" ").to_lowercase();
                    if !words
                        .iter()
                        .all(|word| name.contains(word) || detail.contains(word))
                    {
                        return;
                    }
                    priority + 2
                }
            };
            found.push((weight, hit));
        };
        let filter = self.finder.filter;
        let all = filter == Filter::All;
        if self.screen != Secrets
            || (all && self.session["managed"] == true && self.can_manage_logins())
        {
            for (i, item) in rows(&self.session["items"]).iter().enumerate() {
                let favorite = item["favorite"] == true;
                if self.screen == Favorites && !favorite {
                    continue;
                }
                include(
                    Hit::Login(i),
                    &item["name"],
                    &[
                        item["origin"].as_str().unwrap_or_default(),
                        item["username"].as_str().unwrap_or_default(),
                        item["note"].as_str().unwrap_or_default(),
                        self.session["name"].as_str().unwrap_or_default(),
                        if favorite { "favorite login" } else { "login" },
                    ],
                    if favorite { 0 } else { 1 },
                );
            }
        }
        if self.screen == Secrets {
            for (i, item) in rows(&self.directory["entries"]).iter().enumerate() {
                if all
                    || (filter == Filter::Secrets && item["kind"] == "secret")
                    || (filter == Filter::Values && item["kind"] == "value")
                {
                    include(
                        Hit::Item(i),
                        &item["key"],
                        &[
                            item["room"].as_str().unwrap_or_default(),
                            item["card"].as_str().unwrap_or_default(),
                            item["kind"].as_str().unwrap_or_default(),
                            item["access"].as_str().unwrap_or_default(),
                        ],
                        if item["access"] == "Copy" { 1 } else { 2 },
                    );
                }
            }
            for (i, vault) in rows(&self.directory["vaults"]).iter().enumerate() {
                let connected = vault["connected"] == true;
                if filter == Filter::Vaults
                    || (all && (!connected || self.session.is_null() || !query.is_empty()))
                {
                    include(
                        Hit::Vault(i),
                        &vault["name"],
                        &[vault["room"].as_str().unwrap_or_default(), "vault logins"],
                        if connected { 0 } else { 3 },
                    );
                }
            }
            if filter == Filter::Access || (all && !query.is_empty()) {
                for (i, card) in rows(&self.directory["requests"]).iter().enumerate() {
                    include(
                        Hit::Request(i),
                        &card["card"],
                        &[
                            card["room"].as_str().unwrap_or_default(),
                            card["access"].as_str().unwrap_or_default(),
                        ],
                        1,
                    );
                }
            }
        }
        found.sort_by_key(|(score, _)| *score);
        found.into_iter().map(|(_, hit)| hit).collect()
    }
    fn selection(&self, hit: Hit) -> Selection {
        match hit {
            Hit::Item(i) => {
                let item = &self.directory["entries"][i];
                Selection::Item(
                    text(&item["cardId"]),
                    text(&item["kind"]),
                    text(&item["key"]),
                )
            }
            Hit::Login(i) => Selection::Login(text(&self.session["items"][i]["id"])),
            Hit::Vault(i) => Selection::Vault(text(&self.directory["vaults"][i]["choice"])),
            Hit::Request(i) => {
                let request = &self.directory["requests"][i];
                Selection::Request(text(&request["cardId"]), text(&request["access"]))
            }
        }
    }
    fn current_hit(&self, cx: &App) -> Option<Hit> {
        self.hits(cx).get(self.finder.cursor?).copied()
    }
    fn select_match(&mut self, selected: Selection, cx: &App) {
        if let Some(index) = self
            .hits(cx)
            .iter()
            .position(|&hit| self.selection(hit) == selected)
        {
            self.finder.select(index);
        } else {
            self.finder.cursor = None;
        }
    }
    fn move_cursor(&mut self, down: bool, cx: &mut Context<Self>) {
        let count = self.hits(cx).len();
        if count == 0 {
            return;
        }
        self.finder.select(match (self.finder.cursor, down) {
            (None, true) => 0,
            (None, false) => count - 1,
            (Some(cursor), true) => (cursor + 1).min(count - 1),
            (Some(cursor), false) => cursor.saturating_sub(1),
        });
        self.notice.clear();
        cx.notify();
    }
    fn activate_hit(&mut self, hit: Hit, w: &mut Window, cx: &mut Context<Self>) {
        if self.busy || self.search_field().is_none() || !self.auth.is_empty() || self.expire(w, cx)
        {
            return;
        }
        match hit {
            Hit::Login(i) => {
                self.selected = text(&self.session["items"][i]["id"]);
                self.perform("copy", w, cx);
            }
            Hit::Vault(i) => {
                let vault = &self.directory["vaults"][i];
                let connected = vault["connected"] == true;
                if connected && self.session["managed"] == true {
                    self.perform("vault", w, cx);
                    return;
                }
                let action = if vault["protected"] == true {
                    if self.directory["unlock"] == true {
                        "confirm-access"
                    } else if connected {
                        "open-protected"
                    } else {
                        "catalog-passkey"
                    }
                } else if connected {
                    "unlock"
                } else {
                    "connect"
                };
                self.selected = text(&vault["choice"]);
                self.proof = vault["requiresProof"] == true;
                self.perform(action, w, cx)
            }
            Hit::Request(i) | Hit::Item(i) => {
                self.secret_index = i;
                self.finder.request = matches!(hit, Hit::Request(_));
                let list = if self.finder.request {
                    "requests"
                } else {
                    "entries"
                };
                let access = &self.directory[list][i]["access"];
                let action = if access == "View only" {
                    "wire-request"
                } else if self.directory["unlock"] == true
                    && matches!(access.as_str(), Some("Passkey" | "Passkey + Ask"))
                {
                    "confirm-access"
                } else if self.finder.request {
                    "load-names"
                } else {
                    "secret"
                };
                self.perform(action, w, cx)
            }
        }
    }
    fn hit_action(&self, hit: Hit) -> (&'static str, &'static str) {
        match hit {
            Hit::Login(_) => ("Copy password", "Copy this login’s password."),
            Hit::Vault(i) => {
                let vault = &self.directory["vaults"][i];
                if vault["connected"] == true && self.session["managed"] == true {
                    ("View logins", "Return to the open vault.")
                } else if vault["protected"] == true {
                    ("Use passkey", "Check for an active Kitshn passkey session.")
                } else if vault["connected"] == true {
                    ("Open vault", "Open this login vault.")
                } else {
                    (
                        "Connect & open",
                        "Make this your default vault and open it.",
                    )
                }
            }
            Hit::Request(i) if self.directory["requests"][i]["access"] == "Load names" => (
                "Load names",
                "Check this card. Kitshn includes readable plain values. Kitpass keeps only the names.",
            ),
            Hit::Request(_) => (
                "Copy request",
                "Copy a request to see key names on this card.",
            ),
            Hit::Item(i) => match self.directory["entries"][i]["access"].as_str() {
                Some("View only") => (
                    "Copy request",
                    "Copy a request for the card owner. This sends nothing.",
                ),
                Some("Ask") => (
                    "Request & copy",
                    "Request access from Kitshn. Repeat after approval.",
                ),
                Some("Copy") => ("Copy", "Copy only this item from Kitshn."),
                Some("Passkey + Ask") => (
                    "Passkey, then ask",
                    "Confirm with a passkey first. Choose Request & copy to ask.",
                ),
                _ => ("Use passkey", "Confirm access before you copy this item."),
            },
        }
    }
    fn finder_row(&self, hit: Hit, index: usize, cx: &Context<Self>) -> Div {
        let p = self.palette;
        let active = self.finder.cursor == Some(index);
        let (name, context, kind, color) = match hit {
            Hit::Login(i) => {
                let e = &self.session["items"][i];
                (
                    text(&e["name"]),
                    [text(&e["username"]), text(&e["origin"])]
                        .into_iter()
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                        .join("  ·  "),
                    "Login",
                    2,
                )
            }
            Hit::Vault(i) => {
                let v = &self.directory["vaults"][i];
                let mut details = text(&v["room"]);
                if v["owner"] == true && !rows(&v["audience"]).is_empty() {
                    details.push_str(&format!("  ·  Control · {}", names(&v["audience"])));
                }
                (text(&v["name"]), details, "Vault", 2)
            }
            Hit::Request(i) => {
                let card = &self.directory["requests"][i];
                (text(&card["card"]), text(&card["room"]), "Card", 2)
            }
            Hit::Item(i) => {
                let e = &self.directory["entries"][i];
                let value = e["kind"] == "value";
                (
                    text(&e["key"]),
                    card_path(e),
                    if value { "Value" } else { "Secret" },
                    if value { 1 } else { 0 },
                )
            }
        };
        let (label, hint) = self.hit_action(hit);
        let summary = format!("{name} · {context}");
        let accessible = format!("{label} · {summary}");
        let detail = if let Hit::Login(i) = hit {
            let item = &self.session["items"][i];
            let site = item["origin"].as_str().unwrap_or_default();
            let user = item["username"].as_str().unwrap_or_default();
            [user, site.strip_prefix("https://").unwrap_or(site)]
                .into_iter()
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(" · ")
        } else {
            context
        };
        let mut entry = p
            .surface()
            .flex()
            .items_center()
            .gap_2()
            .px_3()
            .h(px(60.))
            .when(active, |s| {
                s.bg(p.select)
                    .text_color(p.selected_text)
                    .border_l_8()
                    .pl(px(7.))
            })
            .when(self.screen == Secrets, |s| {
                s.child(p.sticker(kind, color).text_sm().w(px(76.)))
            })
            .child(
                column()
                    .gap_0()
                    .flex_1()
                    .min_w_0()
                    .id(("summary", index))
                    .tooltip(move |w, cx| {
                        gpui_kit::component::tooltip::Tooltip::new(summary.clone()).build(w, cx)
                    })
                    .tooltip_show_delay(Duration::from_millis(300))
                    .child(
                        div()
                            .line_height(px(23.))
                            .font_weight(FontWeight::EXTRA_BOLD)
                            .truncate()
                            .child(name.clone()),
                    )
                    .child(
                        p.muted(detail)
                            .line_height(px(21.))
                            .truncate()
                            .when(active, |d| d.text_color(p.selected_text)),
                    ),
            );
        if let Hit::Item(i) = hit
            && rows(&self.directory["destinations"])
                .iter()
                .any(|target| target["cardId"] == self.directory["entries"][i]["cardId"])
        {
            entry = entry.child(
                p.button(
                    ("edit-item", index),
                    "Edit",
                    "Replace or delete this Kitshn item.",
                    Tone::Default,
                    cx,
                )
                .accessibility_label(format!("Edit {name}"))
                .on_click(cx.listener(move |v, _, w, cx| v.edit_item(Some(i), w, cx))),
            );
        }
        if let Hit::Login(i) = hit {
            let item = &self.session["items"][i];
            let favorite = item["favorite"] == true;
            for (action, verb, hint) in [
                (
                    "favorite",
                    if favorite { "★" } else { "☆" },
                    if favorite {
                        "Remove from favorites"
                    } else {
                        "Add to favorites"
                    },
                ),
                ("recipients", "Share", "Share this login"),
                ("detail", "Edit", "Edit this login"),
            ] {
                if (action == "recipients" && !self.sharing)
                    || (self.screen == Secrets && action != "detail")
                {
                    continue;
                }
                let id = text(&item["id"]);
                entry = entry.child(
                    p.button(
                        (action, index),
                        verb,
                        hint,
                        if action == "favorite" && favorite {
                            Tone::On
                        } else {
                            Tone::Default
                        },
                        cx,
                    )
                    .accessibility_label(format!("{hint} · {name}"))
                    .when(action == "favorite", |b| b.toggled(favorite))
                    .on_click(cx.listener(move |v, _, w, cx| {
                        if !v.busy {
                            v.selected = id.clone();
                            v.perform(action, w, cx)
                        }
                    })),
                );
            }
        }
        div().h(px(66.)).pr_1().child(
            entry.child(
                p.button(
                    ("use", index),
                    label,
                    hint,
                    if active { Tone::Action } else { Tone::Default },
                    cx,
                )
                .accessibility_label(accessible)
                .on_click(cx.listener(move |v, _, w, cx| {
                    v.finder.select(index);
                    v.activate_hit(hit, w, cx)
                })),
            ),
        )
    }

    fn finder_panel(&self, cx: &Context<Self>) -> Div {
        let p = self.palette;
        let Some(field) = self.search_field() else {
            return p
                .card()
                .child(title("Shared with you"))
                .child(p.muted("Kitshn checks each login when you open it."))
                .child(self.button("shares", "View shared logins", true, cx));
        };
        let home = self.directory["vaults"].is_array();
        let logins = self.screen != Secrets;
        let heading = match self.screen {
            Logins => "Logins",
            Favorites => "Favorites",
            _ => self.finder.filter.label(),
        };
        let mut actions = row().gap_2();
        if logins {
            actions = actions.child(
                self.button("new", "New login", true, cx)
                    .icon(IconName::Plus),
            );
        } else {
            if !home {
                actions = actions.child(self.button("cancel", "Back", false, cx));
            }
            actions = actions.child(
                self.button(if home { "home" } else { "catalog" }, "Refresh", false, cx)
                    .icon(IconName::RefreshCw),
            );
            if home
                && self.finder.filter == Filter::Vaults
                && (self.directory["unlock"] != true || !rows(&self.directory["vaults"]).is_empty())
            {
                actions = actions.child(
                    self.button("rooms", "New vault", true, cx)
                        .icon(IconName::Plus),
                );
            } else if home
                && self.finder.filter != Filter::Access
                && !rows(&self.directory["destinations"]).is_empty()
            {
                actions = actions.child(
                    self.button("add-key", "New item", true, cx)
                        .icon(IconName::Plus),
                );
            }
        }
        let mut panel = column()
            .size_full()
            .min_h_0()
            .gap_3()
            .child(row().justify_between().child(title(heading)).child(actions));
        if self.auth == "passkey" && !self.busy {
            return panel.child(
                p.card()
                    .child(title("This item needs a passkey"))
                    .child(p.muted(self.passkey_account()))
                    .child(
                        row()
                            .child(self.button("passkey-login", "Confirm with passkey", true, cx))
                            .child(self.button("cancel-proof", "Back", false, cx)),
                    ),
            );
        }
        panel = panel.child(
            Input::new(&self.fields[field])
                .role(Role::SearchInput)
                .aria_label(field)
                .prefix(IconName::Search)
                .cleanable(true)
                .bg(p.surface)
                .border(p.width())
                .h(px(46.)),
        );
        let hits = self.hits(cx);
        if logins && self.session["managed"] == true {
            panel = panel.child(p.muted(format!(
                "{}  ·  Vault access · {}",
                text(&self.session["name"]),
                names(&self.session["readers"])
            )));
        } else if !logins {
            if !home {
                panel = panel.child(p.muted(text(&self.directory["displayName"])));
            }
            if hits.iter().any(|&hit| matches!(hit, Hit::Request(i) if self.directory["requests"][i]["access"] == "Load names")) {
                panel = panel.child(p.muted("Load names checks one card. Kitshn includes readable plain values. Kitpass keeps only the names."));
            } else if self.finder.filter == Filter::Access && !hits.is_empty() {
                panel = panel.child(p.muted("These cards need more access to show key names. Send any copied request to the card owner."));
            }
        }
        if self.busy || !self.notice.is_empty() {
            panel = panel.child(self.feedback());
        }
        if !logins && self.directory["unlock"] == true && self.finder.filter != Filter::Access {
            if hits.is_empty() {
                if self.busy {
                    return panel;
                }
                return panel.child(
                    p.card()
                        .gap_3()
                        .child(title(if self.read(field, cx).trim().is_empty() {
                            "Passkey needed"
                        } else {
                            "No matches in visible items"
                        }))
                        .child(p.muted("Confirm with Kitshn to see protected items."))
                        .child(p.muted(self.passkey_account()))
                        .child(row().child(self.button(
                            "confirm-access",
                            "Confirm with passkey",
                            true,
                            cx,
                        ))),
                );
            }
            panel = panel.child(
                row()
                    .justify_between()
                    .child(p.muted("Some items need a passkey."))
                    .child(self.button("confirm-access", "Use passkey", false, cx)),
            );
        }
        if hits.is_empty() {
            if home && self.directory["unavailable"] == true {
                return panel;
            }
            if !self.busy {
                panel = panel.child(self.empty_results(
                    !self.read(field, cx).trim().is_empty(),
                    home,
                    cx,
                ));
            }
            return panel;
        }
        let count = hits.len();
        let use_label = self
            .finder
            .cursor
            .and_then(|i| hits.get(i))
            .map(|&hit| format!("↵  {}      ", self.hit_action(hit).0))
            .unwrap_or_default();
        panel
            .child(
                uniform_list(
                    "finder",
                    count,
                    cx.processor(move |this, range: std::ops::Range<usize>, _w, cx| {
                        range
                            .map(|i| this.finder_row(hits[i], i, cx))
                            .collect::<Vec<_>>()
                    }),
                )
                .track_scroll(&self.finder.scroll)
                .flex_1()
                .min_h_0()
                .w_full(),
            )
            .child(
                row()
                    .justify_between()
                    .child(p.muted(format!(
                        "{count} {}",
                        if count == 1 { "result" } else { "results" }
                    )))
                    .child(p.muted(format!(
                        "↑ ↓  Choose      {use_label}{}  Search",
                        if cfg!(target_os = "macos") {
                            "⌘K"
                        } else {
                            "Ctrl K"
                        }
                    ))),
            )
    }

    fn passkey_account(&self) -> String {
        self.account["email"]
            .as_str()
            .map(|email| format!("Use {email} in both browser prompts."))
            .unwrap_or_else(|| "Use the same account in both browser prompts.".into())
    }
    fn empty_results(&self, query: bool, home: bool, cx: &Context<Self>) -> Div {
        let p = self.palette;
        if !query
            && self.screen == Secrets
            && self.finder.filter == Filter::All
            && !rows(&self.directory["requests"]).is_empty()
        {
            return p
                .card()
                .child(title("Item names are hidden"))
                .child(p.muted("Check which cards let you load names or request access."))
                .child(row().child(self.button("card-access", "Open card access", true, cx)));
        }
        let (heading, hint) = if query {
            (
                "No matches",
                if self.screen == Secrets {
                    "Try a name, website, account, card or Room."
                } else {
                    "Try a title, website or username."
                },
            )
        } else if self.screen == Favorites {
            (
                "No favorites yet",
                "Select the star beside a login to keep it here.",
            )
        } else if self.screen == Logins {
            (
                "No logins yet",
                "Save your first login or import a CSV file.",
            )
        } else {
            match self.finder.filter {
                Filter::Vaults => ("No login vaults", "Create a vault in a Room you control."),
                Filter::Access => (
                    "No requests needed",
                    "You can find visible names in All items.",
                ),
                Filter::Values => (
                    "No values yet",
                    "Save a reusable field such as an email address or a city.",
                ),
                Filter::Secrets => (
                    "No secrets yet",
                    "Choose New item to save an encrypted secret on a card you control.",
                ),
                Filter::All if !rows(&self.directory["destinations"]).is_empty() => (
                    "No items yet",
                    "Choose New item to save a secret or a plain value.",
                ),
                Filter::All => (
                    "No items yet",
                    "Create a login vault or check your access in Kitshn.",
                ),
            }
        };
        p.card()
            .child(title(heading))
            .child(p.muted(hint))
            .when(query, |s| {
                s.child(self.button("clear-search", "Clear search", false, cx))
            })
            .when(!query && self.screen == Favorites, |s| {
                s.child(self.button("vault", "View logins", false, cx))
            })
            .when(
                !query
                    && home
                    && self.finder.filter == Filter::All
                    && rows(&self.directory["destinations"]).is_empty(),
                |s| s.child(self.button("rooms", "New vault", true, cx)),
            )
    }
    fn finder_nav(&self, cx: &Context<Self>) -> Div {
        let p = self.palette;
        let mut panel = column().gap_1();
        for (filter, icon, hint) in [
            (
                Filter::All,
                IconName::LayoutDashboard,
                "Search all visible items and open logins.",
            ),
            (
                Filter::Secrets,
                IconName::Asterisk,
                "Show encrypted Kitshn items.",
            ),
            (
                Filter::Values,
                IconName::CaseSensitive,
                "Show reusable plain values.",
            ),
            (
                Filter::Vaults,
                IconName::FolderClosed,
                "Review login vaults or create a new one.",
            ),
            (
                Filter::Access,
                IconName::Inbox,
                "Request key names from a card owner.",
            ),
        ] {
            if filter == Filter::Access && rows(&self.directory["requests"]).is_empty() {
                continue;
            }
            let selected = self.finder.filter == filter;
            panel = panel.child(
                p.navigation(filter.label(), icon, filter.label(), hint, selected, cx)
                    .toggled(selected)
                    .on_click(cx.listener(move |v, _, w, cx| v.filter_items(filter, w, cx))),
            );
        }
        if self.session["managed"] == true {
            panel = panel
                .child(
                    p.muted(text(&self.session["name"]))
                        .font_weight(FontWeight::BOLD)
                        .truncate()
                        .mt_3(),
                )
                .child(self.nav("vault", IconName::FolderOpen, "Logins", false, cx));
            if self.can_manage_logins() {
                panel = panel.child(self.nav("stars", IconName::Star, "Favorites", false, cx));
            }
        }
        panel
    }
}

impl Kitpass {
    fn save_item(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.perform(
            if self.finder.edit.is_some() {
                "update-item"
            } else {
                "add-item"
            },
            w,
            cx,
        )
    }
    fn edit_item(&mut self, index: Option<usize>, w: &mut Window, cx: &mut Context<Self>) {
        if self.busy || self.expire(w, cx) || self.screen != Secrets || !self.auth.is_empty() {
            return;
        }
        let cards = rows(&self.directory["destinations"]);
        if cards.is_empty() {
            return;
        }
        self.activity = Instant::now();
        self.finder.destination = if let Some(i) = index {
            let Some(target) = cards
                .iter()
                .position(|d| d["cardId"] == self.directory["entries"][i]["cardId"])
            else {
                return;
            };
            target
        } else {
            0
        };
        self.finder.edit = index;
        self.finder.plain = index
            .map(|i| self.directory["entries"][i]["kind"] == "value")
            .unwrap_or(self.finder.filter == Filter::Values);
        self.show(KeyEditor, w, cx);
    }
    fn set_item_type(&mut self, plain: bool, w: &mut Window, cx: &mut Context<Self>) {
        if self.busy
            || self.expire(w, cx)
            || self.screen != KeyEditor
            || self.finder.edit.is_some()
            || self.finder.plain == plain
        {
            return;
        }
        self.activity = Instant::now();
        self.finder.plain = plain;
        // A secret must never survive a switch to plain text, even in undo history.
        self.field("Content", String::new(), !plain, w, cx);
        let next = if self.read("Key name", cx).is_empty() {
            "Key name"
        } else {
            "Content"
        };
        self.focus_field(next, w, cx);
        self.notice.clear();
        cx.notify()
    }
    fn item_form(&self, cx: &Context<Self>) -> Div {
        let p = self.palette;
        let cards = rows(&self.directory["destinations"]);
        let card = &cards[self.finder.destination];
        let editing = self.finder.edit.is_some();
        let mut form = p.card().w_full().max_w(px(660.)).gap_3().child(
            row()
                .justify_between()
                .child(title(if editing { "Update item" } else { "New item" }))
                .child(self.button("back-items", "Cancel", false, cx)),
        );
        if let Some(i) = self.finder.edit {
            form = form.child(
                row()
                    .child(
                        p.sticker(
                            if self.finder.plain { "Value" } else { "Secret" },
                            usize::from(self.finder.plain),
                        )
                        .text_sm(),
                    )
                    .child(
                        div()
                            .min_w_0()
                            .truncate()
                            .font_weight(FontWeight::BOLD)
                            .child(text(&self.directory["entries"][i]["key"])),
                    ),
            );
        } else {
            let mut types = row().gap_2();
            for (plain, label, hint) in [
                (false, "Secret", "Encrypt a secret such as an API key."),
                (true, "Value", "Save ordinary text for form fields."),
            ] {
                let selected = plain == self.finder.plain;
                types = types.child(
                    p.button(
                        label,
                        label,
                        hint,
                        if selected {
                            Tone::Selected
                        } else {
                            Tone::Default
                        },
                        cx,
                    )
                    .toggled(selected)
                    .on_click(cx.listener(move |v, _, w, cx| v.set_item_type(plain, w, cx))),
                );
            }
            if self.session["managed"] == true
                && self.can_manage_logins()
                && self.session["restoring"] != true
            {
                types = types.child(self.button("new", "Login", false, cx).disabled(
                    !self.read("Key name", cx).is_empty() || !self.read("Content", cx).is_empty(),
                ));
            }
            form = form.child(types).child(self.input("Key name"));
        }
        form = form.child(column().gap_1().child(self.input("Content")).child(p.muted(
            if self.finder.plain {
                "Chrome can suggest this text in forms. Never save a password as a value."
            } else {
                "Kitshn encrypts this secret. Chrome keeps it out of form suggestions."
            },
        )));
        let mut destination = column().gap_1().child(
            p.muted(if editing { "Location" } else { "Save to" })
                .font_weight(FontWeight::BOLD),
        );
        if editing || cards.len() == 1 {
            destination =
                destination.child(div().font_weight(FontWeight::BOLD).child(card_path(card)));
        } else {
            let mut options = column()
                .gap_2()
                .id("cards")
                .overflow_y_scroll()
                .max_h(px(116.))
                .p_1();
            for (i, target) in cards.iter().enumerate() {
                let name = card_path(target);
                let selected = self.finder.destination == i;
                options = options.child(
                    row()
                        .justify_between()
                        .child(div().min_w_0().flex_1().truncate().child(name.clone()))
                        .child(
                            p.button(
                                ("target", i),
                                if selected { "Selected" } else { "Choose" },
                                "Save to this Kitshn card.",
                                if selected { Tone::On } else { Tone::Default },
                                cx,
                            )
                            .toggled(selected)
                            .accessibility_label(format!("Save to {name}"))
                            .on_click(cx.listener(
                                move |v, _, w, cx| {
                                    if !v.busy && !v.expire(w, cx) {
                                        v.activity = Instant::now();
                                        v.finder.destination = i;
                                        cx.notify()
                                    }
                                },
                            )),
                        ),
                );
            }
            destination = destination.child(options);
        }
        form = form
            .child(destination.child(p.muted(format!("Control · {}", names(&card["audience"])))));
        form.child(
            row()
                .child(self.button(
                    if editing { "update-item" } else { "add-item" },
                    if editing {
                        "Replace content"
                    } else {
                        "Save item"
                    },
                    true,
                    cx,
                ))
                .when(editing, |s| {
                    s.child(self.button(
                        "delete-item",
                        if self.confirm {
                            "Confirm delete"
                        } else {
                            "Delete"
                        },
                        false,
                        cx,
                    ))
                })
                .when(self.finder.plain, |s| {
                    s.child(p.muted(if cfg!(target_os = "macos") {
                        "⌘S to save"
                    } else {
                        "Ctrl S to save"
                    }))
                }),
        )
        .when(editing, |form| {
            form.child(p.muted("Delete also removes the preview override."))
        })
    }
}
