//! タスクの詳細ページ(out/tasks/<名前>.html。名前は tasks::page::page_names)。セッションの詳細ページ(detail.rs)と同じ仕組みと見た目の静的 HTML。
//! 値はタスクの節(tasks::view::TasksView)の行のまま出す(atlas.html のタスクのタブの表と同じ値。数え直さない)。
//! 流れの節だけは、紐づいたセッションの依頼ごとの記録(規則の工程と詰まり)と依頼ごとの判定(LLM の推定)から描く。
//!
//! 上長が個人の評価に使わないよう、人の名前は出さない(タスクの表の人数の列と同じく、数だけ)。
//! LLM の判定(採用・直し・合わなかった点)と AI の変更の残存(VCS の記録)は、別々の欄と列に置き、1 つの点数にしない。

use crate::effort_ratio::{hours_range_text, hours_text, plain_ratio_text, ratio_text, EFFECT_ESTIMATE_NOTE, EFFECT_RATIO_LABEL_QUALIFIED, EFFECT_REPORTED_RATIO_LABEL, EFFECT_TIME_LABELS, SHORT_ACTIVE_TEXT};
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
use crate::tasks::reported::{reported_why_text, saved_hours_text};
use crate::types::{JudgmentSummary, SessionSummary};
use atlas_core::secrets::redact_secrets;
use atlas_core::tables::{turn_key, TurnVerdict, TurnVerdicts};
use atlas_core::turns::{mismatch_label, phase_label, session_turns, TurnRow, MISMATCHES, PHASES};
use atlas_core::types::{SessionRecord, ToolFailure};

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
    /// セッションの LLM の判定(judgments.json の、根拠を含むもの。無ければ None)。流れの節に、要約と成果の判定を短く出す
    pub judgment: Option<&'a JudgmentSummary>,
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

/// 流れに載せる文の長さ(字数。ログ・LLM の文は、秘密らしい文字列を伏せてから最初の行をこの長さで切る。全文はセッションの詳細ページにある)
const GIST_CHARS: usize = 80;
/// 「このタスクで起きたこと」に並べる依頼の数(超えた分は「ほか n 件」)
const STORY_PLACES: usize = 6;

/// ログや LLM の文の要旨: 秘密らしい文字列を伏せ(既存の決まり。atlas_core::secrets)、空白をまとめた最初の行を max 字で切る
fn gist(s: &str, max: usize) -> String {
    let red = redact_secrets(s).0;
    let first = red.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    crate::format::truncate(Some(first.split_whitespace().collect::<Vec<_>>().join(" ").as_str()), max)
}

/// 「このタスクで起きたこと」の材料(流れの先頭に 2〜3 行で出す)
#[derive(Default)]
struct Story {
    /// 依頼ごとの記録のあるセッションがあったか
    with_rows: bool,
    /// このタスクのセッションに、依頼ごとの判定が 1 件でもあったか(無ければ直し・不採用のことは言わない。詰まりは規則なので言う)
    judged: bool,
    /// それぞれの依頼の場所(「S1 #2」。S は流れの中のセッションの番号)
    stuck: Vec<String>,
    fix: Vec<String>,
    rejected: Vec<String>,
    off_target: Vec<String>,
    /// 詰まった依頼の原因(規則)の種類 → 回数(出た順)
    causes: indexmap::IndexMap<String, i64>,
    /// 合わなかった点(LLM の判定。確信度の低いものを除く)の種類 → 件数
    mismatch: indexmap::IndexMap<&'static str, i64>,
}

impl Story {
    /// 詰まった依頼の原因(規則)を数える: 失敗はツールの失敗の要因ごと(台帳の内訳)、拒否・中断・エラー・再編集・文脈圧縮は回数
    fn add_causes(&mut self, row: &TurnRow<'_>, lines: Option<&[(&str, &'static str, i64)]>) {
        let st = row.stats;
        let mut add = |k: String, n: i64| {
            if n > 0 {
                *self.causes.entry(k).or_insert(0) += n;
            }
        };
        let listed: i64 = lines.map_or(0, |ls| ls.iter().map(|l| l.2).sum());
        for (_, label, n) in lines.unwrap_or(&[]) {
            add(if *label == "拒否" { "拒否".to_string() } else { format!("ツールの失敗({label})") }, *n);
        }
        // 台帳に行の無い失敗・拒否(古い記録・行数の上限)は、まとめて数える
        add("ツールの失敗・拒否(内訳の記録なし)".to_string(), st.tool_failures + st.denied - listed);
        add("中断".to_string(), st.aborts);
        add("エラー".to_string(), st.errors);
        add("前の依頼で編集したファイルの再編集".to_string(), st.re_edits);
        add("文脈圧縮".to_string(), st.compactions);
    }

    /// 流れの先頭の要約(2〜3 行)。このタスクのセッションに依頼ごとの判定が無ければ、直し・不採用は数えず、言わない
    fn html(&self) -> String {
        let judged = self.judged;
        let places = |xs: &[String]| {
            let shown = xs.iter().take(STORY_PLACES).cloned().collect::<Vec<_>>().join("・");
            if xs.len() > STORY_PLACES { format!("{shown} ほか {} 件", int_u(xs.len() - STORY_PLACES)) } else { shown }
        };
        let mut parts: Vec<String> = Vec::new();
        for (label, xs) in [("詰まり", &self.stuck), ("直し", &self.fix), ("不採用", &self.rejected), ("的外れ", &self.off_target)] {
            if !xs.is_empty() {
                parts.push(format!("{label} {} 件({})", int_u(xs.len()), esc(&places(xs))));
            }
        }
        let mut lines: Vec<String> = Vec::new();
        if !self.with_rows {
            lines.push("依頼ごとの記録のあるセッションがありません。".into());
        } else if parts.is_empty() {
            lines.push(if judged { "詰まり・直し・不採用はありません。".into() } else { "詰まりはありません。".into() });
        } else {
            lines.push(format!("<span data-testid=\"task-story-counts\">{}</span>。", parts.join("・")));
            if let Some((k, n)) = top_of(self.causes.iter().map(|(k, n)| (k.clone(), *n))) {
                lines.push(format!("<span data-testid=\"task-story-cause\">いちばん多い原因(規則): {}({} 回)</span>。", esc(&k), int_i(n)));
            }
            if let Some((k, n)) = top_of(self.mismatch.iter().map(|(k, n)| (k.to_string(), *n))) {
                lines.push(format!("<span data-testid=\"task-story-mismatch\">合わなかった点でいちばん多いもの(LLM の判定): {}({} 件)</span>。", esc(&k), int_i(n)));
            }
        }
        format!("<div class=\"story\" data-testid=\"task-story\"><h3>このタスクで起きたこと</h3>{}</div>", lines.iter().map(|l| format!("<p>{l}</p>")).collect::<String>())
    }
}

