use gpui_kit::prelude::FluentBuilder;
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
        kp_copy(value.as_ptr(), value.len());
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
    NewVault,
    ChromeLink,
    Secrets,
    Connect,
    VaultPicker,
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

struct Kitpass {
    appearance: Appearance,
    palette: Palette,
    screen: Screen,
    login: Option<LoginAttempt>,
    account: Value,
    preview_site: bool,
    require_passkey: bool,
    vaults: Vec<Value>,
    route: String,
    stamp: String,
    sharing: bool,
    directory: Value,
    secret_index: usize,
    who: String,
    approver: String,
    proof: bool,
    duration: &'static str,
    share_title: String,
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
            appearance,
            palette,
            screen: Connecting,
            login: None,
            account: Value::Null,
            preview_site: false,
            require_passkey: false,
            vaults: Vec::new(),
            route: String::new(),
            stamp: String::new(),
            sharing: false,
            directory: Value::Null,
            secret_index: 0,
            who: String::new(),
            approver: String::new(),
            proof: false,
            duration: "15m",
            share_title: String::new(),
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
        #[cfg(target_os = "macos")]
        if !BACKGROUND_TEST {
            unsafe { kp_install() }
        }
        cx.observe_keystrokes(|view, e, w, cx| {
            let k = &e.keystroke;
            if (if cfg!(target_os = "macos") {
                k.modifiers.platform
            } else {
                k.modifiers.control
            }) && !k.modifiers.shift
                && !k.modifiers.alt
            {
                match k.key.as_str() {
                    "l" => view.lock(w, cx),
                    "k" => view.quick(1, w, cx),
                    "n" => view.quick(3, w, cx),
                    _ => {}
                }
            }
        })
        .detach();
        app.show(Connecting, window, cx);
        app.call("status", window, cx);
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
            || self.session.is_null()
            || !matches!(self.screen, Logins | Favorites)
        {
            return;
        }
        self.perform(
            match action {
                3 => "new",
                4 => "stars",
                _ => "vault",
            },
            w,
            cx,
        )
    }
    fn expire(&mut self, w: &mut Window, cx: &mut Context<Self>) -> bool {
        if self.login.is_none() && self.activity.elapsed() >= IDLE {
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
        self.vaults.clear();
        self.notes = None;
        self.notice.clear();
        self.confirm = false;
        self.screen = next;
        if !matches!(next, Share | Shared | Secrets | ChromeLink | NewVault) {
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
            ChromeLink => &["Extension link ID"],
            VaultPicker => &["Search vaults or Rooms"],
            Secrets => &["Search secrets"],
            Share => &["Find a member"],
            Link | RestoreDevice => &["Recovery key"],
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
        if action == "account" {
            self.account = Value::Null;
        }
        let mut req = json!({"action":action,"version":self.session["version"],"key":self.session["key"],"id":self.selected});
        req["strong"] = (self.account["strong"] == true).into();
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
            req["strong"] = (self.account["strong"] == true
                || self.require_passkey
                || self.proof
                || self.directory["strong"] == true)
                .into();
            if self.screen == Secrets {
                if !(action == "catalog" && self.proof && self.directory["strong"] != true) {
                    req["scope"] = self.directory["scope"].clone();
                }
                if action != "catalog" {
                    let item = &self.directory["entries"][self.secret_index];
                    req["cardId"] = item["cardId"].clone();
                    req["secretKey"] = item["key"].clone();
                    req["access"] = item["access"].clone();
                }
            }
        }
        if action == "account" {
            req["strong"] = (self.require_passkey || self.proof).into();
        }
        if action == "chrome-link" {
            req["strong"] = self.proof.into();
            req["id"] = self.read("Extension link ID", cx).trim().into();
        }
        req["stamp"] = self.stamp.clone().into();
        if action == "done" {
            req["pending"] = self.session["pending"].clone();
        }
        req["previewSite"] = self.preview_site.into();
        req["route"] = self.route.clone().into();
        if matches!(action, "connect" | "vaults" | "rooms" | "create-vault") {
            if action == "create-vault" {
                req["id"] = self.read("Vault name", cx).into();
            }
            req["choice"] = self.selected.clone().into();
            req["strong"] = self.proof.into();
        }
        if matches!(action, "test" | "rotate-key") {
            let kind = if action == "test" { "test" } else { "rotate" };
            req["digest"] = self.directory["entries"]
                .as_array()
                .unwrap()
                .iter()
                .find(|e| e["key"] == self.selected)
                .unwrap()[kind]
                .clone();
        }
        if action == "share" {
            req["grant"] = json!({"who":self.who,"approver":self.approver,"passkey":self.proof,"duration":self.duration,"review":self.directory["review"]});
        }
        if action == "save" {
            req["entry"] = json!({"name":self.read("Title",cx),"origin":self.read("Website",cx),"username":self.read("Username",cx),"password":self.read("Password",cx),"note":self.notes.as_ref().unwrap().read(cx).value().to_string()});
        }
        if matches!(
            action,
            "preview" | "import" | "replace" | "backup" | "restore" | "inspect"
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
        if self.screen == Secrets {
            self.proof = false;
        }
        if answer["error"].is_string() {
            if answer["lock"] == true {
                self.account = Value::Null;
                self.generation += 1;
                #[cfg(target_os = "macos")]
                unsafe {
                    kp_clear()
                }
                self.session = Value::Null;
                self.selected.clear();
                self.file.clear();
                self.show(Connecting, w, cx);
            }
            self.notice = text(&answer["error"]);
            return;
        }
        if answer["stamp"].is_string() {
            self.stamp = text(&answer["stamp"]);
        }
        if answer["rooms"].is_array() {
            self.directory = answer;
            self.selected.clear();
            let strong = self.proof;
            self.show(NewVault, w, cx);
            self.proof = strong;
        } else if answer["chrome"].is_object() {
            self.directory = answer["chrome"].take();
            self.directory["vault"] = answer["vault"].take();
            self.show(ChromeLink, w, cx);
        } else if answer["account"].is_object() {
            self.account = answer["account"].take();
            self.proof = self.account["strong"] == true;
        } else if answer["catalog"].is_object() {
            self.directory = answer["catalog"].take();
            if self.screen != Secrets {
                self.show(Secrets, w, cx);
            }
        } else if let Some(cards) = answer["vaults"].as_array() {
            if self.screen != VaultPicker {
                let proof = self.proof;
                self.show(VaultPicker, w, cx);
                self.proof = proof;
            }
            self.vaults = cards.clone();
            if answer["created"].is_string() {
                self.notice = format!(
                    "Created {}. Review access before you connect.",
                    text(&answer["created"])
                );
            }
        } else if answer["choose"] == true {
            self.show(Connect, w, cx);
            self.call("account", w, cx);
        } else if answer["connected"] == true {
            self.selected.clear();
            self.preview_site = false;
            self.show(Connecting, w, cx);
            self.call("status", w, cx);
        } else if answer["url"].is_string() {
            cx.open_url(&text(&answer["url"]));
        } else if answer["info"].is_object() {
            self.directory["info"] = answer["info"].take();
        } else if let Some(exists) = answer["exists"].as_bool() {
            self.route = text(&answer["route"]);
            self.sharing = answer["sharing"] == true;
            self.require_passkey = answer["passkey"] == true;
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
            if self.screen == Kitshn {
                self.call("account", w, cx);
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
            self.show(Logins, w, cx);
            self.notice = text(&answer["notice"]);
        } else if answer["key"].is_string() || answer["managed"] == true {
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
            self.notice = copy_secret(text(&answer["copy"]), cx);
            if answer["request"] == true {
                self.notice = "Request copied. Send it to the card owner. No Ask was sent.".into();
            }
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
            "account" | "check-passkey" => {
                self.proof = self.require_passkey
                    || self.account["strong"] == true
                    || action == "check-passkey";
                self.call("account", w, cx)
            }
            "catalog-passkey" => {
                self.proof = true;
                self.call("catalog", w, cx)
            }
            "local" => {
                self.preview_site = true;
                self.show(Connecting, w, cx);
                self.call("status", w, cx)
            }
            "back-chrome" => {
                self.show(
                    if self.route.starts_with("Kitshn vault") {
                        Kitshn
                    } else {
                        Connect
                    },
                    w,
                    cx,
                );
                self.perform("account", w, cx);
            }
            "settings" | "back-connect" => {
                let strong = self.require_passkey || self.proof;
                self.show(Connect, w, cx);
                self.proof = strong;
                self.call("account", w, cx)
            }
            "sign-in" | "passkey-login" => {
                let strong = action == "passkey-login" || self.require_passkey;
                self.session = Value::Null;
                self.selected.clear();
                self.file.clear();
                self.account = Value::Null;
                self.show(
                    if self.route.starts_with("Kitshn vault") && self.screen != Connect {
                        Kitshn
                    } else {
                        Connect
                    },
                    w,
                    cx,
                );
                self.login = LoginAttempt::start(strong);
                self.busy = self.login.is_some();
                if !self.busy {
                    self.notice = "Could not start Kitpass. Check the installation.".into();
                }
                cx.notify();
            }
            "vaults" => {
                self.vaults.clear();
                self.call("vaults", w, cx)
            }
            "password" => self.show(Create, w, cx),
            "pair" => self.show(Link, w, cx),
            "keys" => self.show(Rekey, w, cx),
            "retry" => self.call("status", w, cx),
            "reset" => self.show(Recover, w, cx),
            "change" => self.show(Rotate, w, cx),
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
                self.notice = copy_secret(value, cx);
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
        let nav = matches!(
            action,
            "vault" | "stars" | "pick" | "backup" | "change" | "lock"
        );
        let tone = match action {
            "delete" => Tone::Danger,
            _ if nav && primary => Tone::Selected,
            _ if primary => Tone::Action,
            _ => Tone::Default,
        };
        let tip = match action {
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
            "import" => "Add new accounts and skip duplicates.",
            "replace" => "Add new accounts and update changed logins.",
            _ => label,
        };
        self.palette
            .button(action, label, tip, tone, cx)
            .on_click(cx.listener(move |v, _, w, cx| v.perform(action, w, cx)))
    }
    fn input(&self, key: &'static str) -> Div {
        if key == "Notes" {
            return column().gap_1().child(self.palette.muted(key)).child(
                Textarea::new(self.notes.as_ref().unwrap())
                    .bg(self.palette.surface)
                    .border(self.palette.width()),
            );
        }
        let mut input = Input::new(&self.fields[key])
            .bg(self.palette.surface)
            .border(self.palette.width())
            .h(px(40.));
        if key == "Password" {
            input = input.mask_toggle()
        }
        column().gap_1().child(self.palette.muted(key)).child(input)
    }
    fn form(&self, cx: &Context<Self>) -> Div {
        let card = || self.palette.card().w(px(470.)).gap_4();
        match self.screen {
            Connect | Kitshn => return self.connection_panel(cx),
            ChromeLink => return self.chrome_panel(cx),
            NewVault => return self.new_vault_panel(cx),
            VaultPicker => {
                let p = self.palette;
                let mut panel = card()
                    .child(
                        row()
                            .justify_between()
                            .child(title("Choose a login vault"))
                            .child(self.button("back-connect", "Back", false, cx)),
                    )
                    .child(p.muted(if self.proof {
                        "Kitshn passkey session"
                    } else {
                        "Kitshn session"
                    }))
                    .child(
                        Input::new(&self.fields["Search vaults or Rooms"])
                            .cleanable(true)
                            .bg(p.surface)
                            .border(p.width())
                            .h(px(44.)),
                    );
                panel = panel.child(self.button("rooms", "New login vault", false, cx));
                let query = self.read("Search vaults or Rooms", cx).to_lowercase();
                let mut last = None;
                for (i, card) in self.vaults.iter().enumerate() {
                    let room = text(&card["room"]);
                    let name = text(&card["name"]);
                    if !format!("{room} / {name}")
                        .to_lowercase()
                        .contains(query.trim())
                    {
                        continue;
                    }
                    if last.as_ref() != Some(&room) {
                        panel = panel.child(p.muted(room.clone()));
                        last = Some(room);
                    }
                    let choice = text(&card["choice"]);
                    panel = panel.child(
                        row()
                            .child(p.sticker(
                                name.chars().take(1).collect::<String>().to_uppercase(),
                                i,
                            ))
                            .child(
                                column()
                                    .gap_1()
                                    .min_w_0()
                                    .flex_1()
                                    .child(div().font_weight(FontWeight::BOLD).child(name))
                                    .child(p.muted(if card["owner"] == true {
                                        let names = card["audience"]
                                            .as_array()
                                            .unwrap()
                                            .iter()
                                            .map(text)
                                            .collect::<Vec<_>>()
                                            .join(", ");
                                        format!("Vault access · {names}")
                                    } else {
                                        "Shared logins".to_string()
                                    })),
                            )
                            .child(
                                p.button(
                                    ("choose", i),
                                    "Connect",
                                    "Save this vault as your connection.",
                                    Tone::Action,
                                    cx,
                                )
                                .on_click(cx.listener(
                                    move |v, _, w, cx| {
                                        if !v.busy {
                                            v.selected = choice.clone();
                                            v.perform("connect", w, cx)
                                        }
                                    },
                                )),
                            ),
                    );
                }
                if last.is_none() && !self.busy {
                    if self.vaults.is_empty() {
                        panel = panel
                            .child(title("No login vaults available"))
                            .child(p.muted(
                                "Create a vault in a Room you control, or browse existing secrets.",
                            ))
                            .child(self.button("catalog", "Browse Kitshn secrets", true, cx));
                    } else {
                        panel = panel.child(p.muted("No matching vaults. Try a different name."));
                    }
                }
                return panel.child(self.button("vaults", "Refresh", false, cx));
            }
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
                            std::env::var_os("KITPASS_URL").is_none() && !self.preview_site,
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
    fn list(&self, cx: &Context<Self>) -> Div {
        if self.session["managed"] == true && self.session["owner"] != true {
            return self
                .palette
                .card()
                .child(title("Shared with you"))
                .child(
                    self.palette
                        .muted("Kitshn checks each login when you open it."),
                )
                .child(self.button("shares", "View shared logins", true, cx));
        }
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
            .child(
                Input::new(&self.fields["Search logins"])
                    .cleanable(true)
                    .bg(self.palette.surface)
                    .border(self.palette.width())
                    .h(px(44.)),
            );
        if self.session["managed"] == true {
            let readers = self.session["readers"]
                .as_array()
                .unwrap()
                .iter()
                .map(text)
                .collect::<Vec<_>>()
                .join(", ");
            list = list.child(self.palette.muted(format!("Vault access · {readers}")));
        }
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
            let mut entry = self
                .palette
                .surface()
                .flex()
                .items_center()
                .gap_3()
                .id(("login", i))
                .p_3()
                .child(
                    self.palette
                        .sticker(
                            text(&item["name"])
                                .chars()
                                .take(1)
                                .collect::<String>()
                                .to_uppercase(),
                            i,
                        )
                        .w(px(42.)),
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
                        .child(self.palette.muted(text(&item["username"])).truncate())
                        .child(self.palette.muted(text(&item["origin"])).truncate()),
                );
            for (action, label) in [
                ("favorite", if favorite { "★" } else { "☆" }),
                ("copy", "Copy password"),
                ("recipients", "Share"),
                ("detail", "Edit"),
            ] {
                if action == "recipients" && !self.sharing {
                    continue;
                }
                let id = text(&item["id"]);
                entry = entry.child(
                    self.palette
                        .button(
                            (action, i),
                            label,
                            match action {
                                "favorite" => {
                                    if favorite {
                                        "Remove from favorites."
                                    } else {
                                        "Add to favorites."
                                    }
                                }
                                "detail" => "Edit this login.",
                                "recipients" => "Give timed access through a Kitshn Wire.",
                                _ => "Copy the password.",
                            },
                            if favorite && action == "favorite" {
                                Tone::On
                            } else {
                                Tone::Default
                            },
                            cx,
                        )
                        .on_click(cx.listener(move |view, _, w, cx| {
                            if !view.busy {
                                view.selected = id.clone();
                                view.perform(action, w, cx)
                            }
                        })),
                );
            }
            list = list.child(entry);
        }
        if count == 0 {
            list = list.child(
                self.palette.card().child(title("No logins here")).child(
                    self.palette
                        .muted("Add a login, import a CSV or adjust the search."),
                ),
            )
        }
        list
    }
}
impl Render for Kitpass {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = self.palette;
        let mut sidebar = column()
            .gap_2()
            .w(px(248.))
            .id("sidebar")
            .overflow_y_scroll()
            .flex_none()
            .h_full()
            .p_4()
            .bg(p.raised)
            .border_r(p.width())
            .border_color(p.border)
            .child(
                row()
                    .mb_4()
                    .child(p.sticker("K·", 2))
                    .child(title("Kitpass")),
            );
        if !self.session.is_null() && self.screen != RecoveryKey {
            let managed = self.session["managed"] == true;
            let limited = managed && self.session["owner"] != true;
            if managed {
                sidebar = sidebar.child(p.muted(text(&self.session["name"])).truncate());
            }
            for (action, label, active) in [
                ("vault", "Logins", self.screen == Logins),
                ("stars", "Favorites", self.screen == Favorites),
                ("pick", "Import CSV", self.screen == Preview),
                ("backup", "Encrypted backup", false),
                (
                    "keys",
                    if self.session["device"] == true {
                        "Replace vault keys"
                    } else {
                        "Use a device key"
                    },
                    self.screen == Rekey,
                ),
            ] {
                if limited || (action == "keys" && managed) {
                    continue;
                }
                sidebar = sidebar.child(self.button(action, label, active, cx));
            }
            if matches!(self.screen, Logins | Favorites | Secrets) {
                sidebar = sidebar.child(self.button(
                    "catalog",
                    "Kitshn secrets",
                    self.screen == Secrets,
                    cx,
                ));
            }
            if managed
                && !limited
                && (self.session["restoring"] == true
                    || self.session["items"]
                        .as_array()
                        .is_some_and(|entries| entries.is_empty()))
            {
                sidebar = sidebar.child(self.button(
                    "restore",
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
                sidebar =
                    sidebar.child(self.button("stop-restore", "Keep restored logins", false, cx));
            }
            if self.sharing {
                sidebar =
                    sidebar.child(self.button("shares", "Shared logins", self.screen == Shared, cx))
            }
            if !managed && self.session["device"] != true {
                sidebar = sidebar.child(self.button(
                    "change",
                    "Change password",
                    self.screen == Rotate,
                    cx,
                ))
            }
            sidebar = sidebar
                .child(div().flex_1())
                .child(self.picker(cx))
                .child(p.muted("Locks after 5 min").mt_2())
                .child(self.button("lock", "Lock vault", false, cx));
        } else {
            sidebar = sidebar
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
                    !self.route.is_empty() && !self.route.starts_with("Kitshn "),
                    |s| s.child(p.muted(self.route.clone()).truncate()),
                )
                .when(
                    self.login.is_none() && matches!(self.screen, Connect | Kitshn),
                    |s| s.child(self.button("chrome-status", "Link Chrome", false, cx)),
                )
                .when(
                    self.login.is_none() && matches!(self.screen, Kitshn | Device | Unlock | Setup),
                    |s| s.child(self.button("catalog", "Kitshn secrets", false, cx)),
                )
                .when(
                    matches!(self.screen, Secrets | VaultPicker | NewVault),
                    |s| s.child(self.button("lock", "Lock", false, cx)),
                )
                .when(
                    !self.busy
                        && !matches!(
                            self.screen,
                            Connect | Secrets | VaultPicker | ChromeLink | NewVault
                        )
                        && self.session.is_null()
                        && std::env::var_os("KITPASS_VAULT").is_none()
                        && std::env::var_os("KITPASS_CARD").is_none()
                        && std::env::var_os("KITPASS_URL").is_none(),
                    |sidebar| sidebar.child(self.button("settings", "Connection", false, cx)),
                )
                .child(div().flex_1())
                .child(self.picker(cx));
        }
        let content = match self.screen {
            Secrets => self.catalog_panel(cx),
            Share | Shared => self.access_panel(cx),
            Logins | Favorites => self.list(cx),
            Editor => {
                let mut editor = self.palette.card().child(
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
        let centered =
            (self.session.is_null() && self.screen != Secrets) || self.screen == RecoveryKey;
        let mut body = column().flex_1().min_w_0().min_h_full().p_5();
        if centered {
            body = body.items_center().justify_center()
        }
        body = body.child(content);
        if self.login.is_none() && self.screen != Secrets && (self.busy || !self.notice.is_empty())
        {
            body = body.child(
                p.surface()
                    .px_3()
                    .py_2()
                    .text_sm()
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(if self.busy {
                        "Working…".into()
                    } else {
                        self.notice.clone()
                    }),
            )
        }
        row()
            .gap_0()
            .size_full()
            .text_color(p.text)
            .font_family(Theme::global(cx).font_family.clone())
            .text_size(px(18.))
            .bg(p.canvas)
            .child(p.dots())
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
