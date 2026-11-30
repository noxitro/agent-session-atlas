//! タスクの詳細ページ(out/tasks/<名前>.html。名前は tasks::page::page_names)。セッションの詳細ページ(detail.rs)と同じ仕組みと見た目の静的 HTML。
//! 値はタスクの節(tasks::view::TasksView)の行のまま出す(atlas.html のタスクのタブの表と同じ値。数え直さない)。
//! 流れの節だけは、紐づいたセッションの依頼ごとの記録(規則の工程と詰まり)と依頼ごとの判定(LLM の推定)から描く。
//!
//! 上長が個人の評価に使わないよう、人の名前は出さない(タスクの表の人数の列と同じく、数だけ)。
//! LLM の判定(採用・直し・合わなかった点)と AI の変更の残存(VCS の記録)は、別々の欄と列に置き、1 つの点数にしない。

use crate::effort_ratio::{hours_range_text, hours_text, ratio_text, SHORT_ACTIVE_TEXT};
use crate::filter::encode_uri_component;
use crate::format::{date_time_n, duration, int_n, percent};
use crate::html::esc;
use crate::icons::{explain, WARN};
use crate::page_nav::{page_head, render_rail, render_top, NavGroup, NavItem, NavLink, PageNavOptions, NAV_JS, STATIC_CSS};
use crate::retention::{reason_label, KeptSummary};
use crate::summarize::detail_file_name;
use crate::tasks::extras::VERDICT_RATE_MIN_TURNS;
use crate::tasks::metrics::{RatioWhy, TaskCost, TaskRow, TASK_EFFECT_MIN_SESSIONS};
use crate::tasks::view::TasksView;
use crate::types::SessionSummary;
use atlas_core::tables::{turn_key, TurnVerdicts};
use atlas_core::turns::{mismatch_label, phase_label, session_turns, MISMATCHES, PHASES};
use atlas_core::types::SessionRecord;

const DETAIL_CSS: &str = include_str!("../assets/detail.css");
const TASK_CSS: &str = include_str!("../assets/task.css");

/// タスクのページに出す、紐づいたセッション 1 件
pub struct TaskPageSession<'a> {
    pub record: &'a SessionRecord,
    pub summary: &'a SessionSummary,
    /// 依頼ごとの判定(turn-judgments.json。無ければ None)
    pub verdicts: Option<&'a TurnVerdicts>,
    /// このセッションの工数を数えるタスクの数(このタスクに数えなければ 0)
    pub counted_k: usize,
    /// ページに出す呼び名(名前、無ければ最初の依頼、無ければ ID の先頭)
    pub name: String,
}

pub struct TaskPageOptions<'a> {
    pub css: &'a str,
    pub code: &'a str,
    pub generated_at: &'a str,
    pub view: &'a TasksView,
    pub task: &'a TaskRow,
    /// 紐づいたセッション(呼び元が開始の順に並べる)
    pub sessions: Vec<TaskPageSession<'a>>,
    /// AI の変更の残存を照合してあるか(vcs-retention.json を読めたか)
    pub retention: bool,
    /// 依頼ごとの判定を取り込んであるか
    pub verdicts: bool,
}

/// USD の書き方(lib/cost.ts の usdText と同じ: 「$1,234.56」。0 より大きく 1 セント未満は「$0.01 未満」。None は「—」)
pub fn usd_text(usd: Option<f64>) -> String {
    let Some(u) = usd.filter(|u| !u.is_nan()) else { return "—".into() };
    if u > 0.0 && u < 0.005 {
        return "$0.01 未満".into();
    }
    let cents = atlas_core::js::round(u * 100.0) / 100.0;
    let fixed = atlas_core::jsnum::to_fixed(cents.abs(), 2);
    let (int, frac) = fixed.split_once('.').unwrap_or((fixed.as_str(), "00"));
    let mut grouped = String::new();
    for (i, c) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(c);
    }
    format!("{}${grouped}.{frac}", if cents < 0.0 { "-" } else { "" })
}

fn missing(text: &str) -> String {
    format!("<span class=\"missing-value\">{}</span>", esc(text))
}

fn int_u(n: usize) -> String {
    esc(&int_n(n as f64))
}

fn int_i(n: i64) -> String {
    esc(&int_n(n as f64))
}

/// 比を出さない理由の 1 文(画面の lib/tasks.ts の taskRatioWhyText と同じ文)
pub fn ratio_why_text(t: &TaskRow) -> String {
    match t.effect.ratio_why {
        Some(RatioWhy::NotComparable) => match t.excluded {
            Some(e) => format!("比べられる完了タスクでない({})", e.label()),
            None => "比べられる完了タスクでない".into(),
        },
        Some(RatioWhy::NoActive) => "実働の記録が無いセッションがある".into(),
        Some(RatioWhy::FewSessions) => format!("推定と実働の記録があるセッションが {} 件で、下限 {} 件に届かない", int_n(t.effect.ratio_sessions as f64), int_n(TASK_EFFECT_MIN_SESSIONS as f64)),
        Some(RatioWhy::ZeroActive) => "AI の実働が 0".into(),
        None => String::new(),
    }
}

