//! セッション詳細ページ(out/sessions/<id>.html。packages/report/src/detail.ts の移植)。軽量な静的 HTML(スクリプトは配色の選択を読む数行だけ)。
//! atlas.html と同じ base.css を埋め込み、同じ見た目(共通のトークンと部品)にする。

use crate::aggregate::{friction_total, is_low_confidence, LOW_CONFIDENCE};
use crate::effort_ratio::{hours_pair_text, ratio_range_text, ratio_text, short_active, NB, SHORT_ACTIVE_TEXT};
use crate::exec::{quantiles_of, EFFORT_ORDER, INITIATOR_ORDER, MODE_ORDER, UNKNOWN_KEY};
use crate::exec_labels::{effort_label, error_type_label, initiator_label, mode_label, subagent_failure_label, todo_status_label, TODO_STATUS_ORDER};
use crate::filter::{coverage_of, encode_uri_component};
use crate::format::{date_time, date_time_n, dec_n, duration, int_n, model_label, ms_label, percent, truncate};
use crate::html::esc;
use crate::icons::{explain, CHECK, WARN};
use crate::insights::clean_heading;
use crate::judgment_labels::{backend_label, category_label, confidence_label, effect_label};
use crate::library::skill_anchor;
use crate::memo_render::MEMO_CSS;
use crate::page_nav::{page_head, render_rail, render_top, NavGroup, NavItem, NavLink, PageNavOptions, NAV_JS, STATIC_CSS};
use crate::project_label::short_project_label;
use crate::retention::{mode_label as eval_mode_label, place_label, reason_label, status_label, vcs_label, RetentionMeta, STATUSES};
use crate::types::JudgmentSummary;
use atlas_core::classify::relative_inside;
use atlas_core::collate::locale_compare;
use atlas_core::js::{self, JsMap};
use atlas_core::jsdate;
use atlas_core::jsnum::to_fixed;
use atlas_core::tables::{call_outcome_label, next_kind_label, TurnVerdicts};
use atlas_core::tool_failure::{failure_cause_label, sorted_causes};
use atlas_core::turns::{mismatch_label, outcome_label, phase_label, request_kind_label, session_turns};
use atlas_core::failure_ledger::MAX_ROWS;
use atlas_core::types::{AgentStatus, CallOutcome, FailureKind, NextKind, ToolFailure, InstructionFile, InstructionInjection, InstructionScope, LineChanges, LineNote, LineSource, ProjectSource, SessionRecord, SessionTests, SessionTokens, SkillTrigger, SkillVia, TimelineEntry, TimelineKind, TokenCounts, TokenSource};
use atlas_core::vcs::{RevisionSource, VcsKind};
use atlas_core::vcs_retention::{hunk_repo_values, HunkRetention, Outcome, RepoRetention, SessionRetention};
use atlas_core::wiki::{WikiState, WIKI_NOT_COUNTED, WIKI_NO_RECORD};
use serde_json::Value;
use std::cmp::Ordering;
use std::collections::HashSet;

pub fn source_label(s: TokenSource) -> &'static str {
    match s {
        TokenSource::Db => "session-store.db の明細",
        TokenSource::Events => "events.jsonl の usage_record",
        TokenSource::DbEvents => "DB の明細 + usage_record で補完",
        TokenSource::Shutdown => "セッション終了時の累計(shutdown)",
        TokenSource::Partial => "出力トークンのみ(入力は推計不可)",
        TokenSource::None => "トークン記録なし",
    }
}

pub fn project_source_label(s: ProjectSource) -> &'static str {
    match s {
        ProjectSource::Repository => "記録の repository",
        ProjectSource::GitRemote => "git の origin から",
        ProjectSource::Path => "作業フォルダのパス",
        ProjectSource::Home => "ホームディレクトリ",
        ProjectSource::Temp => "一時フォルダ",
        ProjectSource::AtlasJudge => "atlas の判定実行",
        ProjectSource::Unknown => "手掛かりなし",
    }
}

fn lines_source_label(s: LineSource) -> &'static str {
    match s {
        LineSource::Shutdown => "終了時の累計(codeChanges)",
        LineSource::Tools => "ツールごとの行数の合計",
        LineSource::None => "記録なし",
    }
}

/// 変更行数の欄の注記(出所と、記録が欠けている理由 lines.note)
pub fn lines_note_text(lines: &LineChanges) -> String {
    let none = lines.source == LineSource::None;
    match lines.note {
        Some(LineNote::SubagentEdits) => {
            if none { "サブエージェントの変更は数えられない".into() } else { format!("{}(サブエージェントの変更は数えられない)", lines_source_label(lines.source)) }
        }
        Some(LineNote::EmptyShutdown) => {
            if none { "終了時の codeChanges が空(0 行・ファイル 0 件)で、ツールの行数も無い".into() } else { format!("{}(終了時の codeChanges が空のため)", lines_source_label(lines.source)) }
        }
        None => {
            if none { "codeChanges もツールの行数も無い".into() } else { lines_source_label(lines.source).into() }
        }
    }
}

fn kind_name(k: TimelineKind) -> &'static str {
    match k {
        TimelineKind::User => "user",
        TimelineKind::Tools => "tools",
        TimelineKind::Agent => "agent",
        TimelineKind::Skill => "skill",
        TimelineKind::Compaction => "compaction",
        TimelineKind::Abort => "abort",
        TimelineKind::Error => "error",
        TimelineKind::TaskComplete => "task_complete",
        TimelineKind::Shutdown => "shutdown",
    }
}

fn kind_label(k: TimelineKind) -> &'static str {
    match k {
        TimelineKind::User => "依頼",
        TimelineKind::Tools => "ツール",
        TimelineKind::Agent => "エージェント",
        TimelineKind::Skill => "skill",
        TimelineKind::Compaction => "文脈圧縮",
        TimelineKind::Abort => "中断",
        TimelineKind::Error => "エラー",
        TimelineKind::TaskComplete => "完了",
        TimelineKind::Shutdown => "終了(shutdown)",
    }
}

fn missing(text: &str) -> String {
    format!("<span class=\"missing-value\">{}</span>", esc(text))
}

fn n(v: Option<f64>) -> String {
    match v {
        None => missing("記録なし"),
        Some(v) => esc(&int_n(v)),
    }
}

fn int_i(v: i64) -> String {
    esc(&int_n(v as f64))
}

fn field(k: &str, v: &str, note: &str) -> String {
    field_k(&esc(k), v, note)
}

/// 項目名が HTML のもの(「推定」の札を添えるなど)
fn field_k(k: &str, v: &str, note: &str) -> String {
    format!("<div class=\"field\"><span class=\"k\">{k}</span><span class=\"v\">{v}</span>{}</div>", if note.is_empty() { String::new() } else { format!("<span class=\"n\">{note}</span>") })
}

/// 欄の値に入る長い言葉(いくつかの名前の並び・ID・長いモデル名)は、欄の値の大きさにせず 1 段小さい字にする(detail.css の .field .small)
fn small(text: &str) -> String {
    format!("<span class=\"small\">{}</span>", esc(text))
}

/// 比べる版の短い言葉(欄の値)。決まった日数後の版は日数が分かれば「7 日後の版」。説明(セッションの終わりから…)は補足に書く
fn eval_mode_short(mode: atlas_core::vcs::EvalMode, lag_days: Option<i64>) -> String {
    use atlas_core::vcs::EvalMode;
    match (mode, lag_days) {
        (EvalMode::Fixed, Some(n)) => format!("{} 日後の版", int_n(n as f64)),
        (EvalMode::Fixed, None) => "決まった日数後の版".into(),
        // 今の作業ツリー・最後に取り込んだ版は、元の言葉が短いのでそのまま
        _ => eval_mode_label(mode).into(),
    }
}

/// 概要の指標カード(atlas.html の概況の指標カードと同じ作法: 角 12px の面、薄墨の項目名、大きな値、淡墨の補足 1 行)。
/// k は描いた HTML(「推定」の札を含むことがある)。off は値が記録なし・未判定などのとき(淡墨にして、0 や値と見分ける)
fn metric(testid: &str, k: &str, v: &str, off: bool, note: &str) -> String {
    format!(
        "<div class=\"metric\" data-testid=\"detail-metric-{testid}\"><span class=\"k\">{k}</span><span class=\"v{}\">{v}</span>{}</div>",
        if off { " off" } else { "" },
        if note.is_empty() { String::new() } else { format!("<span class=\"n\">{note}</span>") }
    )
}

/// 描いた節の見出し(表題の下の「ページ内の移動」に使う)
#[derive(Default)]
struct Sections {
    seq: usize,
    index: Vec<(String, String)>,
}

impl Sections {
    fn section(&mut self, title: &str, body: &str, lead: &str) -> String {
        self.section_more(title, body, lead, "")
    }

    /// 説明の長い節: 見出しの下には lead(最初の 1 文)だけを見せ、続き more は「読み方」(details.explain)に畳む。
    /// more は描いた HTML の文(段落ごとに p で包む)。空なら畳むものは無い
    fn section_more(&mut self, title: &str, body: &str, lead: &str, more: &str) -> String {
        self.seq += 1;
        let id = format!("sec-{}", self.seq);
        self.index.push((id.clone(), title.to_string()));
        format!(
            "<section class=\"section\" id=\"{id}\" aria-labelledby=\"{id}-h\"><div class=\"section-head{}\"><h2 id=\"{id}-h\">{}</h2>{}{}</div>{body}</section>",
            if more.is_empty() { "" } else { " explained" },
            esc(title),
            if lead.is_empty() { String::new() } else { format!("<p>{lead}</p>") },
            if more.is_empty() { String::new() } else { explain(title, &format!("<p>{more}</p>")) }
        )
    }
}

fn skill_location(l: &str) -> &str {
    match l {
        "user" => "ユーザー",
        "project" => "プロジェクト",
        "builtin" => "組み込み",
        other => other,
    }
}

/// このセッションの skill の表: 使えたもの(<available_skills>)と、一覧に無いが呼んだもの。呼んだものを先に、回数の多い順。
/// 一覧が記録に無い版では呼んだものだけ
fn skills_in_session(r: &SessionRecord, library_href: Option<&str>, has_page: &dyn Fn(&str) -> bool) -> String {
    let mut calls: JsMap<i64> = JsMap::new();
    for s in &r.skills {
        calls.inc(&s.name, 1);
    }
    let avail = r.available_skills.as_ref().and_then(|x| x.as_ref());
    let listed: HashSet<&str> = avail.map(|a| a.iter().map(|s| s.name.as_str()).collect()).unwrap_or_default();
    struct Row<'a> {
        name: &'a str,
        place: String,
        n: i64,
    }
    let mut rows: Vec<Row> = Vec::new();
    for s in avail.into_iter().flatten() {
        let place = match s.location.as_deref() {
            Some(l) if !l.is_empty() => skill_location(l).to_string(),
            _ => "不明".into(),
        };
        rows.push(Row { name: &s.name, place, n: calls.get(&s.name).copied().unwrap_or(0) });
    }
    for (name, n) in calls.js_entries() {
        if !listed.contains(name.as_str()) {
            rows.push(Row { name, place: if avail.is_some() { "一覧に無し".into() } else { "—".into() }, n: *n });
        }
    }
    rows.sort_by(|a, b| b.n.cmp(&a.n));
    let used = avail.map(|a| a.iter().filter(|s| calls.contains_key(&s.name)).count()).unwrap_or(0);
    let outside = calls.keys().filter(|k| !listed.contains(k.as_str())).count();
    let head = match avail {
        Some(a) => format!(
            "<p class=\"note\">使えた skill {} 件(システムメッセージの一覧)、うち呼んだもの {} 件。{}</p>",
            int_i(a.len() as i64),
            int_i(used as i64),
            if outside > 0 { format!("一覧に無い skill を {} 件呼んでいます。", int_i(outside as i64)) } else { String::new() }
        ),
        None => format!(
            "<p class=\"note\">使えた skill の一覧はこのセッションの記録にありません(Copilot CLI 1.0.77 より前の版や copilot -p では残りません)。{}</p>",
            if calls.is_empty() { "skill の呼び出しもありません。" } else { "呼んだ skill だけを載せます。" }
        ),
    };
    if rows.is_empty() {
        return head;
    }
    let link = |name: &str, n: i64| -> String {
        match library_href {
            Some(h) if n > 0 && has_page(name) => format!("<a href=\"{}#{}\">{}</a>", esc(h), esc(&skill_anchor(name)), esc(name)),
            _ => esc(name),
        }
    };
    let body: String = rows
        .iter()
        .map(|x| {
            format!(
                "<tr{}><td>{}</td><td>{}</td><td class=\"num\">{}</td></tr>",
                if x.n > 0 { " class=\"called\"" } else { "" },
                link(x.name, x.n),
                esc(&x.place),
                if x.n > 0 { int_i(x.n) } else { "<span class=\"missing-value\">—</span>".into() }
            )
        })
        .collect();
    format!("{head}<div class=\"table-scroll\"><table class=\"ledger\" data-testid=\"session-skills\"><thead><tr><th scope=\"col\">skill</th><th scope=\"col\">置き場所</th><th scope=\"col\" class=\"num\">呼んだ回数</th></tr></thead><tbody>{body}</tbody></table></div>")
}

/// 表の中の割合の棒(記録の値なので濃い塗り)。読み上げには出さない(同じ行に数がある)
fn bar(v: f64, max: f64) -> String {
    format!("<span class=\"tbar\" style=\"width:{}%\" aria-hidden=\"true\"></span>", to_fixed((v / max) * 100.0, 1))
}

fn count_table(rows: &[(String, i64)], key_label: &str, value_label: &str, empty: &str) -> String {
    if rows.is_empty() {
        return format!("<p class=\"note\">{}</p>", esc(empty));
    }
    let max = rows.iter().map(|r| r.1).max().unwrap_or(1).max(1) as f64;
    let body: String = rows.iter().map(|(k, v)| format!("<tr><th scope=\"row\">{}</th><td class=\"num\">{}</td><td class=\"barcol\">{}</td></tr>", esc(k), int_i(*v), bar(*v as f64, max))).collect();
    format!(
        "<div class=\"table-scroll\"><table class=\"ledger\"><thead><tr><th scope=\"col\">{}</th><th scope=\"col\" class=\"num\">{}</th><th scope=\"col\" class=\"barcol\"><span class=\"sr-only\">割合</span></th></tr></thead><tbody>{body}</tbody></table></div>",
        esc(key_label),
        esc(value_label)
    )
}

/// `entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))`
fn by_count_then_name(m: &JsMap<i64>) -> Vec<(String, i64)> {
    let mut rows: Vec<(String, i64)> = m.js_entries().into_iter().map(|(k, v)| (k.clone(), *v)).collect();
    rows.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| locale_compare(&a.0, &b.0)));
    rows
}

/// ツール別の回数と結果(成功・失敗・拒否)。MCP ツールはサーバー名を添える
fn tool_table(r: &SessionRecord) -> String {
    let rows = by_count_then_name(&r.tools.by_name);
    if rows.is_empty() {
        return "<p class=\"note\">ツール呼び出しはありません。</p>".into();
    }
    let mut server_of: std::collections::HashMap<&str, &str> = std::collections::HashMap::new();
    for (server, by_tool) in r.tools.mcp.js_entries() {
        for tool in by_tool.js_keys() {
            server_of.insert(tool, server);
        }
    }
    let max = rows.iter().map(|x| x.1).max().unwrap_or(1).max(1) as f64;
    let results = &r.tools.results;
    let no_result = |k: &str, calls: i64| -> i64 { results.get(k).map_or(0, |res| (calls - res.success - res.failure - res.denied).max(0)) };
    let any_no_result = rows.iter().any(|(k, v)| no_result(k, *v) > 0);
    let cause_text = |k: &str| -> String { sorted_causes(results.get(k).and_then(|x| x.causes.as_ref())).iter().map(|(c, n)| format!("{} {}", failure_cause_label(c), int_n(*n as f64))).collect::<Vec<_>>().join("・") };
    let any_cause = rows.iter().any(|(k, _)| !cause_text(k).is_empty());
    let body: String = rows
        .iter()
        .map(|(k, v)| {
            let res = results.get(k);
            let nr = no_result(k, *v);
            let ct = if any_cause { cause_text(k) } else { String::new() };
            format!(
                "<tr><th scope=\"row\">{}{}</th><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td>{}{}<td class=\"barcol\">{}</td></tr>",
                esc(k),
                server_of.get(k.as_str()).map(|s| format!(" <span class=\"tag\">MCP: {}</span>", esc(s))).unwrap_or_default(),
                int_i(*v),
                res.map_or_else(|| missing("—"), |x| int_i(x.success)),
                res.map_or_else(|| missing("—"), |x| int_i(x.failure)),
                res.map_or_else(|| missing("—"), |x| int_i(x.denied)),
                if any_no_result { format!("<td class=\"num\">{}</td>", if nr != 0 { int_i(nr) } else { missing("—") }) } else { String::new() },
                if any_cause { format!("<td>{}</td>", if ct.is_empty() { missing("—") } else { esc(&ct) }) } else { String::new() },
                bar(*v as f64, max)
            )
        })
        .collect();
    format!(
        "<div class=\"table-scroll\"><table class=\"ledger\"><thead><tr><th scope=\"col\">ツール</th><th scope=\"col\" class=\"num\">回数</th><th scope=\"col\" class=\"num\">成功</th><th scope=\"col\" class=\"num\">失敗</th><th scope=\"col\" class=\"num\">拒否</th>{}{}<th scope=\"col\" class=\"barcol\"><span class=\"sr-only\">割合</span></th></tr></thead><tbody>{body}</tbody></table></div>{}",
        if any_no_result { "<th scope=\"col\" class=\"num\">結果なし</th>" } else { "" },
        if any_cause { "<th scope=\"col\">失敗の要因</th>" } else { "" },
        if any_no_result { "<p class=\"note\">結果なし: 呼び出しの開始はあるが、終わり(成功・失敗・拒否)の記録が無いもの(中断など)。</p>" } else { "" }
    )
}

