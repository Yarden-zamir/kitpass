use gpui_kit::component::IconName;
use gpui_kit::component::button::{Button, ButtonCustomVariant, ButtonVariants};

const FONTS: [&[u8]; 2] = [
    include_bytes!("../../static/fonts/BricolageGrotesque.ttf"),
    include_bytes!("../../static/fonts/JetBrainsMono.ttf"),
];

fn palettes() -> &'static Value {
    static DATA: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
    DATA.get_or_init(|| {
        serde_json::from_str(include_str!("../../themes.json")).expect("Invalid palette")
    })
}
const MODES: [(&str, &str); 3] = [("system", "System"), ("light", "Light"), ("dark", "Dark")];

#[derive(Clone, Copy)]
struct Appearance {
    theme: &'static str,
    mode: &'static str,
}
impl Appearance {
    fn parse(raw: &str) -> Self {
        let (theme, mode) = raw.trim().split_once(':').unwrap_or_default();
        Self {
            theme: palettes()
                .as_object()
                .unwrap()
                .get_key_value(theme)
                .map(|(id, _)| id.as_str())
                .unwrap_or("ink"),
            mode: MODES
                .into_iter()
                .find(|(id, _)| *id == mode)
                .map(|(id, _)| id)
                .unwrap_or("system"),
        }
    }
    fn path() -> Option<PathBuf> {
        std::env::var_os("KITPASS_CONFIG_DIR")
            .map(PathBuf::from)
            .or_else(|| std::env::home_dir().map(|home| home.join(".kitpass")))
            .map(|dir| dir.join("appearance"))
    }
    fn load() -> Self {
        Self::parse(
            &Self::path()
                .and_then(|path| std::fs::read_to_string(path).ok())
                .unwrap_or_default(),
        )
    }
    fn save(self) -> std::io::Result<()> {
        let path = Self::path().ok_or(std::io::ErrorKind::NotFound)?;
        std::fs::create_dir_all(path.parent().unwrap())?;
        std::fs::write(path, format!("{}:{}\n", self.theme, self.mode))
    }
    fn apply(self, w: &mut Window, cx: &mut App) -> Palette {
        let mode = match self.mode {
            "light" => ThemeMode::Light,
            "dark" => ThemeMode::Dark,
            _ => ThemeMode::from(w.appearance()),
        };
        let colors = &palettes()[self.theme][if mode.is_dark() { "dark" } else { "light" }];
        let color = |key: &str| -> Hsla {
            Rgba::try_from(colors[key].as_str().expect("Missing theme token"))
                .expect("Invalid color")
                .into()
        };
        let ink = self.theme == "ink";
        let p = Palette {
            ink,
            dark: mode.is_dark(),
            canvas: color("canvas"),
            dots: color("dots"),
            surface: color("surface"),
            raised: color("raised"),
            text: color("ink"),
            muted: color("muted"),
            border: color("border"),
            shadow: color("shadow"),
            accent: color("accent"),
            accent_text: color("accent-fg"),
            select: color("select"),
            selected_text: color("select-fg"),
            toggle: color("toggle-on"),
            error: color("error-fg"),
            error_bg: color("error-surface"),
            stickers: [color("pink"), color("green"), color("yellow")],
        };
        Theme::change(mode, None, cx);
        Theme::update(cx, |t| {
            t.font_family = if ink {
                "Bricolage Grotesque"
            } else {
                ".SystemUIFont"
            }
            .into();
            t.mono_font_family = "JetBrains Mono".into();
            t.font_size = px(18.);
            t.foreground = p.text;
            t.background = p.surface;
            t.border = p.border;
            t.input = p.border;
            t.ring = color("focus");
            t.muted_foreground = p.muted;
            t.primary = p.accent;
            t.primary_foreground = p.accent_text;
            t.popover = p.surface;
            t.popover_foreground = p.text;
            t.selection = p.toggle.opacity(0.4);
            t.radius = p.radius();
            t.radius_lg = p.radius();
            t.shadow = false;
        });
        w.set_rem_size(px(18.));
        w.refresh();
        p
    }
}

