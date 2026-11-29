//! atlas judge import: 外部の LLM で作った判定(工数と依頼ごとの採用)を取り込む(atlas_judge::reply_import)。
//! 取り込めるのは、チャットの返答 1 つ・結果のファイル 1 つ・結果のフォルダ(束の results/。束のフォルダを指してもよい)。
//! 前の版の束への返答(工数だけ・依頼ごとだけ)も取り込める。判定はこのツールの中では回さない(docs/judge.md)。

use super::Log;
use crate::args::JudgeCliOptions;
use crate::paths::{resolve, Paths};
use anyhow::{bail, Result};
use atlas_judge::judge_bundle::{manifest_version, read_judge_manifest, JudgeManifest, JUDGE_MANIFEST_VERSION};
use atlas_judge::reply_import::{import_lines, import_replies, read_result_folder, ReplyImportOptions, ReplyImportResult, ReplySource};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::Path;

/// sessions.json を値のまま読む(セッション id と依頼の数だけを使うので、形は検証しない)
pub(crate) fn read_sessions_value(path: &Path) -> Result<Vec<Value>> {
    let text = atlas_judge::read_text(path)?;
    let v = atlas_core::js::parse_json(&text).map_err(|e| anyhow::anyhow!("{} を読めません: {e}", path.display()))?;
    match v.get("sessions") {
        Some(Value::Array(a)) => Ok(a.clone()),
        _ => bail!("{} の sessions が配列ではありません", path.display()),
    }
}

/// 版と基準を付ける束: 今の版の束(manifest.json の版 2)なら、その manifest。前の版の束・無い束は None
pub(crate) fn judge_manifest_in(bundle_dir: &Path) -> Result<Option<JudgeManifest>> {
    if manifest_version(bundle_dir) != Some(JUDGE_MANIFEST_VERSION) {
        return Ok(None);
    }
    read_judge_manifest(bundle_dir).map(Some)
}

/// 依頼ごとの項目で認める工程名: 束を作ったときの工程名(今の束・前の版の依頼ごとの束)を先に、今の設定の工程名を後ろに
pub(crate) fn import_phases(p: &Paths, manifest: Option<&JudgeManifest>) -> Result<Vec<String>> {
    let configured = crate::config::phase_names_in(p.settings.as_deref())?;
    let mut out: Vec<String> = manifest.map(|m| m.phases.clone()).unwrap_or_default();
    for x in atlas_judge::turn_bundle::turn_import_phases(&p.turn_bundle, &configured) {
        if !out.contains(&x) {
            out.push(x);
        }
    }
    Ok(out)
}

/// 取り込みの共通の入口(CLI・画面・M365 Copilot の自動操作)。manifest は版と基準を付ける束
pub(crate) fn import_with(p: &Paths, sources: &[ReplySource], manifest: Option<&JudgeManifest>) -> Result<ReplyImportResult> {
    let known = if p.sessions.exists() { read_sessions_value(&p.sessions)? } else { vec![] };
    let known_ids: Option<HashSet<String>> = p.sessions.exists().then(|| known.iter().filter_map(|s| s.get("id").and_then(Value::as_str).map(str::to_string)).collect());
    let tbs: HashMap<String, usize> = super::turns::turns_by_session(&known);
    let phases = import_phases(p, manifest)?;
    import_replies(sources, ReplyImportOptions { judgments: &p.judgments, turn_judgments: &p.turn_judgments, phases: &phases, manifest, known_ids: known_ids.as_ref(), turns_by_session: p.sessions.exists().then_some(&tbs), now: None })
}

/// 取り込んだ数を返す(1 件以上なら、呼ぶ側がレポートを作り直す)
pub fn run_judge_import(p: &Paths, j: &JudgeCliOptions, log: Log<'_>) -> Result<usize> {
    let path = resolve(j.file.as_deref().unwrap_or(""));
    if !path.exists() {
        bail!("取り込むファイルがありません: {}", path.display());
    }
    let (sources, bundle) = if path.is_dir() {
        read_result_folder(&path)?
    } else {
        // results/ の中の 1 ファイルなら、その束の値を付ける
        let up = path.parent().filter(|d| d.file_name().is_some_and(|n| n == atlas_judge::judge_bundle::RESULTS_DIR)).and_then(Path::parent).filter(|b| b.join("manifest.json").exists()).map(Path::to_path_buf);
        (vec![ReplySource { label: Some(path.display().to_string()), text: atlas_judge::read_text(&path)? }], up)
    };
    let manifest = match &bundle {
        Some(b) => judge_manifest_in(b)?,
        None => judge_manifest_in(&p.bundle)?,
    };
    if path.is_dir() {
        log(&format!("judge import: {} の結果のファイル {} 個を取り込みます", path.display(), sources.len()));
    }
    let r = import_with(p, &sources, manifest.as_ref())?;
    for l in import_lines("judge import", &r, &p.judgments, &p.turn_judgments) {
        log(&l);
    }
    Ok(r.imported())
}