/// 明細のある出所(リクエスト単位の記録)
fn per_request(s: TokenSource) -> bool {
    matches!(s, TokenSource::Db | TokenSource::Events | TokenSource::DbEvents)
}

/// API リクエストの値。明細も終了時の累計の件数も無ければ 0 ではなく記録なし
fn requests_value(t: &SessionTokens) -> String {
    match t.requests {
        Some(v) if per_request(t.source) || t.source == TokenSource::Shutdown => esc(&int_n(v)),
        _ => missing("記録なし"),
    }
}

/// API リクエストの出所(明細 / 終了時の累計 / 無し)
pub fn requests_note(t: &SessionTokens) -> &'static str {
    if per_request(t.source) {
        return "リクエスト単位の明細の件数";
    }
    if t.source == TokenSource::Shutdown {
        return if t.requests.is_none() { "終了時の累計(shutdown)に件数が無い" } else { "終了時の累計(shutdown)の件数" };
    }
    "リクエスト単位の明細も終了時の累計も無い"
}

/// premium request の出所。明細の行に 1 つも値が無ければ終了時の累計で補っている
fn premium_note(t: &SessionTokens) -> &'static str {
    let from_rows = per_request(t.source) && t.by_model.values().any(|m| m.premium_requests.is_some());
    if from_rows { "ユーザー起点のリクエストの倍率の和(明細)" } else { "終了時の累計(shutdown)" }
}

/// 同じ内容(contentHash)の指示文を 1 行にまとめる(ソースのパスがある行 > ファイルを特定できた行 > 先の行 を残し、注入回数は足し、初出は早い方)
pub fn merge_instruction_rows(rows: &[InstructionInjection]) -> Vec<InstructionInjection> {
    let rank = |i: &InstructionInjection| -> i32 {
        if i.source_path.as_deref().is_some_and(|s| !s.is_empty()) {
            2
        } else if i.file != InstructionFile::Unknown {
            1
        } else {
            0
        }
    };
    let mut by_hash: indexmap::IndexMap<&str, InstructionInjection> = indexmap::IndexMap::new();
    for i in rows {
        let Some(cur) = by_hash.get(i.content_hash.as_str()) else {
            by_hash.insert(&i.content_hash, i.clone());
            continue;
        };
        let mut keep = if rank(i) > rank(cur) { i.clone() } else { cur.clone() };
        keep.injections = cur.injections + i.injections;
        let mut firsts: Vec<&String> = [cur.first_seen_at.as_ref(), i.first_seen_at.as_ref()].into_iter().flatten().collect();
        // Date.parse の差で並べる(読めない値は NaN で順が変わらない)
        firsts.sort_by(|a, b| match (jsdate::parse_ms(a), jsdate::parse_ms(b)) {
            (Some(x), Some(y)) => x.cmp(&y),
            _ => Ordering::Equal,
        });
        keep.first_seen_at = firsts.first().map(|s| (*s).clone());
        by_hash.insert(&i.content_hash, keep);
    }
    by_hash.into_values().collect()
}

fn token_row(label: &str, t: &TokenCounts) -> String {
    format!(
        "<tr><th scope=\"row\">{}</th><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td></tr>",
        esc(label),
        n(t.input),
        n(Some(t.output)),
        n(t.cache_read),
        n(t.reasoning),
        n(t.requests)
    )
}

fn token_table(rows: &[(String, &TokenCounts)], key_label: &str) -> String {
    let body: String = rows.iter().map(|(k, t)| token_row(k, t)).collect();
    format!(
        "<div class=\"table-scroll\"><table class=\"ledger\"><thead><tr><th scope=\"col\">{}</th><th scope=\"col\" class=\"num\">入力</th><th scope=\"col\" class=\"num\">出力</th><th scope=\"col\" class=\"num\">キャッシュ読取</th><th scope=\"col\" class=\"num\">推論</th><th scope=\"col\" class=\"num\">リクエスト</th></tr></thead><tbody>{body}</tbody></table></div>",
        esc(key_label)
    )
}

/// 依頼ごとの経過の説明(工程・依頼の種類の決め方と、200 依頼を超えたときの断り)
fn turn_lead(r: &SessionRecord, judged: bool) -> String {
    let n = r.analysis.turn_stats.as_ref().map_or(0, Vec::len) as i64;
    let cut = if n > 0 && r.turns > n { format!("先頭 {} 依頼だけを載せています(全 {} 依頼)。", int_i(n), int_i(r.turns)) } else { String::new() };
    // LLM の判定の列が推定であることは、畳まずに見出しの下に出す(記録の列と混ぜて読まれないように)
    let llm = if judged { "「採用」「合わなかった点」「工程(普段)」の列は LLM の判定(推定)です。" } else { "" };
    format!("{cut}詰まりのあった依頼は、工程の欄に「詰まり」の印を付けています。{llm}")
}

/// 依頼ごとの経過の説明の続き(「読み方」に畳む)
fn turn_more(judged: bool) -> String {
    let llm = if judged {
        "「採用」「合わなかった点」「工程(普段)」は、次の依頼の文から LLM が決めたものです。「工程(普段)」は、設定した普段の工程名に LLM が当てはめたもので、「工程」(使ったツールから決めたもの)とは別です。"
    } else {
        ""
    };
    format!("工程はその依頼で使ったツール、依頼の種類は依頼文の語からの推定です(レポートの<a href=\"../atlas.html#phases\">「工程と詰まり」</a>と同じ規則。<a href=\"../glossary.html#turn-phase\">用語の説明</a>)。{llm}")
}

/// 依頼(ターン)ごとの工程・種類・詰まり・使用量の表
fn turn_table(r: &SessionRecord, verdicts: Option<&TurnVerdicts>) -> String {
    let rows = session_turns(r);
    let judged = verdicts.is_some_and(|v| !v.is_empty());
    if rows.is_empty() {
        return "<p class=\"note\">依頼ごとの記録がありません(イベントログが無いか、古い集計です。atlas.bat で集計し直すと入ります)。</p>".into();
    }
    let day0 = day_of(rows[0].stats.started_at.as_deref());
    // 失敗・拒否の内訳の欄は、失敗の台帳のある記録にだけ出す(古い記録には台帳が無い)
    let breakdown = r.analysis.failures.as_deref().map(failure_breakdown);
    let verdict_cells = |n: usize| -> String {
        if !judged {
            return String::new();
        }
        let Some(v) = verdicts.and_then(|m| m.get(&atlas_core::tables::turn_key(n as f64))) else {
            return format!("<td>{}</td><td>{}</td><td>{}</td>", missing("未判定"), missing("—"), missing("—"));
        };
        // 判定の理由は全文を出す
        let why = if v.note.is_empty() { String::new() } else { format!(" <span class=\"why\">{}</span>", esc(&v.note)) };
        format!(
            "<td><span class=\"tag{}\">{}</span>{why}</td><td>{}</td><td>{}</td>",
            if v.outcome == "rejected" || v.outcome == "off_target" { " warn" } else { "" },
            esc(outcome_label(v.outcome)),
            v.mismatch.map(|m| esc(mismatch_label(m))).unwrap_or_default(),
            esc(&v.phase)
        )
    };
    let mut body = String::new();
    for t in &rows {
        let s = t.stats;
        let req = if js::trim(t.text).is_empty() { missing("(本文なし)") } else { esc(&truncate(Some(t.text), 80)) };
        let stuck = t.is_stuck();
        let next = if t.followed_by_fix() { format!(" <span class=\"tag warn\">次で{}</span>", esc(request_kind_label(t.next_kind.unwrap_or("")))) } else { String::new() };
        let time = clock(s.started_at.as_deref(), &day0);
        let fails = match &breakdown {
            None => String::new(),
            Some(b) => match b.get(&(t.index as i64 - 1)) {
                // 失敗か拒否の数があるのに台帳の行が無い(行数の上限で落ちた・開始の記録が無い)ときは、無いのではなく記録が無い
                None => format!("<td>{}</td>", missing(if s.tool_failures + s.denied > 0 { "記録なし" } else { "—" })),
                Some(lines) => {
                    let listed: i64 = lines.iter().map(|l| l.2).sum();
                    let rest = s.tool_failures + s.denied - listed;
                    format!(
                        "<td>{}{}</td>",
                        lines.iter().map(|(tool, label, n)| format!("<span class=\"fb\">{} {} ×{}</span>", esc(tool), esc(label), int_i(*n))).collect::<String>(),
                        if rest > 0 { format!("<span class=\"fb\">{}</span>", missing(&format!("ほか {} 件は記録なし", int_n(rest as f64)))) } else { String::new() }
                    )
                }
            },
        };
        let num = |v: i64| -> String { if v != 0 { int_i(v) } else { "<span class=\"zero\">0</span>".into() } };
        body.push_str(&format!(
            "<tr{}><th scope=\"row\" class=\"num\">{}</th><td class=\"tm\">{time}</td><td class=\"req\">{req}{next}</td><td class=\"kd\">{}</td><td class=\"ph\">{}{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td>{fails}<td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td>{}</tr>",
            if stuck { " class=\"stuck\"" } else { "" },
            esc(&t.index.to_string()),
            esc(request_kind_label(t.kind)),
            esc(phase_label(t.phase)),
            // 詰まりは色だけでなく、注意の印と言葉で示す(行の左の色の線は使わない)
            if stuck { format!(" <span class=\"tag warn stuck-tag\">{WARN}詰まり</span>") } else { String::new() },
            match t.active_ms {
                None => missing("—"),
                Some(v) => esc(&duration(Some(v), "不明")),
            },
            num(s.tools),
            num(s.tool_failures),
            num(s.denied),
            num(s.aborts),
            num(s.errors),
            num(s.re_edits),
            num(s.compactions),
            match s.nano_aiu {
                Some(v) if v != 0.0 && !v.is_nan() => esc(&dec_n(v / 1e9)),
                _ => missing("—"),
            },
            verdict_cells(t.index)
        ));
    }
    format!(
        "<div class=\"table-scroll\"><table class=\"ledger small turns\"><thead><tr><th scope=\"col\" class=\"num\">#</th><th scope=\"col\">開始</th><th scope=\"col\">依頼</th><th scope=\"col\">種類</th><th scope=\"col\">工程</th><th scope=\"col\" class=\"num\">実働</th><th scope=\"col\" class=\"num\">ツール呼び出し</th><th scope=\"col\" class=\"num\">ツールの失敗</th><th scope=\"col\" class=\"num\">拒否</th>{}<th scope=\"col\" class=\"num\">中断</th><th scope=\"col\" class=\"num\">エラー</th><th scope=\"col\" class=\"num\">再編集</th><th scope=\"col\" class=\"num\">文脈圧縮</th><th scope=\"col\" class=\"num\">AIU</th>{}</tr></thead><tbody>{body}</tbody></table></div>{}",
        if breakdown.is_some() { "<th scope=\"col\">失敗・拒否の内訳</th>" } else { "" },
        if judged { "<th scope=\"col\">採用(LLM)</th><th scope=\"col\">合わなかった点</th><th scope=\"col\">工程(普段)</th>" } else { "" },
        no_ledger_note(r)
    )
}

/// 数の表示(整数はそのまま、小数は 3 桁まで)
fn count_value(v: f64) -> String {
    if v.fract() == 0.0 { esc(&int_n(v)) } else { esc(&js::num_to_string(js::round(v * 1000.0) / 1000.0)) }
}

/// テストの推移(テストの実行ファイルが書いた印つきの行を読めたセッションだけ)。
/// 実行(結果を出したツールの呼び出し)ごとに、合格の数・まだ通っていないテストの数・件数の合計と、そこまでの実働と AI 使用量を並べる
fn tests_section(sec: &mut Sections, t: &SessionTests) -> String {
    /// 件数の列の上限(これより多い名前は、数だけ断る)
    const MAX_KEYS: usize = 8;
    /// 1 行に出す、落ちたテストの名前の上限
    const MAX_NAMES: usize = 3;
    let lead = "テストの実行ファイルが標準出力に書いた印つきの行(<code>ATLAS_TEST_RESULT</code>)を、ツールの結果から読んだものです。";
    let more = "「全部通った」は、これまでに出たテストごとのいちばん新しい結果がすべて合格のことです(一部だけ走らせ直した実行では、前に通ったテストは通ったままとみなします)。実働と AIU は、セッションの始まりからその実行までの累計です。";
    let runs = &t.runs;
    let first = t.first_pass.and_then(|n| runs.get((n as usize).wrapping_sub(1)));
    let outcome = match (runs.last(), t.first_pass) {
        (None, _) => (missing("実行なし"), "読めた結果がありません"),
        (Some(_), None) => ("<span class=\"tag warn\">未達</span>".to_string(), "最後まで、全部は通っていません"),
        (Some(last), Some(_)) if last.failing > 0 => ("<span class=\"tag warn\">通った後に不合格</span>".to_string(), "一度は全部通りましたが、最後の実行の後に通っていないテストがあります"),
        (Some(_), Some(_)) => ("<span class=\"tag\">全部通った</span>".to_string(), ""),
    };
    let aiu = |v: Option<f64>| match v {
        Some(v) => esc(&dec_n(v / 1e9)),
        None => missing("記録なし"),
    };
    let fields = [
        field("結果", &outcome.0, outcome.1),
        field("テストの実行", &format!("{} 回", int_i(runs.len() as i64)), "結果を出したツールの呼び出しの数"),
        field(
            "最初に全部通るまで",
            &match t.first_pass {
                Some(n) => format!("{} 回目", int_i(n)),
                None => missing("—"),
            },
            &first.and_then(|r| r.turn).map(|n| format!("依頼 {} 件目", int_i(n))).unwrap_or_default(),
        ),
        field(
            "通るまでの実働",
            &match first {
                Some(r) => esc(&duration(Some(r.active_ms), "不明")),
                None => missing("—"),
            },
            "",
        ),
        field(
            "通るまでの AIU",
            &match first {
                Some(r) => aiu(r.nano_aiu),
                None => missing("—"),
            },
            "そこまでに記録されたリクエストの合計(サブエージェントの分を含む)",
        ),
    ]
    .join("");
    let skipped: Vec<String> = [("読めなかった印の行", t.invalid), ("前にも出たので数えなかった行", t.duplicates), ("上限を超えたので持たなかった結果", t.dropped)]
        .iter()
        .filter(|(_, n)| *n > 0)
        .map(|(k, n)| format!("{k} {} 件", int_i(*n)))
        .collect();
    let skipped = if skipped.is_empty() { String::new() } else { format!("<p class=\"note\">{}</p>", skipped.join("・")) };
    if runs.is_empty() {
        return sec.section_more("テストの推移", &format!("<div class=\"fields\" style=\"--cols:5\">{fields}</div>{skipped}"), lead, more);
    }
    // 件数の名前(出た順)
    let mut keys: Vec<&String> = Vec::new();
    for r in runs.iter().flat_map(|r| &r.results) {
        for k in r.counts.keys() {
            if !keys.contains(&k) {
                keys.push(k);
            }
        }
    }
    let more_keys = keys.len().saturating_sub(MAX_KEYS);
    keys.truncate(MAX_KEYS);
    let key_heads: Vec<String> = keys.iter().map(|k| esc(&truncate(Some(k), 40))).collect();
    let day0 = runs[0].at.as_deref().filter(|s| !s.is_empty()).map(|s| js::utf16_slice(&date_time_n(Some(s)), 0, 10).into_owned()).unwrap_or_default();
    let mut body = String::new();
    for (i, r) in runs.iter().enumerate() {
        let dt = r.at.as_deref().filter(|x| !x.is_empty()).map(|x| date_time_n(Some(x))).unwrap_or_default();
        let time = if dt.is_empty() { missing("—") } else { esc(&if js::utf16_slice(&dt, 0, 10) == day0 { js::utf16_slice(&dt, 11, usize::MAX).into_owned() } else { js::utf16_slice(&dt, 5, usize::MAX).into_owned() }) };
        let passed = r.results.iter().filter(|x| x.passed).count() as i64;
        let failed: Vec<&str> = r.results.iter().filter(|x| !x.passed).map(|x| x.name.as_deref().unwrap_or("(名前なし)")).collect();
        let failed_cell = if failed.is_empty() {
            "<span class=\"zero\">—</span>".to_string()
        } else {
            let shown: Vec<String> = failed.iter().take(MAX_NAMES).map(|n| esc(&truncate(Some(n), 60))).collect();
            format!("{}{}", shown.join("、"), if failed.len() > MAX_NAMES { format!(" ほか {} 件", int_i((failed.len() - MAX_NAMES) as i64)) } else { String::new() })
        };
        let sums: String = keys
            .iter()
            .map(|k| {
                let vals: Vec<f64> = r.results.iter().filter_map(|x| x.counts.get(*k).copied()).collect();
                if vals.is_empty() { format!("<td class=\"num\">{}</td>", missing("—")) } else { format!("<td class=\"num\">{}</td>", count_value(vals.iter().sum())) }
            })
            .collect();
        body.push_str(&format!(
            "<tr><th scope=\"row\" class=\"num\">{}</th><td class=\"tm\">{time}</td><td class=\"num\">{}</td><td>{}{}</td><td class=\"num\">{} / {}</td><td>{failed_cell}</td><td class=\"num\">{}</td>{sums}<td class=\"num\">{}</td><td class=\"num\">{}</td></tr>",
            i + 1,
            match r.turn {
                Some(n) => int_i(n),
                None => missing("—"),
            },
            esc(r.tool.as_deref().unwrap_or("(不明)")),
            if r.subagent { " <span class=\"tag\">サブエージェント</span>" } else { "" },
            int_i(passed),
            int_i(r.results.len() as i64),
            if r.failing == 0 { "<span class=\"tag\">全部通った</span>".to_string() } else { int_i(r.failing) },
            esc(&duration(Some(r.active_ms), "不明")),
            aiu(r.nano_aiu),
        ));
    }
    let heads: String = key_heads.iter().map(|h| format!("<th scope=\"col\" class=\"num\">{h}</th>")).collect();
    let keys_note = if keys.is_empty() {
        String::new()
    } else {
        format!(
            "<p class=\"note\">{}は、その実行で出た結果の値の合計です(テストの実行ファイルが書いた名前のまま)。{}</p>",
            if key_heads.len() == 1 { format!("「{}」", key_heads[0]) } else { format!("「{}」から右の {} 列", key_heads[0], int_i(key_heads.len() as i64)) },
            if more_keys > 0 { format!("ほかに {} 種類の値がありますが、列には出していません。", int_i(more_keys as i64)) } else { String::new() }
        )
    };
    let table = format!(
        "<div class=\"table-scroll\"><table class=\"ledger small\"><thead><tr><th scope=\"col\" class=\"num\">#</th><th scope=\"col\">完了</th><th scope=\"col\" class=\"num\">依頼</th><th scope=\"col\">ツール</th><th scope=\"col\" class=\"num\">合格 / 結果</th><th scope=\"col\">落ちたテスト</th><th scope=\"col\" class=\"num\">通っていないテスト</th>{heads}<th scope=\"col\" class=\"num\">実働(累計)</th><th scope=\"col\" class=\"num\">AIU(累計)</th></tr></thead><tbody>{body}</tbody></table></div>"
    );
    sec.section_more("テストの推移", &format!("<div class=\"fields\" style=\"--cols:5\">{fields}</div>{table}{keys_note}{skipped}"), lead, more)
}