/// 費用の目安の補足(lib/cost.ts の costScopeShortText に「等分」を添えたもの。画面の表と同じ)
pub fn cost_scope_text(c: &TaskCost) -> String {
    if c.sessions == 0 {
        return "セッションがありません".into();
    }
    if c.with_aiu < c.sessions { format!("AIU の記録がある {} / {} セッション分(等分)", int_n(c.with_aiu as f64), int_n(c.sessions as f64)) } else { format!("AIU の記録がある全 {} セッション分(等分)", int_n(c.sessions as f64)) }
}

/// 残存の補足(概況の「効いているか」の残存の欄と同じ並び: 割合の分母、照合できた / AI の変更があったセッション、基準の記録と推定、照合不可の理由別、日数)
pub fn kept_scope_text(k: &KeptSummary, min: i64) -> String {
    let scope = format!("照合できた {} / AI の変更があった {} セッション", int_n(k.measured as f64), int_n(k.with_ai as f64));
    let reasons = if k.unattributable.is_empty() { String::new() } else { format!("。照合不可: {}", k.unattributable.iter().map(|(r, n)| format!("{} {}", reason_label(r), int_n(*n as f64))).collect::<Vec<_>>().join("・")) };
    let base = if k.measured > 0 { format!("。基準は記録 {}・推定 {}", int_n(k.baseline.observed as f64), int_n(k.baseline.estimated as f64)) } else { String::new() };
    let lag = k.lag_median.map(|d| format!("。比べた時点まで中央値 {} 日", crate::format::dec_n(atlas_core::js::round(d * 10.0) / 10.0))).unwrap_or_default();
    match k.why {
        Some("few") => format!("{scope}。下限 {min} 件に届かないので割合なし{base}{reasons}"),
        Some("mixed") => format!("{scope}。比べた版が混ざっているので割合なし{base}{reasons}"),
        Some(_) => format!("照合できたまとまりがありません(AI の変更があった {} セッション){reasons}", int_n(k.with_ai as f64)),
        None => format!("残っている(そのまま + 直されて)÷ 照合できた {} まとまり。{scope}{base}{reasons}{lag}", int_n(k.hunks as f64)),
    }
}

/// タスクの推定の幅(下端・上端。時間): このタスクに数えるセッションの推定の幅を、工数と同じ等分で足したもの(lib/task-effect.ts の taskRowRange と同じ足し方)。
/// 推定が無い・幅の記録が無い推定がある・足した推定がタスクの集計の推定人手工数と合わないときは None
pub fn task_range(t: &TaskRow, sessions: &[TaskPageSession<'_>]) -> Option<(f64, f64)> {
    let (mut h, mut low, mut high, mut n) = (0.0, 0.0, 0.0, 0);
    for s in sessions.iter().filter(|s| s.counted_k > 0) {
        let Some(j) = s.summary.judgment.as_ref() else { continue };
        let Some(hh) = j.hours else { continue };
        if crate::aggregate::is_low_confidence(j.confidence) {
            continue;
        }
        let (Some(l), Some(hi)) = (j.low, j.high) else { return None };
        let k = s.counted_k as f64;
        n += 1;
        h += hh / k;
        low += l / k;
        high += hi / k;
    }
    (n > 0 && (h - t.human_hours).abs() <= 1e-6 * t.human_hours.abs().max(1.0)).then_some((low, high))
}

fn metric(testid: &str, k: &str, v: &str, off: bool, note: &str) -> String {
    format!(
        "<div class=\"metric\" data-testid=\"task-metric-{testid}\"><span class=\"k\">{k}</span><span class=\"v{}\">{v}</span>{}</div>",
        if off { " off" } else { "" },
        if note.is_empty() { String::new() } else { format!("<span class=\"n\">{note}</span>") }
    )
}

/// 依頼の扱い(LLM の判定)の短い言葉(流れの印。全文は title)
fn outcome_short(o: &str) -> &'static str {
    match o {
        "as_is" => "採用",
        "fix_content" | "fix_style" => "直し",
        "rejected" => "不採用",
        "helpful" => "役に立った",
        "follow_up" => "追加で聞いた",
        "off_target" => "的外れ",
        _ => "判定不能",
    }
}

/// 工程ごとの傾向(規則の工程で数える。扱いは確信度の低い判定を除く)
#[derive(Default, Clone, Copy)]
struct PhaseTally {
    turns: i64,
    stuck: i64,
    work_decided: i64,
    as_is: i64,
    fix: i64,
    rejected: i64,
}