#[derive(Clone, Copy)]
struct Palette {
    ink: bool,
    dark: bool,
    canvas: Hsla,
    dots: Hsla,
    surface: Hsla,
    raised: Hsla,
    text: Hsla,
    muted: Hsla,
    border: Hsla,
    shadow: Hsla,
    accent: Hsla,
    accent_text: Hsla,
    select: Hsla,
    selected_text: Hsla,
    toggle: Hsla,
    error: Hsla,
    error_bg: Hsla,
    stickers: [Hsla; 3],
}
impl Palette {
    fn radius(self) -> Pixels {
        px(if self.ink { 4. } else { 12. })
    }
    fn width(self) -> Pixels {
        px(if self.ink { 2. } else { 1. })
    }
    fn offset(self, n: f32) -> Vec<BoxShadow> {
        vec![if self.ink {
            BoxShadow::new(px(n), px(n), self.shadow)
        } else {
            BoxShadow::new(px(0.), px(2.), self.border)
        }]
    }
    fn surface(self) -> Div {
        div()
            .bg(self.surface)
            .border(self.width())
            .border_color(self.border)
            .rounded(self.radius())
    }
    fn card(self) -> Div {
        self.surface()
            .flex()
            .flex_col()
            .gap_3()
            .p_5()
            .shadow(self.offset(4.))
    }
    fn muted(self, s: impl Into<SharedString>) -> Div {
        // The bundled variable face defaults to ExtraBold on macOS.
        div()
            .text_sm()
            .when(cfg!(target_os = "macos"), |d| {
                d.font_family(".SystemUIFont")
            })
            .text_color(self.muted)
            .child(s.into())
    }
    fn sticker(self, s: impl Into<SharedString>, i: usize) -> Div {
        div()
            .flex_none()
            .text_center()
            .font_weight(FontWeight::EXTRA_BOLD)
            .rounded(px(4.))
            .bg(self.stickers[i % 3])
            .text_color(rgb(0))
            .border_2()
            .border_color(self.shadow)
            .shadow(self.offset(2.))
            .px_2()
            .py_1()
            .child(s.into())
    }
    fn badge(self, s: impl Into<SharedString>, bg: Hsla, fg: Hsla) -> Div {
        div()
            .flex_none()
            .text_xs()
            .font_weight(FontWeight::EXTRA_BOLD)
            .rounded(px(4.))
            .bg(bg)
            .text_color(fg)
            .border_1()
            .border_color(self.border)
            .px(px(6.))
            .py(px(1.))
            .child(s.into())
    }
    fn divider(self) -> Div {
        div()
            .w_full()
            .h(px(1.))
            .my_1()
            .bg(self.border.opacity(0.22))
    }
    fn button(
        self,
        id: impl Into<ElementId>,
        label: &'static str,
        tip: &'static str,
        tone: Tone,
        cx: &App,
    ) -> Button {
        let (bg, fg) = match tone {
            Tone::Action => (self.accent, self.accent_text),
            Tone::OnSelect => {
                if self.dark {
                    if self.ink {
                        (self.stickers[2], rgb(0).into())
                    } else {
                        (self.canvas, self.text)
                    }
                } else {
                    (self.accent, self.accent_text)
                }
            }
            Tone::Selected => (self.select, self.selected_text),
            Tone::On => (self.toggle, rgb(0).into()),
            Tone::Danger => (self.error_bg, self.error),
            Tone::Subtle => (self.raised, self.text),
            Tone::Default => (self.surface, self.text),
        };
        let border = if matches!(tone, Tone::OnSelect) && self.dark && self.ink {
            self.canvas
        } else {
            self.border
        };
        let shadow = if matches!(tone, Tone::Subtle) {
            self.offset(2.)
        } else if matches!(tone, Tone::OnSelect) && self.dark && self.ink {
            vec![BoxShadow::new(px(3.), px(3.), self.canvas)]
        } else {
            self.offset(3.)
        };
        let style = ButtonCustomVariant::new(cx)
            .color(bg)
            .foreground(fg)
            .hover(match tone {
                Tone::Default => self.raised,
                Tone::Subtle => self.surface,
                _ => bg,
            })
            .active(bg);
        Button::new(id)
            .when(!label.is_empty(), |b| b.label(label))
            .custom(style)
            .bg(bg)
            .text_color(fg)
            .rounded(self.radius())
            .border(self.width())
            .border_color(border)
            .font_weight(FontWeight::BOLD)
            .h(px(38.))
            .when(label.is_empty(), |b| b.w(px(38.)).px_0())
            .shadow(shadow)
            .tooltip(tip)
            .tooltip_show_delay(Duration::from_millis(300))
    }
    fn navigation(
        self,
        id: &'static str,
        icon: IconName,
        label: &'static str,
        tip: &'static str,
        selected: bool,
        count: Option<usize>,
        cx: &App,
    ) -> Button {
        let (bg, fg) = if selected {
            (self.select, self.selected_text)
        } else {
            (self.raised, self.text)
        };
        let style = ButtonCustomVariant::new(cx)
            .color(bg)
            .foreground(fg)
            .hover(if selected { bg } else { self.surface })
            .active(bg);
        Button::new(id)
            .accessibility_label(label)
            .custom(style)
            .rounded(self.radius())
            .text_color(fg)
            .bg(bg)
            .h(px(36.))
            .border(self.width())
            .border_color(if selected { self.border } else { self.raised })
            .child(
                row()
                    .flex_1()
                    .min_w_0()
                    .gap_2()
                    .child(icon)
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .truncate()
                            .font_weight(FontWeight::BOLD)
                            .child(label),
                    )
                    .when_some(count.filter(|&n| n > 0), |d, n| {
                        d.child(
                            div()
                                .flex_none()
                                .text_xs()
                                .font_family("JetBrains Mono")
                                .font_weight(FontWeight::BOLD)
                                .text_color(if selected { fg } else { self.muted })
                                .child(n.to_string()),
                        )
                    }),
            )
            .tooltip(tip)
            .tooltip_show_delay(Duration::from_millis(300))
    }
    fn dots(self) -> impl IntoElement {
        canvas(
            |_, _, _| (),
            move |bounds, _, w, _| {
                if !self.ink {
                    return;
                }
                let mut y = bounds.top() + px(8.);
                while y < bounds.bottom() {
                    let mut x = bounds.left() + px(8.);
                    while x < bounds.right() {
                        w.paint_quad(
                            fill(Bounds::new(point(x, y), size(px(2.), px(2.))), self.dots)
                                .corner_radii(px(1.)),
                        );
                        x += px(16.);
                    }
                    y += px(16.);
                }
            },
        )
        .absolute()
        .size_full()
    }
}
enum Tone {
    Default,
    Subtle,
    Action,
    OnSelect,
    Selected,
    On,
    Danger,
}

