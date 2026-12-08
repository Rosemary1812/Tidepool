use serde::Deserialize;

const MAX_QUOTE_BYTES: usize = 512;

#[derive(Deserialize)]
#[serde(tag = "op", deny_unknown_fields)]
enum Edit {
    #[serde(rename = "add")]
    Add { quote: String },
    #[serde(rename = "correct")]
    Correct { previous: String, quote: String },
    #[serde(rename = "forget")]
    Forget { previous: String, quote: String },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Proposal {
    edits: Vec<Edit>,
}

fn find_entry(document: &str, previous: &str) -> Result<std::ops::Range<usize>, String> {
    let mut offset = 0;
    let mut result = None;
    for line in document.split_inclusive('\n') {
        let body = line.trim_end_matches(['\r', '\n']);
        if body.strip_prefix("- ") == Some(previous) {
            if result.is_some() {
                return Err("记忆条目不唯一".into());
            }
            result = Some(offset..offset + line.len());
        }
        offset += line.len();
    }
    result.ok_or_else(|| "未找到待更新的记忆条目".into())
}

// The classifier selects verbatim evidence. It cannot supply arbitrary replacement
// Markdown, touch headings/prose, or use a prior assistant response as evidence.
pub(crate) fn apply(
    document: &str,
    user_text: &str,
    proposal: Proposal,
) -> Result<Option<String>, String> {
    if proposal.edits.len() > 3 {
        return Err("单条消息最多提取三项".into());
    }
    let mut changed = document.to_owned();
    for edit in proposal.edits {
        let quote = match &edit {
            Edit::Add { quote } | Edit::Correct { quote, .. } | Edit::Forget { quote, .. } => quote,
        };
        if quote.trim().is_empty()
            || quote.trim() != quote
            || quote.len() > MAX_QUOTE_BYTES
            || quote.chars().any(char::is_control)
            || !user_text.contains(quote)
        {
            return Err("候选记忆缺少本条用户消息的单行原文".into());
        }
        let exists = changed
            .lines()
            .any(|line| line.strip_prefix("- ") == Some(quote));
        match &edit {
            Edit::Add { .. } if !exists => {
                if !changed.is_empty() && !changed.ends_with('\n') {
                    changed.push('\n');
                }
                changed.push_str(&format!("- {quote}\n"));
            }
            Edit::Add { .. } => {}
            Edit::Correct { previous, .. } => {
                let range = find_entry(&changed, previous)?;
                if previous == quote {
                    continue;
                }
                if exists {
                    changed.replace_range(range, "");
                } else {
                    changed.replace_range(range, &format!("- {quote}\n"));
                }
            }
            Edit::Forget { previous, .. } => {
                let range = find_entry(&changed, previous)?;
                changed.replace_range(range, "");
            }
        }
    }
    if changed.len() > 64 * 1024 {
        return Err("记忆文档超过 64 KiB".into());
    }
    Ok((changed != document).then_some(changed))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};
    fn merged(doc: &str, message: &str, edits: Value) -> Result<Option<String>, String> {
        apply(
            doc,
            message,
            serde_json::from_value(json!({"edits":edits})).unwrap(),
        )
    }
    #[test]
    fn proposals_only_edit_unambiguous_bullets_with_current_user_evidence() {
        let original = "# 记忆\n手写背景\n- 我喜欢茶\n";
        let updated = merged(
            original,
            "其实我更喜欢咖啡。",
            json!([{"op":"correct","previous":"我喜欢茶","quote":"我更喜欢咖啡"}]),
        )
        .unwrap()
        .unwrap();
        assert_eq!(updated, "# 记忆\n手写背景\n- 我更喜欢咖啡\n");
        assert!(
            merged(
                &updated,
                "我更喜欢咖啡",
                json!([{"op":"add","quote":"我更喜欢咖啡"}])
            )
            .unwrap()
            .is_none()
        );
        assert_eq!(
            merged(
                &updated,
                "忘了饮料偏好",
                json!([{"op":"forget","previous":"我更喜欢咖啡","quote":"忘了饮料偏好"}])
            )
            .unwrap()
            .unwrap(),
            "# 记忆\n手写背景\n"
        );
        assert!(
            merged(
                original,
                "谢谢",
                json!([{"op":"add","quote":"助手声称我喜欢茶"}])
            )
            .is_err()
        );
        assert!(
            merged(
                original,
                "删掉",
                json!([{"op":"forget","previous":"手写背景","quote":"删掉"}])
            )
            .is_err()
        );
        assert!(
            merged(
                "- tea\n- tea\n",
                "forget tea",
                json!([{"op":"forget","previous":"tea","quote":"forget tea"}])
            )
            .is_err()
        );
        assert!(merged(original, "x\ny", json!([{"op":"add","quote":"x\ny"}])).is_err());
    }
}