/// いちばん多いもの(同じ数なら先に出たもの)
fn top_of(items: impl Iterator<Item = (String, i64)>) -> Option<(String, i64)> {
    items.fold(None, |best: Option<(String, i64)>, (k, n)| if best.as_ref().is_none_or(|b| n > b.1) { Some((k, n)) } else { best })
}

/// 詰まり・直し・不採用・的外れのあった依頼 1 件の詳細の 1 行: 規則で分かること(失敗したツールと回数・拒否・中断などと、エラーの要旨)と、
/// LLM の判定(扱い・合わなかった点・理由)。判定の無い依頼は規則の分だけ
fn turn_detail(row: &TurnRow<'_>, n: &str, stuck: bool, lines: Option<&[(&str, &'static str, i64)]>, ledger: &[ToolFailure], verdict: Option<&TurnVerdict>) -> String {
    let mut out = format!("<li data-testid=\"task-flow-turn\"><span class=\"n\">{}</span><span class=\"ph\">{}</span>", esc(n), esc(phase_label(row.phase)));
    if stuck {
        let st = row.stats;
        let mut what: Vec<String> = lines.unwrap_or(&[]).iter().map(|(tool, label, k)| format!("{tool} {}×{}", if *label == "拒否" { "拒否".to_string() } else { format!("失敗({label})") }, int_i(*k))).collect();
        let listed: i64 = lines.map_or(0, |ls| ls.iter().map(|l| l.2).sum());
        let rest = st.tool_failures + st.denied - listed;
        if rest > 0 {
            what.push(format!("失敗・拒否 {}(内訳の記録なし)", int_i(rest)));
        }
        for (label, k) in [("中断", st.aborts), ("エラー", st.errors), ("再編集", st.re_edits), ("文脈圧縮", st.compactions)] {
            if k > 0 {
                what.push(format!("{label} {}", int_i(k)));
            }
        }
        // エラーの要旨(台帳のエラー文。秘密らしい文字列は伏せ、最初の行を短く。重なりは 1 つに。2 つまで)
        let mut errs: Vec<String> = Vec::new();
        for f in ledger.iter().filter(|f| f.turn == Some(row.index as i64 - 1)) {
            let g = gist(&f.error, GIST_CHARS);
            if !g.is_empty() && !errs.contains(&g) && errs.len() < 2 {
                errs.push(g);
            }
        }
        out.push_str(&format!(
            "<span class=\"what\" data-testid=\"task-flow-stuck\">詰まり: {}{}</span>",
            esc(&what.join("・")),
            if errs.is_empty() { String::new() } else { format!("。エラー: {}", errs.iter().map(|e| format!("「{}」", esc(e))).collect::<Vec<_>>().join("")) }
        ));
    }
    if let Some(x) = verdict {
        out.push_str(&format!(
            "<span class=\"llm\" data-testid=\"task-flow-verdict\">LLM の判定: {}{}{}</span>",
            esc(atlas_core::turns::outcome_label(x.outcome)),
            x.mismatch.map(|m| format!("(合わなかった点: {})", esc(mismatch_label(m)))).unwrap_or_default(),
            match gist(&x.note, GIST_CHARS) {
                g if g.is_empty() => String::new(),
                g => format!("。{}", esc(&g)),
            }
        ));
    }
    out.push_str("</li>");
    out
}