/// 日時の日付の部分(YYYY-MM-DD の 10 字。無ければ空)
fn day_of(at: Option<&str>) -> String {
    match at.filter(|s| !s.is_empty()) {
        Some(s) => js::utf16_slice(&date_time_n(Some(s)), 0, 10).into_owned(),
        None => String::new(),
    }
}

/// 表の中の時刻: 時刻だけ(day0 と日付が違うときは月日も)。無ければ「—」
fn clock(at: Option<&str>, day0: &str) -> String {
    let dt = match at.filter(|x| !x.is_empty()) {
        Some(x) => date_time_n(Some(x)),
        None => String::new(),
    };
    if dt.is_empty() {
        missing("—")
    } else {
        esc(&if js::utf16_slice(&dt, 0, 10) == day0 { js::utf16_slice(&dt, 11, usize::MAX).into_owned() } else { js::utf16_slice(&dt, 5, usize::MAX).into_owned() })
    }
}

/// 失敗の台帳の 1 行の種類と要因(失敗は要因の名前、拒否は「拒否」)
fn failure_label(f: &ToolFailure) -> &'static str {
    match f.kind {
        FailureKind::Denied => "拒否",
        FailureKind::Failure => failure_cause_label(f.cause.as_deref().unwrap_or("other")),
    }
}

/// 依頼ごとの失敗の内訳: 台帳の turn(0 からの依頼の番号)→「ツール・要因(か拒否)・回数」。多い順、同じ回数は出た順
pub(crate) fn failure_breakdown(ledger: &[ToolFailure]) -> std::collections::HashMap<i64, Vec<(&str, &'static str, i64)>> {
    let mut by_turn: std::collections::HashMap<i64, Vec<(&str, &'static str, i64)>> = std::collections::HashMap::new();
    for f in ledger {
        let Some(turn) = f.turn else { continue };
        let lines = by_turn.entry(turn).or_default();
        let label = failure_label(f);
        match lines.iter_mut().find(|l| l.0 == f.tool && l.1 == label) {
            Some(l) => l.2 += 1,
            None => lines.push((f.tool.as_str(), label, 1)),
        }
    }
    for lines in by_turn.values_mut() {
        lines.sort_by(|a, b| b.2.cmp(&a.2));
    }
    by_turn
}

/// 失敗の台帳の無い古い記録で、ツールの失敗か拒否があるときの断り
fn no_ledger_note(r: &SessionRecord) -> &'static str {
    let failed: i64 = r.tools.results.values().map(|x| x.failure + x.denied).sum();
    if r.analysis.failures.is_none() && failed > 0 {
        "<p class=\"note\">この記録には「失敗と拒否(1 件ごと)」がありません(古い集計です。atlas.bat で集計し直すと入ります)。</p>"
    } else {
        ""
    }
}

/// 詳細ページに載せるエラー文と引数の長さ(字数。空白と改行は 1 つにまとめる。全文は sessions.json と failures.csv にある。表の行が縦に伸びすぎない長さ)
const LEDGER_ERROR_CHARS: usize = 400;
const LEDGER_ARGS_CHARS: usize = 200;

/// 失敗と拒否(1 件ごと)の節(本文, 説明, 説明の続き)。台帳が無い・0 件なら None
fn failure_ledger(r: &SessionRecord) -> Option<(String, String, String)> {
    let ledger = r.analysis.failures.as_deref().filter(|l| !l.is_empty())?;
    let day0 = day_of(session_turns(r).first().and_then(|t| t.stats.started_at.as_deref()).or(ledger[0].started_at.as_deref()));
    let text = |s: &str, chars: usize| -> String { if js::trim(s).is_empty() { missing("—") } else { esc(&truncate(Some(s), chars)) } };
    let mut body = String::new();
    for f in ledger {
        let mcp = f.mcp_server.as_deref().filter(|s| !s.is_empty()).map(|s| format!(" <span class=\"tag\">MCP: {}</span>", esc(s))).unwrap_or_default();
        let agent = f.agent.as_deref().filter(|s| !s.is_empty()).map(|a| format!(" <span class=\"tag\">サブエージェント: {}</span>", esc(a))).unwrap_or_default();
        let kind = match f.kind {
            FailureKind::Denied => "拒否".to_string(),
            FailureKind::Failure => format!("失敗: {}", esc(failure_label(f))),
        };
        let next = match f.next.kind {
            NextKind::Tool => format!(
                "{} → {}{}",
                esc(f.next.tool.as_deref().unwrap_or("(unknown)")),
                call_outcome_label(f.next.outcome.unwrap_or(CallOutcome::Unknown)),
                if f.next.retry == Some(true) { " <span class=\"tag\">同じ引数で呼び直し</span>" } else { "" }
            ),
            NextKind::User => esc(next_kind_label(NextKind::User)),
            NextKind::End => missing(next_kind_label(NextKind::End)),
        };
        body.push_str(&format!(
            "<tr><td class=\"num\">{}</td><td class=\"tm\">{}</td><td>{}{mcp}{agent}</td><td class=\"fkind\">{kind}</td><td class=\"msg\">{}</td><td class=\"args\">{}</td><td class=\"next\">{next}</td></tr>",
            f.turn.map_or_else(|| missing("—"), |t| int_i(t + 1)),
            clock(f.started_at.as_deref(), &day0),
            esc(&f.tool),
            text(&f.error, LEDGER_ERROR_CHARS),
            f.args.as_deref().map_or_else(|| missing("—"), |a| text(a, LEDGER_ARGS_CHARS)),
        ));
    }
    // サブエージェントへの依頼文は、エージェントごとに 1 回だけ(台帳の行の agentCall から agents[] を引く)
    let mut seen: HashSet<&str> = HashSet::new();
    let prompts: String = ledger
        .iter()
        .filter_map(|f| f.agent_call.as_deref())
        .filter(|call| seen.insert(call))
        .filter_map(|call| r.agents.iter().find(|a| a.id.as_deref() == Some(call)))
        .filter_map(|a| a.prompt.as_deref().filter(|p| !js::trim(p).is_empty()).map(|p| (a.name.as_str(), p)))
        .map(|(name, p)| format!("<li>{}: {}</li>", esc(name), esc(p)))
        .collect();
    let prompts = if prompts.is_empty() { String::new() } else { format!("<h3>失敗・拒否のあったサブエージェントへの依頼文</h3><ul class=\"note\">{prompts}</ul>") };
    let dropped = r.analysis.failures_dropped.unwrap_or(0);
    let cut = if dropped > 0 { format!("1 セッション {} 行の上限を超えた {} 件は載っていません。", int_i(MAX_ROWS as i64), int_i(dropped)) } else { String::new() };
    let table = format!(
        "<div class=\"table-scroll\"><table class=\"ledger small fails\"><thead><tr><th scope=\"col\" class=\"num\">依頼</th><th scope=\"col\">開始</th><th scope=\"col\">ツール</th><th scope=\"col\">種類・要因</th><th scope=\"col\">エラー文</th><th scope=\"col\">引数</th><th scope=\"col\">その後</th></tr></thead><tbody>{body}</tbody></table></div><p class=\"note\">「依頼」は「依頼ごとの経過」の番号です(最初の依頼より前は —)。「その後」は、同じエージェントが失敗の後に最初に呼んだツールとその結果です(並行して動いていた呼び出しと、同じ応答でまとめて要求された呼び出しは数えません)。</p>{prompts}"
    );
    let lead = format!("{cut}ツールの失敗と拒否を 1 件ずつ載せています(「ツール内訳」の「失敗」「拒否」と同じ数え方)。");
    let more = "エラー文と引数は、秘密らしい文字列を置き換えたもので、長いものは先頭だけです(全文は sessions.json と failures.csv にあります)。".to_string();
    Some((table, lead, more))
}

fn timeline_row(e: &TimelineEntry) -> String {
    let label = match e.kind {
        TimelineKind::User if js::trim(&e.label).is_empty() => missing("(本文なし)"),
        TimelineKind::Tools => {
            let mut tools: Vec<(&String, &i64)> = e.tools.as_ref().map(|t| t.js_entries()).unwrap_or_default();
            tools.sort_by(|a, b| b.1.cmp(a.1));
            let s: Vec<String> = tools.iter().map(|(k, v)| format!("{k} ×{v}")).collect();
            format!("{} 回: {}", esc(&int_n(e.count.unwrap_or(0) as f64)), esc(&s.join("、")))
        }
        _ => esc(&truncate(Some(&e.label), 400)),
    };
    // エラーと中断の行は注意の地に、種類の欄の注意の印と言葉を添える(地の色だけに頼らない)
    let mark = if matches!(e.kind, TimelineKind::Error | TimelineKind::Abort) { WARN } else { "" };
    format!("<tr class=\"k-{}\"><td class=\"num\">{}</td><td><span class=\"kind\">{mark}{}</span></td><td>{label}</td></tr>", kind_name(e.kind), esc(&date_time_n(Some(&e.at))), esc(kind_label(e.kind)))
}

fn num_str(v: Option<f64>) -> String {
    match v {
        None => "—".into(),
        Some(v) => esc(&js::num_to_string(v)),
    }
}

/// 1 セッションの「推定人手工数 ÷ AI の実働」を出さない理由(出すときは None)。概況の合計と比に入れない推定(確信度が
/// LOW_CONFIDENCE 以下)・推定人手工数が 0・実働が分からない・実働が 0 のときは、比の文を出さずにこの理由を出す
fn ratio_why(j: &JudgmentSummary, active_ms: Option<f64>) -> Option<String> {
    if is_low_confidence(j.confidence) {
        return Some(format!("この推定は確信度が低い({}% 以下)ため、概況の合計と比には入れていません。このセッションの比も出していません。", js::round(LOW_CONFIDENCE * 100.0)));
    }
    match j.hours.filter(|h| h.is_finite()) {
        None => return Some("推定人手工数の記録が無いため、比は出していません。".into()),
        Some(h) if h <= 0.0 => return Some("推定人手工数が 0 時間のため、比は出していません。".into()),
        Some(_) => {}
    }
    match active_ms.filter(|a| a.is_finite()) {
        None => Some("このセッションには AI の実働の記録が無いため、比は出していません。".into()),
        Some(a) if a <= 0.0 => Some("AI の実働が 0 のため、比は出していません。".into()),
        Some(_) => None,
    }
}

/// 推定人手工数の幅(「幅 4〜9 時間」)。下端・上端のどちらかが無ければ空
fn hours_range(j: &JudgmentSummary) -> String {
    match (j.low, j.high) {
        (Some(l), Some(h)) => format!("幅 {}〜{} 時間", esc(&dec_n(l)), esc(&dec_n(h))),
        _ => String::new(),
    }
}

/// 人手の推定と AI の実働の対比の棒(概況の「AI の効果(推定)」と同じ描き分け: 推定 = 淡い塗りと線と幅のひげと「推定」の札、記録 = 濃い塗り)。
/// どちらかの値が無い・実働が 0 なら描かない(None)。1 セッションの値なので、比は小さな字の 1 文にとどめる。
/// 値の書き方と比の丸めは概況と同じ(effort_ratio.rs。lib/effort-ratio.ts の hoursPairText・ratioText・ratioRangeText)。
/// 比を出さない推定(ratio_why)では、比の文の代わりに理由を書く
fn compare_block(j: &JudgmentSummary, active_ms: Option<f64>) -> Option<String> {
    let h = j.hours.filter(|h| h.is_finite() && *h >= 0.0)?;
    let ai = active_ms.filter(|a| a.is_finite() && *a > 0.0)? / 3_600_000.0;
    let (low, high) = match (j.low, j.high) {
        (Some(l), Some(x)) if l.is_finite() && x.is_finite() && l <= x => (Some(l), Some(x)),
        _ => (None, None),
    };
    let max = [h, ai, high.unwrap_or(0.0)].into_iter().fold(0.0_f64, f64::max);
    let pct = |v: f64| to_fixed((v / max * 100.0).clamp(0.0, 100.0), 1);
    let whisker = match (low, high) {
        (Some(l), Some(x)) => format!("<span class=\"whisker\" style=\"left:{}%;width:{}%\"></span>", pct(l), to_fixed(((x - l) / max * 100.0).clamp(0.0, 100.0), 1)),
        _ => String::new(),
    };
    let range = hours_range(j);
    let conf = esc(&confidence_label(j.confidence));
    let human_sub = if range.is_empty() { conf } else { format!("{range}・{conf}") };
    let ratio_line = match ratio_why(j, active_ms) {
        Some(why) => format!("<p class=\"cmp-ratio\" data-testid=\"detail-ratio-why\">{}</p>", esc(&why)),
        None => {
            let ratio_range = match (low, high) {
                (Some(l), Some(x)) => format!("({})", ratio_range_text(Some((l / ai, x / ai)))),
                _ => String::new(),
            };
            // AI の実働が分・秒で書く長さなら、比の文の横に注意の印と言葉(概況の比と同じ判定・同じ言葉)。比は消さない
            let short = if short_active(ai) {
                format!("<span class=\"warn-mark\" data-testid=\"detail-ratio-short\">{WARN}<span><span class=\"sr-only\">注意: </span>{}</span></span>", esc(SHORT_ACTIVE_TEXT))
            } else {
                String::new()
            };
            format!("<p class=\"cmp-ratio\" data-testid=\"detail-ratio\">推定人手工数は AI の実働の{}{}。LLM の推定で、実測でも削減できた量そのものでもありません。{short}</p>", esc(&ratio_text(Some(h / ai))), esc(&ratio_range))
        }
    };
    Some(format!(
        "<div class=\"cmp-card\" data-testid=\"detail-compare\"><div class=\"cmp\">\
<div class=\"cmp-row\"><span class=\"name\">人手でやった場合(LLM の推定)<span class=\"est-tag\">推定</span></span><span class=\"track\" aria-hidden=\"true\"><span class=\"bar est\" style=\"width:{}%\"></span>{whisker}</span><span class=\"val\"><strong>{}</strong><span class=\"sub\">{human_sub}</span></span></div>\
<div class=\"cmp-row\"><span class=\"name\">AI の実働(記録)</span><span class=\"track\" aria-hidden=\"true\"><span class=\"bar rec\" style=\"width:{}%\"></span></span><span class=\"val\"><strong>{}</strong></span></div>\
</div>{ratio_line}</div>",
        pct(h),
        esc(&hours_pair_text(h, &[ai])),
        pct(ai),
        esc(&hours_pair_text(ai, &[h])),
    ))
}

