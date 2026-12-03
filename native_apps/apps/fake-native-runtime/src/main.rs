use guyantools_runtime_sdk::NativeRuntimeClient;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut client = NativeRuntimeClient::connect_from_stdin().await?;
    client.emit("runtime.fake.ready", serde_json::json!({"pid": std::process::id()}), Some(1)).await?;
    tokio::time::sleep(std::time::Duration::from_secs(60)).await;
    Ok(())
}
