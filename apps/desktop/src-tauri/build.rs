fn main() {
    // WebKit gives the page a microphone only in an app that says what it wants one for. A debug build runs without the
    // bundle that says so, so it carries the same Info.plist itself.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos")
        && std::env::var("PROFILE").as_deref() == Ok("debug")
    {
        let folder = std::env::var("CARGO_MANIFEST_DIR").expect("set by Cargo");
        println!("cargo::rerun-if-changed=Info.plist");
        println!("cargo::rustc-link-arg-bins=-Wl,-sectcreate,__TEXT,__info_plist,{folder}/Info.plist");
    }
    tauri_build::build();
}
