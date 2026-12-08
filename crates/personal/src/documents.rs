use super::*;
use std::path::Path;

/// Documents belong to an Agent identity, never to a model session or kernel.
pub struct Documents {
    pub role: String,
    pub memory: String,
}

pub fn load(root: &Path, member: &Member) -> Result<Documents, String> {
    let dir = root.join("agents").join(&member.id);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    let role = dir.join("AGENT.md");
    let memory = dir.join("MEMORY.md");
    let marker = dir.join(".initialized");
    if !marker.exists() {
        initialize(&role, &format!("# 职责\n\n{}\n", member.settings.duty))?;
        let mut content = String::from("# 记忆\n");
        for item in &member.memories {
            content.push_str(&format!("\n- {}\n", item.text.replace('\n', " ")));
        }
        initialize(&memory, &content)?;
        initialize(&marker, "1\n")?;
    }
    Ok(Documents {
        role: fs::read_to_string(role).map_err(|e| format!("读取 Agent 职责文档失败：{e}"))?,
        memory: fs::read_to_string(memory).map_err(|e| format!("读取 Agent 记忆文档失败：{e}"))?,
    })
}

fn initialize(path: &Path, content: &str) -> Result<(), String> {
    match OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
    {
        Ok(mut file) => {
            file.write_all(content.as_bytes())
                .map_err(|e| e.to_string())?;
            file.sync_all().map_err(|e| e.to_string())
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn documents_follow_identity_and_import_existing_memories_once() {
        let root = std::env::temp_dir().join(format!("tidepool-documents-{}", id()));
        let mut member = Member::new(Settings {
            duty: "研究资料".into(),
            ..Default::default()
        });
        member.memories.push(Memory {
            id: "old".into(),
            text: "喜欢中文".into(),
            source: "喜欢中文".into(),
        });
        let first = load(&root, &member).unwrap();
        assert!(first.role.contains("研究资料"));
        assert!(first.memory.contains("喜欢中文"));
        let file = root.join("agents").join(&member.id).join("MEMORY.md");
        fs::write(&file, "# 记忆\n\n- 已修改\n").unwrap();
        member.settings.kernel = "claude".into();
        member.session = id();
        assert!(load(&root, &member).unwrap().memory.contains("已修改"));
        assert!(!load(&root, &member).unwrap().memory.contains("喜欢中文"));
        let other = Member::new(Settings::default());
        assert!(!load(&root, &other).unwrap().memory.contains("已修改"));
        fs::remove_file(&file).unwrap();
        assert!(load(&root, &member).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
