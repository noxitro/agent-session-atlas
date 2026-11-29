//! LLM の判定(工数と依頼ごとの採用)の版と基準。束を作る(atlas-judge)・画面の件数(atlas-cli の serve)・レポートの印
//! (atlas-report)が、同じ決め方で「判定し直すか」を決める。
//!
//! - 版(RUBRIC_VERSION): 判定の指示(評価軸)の版。工数と依頼ごとで共通の 1 つの数。
//! - 基準(JudgeBasis): 束を作ったときのセッションの状態(最後の活動の時刻と依頼の数、パケットに入れた依頼の数)。
//!   後の集計でセッションがこれより進んでいたら「判定の後に続いた」。
//!
//! 版と基準は、取り込むときに束の manifest.json から各項目に付ける(LLM の返答からは取らない)。
//! 前の版の atlas が取り込んだ判定には無く、「版の記録なし」として数える(自動では判定し直さない)。

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// 判定の指示(評価軸)の版。**判定し直しが要る変更のときだけ上げる**(言い回しの直しや、返答の形を変えない説明の足し算では上げない)。
/// 上げると、前の版で判定したセッションが、次の「未判定で作る」(bundle --unjudged)に「版が古い」として入る。
/// 1: 工数と依頼ごとの採用を 1 つの判定にまとめたときの評価軸(2026-11-30。それまでの評価軸と同じ中身)
pub const RUBRIC_VERSION: i64 = 1;

/// 束を作ったときのセッションの状態(判定の後にセッションが続いたかを決める)
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JudgeBasis {
    /// セッションの最後の活動(sessions.json の updatedAt)。記録が無ければ無い
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
    /// セッションの依頼の数(sessions.json の turns)
    pub turns: i64,
    /// パケットに材料を入れた依頼の数(先頭から。依頼ごとの判定を返すはずの依頼の数)
    pub bundled_turns: i64,
}

/// 保存した項目の rubricVersion を読む(1 以上の整数でなければ None)
pub fn parse_rubric_version(v: Option<&Value>) -> Option<i64> {
    let x = v?.as_f64()?;
    (x.is_finite() && x.fract() == 0.0 && x >= 1.0).then_some(x as i64)
}

/// 保存した項目の basis を読む(形が合わなければ None。版の記録なしとして扱う)
pub fn parse_basis(v: Option<&Value>) -> Option<JudgeBasis> {
    let o = v?.as_object()?;
    let int = |k: &str| o.get(k).and_then(Value::as_f64).filter(|x| x.is_finite() && x.fract() == 0.0 && *x >= 0.0).map(|x| x as i64);
    Some(JudgeBasis { updated_at: o.get("updatedAt").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string), turns: int("turns")?, bundled_turns: int("bundledTurns")? })
}

/// 保存した 1 項目(工数か依頼 1 件)の版と基準
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct JudgeMark {
    pub version: Option<i64>,
    pub basis: Option<JudgeBasis>,
}

impl JudgeMark {
    /// 項目の JSON(judgments.json・turn-judgments.json の items[])から読む
    pub fn of(item: &Value) -> JudgeMark {
        JudgeMark { version: parse_rubric_version(item.get("rubricVersion")), basis: parse_basis(item.get("basis")) }
    }
}

/// 今の集計でのセッションの状態
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SessionNow<'a> {
    pub updated_at: Option<&'a str>,
    /// sessions.json の turns
    pub turns: i64,
    /// 依頼ごとの記録がある依頼の数(analysis.turnStats の数。先頭 200 依頼まで)
    pub main_turns: usize,
}

/// 基準より後にセッションが続いたか(依頼が増えた、または最後の活動が後)。時刻が片方でも読めなければ、時刻では決めない
pub fn continued(b: &JudgeBasis, now: &SessionNow<'_>) -> bool {
    if now.turns > b.turns {
        return true;
    }
    let ms = |s: Option<&str>| s.and_then(crate::jsdate::parse_ms);
    matches!((ms(now.updated_at), ms(b.updated_at.as_deref())), (Some(n), Some(o)) if n > o)
}

