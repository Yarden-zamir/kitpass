const BACKGROUND_TEST: bool = cfg!(target_os = "macos");
include!("../src/view.rs");

fn main() {
    let target = std::env::var("KITPASS_URL")
        .or_else(|_| std::env::var("KITSHN_SERVER"))
        .expect("Start the disposable fixture first");
    assert!(target.starts_with("http://127.0.0.1:"));
    run(|w, cx| {
        let sharing = std::env::var_os("KITPASS_TEST_SHARE").is_some();
        let device = std::env::var_os("KITPASS_TEST_DEVICE").is_some();
        cx.spawn_in(w, async move |this, cx| {
            let mut step = if std::env::var_os("KITPASS_TEST_MANAGED").is_some() {
                -14
            } else {
                0
            };
            let mut appearance_step = 0;
            for _ in 0..120 {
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
                let finished = this
                    .update_in(cx, |v, w, cx| {
                        if v.busy {
                            if let Some(login) = &v.login {
                                if !login.code.is_empty() {
                                    assert_eq!(login.code, "DEMO-1234");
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
                            if let Ok(dir) = std::env::var("KITPASS_SHOTS") {
                                w.render_to_image()
                                    .unwrap()
                                    .save(PathBuf::from(dir).join(format!("sharing-{step}.png")))
                                    .unwrap();
                            }
                            match step {
                                -14 => {
                                    assert!(v.screen == Connect);
                                    assert!(v.account.is_null());
                                    assert_eq!(v.auth, "login");
                                    v.perform("sign-in", w, cx);
                                    v.activity = Instant::now() - IDLE;
                                    assert!(!v.expire(w, cx));
                                }
                                -13 => {
                                    assert!(v.screen == Secrets && v.session.is_null());
                                    let home = PathBuf::from(
                                        std::env::var_os("KITPASS_CONFIG_DIR").unwrap(),
                                    );
                                    std::fs::write(
                                        home.parent().unwrap().join("proof-expired"),
                                        "",
                                    )
                                    .unwrap();
                                    v.field(
                                        "Search vaults and secrets",
                                        "PROOF".into(),
                                        false,
                                        w,
                                        cx,
                                    );
                                    v.perform("catalog-passkey", w, cx)
                                }
                                -12 => {
                                    assert_eq!(v.auth, "passkey");
                                    assert_eq!(v.account["email"], "member@example.invalid");
                                    v.perform("passkey-login", w, cx)
                                }
                                -11 => {
                                    assert_eq!(v.read("Search vaults and secrets", cx), "PROOF");
                                    assert_eq!(v.account["name"], "Member");
                                    assert_eq!(v.account["strong"], true);
                                    v.perform("chrome-status", w, cx)
                                }
                                -10 => {
                                    assert!(v.screen == ChromeLink);
                                    assert_eq!(v.directory["linked"], false);
                                    v.field("Extension link ID", "a".repeat(32), false, w, cx);
                                    v.proof = true;
                                    v.perform("chrome-link", w, cx)
                                }
                                -9 => {
                                    assert_eq!(v.directory["secrets"], true);
                                    v.perform("chrome-unlink", w, cx)
                                }
                                -8 => {
                                    assert_eq!(v.directory["linked"], false);
                                    v.perform("back-chrome", w, cx)
                                }
                                -7 => {
                                    assert!(v.screen == Secrets && v.account["strong"] == true);
                                    v.perform("rooms", w, cx)
                                }
                                -6 => {
                                    assert!(v.screen == NewVault);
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
                                    v.field(
                                        "Search vaults and secrets",
                                        "approval".into(),
                                        false,
                                        w,
                                        cx,
                                    );
                                    v.perform("secret", w, cx)
                                }
                                -3 => {
                                    assert!(v.notice.contains("Waiting for Kitshn approval"));
                                    v.perform("lock", w, cx);
                                    assert!(v.directory.is_null());
                                }
                                -2 => {
                                    assert!(v.screen == Connect && v.locked);
                                    v.perform("home", w, cx)
                                }
                                -1 => {
                                    assert!(v.screen == Secrets && !v.locked);
                                    let options = v.directory["vaults"].as_array().unwrap();
                                    assert_eq!(options.len(), 1);
                                    assert_eq!(options[0]["name"], "Shared logins");
                                    assert!(v.fields.contains_key("Search vaults and secrets"));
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
            }
            panic!("The native test timed out");
        })
        .detach()
    })
}