/// セッションの LLM の判定の、流れに出す 1 行(要約と成果の達成・質・手戻り)と、畳んだ中に置く理由(成果の判定の理由)
fn session_judgment(j: &JudgmentSummary) -> (String, String) {
    let mut facts: Vec<String> = Vec::new();
    match j.completed {
        Some(true) => facts.push("達成".into()),
        Some(false) => facts.push("未達".into()),
        None => {}
    }
    if let Some(q) = j.quality {
        facts.push(format!("質 {} / 5", crate::format::dec_n(q)));
    }
    if let Some(r) = j.rework {
        facts.push(format!("手戻り {} / 5", crate::format::dec_n(r)));
    }
    let summary = j.task_summary.as_deref().map(|s| gist(s, GIST_CHARS)).filter(|s| !s.is_empty());
    if facts.is_empty() && summary.is_none() {
        return (String::new(), String::new());
    }
    let line = format!(
        "<p class=\"flow-judge\" data-testid=\"task-flow-judge\">LLM の判定: {}{}</p>",
        esc(&facts.join("・")),
        summary.map(|s| format!("{}{}", if facts.is_empty() { "" } else { "。" }, esc(&s))).unwrap_or_default()
    );
    let why = j.outcome_rationale.as_deref().map(|s| gist(s, GIST_CHARS * 2)).filter(|s| !s.is_empty());
    (line, why.map(|w| format!("<p class=\"flow-why\" data-testid=\"task-flow-why\">成果の判定の理由(LLM): {}</p>", esc(&w))).unwrap_or_default())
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

    // 要約(タスクのタブの表と同じ値。数え直さない)。形は概況の「効いているか」とタスクのタブの要約(画面の EffectHours.svelte)と同じ:
    // 左に主役の時間の組(申告があれば 2 × 2。上の段が人手: 申告 | LLM の推定、下の段が AI: 申告 | 記録)と、その下の共通の 1 行と比の 2 行、
    // 右(狭い幅では下)に費用・採用率・残存・経過の小さな欄。棒の物差しは、申告の組と、LLM の推定と記録の組で別に取る(母集団が違うため)
    let [l_rep_human, l_human, l_rep_actual, l_ai] = EFFECT_TIME_LABELS;
    let human_on = t.sessions > 0 && t.judged_sessions > t.low_confidence_sessions;
    let human_off = if t.judged_sessions == 0 { "未判定" } else { "—" };
    let ai_h = t.ai_active_ms / 3_600_000.0;
    let range = if human_on { task_range(t, &o.sessions) } else { None };
    let pct = |v: f64, m: f64| -> f64 { (v / m * 100.0).clamp(0.0, 100.0) };
    // 棒の幅。0 より大きい値は、物差しに比べて小さくても 2px は描く(画面と同じ)
    let bar_w = |v: f64, m: f64| -> String { if v > 0.0 { format!("max(2px, {}%)", atlas_core::js::num_to_string(pct(v, m))) } else { "0".into() } };
    let scale = if human_on { range.map_or(0.0, |r| r.1).max(t.human_hours).max(ai_h) } else { 0.0 };
    let scale = if scale > 0.0 { scale } else { 1.0 };
    // 値を数と単位に分ける(単位は 1 段小さい字で、数を主役の大きさにする)
    let big = |text: &str| -> String {
        let mut out = String::new();
        let mut cur = String::new();
        let mut cur_num: Option<bool> = None;
        for ch in text.chars() {
            let num = ch.is_ascii_digit() || ch == ',' || ch == '.';
            if cur_num.is_some_and(|n| n != num) {
                out.push_str(&format!("<span class=\"{}\">{}</span>", if cur_num == Some(true) { "num" } else { "unit" }, esc(&cur)));
                cur.clear();
            }
            cur_num = Some(num);
            cur.push(ch);
        }
        if !cur.is_empty() {
            out.push_str(&format!("<span class=\"{}\">{}</span>", if cur_num == Some(true) { "num" } else { "unit" }, esc(&cur)));
        }
        out
    };
    let time_cell = |testid: &str, key: &str, value: &str, off: bool, sub: &str, track: &str| -> String {
        format!(
            "<div class=\"time\" data-testid=\"task-summary-time-{testid}\"><span class=\"time-k\">{key}</span><span class=\"time-v{}\" data-testid=\"task-summary-{testid}\">{value}</span>{sub}{track}</div>",
            if off { " off" } else { "" }
        )
    };
    // 申告の時間(管理ツールの XML)。どのタスクにも申告が無ければ、2 つの時間だけ(このタスクに無ければ「申告なし」)
    let rep = &t.reported;
    let any_reported = v.summary.reported.with_estimate + v.summary.reported.with_actual > 0 || rep.estimate_hours.is_some() || rep.actual_hours.is_some();
    let rep_scale = rep.estimate_hours.unwrap_or(0.0).max(rep.actual_hours.unwrap_or(0.0));
    let rep_scale = if rep_scale > 0.0 { rep_scale } else { 1.0 };
    let rep_cell = |testid: &str, key: &str, h: Option<f64>, sub: &str| -> String {
        let key = format!("<span class=\"swatch dec\" aria-hidden=\"true\"></span>{}<span class=\"dec-tag\">申告</span>", esc(key));
        match h {
            Some(h) => time_cell(
                testid,
                &key,
                &big(&hours_text(h)),
                false,
                &format!("<span class=\"time-sub\">{}</span>", esc(sub)),
                &format!("<span class=\"track\" aria-hidden=\"true\"><span class=\"bar dec\" style=\"width:{}\"></span></span>", bar_w(h, rep_scale)),
            ),
            None => time_cell(testid, &key, "申告なし", true, &format!("<span class=\"time-sub off\">{}</span>", esc(sub)), ""),
        }
    };
    let mut cells: Vec<String> = Vec::new();
    if any_reported {
        cells.push(rep_cell("reported-human", l_rep_human, rep.estimate_hours, "管理ツールの推定人手工数"));
    }
    let human_key = format!("<span class=\"swatch est\" aria-hidden=\"true\"></span>{}<span class=\"est-tag\">推定</span>", esc(l_human));
    cells.push(if human_on {
        let sub = match range {
            Some((l, h)) => format!("<span class=\"time-sub\" data-testid=\"task-human-range\">幅 {}</span>", esc(&hours_range_text(l, h))),
            None => "<span class=\"time-sub off\">幅は出していません</span>".to_string(),
        };
        let whisker = range.map_or_else(String::new, |(l, h)| {
            format!("<span class=\"whisker\" style=\"left:{}%;width:{}%\"></span>", atlas_core::js::num_to_string(pct(l, scale)), atlas_core::js::num_to_string(pct(h, scale) - pct(l, scale)))
        });
        time_cell(
            "human",
            &human_key,
            &big(&hours_text(t.human_hours)),
            false,
            &sub,
            &format!("<span class=\"track\" aria-hidden=\"true\"><span class=\"bar est\" style=\"width:{}\"></span>{whisker}</span>", bar_w(t.human_hours, scale)),
        )
    } else {
        time_cell("human", &human_key, human_off, true, "", "")
    });
    if any_reported {
        cells.push(rep_cell("reported-actual", l_rep_actual, rep.actual_hours, "管理ツールの実稼働時間"));
    }
    let ai_key = format!("<span class=\"swatch rec-ai\" aria-hidden=\"true\"></span>{}", esc(l_ai));
    cells.push(if t.sessions == 0 {
        time_cell("ai", &ai_key, "—", true, "", "")
    } else {
        let track = if human_on { format!("<span class=\"track\" aria-hidden=\"true\"><span class=\"bar rec\" style=\"width:{}\"></span></span>", bar_w(ai_h, scale)) } else { String::new() };
        time_cell("ai", &ai_key, &big(&hours_text(ai_h)), false, "", &track)
    });
    // 時間の組に共通の 1 行: 何の合計か(紐づいたセッション・判定・等分)と、推定であること
    let times_of = format!(
        "<p class=\"times-of\" data-testid=\"task-summary-times-of\">{}紐づいた {} セッション(LLM の推定は判定 {} セッション{})の合計で、いくつかのタスクに紐づいたセッションは等分(集計したときの値)。{}</p>",
        if any_reported { "「推定」と「記録」は、" } else { "" },
        int_u(t.sessions),
        int_u(t.judged_sessions),
        if t.low_confidence_sessions > 0 { format!("。確信度の低い {} は除く", int_u(t.low_confidence_sessions)) } else { String::new() },
        if human_on { format!("{EFFECT_ESTIMATE_NOTE}。") } else { String::new() },
    );
    // 比の行: 申告どうし(「約」を付けない)と、LLM の推定 ÷ AI の実働(記録)。出せないときは「—」と理由
    let reported_ratio = if any_reported {
        format!(
            "<p class=\"ratio\" data-testid=\"task-summary-reported-ratio-line\"><span class=\"ratio-k\">{}</span><span class=\"ratio-v\"><strong data-testid=\"task-summary-reported-ratio\">{}</strong></span>{}</p>",
            esc(EFFECT_REPORTED_RATIO_LABEL),
            esc(&plain_ratio_text(rep.ratio)),
            match rep.saved_hours {
                Some(s) => format!("<span class=\"ratio-saved\">浮いた時間(申告)<strong data-testid=\"task-reported-saved\">{}</strong></span>", esc(&saved_hours_text(s))),
                None => "<span class=\"ratio-why\" data-testid=\"task-summary-reported-why\">2 つの申告がそろうと出ます</span>".into(),
            }
        )
    } else {
        String::new()
    };
    let ratio_tail = match t.effect.ratio {
        Some(_) if t.effect.short_active => format!("<span class=\"warn-mark\" data-testid=\"task-ratio-short\">{WARN}<span><span class=\"sr-only\">注意: </span>{}</span></span>", esc(SHORT_ACTIVE_TEXT)),
        Some(_) => String::new(),
        None => format!("<span class=\"ratio-why\" data-testid=\"task-summary-ratio-why\">{}</span>", esc(&ratio_why_text(t))),
    };
    let llm_ratio = format!(
        "<p class=\"ratio\" data-testid=\"task-summary-ratio-line\"><a class=\"ratio-k\" href=\"../glossary.html#human-vs-ai\">{}</a><span class=\"ratio-v\"><strong data-testid=\"task-summary-ratio\">{}</strong></span>{ratio_tail}</p>",
        esc(EFFECT_RATIO_LABEL_QUALIFIED),
        esc(&ratio_text(t.effect.ratio)),
    );
    let hero = format!(
        "<div class=\"eff-hero\"><div class=\"times{}\" data-testid=\"task-summary-times\">{}</div>{times_of}{reported_ratio}{llm_ratio}</div>",
        if any_reported { " four" } else { "" },
        cells.join("")
    );

    // 右の列: 費用・経過、その下に上の線で区切って採用率(LLM の判定)と残存(VCS の記録)。別々の名前の欄で、1 つの点数にしない
    let fact = |testid: &str, k: &str, v: &str, off: bool, note: &str| -> String {
        format!(
            "<div class=\"fact\" data-testid=\"task-metric-{testid}\"><span class=\"fk\">{k}</span><span class=\"fv{}\">{v}</span>{}</div>",
            if off { " off" } else { "" },
            if note.is_empty() { String::new() } else { format!("<span class=\"fn\">{note}</span>") }
        )
    };
    let c = &t.effect.cost;
    let cost_n = format!(
        "{}{}",
        esc(&cost_scope_text(c)),
        // 表と同じ条件(AIU の記録が一部だけ。1 件も無ければ値の段の「記録なし」だけ)
        if c.with_aiu > 0 && c.with_aiu < c.sessions { format!("。<span class=\"warn-mark\" data-testid=\"task-cost-partial\">{WARN}<span><span class=\"sr-only\">注意: </span>実際より少なく出ます</span></span>") } else { String::new() }
    );
    let (adopt_v, adopt_n) = match &t.verdicts {
        None => ("—".to_string(), if o.verdicts { "依頼ごとの判定がありません".to_string() } else { "依頼ごとの判定(LLM)をすると出ます".to_string() }),
        Some(vd) => (
            vd.adopt_rate.map_or_else(|| "—".to_string(), |r| esc(&percent(r, 1.0))),
            if vd.adopt_rate.is_some() {
                format!("そのまま {} / 判定できた作業の依頼 {}", int_i(vd.as_is), int_i(vd.work_decided))
            } else {
                format!("判定できた作業の依頼が {} 件で、下限 {} 件に届かない", int_i(vd.work_decided), int_n(vmin as f64))
            },
        ),
    };
    let facts_top = [
        fact("cost", "<a href=\"../glossary.html#ai-cost\">AI の費用(定価換算の目安)</a>", &if c.usd.is_some() { esc(&usd_text(c.usd)) } else { "記録なし".into() }, c.usd.is_none(), &cost_n),
        fact("adopt", "採用率(LLM の判定)", &adopt_v, t.verdicts.as_ref().is_none_or(|v| v.adopt_rate.is_none()), &esc(&adopt_n)),
    ]
    .join("");
    let mut facts_sep: Vec<String> = Vec::new();
    if o.retention {
        let k = &t.effect.kept;
        facts_sep.push(fact(
            "kept",
            "AI の変更の残存(VCS の記録。まとまり)",
            &k.rate.map_or_else(|| "—".to_string(), |r| esc(&percent(r, 1.0))),
            k.rate.is_none(),
            &format!("{}。残っているかの記録で、良し悪しではありません", esc(&kept_scope_text(k, v.summary.retention_min))),
        ));
    }
    // 経過(稼働時間帯): タイムスタンプと稼働時間帯から数えた経過。申告の実稼働時間とは別物なので名前で分け、申告があるときは参考に下げる
    facts_sep.push(fact(
        "work",
        "経過(稼働時間帯)",
        &t.work_ms.map_or_else(|| "—".to_string(), |ms| esc(&hours_text(ms / 3_600_000.0))),
        t.work_ms.is_none(),
        if rep.actual_hours.is_some() { "参考。待ち・並行を含む経過(主は申告の実稼働時間)" } else { "待ち・並行を含む経過。比に入れません" },
    ));
    let summary = format!(
        "<div class=\"eff\" data-testid=\"task-summary\" data-reported=\"{}\"><div class=\"eff-main\">{hero}<div class=\"eff-right\"><div class=\"facts\">{facts_top}</div><div class=\"facts sep\">{}</div></div></div></div>",
        if any_reported { "on" } else { "off" },
        facts_sep.join("")
    );
    let reported_more = if any_reported {
        format!(
            "<p>「申告」の札の値は、作業者が管理ツールに入れた時間です(記録でも LLM の推定でもありません)。「人手でやった場合(申告)」は推定人手工数、「AI を使って終えるまで(申告)」は実稼働時間で、比と浮いた時間は申告どうしで出します。LLM の推定や記録と 1 つの点数にはしません。タスクのタブの合計は、2 つの申告がそろった完了タスクだけで数えます{}。</p>",
            match reported_why_text(&v.summary.reported) {
                w if w.is_empty() => String::new(),
                w => format!("(今は{w})"),
            }
        )
    } else {
        String::new()
    };
    let ratio_base = if t.effect.ratio.is_some() { format!("このタスクの比は、推定と実働の記録がある {} セッションのタスクの値どうしです。", int_u(t.effect.ratio_sessions)) } else { String::new() };
    let summary_more = format!(
        "<p>「人手でやった場合(LLM の推定)」は紐づいたセッションの推定人手工数の合計、「AI が動いた時間(記録)」は同じセッションの実働の合計で、いくつかのタスクに紐づいたセッションはタスクの数で等分しています。比(推定人手工数(LLM の推定)÷ AI の実働(記録))は概況の「効いているか」のタスク単位と同じ物差しで、比べられる完了タスクで、紐づいたセッションのすべてに実働の記録があり、推定と実働の記録の両方があるセッションが下限以上のときだけ出します。AI の実働が分・秒で書くほど短いときは、比に注意を添えます(倍率として読まないでください)。{ratio_base}値の下の細い棒は、LLM の推定と記録の組で同じ物差しです(申告の組は別の物差し)。</p>{reported_more}<p>費用の目安は AIU の記録を 1 AIU = $0.01 で換算した定価の目安で、請求額ではありません。採用率は依頼ごとの LLM の判定、AI の変更の残存は VCS の記録で、別の数え方です(1 つの点数にしません)。経過(稼働時間帯)は、紐づいた最初のセッションの開始から完了の確認までのうち稼働時間帯に入る時間で、待ちやほかの作業を含むので、比には入れていません。</p>"
    );

    // 着手から完了までの流れ
    let mut phases: Vec<PhaseTally> = vec![PhaseTally::default(); PHASES.len()];
    // 工程の表に入らない判定(依頼ごとの記録の無い依頼の判定。1 セッション 200 依頼を超えた分や、データベースだけのセッション)。
    // 要約のカードの採用率(紐づいたセッションの判定すべて)とは、この分だけ違う
    let (mut outside, mut outside_work) = (0_i64, 0_i64);
    // このタスクで起きたこと(流れの先頭の要約): 詰まり・直し・不採用・的外れの依頼と、いちばん多い原因
    let mut story = Story::default();
    let mut flow = String::new();
    for (si, s) in o.sessions.iter().enumerate() {
        let sno = si + 1;
        let r = s.record;
        let rows = session_turns(r);
        story.with_rows |= !rows.is_empty();
        story.judged |= s.verdicts.is_some_and(|m| !m.is_empty());
        let ledger: &[ToolFailure] = r.analysis.failures.as_deref().unwrap_or(&[]);
        let breakdown = r.analysis.failures.as_deref().map(crate::detail::failure_breakdown);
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
        // 詰まり・直し・不採用・的外れのあった依頼の詳細(畳んだ中に 1 行ずつ)
        let mut details: Vec<String> = Vec::new();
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
            let at = format!("S{sno} {n}");
            let turn_lines = breakdown.as_ref().and_then(|b| b.get(&(row.index as i64 - 1)));
            if stuck {
                stuck_at.push(n.clone());
                story.stuck.push(at.clone());
                story.add_causes(row, turn_lines.map(Vec::as_slice));
            }
            // 判定の扱い(確信度の低い判定は数えない)
            let notable = verdict.filter(|x| !low && matches!(x.outcome, "fix_content" | "fix_style" | "rejected" | "off_target"));
            if let Some(x) = notable {
                match x.outcome {
                    "fix_content" | "fix_style" => {
                        fix_at.push(n.clone());
                        story.fix.push(at.clone());
                    }
                    "rejected" => {
                        rejected_at.push(n.clone());
                        story.rejected.push(at.clone());
                    }
                    _ => story.off_target.push(at.clone()),
                }
                if let Some(m) = x.mismatch {
                    *story.mismatch.entry(mismatch_label(m)).or_insert(0) += 1;
                }
            }
            if stuck || notable.is_some() {
                details.push(turn_detail(row, &n, stuck, turn_lines.map(Vec::as_slice), ledger, notable));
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
        // セッションの LLM の判定(要約と成果)。判定が無ければ何も出さない
        let (judge_line, judge_more) = s.judgment.map(session_judgment).unwrap_or_default();
        let more = if details.is_empty() && judge_more.is_empty() {
            String::new()
        } else {
            format!(
                "<details class=\"flow-more\" data-testid=\"task-flow-more\"><summary>{}</summary>{judge_more}{}</details>",
                if details.is_empty() { "判定の理由".to_string() } else { format!("詰まり・直しの詳細({} 件)", int_u(details.len())) },
                if details.is_empty() { String::new() } else { format!("<ul class=\"flow-turns\">{}</ul>", details.join("")) }
            )
        };
        flow.push_str(&format!(
            "<li class=\"flow-s\" data-session=\"{}\"><div class=\"flow-h\"><span class=\"flow-no\">S{sno}</span><a href=\"../sessions/{}\">{}</a>{counted}<span class=\"flow-when\">開始 {}・実働 {}</span></div><p class=\"flow-sum\" data-testid=\"task-flow-sum\">{}</p>{judge_line}{}{more}</li>",
            esc(&r.id),
            esc(&detail_file_name(&r.id)),
            esc(&s.name),
            r.created_at.as_deref().map_or_else(|| missing("記録なし"), |x| esc(&date_time_n(Some(x)))),
            esc(&duration(r.active_ms, "記録なし")),
            sum_line,
            if strip.is_empty() { String::new() } else { format!("<ol class=\"strip\" aria-label=\"依頼ごとの工程と扱い\">{strip}</ol>") }
        ));
    }
    let flow_html = if o.sessions.is_empty() {
        "<p class=\"note\">紐づいたセッションはありません。</p>".to_string()
    } else {
        format!("{}<ol class=\"flow\" data-testid=\"task-flow\">{flow}</ol>", story.html())
    };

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
            "<p class=\"note\" data-testid=\"task-phases-outside\">依頼ごとの記録の無い依頼の判定 {} 件(うち判定できた作業の依頼 {} 件)は、表の合計に入れていません(要約の採用率には入っています)。</p>",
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

    // 節(見出しの下に 1 文、続きは「読み方」。more は「読み方」に置く HTML(段落ごとに <p>))
    let section = |id: &str, h: &str, lead: &str, more: &str, body: &str| -> String {
        format!(
            "<section class=\"section\" id=\"{id}\" aria-labelledby=\"{id}-h\"><div class=\"section-head{}\"><h2 id=\"{id}-h\">{}</h2>{}{}</div>{body}</section>",
            if more.is_empty() { "" } else { " explained" },
            esc(h),
            if lead.is_empty() { String::new() } else { format!("<p>{lead}</p>") },
            if more.is_empty() { String::new() } else { explain(h, more) }
        )
    };
    let flow_more = format!(
        "<p>「このタスクで起きたこと」は、詰まり{}のあった依頼の場所(S は下の並びのセッションの番号、# は依頼の番号)と、いちばん多い原因です。原因(規則)は、詰まった依頼のツールの失敗の要因・拒否・中断・エラー・再編集・文脈圧縮の回数で数えます。</p><p>工程はその依頼で使ったツールから決めたもの(規則)、詰まりは失敗・拒否・中断・エラー・再編集・文脈圧縮のあった依頼(規則)です。{}詳細の中のエラーは、ログのエラー文の最初の行を短くしたもので、秘密らしい文字列は伏せてあります。全文と依頼文は、セッションの詳細ページ(依頼ごとの経過・失敗と拒否)にあります。依頼ごとの記録は 1 セッション 200 依頼までです。</p>",
        if o.verdicts { "・直し・不採用・的外れ" } else { "" },
        if o.verdicts { "扱い(採用・直し・不採用など)と合わなかった点・判定の理由は、LLM が決めた推定です。確信度の低い判定は「確度低」と添え、数には入れません。" } else { "" }
    );
    let phase_more = format!(
        "<p>依頼ごとの記録の工程(規則)ごとに数えます。{}普段の工程(LLM が当てはめたもの)とは別の分け方です。</p>{}",
        if o.verdicts { format!("採用率は、そのまま採用 ÷ 判定できた作業の依頼で、分母が {} 件に届かない行は「—」です。", int_n(vmin as f64)) } else { String::new() },
        if outside > 0 { "<p>依頼ごとの記録の無い依頼(1 セッション 200 依頼を超えた分や、データベースだけのセッション)の判定は、工程が決まらないので表の合計に入れていません。要約の採用率はそれも含めた値なので、合計の行の採用率と違うことがあります。</p>" } else { "" }
    );
    let parts = [
        section("t-summary", "要約", "値はタスクのタブの表と同じです(集計したときの値)。", &summary_more, &summary),
        section("t-flow", "着手から完了までの流れ", "紐づいたセッションを開始の順に並べます。", &flow_more, &flow_html),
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
        let task = TaskInfo { id: "T".into(), name: "架空".into(), status: "Open".into(), done: false, done_at: None, done_observed: false, done_at_source: None, done_date: None, missing: false, start_hint: None, actual_hours: None, estimate_hours: None };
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
            sessions: vec![TaskPageSession { record: &r, summary: &summary, verdicts: Some(&verdicts), counted_k: 1, name: "s1".into(), judgment: None }],
            retention: false,
            verdicts: true,
        });
        assert!(html.contains("依頼ごとの記録の無い依頼の判定 3 件(うち判定できた作業の依頼 2 件)は、表の合計に入れていません"), "{html}");
        assert_eq!(view.items[0].effect.cost.with_aiu, 0);
        assert!(html.contains("data-testid=\"task-metric-cost\"") && !html.contains("task-cost-partial"));
    }

    fn empty_record(id: &str) -> SessionRecord {
        let mut it = std::iter::empty();
        let ws = atlas_core::types::WorkspaceInfo { created_at: Some("2026-11-23T01:00:00Z".into()), ..Default::default() };
        atlas_core::normalize::normalize_session(atlas_core::normalize::NormalizeInput { id: id.into(), has_dir: None, workspace: Some(&ws), db: Default::default(), events: Some(&mut it), wiki_classifier: None }).unwrap()
    }

    fn view_of(task: crate::tasks::metrics::TaskInfo, sids: &[&str]) -> TasksView {
        use crate::tasks::hours::WorkHours;
        use crate::tasks::metrics::{compute_task_metrics, SessionFacts};
        let facts: std::collections::HashMap<String, SessionFacts> = sids.iter().map(|s| (s.to_string(), SessionFacts { start_ms: None, active_ms: Some(3_600_000.0), human: None, extra: Default::default(), retention: None })).collect();
        let links: Vec<_> = sids.iter().map(|s| (s.to_string(), task.id.clone(), crate::tasks::links::LinkSource::Manual)).collect();
        let (items, summary) = compute_task_metrics(std::slice::from_ref(&task), &links, &facts, &WorkHours::default());
        TasksView { configured: true, origin: "local", file: None, observed_at: None, work_hours: (&WorkHours::default()).into(), warnings: vec![], items, links: indexmap::IndexMap::new(), summary, scoped: false }
    }

    fn info(id: &str) -> crate::tasks::metrics::TaskInfo {
        crate::tasks::metrics::TaskInfo { id: id.into(), name: "架空".into(), status: "Open".into(), done: false, done_at: None, done_observed: false, done_at_source: None, done_date: None, missing: false, start_hint: None, actual_hours: None, estimate_hours: None }
    }

    /// 流れの先頭の「このタスクで起きたこと」: 詰まり・直し・不採用の場所と、いちばん多い原因(規則)と合わなかった点(LLM)。
    /// 詰まった依頼の詳細(失敗したツールと回数・拒否・中断の別・エラーの要旨。秘密らしい文字列は伏せる)と、判定の理由は畳んだ中に。
    /// セッションの判定(要約と成果)は、判定があるときだけ出す
    #[test]
    fn story_stuck_details_and_llm_reasons() {
        use atlas_core::tables::TurnVerdict;
        use atlas_core::types::{FailureKind, FailureNext, NextKind, ToolFailure, TurnStats};
        let mut r = empty_record("s1");
        #[allow(clippy::redundant_closure)]
        let stats = |f: i64, d: i64, a: i64| TurnStats { tool_failures: f, denied: d, aborts: a, tools: 3, ..Default::default() };
        r.analysis.turn_stats = Some(vec![stats(0, 0, 0), stats(2, 1, 1), stats(0, 0, 0)]);
        r.analysis.requests = vec!["一つ目".into(), "二つ目".into(), "三つ目".into()];
        r.analysis.turn_ms = vec![None; 3];
        r.analysis.turn_active_ms = vec![None; 3];
        let fail = |tool: &str, kind: FailureKind, cause: Option<&str>, error: &str| ToolFailure {
            tool: tool.into(),
            kind,
            cause: cause.map(str::to_string),
            error: error.into(),
            args: None,
            mcp_server: None,
            mcp_tool: None,
            mcp_config_source: None,
            model: None,
            started_at: None,
            duration_ms: None,
            turn: Some(1),
            agent: None,
            agent_call: None,
            next: FailureNext { kind: NextKind::User, tool: None, outcome: None, retry: None },
            group: String::new(),
        };
        let token = format!("ghp_{}", "a".repeat(36));
        r.analysis.failures = Some(vec![
            fail("view", FailureKind::Failure, Some("not_found"), &format!("not found: x.ts\n詳しい続き {token}")),
            fail("view", FailureKind::Failure, Some("not_found"), &format!("token {token} が違います")),
            fail("powershell", FailureKind::Denied, None, ""),
        ]);
        let mut verdicts = TurnVerdicts::new();
        let v = |turn: f64, outcome: &'static str, mismatch: Option<&'static str>, confidence: f64, note: &str| TurnVerdict { turn, kind: "task", outcome, mismatch, phase: "実装".into(), confidence, note: note.into() };
        verdicts.insert(turn_key(1.0), v(1.0, "as_is", None, 0.8, ""));
        verdicts.insert(turn_key(2.0), v(2.0, "fix_content", Some("quality"), 0.8, "直してほしいと言われた"));
        // 確信度の低い判定は数えない
        verdicts.insert(turn_key(3.0), v(3.0, "rejected", Some("requirement"), 0.1, "低い"));
        let view = view_of(info("T"), &["s1"]);
        let wiki = crate::summarize::WikiPageIndex::of([&r]);
        let summary = crate::summarize::summarize(&r, None, &wiki);
        let judgment = JudgmentSummary { completed: Some(true), quality: Some(4.0), rework: Some(1.0), task_summary: Some("一覧の表示を直した".into()), outcome_rationale: Some("確かめて終えている".into()), ..Default::default() };
        fn page_of(r: &SessionRecord, summary: &SessionSummary, view: &TasksView, verdicts: Option<&TurnVerdicts>, judgment: Option<&JudgmentSummary>) -> String {
            render_task_html(&TaskPageOptions {
                css: "",
                code: "c",
                generated_at: "2026-11-30T00:00:00.000Z",
                view,
                task: &view.items[0],
                sessions: vec![TaskPageSession { record: r, summary, verdicts, counted_k: 1, name: "s1".into(), judgment }],
                retention: false,
                verdicts: verdicts.is_some(),
            })
        }
        let page = |verdicts: Option<&TurnVerdicts>, judgment: Option<&JudgmentSummary>| page_of(&r, &summary, &view, verdicts, judgment);
        let html = page(Some(&verdicts), Some(&judgment));
        assert!(html.contains("<h3>このタスクで起きたこと</h3>"), "{html}");
        assert!(html.contains("詰まり 1 件(S1 #2)・直し 1 件(S1 #2)"), "{html}");
        assert!(!html.contains("不採用 1 件"), "{html}");
        assert!(html.contains("いちばん多い原因(規則): ツールの失敗(対象が見つからない)(2 回)"), "{html}");
        assert!(html.contains(&format!("合わなかった点でいちばん多いもの(LLM の判定): {}(1 件)", mismatch_label("quality"))), "{html}");
        // 詰まった依頼の詳細: ツールと回数、拒否・中断の別、エラーの要旨(最初の行。秘密らしい文字列は伏せる)
        assert!(html.contains("詰まり: view 失敗(対象が見つからない)×2・powershell 拒否×1・中断 1。エラー: 「not found: x.ts」「token [伏せました: GitHub トークン] が違います」"), "{html}");
        assert!(!html.contains(&token));
        assert!(html.contains(&format!("LLM の判定: {}(合わなかった点: {})。直してほしいと言われた", atlas_core::turns::outcome_label("fix_content"), mismatch_label("quality"))), "{html}");
        assert!(html.contains("詰まり・直しの詳細(1 件)"), "{html}");
        // セッションの判定: 達成・質・手戻りと要約、理由は畳んだ中に
        assert!(html.contains("LLM の判定: 達成・質 4 / 5・手戻り 1 / 5。一覧の表示を直した"), "{html}");
        assert!(html.contains("成果の判定の理由(LLM): 確かめて終えている"), "{html}");
        // 判定が無ければ、LLM のことは何も出さない(判定を促す 1 行も出さない)。詰まりの詳細は出す
        let html = page(None, None);
        assert!(html.contains("詰まり 1 件(S1 #2)") && !html.contains("直し 1 件"), "{html}");
        assert!(["task-flow-judge", "task-flow-verdict", "task-flow-why", "task-story-mismatch"].iter().all(|k| !html.contains(&format!("data-testid=\"{k}\""))), "{html}");
        assert!(html.contains("data-testid=\"task-flow-stuck\""));
        // 何も無ければ 1 行
        let mut calm = r.clone();
        calm.analysis.turn_stats = Some(vec![stats(0, 0, 0)]);
        calm.analysis.failures = Some(vec![]);
        let html = page_of(&calm, &summary, &view, None, None);
        assert!(html.contains("<p>詰まりはありません。</p>"), "{html}");
        // 判定を取り込んであっても、このタスクのセッションに判定が無ければ、直し・不採用のことは言わない
        let html = page_of(&calm, &summary, &view, Some(&TurnVerdicts::new()), None);
        assert!(html.contains("<p>詰まりはありません。</p>"), "{html}");
        let mut one = TurnVerdicts::new();
        one.insert(turn_key(1.0), v(1.0, "as_is", None, 0.8, ""));
        let html = page_of(&calm, &summary, &view, Some(&one), None);
        assert!(html.contains("<p>詰まり・直し・不採用はありません。</p>"), "{html}");
    }

    /// 申告の時間: どのタスクにも申告があれば、要約に申告の欄(人手・実稼働・申告どうしの比と浮いた時間)を出し、
    /// 経過は「経過(稼働時間帯)」の名前で参考に下げる。申告の無いタスクは「申告なし」。どのタスクにも無ければ欄を出さない
    #[test]
    fn reported_cards() {
        let r = empty_record("s1");
        let wiki = crate::summarize::WikiPageIndex::of([&r]);
        let summary = crate::summarize::summarize(&r, None, &wiki);
        let html_of = |t: crate::tasks::metrics::TaskInfo| {
            let view = view_of(t, &["s1"]);
            render_task_html(&TaskPageOptions { css: "", code: "c", generated_at: "2026-11-30T00:00:00.000Z", view: &view, task: &view.items[0], sessions: vec![TaskPageSession { record: &r, summary: &summary, verdicts: None, counted_k: 1, name: "s1".into(), judgment: None }], retention: false, verdicts: false })
        };
        let html = html_of(crate::tasks::metrics::TaskInfo { estimate_hours: Some(6.0), actual_hours: Some(2.0), ..info("T") });
        // 申告があれば、時間の組は 2 × 2(人手: 申告 | LLM の推定、AI: 申告 | 記録)。画面の EffectHours と同じ並びと札
        assert!(html.contains("<div class=\"times four\" data-testid=\"task-summary-times\">"), "{html}");
        let order: Vec<usize> = ["task-summary-time-reported-human", "task-summary-time-human", "task-summary-time-reported-actual", "task-summary-time-ai"].iter().map(|k| html.find(&format!("data-testid=\"{k}\"")).unwrap_or_else(|| panic!("{k}"))).collect();
        assert!(order.windows(2).all(|w| w[0] < w[1]), "{order:?}");
        assert!(html.contains("人手でやった場合(申告)<span class=\"dec-tag\">申告</span>"));
        assert!(html.contains("<span class=\"bar dec\""));
        assert!(html.contains("推定人手工数(申告)÷ 実稼働時間(申告)"));
        assert!(html.contains(&format!("<strong data-testid=\"task-summary-reported-ratio\">3{}倍</strong>", crate::effort_ratio::NB)), "{html}");
        assert!(html.contains("浮いた時間(申告)<strong data-testid=\"task-reported-saved\">4 時間</strong>"), "{html}");
        assert!(html.contains("推定人手工数(LLM の推定)÷ AI の実働(記録)"));
        assert!(html.contains("経過(稼働時間帯)") && !html.contains("着手から完了まで(稼働時間)"));
        // 片方だけ
        let html = html_of(crate::tasks::metrics::TaskInfo { estimate_hours: Some(6.0), ..info("T") });
        assert!(html.contains("申告なし") && html.contains("2 つの申告がそろうと出ます"), "{html}");
        // どれにも無ければ 2 つの時間だけ(申告の欄を出さない)
        let html = html_of(info("T"));
        assert!(!html.contains("task-summary-time-reported") && !html.contains("dec-tag") && html.contains("<div class=\"times\" data-testid=\"task-summary-times\">"));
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