fn judgment_section(sec: &mut Sections, j: &JudgmentSummary, active_ms: Option<f64>) -> String {
    let range = hours_range(j);
    let compare = compare_block(j, active_ms);
    // 対比の棒を描けたときは、推定人手工数と AI の実働は棒の横にある。下の欄は LLM の判定だけにする(記録の値と混ぜない)
    let hours_field = if compare.is_some() {
        String::new()
    } else {
        field_k(
            "推定人手工数<span class=\"est-tag\">推定</span>",
            &j.hours.map_or_else(|| missing("記録なし"), |h| format!("{} 時間", esc(&dec_n(h)))),
            &format!("{}{}", if range.is_empty() { String::new() } else { format!("{range}、") }, esc(&confidence_label(j.confidence))),
        )
    };
    let fields = [
        field("タスク分類", &esc(&category_label(j.task_category.as_deref())), ""),
        hours_field,
        field(
            "AI の成果",
            &match j.completed {
                None => missing("記録なし"),
                Some(true) => "達成".into(),
                Some(false) => "未達成".into(),
            },
            &format!("質 {} / 5・手戻り {} / 5", num_str(j.quality), num_str(j.rework)),
        ),
        field("判定", &esc(&backend_label(j.backend.as_deref())), &judged_note(j)),
        field("指示ファイルの効果", &esc(&effect_label(j.effects.instructions)), ""),
        field("llm-wiki の効果", &esc(&effect_label(j.effects.wiki)), ""),
        field("skill・agent の効果", &esc(&effect_label(j.effects.skills_agents)), ""),
    ]
    .join("");
    // 欄が 6 つなら 3 列で 2 行、推定人手工数の欄が入る 7 つなら 4 列(空いた所は面の地のまま)
    let cols = if compare.is_some() { 3 } else { 4 };
    let summary = match j.task_summary.as_deref().filter(|s| !s.is_empty()) {
        Some(s) => format!("<h3>タスクの要約</h3><blockquote class=\"msg\">{}</blockquote>", esc(s)),
        None => String::new(),
    };
    let rationale = match j.rationale.as_deref().filter(|s| !s.is_empty()) {
        Some(s) => format!("<h3>工数推定の根拠</h3><blockquote class=\"msg\">{}</blockquote>", esc(s)),
        None => String::new(),
    };
    let wiki_pages = wiki_pages_block(j);
    // 対比の棒を描けない(実働が分からない・0)ときも、比を出さない理由は欄の下に書く(棒があるときは棒の下に書いてある)
    let why = match (&compare, ratio_why(j, active_ms)) {
        (None, Some(w)) => format!("<p class=\"note\" data-testid=\"detail-ratio-why\">{}</p>", esc(&w)),
        _ => String::new(),
    };
    sec.section(
        "LLM による判定(推定)",
        &format!("{}<div class=\"fields\" style=\"--cols:{cols}\">{fields}</div>{why}{summary}{rationale}{wiki_pages}", compare.unwrap_or_default()),
        "人が AI なしで同じ成果を出す場合の工数を LLM に推定させた値です。実測ではありません。",
    )
}

/// 判定の欄の注: 判定したモデルと日時(「claude-sonnet-5-5・2026-11-14 10:23 に判定」)。どちらも分からなければ「判定した日時の記録なし」
fn judged_note(j: &JudgmentSummary) -> String {
    let model = j.model.as_deref().filter(|m| !m.is_empty()).map(esc);
    let at = j.ran_at.as_deref().filter(|a| !a.is_empty()).map(|a| format!("{} に判定", esc(&date_time(Some(a), "日時不明"))));
    match (model, at) {
        (None, None) => "判定した日時の記録なし".into(),
        (m, a) => [m, a].into_iter().flatten().collect::<Vec<_>>().join("・"),
    }
}

/// llm-wiki のページごとの「役立ったか」(LLM の見立て)の表。判定に項目が無ければ空
fn wiki_pages_block(j: &JudgmentSummary) -> String {
    let Some(list) = j.wiki_page_verdicts.as_ref().filter(|l| !l.is_empty()) else { return String::new() };
    let label = |h: &str| match h {
        "yes" => "役立った",
        "no" => "役立たなかった",
        _ => "分からない",
    };
    let rows: String = list
        .iter()
        .map(|(page, helpful, reason)| {
            let reason = Some(reason.as_str()).filter(|r| !r.is_empty());
            format!("<tr><td>{}</td><td>{}</td><td>{}</td></tr>", esc(page), label(helpful), reason.map_or_else(|| missing("記録なし"), esc))
        })
        .collect();
    format!(
        "<h3>llm-wiki のページごとの見立て</h3><p class=\"note\">判定役が、読んだページの名前と、ログにあれば抜粋を見たうえで答えた見立てです。測った値ではありません。</p><div class=\"table-scroll\"><table class=\"ledger\"><thead><tr><th scope=\"col\">ページ</th><th scope=\"col\">役立ったか</th><th scope=\"col\">理由</th></tr></thead><tbody>{rows}</tbody></table></div>"
    )
}

#[cfg(test)]
mod wiki_pages_tests {
    use super::*;

    /// 等分の 1 行: 紐づいたタスクの数と、工数を数えるタスクの数から
    #[test]
    fn task_split_lines() {
        assert_eq!(task_split_text(0, 0), None);
        assert_eq!(task_split_text(1, 1), None);
        assert_eq!(task_split_text(2, 2).unwrap(), "2 つのタスクに紐づいています。実働と推定人手工数は、2 つのタスクで等分して数えます");
        assert!(task_split_text(2, 1).unwrap().starts_with("2 つのタスクに紐づいています。実働と推定人手工数は、1 つのタスクにだけ数えます(一覧に無い"));
        assert!(task_split_text(1, 0).unwrap().starts_with("実働と推定人手工数は、どのタスクにも数えません("));
    }

    /// 「タスク」の行: いくつかのタスクを 1 件ずつ並べ、等分の 1 行を添える。前の版の taskId だけの紐づけは読まない(埋め込みは版 21 の形)
    #[test]
    fn task_row_lists_every_linked_task() {
        let tasks = serde_json::json!({
            "items": [{ "id": "T-1", "name": "一覧 <b>", "status": "Done", "done": true }, { "id": "T-2", "name": "帳票", "status": "", "done": false }],
            "links": {
                "s": { "taskIds": ["T-1", "T-2", "T-404"], "countedTaskIds": ["T-1", "T-2"], "source": "machine", "reason": "ID が題名にある" },
                "one": { "taskIds": ["T-2"], "source": "llm", "reason": "r", "confidence": 0.7 },
                "none": { "taskIds": [], "source": "manual", "reason": "" }
            }
        });
        let t = DetailTask::from_view(&tasks, "s");
        let l = t.link.as_ref().unwrap();
        assert_eq!(l.tasks.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["T-1", "T-2", "T-404"]);
        assert_eq!((l.tasks[2].name.clone(), l.tasks[2].done), (None, None));
        let html = task_row("s", &t);
        assert_eq!(html.matches("data-testid=\"detail-task-item\"").count(), 3);
        assert!(html.contains("一覧 &lt;b&gt;<span class=\"id\" translate=\"no\">(T-1)</span>"), "{html}");
        assert!(html.contains("状態: Done(完了)") && html.contains("状態: —(未完了)"), "{html}");
        assert!(html.contains("T-404<span class=\"id\" translate=\"no\">(T-404)</span>"), "{html}");
        assert!(html.contains("3 つのタスクに紐づいています。実働と推定人手工数は、2 つのタスクで等分して数えます(一覧に無いタスクと、完了を確認した後に始めたセッションのタスクには数えません)"), "{html}");
        assert_eq!(html.matches("data-testid=\"detail-task-skip\"").count(), 1);
        assert!(html.contains("一覧にないタスク(工数に数えない)"));
        assert!(l.tasks[0].counted && !l.tasks[2].counted);
        assert!(html.contains("紐づけ: 機械(ID が題名にある)"));
        let one = task_row("one", &DetailTask::from_view(&tasks, "one"));
        assert!(!one.contains("detail-task-split") && one.contains("・確度 70%"), "{one}");
        let none = task_row("none", &DetailTask::from_view(&tasks, "none"));
        assert!(none.contains("どのタスクでもない") && none.contains("紐づけ: 手動"), "{none}");
        assert!(task_row("x", &DetailTask::from_view(&tasks, "x")).contains("紐づけなし"));
    }

    /// 理由が空の見立ては「記録なし」と出し、見立てが無ければ節を出さない
    #[test]
    fn empty_reason_and_no_verdicts() {
        let v = |p: &str, h: &str, r: &str| (p.to_string(), h.to_string(), r.to_string());
        let j = JudgmentSummary { wiki_page_verdicts: Some(vec![v("wiki/a.md", "yes", "手順に使った"), v("wiki/b.md", "no", ""), v("wiki/c.md", "unknown", "")]), ..Default::default() };
        let html = wiki_pages_block(&j);
        assert!(html.contains("<td>wiki/a.md</td><td>役立った</td><td>手順に使った</td>"), "{html}");
        assert!(html.contains(&format!("<td>wiki/b.md</td><td>役立たなかった</td><td>{}</td>", missing("記録なし"))), "{html}");
        assert!(html.contains("<td>分からない</td>"));
        assert!(html.contains("名前と、ログにあれば抜粋"));
        assert_eq!(wiki_pages_block(&JudgmentSummary::default()), "");
        assert_eq!(wiki_pages_block(&JudgmentSummary { wiki_page_verdicts: Some(vec![]), ..Default::default() }), "");
    }

    /// 判定の欄の注: モデルと判定した日時。片方だけでも出し、どちらも無ければ記録なしと書く
    #[test]
    fn judged_model_and_time() {
        let j = |m: Option<&str>, at: Option<&str>| JudgmentSummary { model: m.map(str::to_string), ran_at: at.map(str::to_string), ..Default::default() };
        let at = date_time(Some("2026-11-14T01:02:03Z"), "日時不明");
        assert_eq!(judged_note(&j(Some("claude-sonnet-5-5"), Some("2026-11-14T01:02:03Z"))), format!("claude-sonnet-5-5・{at} に判定"));
        assert_eq!(judged_note(&j(None, Some("2026-11-14T01:02:03Z"))), format!("{at} に判定"));
        assert_eq!(judged_note(&j(Some("m365"), None)), "m365");
        assert_eq!(judged_note(&j(None, None)), "判定した日時の記録なし");
        assert_eq!(judged_note(&j(Some("<b>"), None)), "&lt;b&gt;");
    }

    /// 1 セッションの比: 概況の合計と比に入れない推定・推定が 0・実働が分からない・実働が 0 なら比の文を出さず、理由を出す。
    /// 出すときは概況と同じ書き方(「約 20 倍(幅 約 10〜30 倍)」、1 時間未満の値は「1分(0.02 時間)」)
    #[test]
    fn single_session_ratio() {
        let nb = crate::effort_ratio::NB;
        let j = |hours: f64, conf: Option<f64>| JudgmentSummary { hours: Some(hours), low: Some(hours / 2.0), high: Some(hours * 2.0), confidence: conf, ..Default::default() };
        let h = 3_600_000.0;
        // 出す: 推定 20 時間 ÷ 実働 1 時間
        let ok = compare_block(&j(20.0, Some(0.6)), Some(h)).unwrap();
        assert!(ok.contains(&format!("推定人手工数は AI の実働の約{nb}20{nb}倍(幅{nb}約{nb}10〜40{nb}倍)。")), "{ok}");
        assert!(!ok.contains("detail-ratio-why"));
        // 実働が 1 時間なら、比の分母が短いときの注意は出さない
        assert!(!ok.contains("detail-ratio-short"), "{ok}");
        // 実働が 1 分: 人手は 1 時間以上なので、実働の値に時間を括弧で添える(概況の棒と同じ形)
        let small = compare_block(&j(1.0, Some(0.6)), Some(60_000.0)).unwrap();
        assert!(small.contains("<strong>1分(0.02 時間)</strong>"), "{small}");
        assert!(!small.contains("0.02 時間 1分"));
        // 実働が分・秒で書く長さ: 比は消さず、比の文の横に注意の印と言葉(読み上げは「注意:」)。「1 を超えるほど」の文は無い
        assert!(small.contains(&format!("AI の実働の約{nb}60{nb}倍")), "{small}");
        assert!(small.contains(&format!("<span class=\"warn-mark\" data-testid=\"detail-ratio-short\">{WARN}<span><span class=\"sr-only\">注意: </span>AI の実働が短く、比は数十秒の違いで大きく動きます</span></span></p>")), "{small}");
        assert!(!small.contains("1 を超えるほど"), "{small}");
        // 境目は時間の書き方と同じ(丸めて 60 分になる 59.6 分は「1 時間」なので注意しない)
        assert!(compare_block(&j(1.0, Some(0.6)), Some(59.4 * 60_000.0)).unwrap().contains("detail-ratio-short"));
        assert!(!compare_block(&j(1.0, Some(0.6)), Some(59.6 * 60_000.0)).unwrap().contains("detail-ratio-short"));
        // 確信度が下限以下: 棒は描くが比は出さない
        let low = compare_block(&j(20.0, Some(LOW_CONFIDENCE)), Some(h)).unwrap();
        assert!(low.contains("data-testid=\"detail-ratio-why\"") && low.contains("この推定は確信度が低い(30% 以下)ため、概況の合計と比には入れていません"), "{low}");
        assert!(!low.contains("倍"), "{low}");
        // 推定が 0 時間
        let zero = compare_block(&j(0.0, Some(0.6)), Some(h)).unwrap();
        assert!(zero.contains("推定人手工数が 0 時間のため、比は出していません") && !zero.contains("倍"), "{zero}");
        // 実働が分からない・0: 棒は描かず、理由だけ(欄の下に出す)
        assert!(compare_block(&j(20.0, Some(0.6)), None).is_none());
        assert!(compare_block(&j(20.0, Some(0.6)), Some(0.0)).is_none());
        assert_eq!(ratio_why(&j(20.0, Some(0.6)), None).unwrap(), "このセッションには AI の実働の記録が無いため、比は出していません。");
        assert_eq!(ratio_why(&j(20.0, Some(0.6)), Some(0.0)).unwrap(), "AI の実働が 0 のため、比は出していません。");
        assert_eq!(ratio_why(&j(20.0, None), Some(h)), None);
        // ごく小さい比は「約 0 倍」と書かない
        let tiny = compare_block(&j(0.01, Some(0.6)), Some(h)).unwrap();
        assert!(tiny.contains(&format!("AI の実働の0.1{nb}倍未満")), "{tiny}");
    }
}

/// セッションの終わりから比べた時点までの日数(「・終わりから 3.5 日後」)。どちらかが無ければ空
fn lag_text(end: Option<&str>, at: Option<&str>) -> String {
    let e = end.filter(|s| !s.is_empty()).and_then(jsdate::parse_ms);
    let t = at.filter(|s| !s.is_empty()).and_then(jsdate::parse_ms);
    let (Some(e), Some(t)) = (e, t) else {
        return String::new();
    };
    let d = (js::round(((t - e) as f64 / 86_400_000.0) * 10.0) / 10.0).max(0.0);
    format!("・セッションの終わりから {} 日後", esc(&dec_n(d)))
}

