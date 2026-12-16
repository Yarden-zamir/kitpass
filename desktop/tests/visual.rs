const BACKGROUND_TEST: bool = cfg!(target_os = "macos");
include!("../src/view.rs");

fn shot(w: &Window, name: &str) {
    if let Ok(dir) = std::env::var("KITPASS_SHOTS") {
        w.render_to_image()
            .unwrap()
            .save(PathBuf::from(dir).join(format!("{name}.png")))
            .unwrap();
    }
}

// Each step sees a freshly drawn window, after the previous command settled.
// Return keystrokes for the window to dispatch outside the entity update.
fn check_finder(
    step: usize,
    v: &mut Kitpass,
    w: &mut Window,
    cx: &mut Context<Kitpass>,
) -> Option<&'static str> {
    let lock =
        gpui_kit::base::test_support::find(w, &[], &ElementId::from("lock")).expect("Lock button");
    assert!(lock.visible() && lock.bounds().bottom() <= w.viewport_size().height);
    let focused = |field: &str, v: &Kitpass, w: &Window, cx: &App| {
        v.fields[field].read(cx).focus_handle(cx).is_focused(w)
    };
    let set = |field: &str,
               value: &'static str,
               v: &Kitpass,
               w: &mut Window,
               cx: &mut Context<Kitpass>| {
        v.fields[field].update(cx, |s, cx| s.set_value(value, w, cx))
    };
    let mut keys = "";
    match step {
        0 => {
            assert!(v.screen == Logins && focused(FIND_LOGINS, v, w, cx));
            assert_eq!(v.hits(cx).len(), 1);
            keys = "d o c";
        }
        1 => {
            assert_eq!(v.read(FIND_LOGINS, cx), "doc");
            keys = "cmd-n";
        }
        2 => {
            assert!(v.screen == Editor && focused("Title", v, w, cx));
            assert!(v.fields["Password"].read(cx).presentation().is_masked());
            shot(w, "new-login");
            keys = "x cmd-k";
        }
        3 => {
            assert!(v.screen == Editor && v.read("Title", cx) == "x");
            keys = "escape";
        }
        4 => {
            assert!(v.screen == Logins && focused(FIND_LOGINS, v, w, cx));
            assert_eq!(v.read(FIND_LOGINS, cx), "doc");
            keys = "cmd-k";
        }
        5 => {
            assert!(v.screen == Secrets && focused(FIND, v, w, cx));
            assert_eq!(v.session["managed"], true);
            let original = v.session["passkey"].take();
            v.session["passkey"] = false.into();
            assert_eq!(v.account["strong"], true);
            for action in [
                "check-access",
                "copy",
                "copy-user",
                "detail",
                "favorite",
                "recipients",
                "shares",
                "backup",
            ] {
                let request = v.request(action, cx).unwrap();
                assert_eq!(
                    request["strong"], false,
                    "{action} must use the vault's proof"
                );
            }
            assert_eq!(v.request("home", cx).unwrap()["strong"], true);
            assert_eq!(v.request("unlock", cx).unwrap()["strong"], false);
            v.session["passkey"] = original;
            assert!(matches!(v.hits(cx).as_slice(), [Hit::Login(0)]));
            keys = "enter";
        }
        6 => {
            assert!(v.notice.starts_with("Copied."), "{}", v.notice);
            keys = "escape";
        }
        7 => {
            assert!(v.read(FIND, cx).is_empty());
            assert_eq!(v.hits(cx).len(), 7);
            assert!(matches!(v.hits(cx)[0], Hit::Login(0)));
            shot(w, "open-ink-light");
            set(FIND, "SaMpLe ExAmPle", v, w, cx);
            assert!(matches!(v.hits(cx).as_slice(), [Hit::Login(0)]));
            set(FIND, "", v, w, cx);
            let title = v.session["items"][0]["name"].take();
            v.session["items"][0]["name"] = "  ".into();
            assert!(v.hits(cx).iter().all(|hit| !matches!(hit, Hit::Login(_))));
            v.session["items"][0]["name"] = title;
            keys = "down down up";
        }
        8 => {
            assert_eq!(v.finder.cursor, Some(1));
            assert!(
                matches!(v.hits(cx)[1],Hit::Item(i) if v.directory["entries"][i]["key"] == "DIRECT")
            );
            shot(w, "choose-item");
            let refresh = json!({"home": {
                "viewer":v.viewer,"account":v.account,"catalog":v.directory,
                "vaults":v.directory["vaults"],"resumeVault":true
            }});
            let mut reordered = refresh.clone();
            let mut other = v.directory["entries"][0].clone();
            other["cardId"] = "another".into();
            other["key"] = "DIRECT".into();
            other["access"] = "Copy".into();
            reordered["home"]["catalog"]["entries"]
                .as_array_mut()
                .unwrap()
                .insert(0, other);
            let expected = v.selection(v.current_hit(cx).unwrap());
            v.receive(reordered, w, cx);
            assert_eq!(v.finder.cursor, Some(2));
            assert!(v.selection(v.current_hit(cx).unwrap()) == expected);
            let mut removed = refresh.clone();
            removed["home"]["catalog"]["entries"]
                .as_array_mut()
                .unwrap()
                .retain(|item| item["key"] != "DIRECT");
            v.receive(removed, w, cx);
            assert!(v.current_hit(cx).is_none());
            v.receive(refresh, w, cx);
            assert!(v.current_hit(cx).is_none());
            v.move_cursor(true, cx);
            assert_eq!(v.finder.cursor, Some(0));
            v.move_cursor(true, cx);
            v.perform("appearance", w, cx);
        }
        9..=16 => {
            let themes = [
                ("ink", "light"),
                ("ink", "dark"),
                ("pine", "dark"),
                ("pine", "light"),
            ];
            let (theme, mode) = themes[(step - 9) % 4];
            if step == 9 {
                shot(w, "appearance");
            } else {
                assert_eq!((v.appearance.theme, v.appearance.mode), (theme, mode));
                assert_eq!(Theme::global(cx).is_dark(), mode == "dark");
                shot(
                    w,
                    &format!(
                        "finder-{theme}-{mode}-{}",
                        if step < 13 { "wide" } else { "small" }
                    ),
                );
            }
            if step == 12 {
                w.resize(size(px(820.), px(660.)));
            }
            if step == 13 {
                assert_eq!(w.viewport_size(), size(px(820.), px(660.)));
            }
            let (theme, mode) = themes[(step - 8) % 4];
            v.set_appearance(Appearance { theme, mode }, w, cx);
        }
        17 => {
            assert!(v.appearance_open);
            keys = "escape z z";
        }
        18 => {
            assert!(!v.appearance_open && v.hits(cx).is_empty());
            shot(w, "no-matches");
            keys = "escape";
        }
        19 => {
            assert_eq!(v.finder.cursor, Some(0));
            shot(w, "open-small");
            v.filter_items(Filter::Values, w, cx);
        }
        20 => {
            assert!(
                matches!(v.hits(cx).as_slice(), [Hit::Item(i)] if v.directory["entries"][*i]["key"] == "PLAIN")
            );
            shot(w, "values");
            keys = "cmd-n";
        }
        21 => {
            assert!(v.screen == KeyEditor && focused("Key name", v, w, cx));
            assert!(v.multiline.is_some() && !v.fields.contains_key("Content"));
            shot(w, "new-value");
            v.finder.filter = Filter::Secrets;
            v.set_item_type(false, w, cx);
            set("Key name", "PERSONAL_CITY", v, w, cx);
            keys = "enter";
        }
        22 => {
            assert!(focused("Content", v, w, cx));
            assert!(v.fields["Content"].read(cx).presentation().is_masked());
            shot(w, "new-secret");
            set("Content", "discard-me", v, w, cx);
            v.set_item_type(true, w, cx);
            assert!(v.read("Content", cx).is_empty());
            assert_eq!(v.read("Key name", cx), "PERSONAL_CITY");
            keys = "cmd-z r enter i cmd-s";
        }
        23 | 25 => {
            assert!(
                v.screen == Secrets && v.notice == "Item saved.",
                "{}",
                v.notice
            );
            let i = rows(&v.directory["entries"])
                .iter()
                .position(|e| e["key"] == "PERSONAL_CITY")
                .unwrap();
            assert_eq!(v.directory["entries"][i]["kind"], "value");
            assert!(v.finder.filter == Filter::Values);
            assert_eq!(v.read(FIND, cx), "PERSONAL_CITY");
            assert!(v.current_hit(cx) == Some(Hit::Item(i)));
            shot(w, "saved-value");
            v.edit_item(Some(i), w, cx);
        }
        24 => {
            assert!(
                v.read("Content", cx).is_empty()
                    && v.multiline
                        .as_ref()
                        .unwrap()
                        .read(cx)
                        .focus_handle(cx)
                        .is_focused(w)
            );
            shot(w, "edit-value");
            v.multiline
                .as_ref()
                .unwrap()
                .update(cx, |input, cx| input.set_value("River\nValley", w, cx));
            assert_eq!(
                v.request("update-item", cx).unwrap()["value"],
                "River\nValley"
            );
            keys = "cmd-s x";
        }
        26 => {
            v.perform("delete-item", w, cx);
            assert!(v.confirm);
            keys = "x";
        }
        27 => {
            assert!(!v.confirm);
            v.perform("delete-item", w, cx);
        }
        28 => {
            assert!(v.confirm);
            shot(w, "delete-value");
            v.perform("delete-item", w, cx);
        }
        29 => {
            assert_eq!(v.notice, "Item deleted.");
            assert_eq!(v.hits(cx).len(), 1);
            v.filter_items(Filter::Access, w, cx);
        }
        30 => {
            assert!(matches!(v.hits(cx).as_slice(), [Hit::Request(_)]));
            shot(w, "access");
            assert_eq!(v.hit_action(Hit::Request(0)).0, "Copy request");
            v.directory["requests"][0]["access"] = "Load names".into();
            cx.notify();
        }
        31 => {
            assert_eq!(v.hit_action(Hit::Request(0)).0, "Load names");
            shot(w, "load-names");
            let request = v.request("load-names", cx).unwrap();
            assert_eq!(request["action"], "home");
            assert_eq!(request["loadCard"], "hidden");
            assert_eq!(request["viewer"], v.viewer);
            v.directory["requests"][0]["access"] = "View only".into();
            v.filter_items(Filter::Vaults, w, cx);
        }
        32 => {
            assert!(matches!(v.hits(cx).as_slice(), [Hit::Vault(_)]));
            shot(w, "vaults");
            v.perform("chrome-status", w, cx);
        }
        33 => {
            assert!(v.screen == ChromeLink);
            shot(w, "return-chrome");
            keys = "escape";
        }
        34 => {
            assert!(v.screen == Secrets && v.session["managed"] == true);
            v.activity = Instant::now() - IDLE;
            assert!(!v.expire(w, cx));
            v.quick(4, w, cx);
        }
        35 => {
            assert!(v.screen == Favorites && v.hits(cx).is_empty());
            shot(w, "no-favorites");
            v.quick(3, w, cx);
        }
        36 => {
            assert!(v.screen == Editor);
            shot(w, "login-small");
            set("Password", "discard-me", v, w, cx);
            v.activity = Instant::now() - IDLE;
            assert!(v.expire(w, cx));
            assert!(v.fields.is_empty() && v.multiline.is_none());
        }
        37 => {
            assert!(v.screen == Secrets && !v.locked && v.session["managed"] == true);
            assert!(focused(FIND, v, w, cx));
            v.perform("vault", w, cx);
        }
        38 => {
            assert!(v.screen == Logins);
            shot(w, "logins-small");
            w.resize(size(px(1020.), px(760.)));
            keys = "cmd-k";
        }
        39 => {
            assert!(v.screen == Secrets);
            set(FIND, "Doc", v, w, cx);
            v.filter_items(Filter::Values, w, cx);
            keys = "cmd-n";
        }
        40 => {
            assert!(v.screen == KeyEditor && v.finder.plain);
            assert!(
                gpui_kit::base::test_support::find(w, &[], &ElementId::from("new"))
                    .unwrap()
                    .visible()
            );
            v.perform("new", w, cx);
        }
        41 => {
            assert!(v.screen == Editor && v.return_list == Secrets);
            assert!(!v.favorite);
            v.perform("toggle-favorite", w, cx);
            assert!(v.favorite);
            assert_eq!(v.request("save", cx).unwrap()["entry"]["favorite"], true);
            v.perform("toggle-favorite", w, cx);
            assert!(!v.favorite);
            assert_eq!(
                extract_ask_url(
                    "Waiting for Kitshn approval. https://kitshn.example.invalid/ask/abc_123. After approval, repeat."
                ),
                Some("https://kitshn.example.invalid/ask/abc_123".into())
            );
            assert_eq!(extract_ask_url("http://insecure.invalid/ask/abc"), None);
            assert_eq!(
                extract_ask_url("https://kitshn.example.invalid/other/abc"),
                None
            );
            set("Title", "Zulu example", v, w, cx);
            set("Website", "https://zulu.invalid", v, w, cx);
            set("Username", "example", v, w, cx);
            set("Password", "temporary", v, w, cx);
            keys = "cmd-s";
        }
        42 => {
            assert!(
                v.screen == Secrets && v.finder.filter == Filter::All,
                "{}",
                v.notice
            );
            assert_eq!(v.notice_kind, NoticeKind::Success);
            v.perform("dismiss-notice", w, cx);
            assert!(v.notice.is_empty());
            assert_eq!(v.read(FIND, cx), "");
            let Hit::Login(i) = v.current_hit(cx).unwrap() else {
                panic!("Missing saved login")
            };
            assert_eq!(v.session["items"][i]["name"], "Zulu example");
            assert_ne!(v.finder.cursor, Some(0));
            shot(w, "new-login-selected");
            v.selected = text(&v.session["items"][i]["id"]);
            v.perform("detail", w, cx);
        }
        43 => {
            assert_eq!(v.read("Title", cx), "Zulu example");
            v.perform("delete", w, cx);
            assert!(v.confirm);
            v.perform("delete", w, cx);
        }
        44 => {
            assert!(v.screen == Secrets);
            assert_eq!(rows(&v.session["items"]).len(), 1);
            v.perform("vault", w, cx);
        }
        45 => {
            assert!(v.screen == Logins && v.directory["vaults"].is_array());
            v.selected = text(&v.session["items"][0]["id"]);
            v.perform("copy-user", w, cx);
        }
        46 => {
            assert!(v.notice.starts_with("Copied."), "{}", v.notice);
            assert_eq!(v.notice_kind, NoticeKind::Success);
            v.filter_items(Filter::Values, w, cx);
            assert!(v.screen == Secrets && v.finder.filter == Filter::Values);
            v.perform("vault", w, cx);
        }
        _ => {
            assert_eq!(w.viewport_size(), size(px(1020.), px(760.)));
            return None;
        }
    }
    Some(keys)
}

