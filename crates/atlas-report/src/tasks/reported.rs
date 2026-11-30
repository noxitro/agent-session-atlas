//! 管理ツールの XML にある、作業者の申告の時間(設定の tasks.actualHours・tasks.estimateHours。どちらも任意)。
//! - 実稼働時間(申告): AI を使ってそのタスクを終えるまでに、実際にかかった時間
//! - 推定人手工数(申告): AI を使わずに人がやった場合の見込み
//!
//! どちらも作業者の入力で、ログから数えた記録でも、LLM の推定でもない。画面では「申告」と明記し、記録や LLM の推定と 1 つの点数に混ぜない。
//! 比と浮いた時間は申告どうしだけで出す(推定人手工数(申告)÷ 実稼働時間(申告)と、その差)。
//! 合計の比は、2 つの申告がそろった完了タスクが、概況の「効いているか」をタスク単位で出す下限(metrics::RATIO_MIN_TASKS)に届くときだけ出す。

use serde::Serialize;
use std::sync::LazyLock;

/// 読む時間の上限(これより大きい値は書き間違いとして読まない。合計が桁あふれしないように)
pub const HOURS_MAX: f64 = 100_000.0;

/// 申告の時間の値を読んだ結果
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum HoursValue {
    /// 値が無い(空・空白だけ)
    Empty,
    Hours(f64),
    /// 読めない値(書き方の違うもの・負の値・上限を超えるもの)
    Unreadable,
}

impl HoursValue {
    pub fn hours(self) -> Option<f64> {
        match self {
            HoursValue::Hours(h) => Some(h),
            _ => None,
        }
    }
}

/// 読める書き方の説明(注意の文と README で同じ言葉)
pub const READABLE_HOURS: &str = "読める書き方: 1.5 などの数(時間)、1:30(時:分)、90m・90分・1.5h・1.5時間・1h30m・1時間30分、ISO 8601 の期間(PT1H30M)。負の値と、日(D)を含む期間は読みません";

static SPLIT_NUM: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"[\d.]\s+[\d.]").unwrap());
static NUM: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^(?:\d+(?:\.\d+)?|\.\d+)$").unwrap());
static CLOCK: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^(\d+):([0-5]\d)(?::([0-5]\d))?$").unwrap());
static UNITS: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"^(?:(\d+(?:\.\d+)?|\.\d+)(?:h|hr|hrs|hour|hours|時間))?(?:(\d+(?:\.\d+)?|\.\d+)(?:m|min|mins|minute|minutes|分))?$").unwrap()
});
static ISO: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"^pt(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m)?(?:(\d+(?:\.\d+)?)s)?$").unwrap());

/// 申告の時間を読む(時間の数にする)。読む書き方:
/// - 数(時間。小数可): `1.5`
/// - 時:分(:秒): `1:30`・`1:30:00`
/// - 単位つき: `90m`・`90min`・`90分`・`1.5h`・`1.5時間`・`1h30m`・`1時間30分`(時間の後に分。大文字と小文字・全角と半角は問わない。
///   単位の前後の空白は読むが、数どうしの間の空白(`1 30`)は読めない値にする)
/// - ISO 8601 の期間(時・分・秒だけ): `PT1H30M`。日(D)を含む期間は、1 日を何時間とみるかが決まらないので読まない
///
/// 空は Empty、読めない値・負の値・上限(HOURS_MAX)を超える値は Unreadable
pub fn parse_hours(s: &str) -> HoursValue {
    use unicode_normalization::UnicodeNormalization;
    let nfkc: String = s.nfkc().collect();
    if nfkc.trim().is_empty() {
        return HoursValue::Empty;
    }
    // 数どうしの間の空白は読まない(「1 30」を 130 時間、「1.5 2」を 1.52 時間と読まないように)。単位の前後の空白は読む
    if SPLIT_NUM.is_match(&nfkc) {
        return HoursValue::Unreadable;
    }
    let norm: String = nfkc.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_lowercase();
    match hours_of(&norm) {
        Some(h) if h.is_finite() && (0.0..=HOURS_MAX).contains(&h) => HoursValue::Hours(h),
        _ => HoursValue::Unreadable,
    }
}

