//! report の lib の Rust 版の結果を、入口ごとに 1 つの JSON に書く(scripts/parity-lib.ts の Rust 側。TS 版と同じ呼び方・同じ並び)。
//!
//!   cargo run --release -p atlas-report --example libdump -- <out> <dump>
//!
//! scripts/parity-lib.ts --compare は、npm test(cargo test --workspace)と同じ選び方の debug で作る(cargo build --workspace --example libdump。
//! cargo test が作ったものをそのまま使う)。--release では atlas-cli と一緒に作る(cargo build --release -p atlas-cli -p atlas-report --example libdump)。
//! 上の cargo run は atlas-report だけで依存の features を決めるので、atlas-cli のビルドを使い回せず release を作り直す。
//!
//! <out> は atlas の出力先(sessions.json。あれば judgments.json・turn-judgments.json・vcs-retention.json)。

use anyhow::{Context, Result};
use atlas_core::js::{self, JsMap};
use atlas_core::types::{SessionRecord, SessionsFile};
use atlas_core::vcs_step::read_vcs_retention;
use atlas_report::aggregate::{aggregate, bucket, coverage_breakdown, month_range, unused_skills};
use atlas_report::effort_ratio::{hours_pair_text, hours_range_text, hours_share_text, hours_text, ratio_range_text, ratio_text, short_active, HOURS_TEXT_FLOOR, SHORT_ACTIVE_TEXT};
use atlas_report::embed::{embed_data, extract_embedded, serialize_for_script};
use atlas_report::exec::{exec_aggregate, quantiles_of};
use atlas_report::exec_labels::*;
use atlas_report::filter::*;
use atlas_report::format::*;
use atlas_report::glossary::{terms_by_group, GLOSSARY, GLOSSARY_GROUPS};
use atlas_report::highlights::{highlights, installed_view, HighlightOptions};
use atlas_report::insights::*;
use atlas_report::judgment_labels::*;
use atlas_report::judgments::parse_judgments;
use atlas_report::memo::{is_safe_file_name, is_safe_memo_id, memo_excerpt, memo_summary};
use atlas_report::pack::pack_summary;
use atlas_report::project_label::short_project_label;
use atlas_report::retention::{aggregate_retention, retention_by_phase, retention_item, retention_meta, turn_starts};
use atlas_report::summarize::{detail_file_name, summarize, tests_summary, WikiPageIndex};
use atlas_report::turns::turn_aggregate;
use atlas_report::types::{SessionSummary, WikiSummary, REPORT_DATA_VERSION};
use atlas_report::verdicts::{parse_verdicts, verdict_aggregate, verdict_tuples};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Instant;

/// 比と時間の書き方を比べる値(TS 側の RATIO_HOURS・RATIOS と同じ並び。丸めの境目: 0.1 倍未満・丸めて 60 分・100 時間)
/// 費用の目安の書き方を比べる値(scripts/parity-lib.ts の USD_CASES と同じ)
const USD_CASES: [f64; 8] = [0.0, 0.004, 0.005, 0.1, 12.346, 999.995, 1234.5, 1234567.8];
const RATIO_HOURS: [f64; 14] = [0.0, 0.002, 0.02, 0.15, 0.99, 0.995, 0.9999, 1.0, 1.04, 9.95, 30.1, 99.96, 100.4, 1000.4];
const RATIOS: [f64; 9] = [0.0, 0.04, 0.0999, 0.1, 0.149, 9.149, 9.96, 26.12, 458.8];

/// 数の表示の確かめに使う値(TS 側と同じ並び)
const NUMBERS: [f64; 31] = [
    0.0,
    -0.0,
    0.5,
    1.005,
    0.125,
    2.5,
    -2.5,
    1.45,
    0.015,
    8.345,
    1234567.891,
    1e21,
    1180591620717411303424.0,
    999.995,
    1e-7,
    12345.0,
    99999.0,
    1e8 + 5.0,
    -123456789.0,
    59_499.0,
    59_500.0,
    3_599_000.0,
    172_800_000.0,
    86_399_999.0,
    850.0,
    1234.0,
    125_000.0,
    7_200_000.0,
    f64::INFINITY,
    f64::NEG_INFINITY,
    f64::NAN,
];
/// 申告の合計の比を出さない理由の書き方の入力(scripts/parity-lib.ts の REPORTED_WHY_CASES と同じ)
const REPORTED_WHY_CASES: [(Option<atlas_report::tasks::reported::ReportedWhy>, usize, usize); 4] = {
    use atlas_report::tasks::reported::ReportedWhy;
    [(None, 6, 5), (Some(ReportedWhy::None), 0, 5), (Some(ReportedWhy::Few), 1234, 5000), (Some(ReportedWhy::ZeroActual), 7, 5)]
};

