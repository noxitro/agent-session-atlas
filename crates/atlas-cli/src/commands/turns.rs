//! 依頼ごとの判定: atlas turns import(前の版の turns bundle で作った束への返答を取り込む)。
//! 束を作る turns bundle は無くなった(工数と依頼ごとの採用は bundle の 1 つの束で判定する。judge_bundle.rs)。このツールは LLM を呼ばない。

use super::judge::read_sessions_value;
use super::Log;
use crate::args::TurnsCliOptions;
use crate::config::phase_names_in;
use crate::paths::{resolve, Paths};
use anyhow::Result;
use atlas_judge::turn_bundle::turn_import_phases;
use atlas_judge::turn_schema::{import_turn_judgments_text, TurnImportOptions};
use serde_json::Value;
use std::collections::HashMap;

/// sessions.json の セッション ID → 依頼の数(analysis.turnStats の長さ)
pub(crate) fn turns_by_session(sessions: &[Value]) -> HashMap<String, usize> {
    sessions
        .iter()
        .filter_map(|s| {
            let id = s.get("id").and_then(Value::as_str)?;
            let n = s.get("analysis").and_then(|a| a.get("turnStats")).and_then(Value::as_array).map_or(0, Vec::len);
            Some((id.to_string(), n))
        })
        .collect()
}

/// 前の版の依頼ごとの束(turns bundle)への返答を取り込む(import)。取り込んだ数を返す(1 件以上なら、呼ぶ側がレポートを作り直す)。
/// 束を作る turns bundle は無くなった(判定は bundle の束で、工数と一緒にする。args.rs が止める)
pub fn run_turns(p: &Paths, t: &TurnsCliOptions, log: Log<'_>) -> Result<usize> {
    let phases = phase_names_in(p.settings.as_deref())?;
    let known = if p.sessions.exists() { read_sessions_value(&p.sessions)? } else { vec![] };
    let tbs = turns_by_session(&known);
    let text = atlas_judge::read_text(&resolve(t.file.as_deref().unwrap_or("")))?;
    let import_phases = turn_import_phases(&p.turn_bundle, &phases);
    let r = import_turn_judgments_text(&text, &p.turn_judgments, TurnImportOptions { phases: &import_phases, turns_by_session: Some(&tbs), now: None, backend: None, model: None })?;
    log(&format!("turns import: {} 件を取り込みました(既存の上書き {} 件)→ {}(計 {} 件)", r.imported, r.overwritten, p.turn_judgments.display(), r.total));
    if !r.unknown.is_empty() {
        log(&format!(
            "turns import: 注意 集計に無い依頼が {} 件あります(レポートには出ません): {}{}",
            r.unknown.len(),
            r.unknown.iter().take(5).cloned().collect::<Vec<_>>().join(", "),
            if r.unknown.len() > 5 { " …" } else { "" }
        ));
    }
    Ok(r.imported)
}