impl Kitpass {
    fn set_appearance(&mut self, choice: Appearance, w: &mut Window, cx: &mut Context<Self>) {
        if self.expire(w, cx) {
            return;
        }
        self.activity = Instant::now();
        self.appearance = choice;
        self.palette = choice.apply(w, cx);
        if choice.save().is_err() {
            self.notice = "Appearance changed for this window only.".into()
        }
        cx.notify();
    }
    fn picker(&self, cx: &Context<Self>) -> Div {
        let p = self.palette;
        let mut themes = row().gap_2();
        for (id, theme) in palettes().as_object().unwrap() {
            let selected = id == self.appearance.theme;
            let button = p
                .button(
                    id.as_str(),
                    theme["label"].as_str().unwrap(),
                    "Use this palette.",
                    if selected {
                        Tone::Selected
                    } else {
                        Tone::Default
                    },
                    cx,
                )
                .toggled(selected)
                .flex_1()
                .on_click(cx.listener(move |v, _, w, cx| {
                    v.set_appearance(
                        Appearance {
                            theme: id,
                            ..v.appearance
                        },
                        w,
                        cx,
                    )
                }));
            themes = themes.child(button);
        }
        let mut modes = row().gap_1();
        for (id, name) in MODES {
            let selected = id == self.appearance.mode;
            let button = p
                .button(
                    id,
                    name,
                    if id == "system" {
                        "Follow the system appearance."
                    } else {
                        "Use this color mode."
                    },
                    if selected {
                        Tone::Selected
                    } else {
                        Tone::Default
                    },
                    cx,
                )
                .toggled(selected)
                .px(px(4.))
                .compact()
                .flex_auto()
                .on_click(cx.listener(move |v, _, w, cx| {
                    v.set_appearance(
                        Appearance {
                            mode: id,
                            ..v.appearance
                        },
                        w,
                        cx,
                    )
                }));
            modes = modes.child(button);
        }
        column()
            .gap_2()
            .child(p.muted("THEME").font_weight(FontWeight::EXTRA_BOLD))
            .child(themes)
            .child(p.muted("MODE").mt_1().font_weight(FontWeight::EXTRA_BOLD))
            .child(modes)
    }
}
