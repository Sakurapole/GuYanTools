use guyantools_runtime_sdk::NativeRuntimeClient;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let client = NativeRuntimeClient::connect_from_stdin().await?;
    println!("native runtime stdout");
    eprintln!("native runtime stderr");
    client.emit("runtime.fake.ready", serde_json::json!({"pid": std::process::id()}), Some(1)).await?;
    tokio::time::sleep(std::time::Duration::from_secs(60)).await;
    Ok(())
}