fn main() {
    let target = std::env::var("KITPASS_URL")
        .or_else(|_| std::env::var("KITSHN_SERVER"))
        .expect("Start the disposable fixture first");
    assert!(target.starts_with("http://127.0.0.1:"));
    run(|w, cx| {
        let sharing = std::env::var_os("KITPASS_TEST_SHARE").is_some();
        let device = std::env::var_os("KITPASS_TEST_DEVICE").is_some();
        cx.spawn_in(w, async move |this, cx| {
            let mut step = if std::env::var_os("KITPASS_TEST_NARROW").is_some() {
                -44
            } else if std::env::var_os("KITPASS_TEST_CONFIRM").is_some() {
                -32
            } else if std::env::var_os("KITPASS_TEST_MANAGED").is_some() {
                -20
            } else {
                0
            };
            let mut appearance_step = 0;
            let mut finder_step = 0;
            let managed = std::env::var_os("KITPASS_TEST_MANAGED").is_some();
            for _ in 0..220 {
                cx.background_executor()
                    .timer(Duration::from_millis(160))
                    .await;
                cx.update(|w, cx| {
                    if BACKGROUND_TEST {
                        assert!(!w.is_window_active(), "The test window took focus");
                        assert!(!w.is_visible(), "The test window became visible");
                    }
                    w.refresh();
                    w.draw(cx).clear(cx);
                })
                .unwrap();
                let mut keys = "";
                let finished = this
                    .update_in(cx, |v, w, cx| {
                        if v.busy {
                            if let Some(login) = &v.login {
                                if !login.code.is_empty() {
                                    assert_eq!(login.code, "DEMO-1234");
                                    if matches!(step,-39 | -38 | -28) {
                                        v.perform("cancel-login", w, cx);
                                        return false;
                                    }
                                    if let Ok(dir) = std::env::var("KITPASS_SHOTS") {
                                        w.render_to_image()
                                            .unwrap()
                                            .save(PathBuf::from(dir).join("confirm.png"))
                                            .unwrap();
                                    }
                                }
                            }
                            return false;
                        }
                        if sharing {
                            if step == 0
                                && managed
                                && BACKGROUND_TEST
                                && let Some(input) = check_finder(finder_step, v, w, cx)
                            {
                                finder_step += 1;
                                keys = input;
                                return false;
                            }
                            if let Ok(dir) = std::env::var("KITPASS_SHOTS") {
                                w.render_to_image()
                                    .unwrap()
                                    .save(PathBuf::from(dir).join(format!("sharing-{step}.png")))
                                    .unwrap();
                            }
                            match step {
                                -44 => {
                                    assert!(v.account["strong"] == true && v.screen == Secrets);
                                    assert!(matches!(v.current_hit(cx),Some(Hit::Vault(_))));
                                    v.filter_items(Filter::Access,w,cx);
                                    let hit = v.current_hit(cx).unwrap();
                                    assert_eq!(v.hit_action(hit).0,"Load names");
                                    v.activate_hit(hit,w,cx);
                                }
                                -43 => {
                                    assert!(v.finder.filter == Filter::All);
                                    assert!(matches!(v.hits(cx).first(),Some(Hit::Vault(_))));
                                    let Some(Hit::Item(i)) = v.current_hit(cx) else { panic!("Lost the loaded item") };
                                    assert_eq!(v.directory["entries"][i]["key"],"LIMITED");
                                    shot(w,"narrow-loaded");
                                    v.finder.saved = Some(v.selection(Hit::Item(i)));
                                    v.viewer = "previous-account".into();
                                    v.perform("home",w,cx);
                                }
                                -42 => {
                                    assert!(v.screen == Connect && v.viewer.is_empty());
                                    assert!(v.finder.saved.is_none() && v.resume_search.is_empty());
                                    v.perform("home",w,cx);
                                }
                                -41 => {
                                    assert!(v.screen == Secrets && v.account["strong"] == true);
                                    v.filter_items(Filter::Access,w,cx);
                                    let config = PathBuf::from(std::env::var_os("KITPASS_CONFIG_DIR").unwrap());
                                    std::fs::write(config.parent().unwrap().join("proof-expired"),"").unwrap();
                                    v.activate_hit(v.current_hit(cx).unwrap(),w,cx);
                                }
                                -40 => {
                                    assert!(v.screen == Secrets && v.finder.filter == Filter::Access);
                                    assert_eq!(v.auth,"passkey");
                                    v.perform("passkey-login",w,cx);
                                }
                                -39 => {
                                    assert!(v.screen == Secrets && v.finder.filter == Filter::Access);
                                    assert!(matches!(v.current_hit(cx),Some(Hit::Request(_))));
                                    v.filter_items(Filter::All,w,cx);
                                    v.finder.cursor=None;
                                    v.perform("confirm-access",w,cx);
                                }
                                -38 => {
                                    assert!(v.screen == Secrets && v.auth.is_empty());
                                    assert!(v.current_hit(cx).is_none() && !v.hits(cx).is_empty());
                                    cx.quit();
                                    return true;
                                }
                                -32 => {
                                    assert!(v.screen == Connect && v.auth == "login");
                                    let passkey = gpui_kit::base::test_support::find(w, &[], &ElementId::from("passkey-login")).unwrap();
                                    assert!(passkey.visible());
                                    shot(w,"sign-in");
                                    v.perform("passkey-login",w,cx);
                                }
                                -31 => {
                                    assert!(v.screen == Secrets && v.account["strong"] == true);
                                    assert_eq!(v.hits(cx).len(),5);
                                    let config = PathBuf::from(std::env::var_os("KITPASS_CONFIG_DIR").unwrap());
                                    std::fs::write(config.parent().unwrap().join("proof-expired"), "").unwrap();
                                    v.perform("home",w,cx);
                                }
                                -30 => {
                                    assert!(v.screen == Secrets && v.session.is_null());
                                    assert_eq!(v.account["email"], "member@example.invalid");
                                    assert_eq!(v.directory["unlock"], true);
                                    assert!(v.hits(cx).is_empty() && rows(&v.directory["requests"]).is_empty());
                                    let confirm = gpui_kit::base::test_support::find(w, &[], &ElementId::from("confirm-access")).unwrap();
                                    assert!(confirm.visible() && confirm.bounds().bottom() <= w.viewport_size().height);
                                    shot(w, "passkey-needed");
                                    w.resize(size(px(820.), px(660.)));
                                }
                                -29 => {
                                    assert!(v.login.is_none());
                                    shot(w, "passkey-needed-small");
                                    v.filter_items(Filter::Values, w, cx);
                                    v.field(FIND, "plain".into(), false, w, cx);
                                    v.perform("confirm-access", w, cx);
                                }
                                -28 => {
                                    assert!(v.screen == Secrets && v.login.is_none() && v.auth.is_empty());
                                    assert_eq!(v.directory["unlock"], true);
                                    assert!(v.finder.filter == Filter::Values);
                                    assert_eq!(v.read(FIND, cx), "plain");
                                    shot(w, "passkey-cancelled");
                                    v.perform("confirm-access", w, cx);
                                }
                                -27 => {
                                    assert!(v.screen == Secrets && v.account["strong"] == true);
                                    assert_eq!(v.directory["unlock"], false);
                                    assert!(v.finder.filter == Filter::Values);
                                    assert_eq!(v.read(FIND, cx), "plain");
                                    assert_eq!(v.hits(cx).len(), 1);
                                    assert!(v.current_hit(cx).is_some());
                                    shot(w, "passkey-confirmed");
                                    v.perform("lock", w, cx);
                                }
                                -26 => {
                                    assert!(v.screen == Connect && v.locked && v.account.is_null());
                                    v.perform("home", w, cx);
                                }
                                -25 => {
                                    assert!(v.screen == Secrets && v.account["strong"] == true);
                                    assert_eq!(v.hits(cx).len(), 5);
                                    shot(w, "passkey-reused");
                                    let config = PathBuf::from(std::env::var_os("KITPASS_CONFIG_DIR").unwrap());
                                    std::fs::write(config.parent().unwrap().join("proof-expired"), "").unwrap();
                                    v.perform("home", w, cx);
                                }
                                -24 => {
                                    assert!(v.account["strong"] == false && v.hits(cx).is_empty());
                                    assert_eq!(v.directory["unlock"], true);
                                    v.directory["entries"] = json!([{"kind":"value","card":"Personal","key":"CITY","room":"Home","access":"Copy"}]);
                                    cx.notify();
                                }
                                -23 => {
                                    assert_eq!(v.hits(cx).len(), 1);
                                    shot(w, "passkey-mixed");
                                    v.directory["unlock"] = false.into();
                                    v.directory["entries"] = json!([]);
                                    v.directory["requests"] = json!([{"card":"Build tools","room":"Personal","access":"View only"}]);
                                    cx.notify();
                                }
                                -22 => {
                                    shot(w, "names-hidden");
                                    v.perform("card-access", w, cx);
                                }
                                -21 => {
                                    assert!(v.finder.filter == Filter::Access);
                                    assert_eq!(v.hits(cx).len(), 1);
                                    // A copied request can disappear during a passive refresh.
                                    // Never retarget Return to the first unrelated item.
                                    v.finder.request = true;
                                    assert!(matches!(v.current_hit(cx),Some(Hit::Request(_))));
                                    v.receive(json!({"home":{
                                        "account":v.account, "viewer":v.viewer, "vaults":[], "unlock":false,
                                        "catalog":{"entries":[{"cardId":"other","card":"Other","room":"Home","kind":"value","key":"CITY","access":"Copy"}],"requests":[]}
                                    }}),w,cx);
                                    assert!(v.finder.filter == Filter::All && v.hits(cx).len()==1);
                                    assert!(v.current_hit(cx).is_none());
                                    cx.quit();
                                    return true;
                                }
                                -20 => {
                                    assert!(v.screen == Connect);
                                    assert!(v.account.is_null());
                                    let enforced =
                                        std::env::var("KITPASS_PASSKEY").as_deref() == Ok("1");
                                    assert_eq!(v.auth, if enforced { "passkey" } else { "login" });
                                    v.perform(
                                        if enforced { "passkey-login" } else { "sign-in" },
                                        w,
                                        cx,
                                    );
                                    v.activity = Instant::now() - IDLE;
                                    assert!(!v.expire(w, cx));
                                }
                                -19 => {
                                    assert!(v.screen == Secrets && v.session.is_null());
                                    let home = PathBuf::from(
                                        std::env::var_os("KITPASS_CONFIG_DIR").unwrap(),
                                    );
                                    std::fs::write(
                                        home.parent().unwrap().join("proof-expired"),
                                        "",
                                    )
                                    .unwrap();
                                    v.field(FIND, "PROOF".into(), false, w, cx);
                                    v.perform("catalog-passkey", w, cx)
                                }
                                -18 => {
                                    assert_eq!(v.auth, "passkey");
                                    assert_eq!(v.account["email"], "member@example.invalid");
                                    v.perform("passkey-login", w, cx)
                                }
                                -17 => {
                                    assert_eq!(v.read(FIND, cx), "PROOF");
                                    assert_eq!(v.account["name"], "Member");
                                    assert_eq!(v.account["strong"], true);
                                    v.receive(json!({"chrome": {"linked":false, "suggested":"b".repeat(32)}, "vault":false}),w,cx);
                                }
                                -16 => {
                                    assert!(v.screen == ChromeLink && !v.proof);
                                    assert!(!v.fields.contains_key("Extension link ID"));
                                    shot(w, "link-folder");
                                    let request = v.request("chrome-link", cx).unwrap();
                                    assert_eq!(request["id"], "b".repeat(32));
                                    assert_eq!(request["linkFolder"], true);
                                    assert_eq!(request["items"], false);
                                    v.proof = true;
                                    cx.notify();
                                }
                                -15 => {
                                    shot(w, "link-folder-access");
                                    assert_eq!(v.request("chrome-link",cx).unwrap()["items"],true);
                                    v.perform("manual-extension", w, cx);
                                    assert!(!v.proof && v.fields.contains_key("Extension link ID"));
                                    assert!(v.request("chrome-link",cx).unwrap()["linkFolder"].is_null());
                                    v.perform("chrome-status", w, cx)
                                }
                                -14 => {
                                    assert!(v.screen == ChromeLink);
                                    assert_eq!(v.directory["linked"], false);
                                    assert!(v.directory["revision"].is_string());
                                    v.field("Extension link ID", "a".repeat(32), false, w, cx);
                                    let request = v.request("chrome-link", cx).unwrap();
                                    assert_eq!(request["revision"],v.directory["revision"]);
                                    assert_eq!(request["items"], false);
                                    assert_eq!(request["strong"], false);
                                    v.proof = true;
                                    v.perform("chrome-link", w, cx)
                                }
                                -13 => {
                                    assert_eq!(v.directory["secrets"], true);
                                    assert_eq!(v.directory["values"], true);
                                    assert!(v.proof && !v.fields.contains_key("Extension link ID"));
                                    let request = v.request("chrome-link", cx).unwrap();
                                    assert_eq!(request["updateLink"], true);
                                    assert_eq!(v.request("chrome-unlink", cx).unwrap()["revision"],v.directory["revision"]);
                                    assert_eq!(request["id"], "a".repeat(32));
                                    assert_eq!(request["items"], true);
                                    shot(w, "linked-extension");
                                    let mut linked = v.directory.clone();
                                    linked["values"] = false.into();
                                    v.receive(json!({"chrome": linked, "vault": false}), w, cx);
                                }
                                -12 => {
                                    assert!(
                                        !v.proof && !v.fields.contains_key("Extension link ID")
                                    );
                                    shot(w, "legacy-link");
                                    v.proof = true;
                                    cx.notify();
                                }
                                -11 => {
                                    let update = gpui_kit::base::test_support::find(
                                        w,
                                        &[],
                                        &ElementId::from("chrome-link"),
                                    )
                                    .unwrap();
                                    assert!(update.visible());
                                    shot(w, "update-access");
                                    v.perform("chrome-unlink", w, cx)
                                }
                                -10 => {
                                    assert_eq!(v.directory["linked"], false);
                                    v.perform("back-home", w, cx)
                                }
                                -9 => {
                                    assert!(v.screen == Secrets && v.account["strong"] == true);
                                    v.account["strong"] = false.into();
                                    v.receive(json!({"rooms":[],"protectedRooms":true}), w, cx);
                                }
                                -8 => {
                                    assert!(v.screen == NewVault);
                                    let check = gpui_kit::base::test_support::find(
                                        w,
                                        &[],
                                        &ElementId::from("rooms-passkey"),
                                    )
                                    .unwrap();
                                    assert!(check.visible());
                                    shot(w, "protected-rooms");
                                    let config = PathBuf::from(
                                        std::env::var_os("KITPASS_CONFIG_DIR").unwrap(),
                                    );
                                    std::fs::write(
                                        config.parent().unwrap().join("proof-expired"),
                                        "",
                                    )
                                    .unwrap();
                                    v.perform("rooms-passkey", w, cx);
                                }
                                -7 => {
                                    assert!(v.screen == NewVault);
                                    assert_eq!(v.auth, "passkey");
                                    shot(w, "confirm-room");
                                    v.perform("passkey-login", w, cx)
                                }
                                -6 => {
                                    assert!(v.screen == NewVault);
                                    assert!(v.auth.is_empty() && v.account["strong"] == true);
                                    assert_eq!(v.directory["rooms"][0]["name"], "Personal");
                                    v.perform("lock", w, cx)
                                }
                                -5 => {
                                    assert!(v.screen == Connect && v.locked);
                                    v.perform("home", w, cx)
                                }
                                -4 => {
                                    assert!(v.screen == Secrets && v.session.is_null());
                                    assert_eq!(v.directory["entries"][0]["key"], "APPROVAL");
                                    v.field(FIND, "approval".into(), false, w, cx);
                                    v.perform("secret", w, cx)
                                }
                                -3 => {
                                    assert!(v.notice.contains("Waiting for Kitshn approval"));
                                    if BACKGROUND_TEST {
                                        keys = "cmd-l";
                                    } else {
                                        v.perform("lock", w, cx);
                                    }
                                }
                                -2 => {
                                    assert!(
                                        v.screen == Connect && v.locked && v.directory.is_null()
                                    );
                                    assert!(
                                        v.session.is_null()
                                            && v.fields.is_empty()
                                            && v.account.is_null()
                                    );
                                    v.perform("home", w, cx)
                                }
                                -1 => {
                                    assert!(v.screen == Secrets && !v.locked);
                                    let options = v.directory["vaults"].as_array().unwrap();
                                    assert_eq!(options.len(), 1);
                                    assert_eq!(options[0]["name"], "Shared logins");
                                    assert!(v.fields.contains_key(FIND));
                                    v.selected = text(&options[0]["choice"]);
                                    v.perform("connect", w, cx)
                                }
                                0 => {
                                    if v.screen == Device {
                                        v.perform("unlock", w, cx)
                                    } else {
                                        assert!(v.screen == Logins, "{}", v.notice);
                                        v.perform("check-access", w, cx)
                                    }
                                }
                                1 => {
                                    assert!(v.screen == Logins);
                                    if v.session["managed"] == true {
                                        assert!(
                                            v.session["key"].is_null()
                                                && v.session["code"].is_null()
                                                && v.session["items"][0]["password"].is_null()
                                        );
                                    }
                                    v.selected = text(&v.session["items"][0]["id"]);
                                    v.perform("recipients", w, cx)
                                }
                                2 => {
                                    assert!(v.screen == Share);
                                    v.who = "friend".into();
                                    v.approver = "approver".into();
                                    v.proof = true;
                                    cx.notify()
                                }
                                3 => v.perform("share", w, cx),
                                4 => {
                                    assert!(v.screen == Logins);
                                    v.perform("shares", w, cx)
                                }
                                5 => {
                                    assert!(v.screen == Shared);
                                    v.selected = text(&v.directory["wires"][0]["id"]);
                                    v.perform("revoke", w, cx)
                                }
                                _ => {
                                    assert!(v.screen == Logins);
                                    cx.quit();
                                    return true;
                                }
                            }
                            step += 1;
                            return false;
                        }
                        if device {
                            if let Ok(dir) = std::env::var("KITPASS_SHOTS") {
                                if v.screen != RecoveryKey {
                                    w.render_to_image()
                                        .unwrap()
                                        .save(PathBuf::from(dir).join(format!("device-{step}.png")))
                                        .unwrap();
                                }
                            }
                            match step {
                                0 => {
                                    assert!(v.screen == Setup);
                                    v.perform("setup", w, cx)
                                }
                                1 => {
                                    assert!(
                                        v.screen == RecoveryKey
                                            && text(&v.session["code"]).len() == 44
                                    );
                                    v.perform("done", w, cx)
                                }
                                2 => {
                                    assert!(v.screen == Logins);
                                    v.quick(4, w, cx)
                                }
                                3 => {
                                    assert!(v.screen == Favorites);
                                    v.quick(1, w, cx)
                                }
                                4 => {
                                    assert!(v.screen == Logins);
                                    v.quick(3, w, cx)
                                }
                                5 => {
                                    assert!(v.screen == Editor);
                                    v.quick(2, w, cx)
                                }
                                6 => {
                                    assert!(v.screen == Device && v.session.is_null());
                                    v.perform("unlock", w, cx)
                                }
                                7 => {
                                    assert!(v.screen == Logins);
                                    v.perform("keys", w, cx)
                                }
                                8 => {
                                    assert!(v.screen == Rekey);
                                    v.perform("rekey", w, cx)
                                }
                                9 => {
                                    assert!(v.screen == RecoveryKey);
                                    v.lock(w, cx)
                                }
                                _ => {
                                    assert!(v.screen == Device);
                                    cx.quit();
                                    return true;
                                }
                            }
                            step += 1;
                            return false;
                        }
                        if step == 2 && appearance_step < 5 {
                            let choices = [
                                ("ink", "system"),
                                ("ink", "dark"),
                                ("pine", "dark"),
                                ("pine", "light"),
                                ("ink", "light"),
                            ];
                            let (theme, mode) = choices[appearance_step];
                            assert_eq!((v.appearance.theme, v.appearance.mode), (theme, mode));
                            assert_eq!(Appearance::load().mode, mode);
                            assert_eq!(Appearance::load().theme, theme);
                            if mode != "system" {
                                assert_eq!(Theme::global(cx).is_dark(), mode == "dark")
                            }
                            if let Ok(dir) = std::env::var("KITPASS_SHOTS") {
                                w.render_to_image()
                                    .unwrap()
                                    .save(
                                        PathBuf::from(dir)
                                            .join(format!("desktop-{theme}-{mode}.png")),
                                    )
                                    .unwrap();
                            }
                            appearance_step += 1;
                            if let Some(&(theme, mode)) = choices.get(appearance_step) {
                                v.set_appearance(Appearance { theme, mode }, w, cx);
                                return false;
                            }
                        }
                        if let Ok(dir) = std::env::var("KITPASS_SHOTS") {
                            let image = w.render_to_image().unwrap();
                            image
                                .save(PathBuf::from(dir).join(format!("native-{step}.png")))
                                .unwrap();
                        }
                        let set = |name: &str,
                                   value: &str,
                                   v: &Kitpass,
                                   w: &mut Window,
                                   cx: &mut Context<Kitpass>| {
                            v.fields[name]
                                .update(cx, |state, cx| state.set_value(value.to_owned(), w, cx))
                        };
                        match step {
                            0 => {
                                assert!(v.screen == Unlock);
                                set("Master password", "wrong", v, w, cx);
                                v.perform("unlock", w, cx)
                            }
                            1 => {
                                assert!(v.notice.contains("Cannot unlock"));
                                set("Master password", "only a test phrase", v, w, cx);
                                v.perform("unlock", w, cx)
                            }
                            2 => {
                                assert!(v.screen == Logins);
                                assert_eq!(v.session["items"].as_array().unwrap().len(), 2);
                                v.perform("new", w, cx)
                            }
                            3 => {
                                assert!(v.screen == Editor);
                                set("Title", "Native login", v, w, cx);
                                set("Website", "https://native.invalid", v, w, cx);
                                set("Username", "kitpass", v, w, cx);
                                v.perform("generate", w, cx)
                            }
                            4 => {
                                assert_eq!(v.read("Password", cx).len(), 24);
                                v.perform("save", w, cx)
                            }
                            5 => {
                                assert!(v.screen == Logins);
                                let Hit::Login(i) = v.current_hit(cx).unwrap() else {
                                    panic!("Missing new login")
                                };
                                assert_eq!(v.session["items"][i]["name"], "Native login");
                                set("Search logins", "Native", v, w, cx)
                            }
                            6 => {
                                v.selected = text(
                                    &v.session["items"]
                                        .as_array()
                                        .unwrap()
                                        .iter()
                                        .find(|x| x["name"] == "Native login")
                                        .unwrap()["id"],
                                );
                                v.perform("detail", w, cx)
                            }
                            7 => {
                                assert_eq!(v.read("Title", cx), "Native login");
                                v.perform("delete", w, cx)
                            }
                            8 => {
                                assert!(v.confirm);
                                v.perform("delete", w, cx)
                            }
                            9 => {
                                assert_eq!(v.session["items"].as_array().unwrap().len(), 2);
                                v.file = std::env::var("KITPASS_TEST_CSV").unwrap();
                                v.call("preview", w, cx)
                            }
                            10 => {
                                assert!(v.screen == Preview);
                                assert!(text(&v.preview["summary"]).contains("1 changed"));
                                v.perform("import", w, cx)
                            }
                            11 => {
                                assert!(v.screen == Logins);
                                assert_eq!(v.session["items"].as_array().unwrap().len(), 2);
                                v.perform("change", w, cx)
                            }
                            12 => {
                                assert!(v.screen == Rotate);
                                v.activity = Instant::now() - IDLE;
                                v.expire(w, cx);
                            }
                            _ => {
                                assert!(v.session.is_null() && v.screen == Unlock);
                                cx.quit();
                                return true;
                            }
                        }
                        step += 1;
                        false
                    })
                    .unwrap();
                if finished {
                    return;
                }
                for key in keys.split_whitespace() {
                    cx.update(|w, cx| {
                        assert!(!w.is_visible() && !w.is_window_active());
                        w.refresh();
                        w.draw(cx).clear(cx);
                        w.dispatch_keystroke(Keystroke::parse(key).unwrap(), cx);
                    })
                    .unwrap();
                }
                if keys == "cmd-s x" {
                    this.update_in(cx, |v, _, cx| {
                        assert!(v.busy);
                        assert_eq!(v.read("Content", cx), "River\nValley");
                    })
                    .unwrap();
                }
            }
            panic!("The native test timed out");
        })
        .detach()
    })
}
