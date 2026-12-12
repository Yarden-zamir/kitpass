include!("../src/view.rs");

fn main() {
    let target = std::env::var("KITPASS_URL").expect("Start the disposable fixture first");
    assert!(target.starts_with("http://127.0.0.1:"));
    run(|w, cx| {
        cx.spawn_in(w, async move |this, cx| {
            let mut step = 0;
            for _ in 0..120 {
                cx.background_executor()
                    .timer(Duration::from_millis(160))
                    .await;
                cx.update(|w, cx| {
                    w.refresh();
                    w.draw(cx).clear(cx);
                })
                .unwrap();
                let finished = this
                    .update_in(cx, |v, w, cx| {
                        if v.busy {
                            return false;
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