/// AI の変更がその後の VCS のファイルに残っているか(atlas vcs の結果)。work_dir はセッションの作業フォルダ(リポジトリの根の見分けに使う)
fn retention_section(sec: &mut Sections, r: &SessionRetention, meta: Option<&RetentionMeta>, work_dir: Option<&str>) -> String {
    // 状態の名前は、設定(vcs.labels)で差し替えたものがあればそれ
    let label = |k: &str| -> String { meta.and_then(|m| m.labels.as_ref()).and_then(|l| l.get(k)).cloned().unwrap_or_else(|| status_label(k).to_string()) };
    // 採用の評価ではないことの断りは畳まずに見せる。設定で足した注記だけを「読み方」に畳む
    let lead = esc(&format!(
        "AI が足した行が、その後の VCS のファイルに残っているかを数えます。残っているかの記録で、採用の意図や良し悪しではありません。「{}」「{}」を不採用とはみなしません。",
        label("missing"),
        label("unattributable"),
    ));
    let more = esc(meta.and_then(|m| m.note.as_deref()).unwrap_or(""));
    let unread = match r.unread_edits {
        Some(n) if n != 0 => format!("<p class=\"note\">ログから変更を取り出せなかった AI の編集 {} 件は数えていません(diff も編集の引数も読めなかったもの)。</p>", int_i(n)),
        _ => String::new(),
    };
    if r.outcome == Outcome::NoAiChanges {
        return sec.section_more("AI の変更の残存(VCS)", &format!("<p class=\"note\">このセッションには、数える AI の変更(編集・作成で足した行)がありません。</p>{unread}"), &lead, &more);
    }
    let measured_hunks = r.counts.kept + r.counts.modified + r.counts.missing;
    let computed_on = r.computed_on.map(|c| c.as_str());
    let place = if computed_on.is_some() { format!("{}で照合", place_label(computed_on)) } else { place_label(computed_on).to_string() };
    let source_note = |s: RevisionSource| if s == RevisionSource::Observed { "記録(ログに残った開始時の版)" } else { "推定(開始時刻から VCS の履歴で探した版)" };
    let baseline = r.baseline.as_ref().map(|b| source_note(b.source)).unwrap_or("");
    // 照合に使ったリポジトリが複数(またはセッションのものと違う)なら、VCS と開始時の基準をリポジトリごとに並べる
    let multi = r.repos.len() > 1 || r.repos.first().is_some_and(|x| Some(x.vcs) != r.vcs || Some(&x.root) != r.root.as_ref());
    // 同じ種類のリポジトリが 2 つ以上あれば、見分けられるよう根を添える(作業フォルダからの相対。外・同じフォルダならフォルダ名)
    let root_label = |x: &RepoRetention| -> Option<String> {
        if r.repos.iter().filter(|y| y.vcs == x.vcs).count() < 2 {
            return None;
        }
        let name = || x.root.trim_end_matches(['\\', '/']).rsplit(['\\', '/']).next().unwrap_or(&x.root).to_string();
        Some(work_dir.filter(|w| !w.is_empty()).and_then(|w| relative_inside(w, &x.root)).unwrap_or_else(name))
    };
    let repo_name = |x: &RepoRetention| -> String {
        match root_label(x) {
            Some(l) => format!("{}({l})", vcs_label(x.vcs.as_str())),
            None => vcs_label(x.vcs.as_str()).to_string(),
        }
    };
    let repo_baseline = |x: &RepoRetention| -> String {
        let b = x.baseline.as_ref().map_or_else(|| "基準なし".to_string(), |b| format!("基準 {}・{}", rev_text(x.vcs, &b.rev), if b.source == RevisionSource::Observed { "記録" } else { "推定" }));
        match root_label(x) {
            Some(l) => format!("{}({l}・{b})", vcs_label(x.vcs.as_str())),
            None => format!("{}({b})", vcs_label(x.vcs.as_str())),
        }
    };
    // 比べる版: 欄の値は短い言葉(「7 日後の版」など)にし、どの版かの説明は補足に下ろす(欄の値の大きさで文を出さない)
    let lag_days = meta.and_then(|m| m.lag_days);
    let evaluated_note = match &r.evaluated {
        Some(ev) => {
            let at: Option<&str> = Some(ev.at.as_str()).filter(|s| !s.is_empty()).or_else(|| if computed_on == Some("local") { meta.map(|m| m.generated_at.as_str()).filter(|s| !s.is_empty()) } else { None });
            // 決まった日数後の版は、補足の「セッションの終わりから N 日後」(lag_text)で何の何日後かを示す
            format!(
                "{} {}{}",
                if ev.mode.as_str() == "fixed" { "比べた時点" } else { "照合" },
                esc(&date_time_n(at)),
                lag_text(r.session_end.as_ref().and_then(|x| x.as_deref()), Some(&ev.at))
            )
        }
        None => String::new(),
    };
    let fields = [
        field(
            "照合の結果",
            &if r.outcome == Outcome::Measured { "照合できた".into() } else { esc(&label("unattributable")) },
            &match (r.outcome, r.reason) {
                (Outcome::Unattributable, Some(reason)) => esc(reason_label(reason.as_str())),
                _ => format!("照合できたまとまり {} / {}", int_i(measured_hunks), int_i(r.hunks.len() as i64)),
            },
        ),
        field(
            "VCS",
            &if multi { small(&r.repos.iter().map(repo_name).collect::<Vec<_>>().join(" / ")) } else { r.vcs.map_or_else(|| missing("不明"), |v| esc(vcs_label(v.as_str()))) },
            &format!("{}{}{}", if multi { format!("リポジトリ {} つで照合・", int_i(r.repos.len() as i64)) } else { String::new() }, esc(&place), if r.path_mapped == Some(true) { "・パスを設定で読み替え" } else { "" }),
        ),
        if multi {
            // 出所の説明は、出てくるものだけ(記録・推定の順)
            let notes: Vec<&str> = [RevisionSource::Observed, RevisionSource::Estimated].into_iter().filter(|s| r.repos.iter().any(|x| x.baseline.as_ref().is_some_and(|b| b.source == *s))).map(source_note).collect();
            field("開始時の基準", &small(&r.repos.iter().map(repo_baseline).collect::<Vec<_>>().join("/ ")), &esc(&notes.join("・")))
        } else {
            field(
                "開始時の基準",
                &r.baseline.as_ref().map_or_else(|| missing("なし"), |b| esc(if b.source.as_str() == "observed" { "記録" } else { "推定" })),
                &if baseline.is_empty() { String::new() } else { esc(baseline) },
            )
        },
        field("比べる版", &r.evaluated.as_ref().map_or_else(|| missing("なし"), |ev| esc(&eval_mode_short(ev.mode, lag_days))), &evaluated_note),
    ]
    .join("");
    let counts: String = STATUSES.iter().map(|k| format!("<tr><th scope=\"row\">{}</th><td class=\"num\">{}</td><td class=\"num\">{}</td></tr>", esc(&label(k)), int_i(count_of(&r.counts, k)), int_i(count_of(&r.lines, k)))).collect();
    let counts = format!("<div class=\"table-scroll\"><table class=\"ledger\"><thead><tr><th scope=\"col\">状態</th><th scope=\"col\" class=\"num\">まとまり</th><th scope=\"col\" class=\"num\">行</th></tr></thead><tbody>{counts}</tbody></table></div>");
    // リポジトリの中のファイルは、照合に使ったリポジトリ(無ければセッションのもの)からの相対パスで出す。照合と同じ relativeInside で決める
    let rel = |root: Option<&str>, p: &str| -> String { root.or(r.root.as_deref()).filter(|s| !s.is_empty()).and_then(|root| relative_inside(root, p)).unwrap_or_else(|| p.to_string()) };
    // まとまりの VCS は、照合に使ったリポジトリのもの(vcs-hunks.csv と同じ。古い結果はセッションの VCS、
    // 新しい結果でリポジトリの決まらなかったまとまりは空)
    let hunk_vcs = |h: &HunkRetention| -> String {
        match r.repos.iter().find(|x| Some(x.vcs) == h.vcs && Some(&x.root) == h.root.as_ref()) {
            Some(x) => esc(&repo_name(x)),
            None => hunk_repo_values(r, h).0.map_or_else(String::new, |v| esc(vcs_label(v.as_str()))),
        }
    };
    let rows: String = r
        .hunks
        .iter()
        .map(|h| {
            format!(
                "<tr><td class=\"num\">{}</td><td><code>{}</code></td><td>{}</td><td class=\"st\">{}{}</td>{}</tr>",
                int_i(h.id),
                esc(&rel(h.root.as_deref(), &h.path)),
                hunk_vcs(h),
                esc(&label(h.status.as_str())),
                h.reason.map(|x| format!("<span class=\"why\">{}</span>", esc(reason_label(x.as_str())))).unwrap_or_default(),
                STATUSES.iter().map(|k| format!("<td class=\"num\">{}</td>", int_i(count_of(&h.lines, k)))).collect::<String>()
            )
        })
        .collect();
    let table = if r.hunks.is_empty() {
        String::new()
    } else {
        format!(
            "<h3 class=\"gap\">まとまりごと</h3><div class=\"table-scroll\"><table class=\"ledger turns\"><thead><tr><th scope=\"col\" class=\"num\">番号</th><th scope=\"col\">ファイル</th><th scope=\"col\">VCS</th><th scope=\"col\">状態</th>{}</tr></thead><tbody>{rows}</tbody></table></div>",
            STATUSES.iter().map(|k| format!("<th scope=\"col\" class=\"num\">{}(行)</th>", esc(&label(k)))).collect::<String>()
        )
    };
    let excluded = if r.excluded_hunks != 0 { format!("<p class=\"note\">開始時の基準のファイルにもともとあった行だけでできたまとまり {} 件は数えていません。</p>", int_i(r.excluded_hunks)) } else { String::new() };
    sec.section_more("AI の変更の残存(VCS)", &format!("<div class=\"fields\" style=\"--cols:4\">{fields}</div>{counts}{table}{excluded}{unread}"), &lead, &more)
}

/// 版の印の書き方(Perforce = change N、SVN = rN、Git = 先頭 7 字)
fn rev_text(kind: VcsKind, rev: &str) -> String {
    match kind {
        VcsKind::P4 => format!("change {rev}"),
        VcsKind::Svn => format!("r{rev}"),
        VcsKind::Git => rev.chars().take(7).collect(),
    }
}

fn count_of(c: &atlas_core::vcs_retention::LineCounts, k: &str) -> i64 {
    match k {
        "kept" => c.kept,
        "modified" => c.modified,
        "missing" => c.missing,
        _ => c.unattributable,
    }
}

#[cfg(test)]
mod retention_tests {
    use super::*;

    fn result(repos: serde_json::Value, vcs: serde_json::Value, root: serde_json::Value) -> SessionRetention {
        serde_json::from_value(serde_json::json!({
            "sessionId": "s", "outcome": "measured", "vcs": vcs, "root": root, "baseline": {"rev": "3", "source": "estimated"}, "evaluated": null, "repos": repos,
            "hunks": [
                {"id": 1, "path": "X:\\zz\\assets\\a.c", "status": "kept", "lines": {"kept": 1, "modified": 0, "missing": 0, "unattributable": 0}, "vcs": "p4", "root": "X:\\zz\\assets"},
                {"id": 2, "path": "X:\\zz\\tools\\b.py", "status": "kept", "lines": {"kept": 1, "modified": 0, "missing": 0, "unattributable": 0}, "vcs": "svn", "root": "X:\\zz\\tools"},
                {"id": 3, "path": "X:\\zz\\note.txt", "status": "unattributable", "reason": "no_vcs", "lines": {"kept": 0, "modified": 0, "missing": 0, "unattributable": 1}},
            ],
            "excludedHunks": 0, "counts": {"kept": 2, "modified": 0, "missing": 0, "unattributable": 1}, "lines": {"kept": 2, "modified": 0, "missing": 0, "unattributable": 1},
            "provenance": {"aiChanges": "events", "baseline": "estimated", "context": {}}, "computedOn": "local",
        }))
        .unwrap()
    }

    fn html_of(r: &SessionRetention, work: Option<&str>) -> String {
        retention_section(&mut Sections { seq: 0, index: vec![] }, r, None, work)
    }

    /// 複数のリポジトリで照合したセッションは、VCS と開始時の基準をリポジトリごとに並べ、まとまりごとの表に VCS を出す
    #[test]
    fn mixed_vcs_rows() {
        let repos = serde_json::json!([
            {"vcs": "p4", "root": "X:\\zz\\assets", "baseline": {"rev": "3", "source": "estimated"}, "evaluated": {"rev": "3"}},
            {"vcs": "svn", "root": "X:\\zz\\tools", "baseline": {"rev": "1", "source": "estimated"}, "evaluated": {"rev": "1"}},
        ]);
        let html = html_of(&result(repos, serde_json::Value::Null, serde_json::Value::Null), Some("X:\\zz"));
        assert!(html.contains("Perforce / SVN"), "{html}");
        assert!(html.contains("リポジトリ 2 つで照合"), "{html}");
        assert!(html.contains("Perforce(基準 change 3・推定)/ SVN(基準 r1・推定)"), "{html}");
        assert!(html.contains("<th scope=\"col\">VCS</th>"), "{html}");
        // まとまりのパスは、そのまとまりのリポジトリからの相対パス
        assert!(html.contains("<td><code>a.c</code></td><td>Perforce</td>"), "{html}");
        assert!(html.contains("<td><code>b.py</code></td><td>SVN</td>"), "{html}");
        // 新しい結果で、リポジトリの決まらなかったまとまりの VCS は空(セッションの値で埋めない)
        assert!(html.contains("<td><code>X:\\zz\\note.txt</code></td><td></td>"), "{html}");

        // リポジトリが 1 つでセッションと同じなら、今までどおり 1 つだけ出す
        let one = result(serde_json::json!([{"vcs": "p4", "root": "X:\\zz\\assets", "baseline": {"rev": "3", "source": "estimated"}, "evaluated": null}]), serde_json::json!("p4"), serde_json::json!("X:\\zz\\assets"));
        let html = html_of(&one, None);
        assert!(!html.contains("つで照合") && !html.contains("基準 change"), "{html}");
        assert_eq!((rev_text(VcsKind::Git, "0123456789abcdef"), rev_text(VcsKind::Svn, "12")), ("0123456".to_string(), "r12".to_string()));
    }

    /// 比べる版の欄の値は短い言葉(日数が分かれば「7 日後の版」)で、説明の文は欄の値に入れない
    #[test]
    fn evaluated_value_is_short() {
        use atlas_core::vcs::EvalMode;
        assert_eq!(eval_mode_short(EvalMode::Fixed, Some(7)), "7 日後の版");
        assert_eq!(eval_mode_short(EvalMode::Fixed, None), "決まった日数後の版");
        assert_eq!(eval_mode_short(EvalMode::Worktree, Some(7)), "今の作業ツリー");
        let mut r = result(serde_json::json!([]), serde_json::json!("git"), serde_json::json!("X:\\zz"));
        r.evaluated = Some(atlas_core::vcs_retention::Evaluated { mode: EvalMode::Fixed, rev: None, at: "2026-05-16T02:58:00Z".into(), source: None });
        r.session_end = Some(Some("2026-05-09T02:58:00Z".into()));
        let html = html_of(&r, None);
        assert!(html.contains("<span class=\"k\">比べる版</span><span class=\"v\">決まった日数後の版</span><span class=\"n\">比べた時点 "), "{html}");
        assert!(html.contains("・セッションの終わりから 7 日後</span>"), "{html}");
        assert!(!html.contains("セッションの終わりから決まった日数後の版"), "{html}");
    }

    /// repos の無い古い結果は、まとまりの VCS をセッションの VCS で出す
    #[test]
    fn old_result_falls_back_to_session_vcs() {
        let mut r = result(serde_json::json!([]), serde_json::json!("git"), serde_json::json!("X:\\zz"));
        for h in &mut r.hunks {
            (h.vcs, h.root) = (None, None);
        }
        let html = html_of(&r, None);
        assert!(html.contains("<td><code>assets/a.c</code></td><td>Git</td>"), "{html}");
        assert!(html.contains("<td><code>note.txt</code></td><td>Git</td>"), "{html}");
    }

    /// 同じ種類のリポジトリが 2 つ以上あれば、根(作業フォルダからの相対。同じ・外ならフォルダ名)を添えて見分ける
    #[test]
    fn same_kind_repos_show_roots() {
        let repos = serde_json::json!([
            {"vcs": "git", "root": "X:\\zz", "baseline": {"rev": "0123456789", "source": "observed"}, "evaluated": null},
            {"vcs": "git", "root": "X:\\zz\\inner", "baseline": {"rev": "abcdef0123", "source": "estimated"}, "evaluated": null},
        ]);
        let mut r = result(repos, serde_json::json!("git"), serde_json::json!("X:\\zz"));
        r.hunks[0].vcs = Some(VcsKind::Git);
        r.hunks[0].root = Some("X:\\zz".into());
        r.hunks[1].vcs = Some(VcsKind::Git);
        r.hunks[1].root = Some("X:\\zz\\inner".into());
        let html = html_of(&r, Some("X:\\zz"));
        assert!(html.contains("Git(zz) / Git(inner)"), "{html}");
        assert!(html.contains("Git(zz・基準 0123456・記録)/ Git(inner・基準 abcdef0・推定)"), "{html}");
        assert!(html.contains("<td>Git(inner)</td>"), "{html}");
    }
}

/// 決まった並び(order)→ 残りは名前順、(unknown) は最後
fn ordered<'a>(keys: Vec<&'a String>, order: &[&str]) -> Vec<&'a String> {
    let rank = |k: &str| -> usize {
        if k == UNKNOWN_KEY {
            order.len() + 1
        } else {
            order.iter().position(|x| *x == k).unwrap_or(order.len())
        }
    };
    let mut keys = keys;
    keys.sort_by(|a, b| rank(a).cmp(&rank(b)).then_with(|| locale_compare(a, b)));
    keys
}

