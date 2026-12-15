fn main() {
    // Release builds embed `../dist` with `include_dir!`. Without this hint a
    // rebuild that only changes the frontend could reuse a stale binary.
    println!("cargo:rerun-if-changed=../dist");
    tauri_build::build();
}
