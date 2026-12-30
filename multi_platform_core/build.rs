fn main() {
    // Generated bindings in the crate root should not invalidate the separate broker build.
    #[cfg(not(feature = "napi"))]
    println!("cargo:rerun-if-changed=build.rs");

    #[cfg(feature = "napi")]
    {
        napi_build::setup();
    }
}