/// Phase 7: 実行の性質(モード・推論強度・起点・文脈・待ち時間・ツールの所要時間・摩擦の詳細・todo)
fn exec_section(sec: &mut Sections, r: &SessionRecord) -> String {
    let e = &r.exec;
    let modes = ordered(e.modes.by_mode.js_keys(), &MODE_ORDER);
    let mode_text = modes.iter().map(|k| format!("{} {}", mode_label(k), int_n(e.modes.by_mode[k.as_str()] as f64))).collect::<Vec<_>>().join("・");
    let eff_keys = ordered(e.efforts.js_keys(), &EFFORT_ORDER);
    let eff_text = eff_keys.iter().map(|k| format!("{} {} 回", effort_label(k), int_n(e.efforts[k.as_str()].requests))).collect::<Vec<_>>().join("・");
    let init_keys = ordered(e.initiators.js_keys(), &INITIATOR_ORDER);
    let init_total: i64 = init_keys.iter().map(|k| e.initiators[k.as_str()]).sum();
    let init_text = init_keys.iter().map(|k| format!("{} {}({})", initiator_label(k), int_n(e.initiators[k.as_str()] as f64), percent(e.initiators[k.as_str()] as f64, init_total as f64))).collect::<Vec<_>>().join("・");
    let c = &e.context;
    // system・会話がともに 0 なのは空の終了記録。割合が 100% にならないよう記録なしとみなす
    let ctx_empty = c.system_tokens == Some(0.0) && c.conversation_tokens == Some(0.0);
    let sys_tok = if ctx_empty { None } else { c.system_tokens };
    let conv_tok = if ctx_empty { None } else { c.conversation_tokens };
    let ctx_sum = match (sys_tok, conv_tok, c.tool_definitions_tokens) {
        (Some(a), Some(b), Some(t)) => Some(a + b + t),
        _ => None,
    };
    let ctx_sum_truthy = ctx_sum.is_some_and(|v| v != 0.0 && !v.is_nan());
    let ctx_note = [
        sys_tok.map(|v| format!("system {}", int_n(v))).unwrap_or_default(),
        conv_tok.map(|v| format!("会話 {}", int_n(v))).unwrap_or_default(),
        if c.tool_definitions_tokens.is_some() && !ctx_sum_truthy { "文脈に占める割合は出せない(system・会話の記録なし)".into() } else { String::new() },
        c.available_tool_count.map(|v| format!("使えるツール {} 個", int_n(v))).unwrap_or_default(),
        c.source
            .map(|s| {
                format!(
                    "出所: {}",
                    match s {
                        atlas_core::types::ContextSource::Shutdown => "終了時",
                        atlas_core::types::ContextSource::Compaction => "compaction",
                        atlas_core::types::ContextSource::Usage => "リクエストごとの利用記録",
                    }
                )
            })
            .unwrap_or_default(),
    ]
    .into_iter()
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>()
    .join("・");
    let small = |t: &str| format!("<span class=\"small\">{}</span>", esc(t));
    let fields = [
        // モードが 2 つ以上なら並びが長くなるので 1 段小さい字(推論強度・起点の欄と同じ)
        field("モード別の依頼", &if mode_text.is_empty() { missing("記録なし") } else if modes.len() > 1 { small(&mode_text) } else { esc(&mode_text) }, &if e.modes.inferred != 0 { format!("うち {} 回は記録が無く既定の interactive とみなした", int_i(e.modes.inferred)) } else { String::new() }),
        field("推論強度", &if eff_text.is_empty() { missing("記録なし") } else { small(&eff_text) }, ""),
        field("リクエストの起点", &if init_text.is_empty() { missing("記録なし") } else { small(&init_text) }, "明細のあるリクエストだけ"),
        field(
            "ツール定義のトークン",
            &c.tool_definitions_tokens.map_or_else(|| missing("記録なし"), |v| esc(&int_n(v))),
            &format!("{}{}", if ctx_sum_truthy { format!("文脈の {}・", esc(&percent(c.tool_definitions_tokens.unwrap_or(0.0), ctx_sum.unwrap_or(0.0)))) } else { String::new() }, esc(&ctx_note)),
        ),
    ]
    .join("");
    let fields = format!("<div class=\"fields\" style=\"--cols:4\">{fields}</div>");

    let mut lat = e.latency.js_entries();
    lat.sort_by(|a, b| ((b.1.ttft.len() + b.1.duration.len()) as i64).cmp(&((a.1.ttft.len() + a.1.duration.len()) as i64)).then_with(|| locale_compare(a.0, b.0)));
    let lat_table = if lat.is_empty() {
        String::new()
    } else {
        let rows: String = lat
            .iter()
            .map(|(m, l)| {
                let t = quantiles_of(&l.ttft);
                let d = quantiles_of(&l.duration);
                format!(
                    "<tr><th scope=\"row\" title=\"{}\">{}</th><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td></tr>",
                    esc(m),
                    esc(&model_label(m)),
                    int_i(t.n.max(d.n)),
                    esc(&ms_label(t.median, "—")),
                    esc(&ms_label(t.p90, "—")),
                    esc(&ms_label(d.median, "—")),
                    esc(&ms_label(d.p90, "—"))
                )
            })
            .collect();
        format!("<h3>モデル別の待ち時間</h3><div class=\"table-scroll\"><table class=\"ledger\"><thead><tr><th scope=\"col\">モデル</th><th scope=\"col\" class=\"num\">件数</th><th scope=\"col\" class=\"num\">最初のトークンまで(中央値)</th><th scope=\"col\" class=\"num\">同(p90)</th><th scope=\"col\" class=\"num\">全体(中央値)</th><th scope=\"col\" class=\"num\">全体(p90)</th></tr></thead><tbody>{rows}</tbody></table></div>")
    };

    let mut keys: Vec<&String> = Vec::new();
    for k in r.tools.durations.js_keys().into_iter().chain(r.tools.duration_outliers.js_keys()) {
        if !keys.contains(&k) {
            keys.push(k);
        }
    }
    let empty: Vec<f64> = Vec::new();
    let mut dur_tools: Vec<(&String, crate::exec::QuantileRow, i64)> = keys.into_iter().map(|k| (k, quantiles_of(r.tools.durations.get(k.as_str()).unwrap_or(&empty)), r.tools.duration_outliers.get(k.as_str()).copied().unwrap_or(0))).collect();
    dur_tools.sort_by(|a, b| {
        let (pa, pb) = (a.1.p90.unwrap_or(-1.0), b.1.p90.unwrap_or(-1.0));
        (pb - pa).partial_cmp(&0.0).unwrap_or(Ordering::Equal).then_with(|| locale_compare(a.0, b.0))
    });
    let out_total: i64 = dur_tools.iter().map(|x| x.2).sum();
    let dur_table = if dur_tools.is_empty() {
        String::new()
    } else {
        let rows: String = dur_tools
            .iter()
            .map(|(k, q, out)| format!("<tr><th scope=\"row\">{}</th><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td></tr>", esc(k), int_i(q.n), esc(&ms_label(q.median, "—")), esc(&ms_label(q.p90, "—")), if *out != 0 { int_i(*out) } else { "—".into() }))
            .collect();
        format!(
            "<h3>ツールの所要時間</h3><div class=\"table-scroll\"><table class=\"ledger\"><thead><tr><th scope=\"col\">ツール</th><th scope=\"col\" class=\"num\">回数</th><th scope=\"col\" class=\"num\">中央値</th><th scope=\"col\" class=\"num\">p90</th><th scope=\"col\" class=\"num\">外れ値(1 時間超)</th></tr></thead><tbody>{rows}</tbody></table></div>{}",
            if out_total != 0 { format!("<p class=\"note\">1 時間を超えた {} 回は外れ値として中央値・p90 から除いています。</p>", int_i(out_total)) } else { String::new() }
        )
    };

    let f = &r.friction_detail;
    let kv = |m: &JsMap<i64>, label: &dyn Fn(&str) -> String| -> String { by_count_then_name(m).iter().map(|(k, n)| format!("{} {}", label(k), int_n(*n as f64))).collect::<Vec<_>>().join("・") };
    let ident = |k: &str| k.to_string();
    let comp = &f.compaction;
    let fd = format!(
        "<h3>摩擦の詳細</h3><div class=\"fields\" style=\"--cols:4\">{}</div>",
        [
            field("権限の確認の結果", &if f.permissions.is_empty() { missing("なし") } else { small(&kv(&f.permissions, &ident)) }, &format!("確認 {} 回", int_i(r.friction.permission_requests))),
            field("エラーの種別", &if f.error_types.is_empty() { missing("なし") } else { small(&kv(&f.error_types, &error_type_label)) }, ""),
            field("サブエージェント失敗の理由", &if f.subagent_failures.is_empty() { missing("なし") } else { small(&kv(&f.subagent_failures, &subagent_failure_label)) }, ""),
            field(
                "compaction 自体のトークン",
                &if comp.recorded != 0 {
                    format!("<span class=\"small\">入力 {}・出力 {}</span>", esc(&int_n(comp.input)), esc(&int_n(comp.output)))
                } else {
                    missing(if r.friction.compactions != 0 { "記録なし" } else { "なし" })
                },
                &if comp.recorded != 0 {
                    // tokensRemoved を持つ compaction が無ければ 0 ではなく記録なし(古い記録は removedRecorded が無いので値で判断)
                    let recorded = comp.removed_recorded.unwrap_or(if comp.tokens_removed > 0.0 { 1 } else { 0 });
                    format!(
                        "{}減ったトークン {}",
                        if comp.nano_aiu != 0.0 && !comp.nano_aiu.is_nan() { format!("{} AIU・", esc(&dec_n(comp.nano_aiu / 1e9))) } else { String::new() },
                        if recorded > 0 { esc(&int_n(comp.tokens_removed)) } else { "記録なし".into() }
                    )
                } else {
                    String::new()
                },
            ),
        ]
        .join("")
    );

    let todo = match &r.todos {
        None => String::new(),
        Some(td) => {
            let truthy = |k: &str| td.by_status.get(k).is_some_and(|v| *v != 0.0 && !v.is_nan());
            let mut extra: Vec<&String> = td.by_status.js_keys().into_iter().filter(|k| !TODO_STATUS_ORDER.contains(&k.as_str())).collect();
            extra.sort_by(|a, b| js::cmp_utf16(a, b));
            let keys: Vec<String> = TODO_STATUS_ORDER.iter().map(|s| s.to_string()).chain(extra.into_iter().cloned()).filter(|k| truthy(k)).collect();
            let text = if td.total != 0.0 && !td.total.is_nan() {
                esc(&format!(
                    "{} 件(完了率 {}): {}・依存関係 {} 件",
                    int_n(td.total),
                    percent(td.by_status.get("done").copied().unwrap_or(0.0), td.total),
                    keys.iter().map(|k| format!("{} {}", todo_status_label(k), int_n(td.by_status[k.as_str()]))).collect::<Vec<_>>().join("・"),
                    int_n(td.deps)
                ))
            } else {
                "session.db はありますが todo はありません。".into()
            };
            format!("<h3>todo</h3><p class=\"note\">{text}</p>")
        }
    };

    // 失敗したサブエージェントの理由(同じ名前・同じ理由は 1 行にまとめて ×N を添える)
    let mut failed: indexmap::IndexMap<(&str, &str), i64> = indexmap::IndexMap::new();
    for a in &r.agents {
        if a.status != AgentStatus::Failed {
            continue;
        }
        let Some(err) = a.error.as_deref().filter(|s| !s.is_empty()) else { continue };
        *failed.entry((a.name.as_str(), err)).or_insert(0) += 1;
    }
    let reasons = if failed.is_empty() {
        String::new()
    } else {
        let items: String = failed
            .iter()
            .map(|((name, err), count)| {
                format!(
                    "<li>{}: {}{}</li>",
                    esc(name),
                    esc(&truncate(Some(err), 160)),
                    if *count > 1 { format!(" <span class=\"tag\">×{}</span>", int_i(*count)) } else { String::new() }
                )
            })
            .collect();
        format!("<h3>失敗したサブエージェント</h3><ul class=\"note\">{items}</ul>")
    };

    sec.section("実行の性質", &format!("{fields}{lat_table}{dur_table}{fd}{reasons}{todo}"), "モード・推論強度・リクエストの起点・文脈の内訳・待ち時間・ツールの所要時間・摩擦の詳細・todo")
}

pub struct DetailMemo {
    /// 描画済みの HTML
    pub html: String,
    pub updated_at: String,
}

pub struct DetailOptions<'a> {
    pub css: &'a str,
    pub code: &'a str,
    pub judgment: Option<&'a JudgmentSummary>,
    /// 段階 2: このセッションの依頼ごとの LLM 判定(依頼番号 → 判定)
    pub verdicts: Option<&'a TurnVerdicts>,
    /// LLM の判定の状態(build が判定の版と基準から決める。無ければ判定があるかだけで札を決める)
    pub judge_state: Option<atlas_core::judge_basis::JudgeState>,
    pub generated_at: &'a str,
    /// セッション記録(Markdown)のファイル名(同じフォルダ)。atlas export で作ったときだけ
    pub transcript_href: Option<&'a str>,
    /// Phase 11: 指示文・skill の閲覧ページ(../instructions.html)を作ったときだけ
    pub library_href: Option<&'a str>,
    /// 指示文と skill のページにその skill の節(本文)があるか
    pub skill_has_page: &'a dyn Fn(&str) -> bool,
    /// 指示文と skill のページにこのセッションの版が 1 つでもあるか
    pub library_has_session: bool,
    /// Phase 11: 全文記録(../full/<id>.md)を作ったときだけ
    pub full_href: Option<&'a str>,
    /// Phase 13: メモ。無ければ None
    pub memo: Option<&'a DetailMemo>,
    pub retention: Option<&'a SessionRetention>,
    pub retention_meta: Option<&'a RetentionMeta>,
    /// llm-wiki の参照を数えた集計か(atlas_core::wiki::wiki_state で、絞り込み前の全セッションから決める)
    pub wiki_state: WikiState,
    /// 管理ツールのタスクの行。タスクの設定も記録も無ければ None(行を出さない)
    pub task: Option<&'a DetailTask>,
}

/// 詳細ページの「タスク」の行(ReportData.tasks の、このセッションの紐づけと、紐づいたタスク)
#[derive(Debug, Clone, Default, PartialEq)]
pub struct DetailTask {
    /// 紐づけ。None は紐づけが無い(機械で決まらず、LLM でも手でもまだ決めていない)
    pub link: Option<DetailTaskLink>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct DetailTaskLink {
    /// 紐づいたタスク(並びは紐づけの順)。空は「どのタスクでもない」
    pub tasks: Vec<DetailTaskItem>,
    /// machine / llm / manual(セッションごとに 1 つ)
    pub source: String,
    pub reason: String,
    pub confidence: Option<f64>,
}

/// 紐づいたタスク 1 件(名前・状態はタスクの一覧にあるときだけ)
#[derive(Debug, Clone, PartialEq)]
pub struct DetailTaskItem {
    pub id: String,
    pub name: Option<String>,
    pub status: Option<String>,
    pub done: Option<bool>,
    /// 実働と推定人手工数をこのタスクに数えるか(tasks::metrics::counted_tasks。一覧に無いタスク・完了を確認した後に始めたセッションのタスクは false)
    pub counted: bool,
}

/// 紐づいたタスクの数 n と、そのうち工数を数えるタスクの数 k から、等分の 1 行(どちらも 1 つ以下で同じなら無し)。
/// session-tools.js の splitText と同じ文にする
pub fn task_split_text(n: usize, k: usize) -> Option<String> {
    if n <= 1 && k == n {
        return None;
    }
    let head = if n > 1 { format!("{n} つのタスクに紐づいています。") } else { String::new() };
    let body = match k {
        0 => "実働と推定人手工数は、どのタスクにも数えません".to_string(),
        1 => "実働と推定人手工数は、1 つのタスクにだけ数えます".to_string(),
        k => format!("実働と推定人手工数は、{k} つのタスクで等分して数えます"),
    };
    let note = if k < n { "(一覧に無いタスクと、完了を確認した後に始めたセッションのタスクには数えません)" } else { "" };
    Some(format!("{head}{body}{note}"))
}

impl DetailTask {
    /// ReportData.tasks(tasks::view::TasksView を値にしたもの)から、セッション id の行を作る
    pub fn from_view(tasks: &serde_json::Value, session: &str) -> DetailTask {
        use serde_json::Value;
        let Some(l) = tasks.get("links").and_then(|m| m.get(session)) else { return DetailTask::default() };
        let s = |v: Option<&Value>, k: &str| v.and_then(|v| v.get(k)).and_then(Value::as_str).map(str::to_string);
        let items = tasks.get("items").and_then(Value::as_array);
        let strs = |k: &str| -> Option<Vec<&str>> { l.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()) };
        let ids: Vec<&str> = strs("taskIds").unwrap_or_default();
        // 数えるタスク(無ければ、紐づいたタスクすべて)
        let counted: Vec<&str> = strs("countedTaskIds").unwrap_or_else(|| ids.clone());
        let tasks = ids
            .into_iter()
            .map(|t| {
                let item = items.and_then(|a| a.iter().find(|i| i.get("id").and_then(Value::as_str) == Some(t)));
                DetailTaskItem { id: t.to_string(), name: s(item, "name"), status: s(item, "status"), done: item.and_then(|i| i.get("done")).and_then(Value::as_bool), counted: counted.contains(&t) }
            })
            .collect();
        DetailTask {
            link: Some(DetailTaskLink {
                tasks,
                source: s(Some(l), "source").unwrap_or_default(),
                reason: s(Some(l), "reason").unwrap_or_default(),
                confidence: l.get("confidence").and_then(Value::as_f64),
            }),
        }
    }
}

/// 紐づけの出所の言葉(tasks::links::LinkSource::label と同じ。画面の lib/tasks.ts の LINK_SOURCE_LABEL とも同じ)
fn task_source_label(s: &str) -> &str {
    match s {
        "machine" => "機械",
        "llm" => "LLM",
        "manual" => "手動",
        x => x,
    }
}