/// 空白を除いて小文字にした値から、時間の数(書き方に当たらなければ None)
fn hours_of(norm: &str) -> Option<f64> {
    let n = |x: Option<regex::Match<'_>>| x.map_or(Some(0.0), |m| m.as_str().parse::<f64>().ok());
    if NUM.is_match(norm) {
        return norm.parse::<f64>().ok();
    }
    // 時・分・秒を時間に(時:分・ISO 8601 の期間・単位つきで同じ)
    let hms = |c: &regex::Captures<'_>| Some(n(c.get(1))? + n(c.get(2))? / 60.0 + n(c.get(3))? / 3600.0);
    if let Some(c) = CLOCK.captures(norm) {
        return hms(&c);
    }
    if let Some(c) = ISO.captures(norm).filter(|c| c.get(1).is_some() || c.get(2).is_some() || c.get(3).is_some()) {
        return hms(&c);
    }
    UNITS.captures(norm).filter(|c| c.get(1).is_some() || c.get(2).is_some()).and_then(|c| hms(&c))
}

/// タスク 1 件の申告の時間と、申告どうしの比・差(タスクの表と詳細ページ)
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskReported {
    /// 推定人手工数(申告。時間)。無ければ null
    pub estimate_hours: Option<f64>,
    /// 実稼働時間(申告。時間)。無ければ null
    pub actual_hours: Option<f64>,
    /// 推定人手工数(申告)÷ 実稼働時間(申告)。両方あり、実稼働時間が 0 でないときだけ
    pub ratio: Option<f64>,
    /// 浮いた時間(申告)= 推定人手工数(申告)− 実稼働時間(申告)。両方あるときだけ(負なら、実稼働時間の方が長い)
    pub saved_hours: Option<f64>,
}

impl TaskReported {
    pub fn of(estimate: Option<f64>, actual: Option<f64>) -> TaskReported {
        let both = estimate.zip(actual);
        TaskReported { estimate_hours: estimate, actual_hours: actual, ratio: both.filter(|(_, a)| *a > 0.0).map(|(e, a)| e / a), saved_hours: both.map(|(e, a)| e - a) }
    }
}

/// 合計の比を出さない理由
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ReportedWhy {
    /// 2 つの申告がそろった完了タスクが無い
    None,
    /// そのタスクが下限(min)に届かない
    Few,
    /// 実稼働時間(申告)の合計が 0
    ZeroActual,
}

/// 申告の時間の合計(タスクの節の summary.reported)。
/// 比べるのは、セッションが紐づいた完了タスクのうち、2 つの申告がそろったものだけ(片方だけのタスクは比べず、数だけを出す)
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportedSummary {
    /// セッションが紐づいたタスクのうち、推定人手工数(申告)があるもの・実稼働時間(申告)があるもの
    pub with_estimate: usize,
    pub with_actual: usize,
    /// 比べるタスク(完了していて、セッションが紐づき、2 つの申告がそろったもの)の数と、その合計
    pub tasks: usize,
    pub estimate_hours: f64,
    pub actual_hours: f64,
    /// 浮いた時間(申告)の合計 = estimate_hours − actual_hours
    pub saved_hours: f64,
    /// 推定人手工数(申告)の合計 ÷ 実稼働時間(申告)の合計。tasks が min に届かないときと、実稼働時間の合計が 0 のときは null
    pub ratio: Option<f64>,
    pub ratio_why: Option<ReportedWhy>,
    /// 合計の比を出す、比べるタスクの数の下限(metrics::RATIO_MIN_TASKS)
    pub min: usize,
    /// 推定人手工数を、申告と LLM の推定の両方で出せる完了タスク(推定人手工数(申告)があり、紐づいたセッションがすべて判定済みで、
    /// 確信度の低い推定が無いもの)の数と、同じタスクでのそれぞれの合計。差を 1 つの点数にせず、並べるだけ
    pub pair_tasks: usize,
    pub pair_reported_hours: f64,
    pub pair_llm_hours: f64,
}

