use personal::Settings;
use serde_json::Value;
use std::{
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
};

fn run(action: &str, settings: &Settings, input: &Value) -> Result<Value, String> {
    let adapter = std::env::var_os("PERSONAL_EXTERNAL")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../engines/agent.py")
        });
    let mut command = Command::new("python3");
    command
        .arg(adapter.with_file_name("connection.py"))
        .arg(action);
    if action != "discover" {
        command.current_dir(&settings.workspace);
        let profile = personal::data_dir().join("pi-profile");
        if settings.kernel == "pi"
            && settings.provider == "openai-codex"
            && profile.join("models.json").is_file()
        {
            command.env("PI_CODING_AGENT_DIR", profile);
        }
    }
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("无法启动本地连接检查：{e}"))?;
    let input = serde_json::to_vec(input).map_err(|e| e.to_string())?;
    let written = child.stdin.take().unwrap().write_all(&input);
    let output = child.wait_with_output().map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
    }
    written.map_err(|e| e.to_string())?;
    serde_json::from_slice(&output.stdout).map_err(|e| format!("无效的连接检查响应：{e}"))
}

pub fn discover(settings: &Settings) -> Result<Vec<String>, String> {
    serde_json::from_value(run("discover", settings, &serde_json::json!(settings))?).map_err(|e| e.to_string())
}

pub fn probe(settings: &Settings) -> Result<(), String> {
    run("probe", settings, &serde_json::json!(settings)).map(|_| ())
}

pub fn inventory(settings: &Settings, profiles: &[crate::local_settings::AcpProfile]) -> Result<Vec<personal::LocalEngine>, String> {
    let input = serde_json::json!({"settings": settings, "profiles": profiles});
    serde_json::from_value(run("inventory", settings, &input)?).map_err(|e| e.to_string())
}

pub fn models(settings: &Settings) -> Result<Vec<personal::EngineModel>, String> {
    serde_json::from_value(run("models", settings, &serde_json::json!(settings))?).map_err(|e| e.to_string())
}
