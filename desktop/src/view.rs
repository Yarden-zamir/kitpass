use gpui_kit::{base::Disableable, prelude::FluentBuilder};
use gpui_kit::{
    component::{
        Theme, ThemeMode,
        input::{Input, InputContentType, InputEvent, InputState, Textarea, TextareaState},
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

include!("appearance.rs");
include!("sharing.rs");
include!("catalog.rs");
include!("connection.rs");
#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn kp_install();
    fn kp_action() -> i32;
    fn kp_copy(bytes: *const u8, size: usize);
    fn kp_clear();
}
fn copy_secret(value: String, _cx: &mut App) -> String {
    #[cfg(target_os = "macos")]
    unsafe {
        if !BACKGROUND_TEST {
            kp_copy(value.as_ptr(), value.len());
        }
        "Copied. Kitpass clears this copy in 30 seconds.".into()
    }
    #[cfg(not(target_os = "macos"))]
    {
        _cx.write_to_clipboard(ClipboardItem::new_string(value));
        "Copied to the clipboard.".into()
    }
}
const IDLE: Duration = Duration::from_secs(300);

// The companion executable receives secrets only on anonymous pipes.
fn companion() -> Option<PathBuf> {
    let path = if cfg!(debug_assertions) {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../dist/kitpass")
    } else {
        let exe = std::env::current_exe().ok()?;
        if exe.file_name()?.to_str()? == "Kitpass" {
            exe.with_file_name("kitpass-cli")
        } else {
            exe.with_file_name(if cfg!(windows) {
                "kitpass.exe"
            } else {
                "kitpass"
            })
        }
    };
    #[cfg(feature = "visual-tests")]
    let path = std::env::var_os("KITPASS_TEST_CLI")
        .map(PathBuf::from)
        .unwrap_or(path);
    Some(path)
}
fn invoke(request: Value) -> Option<Value> {
    let mut child = Command::new(companion()?)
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
    KeyEditor,
    NewVault,
    ChromeLink,
    Secrets,
    Connect,
    Share,
    Shared,
    Connecting,
    Kitshn,
    Setup,
    Device,
    Link,
    Rekey,
    RestoreDevice,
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

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum NoticeKind {
    #[default]
    Info,
    Success,
    Pending,
    Error,
}

fn extract_ask_url(message: &str) -> Option<String> {
    let start = message.find("https://")?;
    let tail = &message[start..];
    let end = tail
        .find(|c: char| c.is_whitespace())
        .unwrap_or(tail.len());
    let candidate = tail[..end].trim_end_matches('.');
    let rest = candidate.strip_prefix("https://")?;
    let (host_port, path) = rest.split_once("/ask/")?;
    if host_port.is_empty()
        || path.is_empty()
        || !host_port
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b':'))
        || !path
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        return None;
    }
    Some(candidate.to_owned())
}