/// 表題の下の「タスク」の行。atlas serve の画面では session-tools.js が、ここに変える操作を足す(読むだけの画面では足さない)。
/// 中身(.task-now)の書き方は session-tools.js の taskNow と同じにする(変えた後に書き直すため)
/// いくつかのタスクに紐づいたときは、紐づいたタスクを並べ(ul)、その下に等分の 1 行を添える
fn task_row(id: &str, t: &DetailTask) -> String {
    let body = match &t.link {
        None => format!("<span class=\"task-v\" data-testid=\"detail-task-name\">{}</span>", missing("紐づけなし")),
        Some(l) => {
            let v = if l.tasks.is_empty() {
                format!("<span class=\"task-v\" data-testid=\"detail-task-name\">{}</span>", missing("どのタスクでもない"))
            } else {
                let items: String = l
                    .tasks
                    .iter()
                    .map(|x| {
                        format!(
                            "<li class=\"task-item\" data-testid=\"detail-task-item\"><span class=\"task-v\" data-testid=\"detail-task-name\">{}<span class=\"id\" translate=\"no\">({})</span></span>{}{}</li>",
                            esc(x.name.as_deref().filter(|n| !n.is_empty()).unwrap_or(&x.id)),
                            esc(&x.id),
                            match (&x.status, x.done) {
                                (Some(st), Some(d)) => format!("<span class=\"task-st\" data-testid=\"detail-task-status\">状態: {}({})</span>", esc(if st.is_empty() { "—" } else { st }), if d { "完了" } else { "未完了" }),
                                _ => String::new(),
                            },
                            // 工数に数えないタスクは注意の札(印と言葉)。session-tools.js の taskNow も同じ形
                            match (x.counted, x.name.is_some()) {
                                (true, _) => String::new(),
                                (false, false) => format!("<span class=\"tag warn task-skip\" data-testid=\"detail-task-skip\">{WARN}一覧にないタスク(工数に数えない)</span>"),
                                (false, true) => format!("<span class=\"tag warn task-skip\" data-testid=\"detail-task-skip\">{WARN}完了を確認した後に始めたセッション(工数に数えない)</span>"),
                            }
                        )
                    })
                    .collect();
                let split = task_split_text(l.tasks.len(), l.tasks.iter().filter(|x| x.counted).count())
                    .map(|t| format!("<span class=\"task-split\" data-testid=\"detail-task-split\">{}</span>", esc(&t)))
                    .unwrap_or_default();
                format!("<ul class=\"task-list\">{items}</ul>{split}")
            };
            let reason = if l.reason.is_empty() { String::new() } else { format!("({})", esc(&l.reason)) };
            let conf = l.confidence.map(|c| format!("・確度 {}%", (c * 100.0).round() as i64)).unwrap_or_default();
            format!("{v}<span class=\"task-src\" data-testid=\"detail-task-source\">紐づけ: {}{reason}{conf}</span>", esc(task_source_label(&l.source)))
        }
    };
    format!(
        "<div class=\"task-row\" id=\"task-row\" data-session=\"{}\" data-testid=\"detail-task\" role=\"group\" aria-label=\"管理ツールのタスク\"><span class=\"k\">タスク</span><div class=\"task-now\">{body}</div><a class=\"term\" href=\"../glossary.html#task-link-source\">紐づけの出所とは</a></div>",
        esc(id)
    )
}

const DETAIL_CSS: &str = include_str!("../assets/detail.css");

/// Phase 13: メモの節。無ければ hidden の空の節を置く(atlas serve では編集の script がここに描く)
fn memo_section(id: &str, memo: Option<&DetailMemo>) -> String {
    let body = memo.map(|m| format!("<div class=\"memo-body\">{}</div>", m.html)).unwrap_or_default();
    let when = memo.map(|m| format!("<p>更新 {}</p>", esc(&date_time_n(Some(&m.updated_at))))).unwrap_or_default();
    format!(
        "<section class=\"section\" id=\"memo\" aria-labelledby=\"memo-h\" data-session=\"{}\"{}><div class=\"section-head\"><h2 id=\"memo-h\">メモ</h2>{when}</div>{body}</section>",
        esc(id),
        if memo.is_some() { "" } else { " hidden" }
    )
}

fn opt_str<'a>(v: &'a Option<String>) -> Option<&'a str> {
    v.as_deref().filter(|s| !s.is_empty())
}

/// LLM の判定の札(工数と依頼ごとの採用をまとめて 1 つ。済み / 一部 / 未判定 / 古い)。状態は文字で出す(色だけに頼らない)。
/// 判定できるものが無い(依頼の無い)セッションには出さない。state は build が判定の版と基準から決めたもの(atlas_core::judge_basis::judge_state)。
/// 無ければ(版と基準を見ない呼び方)、判定があるかだけで決める
fn judge_tags(r: &SessionRecord, judgment: Option<&JudgmentSummary>, verdicts: Option<&TurnVerdicts>, state: Option<atlas_core::judge_basis::JudgeState>) -> String {
    use atlas_core::judge_basis::{JudgeMark, JudgeStateKind, SessionNow, VersionKind};
    if !(r.turns > 0 || opt_str(&r.first_user_message).is_some()) {
        return String::new();
    }
    let m = r.analysis.turn_stats.as_ref().map_or(0, Vec::len);
    let has = |i: usize| verdicts.is_some_and(|v| v.contains_key(&atlas_core::tables::turn_key(i as f64)));
    let done = (1..=m).filter(|i| has(*i)).count();
    let st = state.unwrap_or_else(|| {
        let now = SessionNow { updated_at: None, turns: r.turns, main_turns: m, text_available: None };
        let legacy = JudgeMark::default();
        atlas_core::judge_basis::judge_state(&now, judgment.map(|_| &legacy), &|t| has(t).then(JudgeMark::default))
    });
    let detail = if m > 0 { format!("工数 {}・依頼 {} / {} 件", if judgment.is_some() { "済み" } else { "未判定" }, int_i(done as i64), int_i(m as i64)) } else { format!("工数 {}", if judgment.is_some() { "済み" } else { "未判定" }) };
    let value = match st.state {
        JudgeStateKind::Done => format!("{CHECK}済み"),
        JudgeStateKind::Partial => format!("一部({})", esc(&detail)),
        JudgeStateKind::None => missing("未判定"),
        JudgeStateKind::Old => {
            let why = if st.version == Some(VersionKind::Old) { "判定の指示の版が古い" } else { "判定の後にセッションが続いた" };
            format!("古い({why})")
        }
    };
    let title = format!("推定人手工数・成果の質(judgments.json)と依頼ごとの採用(turn-judgments.json)の LLM の判定。{detail}");
    format!("<span class=\"tag judge\" data-testid=\"judge-state\" data-state=\"{}\" title=\"{}\"><span class=\"k\">LLM の判定</span>{value}</span>", match st.state {
        JudgeStateKind::Done => "done",
        JudgeStateKind::Partial => "partial",
        JudgeStateKind::None => "none",
        JudgeStateKind::Old => "old",
    }, esc(&title))
}

