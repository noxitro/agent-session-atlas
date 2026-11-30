//! 「推定人手工数 ÷ AI の実働」の比と時間の書き方(packages/report/src/lib/effort-ratio.ts の書き方の部分の移植)。
//! 詳細ページの対比の棒と 1 セッションの比が、概況と同じ丸め・同じ形で出るようにする。
//! 比の下限と母集団(集計の ratio_base)は画面(TS)が決めるので、ここには書き方だけを置く。
//! TS と同じ値になることは npm run parity:fixture(format-ratio)で確かめる。

use crate::format::{dec_n, duration, percent};
use atlas_core::js;

const H: f64 = 3_600_000.0;

/// 数と単位の間の、改行しない空白(「約 20 倍」が「約 20 / 倍」と割れないように)
pub const NB: &str = "\u{a0}";

/// これより小さい比は「0.1 倍未満」と書く(小数 1 桁に丸めると 0 になり、「約 0 倍」と読めてしまうため)
const RATIO_FLOOR: f64 = 0.1;

/// 比の数(10 以上は整数、10 未満は小数 1 桁。推定に幅があるので細かい桁は出さない)
fn ratio_num(r: f64) -> String {
    dec_n(if r >= 10.0 { js::round(r) } else { js::round(r * 10.0) / 10.0 })
}

/// 申告どうしの比の書き方: 「3 倍」「5.5 倍」(丸めは ratio_text と同じ。LLM の推定の比ではないので「約」を付けない)。0.1 未満は「0.1 倍未満」。None は「—」
/// (lib/effort-ratio.ts の plainRatioText と同じ。parity の format-ratio で確かめる)
pub fn plain_ratio_text(r: Option<f64>) -> String {
    match r {
        None => "—".into(),
        Some(r) if r < RATIO_FLOOR => format!("0.1{NB}倍未満"),
        Some(r) => format!("{}{NB}倍", ratio_num(r)),
    }
}

/// 「約 20 倍」「約 5.5 倍」の形(推定の比なので「約」を付ける)。0.1 未満は「0.1 倍未満」。None は「—」
pub fn ratio_text(r: Option<f64>) -> String {
    match r {
        None => "—".into(),
        Some(r) if r < RATIO_FLOOR => format!("0.1{NB}倍未満"),
        Some(r) => format!("約{NB}{}{NB}倍", ratio_num(r)),
    }
}

/// 「幅 約 10〜30 倍」の形(丸めは ratio_text と同じ。0.1 未満の端は「0.1 倍未満」)。None は空
pub fn ratio_range_text(r: Option<(f64, f64)>) -> String {
    match r {
        None => String::new(),
        Some((_, high)) if high < RATIO_FLOOR => format!("幅{NB}0.1{NB}倍未満"),
        Some((low, high)) if low < RATIO_FLOOR => format!("幅{NB}0.1{NB}倍未満〜約{NB}{}{NB}倍", ratio_num(high)),
        Some((low, high)) => format!("幅{NB}約{NB}{}〜{}{NB}倍", ratio_num(low), ratio_num(high)),
    }
}

/// 時間の書き方が「n 時間」に切り替わる境目(時間)。これより短い時間は分・秒で書く(TS の HOURS_TEXT_FLOOR と同じ値。parity で確かめる)
pub const HOURS_TEXT_FLOOR: f64 = 1.0;

/// 1 時間以上として「n 時間」で書くか。境目は丸めた後の値で決める(duration で 60 分に丸まる値は「1時間」になるので、
/// 「1時間(1 時間)」と二重に書かないよう、時間の書き方にそろえる)。比の分母が短いときの注意の境目もこれ(short_active)
fn as_hours(h: f64) -> bool {
    h >= HOURS_TEXT_FLOOR || js::round(js::round(h * 3600.0) / 60.0) >= HOURS_TEXT_FLOOR * 60.0
}

/// 比の注意(比の分母の AI の実働が 1 時間に届かないとき。比そのものは消さない。TS の SHORT_ACTIVE_TEXT と同じ言葉)
pub const SHORT_ACTIVE_TEXT: &str = "AI の実働が短く、比は数十秒の違いで大きく動きます";

/// 主役の組の言葉(画面の lib/task-effect.ts の EFFECT_TIME_LABELS・EFFECT_RATIO_LABEL_QUALIFIED・EFFECT_REPORTED_RATIO_LABEL・EFFECT_ESTIMATE_NOTE と同じ。parity で比べる)。
/// 時間の組の項目名は 申告の人手・LLM の推定の人手・申告の実稼働・記録の AI の実働 の順
pub const EFFECT_TIME_LABELS: [&str; 4] = ["人手でやった場合(申告)", "人手でやった場合(LLM の推定)", "AI を使って終えるまで(申告)", "AI が動いた時間(記録)"];
pub const EFFECT_RATIO_LABEL_QUALIFIED: &str = "推定人手工数(LLM の推定)÷ AI の実働(記録)";
pub const EFFECT_REPORTED_RATIO_LABEL: &str = "推定人手工数(申告)÷ 実稼働時間(申告)";
pub const EFFECT_ESTIMATE_NOTE: &str = "LLM の推定で、削減量ではなく目安です";

