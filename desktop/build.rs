use std::{env, process::Command};

fn main() {
    if env::var("CARGO_CFG_TARGET_OS").unwrap() != "macos" {
        return;
    }
    println!("cargo:rerun-if-changed=src/mac.m");
    let path = format!("{}/mac.o", env::var("OUT_DIR").unwrap());
    let arch = if env::var("CARGO_CFG_TARGET_ARCH").unwrap() == "aarch64" {
        "arm64"
    } else {
        "x86_64"
    };
    assert!(
        Command::new("xcrun")
            .args([
                "clang",
                "-arch",
                arch,
                "-fobjc-arc",
                "-c",
                "src/mac.m",
                "-o",
                &path
            ])
            .status()
            .unwrap()
            .success()
    );
    println!("cargo:rustc-link-arg={path}");
    println!("cargo:rustc-link-lib=framework=AppKit");
    println!("cargo:rustc-link-lib=framework=Carbon");
}