/// 次の束に入れるか(と、その理由)
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Need {
    /// 工数か、依頼ごとの判定を待つ依頼のどれかが未判定(入れる)
    Unjudged,
    /// 判定の版が今より古い(入れる)
    Stale,
    /// 判定の後にセッションが続いた(入れる)
    Continued,
    /// 判定はあるが、版か基準の記録が無い(前の版の atlas で取り込んだ。費用を抑えるため自動では入れない)
    NoVersion,
    /// 今の版で、セッションも続いていない(入れない)
    Current,
}

impl Need {
    /// 次の「未判定で作る」(bundle --unjudged)に入れるか
    pub fn included(self) -> bool {
        matches!(self, Need::Unjudged | Need::Stale | Need::Continued)
    }
    pub fn key(self) -> &'static str {
        match self {
            Need::Unjudged => "unjudged",
            Need::Stale => "stale",
            Need::Continued => "continued",
            Need::NoVersion => "noVersion",
            Need::Current => "current",
        }
    }
}

/// 依頼ごとの判定を待つ依頼の数: 今の版の基準があればパケットに入れた数(ログに本文が無くて入れられなかった依頼を、毎回入れ直さない)、
/// 無ければ依頼ごとの記録がある依頼の数
fn expected_turns(now: &SessionNow<'_>, effort: Option<&JudgeMark>) -> usize {
    match effort.and_then(|e| e.basis.as_ref()) {
        Some(b) => (b.bundled_turns.max(0) as usize).min(now.main_turns),
        None => now.main_turns,
    }
}

/// セッションの判定が、次の束に入るか。effort は工数の項目、turn は依頼番号(1 から)の項目
pub fn need_of(now: &SessionNow<'_>, effort: Option<&JudgeMark>, turn: &dyn Fn(usize) -> Option<JudgeMark>) -> Need {
    let Some(e) = effort else { return Need::Unjudged };
    let n = expected_turns(now, Some(e));
    let turns: Vec<Option<JudgeMark>> = (1..=n).map(turn).collect();
    if turns.iter().any(Option::is_none) {
        return Need::Unjudged;
    }
    let marks: Vec<&JudgeMark> = std::iter::once(e).chain(turns.iter().flatten()).collect();
    if marks.iter().any(|m| m.version.is_some_and(|v| v < RUBRIC_VERSION)) {
        return Need::Stale;
    }
    if marks.iter().any(|m| m.basis.as_ref().is_some_and(|b| continued(b, now))) {
        return Need::Continued;
    }
    if marks.iter().any(|m| m.version.is_none() || m.basis.is_none()) {
        return Need::NoVersion;
    }
    Need::Current
}

/// レポートに出す、セッションの LLM の判定の状態(工数と依頼ごとをまとめたもの)
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum JudgeStateKind {
    /// 工数も、依頼ごとの判定を待つ依頼もすべて判定済み
    Done,
    /// 一部だけ判定済み
    Partial,
    /// まだ何も判定していない
    None,
    /// 判定の版が古いか、判定の後にセッションが続いた
    Old,
}

