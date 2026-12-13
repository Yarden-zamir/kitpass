const BACKGROUND_TEST: bool = false;
include!("view.rs");
fn main() {
    if std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == "--version")
    {
        println!("{}", env!("CARGO_PKG_VERSION"));
        return;
    }
    run(|_, _| {})
}
