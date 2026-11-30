//! 前の照合の結果の使い回し(atlas vcs。この PC で照合するときだけ。送り先で送った側の結果を読むときは使わない)。
//!
//! 照合し直しても同じ結果になることが確かなセッションだけ、前の out/vcs-retention.json の結果をそのまま使い、残りを照合する。
//! 使い回すのは、次のすべてを満たすセッション:
//! - 照合の条件が前と同じ(conditions_key: 比べる版の見方・日数・似た行の下限・パスの読み替え・結果の形の版・使い回しの版・atlas の版の目印)
//! - そのセッションの照合に入れたものが前と同じ(input_keys: AI の変更のまとまり・セッションの文脈(時刻・作業フォルダ・ブランチ・開始時のコミット)・
//!   取り出せなかった編集の数・パスを読み替えたか・ほかのセッションとの重なりの判定)
//! - 比べる版が決まっている: 見方が fixed で、比べる日時(セッションの終わり + 日数)が、前の照合の時刻と今のどちらよりも前。
//!   worktree(ディスク)と committed(最後に取り込んだ版)は後から変わるので使い回さない
//! - 前の結果に、後で変わりうる照合不可の理由(UnattributableReason::is_settled が false のもの)が無い
//! - 前の照合に使ったフォルダ(セッションの作業フォルダと、照合に使ったリポジトリの根)が、まだディスクにある
//!
//! ほかのセッションへの依存: 照合はセッションどうしの二重計上を、すべてのセッションの行の索引(build_index)で決める。
//! 索引が照合の結果に効くのは、行ごとの判定(line_claim)の答えだけなので、その答えの並び(claim_digests)を input_keys に入れる。
//! 新しいセッションが増えたり、ほかのセッションが変わったりして、あるセッションの行の判定が 1 つでも変われば、そのセッションは照合し直す。
//! 照合し直すセッションの判定は、使い回すセッションも含めたすべてのセッションの索引で決める(measure_retention_keeping)。
//!
//! 前の照合の記録(out/vcs-retention-reuse.json)は、条件の要約・対になる vcs-retention.json の generatedAt・セッションごとの要約だけを持つ
//! (ハッシュ。パスや本文は入れない)。generatedAt が vcs-retention.json と違えば(片方だけ書き直された)、使い回さない。

use crate::ai_changes::AiChangeSet;
use crate::jsdate;
use crate::vcs::EvalMode;
use crate::vcs_retention::{claim_digests, to_ms, ComputedOn, RetentionOptions, RetentionStatus, SessionRetention, DAY_MS};
use crate::vcs_step::{PathMapping, VcsRetentionFile, VCS_RETENTION_SCHEMA_VERSION};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::Path;

/// 前の照合の記録(out/ に vcs-retention.json と並べて置く)
pub const VCS_REUSE_FILE: &str = "vcs-retention-reuse.json";
/// 使い回しの決め方の版。決め方や、要約に入れるものを変えたら上げる(前の記録をすべて使わなくなる)
pub const REUSE_VERSION: i64 = 1;

/// out/vcs-retention-reuse.json の中身
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReuseRecord {
    pub version: i64,
    /// 照合の条件の要約(conditions_key)
    pub conditions: String,
    /// 対になる vcs-retention.json の generatedAt(照合した時刻)
    pub generated_at: String,
    /// セッション id → 照合に入れたものの要約(input_keys)
    pub sessions: IndexMap<String, String>,
}

/// out/vcs-retention-reuse.json を読む。無い・読めない・版が違うなら None(全部照合する)
pub fn read_reuse_record(path: &Path) -> Option<ReuseRecord> {
    let bytes = std::fs::read(path).ok()?;
    let r: ReuseRecord = serde_json::from_slice(&bytes).ok()?;
    (r.version == REUSE_VERSION).then_some(r)
}

/// 前の照合(使い回す結果の元)
#[derive(Debug, Clone)]
pub struct Previous {
    pub file: VcsRetentionFile,
    pub record: ReuseRecord,
}

fn sha_hex(s: &str) -> String {
    let mut h = Sha256::new();
    h.update(s.as_bytes());
    hex::encode(h.finalize())
}

/// 照合の条件の要約。結果を変えうる指定をすべて入れる。code は atlas の版の目印(実行ファイルを作ったソースから決まる。
/// atlas を更新すると変わるので、そのときは全部照合し直す)。状態の名前(vcs.labels)と節の一文(vcs.note)は結果を変えないので入れない
pub fn conditions_key(retention: &RetentionOptions, path_map: &[PathMapping], code: &str) -> String {
    let v = json!({
        "reuse": REUSE_VERSION,
        "schema": VCS_RETENTION_SCHEMA_VERSION,
        "code": code,
        "mode": retention.mode.as_str(),
        "lagDays": retention.lag_days,
        // 小数は表記の違いで食い違わないよう、ビットの並びで比べる
        "similarity": retention.similarity.to_bits().to_string(),
        "pathMap": path_map.iter().map(|m| [m.from.as_str(), m.to.as_str()]).collect::<Vec<_>>(),
    });
    sha_hex(&v.to_string())
}