/// 判定の版の区分(信じてよいかの表)
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VersionKind {
    Current,
    Old,
    /// 版の記録なし(前の版の atlas で取り込んだ判定)
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JudgeState {
    pub state: JudgeStateKind,
    /// 判定が 1 つも無ければ無い
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<VersionKind>,
    /// 判定の後にセッションが続いたか
    pub continued: bool,
}

/// セッションの判定の状態。effort は工数の項目、turn は依頼番号(1 から)の項目
pub fn judge_state(now: &SessionNow<'_>, effort: Option<&JudgeMark>, turn: &dyn Fn(usize) -> Option<JudgeMark>) -> JudgeState {
    let n = expected_turns(now, effort);
    let turns: Vec<Option<JudgeMark>> = (1..=now.main_turns).map(turn).collect();
    let marks: Vec<&JudgeMark> = effort.into_iter().chain(turns.iter().flatten()).collect();
    if marks.is_empty() {
        return JudgeState { state: JudgeStateKind::None, version: None, continued: false };
    }
    let old = marks.iter().any(|m| m.version.is_some_and(|v| v < RUBRIC_VERSION));
    let continued = marks.iter().any(|m| m.basis.as_ref().is_some_and(|b| continued(b, now)));
    let version = if old {
        VersionKind::Old
    } else if marks.iter().any(|m| m.version.is_none()) {
        VersionKind::None
    } else {
        VersionKind::Current
    };
    let complete = effort.is_some() && turns.iter().take(n).all(Option::is_some);
    let state = if old || continued {
        JudgeStateKind::Old
    } else if complete {
        JudgeStateKind::Done
    } else {
        JudgeStateKind::Partial
    };
    JudgeState { state, version: Some(version), continued }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn mark(v: Option<i64>, turns: i64, bundled: i64, at: &str) -> JudgeMark {
        JudgeMark { version: v, basis: Some(JudgeBasis { updated_at: Some(at.into()), turns, bundled_turns: bundled }) }
    }

    #[test]
    fn parses_marks_leniently() {
        let m = JudgeMark::of(&json!({ "rubricVersion": 1, "basis": { "updatedAt": "2026-11-01T00:00:00Z", "turns": 3, "bundledTurns": 2 } }));
        assert_eq!(m, mark(Some(1), 3, 2, "2026-11-01T00:00:00Z"));
        assert_eq!(JudgeMark::of(&json!({ "rubricVersion": 0.5, "basis": { "turns": 1 } })), JudgeMark::default());
        assert_eq!(JudgeMark::of(&json!({})), JudgeMark::default());
    }

    #[test]
    fn decides_what_to_judge_again() {
        let at = "2026-11-01T00:00:00Z";
        let now = SessionNow { updated_at: Some(at), turns: 2, main_turns: 2 };
        let cur = mark(Some(RUBRIC_VERSION), 2, 2, at);
        let all = |m: JudgeMark| move |_t: usize| Some(m.clone());
        assert_eq!(need_of(&now, None, &all(cur.clone())), Need::Unjudged);
        assert_eq!(need_of(&now, Some(&cur), &|t| (t == 1).then(|| cur.clone())), Need::Unjudged);
        assert_eq!(need_of(&now, Some(&cur), &all(cur.clone())), Need::Current);
        // 版が古い・判定の後に続いた(依頼が増えた・最後の活動が後)
        let old = mark(Some(RUBRIC_VERSION - 1), 2, 2, at);
        assert_eq!(need_of(&now, Some(&old), &all(cur.clone())), Need::Stale);
        assert_eq!(need_of(&SessionNow { turns: 3, main_turns: 2, ..now }, Some(&cur), &all(cur.clone())), Need::Continued);
        assert_eq!(need_of(&SessionNow { updated_at: Some("2026-11-02T00:00:00Z"), ..now }, Some(&cur), &all(cur.clone())), Need::Continued);
        // 版の記録が無い前からの判定は入れない
        assert_eq!(need_of(&now, Some(&JudgeMark::default()), &all(JudgeMark::default())), Need::NoVersion);
        assert!(!Need::NoVersion.included() && Need::Continued.included());
        // パケットに入れられなかった依頼(本文が無いなど)は、毎回入れ直さない
        let none_bundled = mark(Some(RUBRIC_VERSION), 2, 0, at);
        assert_eq!(need_of(&now, Some(&none_bundled), &|_| None), Need::Current);
        // レポートの状態
        assert_eq!(judge_state(&now, None, &|_| None).state, JudgeStateKind::None);
        assert_eq!(judge_state(&now, Some(&cur), &all(cur.clone())), JudgeState { state: JudgeStateKind::Done, version: Some(VersionKind::Current), continued: false });
        assert_eq!(judge_state(&now, Some(&cur), &|_| None).state, JudgeStateKind::Partial);
        assert_eq!(judge_state(&now, None, &all(cur.clone())).state, JudgeStateKind::Partial);
        assert_eq!(judge_state(&now, Some(&old), &all(cur.clone())), JudgeState { state: JudgeStateKind::Old, version: Some(VersionKind::Old), continued: false });
        let legacy = JudgeMark::default();
        assert_eq!(judge_state(&now, Some(&legacy), &all(legacy.clone())), JudgeState { state: JudgeStateKind::Done, version: Some(VersionKind::None), continued: false });
        let more = SessionNow { turns: 5, ..now };
        assert_eq!(judge_state(&more, Some(&cur), &all(cur.clone())), JudgeState { state: JudgeStateKind::Old, version: Some(VersionKind::Current), continued: true });
    }
}