pub fn render_task_html(o: &TaskPageOptions<'_>) -> String {
    let t = o.task;
    let v = o.view;
    let vmin = VERDICT_RATE_MIN_TURNS;
    let title = if t.name.is_empty() { t.id.clone() } else { t.name.clone() };

    // 表題の下の 1 行: ID・状態・着手・完了の確認とその出所
    let done_text = match (&t.done_date, &t.done_at) {
        (Some(d), _) => esc(d),
        (None, Some(at)) => esc(&date_time_n(Some(at))),
        (None, None) => missing("—"),
    };
    let done_src = match t.done_at_source {
        Some(s) if t.done_at.is_some() => format!("(出所: {}{})", esc(s.label()), if t.done_date.is_some() { "・日付だけ" } else { "" }),
        _ => String::new(),
    };
    let when = format!(
        "<p class=\"when\" data-testid=\"task-when\"><span>ID <span translate=\"no\">{}</span></span><span>状態 <span translate=\"no\">{}</span>({})</span><span>着手 {}</span><span>完了の確認 {done_text}{done_src}</span></p>",
        esc(&t.id),
        esc(if t.status.is_empty() { "—" } else { &t.status }),
        if t.done { "完了" } else { "未完了" },
        t.start.as_deref().map_or_else(|| missing("—"), |s| esc(&date_time_n(Some(s)))),
    );
    let meta = [
        if t.missing { "<span class=\"tag\" title=\"最後に読んだ XML に無かったタスク。最後に読んだ値のまま出しています\">書き出しに無い</span>".to_string() } else { String::new() },
        if t.comparable { "<span class=\"tag\">比べられる完了タスク</span>".to_string() } else { t.excluded.map(|e| format!("<span class=\"tag\">比べない: {}</span>", esc(e.label()))).unwrap_or_default() },
        format!("<span class=\"tag\">紐づいたセッション {}{}</span>", int_u(t.sessions), if t.shared_sessions > 0 { format!("(共有 {})", int_u(t.shared_sessions)) } else { String::new() }),
    ]
    .join("");

    // 要約のカード(タスクのタブの表と同じ値)
    let human = if t.sessions == 0 || t.judged_sessions == t.low_confidence_sessions {
        missing(if t.judged_sessions == 0 { "未判定" } else { "—" })
    } else {
        esc(&hours_text(t.human_hours))
    };
    let ratio_v = match t.effect.ratio {
        Some(r) => esc(&ratio_text(Some(r))),
        None => "—".into(),
    };
    let ratio_n = match t.effect.ratio {
        Some(_) if t.effect.short_active => format!("<span class=\"warn-mark\" data-testid=\"task-ratio-short\">{WARN}<span><span class=\"sr-only\">注意: </span>{}</span></span>", esc(SHORT_ACTIVE_TEXT)),
        Some(_) => format!("推定と実働の記録がある {} セッションのタスクの値どうし", int_u(t.effect.ratio_sessions)),
        None => esc(&ratio_why_text(t)),
    };
    let c = &t.effect.cost;
    let cost_n = format!(
        "{}{}",
        esc(&cost_scope_text(c)),
        // 表と同じ条件(AIU の記録が一部だけ。1 件も無ければ値の段の「記録なし」だけ)
        if c.with_aiu > 0 && c.with_aiu < c.sessions { format!("。<span class=\"warn-mark\" data-testid=\"task-cost-partial\">{WARN}<span><span class=\"sr-only\">注意: </span>実際より少なく出ます</span></span>") } else { String::new() }
    );
    let (adopt_v, adopt_n) = match &t.verdicts {
        None => (missing("—"), if o.verdicts { "依頼ごとの判定がありません".to_string() } else { "依頼ごとの判定(LLM)をすると出ます".to_string() }),
        Some(vd) => (
            vd.adopt_rate.map_or_else(|| "—".to_string(), |r| esc(&percent(r, 1.0))),
            if vd.adopt_rate.is_some() {
                format!("そのまま {} / 判定できた作業の依頼 {}", int_i(vd.as_is), int_i(vd.work_decided))
            } else {
                format!("判定できた作業の依頼が {} 件で、下限 {} 件に届かない", int_i(vd.work_decided), int_n(vmin as f64))
            },
        ),
    };
    let mut cards = vec![
        metric(
            "human",
            "人手でやった場合(LLM の推定)<span class=\"est-tag\">推定</span>",
            &human,
            t.judged_sessions == t.low_confidence_sessions || t.sessions == 0,
            &format!(
                "{}判定 {} / {} セッション{}・共有は等分",
                match task_range(t, &o.sessions) {
                    Some((l, h)) if t.judged_sessions > t.low_confidence_sessions => format!("<span data-testid=\"task-human-range\">幅 {}</span>・", esc(&hours_range_text(l, h))),
                    _ => String::new(),
                },
                int_u(t.judged_sessions),
                int_u(t.sessions),
                if t.low_confidence_sessions > 0 { format!("・確度が低い {}", int_u(t.low_confidence_sessions)) } else { String::new() }
            ),
        ),
        metric("ai", "AI が動いた時間(記録)", &if t.sessions == 0 { missing("—") } else { esc(&hours_text(t.ai_active_ms / 3_600_000.0)) }, t.sessions == 0, "紐づいたセッションの実働の合計・共有は等分"),
        metric("ratio", "<a href=\"../glossary.html#human-vs-ai\">推定人手工数 ÷ AI の実働</a>", &ratio_v, t.effect.ratio.is_none(), &ratio_n),
        metric("cost", "<a href=\"../glossary.html#ai-cost\">AI の費用(定価換算の目安)</a>", &if c.usd.is_some() { esc(&usd_text(c.usd)) } else { missing("記録なし") }, c.usd.is_none(), &cost_n),
        metric("adopt", "採用率(LLM の判定)", &adopt_v, t.verdicts.as_ref().is_none_or(|v| v.adopt_rate.is_none()), &esc(&adopt_n)),
    ];
    if o.retention {
        let k = &t.effect.kept;
        cards.push(metric(
            "kept",
            "AI の変更の残存(VCS の記録。まとまり)",
            &k.rate.map_or_else(|| "—".to_string(), |r| esc(&percent(r, 1.0))),
            k.rate.is_none(),
            &format!("{}。残っているかの記録で、良し悪しではありません", esc(&kept_scope_text(k, v.summary.retention_min))),
        ));
    }
    cards.push(metric(
        "work",
        "着手から完了まで(稼働時間)",
        &t.work_ms.map_or_else(|| missing("—"), |ms| esc(&hours_text(ms / 3_600_000.0))),
        t.work_ms.is_none(),
        "待ち・並行した作業を含む経過。比には入れません",
    ));
    let summary = format!("<div class=\"metrics-wrap\"><div class=\"metrics\" data-testid=\"task-metrics\">{}</div></div>", cards.join(""));
    let summary_more = "「人手でやった場合」は紐づいたセッションの推定人手工数(LLM の推定)の合計、「AI が動いた時間」は同じセッションの実働の合計で、いくつかのタスクに紐づいたセッションはタスクの数で等分しています。比は概況の「効いているか」のタスク単位と同じ物差しで、比べられる完了タスクで、紐づいたセッションのすべてに実働の記録があり、推定と実働の記録の両方があるセッションが下限以上のときだけ出します。AI の実働が分・秒で書くほど短いときは、比に注意を添えます(倍率として読まないでください)。費用の目安は AIU の記録を 1 AIU = $0.01 で換算した定価の目安で、請求額ではありません。採用率は依頼ごとの LLM の判定、AI の変更の残存は VCS の記録で、別の数え方です(1 つの点数にしません)。着手から完了までの稼働時間は、待ちやほかの作業を含む経過なので、比には入れていません。";

    // 着手から完了までの流れ
    let mut phases: Vec<PhaseTally> = vec![PhaseTally::default(); PHASES.len()];
    // 工程の表に入らない判定(依頼ごとの記録の無い依頼の判定。1 セッション 200 依頼を超えた分や、データベースだけのセッション)。
    // 要約のカードの採用率(紐づいたセッションの判定すべて)とは、この分だけ違う
    let (mut outside, mut outside_work) = (0_i64, 0_i64);
    let mut flow = String::new();
    for s in &o.sessions {
        let r = s.record;
        let rows = session_turns(r);
        if let Some(m) = s.verdicts {
            let listed: std::collections::HashSet<u64> = rows.iter().map(|row| turn_key(row.index as f64)).collect();
            for (k, x) in m {
                if listed.contains(k) || !atlas_core::turns::OUTCOMES.contains(&x.outcome) {
                    continue;
                }
                outside += 1;
                if !crate::aggregate::is_low_verdict(atlas_core::js::round(x.confidence * 100.0)) && matches!(x.outcome, "as_is" | "fix_content" | "fix_style" | "rejected") {
                    outside_work += 1;
                }
            }
        }
        let mut stuck_at: Vec<String> = Vec::new();
        let mut fix_at: Vec<String> = Vec::new();
        let mut rejected_at: Vec<String> = Vec::new();
        let mut strip = String::new();
        for row in &rows {
            let pi = PHASES.iter().position(|p| *p == row.phase);
            let stuck = row.is_stuck();
            let verdict = s.verdicts.and_then(|m| m.get(&turn_key(row.index as f64)));
            let low = verdict.is_some_and(|x| crate::aggregate::is_low_verdict(atlas_core::js::round(x.confidence * 100.0)));
            if let Some(i) = pi {
                let p = &mut phases[i];
                p.turns += 1;
                if stuck {
                    p.stuck += 1;
                }
                if let Some(x) = verdict.filter(|_| !low) {
                    match x.outcome {
                        "as_is" => p.as_is += 1,
                        "fix_content" | "fix_style" => p.fix += 1,
                        "rejected" => p.rejected += 1,
                        _ => {}
                    }
                    if matches!(x.outcome, "as_is" | "fix_content" | "fix_style" | "rejected") {
                        p.work_decided += 1;
                    }
                }
            }
            let n = format!("#{}", row.index);
            if stuck {
                stuck_at.push(n.clone());
            }
            if let Some(x) = verdict.filter(|_| !low) {
                match x.outcome {
                    "fix_content" | "fix_style" => fix_at.push(n.clone()),
                    "rejected" => rejected_at.push(n.clone()),
                    _ => {}
                }
            }
            let st = row.stats;
            let mut title = vec![format!("{n} {}", phase_label(row.phase))];
            let outcome = match verdict {
                Some(x) => {
                    title.push(format!("{}{}", atlas_core::turns::outcome_label(x.outcome), if low { "(確信度が低い)" } else { "" }));
                    if let Some(m) = x.mismatch {
                        title.push(format!("合わなかった点: {}", mismatch_label(m)));
                    }
                    format!(
                        "<span class=\"tag{}\">{}{}</span>",
                        if matches!(x.outcome, "rejected" | "off_target") { " warn" } else { "" },
                        esc(outcome_short(x.outcome)),
                        if low { "<span class=\"low\">・確度低</span>" } else { "" }
                    )
                }
                None if o.verdicts => missing("未判定"),
                None => String::new(),
            };
            if stuck {
                title.push(format!("詰まり: 失敗 {}・拒否 {}・中断 {}・エラー {}・再編集 {}・文脈圧縮 {}", st.tool_failures, st.denied, st.aborts, st.errors, st.re_edits, st.compactions));
            }
            strip.push_str(&format!(
                "<li class=\"t{}\" title=\"{}\"><span class=\"n\">{n}</span><span class=\"ph\">{}</span>{outcome}{}</li>",
                if stuck { " stuck" } else { "" },
                esc(&title.join("\n")),
                esc(phase_label(row.phase)),
                if stuck { format!("<span class=\"tag warn\">{WARN}詰まり</span>") } else { String::new() }
            ));
        }
        let list = |xs: &[String]| if xs.is_empty() { String::new() } else { format!("({})", esc(&xs.join("・"))) };
        let sum_line = if rows.is_empty() {
            "依頼ごとの記録がありません(古い集計か、データベースだけのセッションです)".to_string()
        } else {
            format!(
                "依頼 {}・詰まり {}{}・直し {}{}・不採用 {}{}",
                int_u(rows.len()),
                int_u(stuck_at.len()),
                list(&stuck_at),
                int_u(fix_at.len()),
                list(&fix_at),
                int_u(rejected_at.len()),
                list(&rejected_at)
            )
        };
        let counted = match s.counted_k {
            0 => " <span class=\"tag\">工数に数えない</span>".to_string(),
            1 => String::new(),
            k => format!(" <span class=\"tag\">{} つのタスクで等分</span>", int_u(k)),
        };
        flow.push_str(&format!(
            "<li class=\"flow-s\" data-session=\"{}\"><div class=\"flow-h\"><a href=\"../sessions/{}\">{}</a>{counted}<span class=\"flow-when\">開始 {}・実働 {}</span></div><p class=\"flow-sum\" data-testid=\"task-flow-sum\">{}</p>{}</li>",
            esc(&r.id),
            esc(&detail_file_name(&r.id)),
            esc(&s.name),
            r.created_at.as_deref().map_or_else(|| missing("記録なし"), |x| esc(&date_time_n(Some(x)))),
            esc(&duration(r.active_ms, "記録なし")),
            sum_line,
            if strip.is_empty() { String::new() } else { format!("<ol class=\"strip\" aria-label=\"依頼ごとの工程と扱い\">{strip}</ol>") }
        ));
    }
    let flow_html = if o.sessions.is_empty() { "<p class=\"note\">紐づいたセッションはありません。</p>".to_string() } else { format!("<ol class=\"flow\" data-testid=\"task-flow\">{flow}</ol>") };

    // 工程ごとの傾向(規則の工程。扱いは LLM の判定)
    let total = phases.iter().fold(PhaseTally::default(), |a, p| PhaseTally { turns: a.turns + p.turns, stuck: a.stuck + p.stuck, work_decided: a.work_decided + p.work_decided, as_is: a.as_is + p.as_is, fix: a.fix + p.fix, rejected: a.rejected + p.rejected });
    let adopt = |p: &PhaseTally| if p.work_decided as usize >= vmin && p.work_decided > 0 { esc(&percent(p.as_is as f64, p.work_decided as f64)) } else { "—".into() };
    let row_of = |label: &str, p: &PhaseTally| {
        let cell = "th scope=\"row\"";
        let v = |n: i64| if n == 0 { "<span class=\"zero\">0</span>".to_string() } else { int_i(n) };
        if o.verdicts {
            format!("<tr><{cell}>{}</th><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td></tr>", esc(label), v(p.turns), v(p.stuck), v(p.work_decided), v(p.as_is), v(p.fix), v(p.rejected), adopt(p))
        } else {
            format!("<tr><{cell}>{}</th><td class=\"num\">{}</td><td class=\"num\">{}</td></tr>", esc(label), v(p.turns), v(p.stuck))
        }
    };
    let phase_rows: String = PHASES.iter().zip(&phases).filter(|(_, p)| p.turns > 0).map(|(ph, p)| row_of(phase_label(ph), p)).collect();
    let outside_note = if outside > 0 {
        format!(
            "<p class=\"note\" data-testid=\"task-phases-outside\">依頼ごとの記録の無い依頼の判定 {} 件(うち判定できた作業の依頼 {} 件。1 セッション 200 依頼を超えた分や、データベースだけのセッションの判定)は、工程が決まらないので、この表の合計に入れていません。要約の採用率はそれも含めた値なので、合計の行の採用率と違うことがあります。</p>",
            int_i(outside),
            int_i(outside_work)
        )
    } else {
        String::new()
    };
    let phase_html = if total.turns == 0 {
        format!("<p class=\"note\">依頼ごとの記録のあるセッションがありません。</p>{outside_note}")
    } else {
        format!(
            "<div class=\"table-scroll\"><table class=\"ledger\" data-testid=\"task-phases\"><thead><tr><th scope=\"col\">工程(規則)</th><th scope=\"col\" class=\"num\">依頼</th><th scope=\"col\" class=\"num\">詰まり</th>{}</tr></thead><tbody>{phase_rows}</tbody><tfoot>{}</tfoot></table></div>{outside_note}",
            if o.verdicts { "<th scope=\"col\" class=\"num\">判定できた作業の依頼</th><th scope=\"col\" class=\"num\">そのまま採用</th><th scope=\"col\" class=\"num\">直し</th><th scope=\"col\" class=\"num\">不採用</th><th scope=\"col\" class=\"num\">採用率</th>" } else { "" },
            row_of("合計", &total)
        )
    };

    // 合わなかった点の内訳
    let mismatch_html = match &t.verdicts {
        None => format!("<p class=\"note\">{}</p>", if o.verdicts { "依頼ごとの判定がありません。" } else { "依頼ごとの判定(LLM)を取り込むと出ます。" }),
        Some(vd) => {
            let any = vd.by_mismatch.values().any(|n| *n > 0);
            let shares = vd.mismatch_decided as usize >= vmin && vd.mismatch_decided > 0;
            if !any {
                "<p class=\"note\">合わなかった点の付いた判定はありません。</p>".to_string()
            } else {
                let rows: String = MISMATCHES
                    .iter()
                    .filter_map(|m| vd.by_mismatch.get(m).map(|n| (m, *n)))
                    .filter(|(_, n)| *n > 0)
                    .map(|(m, n)| format!("<tr><th scope=\"row\">{}</th><td class=\"num\">{}</td>{}</tr>", esc(mismatch_label(m)), int_i(n), if shares { format!("<td class=\"num\">{}</td>", esc(&percent(n as f64, vd.mismatch_decided as f64))) } else { String::new() }))
                    .collect();
                format!(
                    "<div class=\"table-scroll\"><table class=\"ledger\" data-testid=\"task-mismatch\"><thead><tr><th scope=\"col\">合わなかった点</th><th scope=\"col\" class=\"num\">件数</th>{}</tr></thead><tbody>{rows}</tbody></table></div><p class=\"note\" data-testid=\"task-mismatch-base\">{}</p>",
                    if shares { "<th scope=\"col\" class=\"num\">割合</th>" } else { "" },
                    if shares {
                        format!("割合の分母は、合わなかった点のある扱い(直し・不採用・的外れ)の依頼 {} 件です。", int_i(vd.mismatch_decided))
                    } else {
                        format!("合わなかった点のある扱い(直し・不採用・的外れ)の依頼が {} 件で、下限 {} 件に届かないので、件数だけを出します。", int_i(vd.mismatch_decided), int_n(vmin as f64))
                    }
                )
            }
        }
    };

    // 紐づいたセッション
    let sess_rows: String = o
        .sessions
        .iter()
        .map(|s| {
            let r = s.record;
            let j = s.summary.judgment.as_ref();
            let human = match j.and_then(|j| j.hours) {
                None => missing("未判定"),
                Some(h) if crate::aggregate::is_low_confidence(j.and_then(|j| j.confidence)) => format!("{}<span class=\"part\">確度が低い(合計に入れない)</span>", esc(&hours_text(h))),
                Some(h) => esc(&hours_text(h)),
            };
            let share = match s.counted_k {
                0 => "数えない(一覧に無いタスクか、完了を確認した後に始めたセッション)".to_string(),
                1 => "すべて".to_string(),
                k => format!("{} 分の 1", int_u(k)),
            };
            let link = v.links.get(&r.id);
            format!(
                "<tr><td class=\"tm\">{}</td><th scope=\"row\" class=\"name\"><a href=\"../sessions/{}\">{}</a></th><td class=\"num\">{}</td><td class=\"num\">{human}</td><td>{}</td><td>{}</td></tr>",
                r.created_at.as_deref().map_or_else(|| missing("記録なし"), |x| esc(&date_time_n(Some(x)))),
                esc(&detail_file_name(&r.id)),
                esc(&s.name),
                esc(&duration(r.active_ms, "記録なし")),
                esc(&share),
                link.map(|l| esc(l.source.label())).unwrap_or_else(|| missing("—"))
            )
        })
        .collect();
    let sessions_html = if o.sessions.is_empty() {
        "<p class=\"note\">紐づいたセッションはありません。</p>".to_string()
    } else {
        format!("<div class=\"table-scroll\"><table class=\"ledger\" data-testid=\"task-sessions\"><thead><tr><th scope=\"col\">開始</th><th scope=\"col\">セッション</th><th scope=\"col\" class=\"num\">実働</th><th scope=\"col\" class=\"num\">推定人手工数<span class=\"est-tag\">推定</span></th><th scope=\"col\">このタスクへの数え方</th><th scope=\"col\">紐づけの出所</th></tr></thead><tbody>{sess_rows}</tbody></table></div>")
    };

    // 節(見出しの下に 1 文、続きは「読み方」)
    let section = |id: &str, h: &str, lead: &str, more: &str, body: &str| -> String {
        format!(
            "<section class=\"section\" id=\"{id}\" aria-labelledby=\"{id}-h\"><div class=\"section-head{}\"><h2 id=\"{id}-h\">{}</h2>{}{}</div>{body}</section>",
            if more.is_empty() { "" } else { " explained" },
            esc(h),
            if lead.is_empty() { String::new() } else { format!("<p>{lead}</p>") },
            if more.is_empty() { String::new() } else { explain(h, &format!("<p>{more}</p>")) }
        )
    };
    let flow_more = format!(
        "工程はその依頼で使ったツールから決めたもの(規則)、詰まりは失敗・拒否・中断・エラー・再編集・文脈圧縮のあった依頼(規則)です。{}セッションの詳細ページで、依頼ごとの値と依頼文を読めます。依頼ごとの記録は 1 セッション 200 依頼までです。",
        if o.verdicts { "扱い(採用・直し・不採用など)と合わなかった点は、次の依頼の文から LLM が決めた推定です。確信度の低い判定は「確度低」と添え、数には入れません。" } else { "" }
    );
    let phase_more = format!(
        "依頼ごとの記録の工程(規則)ごとに数えます。{}普段の工程(LLM が当てはめたもの)とは別の分け方です。",
        if o.verdicts { format!("採用率は、そのまま採用 ÷ 判定できた作業の依頼で、分母が {} 件に届かない行は「—」です。", int_n(vmin as f64)) } else { String::new() }
    );
    let parts = [
        section("t-summary", "要約", "値はタスクのタブの表と同じです(集計したときの値で、絞り込みには従いません)。", summary_more, &summary),
        section("t-flow", "着手から完了までの流れ", "紐づいたセッションを開始の順に並べ、依頼ごとに工程・扱い・詰まりの印を付けます。", &flow_more, &flow_html),
        section("t-phases", "工程ごとの傾向", "どの工程で詰まり、どこで直したかを、工程ごとに数えます。", &phase_more, &phase_html),
        section("t-mismatch", "合わなかった点の内訳", "直し・不採用・的外れになった依頼の、合わなかった点の種類ごとの数です(LLM の推定)。", "", &mismatch_html),
        section("t-sessions", "紐づいたセッション", "", "", &sessions_html),
    ];

    let list_href = format!("../atlas.html#task={}&tab=list", encode_uri_component(&t.id));
    let nav = PageNavOptions {
        crumb_href: "../atlas.html#tab=tasks".into(),
        crumb_label: "タスクのタブに戻る".into(),
        toc_label: "ページ内の移動".into(),
        groups: vec![NavGroup {
            title: None,
            items: [("t-summary", "要約"), ("t-flow", "着手から完了までの流れ"), ("t-phases", "工程ごとの傾向"), ("t-mismatch", "合わなかった点の内訳"), ("t-sessions", "紐づいたセッション")]
                .iter()
                .map(|(id, l)| NavItem { href: format!("#{id}"), label: (*l).into(), ..Default::default() })
                .collect(),
        }],
        links: vec![NavLink::new(list_href.clone(), "このタスクのセッション一覧"), NavLink::new("../glossary.html", "用語の説明")],
    };
    let style = format!("{}{STATIC_CSS}{DETAIL_CSS}{TASK_CSS}", o.css);
    let page_title = format!("{} | Copilot Session Atlas", esc(&crate::format::truncate(Some(&title), 60)));
    let mut out = page_head(o.code, &page_title, &style);
    out.push_str(&format!(
        "<body>\n{}\n<div class=\"shell\">\n{}\n<div class=\"content\">\n<main class=\"wrap\" data-testid=\"task-page\" data-task=\"{}\">\n<div class=\"title\"><h1>{}</h1>{when}<div class=\"meta\">{meta}</div><p class=\"back\"><a href=\"{}\" data-testid=\"task-list-link\">このタスクで絞り込んだセッション一覧</a></p></div>\n{}\n</main>\n<footer class=\"wrap page-foot\">Copilot Session Atlas が {} に生成。</footer>\n</div>\n</div>\n<script>{NAV_JS}</script>\n</body>\n</html>\n",
        render_top(&nav),
        render_rail(&nav),
        esc(&t.id),
        esc(&title),
        esc(&list_href),
        parts.join("\n"),
        esc(&date_time_n(Some(o.generated_at))),
    ));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn usd_text_matches_the_screen() {
        assert_eq!(usd_text(None), "—");
        assert_eq!(usd_text(Some(0.0)), "$0.00");
        assert_eq!(usd_text(Some(0.004)), "$0.01 未満");
        assert_eq!(usd_text(Some(12.346)), "$12.35");
        assert_eq!(usd_text(Some(1234567.8)), "$1,234,567.80");
    }

    /// 依頼ごとの記録の無い依頼の判定は工程の表に入らないので、その件数を表の下に書く(要約の採用率と合計の行が違って見えないように)。
    /// AIU の記録が 1 件も無いタスクは、表と同じく「記録なし」だけで、「実際より少なく出ます」の注意は出さない
    #[test]
    fn verdicts_outside_the_phase_table_and_cost_without_records() {
        use crate::tasks::hours::WorkHours;
        use crate::tasks::metrics::{compute_task_metrics, SessionFacts, TaskInfo};
        use atlas_core::tables::{turn_key, TurnVerdict};
        let mut it = std::iter::empty();
        let ws = atlas_core::types::WorkspaceInfo { created_at: Some("2026-11-23T01:00:00Z".into()), ..Default::default() };
        let r = atlas_core::normalize::normalize_session(atlas_core::normalize::NormalizeInput { id: "s1".into(), has_dir: None, workspace: Some(&ws), db: Default::default(), events: Some(&mut it), wiki_classifier: None }).unwrap();
        let mut verdicts = TurnVerdicts::new();
        for (turn, outcome) in [(1.0, "as_is"), (2.0, "fix_content"), (3.0, "helpful")] {
            verdicts.insert(turn_key(turn), TurnVerdict { turn, kind: "task", outcome, mismatch: None, phase: "実装".into(), confidence: 0.8, note: String::new() });
        }
        let task = TaskInfo { id: "T".into(), name: "架空".into(), status: "Open".into(), done: false, done_at: None, done_observed: false, done_at_source: None, done_date: None, missing: false, start_hint: None };
        let facts = std::collections::HashMap::from([("s1".to_string(), SessionFacts { start_ms: None, active_ms: None, human: None, extra: Default::default(), retention: None })]);
        let (items, summary) = compute_task_metrics(std::slice::from_ref(&task), &[("s1".into(), "T".into(), crate::tasks::links::LinkSource::Manual)], &facts, &WorkHours::default());
        let view = TasksView { configured: true, origin: "local", file: None, observed_at: None, work_hours: (&WorkHours::default()).into(), warnings: vec![], items, links: indexmap::IndexMap::new(), summary, scoped: false };
        let wiki = crate::summarize::WikiPageIndex::of([&r]);
        let summary = crate::summarize::summarize(&r, None, &wiki);
        let html = render_task_html(&TaskPageOptions {
            css: "",
            code: "c",
            generated_at: "2026-11-30T00:00:00.000Z",
            view: &view,
            task: &view.items[0],
            sessions: vec![TaskPageSession { record: &r, summary: &summary, verdicts: Some(&verdicts), counted_k: 1, name: "s1".into() }],
            retention: false,
            verdicts: true,
        });
        assert!(html.contains("依頼ごとの記録の無い依頼の判定 3 件(うち判定できた作業の依頼 2 件。"), "{html}");
        assert_eq!(view.items[0].effect.cost.with_aiu, 0);
        assert!(html.contains("data-testid=\"task-metric-cost\"") && !html.contains("task-cost-partial"));
    }

    /// 費用と残存の補足は、画面の表(lib/tasks.ts の taskCostScopeText・taskKeptScopeText。packages/report/test/task-tab.test.ts)と同じ文
    #[test]
    fn scope_texts_match_the_screen() {
        let c = TaskCost { sessions: 3, with_aiu: 2, premium_only: 0, no_record: 1, aiu: 4.0, usd: Some(0.04) };
        assert_eq!(cost_scope_text(&c), "AIU の記録がある 2 / 3 セッション分(等分)");
        let k = KeptSummary { checked: 6, with_ai: 6, measured: 6, hunks: 10, kept: 8, rate: Some(0.8), why: None, baseline: crate::retention::BaselineCounts { observed: 5, estimated: 1 }, unattributable: vec![], lag_median: Some(7.0) };
        assert_eq!(kept_scope_text(&k, 5), "残っている(そのまま + 直されて)÷ 照合できた 10 まとまり。照合できた 6 / AI の変更があった 6 セッション。基準は記録 5・推定 1。比べた時点まで中央値 7 日");
        let few = KeptSummary { measured: 2, with_ai: 3, rate: None, why: Some("few"), unattributable: vec![("no_vcs".into(), 1)], ..k };
        assert_eq!(kept_scope_text(&few, 5), "照合できた 2 / AI の変更があった 3 セッション。下限 5 件に届かないので割合なし。基準は記録 5・推定 1。照合不可: VCS の管理下でない 1");
    }
}
