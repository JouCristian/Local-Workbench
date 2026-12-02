fn main() {
    println!("cargo:rerun-if-env-changed=WORKBENCH_SUPABASE_URL");
    println!("cargo:rerun-if-env-changed=WORKBENCH_SUPABASE_PUBLISHABLE_KEY");
    tauri_build::build()
}