/// タスクの絞り込みの割り振りに使う ID(scripts/parity-lib.ts の TASK_CASE_IDS と同じ)
const TASK_CASE_IDS: [&str; 2] = ["T-1", "T-2 β"];
const FILE_NAMES: [&str; 15] = ["メモ.md", "a b.txt", "x", "", ".x", "..", "a/b", "x.", "x ", "CON", "nul.log", "Com1", "a:b", "abc-1_2.x", "あ"];

/// テストの結果の要約を確かめる形(実行なし / 未達 / 1 回目で通る / 通った後に不合格で AI 使用量の記録なし / 番号が実行の数を外れている / 番号が 0 / 番号が負)。
/// scripts/parity-lib.ts の TESTS_CASES と同じ中身
const TESTS_CASES: &str = r#"[
  { "runs": [], "invalid": 1, "duplicates": 0, "dropped": 0, "firstPass": null },
  { "runs": [{ "at": null, "turn": 1, "tool": "powershell", "toolCallId": null, "activeMs": 1000, "nanoAiu": 1500000000, "failing": 1, "results": [] }, { "at": null, "turn": 1, "tool": "powershell", "toolCallId": null, "activeMs": 2000, "nanoAiu": 2500000000, "failing": 1, "results": [] }], "invalid": 0, "duplicates": 0, "dropped": 0, "firstPass": null },
  { "runs": [{ "at": null, "turn": 1, "tool": "powershell", "toolCallId": null, "activeMs": 1500, "nanoAiu": 2500000000, "failing": 0, "results": [] }], "invalid": 0, "duplicates": 0, "dropped": 0, "firstPass": 1 },
  { "runs": [{ "at": null, "turn": 1, "tool": "powershell", "toolCallId": null, "activeMs": 1000, "nanoAiu": null, "failing": 1, "results": [] }, { "at": null, "turn": 1, "tool": "powershell", "toolCallId": null, "activeMs": 60000.5, "nanoAiu": null, "failing": 0, "results": [] }, { "at": null, "turn": 1, "tool": "powershell", "toolCallId": null, "activeMs": 90000, "nanoAiu": null, "failing": 2, "results": [] }], "invalid": 0, "duplicates": 2, "dropped": 0, "firstPass": 2 },
  { "runs": [{ "at": null, "turn": 1, "tool": "powershell", "toolCallId": null, "activeMs": 1000, "nanoAiu": 1, "failing": 0, "results": [] }], "invalid": 0, "duplicates": 0, "dropped": 0, "firstPass": 5 },
  { "runs": [{ "at": null, "turn": 1, "tool": "powershell", "toolCallId": null, "activeMs": 1000, "nanoAiu": 1, "failing": 0, "results": [] }], "invalid": 0, "duplicates": 0, "dropped": 0, "firstPass": 0 },
  { "runs": [{ "at": null, "turn": 1, "tool": "powershell", "toolCallId": null, "activeMs": 1000, "nanoAiu": 1, "failing": 0, "results": [] }], "invalid": 0, "duplicates": 0, "dropped": 0, "firstPass": -1 }
]"#;

/// llm-wiki の参照の数え方を確かめる形(参照した / 検索だけ / 書き込みだけ / 触れていない / skill だけ / otherCalls の無い古い形)。
/// scripts/parity-lib.ts の WIKI_CASES と同じ中身
const WIKI_CASES: &str = r#"[
  { "indexReads": 1, "pageReads": 2, "skillCalls": 0, "writes": 1, "otherCalls": 0 },
  { "indexReads": 0, "pageReads": 0, "skillCalls": 0, "writes": 0, "otherCalls": 3 },
  { "indexReads": 0, "pageReads": 0, "skillCalls": 0, "writes": 2, "otherCalls": 0 },
  { "indexReads": 0, "pageReads": 0, "skillCalls": 0, "writes": 0, "otherCalls": 0 },
  { "indexReads": 0, "pageReads": 0, "skillCalls": 1, "writes": 0, "otherCalls": 0 },
  { "indexReads": 1, "pageReads": 0, "skillCalls": 0, "writes": 0 }
]"#;