impl ReportedSummary {
    pub fn new(min: usize) -> ReportedSummary {
        ReportedSummary { min, ..Default::default() }
    }

    /// タスク 1 件を足す(セッションが紐づいたタスクだけを渡す)。llm は、そのタスクの LLM の推定人手工数を、申告と並べられるとき(紐づいたセッションが
    /// すべて判定済みで、確信度の低い推定が無い)だけ
    pub fn add(&mut self, done: bool, r: &TaskReported, llm: Option<f64>) {
        self.with_estimate += usize::from(r.estimate_hours.is_some());
        self.with_actual += usize::from(r.actual_hours.is_some());
        if !done {
            return;
        }
        if let (Some(e), Some(a)) = (r.estimate_hours, r.actual_hours) {
            self.tasks += 1;
            self.estimate_hours += e;
            self.actual_hours += a;
        }
        if let (Some(e), Some(l)) = (r.estimate_hours, llm) {
            self.pair_tasks += 1;
            self.pair_reported_hours += e;
            self.pair_llm_hours += l;
        }
    }

    /// 足し終えたら、比と差を決める
    pub fn finish(&mut self) {
        self.saved_hours = self.estimate_hours - self.actual_hours;
        self.ratio_why = if self.tasks == 0 {
            Some(ReportedWhy::None)
        } else if self.tasks < self.min {
            Some(ReportedWhy::Few)
        } else if !(self.actual_hours > 0.0) {
            Some(ReportedWhy::ZeroActual)
        } else {
            None
        };
        self.ratio = self.ratio_why.is_none().then(|| self.estimate_hours / self.actual_hours);
    }
}

/// 浮いた時間(申告)の書き方(lib/tasks.ts の savedHoursText と同じ): 0 以上は時間の書き方のまま、負は「−n 時間(実稼働の方が長い)」
pub fn saved_hours_text(h: f64) -> String {
    if h < 0.0 { format!("−{}(実稼働の方が長い)", crate::effort_ratio::hours_text(-h)) } else { crate::effort_ratio::hours_text(h) }
}

