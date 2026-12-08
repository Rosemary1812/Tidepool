use super::*;
use std::path::Path;

const DOCUMENT_LIMIT: usize = 64 * 1024;
const OVERSIZED: &str = "文档超过 64 KiB，本轮已省略。请在本机缩短原文件后重试。";

fn read_document(path: &Path) -> Result<Option<String>, String> {
    let read = || -> std::io::Result<Option<String>> {
        let mut bytes = Vec::new();
        File::open(path)?.take((DOCUMENT_LIMIT + 1) as u64).read_to_end(&mut bytes)?;
        if bytes.len() > DOCUMENT_LIMIT {
            return Ok(None);
        }
        String::from_utf8(bytes).map(Some)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))
    };
    read().map_err(|e| format!("读取 {} 失败：{e}", path.display()))
}

/// Documents belong to an Agent identity, never to a model session or kernel.
pub struct Documents {
    pub profile: String,
    pub memory: String,
    pub memory_oversized: bool,
}

pub fn load(root: &Path, member: &Member) -> Result<Documents, String> {
    let dir = root.join("agents").join(&member.id);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    let profile = dir.join("PROFILE.md");
    let memory = dir.join("MEMORY.md");
    let marker = dir.join(".initialized");
    if !marker.exists() {
        let mut content = String::from("# 记忆\n");
        for item in &member.memories {
            content.push_str(&format!("\n- {}\n", item.text.replace('\n', " ")));
        }
        initialize(&memory, &content)?;
        initialize(&marker, "1\n")?;
    }
    let profile_marker = dir.join(".profile-initialized");
    if !profile_marker.exists() {
        initialize(&profile, &format!("# Agent 身份\n\n<!-- tidepool-name:start -->\n{}\n<!-- tidepool-name:end -->\n", member.settings.name))?;
        initialize(&profile_marker, "1\n")?;
    }
    let mut profile_content = read_document(&profile)?.unwrap_or_else(|| OVERSIZED.into());
    let start = "<!-- tidepool-name:start -->\n";
    let end = "\n<!-- tidepool-name:end -->";
    if let Some(begin) = profile_content.find(start).map(|n| n + start.len()) {
        if let Some(finish) = profile_content[begin..].find(end).map(|n| n + begin) {
            if profile_content[begin..finish] != member.settings.name {
                profile_content.replace_range(begin..finish, &member.settings.name);
                replace(&profile, &profile_content)?;
            }
        }
    }
    let memory_content = read_document(&memory)?;
    Ok(Documents {
        profile: profile_content,
        memory_oversized: memory_content.is_none(),
        memory: memory_content.unwrap_or_else(|| OVERSIZED.into()),
    })
}

pub fn update_memory(root: &Path, member: &Member, expected: &str, content: &str) -> Result<(), String> {
    if content.len() > DOCUMENT_LIMIT { return Err("记忆文档不能超过 64 KiB".into()); }
    let current = load(root, member)?;
    if current.memory_oversized { return Err(OVERSIZED.into()); }
    if current.memory != expected { return Err("记忆文档已改变，请重新读取后再修改".into()); }
    replace(&root.join("agents").join(&member.id).join("MEMORY.md"), content)
}

fn replace(path: &Path, content: &str) -> Result<(), String> {
    let tmp = path.with_file_name(format!(".document-{}.tmp", id()));
    initialize(&tmp, content)?;
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    Ok(())
}

fn initialize(path: &Path, content: &str) -> Result<(), String> {
    if path.exists() { return Ok(()); }
    let tmp = path.with_file_name(format!(".initial-{}.tmp", id()));
    let result = (|| {
        let mut file = OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp).map_err(|e| e.to_string())?;
        file.write_all(content.as_bytes()).map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        match fs::hard_link(&tmp, path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    })();
    let _ = fs::remove_file(tmp);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn oversized_files_are_preserved_and_do_not_block_a_turn() {
        let root = std::env::temp_dir().join(format!("tidepool-documents-{}", id()));
        let member = Member::new(Settings::default());
        let original = load(&root, &member).unwrap().memory;
        let limit = "x".repeat(DOCUMENT_LIMIT);
        update_memory(&root, &member, &original, &limit).unwrap();
        assert!(update_memory(&root, &member, &limit, &(limit.clone() + "x")).is_err());
        let dir = root.join("agents").join(&member.id);
        let large = "x".repeat(1024 * 1024);
        for file in ["PROFILE.md", "MEMORY.md"] {
            fs::write(dir.join(file), &large).unwrap();
        }
        let docs = load(&root, &member).unwrap();
        assert_eq!(docs.profile, OVERSIZED);
        assert_eq!(docs.memory, OVERSIZED);
        assert!(update_memory(&root, &member, &docs.memory, "new").is_err());
        for file in ["PROFILE.md", "MEMORY.md"] {
            assert_eq!(fs::read_to_string(dir.join(file)).unwrap(), large);
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn documents_follow_identity_and_import_existing_memories_once() {
        let root = std::env::temp_dir().join(format!("tidepool-documents-{}", id()));
        let mut member = Member::new(Settings {
            name: "小满".into(),
            ..Default::default()
        });
        member.memories.push(Memory {
            id: "old".into(),
            text: "喜欢中文".into(),
            source: "喜欢中文".into(),
        });
        let first = load(&root, &member).unwrap();
        assert!(first.profile.contains("小满"));
        assert!(first.memory.contains("喜欢中文"));
        let file = root.join("agents").join(&member.id).join("MEMORY.md");
        fs::write(&file, "# 记忆\n\n- 已修改\n").unwrap();
        member.settings.kernel = "claude".into();
        member.session = id();
        assert!(load(&root, &member).unwrap().memory.contains("已修改"));
        assert!(!load(&root, &member).unwrap().memory.contains("喜欢中文"));
        let current = load(&root, &member).unwrap().memory;
        update_memory(&root, &member, &current, "# 记忆\n\n- 新偏好\n").unwrap();
        assert!(update_memory(&root, &member, &current, "过时的更改").is_err());
        assert!(load(&root, &member).unwrap().memory.contains("新偏好"));
        let profile = root.join("agents").join(&member.id).join("PROFILE.md");
        let original_profile = fs::read_to_string(&profile).unwrap();
        fs::write(&profile, format!("{original_profile}\n自定义身份描述\n")).unwrap();
        member.settings.name = "阿青".into();
        let updated_role = load(&root, &member).unwrap().profile;
        assert!(updated_role.contains("阿青"));
        assert!(!updated_role.contains("小满"));
        assert!(updated_role.contains("自定义身份描述"));
        let other = Member::new(Settings::default());
        assert!(!load(&root, &other).unwrap().memory.contains("已修改"));
        fs::remove_file(&file).unwrap();
        assert!(load(&root, &member).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