/// セッションごとの、照合に入れたものの要約(sets の順)。sets はパスを読み替えた後のもの、mapped は読み替えたか。
/// 照合(measure_one)が読む項目をすべて入れる(読まない項目を入れても、使い回しが減るだけで正しさは崩れない)
pub fn input_keys(sets: &[AiChangeSet], mapped: impl Fn(&str) -> bool) -> Vec<String> {
    let claims = claim_digests(sets);
    sets.iter()
        .zip(claims)
        .map(|(s, claim)| {
            let c = &s.context;
            let v = json!({
                "id": s.session_id,
                "mapped": mapped(&s.session_id),
                "context": {
                    "start": c.start, "end": c.end, "cwd": c.cwd, "gitRoot": c.git_root, "branch": c.branch,
                    "headCommit": c.head_commit, "baseCommit": c.base_commit,
                    "sources": serde_json::to_value(&c.sources).unwrap_or(Value::Null),
                },
                "skipped": [s.skipped.failed, s.skipped.session_state, s.skipped.no_material],
                "hunks": s.hunks.iter().map(|h| json!([h.id, h.path, h.at, h.tool_call_id, h.from.as_str(), h.lines])).collect::<Vec<_>>(),
            });
            sha_hex(&format!("{v}\n{claim}"))
        })
        .collect()
}

/// 前の照合をどう使ったか(ログに出す)
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PreviousStatus {
    /// 比べる版が fixed でない(worktree・committed は後から変わるので使い回さない)
    NotFixed,
    /// 前の結果が無い(初めて・全部照合し直す指定・記録が無い、読めない、対にならない)
    Missing,
    /// 照合の条件(比べる版の見方・日数・似た行の下限・パスの読み替え・atlas の版)が前と違う
    ConditionsChanged,
    /// 前の結果を使った(使い回せたセッションが 0 件のこともある)
    Used,
}

/// 使い回しの判定の結果
pub struct ReusePlan {
    /// sets の順。Some なら照合せずにその結果を使う
    pub kept: Vec<Option<SessionRetention>>,
    pub status: PreviousStatus,
}

/// どのセッションの前の結果を使い回すかを決める。keys は input_keys(sets と同じ順)、conditions は conditions_key、now_ms は今回の照合の時刻
pub fn plan_reuse(sets: &[AiChangeSet], keys: &[String], previous: Option<&Previous>, conditions: &str, retention: &RetentionOptions, now_ms: i64) -> ReusePlan {
    let none = |status| ReusePlan { kept: vec![None; sets.len()], status };
    if retention.mode != EvalMode::Fixed {
        return none(PreviousStatus::NotFixed);
    }
    let Some(prev) = previous else { return none(PreviousStatus::Missing) };
    // 対になっていない(片方だけ書き直された)・送り先で集計したもの・時刻が読めないものは使わない
    let prev_ms = jsdate::parse_ms(&prev.file.generated_at);
    let (true, true, Some(prev_ms)) = (prev.record.generated_at == prev.file.generated_at, prev.file.computed_on == ComputedOn::Local, prev_ms) else {
        return none(PreviousStatus::Missing);
    };
    if prev.record.conditions != conditions || prev.file.mode != EvalMode::Fixed {
        return none(PreviousStatus::ConditionsChanged);
    }
    let by_id: HashMap<&str, &SessionRetention> = prev.file.sessions.iter().map(|r| (r.session_id.as_str(), r)).collect();
    let kept = sets
        .iter()
        .zip(keys)
        .map(|(set, key)| {
            let p = by_id.get(set.session_id.as_str()).copied()?;
            let prev_key = prev.record.sessions.get(&set.session_id)?;
            reusable(set, key, prev_key, p, prev_ms, now_ms, retention.lag_days).then(|| p.clone())
        })
        .collect();
    ReusePlan { kept, status: PreviousStatus::Used }
}

/// 1 つのセッションの前の結果を使い回してよいか(条件はモジュールの説明のとおり)
fn reusable(set: &AiChangeSet, key: &str, prev_key: &str, prev: &SessionRetention, prev_ms: i64, now_ms: i64, lag_days: i64) -> bool {
    // AI の変更の無いセッションは VCS を呼ばずに決まるので、照合し直す
    if set.hunks.is_empty() || key != prev_key || prev.computed_on != Some(ComputedOn::Local) {
        return false;
    }
    // 比べる日時を、前の照合のときにも今にも過ぎている(前の照合で「決まった日数がまだ経っていない」でなかった)
    let Some(end) = to_ms(set.context.end.as_deref()) else { return false };
    let fixed = end + lag_days * DAY_MS;
    if fixed > prev_ms || fixed > now_ms {
        return false;
    }
    if prev.evaluated.as_ref().is_some_and(|e| e.mode != EvalMode::Fixed) {
        return false;
    }
    // 後で変わりうる照合不可の理由を含まない(理由の無い照合不可も含まない)
    if prev.hunks.iter().any(|h| h.status == RetentionStatus::Unattributable && !h.reason.is_some_and(|r| r.is_settled())) {
        return false;
    }
    // 照合に使ったフォルダがまだある(リポジトリを消した・移したときは照合し直して、照合不可にする)。
    // 作業フォルダは measure_one と同じ決め方(gitRoot、無ければ cwd)
    let dir = set.context.git_root.as_deref().or(set.context.cwd.as_deref()).filter(|d| !d.is_empty());
    if dir.is_some_and(|d| !Path::new(d).is_dir()) || prev.repos.iter().any(|r| !Path::new(&r.root).is_dir()) {
        return false;
    }
    true
}

#[cfg(test)]
mod tests;