struct Kitpass {
    finder: Finder,
    last_checked: Instant,
    appearance: Appearance,
    appearance_open: bool,
    palette: Palette,
    screen: Screen,
    login: Option<LoginAttempt>,
    account: Value,
    preview_site: bool,
    auth: String,
    viewer: String,
    resume_search: String,
    return_list: Screen,
    locked: bool,
    route: String,
    stamp: String,
    sharing: bool,
    directory: Value,
    secret_index: usize,
    who: String,
    approver: String,
    proof: bool,
    favorite: bool,
    duration: &'static str,
    share_title: String,
    fields: HashMap<&'static str, Entity<InputState>>,
    multiline: Option<Entity<TextareaState>>,
    session: Value,
    selected: String,
    notice: String,
    notice_kind: NoticeKind,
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
        .font_weight(FontWeight::EXTRA_BOLD)
        .child(s.into())
}
fn row() -> Div {
    div().flex().items_center().gap_3()
}
fn column() -> Div {
    div().flex().flex_col().gap_3()
}
impl Kitpass {
    fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let appearance = Appearance::load();
        let palette = appearance.apply(window, cx);
        cx.observe_window_appearance(window, |v, w, cx| {
            if v.appearance.mode == "system" {
                v.palette = v.appearance.apply(w, cx);
                cx.notify()
            }
        })
        .detach();
        let mut app = Self {
            finder: Finder::default(),
            last_checked: Instant::now(),
            appearance,
            appearance_open: false,
            palette,
            screen: Connecting,
            login: None,
            account: Value::Null,
            preview_site: false,
            auth: String::new(),
            viewer: String::new(),
            resume_search: String::new(),
            return_list: Logins,
            locked: false,
            route: String::new(),
            stamp: String::new(),
            sharing: false,
            directory: Value::Null,
            secret_index: 0,
            who: String::new(),
            approver: String::new(),
            proof: false,
            favorite: false,
            duration: "15m",
            share_title: String::new(),
            fields: HashMap::new(),
            multiline: None,
            session: Value::Null,
            selected: String::new(),
            notice: String::new(),
            notice_kind: NoticeKind::Info,
            file: String::new(),
            preview: Value::Null,
            confirm: false,
            busy: false,
            generation: 0,
            activity: Instant::now(),
        };
        #[cfg(target_os = "macos")]
        if !BACKGROUND_TEST {
            unsafe { kp_install() }
        }
        cx.observe_keystrokes(|view, e, w, cx| {
            let key = &e.keystroke;
            let modifiers = &key.modifiers;
            if (if cfg!(target_os = "macos") {
                modifiers.platform
            } else {
                modifiers.control
            }) && !modifiers.shift
                && !modifiers.alt
            {
                match key.key.as_str() {
                    "l" => view.lock(w, cx),
                    "k" => view.quick(1, w, cx),
                    "n" if view.screen == Secrets && view.directory["vaults"].is_array() => {
                        if view.auth.is_empty() && !view.busy {
                            view.appearance_open = false;
                            match view.finder.filter {
                                Filter::Vaults => view.perform("rooms", w, cx),
                                Filter::Access => {}
                                _ => view.edit_item(None, w, cx),
                            }
                        }
                    }
                    "n" => view.quick(3, w, cx),
                    "s" if view.screen == Editor => view.perform("save", w, cx),
                    "s" if view.screen == KeyEditor => view.save_item(w, cx),
                    "r" if view.screen == Secrets && view.auth.is_empty() && !view.busy => {
                        view.perform(
                            if view.directory["vaults"].is_array() {
                                "home"
                            } else {
                                "catalog"
                            },
                            w,
                            cx,
                        );
                    }
                    _ => {}
                }
                return;
            }
            if modifiers.modified()
                || view
                    .fields
                    .values()
                    .any(|input| input.read(cx).is_composing())
                || view
                    .multiline
                    .as_ref()
                    .is_some_and(|notes| notes.read(cx).is_composing())
            {
                return;
            }
            if key.key == "escape" {
                view.escape(w, cx);
                return;
            }
            if key.key == "enter"
                && view.locked
                && !view.busy
                && matches!(view.screen, Connect | Kitshn)
            {
                view.perform("home", w, cx);
                return;
            }
            if matches!(key.key.as_str(), "up" | "down")
                && view.auth.is_empty()
                && !view.busy
                && let Some(field) = view.search_field()
                && view.fields[field].read(cx).focus_handle(cx).is_focused(w)
                && !view.expire(w, cx)
            {
                view.activity = Instant::now();
                view.move_cursor(key.key == "down", cx);
            }
        })
        .detach();
        cx.observe_window_activation(window, |view, w, cx| {
            if w.is_window_active() && !view.busy && !view.locked && !view.expire(w, cx) {
                if view.screen == Secrets
                    && view.directory["vaults"].is_array()
                    && view.auth.is_empty()
                {
                    if view.last_checked.elapsed() > Duration::from_secs(15) {
                        view.dispatch("home", true, w, cx)
                    }
                } else if view.session["managed"] == true {
                    view.dispatch("check-access", true, w, cx)
                }
            }
        })
        .detach();
        // Accept the search before the companion returns the first Kitshn map.
        // No item actions are available until it confirms the current Member.
        app.directory = json!({"vaults":[]});
        app.show(Secrets, window, cx);
        app.call("start", window, cx);
        cx.spawn_in(window, async move |this, cx| {
            loop {
                cx.background_executor()
                    .timer(Duration::from_millis(150))
                    .await;
                if this
                    .update_in(cx, |view, w, cx| {
                        #[cfg(target_os = "macos")]
                        {
                            let action = unsafe { kp_action() };
                            if action != 0 {
                                view.quick(action, w, cx);
                                return;
                            }
                        }
                        if !view.expire(w, cx) {
                            view.poll_login(w, cx)
                        }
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
    fn escape(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let action = if self.appearance_open {
            "appearance"
        } else if self.login.is_some() {
            "cancel-login"
        } else if self.screen == Secrets && self.auth == "passkey" {
            "cancel-proof"
        } else {
            match self.screen {
                Secrets | Logins | Favorites if self.search_field().is_some() => "clear-search",
                KeyEditor => "back-items",
                ChromeLink | NewVault => "back-home",
                Editor | Share | Shared | Preview | Rotate | Rekey | Create | Recover | Link
                | Restore | RestoreDevice => "cancel",
                _ => return,
            }
        };
        self.perform(action, w, cx);
    }
    fn quick(&mut self, action: i32, w: &mut Window, cx: &mut Context<Self>) {
        if action == 2 {
            self.lock(w, cx);
            return;
        }
        if !BACKGROUND_TEST {
            cx.activate(true);
            w.activate_window();
        }
        if self.expire(w, cx)
            || self.busy
            || self.locked
            || !self.auth.is_empty()
            || !matches!(self.screen, Secrets | Logins | Favorites)
        {
            return;
        }
        self.activity = Instant::now();
        self.appearance_open = false;
        if action == 1 {
            match self.screen {
                Secrets => self.filter_items(Filter::All, w, cx),
                _ if self.session["managed"] == true => self.perform("settings", w, cx),
                Favorites => self.perform("vault", w, cx),
                _ => self.focus_search(w, cx),
            }
        } else if self.can_manage_logins() {
            match action {
                3 => self.perform("new", w, cx),
                4 => self.perform("stars", w, cx),
                _ => {}
            }
        }
    }
    fn expire(&mut self, w: &mut Window, cx: &mut Context<Self>) -> bool {
        if !self.locked && self.login.is_none() && self.activity.elapsed() >= IDLE {
            // Normal Kitshn work uses the signed-in OS session. Never leave a
            // password, unsaved item or import visible while the app is idle.
            if self.session["managed"] == true
                || (!self.viewer.is_empty() && self.session.is_null())
            {
                self.activity = Instant::now();
                if matches!(self.screen, Secrets | Logins | Favorites) && self.auth.is_empty() {
                    return false;
                }
                self.auth.clear();
                self.resume_search.clear();
                self.selected.clear();
                self.file.clear();
                self.generation += 1;
                self.busy = false;
                self.finder = Finder::default();
                self.show(Connect, w, cx);
                self.call("home", w, cx);
                return true;
            }
            self.lock(w, cx);
            return true;
        }
        false
    }
    fn lock(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        #[cfg(target_os = "macos")]
        unsafe {
            kp_clear()
        }
        self.login = None;
        self.finder = Finder::default();
        self.return_list = Logins;
        self.locked = true;
        self.auth.clear();
        self.viewer.clear();
        self.resume_search.clear();
        self.stamp.clear();
        self.route.clear();
        self.account = Value::Null;
        self.generation += 1;
        self.session = Value::Null;
        self.selected.clear();
        self.file.clear();
        self.busy = false;
        self.activity = Instant::now();
        self.show(Connecting, w, cx);
        self.call("status", w, cx);
    }
    fn multiline_field(&self, name: &str) -> bool {
        name == "Notes" || (name == "Content" && self.finder.plain)
    }
    fn focus_field(&self, name: &str, w: &mut Window, cx: &mut Context<Self>) {
        if self.multiline_field(name) {
            self.multiline
                .as_ref()
                .unwrap()
                .update(cx, |input, cx| input.focus(w, cx));
        } else {
            self.fields[name].update(cx, |input, cx| input.focus(w, cx));
        }
    }
    fn set_notice(&mut self, message: impl Into<String>, kind: NoticeKind) {
        self.notice = message.into();
        self.notice_kind = if self.notice.starts_with("Waiting for Kitshn approval") {
            NoticeKind::Pending
        } else {
            kind
        };
    }
    fn clear_notice(&mut self) {
        self.notice.clear();
        self.notice_kind = NoticeKind::Info;
    }
    fn field(
        &mut self,
        name: &'static str,
        value: String,
        masked: bool,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.multiline_field(name) {
            self.fields.remove(name);
            let placeholder = match name {
                "Notes" => "Optional private notes",
                "Content" if self.finder.edit.is_some() => "Enter a replacement value",
                "Content" => "Enter text to copy or fill",
                _ => name,
            };
            let state = cx.new(|cx| {
                TextareaState::new(w, cx)
                    .rows(2)
                    .placeholder(placeholder)
                    .default_value(value)
            });
            cx.subscribe_in(&state, w, |view, _, event: &InputEvent, w, cx| {
                if !view.expire(w, cx) && matches!(event, InputEvent::Change) {
                    view.activity = Instant::now();
                    view.confirm = false;
                    cx.notify();
                }
            })
            .detach();
            self.multiline = Some(state);
            return;
        }
        if name == "Content" {
            self.multiline = None;
        }
        let placeholder = match name {
            "Key name" if self.finder.plain => "HOME_CITY",
            "Key name" => "API_KEY",
            "Website" => "https://example.com",
            "Title" => "Work email",
            "Username" => "Email or username",
            "Content" if self.finder.edit.is_some() => "Enter a replacement",
            "Content" => "Enter content",
            _ => name,
        };
        let state = cx.new(|cx| {
            InputState::new(w, cx)
                .placeholder(placeholder)
                .masked(masked)
                .default_value(value)
        });
        cx.subscribe_in(&state, w, move |view, input, event: &InputEvent, w, cx| {
            if view.fields.get(name) != Some(&input) || view.expire(w, cx) {
                return;
            }
            match event {
                InputEvent::Change => {
                    view.activity = Instant::now();
                    view.confirm = false;
                    if view.search_field() == Some(name) {
                        view.finder.reset();
                        view.clear_notice();
                    }
                    cx.notify();
                }
                InputEvent::PressEnter {
                    secondary: false,
                    shift: true,
                } if !view.busy
                    && !input.read(cx).is_composing()
                    && matches!(view.screen, Secrets | Logins | Favorites)
                    && view.auth.is_empty() =>
                {
                    view.activity = Instant::now();
                    if let Some(Hit::Login(i)) = view.current_hit(cx)
                        && !text(&view.session["items"][i]["username"]).is_empty()
                    {
                        view.selected = text(&view.session["items"][i]["id"]);
                        view.perform("copy-user", w, cx);
                    }
                }
                InputEvent::PressEnter {
                    secondary: false,
                    shift: false,
                } if !view.busy && !input.read(cx).is_composing() => {
                    view.activity = Instant::now();
                    match view.screen {
                        Unlock => view.perform("unlock", w, cx),
                        KeyEditor if name == "Key name" => view.focus_field("Content", w, cx),
                        KeyEditor => view.save_item(w, cx),
                        Secrets | Logins | Favorites if view.auth.is_empty() => {
                            if let Some(hit) = view.current_hit(cx) {
                                view.activate_hit(hit, w, cx);
                            }
                        }
                        _ => {}
                    }
                }
                _ => {}
            }
        })
        .detach();
        self.fields.insert(name, state);
    }
    fn show(&mut self, next: Screen, w: &mut Window, cx: &mut Context<Self>) {
        self.generation += 1;
        if matches!(self.screen, Logins | Favorites | Secrets)
            && matches!(
                next,
                Editor
                    | KeyEditor
                    | ChromeLink
                    | NewVault
                    | Preview
                    | Share
                    | Shared
                    | Rotate
                    | Rekey
            )
        {
            self.return_list = self.screen;
            self.resume_search = self
                .search_field()
                .map(|field| self.read(field, cx))
                .unwrap_or_default();
        }
        self.fields.clear();
        self.multiline = None;
        self.clear_notice();
        self.confirm = false;
        self.screen = next;
        if !matches!(
            next,
            Share | Shared | Secrets | ChromeLink | NewVault | KeyEditor
        ) && !(next == Editor && self.return_list == Secrets)
            && !(self.session["managed"] == true && matches!(next, Logins | Favorites | Preview))
        {
            self.directory = Value::Null;
            self.share_title.clear()
        }
        self.who.clear();
        self.approver.clear();
        self.proof = false;
        self.duration = "15m";
        if next != Preview {
            self.preview = Value::Null
        }
        let names: &[&str] = match next {
            NewVault => &["Vault name"],
            ChromeLink
                if self.directory["current"] != true
                    && !self.directory["suggested"].is_string() =>
            {
                &["Extension link ID"]
            }
            Secrets => &[FIND],
            KeyEditor if self.finder.edit.is_some() => &["Content"],
            KeyEditor => &["Key name", "Content"],
            Share => &["Find a member"],
            Link | RestoreDevice => &["Recovery key"],
            Unlock | Restore => &["Master password"],
            Create => &["Master password", "Repeat password"],
            Recover => &["Recovery key", "Master password", "Repeat password"],
            Rotate => &["Current password", "Master password", "Repeat password"],
            Logins | Favorites if self.can_manage_logins() => &[FIND_LOGINS],
            Editor => &["Title", "Website", "Username", "Password", "Notes"],
            _ => &[],
        };
        for &name in names {
            let value = if self.search_field() == Some(name) && self.return_list == next {
                std::mem::take(&mut self.resume_search)
            } else {
                String::new()
            };
            self.field(
                name,
                value,
                name.to_lowercase().contains("password")
                    || name == "Recovery key"
                    || (name == "Content" && !self.finder.plain),
                w,
                cx,
            );
        }
        if let Some(first) = names.first() {
            self.focus_field(first, w, cx)
        }
        if matches!(next, Secrets | Logins | Favorites) {
            self.finder.reset();
            self.resume_search.clear();
            self.return_list = Logins;
        }
        cx.notify();
    }
    fn read(&self, key: &str, cx: &App) -> String {
        if self.multiline_field(key) {
            return self
                .multiline
                .as_ref()
                .map(|input| input.read(cx).value().to_string())
                .unwrap_or_default();
        }
        self.fields
            .get(key)
            .map(|f| f.read(cx).value().to_string())
            .unwrap_or_default()
    }
    fn call(&mut self, action: &'static str, w: &mut Window, cx: &mut Context<Self>) {
        self.dispatch(action, false, w, cx)
    }
    fn request(&self, action: &'static str, cx: &App) -> Option<Value> {
        let load = action == "load-names";
        let action = if load || action == "confirm-access" {
            "home"
        } else {
            action
        };
        let mut req = json!({"action":action,"version":self.session["version"],"key":self.session["key"],"id":self.selected});
        // The vault scope includes the proof used when it opened. A passkey for
        // another card must not change that scope on focus, copy or save.
        req["strong"] = (self.session["passkey"] == true).into();
        if load {
            req["loadCard"] = self.directory["requests"][self.secret_index]["cardId"].clone();
            req["viewer"] = self.directory["scope"].clone();
        }
        if !self.viewer.is_empty() && matches!(action, "unlock" | "home" | "rooms") {
            req["viewer"] = self.viewer.clone().into();
        }
        if matches!(action, "home" | "unlock") {
            req["strong"] = (self.proof
                || (action == "home"
                    && (self.account["strong"] == true || self.session["passkey"] == true)))
                .into();
            req["resume"] = (!self.proof).into();
            req["scope"] = self.session["scope"].clone();
        }
        if self.session.is_null() && self.screen == Secrets {
            req["home"] = true.into();
        }
        if matches!(
            action,
            "unlock" | "create" | "rotate" | "recover" | "restore" | "link"
        ) {
            req["pass"] = self.read("Master password", cx).into();
            req["again"] = self.read("Repeat password", cx).into();
            req["old"] = self
                .read(
                    if matches!(action, "recover" | "link" | "restore") {
                        "Recovery key"
                    } else {
                        "Current password"
                    },
                    cx,
                )
                .into();
        }
        if matches!(action, "catalog" | "secret" | "wire-request") {
            req["strong"] =
                (self.account["strong"] == true || self.proof || self.directory["strong"] == true)
                    .into();
            if self.screen == Secrets {
                req["scope"] = self.directory["scope"].clone();
                if action != "catalog" {
                    let item = &self.directory[if self.finder.request {
                        "requests"
                    } else {
                        "entries"
                    }][self.secret_index];
                    req["cardId"] = item["cardId"].clone();
                    req["secretKey"] = item["key"].clone();
                    req["kind"] = item["kind"].clone();
                    req["strong"] = (item["protected"] == true).into();
                    req["access"] = item["access"].clone();
                }
            }
        }

        if matches!(action, "add-item" | "update-item" | "delete-item") {
            let card = &self.directory["destinations"][self.finder.destination];
            req["strong"] = card["protected"].clone();
            req["revision"] = card["revision"].clone();
            req["cardId"] = card["cardId"].clone();
            req["kind"] = if self.finder.plain { "value" } else { "secret" }.into();
            req["secretKey"] = match self.finder.edit {
                Some(i) => self.directory["entries"][i]["key"].clone(),
                None => self.read("Key name", cx).trim().into(),
            };
            if action != "delete-item" {
                req["value"] = self.read("Content", cx).into();
            }
        }
        if matches!(action, "chrome-link" | "chrome-unlink") {
            req["revision"] = self.directory["revision"].clone();
        }
        if action == "chrome-link" {
            req["strong"] = false.into();
            req["items"] = self.proof.into();
            if self.directory["current"] == true {
                req["id"] = self.directory["extension"].clone();
                req["updateLink"] = true.into();
            } else if self.directory["suggested"].is_string() {
                req["id"] = self.directory["suggested"].clone();
                req["linkFolder"] = true.into();
            } else {
                req["id"] = self.read("Extension link ID", cx).trim().into();
            }
        }
        if action == "check-access" || matches!(action, "copy" | "copy-user") {
            req["scope"] = self.session["scope"].clone();
            if action != "check-access" {
                if let Some(item) = rows(&self.session["items"])
                    .iter()
                    .find(|e| e["id"] == self.selected)
                {
                    req["account"] = item.clone();
                }
            }
        }
        req["stamp"] = self.stamp.clone().into();
        if action == "done" {
            req["pending"] = self.session["pending"].clone();
        }
        req["previewSite"] = self.preview_site.into();
        req["route"] = self.route.clone().into();
        if matches!(action, "connect" | "rooms" | "create-vault") {
            if action == "create-vault" {
                req["id"] = self.read("Vault name", cx).into();
            }
            req["choice"] = self.selected.clone().into();
            req["strong"] = (self.proof || self.account["strong"] == true).into();
        }
        if matches!(action, "test" | "rotate-key") {
            let kind = if action == "test" { "test" } else { "rotate" };
            let Some(entry) = self.directory["entries"]
                .as_array()
                .and_then(|rows| rows.iter().find(|e| e["key"] == self.selected))
            else {
                return None;
            };
            req["digest"] = entry[kind].clone();
        }
        if action == "share" {
            req["grant"] = json!({"who":self.who,"approver":self.approver,"passkey":self.proof,"duration":self.duration,"review":self.directory["review"]});
        }
        if action == "save" {
            req["entry"] = json!({"name":self.read("Title",cx),"origin":self.read("Website",cx),"username":self.read("Username",cx),"password":self.read("Password",cx),"note":self.read("Notes",cx),"favorite":self.favorite});
        }
        if matches!(
            action,
            "preview" | "import" | "replace" | "backup" | "restore" | "inspect"
        ) {
            req["path"] = self.file.clone().into();
            req["digest"] = self.preview["digest"].clone();
        }
        Some(req)
    }
    fn dispatch(
        &mut self,
        action: &'static str,
        passive: bool,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(req) = self.request(action, cx) else {
            self.set_notice("Refresh shared logins.", NoticeKind::Error);
            cx.notify();
            return;
        };
        self.busy = !passive;
        let load_card = (action == "load-names").then(|| {
            let name = (!rows(&self.directory["entries"]).is_empty())
                .then(|| text(&self.directory["requests"][self.secret_index]["card"]));
            (text(&req["loadCard"]), name)
        });
        let saved = matches!(action, "add-item" | "update-item").then(|| {
            Selection::Item(
                text(&req["cardId"]),
                text(&req["kind"]),
                text(&req["secretKey"]),
            )
        });
        self.generation += 1;
        if action != "check-access" && !passive {
            self.clear_notice();
        }
        cx.notify();
        let generation = self.generation;
        let task = cx.background_executor().spawn(async move { invoke(req) });
        cx.spawn_in(w, async move |this, cx| {
            let response = task.await.unwrap_or_else(||json!({"error":"Could not open the Kitpass CLI. Build the companion executable first."}));
            let _ = this.update_in(cx, |view, w, cx| {
                if generation != view.generation || view.expire(w, cx) {
                    return;
                }
                view.busy = false;
                let standalone_load = action == "load-names" && !view.directory["vaults"].is_array();
                let opening = matches!(action,"home"|"start"|"load-names"|"confirm-access") || action == "unlock" && view.screen == Secrets;
                let loaded = load_card.is_some() && response["home"]["catalog"].is_object();
                let challenge = view.screen == Secrets && (view.proof || load_card.is_some()) && response["auth"] == "passkey";
                if challenge && action == "confirm-access" {
                    view.perform("passkey-login", w, cx);
                    return;
                }
                if opening && response["error"].is_string() && !challenge {
                    view.session = Value::Null;
                    view.stamp.clear();
                    view.account = Value::Null;
                    view.viewer.clear();
                    view.resume_search.clear();
                    view.finder = Finder::default();
                    view.return_list = Logins;
                    view.selected.clear();
                    view.show(Connect, w, cx);
                }
                if standalone_load && response["home"]["catalog"].is_object() {
                    view.receive(json!({"catalog": response["home"]["catalog"]}), w,cx);
                } else if matches!(action,"add-item"|"update-item"|"delete-item") && response["notice"].is_string(){
                    view.finder.filter = if view.finder.plain {Filter::Values} else {Filter::Secrets};
                    view.resume_search = match &saved {
                        Some(Selection::Item(_,_,key)) => key.clone(),
                        _ => String::new(),
                    };
                    view.show(Secrets,w,cx);
                    view.finder.saved = saved;
                    view.call("home",w,cx);
                    view.set_notice(text(&response["notice"]), NoticeKind::Success);
                }else{
                    view.receive(response, w, cx);
                }
                if loaded && let Some((card, name)) = load_card && view.screen == Secrets {
                    // The previous result can be a login or a different card.
                    view.finder.filter = Filter::All;
                    if let Some(name) = name && view.read(FIND, cx).is_empty() {
                        view.fields[FIND].update(cx, |s, cx| s.set_value(name, w, cx));
                    }
                    view.focus_search(w, cx);
                    let chosen = view.hits(cx).iter().position(|hit|
                        matches!(hit, Hit::Item(i) if view.directory["entries"][*i]["cardId"] == card)
                    );
                    view.finder.cursor = None;
                    if let Some(index) = chosen {
                        view.finder.select(index);
                    }
                }
                cx.notify();
            });
        }).detach();
    }
    fn receive(&mut self, mut answer: Value, w: &mut Window, cx: &mut Context<Self>) {
        if self.screen == Secrets {
            self.proof = false;
        }
        if answer["error"].is_string() {
            if answer["auth"].is_string() {
                self.auth = text(&answer["auth"]);
            }

            if answer["lock"] == true {
                self.resume_search.clear();
                self.finder = Finder::default();
                self.return_list = Logins;
                self.account = Value::Null;
                self.generation += 1;
                #[cfg(target_os = "macos")]
                unsafe {
                    kp_clear()
                }
                self.session = Value::Null;
                self.selected.clear();
                self.file.clear();
                self.viewer.clear();
                self.stamp.clear();
                self.locked = true;
                self.show(
                    if self.route.starts_with("Kitshn vault") {
                        Kitshn
                    } else {
                        Connecting
                    },
                    w,
                    cx,
                );
            }
            if !matches!(self.screen, Connect | NewVault) || answer["auth"].is_null() {
                self.set_notice(text(&answer["error"]), NoticeKind::Error);
            }
            return;
        }
        if answer["access"] == true {
            return;
        }
        if answer["copyDraft"] == true && self.screen == Editor {
            self.set_notice(copy_secret(self.read("Password", cx), cx), NoticeKind::Success);
            return;
        }
        if answer["stamp"].is_string() {
            self.stamp = text(&answer["stamp"]);
        }
        if answer["home"].is_object() {
            // Use the row selected when the reply arrives. The user can move
            // during a background refresh, and a row can move or disappear.
            let selected = self.finder.saved.take().or_else(|| {
                if self.screen == Secrets {
                    self.current_hit(cx).map(|hit| self.selection(hit))
                } else {
                    None
                }
            });
            self.last_checked = Instant::now();
            if answer["route"].is_string() {
                self.route = text(&answer["route"]);
                self.sharing = answer["sharing"] == true;
            }
            self.auth.clear();
            self.locked = false;
            let home = &mut answer["home"];
            if self.session["managed"] == true && home["resumeVault"] != true {
                self.session = Value::Null;
                self.stamp.clear();
            }
            self.viewer = text(&home["viewer"]);
            self.account = home["account"].take();
            self.directory = home["catalog"].take();
            if !self.directory.is_object() {
                self.directory = json!({"entries":[]});
            }
            self.directory["vaults"] = home["vaults"].take();
            self.directory["unlock"] = home["unlock"].take();
            self.directory["unavailable"] = home["notice"]
                .as_str()
                .is_some_and(|s| !s.is_empty())
                .into();
            self.finder.request = false;
            if self.finder.filter == Filter::Access && rows(&self.directory["requests"]).is_empty()
            {
                self.finder.filter = Filter::All;
                self.finder.cursor = None;
            }
            if self.screen != Secrets {
                self.show(Secrets, w, cx);
            }
            if let Some(selected) = selected {
                self.select_match(selected, cx);
            } else if self.finder.cursor.is_some() {
                self.finder.reset();
            }
            if !text(&home["notice"]).is_empty() {
                self.set_notice(text(&home["notice"]), NoticeKind::Error);
            }
        } else if answer["rooms"].is_array() {
            self.directory = answer;
            self.selected.clear();
            self.auth.clear();
            let strong = self.proof;
            if strong {
                self.account["strong"] = true.into();
            }
            self.show(NewVault, w, cx);
            self.proof = strong;
        } else if answer["chrome"].is_object() {
            let vault = rows(&self.directory["vaults"])
                .iter()
                .find(|v| v["connected"] == true)
                .map(|v| format!("{} / {}", text(&v["room"]), text(&v["name"])))
                .or_else(|| self.directory["vaultLabel"].as_str().map(str::to_owned));
            self.directory = answer["chrome"].take();
            self.directory["vault"] = answer["vault"].take();
            if answer["linkRoute"] == self.route {
                self.directory["vaultLabel"] = vault.into();
            }
            self.show(ChromeLink, w, cx);
            self.proof = self.directory["current"] == true && self.directory["values"] == true;
        } else if answer["account"].is_object() {
            self.account = answer["account"].take();
            self.proof = self.account["strong"] == true;
            self.auth.clear();
            if self.return_list == NewVault {
                self.return_list = Secrets;
                self.call("rooms", w, cx);
            } else {
                self.call("home", w, cx);
            }
        } else if answer["catalog"].is_object() {
            self.directory = answer["catalog"].take();
            self.auth.clear();
            self.finder.reset();
            if self.screen != Secrets {
                self.show(Secrets, w, cx);
            }
        } else if answer["created"].is_string() {
            self.call("home", w, cx);
        } else if answer["choose"] == true {
            self.route.clear();
            self.show(Connect, w, cx);
            if !self.locked {
                self.call("home", w, cx);
            }
        } else if answer["connected"] == true {
            self.selected.clear();
            self.preview_site = false;
            self.sharing = true;
            self.route = text(&answer["route"]);
            self.proof = answer["protected"] == true;
            self.call("unlock", w, cx);
        } else if answer["url"].is_string() {
            cx.open_url(&text(&answer["url"]));
        } else if answer["info"].is_object() {
            self.directory["info"] = answer["info"].take();
        } else if let Some(exists) = answer["exists"].as_bool() {
            self.route = text(&answer["route"]);
            self.sharing = answer["sharing"] == true;
            if answer["managed"] != true {
                self.locked = false;
            }
            self.show(
                if answer["managed"] == true {
                    Kitshn
                } else if !exists {
                    Setup
                } else if answer["device"] == true {
                    Device
                } else {
                    Unlock
                },
                w,
                cx,
            );
            if self.screen == Kitshn && !self.locked {
                self.call("home", w, cx);
            }
        } else if let Some(device) = answer["restoreDevice"].as_bool() {
            self.show(if device { RestoreDevice } else { Restore }, w, cx);
        } else if answer["directory"].is_object() {
            self.directory = answer["directory"].take();
            self.share_title = text(&answer["title"]);
            self.show(
                if answer["action"] == "shares" {
                    Shared
                } else {
                    Share
                },
                w,
                cx,
            );
        } else if answer["refresh"] == true {
            self.show(self.return_list, w, cx);
            self.set_notice(text(&answer["notice"]), NoticeKind::Success);
        } else if answer["key"].is_string() || answer["managed"] == true {
            let saved = answer["selected"].take();
            self.session = answer;
            if !text(&self.session["code"]).is_empty() {
                self.show(RecoveryKey, w, cx)
            } else if let Some(id) = saved.as_str() {
                self.resume_search.clear();
                self.finder.filter = Filter::All;
                let target = if self.return_list == Secrets {
                    Secrets
                } else {
                    Logins
                };
                self.show(target, w, cx);
                self.select_match(Selection::Login(id.to_owned()), cx);
                self.set_notice("Login saved.", NoticeKind::Success);
            } else if matches!(self.screen, Editor | Preview | Rekey | Rotate) {
                self.show(self.return_list, w, cx)
            } else if matches!(self.screen, Logins | Favorites) {
                self.finder.reset();
                self.confirm = false;
            } else {
                self.show(Logins, w, cx)
            }
        } else if answer["detail"].is_object() {
            self.show(Editor, w, cx);
            let item = answer["detail"].take();
            self.favorite = item["favorite"] == true;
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
            self.confirm = false;
            self.field("Password", text(&answer["generated"]), true, w, cx);
            self.set_notice("Generated a 24-character password.", NoticeKind::Success);
        } else if answer["copy"].is_string() {
            if answer["request"] == true {
                let _ = copy_secret(text(&answer["copy"]), cx);
                self.set_notice(
                    "Request copied. Send it to the card owner. No Ask was sent.",
                    NoticeKind::Success,
                );
            } else {
                self.set_notice(copy_secret(text(&answer["copy"]), cx), NoticeKind::Success);
            }
        } else {
            let msg = text(&answer["notice"]);
            let kind = if msg.starts_with("Waiting for Kitshn approval") {
                NoticeKind::Pending
            } else if msg.is_empty() {
                NoticeKind::Info
            } else {
                NoticeKind::Success
            };
            self.set_notice(msg, kind)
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
                    if action == "restore" && view.session["managed"] != true {
                        view.call("inspect", w, cx)
                    } else {
                        view.call(action, w, cx)
                    }
                }
            });
        })
        .detach();
    }
    fn perform(&mut self, action: &'static str, w: &mut Window, cx: &mut Context<Self>) {
        if action == "lock" {
            self.lock(w, cx);
            return;
        }
        if self.expire(w, cx) {
            return;
        }
        self.activity = Instant::now();
        if action == "cancel-login" && self.login.is_some() {
            self.busy = false;
        }
        if self.busy {
            return;
        }
        match action {
            "card-access" => self.filter_items(Filter::Access, w, cx),
            "confirm-access" => {
                if self.screen != Secrets || self.directory["unlock"] != true {
                    return;
                }
                if !self.directory["vaults"].is_array() {
                    self.perform("catalog-passkey", w, cx);
                } else if self.account["kind"] == "person" {
                    self.proof = true;
                    self.call("confirm-access", w, cx)
                }
            }
            "add-key" => self.edit_item(None, w, cx),
            "manual-extension" => {
                self.directory["suggested"] = Value::Null;
                self.show(ChromeLink, w, cx)
            }
            "dismiss-notice" => {
                self.clear_notice();
                cx.notify()
            }
            "open-ask" => {
                if let Some(url) = extract_ask_url(&self.notice) {
                    cx.open_url(&url);
                }
            }
            "toggle-favorite" => {
                self.favorite = !self.favorite;
                cx.notify()
            }
            "copy-extension-path" => {
                if self.directory["suggested"].is_string() && !BACKGROUND_TEST {
                    cx.write_to_clipboard(ClipboardItem::new_string(
                        "~/Library/Application Support/Kitpass/Chrome".into(),
                    ));
                    self.set_notice(
                        "Folder path copied. In Load unpacked, press ⇧⌘G and paste it.",
                        NoticeKind::Success,
                    );
                    cx.notify()
                }
            }
            "appearance" => {
                self.appearance_open = !self.appearance_open;
                cx.notify()
            }
            "back-items" => self.show(Secrets, w, cx),
            "clear-search" => {
                if let Some(name) = self.search_field() {
                    self.fields[name].update(cx, |input, cx| {
                        input.set_value("", w, cx);
                        input.focus(w, cx);
                    });
                    self.finder.reset();
                    self.notice.clear();
                    cx.notify()
                }
            }
            "back-home" => {
                self.proof = false;
                self.auth.clear();
                self.call("home", w, cx)
            }
            "new" => {
                self.selected.clear();
                self.favorite = false;
                self.show(Editor, w, cx)
            }
            "vault" => self.show(Logins, w, cx),
            "stars" => self.show(Favorites, w, cx),
            "home" => {
                self.locked = false;
                self.auth.clear();
                self.proof = false;
                if self.screen != Secrets {
                    self.finder.filter = Filter::All;
                }
                self.call("home", w, cx)
            }
            "cancel-proof" => {
                self.auth.clear();
                self.account["strong"] = false.into();
                self.focus_search(w, cx);
                self.call(
                    if self.directory["vaults"].is_array() {
                        "home"
                    } else {
                        "catalog"
                    },
                    w,
                    cx,
                )
            }
            "open-protected" => {
                self.proof = true;
                self.call("unlock", w, cx)
            }
            "rooms-passkey" => {
                self.proof = true;
                self.call("rooms", w, cx)
            }
            "catalog-passkey" => {
                self.proof = true;
                self.call(
                    if self.directory["vaults"].is_array() {
                        "home"
                    } else {
                        "catalog"
                    },
                    w,
                    cx,
                )
            }
            "local" => {
                self.preview_site = true;
                self.show(Connecting, w, cx);
                self.call("status", w, cx)
            }
            "settings" if self.session["managed"] == true => {
                self.finder.filter = Filter::All;
                self.auth.clear();
                self.resume_search = self.read(FIND_LOGINS, cx);
                self.return_list = Secrets;
                // Give the field focus immediately so a fast typist can start before the refresh.
                self.directory = json!({"vaults":[]});
                self.show(Secrets, w, cx);
                self.focus_search(w, cx);
                self.call("home", w, cx)
            }
            "settings" | "cancel-login" => {
                self.login = None;
                self.session = Value::Null;
                self.stamp.clear();
                self.file.clear();
                self.selected.clear();
                self.busy = false;
                self.auth.clear();
                self.show(Connect, w, cx);
                self.call("home", w, cx)
            }
            "sign-in" | "passkey-login" => {
                let strong = action == "passkey-login";
                if self.screen == Secrets {
                    self.finder.saved = if self.finder.cursor.is_none() {
                        Some(Selection::Missing)
                    } else {
                        self.current_hit(cx).map(|hit| self.selection(hit))
                    };
                    self.resume_search = self.read(FIND, cx);
                    self.return_list = Secrets;
                } else if self.screen == NewVault {
                    self.return_list = NewVault;
                }
                self.stamp.clear();
                self.session = Value::Null;
                self.selected.clear();
                self.file.clear();
                self.locked = false;
                self.show(Connect, w, cx);
                self.auth = if strong { "passkey" } else { "login" }.into();
                self.login = LoginAttempt::start(strong);
                self.busy = self.login.is_some();
                if !self.busy {
                    self.set_notice(
                        "Could not start Kitpass. Check the installation.",
                        NoticeKind::Error,
                    );
                }
                cx.notify();
            }
            "password" => self.show(Create, w, cx),
            "pair" => self.show(Link, w, cx),
            "keys" => self.show(Rekey, w, cx),
            "retry" => self.call("status", w, cx),
            "reset" => self.show(Recover, w, cx),
            "change" => self.show(Rotate, w, cx),
            "delete" | "delete-item" if !self.confirm => {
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
                    self.show(self.return_list, w, cx)
                }
            }
            "copy-draft" if self.session["managed"] == true => self.call("copy-draft", w, cx),
            "copy-key" | "copy-draft" => {
                let value = if action == "copy-key" {
                    text(&self.session["code"])
                } else {
                    self.read("Password", cx)
                };
                self.set_notice(copy_secret(value, cx), NoticeKind::Success);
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
    ) -> Button {
        let tone = match action {
            "delete" | "delete-item" => Tone::Danger,
            _ if primary => Tone::Action,
            _ => Tone::Default,
        };
        self.palette
            .button(action, label, self.hint(action, label), tone, cx)
            .on_click(cx.listener(move |v, _, w, cx| v.perform(action, w, cx)))
    }
    fn subtle_button(
        &self,
        action: &'static str,
        label: &'static str,
        cx: &Context<Self>,
    ) -> Button {
        self.palette
            .button(action, label, self.hint(action, label), Tone::Subtle, cx)
            .on_click(cx.listener(move |v, _, w, cx| v.perform(action, w, cx)))
    }
    fn nav_count(
        &self,
        action: &'static str,
        icon: IconName,
        label: &'static str,
        selected: bool,
        count: Option<usize>,
        cx: &Context<Self>,
    ) -> Button {
        self.palette
            .navigation(
                action,
                icon,
                label,
                self.hint(action, label),
                selected,
                count,
                cx,
            )
            .when(
                matches!(action, "vault" | "stars" | "shares" | "catalog"),
                |b| b.toggled(selected),
            )
            .on_click(cx.listener(move |v, _, w, cx| v.perform(action, w, cx)))
    }
    fn nav(
        &self,
        action: &'static str,
        icon: IconName,
        label: &'static str,
        selected: bool,
        cx: &Context<Self>,
    ) -> Button {
        self.nav_count(action, icon, label, selected, None, cx)
    }
    fn vault_nav(&self, cx: &Context<Self>) -> Div {
        let p = self.palette;
        let managed = self.session["managed"] == true;
        let owner = self.can_manage_logins();
        let items = rows(&self.session["items"]);
        let login_count = items.len();
        let fav_count = items.iter().filter(|e| e["favorite"] == true).count();
        let mut section = column().gap_1();
        if managed {
            let heading = text(&self.session["name"]);
            section = section.child(
                p.muted(if heading.is_empty() {
                    "VAULT".into()
                } else {
                    heading
                })
                .font_weight(FontWeight::EXTRA_BOLD)
                .truncate()
                .mt_3()
                .px_2(),
            );
        }
        if owner {
            section = section
                .child(self.nav_count(
                    "vault",
                    IconName::FolderOpen,
                    "Logins",
                    self.screen == Logins,
                    Some(login_count),
                    cx,
                ))
                .child(self.nav_count(
                    "stars",
                    IconName::Star,
                    "Favorites",
                    self.screen == Favorites,
                    Some(fav_count),
                    cx,
                ));
        }
        if self.sharing {
            section = section.child(self.nav(
                "shares",
                IconName::User,
                "Shared logins",
                self.screen == Shared,
                cx,
            ));
        }
        if !managed && matches!(self.screen, Logins | Favorites | Secrets) {
            section = section.child(self.nav(
                "catalog",
                IconName::Asterisk,
                "Kitshn items",
                self.screen == Secrets,
                cx,
            ));
        }
        if owner {
            if !managed {
                section = section.child(
                    p.muted("VAULT")
                        .font_weight(FontWeight::EXTRA_BOLD)
                        .mt_3()
                        .px_2(),
                );
            }
            section = section
                .child(self.nav(
                    "pick",
                    IconName::FileText,
                    "Import CSV",
                    self.screen == Preview,
                    cx,
                ))
                .child(self.nav("backup", IconName::HardDrive, "Encrypted backup", false, cx));
            if managed && (self.session["restoring"] == true || items.is_empty()) {
                section = section.child(self.nav(
                    "restore",
                    IconName::RotateCw,
                    if self.session["restoring"] == true {
                        "Resume restore"
                    } else {
                        "Restore backup"
                    },
                    false,
                    cx,
                ));
            }
            if self.session["restoring"] == true {
                section = section.child(self.button(
                    "stop-restore",
                    "Keep restored logins",
                    false,
                    cx,
                ));
            }
            if !managed {
                section = section.child(self.nav(
                    "keys",
                    IconName::Settings2,
                    if self.session["device"] == true {
                        "Replace vault keys"
                    } else {
                        "Use a device key"
                    },
                    self.screen == Rekey,
                    cx,
                ));
                if self.session["device"] != true {
                    section = section.child(self.nav(
                        "change",
                        IconName::Asterisk,
                        "Change password",
                        self.screen == Rotate,
                        cx,
                    ));
                }
            }
        }
        section
    }
    fn hint(&self, action: &'static str, label: &'static str) -> &'static str {
        match action {
            "appearance" if self.appearance_open => "Close appearance settings.",
            "appearance" => "Choose a theme and color mode.",
            "settings" => "Search all visible items and logins.",
            "home" if self.screen == Secrets => "Refresh items and access from Kitshn.",
            "confirm-access" => "Check your Kitshn session and confirm in the browser if needed.",
            "card-access" => "See which cards hide item names.",
            "chrome-status" => "Connect or unlink the Chrome extension.",
            "copy-extension-path" => "Copy the path for Load unpacked in Chrome.",
            "manual-extension" => "Link a copy of Kitpass from another folder.",
            "rooms" => "Choose a Room for a new login vault.",
            "rooms-passkey" => "Check whether your current passkey session covers these Rooms.",
            "add-key" => "Save a new item.",
            "add-item" => "Save this item to the selected card.",
            "update-item" => "Replace this item’s content.",
            "delete-item" if self.confirm => "Permanently delete this item.",
            "delete-item" => "Ask to delete this item.",
            "back-items" => "Discard this draft and return to the item list.",
            "clear-search" => "Clear the query and show all results.",
            "back-home" => "Return to your items.",
            "shares" => "Check shared logins and manage access.",
            "catalog" => "Browse secret names on Kitshn cards.",
            "vault" => "Show all saved logins.",
            "stars" => "Show your favorite logins.",
            "pick" => "Preview logins from a CSV file.",
            "stop-restore" => "Stop this restore. Keep all logins already written.",
            "backup" => "Save an encrypted copy of this vault.",
            "change" => "Replace the master password and recovery key.",
            "lock" => "Lock your vault.",
            "new" => "Create a login.",
            "unlock" if self.screen == Kitshn => "Check the current Kitshn session and Wires.",
            "unlock" if self.screen == Device => "Use your Kitshn access and device key.",
            "unlock" => "Open the vault with your password.",
            "reset" => "Reset the password with your recovery key.",
            "restore" => "Select an encrypted backup.",
            "save" => "Save this login.",
            "delete" if self.confirm => "Permanently delete this login.",
            "delete" => "Ask to delete this login.",
            "generate" => "Generate a 24-character password.",
            "copy-draft" => "Copy the password.",
            "copy-key" => "Copy your recovery key.",
            "cancel" => "Discard changes and go back.",
            "done" => "Continue to your vault.",
            "dismiss-notice" => "Dismiss this notice.",
            "open-ask" => "Open this approval request in Kitshn.",
            "toggle-favorite" => "Show this login in Favorites.",
            "import" => "Add new accounts and skip duplicates.",
            "replace" => "Add new accounts and update changed logins.",
            _ => label,
        }
    }
    fn input(&self, key: &'static str) -> Div {
        let label = match key {
            "Content" if self.finder.plain => "Plain value",
            "Content" => "Secret content",
            _ => key,
        };
        if self.multiline_field(key) {
            return column()
                .gap_1()
                .child(self.palette.muted(label).font_weight(FontWeight::BOLD))
                .child(
                    Textarea::new(self.multiline.as_ref().unwrap())
                        .disabled(self.busy)
                        .aria_label(label)
                        .bg(self.palette.surface)
                        .border(self.palette.width())
                        .when(cfg!(target_os = "macos"), |t| {
                            t.font_family(".SystemUIFont")
                        }),
                );
        }
        let mono = matches!(
            key,
            "Key name" | "Website" | "Extension link ID" | "Recovery key"
        );
        let mut input = Input::new(&self.fields[key])
            .disabled(self.busy)
            .aria_label(label)
            .bg(self.palette.surface)
            .border(self.palette.width())
            .when(mono, |i| i.font_family("JetBrains Mono"))
            .when(!mono && cfg!(target_os = "macos"), |i| {
                i.font_family(".SystemUIFont")
            })
            .h(px(40.));
        if key.to_lowercase().contains("password")
            || key == "Recovery key"
            || (key == "Content" && !self.finder.plain)
        {
            input = input.content_type(InputContentType::Password);
            if key == "Password" || key == "Content" {
                input = input.mask_toggle();
            }
        }
        column()
            .gap_1()
            .child(self.palette.muted(label).font_weight(FontWeight::BOLD))
            .child(input)
    }
    fn form(&self, cx: &Context<Self>) -> Div {
        let card = || self.palette.card().w(px(470.)).gap_4();
        match self.screen {
            Connect | Kitshn => return self.connection_panel(cx),
            ChromeLink => return self.chrome_panel(cx),
            NewVault => return self.new_vault_panel(cx),
            Connecting => {
                let panel = card()
                    .child(title("Kitshn"))
                    .child(self.palette.muted(if self.busy {
                        "Contacting Kitshn…"
                    } else {
                        "Check your Kitshn connection."
                    }));
                return if self.busy {
                    panel
                } else {
                    panel
                        .child(self.button("retry", "Try again", true, cx))
                        .when(
                            self.auth == "passkey"
                                && std::env::var_os("KITPASS_URL").is_none()
                                && !self.preview_site,
                            |panel| {
                                panel.child(self.button(
                                    "passkey-login",
                                    "Sign in with a passkey",
                                    false,
                                    cx,
                                ))
                            },
                        )
                };
            }
            Setup | Device => {
                let setup = self.screen == Setup;
                let mut panel=card()
             .child(title(if setup{"Create your vault"}else{"Welcome back"}))
             .child(self.palette.muted(if setup{"Use your Kitshn session and this computer’s secure key store. Save a recovery key to link other devices."}else{"Use your Kitshn session on this trusted computer."}))
             .child(self.button(if setup{"setup"}else{"unlock"},"Continue with Kitshn",true,cx));
                if setup {
                    panel = panel
                        .child(self.button("password", "Use a master password instead", false, cx))
                        .child(self.button("restore", "Restore backup", false, cx))
                } else {
                    panel = panel.child(self.button("pair", "Use recovery key", false, cx))
                }
                return panel;
            }
            _ => {}
        }
        let (heading, description, action, label) = match self.screen {
            Link => (
                "Link this computer",
                "Enter your recovery key once to trust this computer.",
                "link",
                "Link computer",
            ),
            RestoreDevice => (
                "Restore your backup",
                "Use the recovery key for this backup.",
                "load",
                "Restore",
            ),
            Rekey => (
                "Replace vault keys",
                "Only this computer will stay linked. Save the new recovery key to reconnect your other devices.",
                "rekey",
                "Replace keys",
            ),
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
        let mut form = self
            .palette
            .card()
            .w(px(458.))
            .gap_4()
            .child(title(heading))
            .child(self.palette.muted(description));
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

            _ => self.button("cancel", "Cancel", false, cx),
        };
        form.child(
            row()
                .child(self.button(action, label, true, cx))
                .child(secondary),
        )
    }
    fn sidebar(&self, cx: &Context<Self>) -> impl IntoElement {
        let p = self.palette;
        let home = self.directory["vaults"].is_array()
            && (self.screen == Secrets
                || (self.session["managed"] == true && matches!(self.screen, Logins | Favorites)));
        let vault =
            !self.session.is_null() && !matches!(self.screen, RecoveryKey | Connect | Connecting);
        let mut nav = column()
            .gap_1()
            .id("navigation")
            .overflow_y_scroll()
            .flex_1()
            .min_h_0();
        if self.appearance_open {
            nav = nav
                .child(self.nav("appearance", IconName::ArrowLeft, "Back", false, cx))
                .child(title("Appearance").mt_2())
                .child(self.picker(cx).mt_2());
        } else if home {
            nav = nav.child(self.finder_nav(cx));
        } else if self.screen == Editor {
            nav = nav.child(self.nav(
                "cancel",
                IconName::ArrowLeft,
                match self.return_list {
                    Secrets => "Back to items",
                    Favorites => "Back to favorites",
                    _ => "Back to logins",
                },
                false,
                cx,
            ));
        } else if matches!(self.screen, ChromeLink | NewVault | KeyEditor) {
            nav = nav.child(self.nav(
                if self.screen == KeyEditor {
                    "back-items"
                } else {
                    "back-home"
                },
                IconName::ArrowLeft,
                "Back to items",
                false,
                cx,
            ));
        } else if vault {
            let managed = self.session["managed"] == true;
            if managed && matches!(self.screen, Logins | Favorites) {
                nav = nav.child(self.nav(
                    "settings",
                    IconName::LayoutDashboard,
                    "All items",
                    false,
                    cx,
                ));
            }
            nav = nav.child(self.vault_nav(cx));
        } else {
            nav = nav
                .when(
                    cfg!(debug_assertions)
                        && !BACKGROUND_TEST
                        && self.login.is_none()
                        && self.screen == Connect
                        && self.route.is_empty()
                        && std::env::var_os("KITPASS_URL").is_none()
                        && !Appearance::path()
                            .is_some_and(|file| file.with_file_name("connection.json").exists()),
                    |s| s.child(self.button("local", "Try local preview", false, cx)),
                )
                .when(
                    self.login.is_none() && matches!(self.screen, Device | Unlock | Setup),
                    |s| s.child(self.nav("catalog", IconName::Asterisk, "Kitshn items", false, cx)),
                )
                .when(
                    !self.busy
                        && !self.locked
                        && !matches!(self.screen, Connect | Secrets | ChromeLink | NewVault)
                        && self.session.is_null()
                        && std::env::var_os("KITPASS_VAULT").is_none()
                        && std::env::var_os("KITPASS_CARD").is_none()
                        && std::env::var_os("KITPASS_URL").is_none(),
                    |s| s.child(self.nav("settings", IconName::Settings, "Connection", false, cx)),
                );
        }
        let mut footer = column().gap_1().flex_none().child(p.divider());
        if !self.account.is_null() && !self.locked && self.login.is_none() {
            let strong = self.account["strong"] == true;
            footer = footer.child(
                column()
                    .gap(px(2.))
                    .px_2()
                    .py(px(2.))
                    .child(
                        div()
                            .min_w_0()
                            .text_sm()
                            .font_weight(FontWeight::EXTRA_BOLD)
                            .truncate()
                            .child(text(&self.account["name"])),
                    )
                    .child(
                        row()
                            .gap_2()
                            .child(p.muted(text(&self.account["kind"])).text_xs())
                            .when(strong, |r| {
                                r.child(p.badge("Passkey", p.stickers[1], rgb(0).into()))
                            }),
                    )
                    .child(p.muted(text(&self.account["zone"])).text_xs().truncate()),
            );
        } else if vault && self.session["managed"] != true {
            footer = footer.child(p.muted("Locks after 5 min").px_2());
        }
        if !self.appearance_open {
            if self.login.is_none()
                && !self.locked
                && (matches!(self.screen, Connect | Secrets)
                    || (self.session["managed"] == true && matches!(self.screen, Logins | Favorites)))
            {
                footer = footer.child(self.nav(
                    "chrome-status",
                    IconName::Globe,
                    "Link Chrome",
                    false,
                    cx,
                ));
            }
            footer =
                footer.child(self.nav("appearance", IconName::Palette, "Appearance", false, cx));
        }
        if vault || matches!(self.screen, Secrets | KeyEditor | NewVault | ChromeLink) {
            footer = footer.child(
                self.button("lock", "Lock", false, cx)
                    .mt_1()
                    .accessibility_label("Lock Kitpass")
                    .child(p.muted(if cfg!(target_os = "macos") {
                        "⌘L"
                    } else {
                        "Ctrl L"
                    })),
            );
        }
        column()
            .gap_3()
            .w(px(236.))
            .flex_none()
            .h_full()
            .px_3()
            .py_4()
            .bg(p.raised)
            .border_r(p.width())
            .border_color(p.border)
            .child(
                row()
                    .px_2()
                    .mb_1()
                    .child(p.sticker("K·", 2))
                    .child(title("Kitpass")),
            )
            .child(nav)
            .child(footer)
    }
    fn feedback(&self, cx: &Context<Self>) -> Div {
        let p = self.palette;
        if self.busy {
            return p.surface().bg(p.raised).px_3().py_2().child(
                row()
                    .gap_2()
                    .child(IconName::LoaderCircle)
                    .child(
                        div()
                            .text_sm()
                            .font_weight(FontWeight::SEMIBOLD)
                            .child("Working…"),
                    ),
            );
        }
        let kind = if self.notice.starts_with("Waiting for Kitshn approval") {
            NoticeKind::Pending
        } else {
            self.notice_kind
        };
        let (bg, fg, icon) = match kind {
            NoticeKind::Success => (p.stickers[1], rgb(0).into(), IconName::Check),
            NoticeKind::Pending => (p.stickers[2], rgb(0).into(), IconName::Bell),
            NoticeKind::Error => (p.error_bg, p.error, IconName::TriangleAlert),
            NoticeKind::Info => (p.surface, p.text, IconName::Info),
        };
        let ask_url = (kind == NoticeKind::Pending)
            .then(|| extract_ask_url(&self.notice))
            .flatten();
        let display = match &ask_url {
            Some(url) => self
                .notice
                .replace(url, "")
                .replace("  ", " ")
                .trim()
                .to_owned(),
            None => self.notice.clone(),
        };
        let mut bar = row()
            .gap_2()
            .flex_1()
            .min_w_0()
            .child(icon)
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .text_sm()
                    .when(cfg!(target_os = "macos"), |d| {
                        d.font_family(".SystemUIFont")
                    })
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(display),
            );
        if ask_url.is_some() {
            bar = bar.child(
                self.button("open-ask", "Open request", false, cx)
                    .icon(IconName::ExternalLink)
                    .h(px(30.)),
            );
        }
        bar = bar.child(
            p.button(
                "dismiss-notice",
                "",
                "Dismiss this notice.",
                Tone::Subtle,
                cx,
            )
            .icon(IconName::Close)
            .h(px(28.))
            .w(px(28.))
            .px_0()
            .accessibility_label("Dismiss notice")
            .on_click(cx.listener(|v, _, w, cx| v.perform("dismiss-notice", w, cx))),
        );
        div()
            .bg(bg)
            .text_color(fg)
            .border(p.width())
            .border_color(p.border)
            .rounded(p.radius())
            .px_3()
            .py_2()
            .child(bar)
    }
    fn login_editor(&self, cx: &Context<Self>) -> Div {
        let p = self.palette;
        let editing = !self.selected.is_empty();
        let mut form = p.card().max_w(px(740.)).child(
            row()
                .justify_between()
                .child(title(if editing { "Edit login" } else { "New login" }))
                .child(self.subtle_button("cancel", "Cancel", cx)),
        );
        if self.session["managed"] == true {
            form = form.child(p.muted(format!(
                "{}  ·  Vault access · {}",
                text(&self.session["name"]),
                names(&self.session["readers"])
            )));
        }
        form.child(self.input("Title"))
            .child(
                row()
                    .child(self.input("Website").flex_1().min_w_0())
                    .child(self.input("Username").flex_1().min_w_0()),
            )
            .child(
                row()
                    .items_end()
                    .gap_2()
                    .child(self.input("Password").flex_1().min_w_0())
                    .child(
                        self.button("generate", "Generate", false, cx)
                            .icon(IconName::RefreshCw),
                    )
                    .child(
                        self.subtle_button("copy-draft", "Copy", cx)
                            .icon(IconName::Copy),
                    ),
            )
            .child(self.input("Notes"))
            .child(
                row().child(
                    p.button(
                        "toggle-favorite",
                        if self.favorite { "Favorited" } else { "Favorite" },
                        "Show this login in Favorites.",
                        if self.favorite {
                            Tone::On
                        } else {
                            Tone::Subtle
                        },
                        cx,
                    )
                    .icon(if self.favorite {
                        IconName::StarFill
                    } else {
                        IconName::Star
                    })
                    .toggled(self.favorite)
                    .on_click(cx.listener(|v, _, w, cx| v.perform("toggle-favorite", w, cx))),
                ),
            )
            .child(
                row()
                    .child(self.button(
                        "save",
                        if editing { "Update login" } else { "Save login" },
                        true,
                        cx,
                    ))
                    .when(editing, |s| {
                        s.child(self.button(
                            "delete",
                            if self.confirm {
                                "Confirm delete"
                            } else {
                                "Delete"
                            },
                            false,
                            cx,
                        ))
                    })
                    .child(p.muted(if cfg!(target_os = "macos") {
                        "⌘S to save"
                    } else {
                        "Ctrl S to save"
                    })),
            )
    }
}
impl Render for Kitpass {
    fn render(&mut self, w: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = self.palette;
        let content = match self.screen {
            KeyEditor => self.item_form(cx),
            Secrets | Logins | Favorites => self.finder_panel(w, cx),
            Share | Shared => self.access_panel(cx),
            Editor => self.login_editor(cx),
            Preview => self
                .palette
                .card()
                .child(title("Import preview"))
                .child(self.palette.muted(text(&self.preview["summary"])))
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
                        .map(|item| self.palette.muted(text(item))),
                ),
            RecoveryKey => self
                .palette
                .card()
                .child(title("Save your recovery key"))
                .child(self.palette.muted(
                    "Save this key offline. Kitpass will write the vault after you confirm.",
                ))
                .child(
                    div()
                        .text_sm()
                        .font_family("JetBrains Mono")
                        .font_weight(FontWeight::BOLD)
                        .px_3()
                        .py_2()
                        .border(p.width())
                        .border_color(p.border)
                        .rounded(p.radius())
                        .bg(p.select)
                        .text_color(p.selected_text)
                        .child(text(&self.session["code"])),
                )
                .child(
                    row()
                        .child(self.button("lock", "Cancel", false, cx))
                        .child(self.button("copy-key", "Copy key", false, cx))
                        .child(self.button("done", "I saved the key", true, cx)),
                ),
            _ => self.form(cx),
        };
        let finder = matches!(self.screen, Secrets | Logins | Favorites);
        let centered = !finder && (self.session.is_null() || self.screen == RecoveryKey);
        let mut body = column()
            .flex_1()
            .min_w_0()
            .min_h_full()
            .p_5()
            .when(finder, |s| s.h_full())
            .when(centered, |s| s.items_center().justify_center())
            .child(content);
        if self.login.is_none() && !finder && (self.busy || !self.notice.is_empty()) {
            body = body.child(self.feedback(cx));
        }
        row()
            .gap_0()
            .size_full()
            .text_color(p.text)
            .font_family(Theme::global(cx).font_family.clone())
            .text_size(px(18.))
            .bg(p.canvas)
            .child(p.dots())
            .child(self.sidebar(cx))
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
    let app = gpui_kit::application();
    // On macOS this starts AppKit as an accessory before it can appear in the Dock.
    let app = if BACKGROUND_TEST {
        app.with_windowing(WindowingRequest::Headless)
    } else {
        app
    };
    app.with_assets(gpui_kit::assets::Assets).run(move |cx| {
        gpui_kit::init(cx);
        cx.text_system()
            .add_fonts(FONTS.into_iter().map(std::borrow::Cow::Borrowed).collect())
            .expect("Kitpass fonts");
        let bounds = Bounds::centered(None, size(px(1020.), px(760.)), cx);
        let window = gpui_kit::open_window(
            WindowOptions {
                focus: !BACKGROUND_TEST,
                show: !BACKGROUND_TEST,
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
        cx.on_window_closed(|cx, _| {
            #[cfg(target_os = "macos")]
            unsafe {
                kp_clear()
            }
            cx.quit()
        })
        .detach();
        if !BACKGROUND_TEST {
            cx.activate(true);
        }
    });
}