struct Dump {
    dir: PathBuf,
    timings: JsMap<f64>,
}

impl Dump {
    fn write<T: Serialize + ?Sized>(&self, name: &str, v: &T) -> Result<()> {
        let p = self.dir.join(format!("{name}.json"));
        std::fs::write(&p, atlas_core::json::to_js_string(v)?).with_context(|| format!("{} に書けません", p.display()))
    }
    fn timed<T>(&mut self, name: &str, f: impl FnOnce() -> T) -> T {
        let t = Instant::now();
        let r = f();
        self.timings.add(name, t.elapsed().as_secs_f64() * 1000.0);
        r
    }
}

fn read_json(p: &Path) -> Result<Option<Value>> {
    if !p.exists() {
        return Ok(None);
    }
    let text = std::fs::read(p)?;
    Ok(Some(js::parse_json(&String::from_utf8_lossy(&text)).with_context(|| format!("{} を読めません", p.display()))?))
}

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (in_dir, out_dir) = (PathBuf::from(&args[0]), PathBuf::from(&args[1]));
    let _ = std::fs::remove_dir_all(&out_dir);
    std::fs::create_dir_all(&out_dir)?;
    let mut d = Dump { dir: out_dir, timings: JsMap::new() };

    let text = std::fs::read(in_dir.join("sessions.json"))?;
    let file: SessionsFile = js::parse_json_as(&String::from_utf8_lossy(&text))?;
    let records: Vec<&SessionRecord> = file.sessions.iter().collect();
    let judgments = read_json(&in_dir.join("judgments.json"))?.map(|v| parse_judgments(&v)).transpose()?;
    let verdicts = read_json(&in_dir.join("turn-judgments.json"))?.and_then(|v| parse_verdicts(&v));
    let rx = read_vcs_retention(&in_dir.join("vcs-retention.json"));
    let installed = file.installed.as_ref().map(installed_view);
    d.write(
        "judgments",
        &judgments.as_ref().map(|j| json!({ "backend": j.backend, "model": j.model, "ranAt": j.ran_at, "bySession": JsMap(j.by_session.clone()) })),
    )?;

    // 要約(build.ts と同じ: summarize に判定・依頼ごとの判定・照合の結果を足す)
    let retention_by_id: HashMap<&str, &atlas_core::vcs_retention::SessionRetention> = rx.iter().flat_map(|x| x.sessions.iter()).map(|r| (r.session_id.as_str(), r)).collect();
    // llm-wiki のページの名前の辞書(build と同じ: 全セッションから作り、要約は番号で持つ)
    let wiki_pages = WikiPageIndex::of(records.iter().copied());
    let plain = d.timed("summarize", || -> Vec<SessionSummary> {
        records
            .iter()
            .map(|r| {
                let mut s = summarize(r, judgments.as_ref().and_then(|j| j.by_session.get(&r.id)), &wiki_pages);
                if let Some(v) = &verdicts {
                    let vt = verdict_tuples(v.by_session.get(&r.id), &v.phases);
                    if !vt.is_empty() {
                        s.turn_verdicts = Some(vt);
                    }
                }
                if let Some(rt) = retention_by_id.get(r.id.as_str()) {
                    s.retention = Some(retention_item(rt, &turn_starts(r)));
                }
                s
            })
            .collect()
    });
    d.write("summaries", &plain)?;
    let packed: Vec<Value> = d.timed("pack", || plain.iter().map(pack_summary).collect());
    d.write("packed", &packed)?;
    let tpl = r#"<!doctype html><script type="application/json" id="atlas-data">__ATLAS_DATA__</script>"#;
    let html = d.timed("embed", || embed_data(tpl, &json!({ "version": REPORT_DATA_VERSION, "sessions": plain.iter().map(pack_summary).collect::<Vec<_>>() })))?;
    d.write("embed", &json!({ "html": html, "extracted": extract_embedded(&html)?, "script": serialize_for_script(&json!({ "t": "</script><!-- https://x fetch(1) \u{2028} & >" }))? }))?;
    d.write(
        "retention",
        &json!({
            "meta": rx.as_ref().map(retention_meta),
            "starts": records.iter().filter(|r| retention_by_id.contains_key(r.id.as_str())).map(|r| turn_starts(r)).collect::<Vec<_>>(),
        }),
    )?;

    // 絞り込みの条件ごとの集計と要点欄
    let plain_refs: Vec<&SessionSummary> = plain.iter().collect();
    let people = has_people(plain_refs.iter().copied());
    let opts = filter_options(&plain);
    d.write("filter-options", &opts)?;
    let mut dates: Vec<&str> = plain.iter().filter_map(|s| s.created_at.as_deref()).filter(|x| !x.is_empty()).collect();
    dates.sort_by(|a, b| js::cmp_utf16(a, b));
    let all = aggregate(&plain_refs, None);
    let mcp_tool = all.usage.tools.iter().find(|t| t.mcp_server.as_deref().is_some_and(|x| !x.is_empty()));
    let day = |i: usize| dates.get(i).map_or(String::new(), |x| js::head(x, 10).into_owned());
    let f = |m: &dyn Fn(&mut FilterState)| {
        let mut x = empty_filter();
        m(&mut x);
        x
    };
    let filters: Vec<(&str, FilterState)> = vec![
        ("all", empty_filter()),
        ("withEmpty", f(&|x| x.empty = "1".into())),
        ("project", f(&|x| x.project = opts.project.first().map_or(String::new(), |o| o.value.clone()))),
        ("model", f(&|x| x.model = opts.model.first().map_or(String::new(), |o| o.value.clone()))),
        ("unknownModel", f(&|x| x.model = UNKNOWN.into())),
        ("range", f(&|x| (x.from, x.to) = (day(dates.len() / 4), day(dates.len() * 3 / 4)))),
        ("tool", f(&|x| x.tool = all.usage.tools.first().map_or(String::new(), |t| t.key.clone()))),
        ("mcp", f(&|x| x.tool = mcp_tool.map_or("mcp:none".into(), |t| t.key.clone()))),
        ("input", f(&|x| x.coverage = "input".into())),
        ("outputOnly", f(&|x| x.coverage = "output-only".into())),
        ("person", f(&|x| x.person = UNKNOWN.into())),
        ("unjudged", f(&|x| x.task_category = NO_JUDGMENT.into())),
        ("wiki", f(&|x| x.wiki = "1".into())),
        ("ids", f(&|x| x.ids = plain.iter().take(5).map(|s| s.id.as_str()).chain(["zzz"]).collect::<Vec<_>>().join(","))),
        ("task", f(&|x| x.task = TASK_CASE_IDS[0].into())),
        ("task2", f(&|x| x.task = TASK_CASE_IDS[1].into())),
        ("noTask", f(&|x| x.task = NO_TASK.into())),
    ];
    // タスクの絞り込み: 決まった割り振り(4 つおきに 1 つ目・2 つ目・「タスクなし」・両方)で両側を数える。scripts/parity-lib.ts と同じ
    let tasks: TaskOf = plain
        .iter()
        .enumerate()
        .filter(|(i, _)| i % 4 != 2)
        .map(|(i, s)| (s.id.clone(), if i % 4 == 3 { vec![TASK_CASE_IDS[1].to_string(), TASK_CASE_IDS[0].to_string()] } else { vec![TASK_CASE_IDS[i % 4].to_string()] }))
        .collect();
    d.write("task-options", &task_options(plain.iter().map(|s| s.id.as_str()), &tasks, &HashMap::from([(TASK_CASE_IDS[0].to_string(), "タスク 一つ目".to_string())])))?;
    let phases: Vec<String> = verdicts.as_ref().map(|v| v.phases.clone()).unwrap_or_default();
    for (name, flt) in &filters {
        let xs = apply_filter_with(&plain, flt, &tasks);
        let agg = d.timed("aggregate", || aggregate(&xs, Some(people)));
        d.write(&format!("aggregate-{name}"), &agg)?;
        let hl = d.timed("highlights", || highlights(&xs, &agg.usage, &HighlightOptions { filter: flt, installed: installed.as_ref() }));
        d.write(&format!("highlights-{name}"), &hl)?;
        let by_phase = retention_by_phase(xs.iter().map(|s| s.retention.as_ref()));
        d.write(
            &format!("turns-{name}"),
            &json!({
                "turns": turn_aggregate(xs.iter().map(|s| (s.turns, s.turn_rows.as_deref()))),
                "verdicts": verdict_aggregate(xs.iter().map(|s| (s.turn_rows.as_deref(), s.turn_verdicts.as_deref())), &phases),
                "retention": aggregate_retention(xs.iter().map(|s| s.retention.as_ref())),
                "byPhase": by_phase.by_phase.into_iter().collect::<Vec<_>>(),
                "phaseSessions": by_phase.sessions.into_iter().collect::<Vec<_>>(),
                "withoutPhases": by_phase.without_phases,
                "coverage": coverage_breakdown(&xs),
            }),
        )?;
        let enc = encode_filter(flt);
        let href = filter_href(flt, Some("unused-skills"));
        d.write(
            &format!("filter-{name}"),
            &json!({ "encoded": enc, "href": href, "decoded": decode_filter(&enc), "view": decode_view(&href), "state": is_state_hash(&filter_href(flt, None)), "ids": xs.iter().map(|s| &s.id).collect::<Vec<_>>() }),
        )?;
    }
    d.write("exec", &exec_aggregate(&plain_refs))?;
    d.write(
        "misc",
        &json!({
            "monthRange": month_range("2025-11", "2026-02"),
            "unused": installed.as_ref().map(|i| unused_skills(&i.skills, all.usage.skills.iter().map(|s| s.name.as_str()))),
            "quantiles": quantiles_of(&plain.iter().map(|s| s.active_ms.unwrap_or(0.0)).collect::<Vec<_>>()),
        }),
    )?;

    // 改善点(build.ts と同じ)
    let meta = insight_meta(&records);
    d.write("insights-meta", &meta)?;
    let versions = instruction_versions(&plain_refs);
    d.write("insights-versions", &versions)?;
    d.write("insights-findings", &instruction_findings(&versions, &meta, plain.len()))?;
    d.write("insights-skills", &skill_stats(&plain_refs, installed.as_ref().map(|i| i.skills.as_slice())))?;
    // 画面と insights.html で同じにする文
    d.write("insights-texts", &json!({ "skillRateCause": SKILL_RATE_CAUSE }))?;
    let stuck = stuck_sessions(&plain_refs);
    d.write("insights-stuck", &stuck)?;
    d.write("insights-stuck-projects", &stuck_by_project(&stuck, &plain_refs))?;
    let cs: Vec<CandidateSource> = records.iter().map(|r| CandidateSource { id: &r.id, project: &r.project, analysis: &r.analysis }).collect();
    let cands = d.timed("skillCandidates", || skill_candidates(&cs));
    d.write("insights-candidates", &cands)?;
    d.write("insights-candidates-embedded", &embedded_candidates(&cands))?;
    let rc = d.timed("requestCandidates", || request_candidates(&cs));
    d.write("insights-requests", &rc)?;
    let tc = d.timed("toolSequenceCandidates", || tool_sequence_candidates(&cs));
    d.write("insights-tools", &tc)?;
    let reqs: Vec<&String> = records.iter().flat_map(|r| r.analysis.requests.iter()).collect();
    let norm: Vec<Value> = reqs
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let n = normalize_request(t);
            let g = trigrams(&n);
            let j = if i > 0 { Some(jaccard(&g, &trigrams(&normalize_request(reqs[i - 1])))) } else { None };
            json!([n, g.len(), j])
        })
        .collect();
    d.write("insights-normalize", &norm)?;
    let headings: Vec<Value> = records.iter().flat_map(|r| r.instructions.iter().map(|i| json!([clean_heading(&i.heading, Some(60)), clean_heading(&i.heading, Some(20)), series_key(&i.heading, i.file.as_str())]))).collect();
    d.write("insights-headings", &headings)?;

    // 表示の書式
    let mut nums: Vec<f64> = NUMBERS.to_vec();
    for s in &plain {
        nums.extend([s.tokens.output, s.active_ms.unwrap_or(0.0), s.duration_ms.unwrap_or(0.0), s.tokens.nano_aiu.unwrap_or(0.0) / 1e9]);
    }
    d.write(
        "format-numbers",
        &nums.iter().map(|&n| [int(Some(n), "記録なし"), dec(Some(n), "記録なし"), compact(n), duration(Some(n), "不明"), ms_label(Some(n), "—")]).collect::<Vec<_>>(),
    )?;
    d.write("format-percent", &nums.iter().take(40).map(|&n| [percent(n, 7.0), percent(1.0, n), percent(n, 1000.0)]).collect::<Vec<_>>())?;
    let mut ds: Vec<Option<&str>> = plain.iter().flat_map(|s| [s.created_at.as_deref(), s.updated_at.as_deref()]).collect();
    ds.extend([Some(""), Some("x"), Some("2026-11-01T00:00:00+09:00"), None]);
    d.write("format-dates", &ds.iter().map(|x| [date_time(*x, "日時不明"), date(*x, "日時不明")]).collect::<Vec<_>>())?;
    let months: Vec<String> = all.by_month.iter().map(|b| b.key.as_str()).chain(["2026-1", "x"]).map(month).collect();
    d.write("format-months", &months)?;
    let titles: Vec<&str> = plain.iter().map(|s| s.name.as_deref().filter(|x| !x.is_empty()).or(s.first_user_message.as_deref().filter(|x| !x.is_empty())).unwrap_or("")).collect();
    let leads = shared_leads(&titles);
    d.write("format-leads", &json!({ "leads": leads, "split": titles.iter().zip(&leads).map(|(t, l)| split_lead(t, l.cut, 70)).collect::<Vec<_>>() }))?;
    let text: Vec<Value> = records
        .iter()
        .map(|r| json!([truncate(r.first_user_message.as_deref(), 48), r.cwd.as_deref().filter(|x| !x.is_empty()).map(path_parts), detail_file_name(&r.id), r.models.iter().map(|m| model_label(m)).collect::<Vec<_>>(), short_project_label(&r.project)]))
        .collect();
    d.write("format-text", &text)?;
    // 比と時間の書き方(詳細ページは effort_ratio.rs、概況は lib/effort-ratio.ts)
    let hours: Vec<f64> = RATIO_HOURS.iter().copied().chain(plain.iter().take(200).map(|s| s.active_ms.unwrap_or(0.0) / 3_600_000.0)).collect();
    d.write(
        "format-ratio",
        &json!({
            "hours": hours.iter().map(|&h| [hours_text(h), hours_pair_text(h, &[40.0]), hours_pair_text(h, &[0.5]), hours_range_text(h, h * 3.0), hours_share_text(h, 106.8), hours_share_text(h, h * 2.0 + 0.5)]).collect::<Vec<_>>(),
            "ratios": RATIOS.iter().map(|&r| [ratio_text(Some(r)), ratio_range_text(Some((r, r * 3.0))), ratio_range_text(Some((r / 2.0, r)))]).collect::<Vec<_>>(),
            // 比の分母が短いときの注意(詳細ページの 1 セッションの比。概況は lib/effort-ratio.ts の shortActive)。境目の定数と言葉もそろえる
            "short": hours.iter().map(|&h| short_active(h)).collect::<Vec<_>>(),
            "floor": atlas_core::js::num_to_string(HOURS_TEXT_FLOOR),
            "shortText": SHORT_ACTIVE_TEXT,
            // 費用の目安の換算と書き方(画面は lib/cost.ts、タスクの詳細ページは task_page::usd_text と tasks::metrics::USD_PER_AIU)
            "usdPerAiu": atlas_core::js::num_to_string(atlas_report::tasks::metrics::USD_PER_AIU),
            "usd": USD_CASES.iter().map(|&u| atlas_report::task_page::usd_text(Some(u))).chain([atlas_report::task_page::usd_text(None)]).collect::<Vec<_>>(),
            // 申告の時間の書き方(タスクの詳細ページは tasks::reported と effort_ratio::plain_ratio_text、画面は lib/tasks.ts と lib/effort-ratio.ts)
            "plainRatios": RATIOS.iter().map(|&r| atlas_report::effort_ratio::plain_ratio_text(Some(r))).chain([atlas_report::effort_ratio::plain_ratio_text(None)]).collect::<Vec<_>>(),
            "saved": hours.iter().flat_map(|&h| [atlas_report::tasks::reported::saved_hours_text(h), atlas_report::tasks::reported::saved_hours_text(-h - 0.25)]).collect::<Vec<_>>(),
            "reportedWhy": REPORTED_WHY_CASES.iter().map(|(why, tasks, min)| {
                let s = atlas_report::tasks::reported::ReportedSummary { ratio_why: *why, tasks: *tasks, min: *min, ..Default::default() };
                atlas_report::tasks::reported::reported_why_text(&s)
            }).collect::<Vec<_>>(),
            // 主役の組の言葉(タスクの詳細ページは effort_ratio.rs、画面は lib/task-effect.ts)
            "effectLabels": atlas_report::effort_ratio::EFFECT_TIME_LABELS.iter().copied().chain([atlas_report::effort_ratio::EFFECT_RATIO_LABEL_QUALIFIED, atlas_report::effort_ratio::EFFECT_REPORTED_RATIO_LABEL, atlas_report::effort_ratio::EFFECT_ESTIMATE_NOTE]).collect::<Vec<_>>(),
        }),
    )?;

    // 表示名・メモ・用語
    // 本体の (モデル, 推論強度)。画面は要約から、Rust(sessions.csv)は sessions.json の記録から決める
    let by_id: std::collections::HashMap<&str, &SessionRecord> = records.iter().map(|r| (r.id.as_str(), *r)).collect();
    let main: Vec<Value> = plain
        .iter()
        .map(|s| {
            let m = atlas_core::main_effort::main_effort_of(by_id.get(s.id.as_str()).and_then(|r| r.exec.main_model_efforts.as_ref()));
            let kind = match m {
                atlas_core::main_effort::MainEffort::Decided { .. } => "decided",
                atlas_core::main_effort::MainEffort::Mixed => "mixed",
                atlas_core::main_effort::MainEffort::None => "none",
            };
            let effort = if kind == "decided" { m.effort_cell() } else { "" };
            json!([s.id, kind, m.model_cell(), effort])
        })
        .collect();
    d.write("main-effort", &main)?;
    // テストの結果の要約(scripts/parity-lib.ts の TESTS_CASES と同じ並び)
    let cases: Vec<atlas_core::types::SessionTests> = serde_json::from_str(TESTS_CASES)?;
    d.write("tests-summary", &cases.iter().map(tests_summary).collect::<Vec<_>>())?;
    // llm-wiki を参照したセッションの数え方(先頭のセッションの wiki だけを差し替えて集計する。scripts/parity-lib.ts と同じ形で書く)
    {
        let cases: Vec<WikiSummary> = serde_json::from_str(WIKI_CASES)?;
        let with_wiki = |b: &SessionSummary, w: &WikiSummary| SessionSummary { wiki: w.clone(), ..b.clone() };
        let base = plain.first();
        let per: Option<Vec<i64>> = base.map(|b| cases.iter().map(|c| bucket("w", "w", &[&with_wiki(b, c)]).sessions_with_wiki).collect());
        let all: Option<i64> = base.map(|b| {
            let xs: Vec<SessionSummary> = cases.iter().map(|c| with_wiki(b, c)).collect();
            bucket("w", "w", &xs.iter().collect::<Vec<_>>()).sessions_with_wiki
        });
        d.write("wiki", &json!({ "notCounted": atlas_core::wiki::WIKI_NOT_COUNTED, "noRecord": atlas_core::wiki::WIKI_NO_RECORD, "sessionsWithWiki": per, "all": all }))?;
        // ページごとの判定に載せるページの上限と選び方(上限を超える決まった入力)・ページの名前の辞書(scripts/parity-lib.ts と同じ形で書く)
        let many: Vec<String> = (0..13).map(|i| format!("wiki/p{}.md", i % 12)).collect();
        let (judged, _) = atlas_core::wiki::judged_wiki_pages(&many);
        d.write("wiki-pages", &json!({ "max": atlas_core::wiki::WIKI_JUDGED_PAGES_MAX, "judged": judged, "names": wiki_pages.names }))?;
    }
    let x = exec_aggregate(&plain_refs);
    let with = |a: Vec<String>, extra: &[&str]| -> Vec<String> { a.into_iter().chain(extra.iter().map(|s| s.to_string())).collect() };
    let cats: Vec<Option<&str>> = [None, Some(""), Some("feature"), Some("docs"), Some("x")].into_iter().chain(plain.iter().map(|s| s.judgment.as_ref().and_then(|j| j.task_category.as_deref()))).collect();
    d.write(
        "labels",
        &json!({
            "modes": with(x.modes.rows.iter().map(|r| r.key.clone()).collect(), &["(unknown)", "x"]).iter().map(|k| mode_label(k)).collect::<Vec<_>>(),
            "initiators": with(x.initiators.rows.iter().map(|r| r.key.clone()).collect(), &["(unknown)", "x"]).iter().map(|k| initiator_label(k)).collect::<Vec<_>>(),
            "efforts": with(x.efforts.iter().map(|r| r.key.clone()).collect(), &["(unknown)"]).iter().map(|k| effort_label(k)).collect::<Vec<_>>(),
            "subagent": with(x.friction.subagent_failures.iter().map(|r| r.name.clone()).collect(), &["quota", "unknown", "x"]).iter().map(|k| subagent_failure_label(k)).collect::<Vec<_>>(),
            "errors": with(x.friction.error_types.iter().map(|r| r.name.clone()).collect(), &["(unknown)"]).iter().map(|k| error_type_label(k)).collect::<Vec<_>>(),
            "todos": with(x.todos.by_status.js_keys().into_iter().cloned().collect(), &["pending", "x"]).iter().map(|k| todo_status_label(k)).collect::<Vec<_>>(),
            "categories": cats.iter().map(|c| category_label(*c)).collect::<Vec<_>>(),
            "effects": ([None, Some(-2.0), Some(-1.0), Some(0.0), Some(1.0), Some(2.0), Some(3.0), Some(0.5)].map(effect_label)),
            "confidence": ([None, Some(0.0), Some(0.555), Some(0.6), Some(1.0)].map(confidence_label)),
            "backends": ([None, Some(""), Some("external"), Some("copilot-cli"), Some("x")].map(backend_label)),
        }),
    )?;
    let memo_texts: Vec<String> = [
        "\n\n# 見出し\n本文",
        "- [ ] **やること** と [リンク](x)",
        "```\ncode\n```\n\nあと",
        "![図](a/b.png)",
        "   \n\n",
        "session_id の調査、2*3、~/.copilot",
        "---\ntitle: x\n---\n\n本文",
        "---\n\n本文",
        "> 引用 `code` ~~消し~~ __強調__",
        "1. 番号付き\n2. 次",
        "***\n\n___\n本文\r\n次",
    ]
    .iter()
    .map(|s| s.to_string())
    .chain([format!("{}\n![a](x/1.png) ![b](x/2.png)", "あ".repeat(100))])
    .chain(records.iter().take(200).map(|r| r.first_user_message.clone().unwrap_or_default()))
    .collect();
    d.write(
        "memo",
        &json!({
            "texts": memo_texts.iter().map(|t| json!([memo_excerpt(t), memo_summary(t, Some("2026-11-03T00:00:00.000Z"))])).collect::<Vec<_>>(),
            "names": (FILE_NAMES.map(|n| [is_safe_file_name(n), is_safe_memo_id(n)])),
        }),
    )?;
    d.write("glossary", &json!({ "groups": GLOSSARY_GROUPS, "terms": *GLOSSARY, "counts": GLOSSARY_GROUPS.iter().map(|g| terms_by_group(g.id).len()).collect::<Vec<_>>() }))?;
    std::fs::write(d.dir.join("timings.txt"), atlas_core::json::to_js_string(&d.timings)?)?;
    Ok(())
}