/// 比の分母の AI の実働(時間)が短く、比に注意を添えるか(時間の書き方が分・秒になる値。TS の shortActive と同じ判定)
pub fn short_active(h: f64) -> bool {
    !as_hours(h)
}

fn hours_num(h: f64) -> String {
    let a = h.abs();
    dec_n(if a >= 100.0 { js::round(h) } else if a >= 1.0 { js::round(h * 10.0) / 10.0 } else { js::round(h * 100.0) / 100.0 })
}

/// 時間の値の表示。1 時間以上は「n 時間」(100 時間以上は整数、それより小さいものは小数 1 桁)、1 時間未満は表や指標と同じ分・秒の書き方(duration)
pub fn hours_text(h: f64) -> String {
    if !as_hours(h) {
        return duration(Some(h * H), "—");
    }
    format!("{} 時間", hours_num(h))
}

/// 同じ物差しで並べる棒の値。1 時間未満の値は、並べた相手に 1 時間以上の値があれば、時間の単位を括弧で添える(「9分(0.16 時間)」)。
/// 丸めて 0 時間になるごく短い値には添えない
pub fn hours_pair_text(h: f64, peers: &[f64]) -> String {
    let t = hours_text(h);
    if as_hours(h) || !peers.iter().any(|p| as_hours(*p)) {
        return t;
    }
    let n = js::round(h * 100.0) / 100.0;
    if n > 0.0 { format!("{t}({} 時間)", dec_n(n)) } else { t }
}

/// 推定の幅「100〜300 時間」(丸めは hours_text の 1 時間以上と同じ)
pub fn hours_range_text(low: f64, high: f64) -> String {
    format!("{}〜{} 時間", hours_num(low), hours_num(high))
}

/// 全体のうちの一部の時間「37.1 / 106.8 時間(35%)」。1 時間以上は小数 1 桁(指標の実働時間の activeTotal と同じ桁。全体の値を指標と同じ数で読めるように)。
/// 全体が 1 時間未満なら、それぞれを hours_text で
pub fn hours_share_text(part: f64, whole: f64) -> String {
    let p = percent(part, whole);
    let num = |h: f64| dec_n(if h.abs() >= 1.0 { js::round(h * 10.0) / 10.0 } else { js::round(h * 100.0) / 100.0 });
    if as_hours(whole) { format!("{} / {} 時間({p})", num(part), num(whole)) } else { format!("{} / {}({p})", hours_text(part), hours_text(whole)) }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// packages/report/test/effort-ratio.test.ts の「表示の丸め」と同じ値
    #[test]
    fn same_text_as_ts() {
        assert_eq!(ratio_text(Some(9.149)), format!("約{NB}9.1{NB}倍"));
        assert_eq!(ratio_text(Some(26.12)), format!("約{NB}26{NB}倍"));
        assert_eq!(ratio_text(Some(0.04)), format!("0.1{NB}倍未満"));
        assert_eq!(ratio_text(Some(0.1)), format!("約{NB}0.1{NB}倍"));
        assert_eq!(ratio_text(None), "—");
        assert_eq!(ratio_range_text(Some((16.0, 47.4))), format!("幅{NB}約{NB}16〜47{NB}倍"));
        assert_eq!(ratio_range_text(Some((0.01, 0.04))), format!("幅{NB}0.1{NB}倍未満"));
        assert_eq!(ratio_range_text(Some((0.05, 2.0))), format!("幅{NB}0.1{NB}倍未満〜約{NB}2{NB}倍"));
        assert_eq!(hours_text(1000.4), "1,000 時間");
        assert_eq!(hours_text(30.1), "30.1 時間");
        assert_eq!(hours_text(0.15), "9分");
        assert_eq!(hours_text(0.002), "7秒");
        // 丸めると 60 分になる値は時間の書き方(「1時間(1 時間)」と書かない)
        assert_eq!(hours_text(0.9999), "1 時間");
        assert_eq!(hours_pair_text(0.9999, &[40.0]), "1 時間");
        assert_eq!(hours_pair_text(0.99, &[40.0]), "59分(0.99 時間)");
        assert_eq!(hours_pair_text(0.02, &[1.0]), "1分(0.02 時間)");
        assert_eq!(hours_pair_text(0.002, &[40.0]), "7秒");
        assert_eq!(hours_pair_text(0.15, &[0.5]), "9分");
        assert_eq!(hours_range_text(100.2, 300.4), "100〜300 時間");
        assert_eq!(hours_share_text(37.1, 106.8), "37.1 / 106.8 時間(35%)");
        assert_eq!(hours_share_text(0.1, 0.5), "6分 / 30分(20%)");
        // 比の分母が短いときの注意: 時間の書き方が分・秒になる値(丸めて 60 分になる値は「1 時間」なので注意しない)
        assert_eq!(HOURS_TEXT_FLOOR, 1.0);
        for (m, short) in [(0.5, true), (30.0, true), (59.4, true), (59.6, false), (60.0, false), (125.0, false)] {
            assert_eq!(short_active(m / 60.0), short, "{m} 分");
            assert_eq!(short_active(m / 60.0), !hours_text(m / 60.0).ends_with("時間"), "{m} 分");
        }
        assert_eq!(SHORT_ACTIVE_TEXT, "AI の実働が短く、比は数十秒の違いで大きく動きます");
    }
}