pub fn render_detail_html(r: &SessionRecord, o: &DetailOptions<'_>) -> String {
    let mut sec = Sections::default();
    let has_page = o.skill_has_page;
    let t = &r.tokens;
    let lines = &r.lines;
    let title = match opt_str(&r.name) {
        Some(n) => truncate(Some(n), 120),
        None => "(名前なし)".to_string(),
    };
    let project = short_project_label(&r.project);
    let branch = opt_str(&r.branch);
    let person = r.person.as_ref().and_then(|p| p.as_deref()).filter(|s| !s.is_empty());

    let record_source = |s: &atlas_core::types::SessionSource| match s {
        atlas_core::types::SessionSource::Db => ("db", "データベース"),
        atlas_core::types::SessionSource::Dir => ("dir", "ログのフォルダ"),
    };
    let coverage = coverage_of(t.input, t.output, t.source.as_str());
    let meta = [
        person.map(|p| format!("<span class=\"tag\" title=\"送り先の、人のフォルダの名前\">人: {}</span>", esc(p))).unwrap_or_default(),
        format!("<span class=\"tag\" title=\"{}\">プロジェクト: {}</span>", esc(project_source_label(r.project_source)), esc(&project)),
        format!("<span class=\"tag\">クライアント: {}</span>", esc(r.client.as_deref().unwrap_or("不明"))),
        branch.map(|b| format!("<span class=\"tag\">ブランチ: {}</span>", esc(b))).unwrap_or_default(),
        opt_str(&r.copilot_version).map(|v| format!("<span class=\"tag\">Copilot {}</span>", esc(v))).unwrap_or_default(),
        format!(
            "<span class=\"tag\" title=\"{}\">記録の出所: {}</span>",
            esc(&format!("読んだ記録: {}", r.sources.iter().map(|s| record_source(s).0).collect::<Vec<_>>().join(" + "))),
            esc(&r.sources.iter().map(|s| record_source(s).1).collect::<Vec<_>>().join(" + "))
        ),
        if t.input.is_none() { format!("<span class=\"tag warn\">{WARN}入力トークン記録なし</span>") } else { String::new() },
        if r.empty { "<span class=\"tag\">空のセッション(依頼・ツール・応答なし)</span>".into() } else { String::new() },
        judge_tags(r, o.judgment, o.verdicts, o.judge_state),
        format!("<span class=\"tag id\"><span class=\"sr-only\">セッション ID </span>{}</span>", esc(&r.id)),
    ]
    .join("");

    // 表題の下の 1 行: いつ・どれだけの時間・どのモデルで(何のセッションかを最初の 1 画面で読ませる)
    let started = r.created_at.as_deref().filter(|s| !s.is_empty()).map_or_else(|| missing("記録なし"), |s| esc(&date_time_n(Some(s))));
    let models_text = if r.models.is_empty() {
        missing("不明")
    } else {
        format!("<span title=\"{}\">{}</span>", esc(&r.models.join("、")), esc(&r.models.iter().map(|m| model_label(m)).collect::<Vec<_>>().join("、")))
    };
    let when = format!(
        "<p class=\"when\" data-testid=\"detail-when\"><span>開始 {started}</span><span>所要 {}</span><span>モデル {models_text}</span></p>",
        if r.duration_ms.is_some() { esc(&duration(r.duration_ms, "不明")) } else { missing("記録なし") }
    );

    // 概要の指標カード: どれだけ動いたか(実働・依頼・AI 使用量・トークン・摩擦)と、LLM の推定(推定人手工数は「推定」の札と幅)
    let judgment_hours = o.judgment.and_then(|j| j.hours);
    let input_missing = if coverage == "none" { "記録なし" } else { "推計不可" };
    let f = &r.friction;
    // 摩擦の内訳は多いものから 3 つまで(0 は出さない)
    let mut friction_parts: Vec<(&str, i64)> = vec![("ツールの失敗", f.tool_failures), ("中断", f.aborts), ("エラー", f.errors), ("文脈圧縮", f.compactions), ("権限の確認", f.permission_requests), ("ask_user", f.ask_user), ("agent の失敗", f.subagent_failures)];
    friction_parts.retain(|x| x.1 > 0);
    friction_parts.sort_by_key(|x| std::cmp::Reverse(x.1));
    let friction_note = if friction_parts.is_empty() { "記録された摩擦はありません".to_string() } else { friction_parts.iter().take(3).map(|(k, v)| format!("{k} {}", int_i(*v))).collect::<Vec<_>>().join("・") };
    let cards = [
        metric("active", "実働時間", &esc(&duration(r.active_ms, "記録なし")), r.active_ms.is_none(), &format!("所要 {}", esc(&duration(r.duration_ms, "記録なし")))),
        metric(
            "turns",
            "依頼(ターン)",
            &int_i(r.turns),
            false,
            &format!(
                "応答 {}{}",
                int_i(r.assistant_messages),
                if r.autopilot_continuations != 0 { format!("・autopilot の自動継続 {} 回は含めない", int_i(r.autopilot_continuations)) } else { String::new() }
            ),
        ),
        metric(
            "aiu",
            "AI 使用量(AIU)",
            &t.nano_aiu.map_or_else(|| "記録なし".to_string(), |v| esc(&dec_n(v / 1e9))),
            t.nano_aiu.is_none(),
            &t.premium_requests.map(|v| format!("premium request {}", esc(&dec_n(v)))).unwrap_or_default(),
        ),
        // トークンの記録が何も無いセッションは「記録なし」、出力だけのセッションは「推計不可」(0 と見分ける)
        metric(
            "input",
            "入力トークン",
            &t.input.map_or_else(|| input_missing.to_string(), |v| esc(&int_n(v))),
            t.input.is_none(),
            &format!("出力 {}・{}", if coverage == "none" { "記録なし".to_string() } else { esc(&int_n(t.output)) }, esc(source_label(t.source))),
        ),
        metric("friction", "摩擦", &int_i(friction_total(&r.friction)), false, &esc(&friction_note)),
        metric(
            "human",
            "推定人手工数<span class=\"est-tag\">推定</span>",
            &judgment_hours.map_or_else(|| "未判定".to_string(), |h| format!("{}{NB}時間", esc(&dec_n(h)))),
            judgment_hours.is_none(),
            &match (o.judgment, judgment_hours) {
                (Some(j), Some(_)) => {
                    let range = hours_range(j);
                    format!("{}{}・LLM の推定", if range.is_empty() { String::new() } else { format!("{range}・") }, esc(&confidence_label(j.confidence)))
                }
                _ => "LLM の判定(工数)を回すと出ます".into(),
            },
        ),
    ]
    .join("");
    let overview = format!("<div class=\"metrics-wrap\"><div class=\"metrics\" data-testid=\"detail-metrics\">{cards}</div></div>");

    // 記録の明細: 指標カードに載せなかった細かい値(トークンの内訳・リクエスト・呼び出し・変更行数)
    let ledger = [
        field("入力トークン", &t.input.map_or_else(|| missing(input_missing), |v| esc(&int_n(v))), &esc(source_label(t.source))),
        field("出力トークン", &if coverage == "none" { missing("記録なし") } else { esc(&int_n(t.output)) }, &esc(source_label(t.source))),
        field("うち推論トークン", &n(t.reasoning), ""),
        field("キャッシュ読取", &n(t.cache_read), &t.cache_write.map(|v| format!("書込 {}", esc(&int_n(v)))).unwrap_or_default()),
        field("premium request", &t.premium_requests.map_or_else(|| missing("記録なし"), |v| esc(&dec_n(v))), &if t.premium_requests.is_none() { String::new() } else { esc(premium_note(t)) }),
        field("API リクエスト", &requests_value(t), &esc(requests_note(t))),
        field("ツール呼び出し", &int_i(r.tools.total), &if r.tools.internal.total != 0 { format!("内部ツール {} 回は除外", int_i(r.tools.internal.total)) } else { String::new() }),
        field("変更行数", &if lines.source == LineSource::None { missing("記録なし") } else { format!("+{} / −{}", esc(&int_n(lines.added)), esc(&int_n(lines.removed))) }, &esc(&lines_note_text(lines))),
        field("skill / agent / hook", &format!("{} / {} / {}", int_i(r.skills.len() as i64), int_i(r.agents.len() as i64), int_i(r.hooks.total)), ""),
        field("AI 使用量(nano AIU)", &t.nano_aiu.map_or_else(|| missing("記録なし"), |v| esc(&int_n(v))), "AIU の 10 億倍の内部単位"),
    ]
    .join("");

    let mut parts: Vec<String> = Vec::new();
    parts.push(memo_section(&r.id, o.memo));
    if o.memo.is_some() {
        sec.index.push(("memo".into(), "メモ".into()));
    }
    parts.push(sec.section("概要", &overview, ""));
    if let Some(j) = o.judgment {
        parts.push(judgment_section(&mut sec, j, r.active_ms));
    }
    parts.push(sec.section("記録の明細", &format!("<div class=\"fields\" style=\"--cols:5\">{ledger}</div>"), "トークン・リクエスト・呼び出しの細かい値です。記録の無い値は「記録なし」と書き、0 と分けています。"));
    if let Some(rt) = o.retention {
        parts.push(retention_section(&mut sec, rt, o.retention_meta, r.git_root.as_deref().or(r.cwd.as_deref())));
    }

    let first = opt_str(&r.first_user_message);
    let last = opt_str(&r.last_assistant_message);
    if first.is_some() || last.is_some() {
        let msg = |x: Option<&str>| match x {
            Some(t) => format!("<blockquote class=\"msg\">{}</blockquote>", esc(t)),
            None => format!("<p class=\"note\">{}</p>", missing("記録なし")),
        };
        parts.push(sec.section("最初の依頼と最後の応答", &format!("<div class=\"two\"><div><h3>最初の依頼</h3>{}</div><div><h3>最後の応答</h3>{}</div></div>", msg(first), msg(last)), ""));
    }

    let models: Vec<(String, &TokenCounts)> = t.by_model.js_entries().into_iter().map(|(k, v)| (model_label(k), v)).collect();
    let agents_tok: Vec<(String, &TokenCounts)> = t.by_agent.js_entries().into_iter().map(|(k, v)| (k.clone(), v)).collect();
    parts.push(sec.section(
        "トークン内訳",
        &format!(
            "{}{}",
            if models.is_empty() { "<p class=\"note\">モデル別の記録はありません。</p>".into() } else { token_table(&models, "モデル") },
            if agents_tok.len() > 1 { format!("<h3 class=\"gap\">エージェント別</h3>{}", token_table(&agents_tok, "エージェント(main は親)")) } else { String::new() }
        ),
        &esc(source_label(t.source)),
    ));

    let internal = r.tools.internal.by_name.js_entries();
    parts.push(sec.section(
        "ツール内訳",
        &format!(
            "{}{}",
            tool_table(r),
            if internal.is_empty() { String::new() } else { format!("<p class=\"note\">内部ツール(作業としては数えないもの): {}</p>", esc(&internal.iter().map(|(k, v)| format!("{k} ×{v}")).collect::<Vec<_>>().join("、"))) }
        ),
        "",
    ));

    let skills = if r.skills.is_empty() {
        "<p class=\"note\">skill の呼び出しはありません。</p>".to_string()
    } else {
        let rows: String = r
            .skills
            .iter()
            .map(|s| {
                format!(
                    "<tr><td>{}</td><td class=\"num\">{}</td><td>{}</td><td>{}</td></tr>",
                    match o.library_href {
                        Some(h) if has_page(&s.name) => format!("<a href=\"{}#{}\">{}</a>", esc(h), esc(&skill_anchor(&s.name)), esc(&s.name)),
                        _ => esc(&s.name),
                    },
                    esc(&date_time_n(s.at.as_deref())),
                    esc(match s.trigger {
                        Some(SkillTrigger::User) => "利用者",
                        Some(SkillTrigger::Agent) => "エージェント",
                        None => "不明",
                    }),
                    esc(match s.via {
                        SkillVia::Both => "ツール + イベント",
                        SkillVia::Tool => "ツール",
                        SkillVia::Event => "イベント",
                    })
                )
            })
            .collect();
        format!("<div class=\"table-scroll\"><table class=\"ledger\"><thead><tr><th scope=\"col\">skill</th><th scope=\"col\">時刻</th><th scope=\"col\">呼んだ側</th><th scope=\"col\">記録の形</th></tr></thead><tbody>{rows}</tbody></table></div>")
    };
    let agents = if r.agents.is_empty() {
        "<p class=\"note\">サブエージェントの起動はありません。</p>".to_string()
    } else {
        let rows: String = r
            .agents
            .iter()
            .map(|a| {
                format!(
                    "<tr><td>{}</td><td>{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td></tr>",
                    esc(&a.name),
                    match a.status {
                        AgentStatus::Failed => "<span class=\"tag warn\">失敗</span>",
                        AgentStatus::Running => "未完了",
                        AgentStatus::Completed => "完了",
                    },
                    esc(&date_time_n(a.started_at.as_deref())),
                    n(a.total_tokens),
                    n(a.total_tool_calls)
                )
            })
            .collect();
        format!("<div class=\"table-scroll\"><table class=\"ledger\"><thead><tr><th scope=\"col\">agent</th><th scope=\"col\">状態</th><th scope=\"col\">開始</th><th scope=\"col\" class=\"num\">トークン</th><th scope=\"col\" class=\"num\">ツール</th></tr></thead><tbody>{rows}</tbody></table></div>")
    };
    let mut hook_rows: Vec<(String, i64)> = r.hooks.by_type.js_entries().into_iter().map(|(k, v)| (k.clone(), *v)).collect();
    hook_rows.sort_by(|a, b| b.1.cmp(&a.1));
    let hooks = count_table(&hook_rows, "hook の種類", "実行回数", "hook の実行はありません。");
    parts.push(exec_section(&mut sec, r));

    parts.push(sec.section("skills / agents / hooks", &format!("<div class=\"two\"><div><h3>skills</h3>{skills}</div><div><h3>agents</h3>{agents}</div></div><h3 class=\"gap\">hooks</h3>{hooks}"), ""));

    let inst_rows = merge_instruction_rows(&r.instructions);
    let inst = if inst_rows.is_empty() {
        "<p class=\"note\">指示ファイルの注入は見つかりませんでした。</p>".to_string()
    } else {
        let rows: String = inst_rows
            .iter()
            .map(|i| {
                let heading = clean_heading(&i.heading, Some(80));
                let heading = if heading.is_empty() { "(見出しなし)".to_string() } else { heading };
                format!(
                    "<tr><td>{}</td><td>{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td class=\"num\">{}</td><td>{}</td></tr>",
                    esc(if i.file == InstructionFile::Unknown { "不明(特定できず)" } else { i.file.as_str() }),
                    esc(match i.scope {
                        InstructionScope::Repo => "リポジトリ",
                        InstructionScope::User => "ユーザー",
                        InstructionScope::Unknown => "不明",
                    }),
                    int_i(i.chars),
                    int_i(i.injections),
                    esc(&date_time_n(i.first_seen_at.as_deref())),
                    match o.library_href {
                        Some(h) => format!("<a href=\"{}#v-{}\">{}</a>", esc(h), esc(&i.content_hash), esc(&heading)),
                        None => esc(&heading),
                    }
                )
            })
            .collect();
        format!(
            "<div class=\"table-scroll\"><table class=\"ledger\"><thead><tr><th scope=\"col\">ファイル</th><th scope=\"col\">範囲</th><th scope=\"col\" class=\"num\">文字数</th><th scope=\"col\" class=\"num\">注入回数</th><th scope=\"col\">初出</th><th scope=\"col\">先頭の見出し</th></tr></thead><tbody>{rows}</tbody></table></div>"
        )
    };
    // このセッションの指示文と skill を 1 か所に
    let lib_session = match o.library_href {
        Some(h) if o.library_has_session => Some(format!("{h}#session={}", encode_uri_component(&r.id))),
        _ => None,
    };
    parts.push(sec.section(
        "指示文と skill",
        &format!("<h3>指示文</h3>{inst}<h3 class=\"gap\">skill</h3>{}", skills_in_session(r, o.library_href, has_page)),
        &lib_session.as_ref().map(|l| format!("<a href=\"{}\">このセッションの分だけを「指示文と skill」のページで開く</a>(本文と版の差分)", esc(l))).unwrap_or_default(),
    ));

    // Phase 11: data.db(デスクトップアプリ)の許可リストの列
    if let Some(dk) = r.desktop.as_ref().and_then(|d| d.as_ref())
        && (dk.session.is_some() || dk.workspace.is_some())
    {
        let empty = serde_json::Map::new();
        let s = dk.session.as_ref().unwrap_or(&empty);
        let w = dk.workspace.as_ref().unwrap_or(&empty);
        let v = |x: Option<&Value>| -> String {
            match x {
                None | Some(Value::Null) => "—".into(),
                Some(Value::String(t)) if t.is_empty() => "—".into(),
                Some(x) => esc(&js::to_js_string(x)),
            }
        };
        // 長くなりうる文字の値(モデル名・ID・workspace の名前)は 1 段小さい字にする(欄の値の大きさで何行にも割れないように)
        let sv = |x: Option<&Value>| -> String {
            match x {
                None | Some(Value::Null) => "—".into(),
                Some(Value::String(t)) if t.is_empty() => "—".into(),
                Some(x) => small(&js::to_js_string(x)),
            }
        };
        let numv = |x: Option<&Value>| -> Option<String> {
            match x {
                None | Some(Value::Null) => None,
                Some(x) => Some(esc(&int_n(crate::transcript::number(Some(x))))),
            }
        };
        let fields = [
            field("モード / エージェント", &v(s.get("mode")), &v(s.get("agent"))),
            field("モデル / 推論強度", &sv(s.get("model")), &v(s.get("reasoning_effort"))),
            field("文脈の層 / 現在のトークン", &v(s.get("context_tier")), &numv(s.get("context_current_tokens")).unwrap_or_default()),
            field("権限 / 自動承認 / sandbox", &v(s.get("permission_mode")), &format!("自動承認 {}・sandbox {}", v(s.get("auto_approve")), v(s.get("sandbox_enabled")))),
            field("入力 / 出力トークン(アプリの累計)", &numv(s.get("total_input_tokens")).unwrap_or_else(|| "—".into()), &numv(s.get("total_output_tokens")).map(|x| format!("出力 {x}")).unwrap_or_default()),
            field("fork 元", &sv(s.get("forked_from_session_id")), ""),
            field("workspace / ブランチ", &sv(w.get("name")), &v(w.get("branch"))),
            field("コミット(checkpoints)/ 文脈の計測点", &int_i(dk.checkpoints.len() as i64), &format!("文脈 {} 点・activity {}", int_i(dk.context_usage.len() as i64), int_i(dk.activity.len() as i64))),
        ]
        .join("");
        parts.push(sec.section_more(
            "デスクトップアプリの記録(data.db)",
            &format!("<div class=\"fields\" style=\"--cols:4\">{fields}</div>"),
            "デスクトップアプリ(data.db)から許可リストの列だけを読んだもの。",
            "資格情報の列と表は開いていません。-wal の未反映分は読めないので、最近の更新は欠けることがあります。",
        ));
    }

    let w = &r.wiki;
    // 欄を出すのは vault に触れた(書き込みを含む)セッション。参照したかは欄の中の 1 行で分ける
    let wiki_used = w.touched();
    // 同じページを何度も読むことがあるので、1 行にまとめて ×N を添える(読んだ順)
    let mut page_counts: indexmap::IndexMap<&str, i64> = indexmap::IndexMap::new();
    for p in &w.page_reads {
        *page_counts.entry(p.as_str()).or_insert(0) += 1;
    }
    let pages = if !page_counts.is_empty() {
        format!("<ul class=\"note\">{}</ul>", page_counts.iter().map(|(p, c)| format!("<li>{}{}</li>", esc(p), if *c > 1 { format!(" <span class=\"tag\">×{}</span>", int_i(*c)) } else { String::new() })).collect::<String>())
    } else {
        String::new()
    };
    parts.push(sec.section(
        "llm-wiki の参照",
        &if o.wiki_state == WikiState::NotCounted {
            format!("<p class=\"note\" data-testid=\"wiki-not-counted\">{}</p>", esc(WIKI_NOT_COUNTED))
        } else if o.wiki_state == WikiState::NoRecord {
            // 古い集計で、どのセッションも vault に触れていない: 「参照はありません」とは言い切れない
            format!("<p class=\"note\" data-testid=\"wiki-no-record\">{}</p>", esc(WIKI_NO_RECORD))
        } else if wiki_used {
            let kind = if w.referenced() { "参照した" } else { "書き込みだけ(参照したセッションには数えません)" };
            format!(
                "<div class=\"fields\" style=\"--cols:5\">{}</div><p class=\"note\" data-testid=\"wiki-kind\">このセッションの扱い: {kind}</p>{pages}",
                [
                    field("索引", &int_i(w.index_reads), ""),
                    field("個別ページ", &int_i(w.page_reads.len() as i64), &if page_counts.len() != w.page_reads.len() { format!("{} ページ", int_i(page_counts.len() as i64)) } else { String::new() }),
                    field("wiki skill", &int_i(w.skill_calls.len() as i64), &esc(&w.skill_calls.join("、"))),
                    field("書き込み", &int_i(w.writes), ""),
                    field("その他", &int_i(w.other_calls), ""),
                ]
                .join("")
            )
        } else {
            "<p class=\"note\">llm-wiki の参照はありません。</p>".into()
        },
        "",
    ));

    let judged = o.verdicts.is_some_and(|v| !v.is_empty());
    let turns = turn_table(r, o.verdicts);
    parts.push(sec.section_more("依頼ごとの経過", &turns, &turn_lead(r, judged), &turn_more(judged)));
    if let Some(t) = &r.tests {
        parts.push(tests_section(&mut sec, t));
    }
    if let Some((table, lead, more)) = failure_ledger(r) {
        parts.push(sec.section_more("失敗と拒否(1 件ごと)", &table, &lead, &more));
    }

    let f = &r.friction;
    parts.push(sec.section(
        "摩擦",
        &format!(
            "<div class=\"fields\" style=\"--cols:3\">{}</div>",
            [
                field("compaction", &int_i(f.compactions), ""),
                field("中断(abort)", &int_i(f.aborts), ""),
                field("エラー", &int_i(f.errors), "session.error(ツール失敗・サブエージェントの失敗は別)"),
                field("権限の確認", &int_i(f.permission_requests), ""),
                field("ask_user", &int_i(f.ask_user), ""),
                field("ツール失敗", &int_i(f.tool_failures), ""),
                field("agent 失敗", &int_i(f.subagent_failures), ""),
                field(
                    "モデル変更",
                    &int_i(f.model_changes),
                    &format!(
                        "摩擦の合計には含めない{}",
                        match r.friction_detail.agent_model_changes {
                            Some(n) if n != 0 => format!("。サブエージェントの起動に伴う切り替え {} 回は含めない", int_i(n)),
                            _ => String::new(),
                        }
                    ),
                ),
                field("モード変更", &int_i(f.mode_changes), "摩擦の合計には含めない"),
            ]
            .join("")
        ),
        "",
    ));

    let files = &r.files;
    let file_list = |xs: &[String]| -> String {
        if xs.is_empty() {
            "<p class=\"note\">なし</p>".into()
        } else {
            format!("<ul class=\"note\">{}</ul>", xs.iter().map(|p| format!("<li>{}</li>", esc(p))).collect::<String>())
        }
    };
    parts.push(sec.section(
        "変更したファイル",
        &format!(
            "<div class=\"three\"><div><h3>変更 {} 件</h3>{}</div><div><h3>作成 {} 件</h3>{}</div><div><h3>削除 {} 件</h3>{}</div></div>{}",
            int_i(files.changed.len() as i64),
            file_list(&files.changed),
            int_i(files.created.len() as i64),
            file_list(&files.created),
            int_i(files.deleted.len() as i64),
            file_list(&files.deleted),
            if files.session_state != 0 { format!("<p class=\"note\">Copilot のセッション用ファイル(~/.copilot/session-state/ 配下の plan.md など){} 件は一覧から外しています。</p>", int_i(files.session_state)) } else { String::new() }
        ),
        "パスは作業フォルダ基準の絶対パスにそろえ、同じファイルは 1 回だけ載せています(Windows は大文字小文字を区別しない)",
    ));

    parts.push(sec.section(
        "時系列",
        &if r.timeline.is_empty() {
            "<p class=\"note\">イベントログ(events.jsonl)が無いため時系列はありません。</p>".into()
        } else {
            format!("<div class=\"table-scroll\"><table class=\"ledger\"><thead><tr><th scope=\"col\">時刻</th><th scope=\"col\">種類</th><th scope=\"col\">内容</th></tr></thead><tbody>{}</tbody></table></div>", r.timeline.iter().map(timeline_row).collect::<String>())
        },
        "依頼の区切り・ツール群・エージェント・文脈圧縮などを粗くまとめたもの",
    ));

    let unknown = r.unknown_event_types.js_entries();
    parts.push(sec.section(
        "ログの状態",
        &format!(
            "<p class=\"note\">イベント {} 件、読めなかった行 {} 行。{}</p>",
            int_i(r.events.total),
            int_i(r.events.bad_lines),
            if unknown.is_empty() { "未知のイベント種別はありません。".to_string() } else { format!("未知のイベント種別: {}", esc(&unknown.iter().map(|(k, v)| format!("{k} ×{v}")).collect::<Vec<_>>().join("、"))) }
        ),
        "",
    ));

    // 目次の帯(768px 以上はサイドバー、未満は上部の固定行)。節は parts を描いた後に揃う
    let mut links: Vec<NavLink> = Vec::new();
    if let Some(h) = o.transcript_href {
        links.push(NavLink { href: h.into(), label: "記録の .md をそのまま開く".into(), download: false, new_window: true });
        links.push(NavLink { href: h.into(), label: "記録を .md で保存".into(), download: true, new_window: false });
    }
    if let Some(h) = o.full_href {
        links.push(NavLink { href: h.into(), label: "全文記録(解析用)を開く".into(), download: false, new_window: true });
    }
    if let Some(l) = &lib_session {
        links.push(NavLink::new(l.clone(), "このセッションの指示文と skill"));
    }
    links.push(NavLink::new("../glossary.html", "用語の説明"));
    let nav = PageNavOptions {
        crumb_href: "../atlas.html".into(),
        // サイドバーの幅(13em)で 1 行に収まる長さ。戻る先は一覧(atlas.html から来たときは履歴で戻り、絞り込みも戻る)
        crumb_label: "レポートに戻る".into(),
        toc_label: "ページ内の移動".into(),
        groups: vec![NavGroup { title: None, items: sec.index.iter().map(|(id, title)| NavItem { href: format!("#{id}"), label: title.clone(), ..Default::default() }).collect() }],
        links,
    };
    // メモの本文の CSS はメモのあるページだけ(atlas serve では編集の script が同じ CSS を足す)
    let style = format!("{}{STATIC_CSS}{DETAIL_CSS}{}", o.css, if o.memo.is_some() { MEMO_CSS } else { "" });
    let task = o.task.map(|t| task_row(&r.id, t)).unwrap_or_default();
    let page_title = format!("{} | Copilot Session Atlas", esc(&truncate(Some(&title), 60)));
    let mut out = page_head(o.code, &page_title, &style);
    out.push_str(&format!(
        "<body>\n{}\n<div class=\"shell\">\n{}\n<div class=\"content\">\n<main class=\"wrap\">\n<div class=\"title\"><h1>{}</h1>{when}<div class=\"meta\">{meta}</div>{task}</div>\n{}\n</main>\n<footer class=\"wrap page-foot\">Copilot Session Atlas が {} に生成。</footer>\n</div>\n</div>\n<script>{NAV_JS}</script>\n</body>\n</html>\n",
        render_top(&nav),
        render_rail(&nav),
        esc(&title),
        parts.join("\n"),
        esc(&date_time_n(Some(o.generated_at))),
    ));
    out
}