/// 合計の比を出さない理由の 1 文(「。」なし。lib/tasks.ts の reportedWhyText と同じ)。出すときは空
pub fn reported_why_text(s: &ReportedSummary) -> String {
    let n = |x: usize| crate::format::int_n(x as f64);
    match s.ratio_why {
        None => String::new(),
        Some(ReportedWhy::None) => "推定人手工数と実稼働時間の申告がそろった完了タスクがありません".into(),
        Some(ReportedWhy::Few) => format!("申告がそろった完了タスクが {} 件で、下限 {} 件に届きません", n(s.tasks), n(s.min)),
        Some(ReportedWhy::ZeroActual) => "実稼働時間(申告)の合計が 0 です".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(s: &str) -> Option<f64> {
        parse_hours(s).hours()
    }

    #[test]
    fn readable_forms() {
        assert_eq!(h("1.5"), Some(1.5));
        assert_eq!(h(" 2 "), Some(2.0));
        assert_eq!(h(".5"), Some(0.5));
        assert_eq!(h("0"), Some(0.0));
        assert_eq!(h("1:30"), Some(1.5));
        assert_eq!(h("0:45"), Some(0.75));
        assert_eq!(h("1:30:36"), Some(1.51));
        assert_eq!(h("90m"), Some(1.5));
        assert_eq!(h("90 min"), Some(1.5));
        assert_eq!(h("90分"), Some(1.5));
        assert_eq!(h("1.5h"), Some(1.5));
        assert_eq!(h("1.5 H"), Some(1.5));
        assert_eq!(h("1.5時間"), Some(1.5));
        assert_eq!(h("1h30m"), Some(1.5));
        assert_eq!(h("1時間30分"), Some(1.5));
        assert_eq!(h("1 時間 30 分"), Some(1.5));
        assert_eq!(h("1h 30m"), Some(1.5));
        assert_eq!(h("PT1H30M"), Some(1.5));
        assert_eq!(h("pt45m"), Some(0.75));
        assert_eq!(h("PT90M"), Some(1.5));
        assert_eq!(h("PT1H30M36S"), Some(1.51));
        // 全角の数字と記号
        assert_eq!(h("１．５時間"), Some(1.5));
        assert_eq!(h("１：３０"), Some(1.5));
    }

    #[test]
    fn empty_and_unreadable() {
        assert_eq!(parse_hours(""), HoursValue::Empty);
        assert_eq!(parse_hours("  \n "), HoursValue::Empty);
        for bad in ["1 30", "1.5 2", "1 .5", "1: 30h 2", "-1", "-0.5h", "abc", "1:75", "1,5", "P1D", "P1DT2H", "PT", "1h2h", "30m1h", "h", "1.2.3", "1e3", "200000"] {
            assert_eq!(parse_hours(bad), HoursValue::Unreadable, "{bad}");
        }
    }

    #[test]
    fn task_ratio_and_saved() {
        let r = TaskReported::of(Some(6.0), Some(2.0));
        assert_eq!((r.ratio, r.saved_hours), (Some(3.0), Some(4.0)));
        // 実稼働の方が長いと、浮いた時間は負
        assert_eq!(TaskReported::of(Some(1.0), Some(2.0)).saved_hours, Some(-1.0));
        // 片方だけなら比も差も無い。実稼働 0 なら比は無い(差は出す)
        assert_eq!(TaskReported::of(Some(1.0), None), TaskReported { estimate_hours: Some(1.0), ..Default::default() });
        let z = TaskReported::of(Some(1.0), Some(0.0));
        assert_eq!((z.ratio, z.saved_hours), (None, Some(1.0)));
        let j = serde_json::to_value(TaskReported::of(None, Some(2.0))).unwrap();
        assert_eq!(j, serde_json::json!({ "estimateHours": null, "actualHours": 2.0, "ratio": null, "savedHours": null }));
    }

    #[test]
    fn summary_compares_only_done_tasks_with_both_values() {
        let mut s = ReportedSummary::new(2);
        s.add(true, &TaskReported::of(Some(6.0), Some(2.0)), Some(5.0));
        // 片方だけ・未完了は比べない(数には入れる)
        s.add(true, &TaskReported::of(Some(3.0), None), None);
        s.add(false, &TaskReported::of(Some(9.0), Some(1.0)), Some(9.0));
        s.finish();
        assert_eq!((s.with_estimate, s.with_actual, s.tasks), (3, 2, 1));
        assert_eq!((s.ratio, s.ratio_why), (None, Some(ReportedWhy::Few)));
        assert_eq!((s.estimate_hours, s.actual_hours, s.saved_hours), (6.0, 2.0, 4.0));
        assert_eq!((s.pair_tasks, s.pair_reported_hours, s.pair_llm_hours), (1, 6.0, 5.0));
        s.add(true, &TaskReported::of(Some(2.0), Some(2.0)), None);
        s.finish();
        assert_eq!((s.tasks, s.ratio, s.ratio_why), (2, Some(2.0), None));
        let mut z = ReportedSummary::new(1);
        z.add(true, &TaskReported::of(Some(1.0), Some(0.0)), None);
        z.finish();
        assert_eq!((z.ratio, z.ratio_why), (None, Some(ReportedWhy::ZeroActual)));
        let mut n = ReportedSummary::new(1);
        n.finish();
        assert_eq!(n.ratio_why, Some(ReportedWhy::None));
    }
}
