use gpui_kit::{
    component::{
        Theme, ThemeMode,
        input::{Input, InputEvent, InputState, Textarea, TextareaState},
    },
    *,
};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
    time::{Duration, Instant},
};

const PINE: u32 = 0x183e35;
const LIME: u32 = 0xcaff93;
const MUTED: u32 = 0x62766d;
const IDLE: Duration = Duration::from_secs(300);

// The companion executable receives secrets only on anonymous pipes.
fn invoke(request: Value) -> Option<Value> {
    let path = if cfg!(debug_assertions) {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../dist/kitpass")
    } else {
        std::env::current_exe().ok()?.with_file_name("kitpass")
    };
    let mut child = Command::new(path)
        .arg("--desktop")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    child
        .stdin
        .take()?
        .write_all(request.to_string().as_bytes())
        .ok()?;
    let result = child.wait_with_output().ok()?;
    serde_json::from_slice(&result.stdout).ok()
}

#[derive(Clone, Copy, PartialEq)]
enum Screen {
    Unlock,
    Create,
    Recover,
    Restore,
    Rotate,
    RecoveryKey,
    Logins,
    Favorites,
    Editor,
    Preview,
}
use Screen::*;

struct Kitpass {
    screen: Screen,
    fields: HashMap<&'static str, Entity<InputState>>,
    notes: Option<Entity<TextareaState>>,
    session: Value,
    selected: String,
    notice: String,
    file: String,
    preview: Value,
    confirm: bool,
    busy: bool,
    generation: u64,
    activity: Instant,
}
fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_owned()
}
fn title(s: impl Into<SharedString>) -> Div {
    div()
        .text_2xl()
        .font_weight(FontWeight::BOLD)
        .child(s.into())
}
fn muted(s: impl Into<SharedString>) -> Div {
    div().text_sm().text_color(rgb(MUTED)).child(s.into())
}
fn row() -> Div {
    div().flex().items_center().gap_3()
}
fn column() -> Div {
    div().flex().flex_col().gap_3()
}
fn card() -> Div {
    column()
        .rounded_xl()
        .p_6()
        .bg(rgb(0xffffff))
        .border_1()
        .border_color(rgb(0xe0e8df))
}
impl Kitpass {
    fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let mut app = Self {
            screen: Unlock,
            fields: HashMap::new(),
            notes: None,
            session: Value::Null,
            selected: String::new(),
            notice: String::new(),
            file: String::new(),
            preview: Value::Null,
            confirm: false,
            busy: false,
            generation: 0,
            activity: Instant::now(),
        };
        app.show(Unlock, window, cx);
        app.call("status", window, cx);
        cx.spawn_in(window, async move |this, cx| {
            loop {
                cx.background_executor().timer(Duration::from_secs(1)).await;
                if this
                    .update_in(cx, |view, w, cx| {
                        view.expire(w, cx);
                    })
                    .is_err()
                {
                    break;
                }
            }
        })
        .detach();
        app
    }
    fn expire(&mut self, w: &mut Window, cx: &mut Context<Self>) -> bool {
        if self.activity.elapsed() >= IDLE {
            self.lock(w, cx);
            return true;
        }
        false
    }
    fn lock(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.generation += 1;
        self.session = Value::Null;
        self.selected.clear();
        self.file.clear();
        self.busy = false;
        self.activity = Instant::now();
        self.show(Unlock, w, cx);
        self.call("status", w, cx);
    }
    fn field(
        &mut self,
        name: &'static str,
        value: String,
        masked: bool,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if name == "Notes" {
            let state = cx.new(|cx| TextareaState::new(w, cx).rows(2).default_value(value));
            cx.subscribe_in(&state, w, |view, _, event: &InputEvent, w, cx| {
                if !view.expire(w, cx) && matches!(event, InputEvent::Change) {
                    view.activity = Instant::now()
                }
            })
            .detach();
            self.notes = Some(state);
            return;
        }
        let state = cx.new(|cx| {
            InputState::new(w, cx)
                .placeholder(name)
                .masked(masked)
                .default_value(value)
        });
        cx.subscribe_in(&state, w, |view, _, event: &InputEvent, w, cx| {
            if view.expire(w, cx) {
                return;
            }
            if matches!(event, InputEvent::Change | InputEvent::PressEnter { .. }) {
                view.activity = Instant::now();
                cx.notify()
            }
            if matches!(event, InputEvent::PressEnter { .. }) && view.screen == Unlock {
                view.perform("unlock", w, cx)
            }
        })
        .detach();
        self.fields.insert(name, state);
    }
    fn show(&mut self, next: Screen, w: &mut Window, cx: &mut Context<Self>) {
        self.fields.clear();
        self.notes = None;
        self.notice.clear();
        self.confirm = false;
        self.screen = next;
        if next != Preview {
            self.preview = Value::Null
        }
        let names: &[&str] = match next {
            Unlock | Restore => &["Master password"],
            Create => &["Master password", "Repeat password"],
            Recover => &["Recovery key", "Master password", "Repeat password"],
            Rotate => &["Current password", "Master password", "Repeat password"],
            Logins | Favorites => &["Search logins"],
            Editor => &["Title", "Website", "Username", "Password", "Notes"],
            _ => &[],
        };
        for &name in names {
            self.field(
                name,
                String::new(),
                name.to_lowercase().contains("password") || name == "Recovery key",
                w,
                cx,
            );
        }
        if let Some(first) = names.first() {
            self.fields[first].update(cx, |state, cx| state.focus(w, cx))
        }
        cx.notify();
    }
    fn read(&self, key: &str, cx: &App) -> String {
        self.fields
            .get(key)
            .map(|f| f.read(cx).value().to_string())
            .unwrap_or_default()
    }
    fn call(&mut self, action: &'static str, w: &mut Window, cx: &mut Context<Self>) {
        let mut req = json!({"action":action,"version":self.session["version"],"key":self.session["key"],"id":self.selected});
        if matches!(
            action,
            "unlock" | "create" | "rotate" | "recover" | "restore"
        ) {
            req["pass"] = self.read("Master password", cx).into();
            req["again"] = self.read("Repeat password", cx).into();
            req["old"] = self
                .read(
                    if action == "recover" {
                        "Recovery key"
                    } else {
                        "Current password"
                    },
                    cx,
                )
                .into();
        }
        if action == "save" {
            req["entry"] = json!({"name":self.read("Title",cx),"origin":self.read("Website",cx),"username":self.read("Username",cx),"password":self.read("Password",cx),"note":self.notes.as_ref().unwrap().read(cx).value().to_string()});
        }
        if matches!(
            action,
            "preview" | "import" | "replace" | "backup" | "restore"
        ) {
            req["path"] = self.file.clone().into();
            req["digest"] = self.preview["digest"].clone();
        }
        self.busy = true;
        self.notice.clear();
        cx.notify();
        let generation = self.generation;
        let task = cx.background_executor().spawn(async move { invoke(req) });
        cx.spawn_in(w,async move|this,cx|{
            let response=task.await.unwrap_or_else(||json!({"error":"Could not open the Kitpass CLI. Build the companion executable first."}));
            let _=this.update_in(cx,|view,w,cx|{
                if generation!=view.generation||view.expire(w,cx){return}
                view.busy=false;
                view.receive(response,w,cx);cx.notify();
            });
        }).detach();
    }
    fn receive(&mut self, mut answer: Value, w: &mut Window, cx: &mut Context<Self>) {
        if answer["error"].is_string() {
            self.notice = text(&answer["error"]);
            return;
        }
        if let Some(exists) = answer["exists"].as_bool() {
            self.show(if exists { Unlock } else { Create }, w, cx);
        } else if answer["key"].is_string() {
            self.session = answer;
            if !text(&self.session["code"]).is_empty() {
                self.show(RecoveryKey, w, cx)
            } else {
                self.show(Logins, w, cx)
            }
        } else if answer["detail"].is_object() {
            self.show(Editor, w, cx);
            let item = answer["detail"].take();
            for (field, key) in [
                ("Title", "name"),
                ("Username", "username"),
                ("Website", "origin"),
                ("Password", "password"),
                ("Notes", "note"),
            ] {
                self.field(field, text(&item[key]), field == "Password", w, cx);
            }
            self.fields["Title"].update(cx, |state, cx| state.focus(w, cx));
        } else if answer["summary"].is_string() {
            self.preview = answer;
            self.show(Preview, w, cx);
        } else if answer["generated"].is_string() {
            self.field("Password", text(&answer["generated"]), true, w, cx);
            self.notice = "Generated a 24-character password.".into();
        } else if answer["copy"].is_string() {
            cx.write_to_clipboard(ClipboardItem::new_string(text(&answer["copy"])));
            self.notice = "Password copied to your clipboard.".into();
        } else {
            self.notice = text(&answer["notice"])
        }
    }
    fn choose(&mut self, action: &'static str, w: &mut Window, cx: &mut Context<Self>) {
        let generation = self.generation;
        let picker = if action == "backup" {
            let dialog = cx.prompt_for_new_path(
                &std::env::home_dir().unwrap_or_default(),
                Some("vault.kitpass"),
            );
            cx.spawn(async move |_, _| dialog.await.ok()?.ok()?)
        } else {
            let dialog = cx.prompt_for_paths(PathPromptOptions {
                files: true,
                directories: false,
                multiple: false,
                prompt: None,
            });
            cx.spawn(async move |_, _| dialog.await.ok()?.ok()??.pop())
        };
        self.busy = true;
        cx.spawn_in(w, async move |this, cx| {
            let file = picker.await;
            let _ = this.update_in(cx, |view, w, cx| {
                if generation != view.generation || view.expire(w, cx) {
                    return;
                }
                view.busy = false;
                cx.notify();
                if let Some(path) = file {
                    view.file = path.to_string_lossy().into_owned();
                    if action == "restore" {
                        view.show(Restore, w, cx)
                    } else {
                        view.call(action, w, cx)
                    }
                }
            });
        })
        .detach();
    }
    fn perform(&mut self, action: &'static str, w: &mut Window, cx: &mut Context<Self>) {
        if self.expire(w, cx) {
            return;
        }
        self.activity = Instant::now();
        if action == "lock" {
            self.lock(w, cx);
            return;
        }
        if self.busy {
            return;
        }
        match action {
            "new" => {
                self.selected.clear();
                self.show(Editor, w, cx)
            }
            "vault" => self.show(Logins, w, cx),
            "stars" => self.show(Favorites, w, cx),
            "reset" => self.show(Recover, w, cx),
            "change" => self.show(Rotate, w, cx),
            "done" => {
                self.session["code"] = Value::Null;
                self.show(Logins, w, cx)
            }
            "delete" if !self.confirm => {
                self.confirm = true;
                cx.notify()
            }
            "pick" => self.choose("preview", w, cx),
            "backup" | "restore" => self.choose(action, w, cx),
            "load" => self.call("restore", w, cx),
            "cancel" => {
                if self.session.is_null() {
                    self.lock(w, cx)
                } else {
                    self.show(Logins, w, cx)
                }
            }
            "copy-key" | "copy-draft" => {
                let value = if action == "copy-key" {
                    text(&self.session["code"])
                } else {
                    self.read("Password", cx)
                };
                cx.write_to_clipboard(ClipboardItem::new_string(value));
                self.notice = "Copied to your clipboard.".into();
                cx.notify();
            }
            _ => self.call(action, w, cx),
        }
    }
    fn button(
        &self,
        action: &'static str,
        label: &'static str,
        primary: bool,
        cx: &Context<Self>,
    ) -> impl IntoElement {
        let nav = matches!(
            action,
            "vault" | "stars" | "pick" | "backup" | "change" | "lock"
        ) && !primary;
        div()
            .id(action)
            .rounded_lg()
            .px_4()
            .py_2()
            .cursor_pointer()
            .text_sm()
            .font_weight(FontWeight::SEMIBOLD)
            .bg(rgb(if primary {
                LIME
            } else if nav {
                0x224c40
            } else {
                0xeaf0eb
            }))
            .text_color(rgb(if action == "delete" {
                0xae3737
            } else if nav {
                0xf1f9ed
            } else {
                PINE
            }))
            .hover(move |style| {
                style.bg(rgb(if primary {
                    0xb0ef77
                } else if nav {
                    0x386356
                } else {
                    0xdbe8de
                }))
            })
            .on_click(cx.listener(move |view, _, w, cx| view.perform(action, w, cx)))
            .child(label)
    }
    fn input(&self, key: &'static str) -> Div {
        if key == "Notes" {
            return column()
                .gap_1()
                .child(muted(key))
                .child(Textarea::new(self.notes.as_ref().unwrap()));
        }
        let mut input = Input::new(&self.fields[key]);
        if key == "Password" {
            input = input.mask_toggle()
        }
        column().gap_1().child(muted(key)).child(input)
    }
    fn form(&self, cx: &Context<Self>) -> Div {
        let (heading, description, action, label) = match self.screen {
            Create => (
                "Create your vault",
                "Use at least 14 characters for your master password.",
                "create",
                "Create vault",
            ),
            Recover => (
                "Recover access",
                "Choose a new password with at least 14 characters.",
                "recover",
                "Recover vault",
            ),
            Rotate => (
                "Change master password",
                "This replaces the recovery key too. Use at least 14 characters.",
                "rotate",
                "Save changes",
            ),
            Restore => (
                "Restore your backup",
                "Enter the master password for the selected backup.",
                "load",
                "Restore",
            ),
            _ => (
                "Welcome back",
                "Unlock your personal Kitshn vault.",
                "unlock",
                "Unlock vault",
            ),
        };
        let mut form = card()
            .w(px(420.))
            .gap_4()
            .child(title(heading))
            .child(muted(description));
        for field in [
            "Recovery key",
            "Current password",
            "Master password",
            "Repeat password",
        ] {
            if self.fields.contains_key(field) {
                form = form.child(self.input(field))
            }
        }
        let secondary = match self.screen {
            Unlock => self.button("reset", "Recovery key", false, cx),
            Create => self.button("restore", "Restore backup", false, cx),
            _ => self.button("cancel", "Cancel", false, cx),
        };
        form.child(
            row()
                .child(self.button(action, label, true, cx))
                .child(secondary),
        )
    }
    fn list(&self, cx: &Context<Self>) -> Div {
        let query = self.read("Search logins", cx).trim().to_lowercase();
        let mut list = column()
            .child(
                row()
                    .justify_between()
                    .child(title(if self.screen == Logins {
                        "Logins"
                    } else {
                        "Favorites"
                    }))
                    .child(self.button("new", "+  New login", true, cx)),
            )
            .child(Input::new(&self.fields["Search logins"]).cleanable(true));
        let mut count = 0;
        for (i, item) in self.session["items"].as_array().unwrap().iter().enumerate() {
            let favorite = item["favorite"] == true;
            if self.screen == Favorites && !favorite {
                continue;
            }
            if !["name", "origin", "username", "note"]
                .iter()
                .any(|k| text(&item[k]).to_lowercase().contains(&query))
            {
                continue;
            }
            count += 1;
            let mut entry = row()
                .id(("login", i))
                .bg(rgb(0xffffff))
                .rounded_xl()
                .p_4()
                .child(
                    div()
                        .rounded_lg()
                        .bg(rgb(0xdff0da))
                        .w(px(42.))
                        .py_2()
                        .text_center()
                        .font_weight(FontWeight::BOLD)
                        .child(
                            text(&item["name"])
                                .chars()
                                .take(1)
                                .collect::<String>()
                                .to_uppercase(),
                        ),
                )
                .child(
                    column()
                        .gap_1()
                        .flex_1()
                        .min_w_0()
                        .child(
                            div()
                                .truncate()
                                .font_weight(FontWeight::SEMIBOLD)
                                .child(text(&item["name"])),
                        )
                        .child(
                            muted(format!(
                                "{}   ·   {}",
                                text(&item["username"]),
                                text(&item["origin"])
                            ))
                            .truncate(),
                        ),
                );
            for (action, label) in [
                ("favorite", if favorite { "★" } else { "☆" }),
                ("copy", "Copy password"),
                ("detail", "Edit"),
            ] {
                let id = text(&item["id"]);
                entry = entry.child(
                    div()
                        .id((action, i))
                        .text_sm()
                        .px_2()
                        .py_1()
                        .rounded_md()
                        .cursor_pointer()
                        .hover(|s| s.bg(rgb(0xe0efdd)))
                        .on_click(cx.listener(move |view, _, w, cx| {
                            if !view.busy {
                                view.selected = id.clone();
                                view.perform(action, w, cx)
                            }
                        }))
                        .child(label),
                );
            }
            list = list.child(entry);
        }
        if count == 0 {
            list = list.child(
                card()
                    .child(title("No logins here"))
                    .child(muted("Add a login, import a CSV or adjust the search.")),
            )
        }
        list
    }
}
impl Render for Kitpass {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let mut sidebar = column().w(px(205.)).h_full().p_5().bg(rgb(PINE)).child(
            row()
                .mb_6()
                .text_color(rgb(0xffffff))
                .child(
                    div()
                        .rounded_lg()
                        .bg(rgb(LIME))
                        .text_color(rgb(PINE))
                        .px_2()
                        .py_1()
                        .font_weight(FontWeight::BOLD)
                        .child("K·"),
                )
                .child(title("Kitpass")),
        );
        if !self.session.is_null() && self.screen != RecoveryKey {
            for (action, label, active) in [
                ("vault", "Logins", self.screen == Logins),
                ("stars", "Favorites", self.screen == Favorites),
                ("pick", "Import CSV", self.screen == Preview),
                ("backup", "Encrypted backup", false),
                ("change", "Change password", self.screen == Rotate),
            ] {
                sidebar = sidebar.child(self.button(action, label, active, cx));
            }
            sidebar = sidebar
                .child(div().flex_1())
                .child(
                    div()
                        .text_sm()
                        .text_color(rgb(0xd4e6db))
                        .child("Locks after 5 min"),
                )
                .child(self.button("lock", "Lock vault", false, cx));
        } else {
            sidebar = sidebar.child(div().flex_1()).child(
                div()
                    .text_color(rgb(0xd4e6db))
                    .text_sm()
                    .child("Personal vault  /  Kitshn"),
            );
        }
        let content = match self.screen {
            Logins | Favorites => self.list(cx),
            Editor => {
                let mut editor = card().child(
                    row()
                        .justify_between()
                        .child(title(if self.selected.is_empty() {
                            "New login"
                        } else {
                            "Edit login"
                        }))
                        .child(self.button("cancel", "Cancel", false, cx)),
                );
                for name in ["Title", "Website", "Username", "Password", "Notes"] {
                    editor = editor.child(self.input(name));
                    if name == "Password" {
                        editor = editor.child(
                            row()
                                .child(self.button("generate", "Generate", false, cx))
                                .child(self.button("copy-draft", "Copy", false, cx)),
                        )
                    }
                }
                let mut actions = row().child(self.button("save", "Save login", true, cx));
                if !self.selected.is_empty() {
                    actions = actions.child(self.button(
                        "delete",
                        if self.confirm {
                            "Confirm delete"
                        } else {
                            "Delete"
                        },
                        false,
                        cx,
                    ))
                }
                editor.child(actions)
            }
            Preview => card()
                .child(title("Import preview"))
                .child(muted(text(&self.preview["summary"])))
                .child(
                    row()
                        .child(self.button("import", "Add new only", true, cx))
                        .child(self.button("replace", "Add and update", false, cx))
                        .child(self.button("cancel", "Cancel", false, cx)),
                )
                .children(
                    self.preview["rows"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|item| muted(text(item))),
                ),
            RecoveryKey => card()
                .child(title("Save your recovery key"))
                .child(muted(
                    "Keep this key offline. It gives access to your vault.",
                ))
                .child(div().text_sm().child(text(&self.session["code"])))
                .child(
                    row()
                        .child(self.button("copy-key", "Copy key", false, cx))
                        .child(self.button("done", "I saved the key", true, cx)),
                ),
            _ => self.form(cx),
        };
        let centered = self.session.is_null() || self.screen == RecoveryKey;
        let mut body = column().flex_1().min_w_0().min_h_full().p_8();
        if centered {
            body = body.items_center().justify_center()
        }
        body = body.child(content);
        if self.busy || !self.notice.is_empty() {
            body = body.child(div().text_sm().font_weight(FontWeight::SEMIBOLD).child(
                if self.busy {
                    "Working…".into()
                } else {
                    self.notice.clone()
                },
            ))
        }
        row()
            .gap_0()
            .size_full()
            .text_color(rgb(PINE))
            .bg(rgb(0xf4f7f3))
            .child(sidebar)
            .child(
                div()
                    .id("scroll")
                    .h_full()
                    .flex_1()
                    .min_w_0()
                    .overflow_y_scroll()
                    .child(body),
            )
    }
}
fn run(setup: fn(&mut Window, &mut Context<Kitpass>)) {
    gpui_kit::application()
        .with_assets(gpui_kit::assets::Assets)
        .run(move |cx| {
            gpui_kit::init(cx);
            Theme::change(ThemeMode::Light, None, cx);
            let bounds = Bounds::centered(None, size(px(1020.), px(760.)), cx);
            let window = gpui_kit::open_window(
                WindowOptions {
                    window_bounds: Some(WindowBounds::Windowed(bounds)),
                    window_min_size: Some(size(px(820.), px(660.))),
                    ..Default::default()
                },
                cx,
                move |window, cx| {
                    window.set_window_title("Kitpass");
                    cx.new(|cx| {
                        let view = Kitpass::new(window, cx);
                        setup(window, cx);
                        view
                    })
                },
            );
            window.detach_and_log_err(cx);
            cx.on_window_closed(|cx, _| cx.quit()).detach();
            cx.activate(true);
        });
}
