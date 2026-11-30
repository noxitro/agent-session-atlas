//! Node 側の build(packages/report/src/build.ts の移植): テンプレート(dist/template.html)にデータを埋め込んで out/atlas.html を書き、
//! out/sessions/<id>.html(詳細)・glossary.html・insights.html / insights.json と、export のときはセッション記録(.md)・全文記録・閲覧ページを書く。
//!
//! TS 版はセッションを 1 件ずつ順に処理していた。Rust 版は次の順で、重いところを rayon で並べる(出力は同じ):
//!   1. 要約(summarize・pack)を並べて作り、atlas.html などを書く
//!   2. セッションごとに events.jsonl を 1 回読み、記録(.md)と全文記録の本体を並べて書く(閲覧ページに集める本文は、イベントの順のまま持ち帰る)
//!   3. 順に: 網羅の集計を足し、全文記録の末尾(それまでのセッションで出た未分類のキーを含む)を書き足し、閲覧ページの収集を進める
//!   4. 詳細ページを並べて書く(閲覧ページへのリンクは、TS 版がそのセッションを書いた時点の収集の状態で決める)

use crate::coverage::{coverage_file, desktop_coverage, CoverageCounter};
use crate::detail::{render_detail_html, DetailMemo, DetailOptions};
use crate::embed::embed_data;
use crate::full::{finish_full_file, full_file_name, full_tail, render_full_body, write_full_body, Counted, Excluded, FullOptions};
use crate::glossary_page::{render_glossary_html, GlossaryPageOptions, GLOSSARY_FILE};
use crate::highlights::{installed_view, InstalledView};
use crate::html::{byte_length, write_text};
use crate::insights::{embedded_candidates, insight_meta, instruction_findings, instruction_versions, skill_candidates, skill_stats, stuck_by_project, stuck_sessions, Candidate, CandidateSource, VersionMeta};
use crate::failure_stats::failure_stats;
use crate::failures_page::{failures_json, render_failures_html, FailuresPageOptions, FAILURES_FILE, FAILURES_JSON};
use crate::insights_page::{render_insights_html, InsightsPageOptions, INSIGHTS_FILE, INSIGHTS_JSON};
use crate::judgments::JudgmentsIndex;
use crate::library::{instruction_events, render_instructions_html, write_library, BodyInterner, InstructionsPageOptions, LibraryCollector, LibraryEvent, ResolvedInstruction, INSTRUCTIONS_FILE, LIBRARY_DIR};
use crate::memo::memo_summary;
use crate::memo_io::{load_member_memos, load_memo_index, render_member_memo, render_memo, MemoFile};
use crate::pack::pack_summary;
use crate::raw_events::{read_raw_events, RawEvent};
use crate::retention::{retention_item, retention_meta, turn_starts, RetentionMeta};
use crate::summarize::{detail_file_name, summarize};
use crate::transcript::{render_transcript, safe_name, transcript_file_name, ToolOutputMode, TranscriptOptions, TranscriptSource};
use crate::types::{SessionSummary, REPORT_DATA_VERSION};
use crate::verdicts::{verdict_tuples, VerdictIndex};
use crate::viewer::encode_uri_component;
use anyhow::{anyhow, bail, Context, Result};
use atlas_core::atlas_version::{describe_atlas_builds, summarize_atlas_builds, AtlasBuild, FolderUpload, SentSession};
use atlas_core::instructions::content_hash;
use atlas_core::js::{self, JsMap};
use atlas_core::types::{DbUsageRow, InstalledInventory, InstructionFile, SessionRecord, SessionsDesktop};
use atlas_core::vcs_step::VcsRetentionFile;
use indexmap::IndexMap;
use rayon::prelude::*;
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::Instant;

/// events.jsonl を同時に読むセッションの数の上限
const EVENT_THREADS: usize = 8;

/// template.html の版の目印のプレースホルダ(集計が code_stamp に置き換える)
pub const CODE_PLACEHOLDER: &str = "__ATLAS_CODE__";
/// atlas.html の大きさの上限(docs/PLAN.md「HTML の方針」。超えても出力はするが、CLI が注意を出す)
pub const HTML_SIZE_LIMIT: u64 = 5 * 1024 * 1024;

/// 実行ファイルに埋め込んだ base.css(画面と静的ページの共通スタイル)
pub const EMBEDDED_BASE_CSS: &str = include_str!("../../../packages/report/src/styles/base.css");

/// 実行ファイルに埋め込んだテンプレート(cargo build のときに packages/report/dist/template.html があったときだけ)
pub fn embedded_template() -> Option<&'static str> {
    #[cfg(atlas_embedded_template)]
    {
        Some(include_str!(concat!(env!("OUT_DIR"), "/template.html")))
    }
    #[cfg(not(atlas_embedded_template))]
    {
        None
    }
}

/// テンプレートの版の目印の位置(CODE_PLACEHOLDER)を目印に置き換える。位置が無ければ止める
pub fn embed_code_stamp(template: &str, stamp: &str) -> Result<String> {
    let Some(i) = template.find(CODE_PLACEHOLDER) else {
        bail!("テンプレートに版の目印の位置 {CODE_PLACEHOLDER} がありません(report のビルドが古いか壊れています。packages/report/dist を消してから、もう一度実行してください)");
    };
    Ok(format!("{}{stamp}{}", &template[..i], &template[i + CODE_PLACEHOLDER.len()..]))
}

static CSS_COMMENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"/\*(?s:.)*?\*/").unwrap());
static CSS_WS: LazyLock<Regex> = LazyLock::new(|| Regex::new(&format!("{}+", js::RE_S)).unwrap());
static CSS_PUNCT: LazyLock<Regex> = LazyLock::new(|| Regex::new(&format!("{s}*([{{}};:,>]){s}*", s = js::RE_S)).unwrap());

/// 静的ページに埋め込む CSS からコメントと余分な空白を落とす(atlas.html は Vite が同じことをする)
pub fn compact_css(css: &str) -> String {
    let a = CSS_COMMENT.replace_all(css, "");
    let b = CSS_WS.replace_all(&a, " ");
    let c = CSS_PUNCT.replace_all(&b, "$1");
    js::trim(&c.replace(";}", "}")).to_string()
}

/// 静的ページに埋め込む CSS(実行ファイルに埋め込んだ base.css を詰めたもの)
pub fn page_css() -> String {
    compact_css(EMBEDDED_BASE_CSS)
}

/// 使う画面のテンプレート(実行ファイルに埋め込んだもの)。実行するときにリポジトリの dist/ は読まない
/// (置いてある dist/ が実行ファイルと違う版のものでも、実行ファイルと同じ版の画面を書くため。版の目印もこれを材料に決まる)
pub fn template() -> Result<&'static str> {
    match embedded_template() {
        Some(t) => Ok(t),
        None => bail!("この実行ファイルには画面のテンプレートが入っていません(リポジトリで npm run build:report の後に cargo build し直してください)"),
    }
}

/// アップロードしたフォルダを集計したときの、そのフォルダ(画面の見出しに出す)
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ReportSource {
    pub name: String,
    pub path: String,
    pub layout: atlas_core::types::UploadLayout,
    pub folders: usize,
}

#[derive(Debug, Clone, Default)]
pub struct BuildWarnings {
    pub unknown_event_types: i64,
    pub bad_lines: i64,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Default)]
pub struct BuildScope {
    pub since: Option<String>,
    pub project: Option<String>,
    pub client: Option<String>,
    pub model: Option<String>,
    pub branch: Option<String>,
}

/// export: セッション記録(Markdown)も書く。snapshot_dir の events.jsonl と session-store.db から本文と明細を読む
#[derive(Debug, Clone)]
pub struct TranscriptSettings {
    pub tool_output: ToolOutputMode,
    pub max_text_chars: usize,
    pub max_tool_chars: usize,
    pub gap_ms: i64,
    pub snapshot_dir: PathBuf,
}

pub struct BuildInput<'a> {
    /// CLI のフィルタを適用済みのセッション
    pub sessions: Vec<&'a SessionRecord>,
    /// 同じセッション集合に対する metrics(metrics.json の値のまま。キーの順を変えずに埋め込む)
    pub metrics: Value,
    pub installed: Option<&'a InstalledInventory>,
    pub installed_by_person: Option<&'a JsMap<InstalledInventory>>,
    /// sessions.json の総件数(フィルタ前)
    pub total_sessions_in_source: usize,
    pub source: Option<ReportSource>,
    /// 参照を数えた llm-wiki の vault の数(sessions.json の source.wikis。古い集計では None)
    pub wiki_vaults: Option<i64>,
    pub warnings: BuildWarnings,
    pub judgments: Option<&'a JudgmentsIndex>,
    /// 段階 2: 依頼ごとの LLM 判定
    pub verdicts: Option<&'a VerdictIndex>,
    /// AI の変更がその後の VCS のファイルに残っているか
    pub retention: Option<&'a VcsRetentionFile>,
    /// Phase 13: メモの置き場(<notes-dir>/memos)
    pub memos_dir: Option<PathBuf>,
    /// 送り先から集計したとき: 送った人のメモを読む、写したセッションのフォルダ(<snapshot>/session-state)。あれば memos_dir より優先する
    pub member_memos_dir: Option<PathBuf>,
    /// 読むだけの画面として作る
    pub read_only: bool,
    /// 集計したこの PC の atlas の版
    pub atlas_local: Option<AtlasBuild>,
    /// 送り先から集計したときの、フォルダごとの最後に送ったときの日時と版
    pub atlas_uploads: Option<JsMap<FolderUpload>>,
    pub out_dir: PathBuf,
    pub scope: BuildScope,
    /// テンプレート(ensure_template の結果を読んだもの)
    pub template: String,
    /// 静的ページに埋め込む CSS(read_page_css の結果)
    pub css: String,
    /// 版の目印(code_stamp)
    pub code: String,
    pub transcripts: Option<TranscriptSettings>,
    /// Phase 11: 全文記録(out/full/)と coverage.json も書く
    pub full: bool,
    /// Phase 11: 指示文・skill の閲覧ページ。transcripts のときの既定は true
    pub library: Option<bool>,
    /// sessions.json の desktop(data.db の読み取りの状態)
    pub desktop_meta: Option<&'a SessionsDesktop>,
    /// 管理ツールのタスクの節。設定もタスクの記録も無ければ None(あれば out/tasks/ にタスクの詳細ページも書く)
    pub tasks: Option<crate::tasks::view::TasksView>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct TranscriptStat {
    pub files: u64,
    pub bytes: u64,
    pub secret_hits: u64,
    pub truncated: u64,
    pub from_record_only: u64,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct FullStat {
    pub files: u64,
    pub bytes: u64,
    pub assets: Counted,
    pub secret_hits: u64,
    pub excluded: Excluded,
    pub unclassified: Vec<String>,
    pub coverage_path: PathBuf,
    pub events: u64,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct LibraryStat {
    pub groups: u64,
    pub versions: u64,
    pub files: u64,
    pub bytes: u64,
    pub secret_hits: u64,
    pub path: PathBuf,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Stale {
    pub full: Option<String>,
    pub library: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct BuildResult {
    pub html_path: PathBuf,
    pub html_bytes: u64,
    /// html_bytes が HTML_SIZE_LIMIT 以上
    pub oversized: bool,
    pub embedded_bytes: i64,
    pub detail_dir: PathBuf,
    pub detail_pages: usize,
    pub detail_bytes: u64,
    pub transcripts: Option<TranscriptStat>,
    pub full: Option<FullStat>,
    pub library: Option<LibraryStat>,
    /// Phase 11: 今回は作らなかったが前回の出力が残っているもの(生成日時)
    pub stale: Stale,
    pub ms: f64,
}

#[derive(Serialize)]
struct AtlasBuildsOut {
    ok: bool,
    short: String,
    headline: String,
    lines: Vec<String>,
}

#[derive(Serialize)]
struct ScopeOut {
    since: Option<String>,
    project: Option<String>,
    client: Option<String>,
    model: Option<String>,
    branch: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JudgmentsOut {
    available: bool,
    backend: Option<String>,
    model: Option<String>,
    ran_at: Option<String>,
    items: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TurnJudgmentsOut {
    available: bool,
    model: Option<String>,
    ran_at: Option<String>,
    items: usize,
    phases: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InsightsOut {
    meta: JsMap<VersionMeta>,
    candidates: Vec<Candidate>,
    candidate_total: usize,
    computed_over: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WarningsOut {
    unknown_event_types: i64,
    bad_lines: i64,
    notes: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReportData<'a> {
    version: i64,
    generated_at: &'a str,
    scope: ScopeOut,
    total_sessions_in_source: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    source: Option<&'a ReportSource>,
    #[serde(skip_serializing_if = "Option::is_none")]
    read_only: Option<bool>,
    /// 参照を数えた llm-wiki の vault の数。0 なら wiki の参照は数えていない(古い集計では無い)
    #[serde(skip_serializing_if = "Option::is_none")]
    wiki_vaults: Option<i64>,
    /// 読んだ llm-wiki のページの名前の辞書(要約の wiki.pages と judgment.wikiPages はこの番号)
    wiki_page_names: &'a [String],
    #[serde(skip_serializing_if = "Option::is_none")]
    atlas_builds: Option<AtlasBuildsOut>,
    metrics: &'a Value,
    sessions: Vec<Value>,
    judgments: JudgmentsOut,
    turn_judgments: TurnJudgmentsOut,
    retention: Option<&'a RetentionMeta>,
    installed: Option<&'a InstalledView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    installed_by_person: Option<JsMap<InstalledView>>,
    library: bool,
    /// 失敗の台帳の集計のページ(failures.html)を書いたか
    failures: bool,
    insights: InsightsOut,
    warnings: WarningsOut,
    /// 管理ツールのタスク(tasks::view::TasksView)。設定もタスクの記録も無ければ省く
    #[serde(skip_serializing_if = "Option::is_none")]
    tasks: Option<&'a crate::tasks::view::TasksView>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InsightsJson<'a> {
    version: i64,
    generated_at: &'a str,
    sessions: usize,
    candidates: &'a [Candidate],
}

/// セッション 1 件の、events.jsonl を読んで書いたものの結果(手順 2)
#[derive(Default)]
struct SessionWork {
    transcript: Option<(u64, u64, u64, bool)>,
    /// 全文記録: tmp に書いた本体と、末尾に書く集計
    full: Option<FullWork>,
    library: Vec<LibraryEvent>,
}

struct FullWork {
    path: PathBuf,
    events: u64,
    secret_hits: u64,
    assets: Counted,
    excluded: Excluded,
    coverage: CoverageCounter,
}

/// 閲覧ページ(指示文と skill)に集める本文(イベントを読んだ順)
fn library_events(e: &RawEvent, interner: &BodyInterner) -> Vec<LibraryEvent> {
    let at = e.timestamp();
    match e.kind() {
        "system.message" => e.d_str("content").map(|c| instruction_events(c, at, interner)).unwrap_or_default(),
        "skill.invoked" => match (e.d_str("content"), e.d_str("name")) {
            (Some(c), Some(n)) => {
                let hash = content_hash(c);
                vec![LibraryEvent::Skill { name: n.to_string(), body: interner.get(&hash, c), hash, at: at.map(str::to_string), path: e.d_str("path").map(str::to_string) }]
            }
            _ => vec![],
        },
        _ => vec![],
    }
}

fn mtime_iso(p: &Path) -> Result<String> {
    Ok(atlas_core::jsfs::mtime_iso(&std::fs::metadata(p)?))
}

pub fn build_report(input: BuildInput<'_>) -> Result<BuildResult> {
    let t0 = Instant::now();
    let css = input.css.as_str();
    let code = input.code.as_str();
    let generated_at = atlas_core::jsdate::now_iso();
    let j = input.judgments;

    let member_dir = input.member_memos_dir.as_deref();
    let memos: IndexMap<String, MemoFile> = if let Some(d) = member_dir {
        load_member_memos(d, input.sessions.iter().map(|s| s.id.as_str()))
    } else if let Some(d) = &input.memos_dir {
        load_memo_index(d)
    } else {
        IndexMap::new()
    };
    let memo_html = |id: &str, text: &str| -> String {
        match member_dir {
            Some(d) => render_member_memo(d, id, text),
            None => render_memo(input.memos_dir.as_deref().unwrap_or(Path::new("")), id, text),
        }
    };
    let vx = input.verdicts;
    // LLM の判定の印: 本文が無くて依頼ごとの材料を入れられなかったセッションの本文が、今は読めるか(束を作るときと同じ決め方)
    let snapshot_dir: Option<PathBuf> = Some(input.out_dir.join("snapshot")).filter(|d| d.join("session-state").is_dir());
    let rx = input.retention;
    let retention_by_id: HashMap<&str, &atlas_core::vcs_retention::SessionRetention> = rx.iter().flat_map(|x| x.sessions.iter()).map(|r| (r.session_id.as_str(), r)).collect();
    // llm-wiki のページの名前は辞書に 1 回だけ置き、要約は番号で持つ
    let wiki_pages = crate::summarize::WikiPageIndex::of(input.sessions.iter().copied());
    let sessions: Vec<SessionSummary> = input
        .sessions
        .par_iter()
        .map(|r| {
            let mut s = summarize(r, j.and_then(|j| j.by_session.get(&r.id)), &wiki_pages);
            if let Some(vx) = vx {
                let vt = verdict_tuples(vx.by_session.get(&r.id), &vx.phases);
                if !vt.is_empty() {
                    s.turn_verdicts = Some(vt);
                }
            }
            if let Some(rt) = retention_by_id.get(r.id.as_str()) {
                s.retention = Some(retention_item(rt, &turn_starts(r)));
            }
            s.judge_state = crate::judgments::judge_state_of(r, j, vx, snapshot_dir.as_deref());
            if let Some(m) = memos.get(&r.id) {
                s.memo = Some(memo_summary(&m.text, Some(&m.updated_at)));
            }
            s
        })
        .collect();
    let summaries: Vec<&SessionSummary> = sessions.iter().collect();

    // 送り先から集計したときの、送った atlas の版
    let sent: Vec<SentSession<'_>> = input.sessions.iter().map(|x| SentSession { person: x.person.as_ref().and_then(|p| p.as_deref()), folder: x.upload_folder.as_ref().and_then(|f| f.as_deref()), upload_atlas: x.upload_atlas.as_ref().map(|a| a.as_ref()) }).collect();
    let atlas_builds = summarize_atlas_builds(&sent, input.atlas_local.as_ref(), input.atlas_uploads.as_ref()).map(|b| {
        let d = describe_atlas_builds(&b);
        AtlasBuildsOut { ok: d.ok, short: d.short, headline: d.headline, lines: d.lines }
    });
    let retention_out = rx.map(retention_meta);
    let installed = input.installed.map(installed_view);
    let library_on = input.transcripts.is_some() && input.library.unwrap_or(true);
    let non_empty = |v: &Option<String>| -> Option<String> { v.clone().filter(|s| !s.is_empty()) };

    // Phase 12: 改善点。候補は本文(依頼文・ツールの列)から build 時に求め、結果だけ埋め込む
    let meta_for_page = insight_meta(&input.sessions);
    let cand_src: Vec<CandidateSource<'_>> = input.sessions.iter().map(|r| CandidateSource { id: &r.id, project: &r.project, analysis: &r.analysis }).collect();
    let candidates = skill_candidates(&cand_src);

    std::fs::create_dir_all(&input.out_dir)?;
    let packed: Vec<Value> = sessions.par_iter().map(pack_summary).collect();
    let data = ReportData {
        version: REPORT_DATA_VERSION,
        generated_at: &generated_at,
        scope: ScopeOut {
            since: input.scope.since.clone(),
            project: non_empty(&input.scope.project),
            client: input.scope.client.clone(),
            model: input.scope.model.clone(),
            branch: non_empty(&input.scope.branch),
        },
        total_sessions_in_source: input.total_sessions_in_source,
        source: input.source.as_ref(),
        read_only: input.read_only.then_some(true),
        wiki_vaults: input.wiki_vaults,
        wiki_page_names: &wiki_pages.names,
        atlas_builds,
        metrics: &input.metrics,
        sessions: packed,
        judgments: JudgmentsOut {
            available: j.is_some(),
            backend: j.and_then(|j| j.backend.clone()),
            model: j.and_then(|j| j.model.clone()),
            ran_at: j.and_then(|j| j.ran_at.clone()),
            items: j.map_or(0, |j| input.sessions.iter().filter(|s| j.by_session.contains_key(&s.id)).count()),
        },
        turn_judgments: TurnJudgmentsOut {
            available: vx.is_some(),
            model: vx.and_then(|v| v.model.clone()),
            ran_at: vx.and_then(|v| v.ran_at.clone()),
            items: vx.map_or(0, |v| input.sessions.iter().map(|s| v.by_session.get(&s.id).map_or(0, |m| m.len())).sum()),
            phases: vx.map(|v| v.phases.clone()).unwrap_or_default(),
        },
        retention: retention_out.as_ref(),
        installed: installed.as_ref(),
        // 人に絞ったときに、その人のインストール済みの skill で「未使用」を出す
        installed_by_person: input.installed_by_person.map(|m| JsMap(m.js_entries().into_iter().map(|(k, v)| (k.clone(), installed_view(v))).collect())),
        library: library_on,
        failures: true,
        insights: InsightsOut { meta: meta_for_page.clone(), candidates: embedded_candidates(&candidates), candidate_total: candidates.len(), computed_over: input.sessions.len() },
        warnings: WarningsOut { unknown_event_types: input.warnings.unknown_event_types, bad_lines: input.warnings.bad_lines, notes: input.warnings.notes.clone() },
        tasks: input.tasks.as_ref(),
    };

    // 版の目印はデータを埋める前に置き換える(記録の本文に同じ文字列があっても触れない)
    let html = embed_data(&embed_code_stamp(&input.template, code)?, &data)?;
    let html_path = input.out_dir.join("atlas.html");
    write_text(&html_path, &html)?;
    // 用語の説明は 1 枚だけ別ページ
    write_text(&input.out_dir.join(GLOSSARY_FILE), &render_glossary_html(&GlossaryPageOptions { css, generated_at: &generated_at, code }))?;
    // ページに出すセッションの呼び名(名前、無ければ最初の依頼、無ければ id の先頭 8 字。空白を 1 つにまとめて 60 字まで)。
    // 改善点のページと、指示文と skill のページで同じものを使う
    let names: HashMap<&str, String> = sessions
        .iter()
        .map(|s| {
            let base = s.name.as_deref().filter(|x| !x.is_empty()).or(s.first_user_message.as_deref().filter(|x| !x.is_empty())).map(str::to_string).unwrap_or_else(|| js::utf16_slice(&s.id, 0, 8).into_owned());
            let n = js::utf16_slice(&WS.replace_all(&base, " "), 0, 60).into_owned();
            (s.id.as_str(), n)
        })
        .collect();
    // Phase 12: 改善点の全件(insights.html)と候補の JSON(skill-draft が読む)
    {
        let versions = instruction_versions(&summaries);
        let stuck = stuck_sessions(&summaries);
        let page = render_insights_html(&InsightsPageOptions {
            css,
            generated_at: &generated_at,
            code,
            sessions: sessions.len(),
            empty_sessions: sessions.iter().filter(|s| s.empty).count(),
            versions: &versions,
            meta: &meta_for_page,
            findings: &instruction_findings(&versions, &meta_for_page, sessions.len()),
            skills: &skill_stats(&summaries, installed.as_ref().map(|i| i.skills.as_slice())),
            disabled_skills: installed.as_ref().map(|i| i.disabled.as_slice()).unwrap_or(&[]),
            stuck: &stuck,
            stuck_projects: &stuck_by_project(&stuck, &summaries),
            candidates: &candidates,
            session_name: &|id: &str| names.get(id).cloned().unwrap_or_else(|| id.to_string()),
            library_href: library_on.then_some(INSTRUCTIONS_FILE),
        });
        write_text(&input.out_dir.join(INSIGHTS_FILE), &page)?;
        let json = atlas_core::json::to_js_string_indent(&InsightsJson { version: 1, generated_at: &generated_at, sessions: sessions.len(), candidates: &candidates }, b" ")?;
        write_text(&input.out_dir.join(INSIGHTS_JSON), &json)?;
        // 失敗の台帳の集計(failures.html)と、同じ中身の JSON
        let stats = failure_stats(&input.sessions);
        let page = render_failures_html(&FailuresPageOptions {
            css,
            generated_at: &generated_at,
            code,
            stats: &stats,
            meta: &meta_for_page,
            session_name: &|id: &str| names.get(id).cloned().unwrap_or_else(|| id.to_string()),
            library_href: library_on.then_some(INSTRUCTIONS_FILE),
        });
        write_text(&input.out_dir.join(FAILURES_FILE), &page)?;
        write_text(&input.out_dir.join(FAILURES_JSON), &atlas_core::json::to_js_string_indent(&failures_json(&stats, &generated_at), b" ")?)?;
    }

    // 詳細ページ: 前回の生成物を消してから書く(フィルタで減ったセッションのページを残さない)
    let detail_dir = input.out_dir.join("sessions");
    atlas_core::fs_retry::remove_tree(&detail_dir)?;
    std::fs::create_dir_all(&detail_dir)?;
    let tr = input.transcripts.as_ref();
    let store = match tr {
        Some(t) => Some(atlas_core::extract::load_store(&t.snapshot_dir.join("session-store.db"))?),
        None => None,
    };
    // Phase 11: 全文記録と閲覧ページ(どちらも events.jsonl を読み直す)
    let want_full = tr.is_some() && input.full;
    let want_library = library_on;
    let full_dir = input.out_dir.join("full");
    let coverage_path = input.out_dir.join("coverage.json");
    let instructions_path = input.out_dir.join(INSTRUCTIONS_FILE);
    // ユーザーの生成物を黙って消さない: 作り直すときだけ消す。それ以外は残して日時を返す
    let mut stale = Stale::default();
    if want_full {
        atlas_core::fs_retry::remove_tree(&full_dir)?;
        atlas_core::jsfs::rm_force(&coverage_path)?;
    } else if coverage_path.exists() {
        stale.full = Some(mtime_iso(&coverage_path)?);
    } else if full_dir.exists() {
        stale.full = Some(mtime_iso(&full_dir)?);
    }
    if want_library {
        atlas_core::fs_retry::remove_tree(&input.out_dir.join(LIBRARY_DIR))?;
        atlas_core::jsfs::rm_force(&instructions_path)?;
    } else if instructions_path.exists() {
        stale.library = Some(mtime_iso(&instructions_path)?);
    }
    if want_full {
        std::fs::create_dir_all(&full_dir)?;
    }

    // 2. セッションごとに events.jsonl を 1 回読み、記録と全文記録の本体を書く
    let empty_usage: Vec<DbUsageRow> = Vec::new();
    let interner = BodyInterner::default();
    let tr_writer = FileWriter::new();
    let wal_note = input.desktop_meta.and_then(|d| d.wal.as_ref()).map(|w| w.note.as_str());
    // events.jsonl は 1 セッション分をまるごと読むので、同時に読む数を絞る(多いとメモリが増え、速さはほとんど変わらない)
    let threads = EVENT_THREADS.min(rayon::current_num_threads()).max(1);
    let pool = rayon::ThreadPoolBuilder::new().num_threads(threads).build()?;
    let work: Vec<Result<SessionWork>> = pool.install(|| input
        .sessions
        .par_iter()
        .map(|r| -> Result<SessionWork> {
            let mut w = SessionWork::default();
            let (Some(t), Some(store)) = (tr, store.as_ref()) else { return Ok(w) };
            let session_dir = t.snapshot_dir.join("session-state").join(&r.id);
            let events_path = session_dir.join("events.jsonl");
            let events: Option<Vec<RawEvent>> = if events_path.exists() { Some(read_raw_events(&events_path).with_context(|| format!("{} を読めません", events_path.display()))?) } else { None };
            let usage = store.usage.get(&r.id).unwrap_or(&empty_usage);
            if want_library && let Some(ev) = &events {
                w.library = ev.iter().flat_map(|e| library_events(e, &interner)).collect();
            }
            let tres = render_transcript(r, events.as_deref(), usage, &TranscriptOptions { generated_at: &generated_at, tool_output: t.tool_output, max_text_chars: t.max_text_chars, max_tool_chars: t.max_tool_chars, gap_ms: t.gap_ms });
            w.transcript = Some((byte_length(&tres.markdown), tres.secret_hits, tres.truncated, tres.source == TranscriptSource::Record));
            tr_writer.write(detail_dir.join(transcript_file_name(&r.id)), tres.markdown);
            if want_full {
                let file = full_file_name(&r.id);
                let path = full_dir.join(&file);
                let folder = safe_name(&r.id);
                let has_dir = session_dir.exists();
                let mut coverage = CoverageCounter::new();
                let body = render_full_body(
                    r,
                    events.as_deref().unwrap_or(&[]),
                    usage,
                    &FullOptions {
                        generated_at: &generated_at,
                        assets_dir: full_dir.join("assets").join(&folder),
                        assets_href: format!("assets/{folder}"),
                        session_dir: has_dir.then(|| session_dir.clone()),
                        session_dir_href: has_dir.then(|| format!("../snapshot/session-state/{}", encode_uri_component(&r.id))),
                        wal_note,
                    },
                    &mut coverage,
                );
                // 本体は <id>.md.tmp に書いておき、末尾を足してから rename する(途中で失敗した壊れた記録を残さない)
                write_full_body(&path, &body.text).map_err(|e| anyhow!("全文記録を書けませんでした ({}): {e:#}", r.id))?;
                w.full = Some(FullWork { path, events: body.events, secret_hits: body.secret_hits, assets: body.assets, excluded: body.excluded, coverage });
            }
            Ok(w)
        })
        .collect());
    tr_writer.finish()?;
    let mut works: Vec<SessionWork> = Vec::with_capacity(work.len());
    for (r, w) in input.sessions.iter().zip(work) {
        works.push(w.with_context(|| format!("セッション記録を書けませんでした ({})", r.id))?);
    }

    // 3. 順に: 網羅の集計を足し、全文記録の末尾を書き足し、閲覧ページの収集を進める
    let mut tr_stat = tr.map(|_| TranscriptStat::default());
    let mut full_stat = want_full.then(|| FullStat { coverage_path: coverage_path.clone(), ..Default::default() });
    let mut full_unclassified: BTreeSet<Vec<u16>> = BTreeSet::new();
    let mut coverage = CoverageCounter::new();
    let mut lib = want_library.then(LibraryCollector::new);
    // TS 版が詳細ページを書いた時点(そのセッションまでを集めた時点)の、閲覧ページの状態
    let mut skill_first: HashMap<String, usize> = HashMap::new();
    let mut session_first: HashMap<String, usize> = HashMap::new();
    let mut full_href: Vec<Option<String>> = vec![None; works.len()];
    for (k, (r, w)) in input.sessions.iter().zip(works.iter_mut()).enumerate() {
        if let (Some(st), Some((bytes, hits, truncated, record))) = (tr_stat.as_mut(), w.transcript) {
            st.files += 1;
            st.bytes += bytes;
            st.secret_hits += hits;
            st.truncated += truncated;
            if record {
                st.from_record_only += 1;
            }
        }
        if let Some(lib) = lib.as_mut() {
            for e in &w.library {
                lib.add(&r.id, e);
                if let LibraryEvent::Skill { name, .. } = e {
                    skill_first.entry(name.clone()).or_insert(k);
                }
                session_first.entry(r.id.clone()).or_insert(k);
            }
        }
        if let (Some(fs), Some(f)) = (full_stat.as_mut(), w.full.take()) {
            coverage.merge(&f.coverage);
            let mut uc: Vec<String> = coverage.unclassified_keys();
            uc.sort_by(|a, b| js::cmp_utf16(a, b));
            uc.dedup();
            // 本文で見つけた未分類のキーは、全体の集計の未分類のキーに含まれる(同じイベントを数えている)
            let tail = full_tail(f.secret_hits, f.excluded, f.assets, &uc);
            finish_full_file(&f.path, &tail).map_err(|e| anyhow!("全文記録を書けませんでした ({}): {e:#}", r.id))?;
            full_href[k] = Some(format!("../full/{}", full_file_name(&r.id)));
            fs.files += 1;
            fs.bytes += std::fs::metadata(&f.path)?.len();
            fs.assets.files += f.assets.files;
            fs.assets.bytes += f.assets.bytes;
            fs.secret_hits += f.secret_hits;
            fs.excluded.n += f.excluded.n;
            fs.excluded.bytes += f.excluded.bytes;
            fs.events += f.events;
            for x in uc {
                full_unclassified.insert(x.encode_utf16().collect());
            }
        }
    }
    // has_session は、そのセッションの本文から指示ブロックか skill を 1 つでも集めたか(TS 版の LibraryCollector.sessions)
    if let Some(lib) = &lib {
        session_first.retain(|id, _| lib.has_session(id));
    }
    drop(works);

    // 4. 詳細ページを並べて書く
    // wiki を数えた集計か(画面の wikiState と同じく、埋め込む全セッションで 1 度だけ決める)
    let wiki_state = atlas_core::wiki::wiki_state(input.sessions.iter().map(|r| &r.wiki), input.wiki_vaults);
    let library_href = library_on.then(|| format!("../{INSTRUCTIONS_FILE}"));
    let retention_meta_ref = retention_out.as_ref();
    // 管理ツールのタスクの行(タスクの節があるときだけ。セッションの並びと同じ)
    let task_value: Option<Value> = input.tasks.as_ref().map(serde_json::to_value).transpose()?;
    let task_row_of: Vec<crate::detail::DetailTask> = match &task_value {
        Some(t) => input.sessions.iter().map(|r| crate::detail::DetailTask::from_view(t, &r.id)).collect(),
        None => vec![],
    };
    // 描くのは並べ、書くのは 1 本のスレッドに任せる(Windows では同じフォルダへ並べて書くと遅くなる)
    let writer = FileWriter::new();
    let pages: Vec<u64> = input
        .sessions
        .par_iter()
        .enumerate()
        .map(|(k, r)| -> u64 {
            // 詳細ページには根拠も出す(llm-wiki のページの判定は、判定のパケットに載せたページの分だけ)
            let judgment = j.and_then(|j| j.by_session.get(&r.id)).map(|x| crate::judgments::judgment_for_session(x, &r.wiki.page_reads));
            let judgment = judgment.as_ref();
            let memo = memos.get(&r.id).map(|m| DetailMemo { html: memo_html(&r.id, &m.text), updated_at: m.updated_at.clone() });
            let transcript_href = tr.map(|_| transcript_file_name(&r.id));
            let has_page = |name: &str| lib.is_some() && skill_first.get(name).is_some_and(|i| *i <= k);
            let page = render_detail_html(
                r,
                &DetailOptions {
                    css,
                    code,
                    judgment,
                    verdicts: vx.and_then(|v| v.by_session.get(&r.id)),
                    judge_state: crate::judgments::judge_state_of(r, j, vx, snapshot_dir.as_deref()),
                    generated_at: &generated_at,
                    transcript_href: transcript_href.as_deref(),
                    library_href: library_href.as_deref(),
                    skill_has_page: &has_page,
                    library_has_session: lib.is_some() && session_first.get(&r.id).is_some_and(|i| *i <= k),
                    full_href: full_href[k].as_deref(),
                    memo: memo.as_ref(),
                    retention: retention_by_id.get(r.id.as_str()).copied(),
                    retention_meta: retention_meta_ref,
                    wiki_state,
                    task: task_row_of.get(k),
                },
            );
            let bytes = byte_length(&page);
            writer.write(detail_dir.join(detail_file_name(&r.id)), page);
            bytes
        })
        .collect();
    writer.finish()?;
    let detail_bytes: u64 = pages.iter().sum();

    // タスクの詳細ページ: 前回の生成物を消してから、セッションの紐づいたタスクの分を書く(タスクの節が無ければフォルダごと残さない)
    let task_dir = input.out_dir.join(crate::tasks::page::TASK_PAGE_DIR);
    atlas_core::fs_retry::remove_tree(&task_dir)?;
    if let Some(view) = &input.tasks {
        std::fs::create_dir_all(&task_dir)?;
        let records: HashMap<&str, &SessionRecord> = input.sessions.iter().map(|r| (r.id.as_str(), *r)).collect();
        let summaries_by_id: HashMap<&str, &SessionSummary> = sessions.iter().map(|s| (s.id.as_str(), s)).collect();
        for t in view.items.iter().filter(|t| t.sessions > 0) {
            let mut linked: Vec<crate::task_page::TaskPageSession<'_>> = view
                .links
                .iter()
                .filter(|(_, l)| l.task_ids.iter().any(|x| *x == t.id))
                .filter_map(|(sid, l)| {
                    let record = records.get(sid.as_str())?;
                    let summary = summaries_by_id.get(sid.as_str())?;
                    let k = if l.counted_task_ids.iter().any(|x| *x == t.id) { l.counted_task_ids.len() } else { 0 };
                    Some(crate::task_page::TaskPageSession {
                        record,
                        summary,
                        verdicts: vx.and_then(|v| v.by_session.get(sid)),
                        counted_k: k,
                        name: names.get(sid.as_str()).cloned().unwrap_or_else(|| sid.clone()),
                        // 根拠を含む判定(埋め込みの要約には根拠が無い)。流れに要約と成果の判定を短く出す
                        judgment: j.and_then(|j| j.by_session.get(sid)),
                    })
                })
                .collect();
            // 開始の順(開始の記録が無いものは後ろ。同じなら ID の順)
            let at = |x: &crate::task_page::TaskPageSession<'_>| x.record.created_at.as_deref().filter(|s| !s.is_empty()).and_then(atlas_core::jsdate::parse_ms);
            linked.sort_by(|a, b| {
                match (at(a), at(b)) {
                    (Some(x), Some(y)) => x.cmp(&y),
                    (Some(_), None) => std::cmp::Ordering::Less,
                    (None, Some(_)) => std::cmp::Ordering::Greater,
                    (None, None) => std::cmp::Ordering::Equal,
                }
                .then_with(|| a.record.id.cmp(&b.record.id))
            });
            let page = crate::task_page::render_task_html(&crate::task_page::TaskPageOptions { css, code, generated_at: &generated_at, view, task: t, sessions: linked, retention: rx.is_some(), verdicts: vx.is_some() });
            write_text(&task_dir.join(&t.page), &page)?;
        }
    }

    let full_out = match full_stat {
        Some(mut fs) => {
            let desktop = input.desktop_meta.map(|d| desktop_coverage(Some(&d.coverage)));
            let cf = coverage_file(&coverage, input.sessions.len() as i64, desktop, &generated_at);
            write_text(&coverage_path, &atlas_core::json::to_js_string_indent(&cf, b" ")?)?;
            fs.unclassified = full_unclassified.iter().map(|u| String::from_utf16_lossy(u)).collect();
            Some(fs)
        }
        None => None,
    };
    let lib_out = match lib {
        Some(lib) => {
            let groups = lib.result();
            let w = write_library(&input.out_dir.join(LIBRARY_DIR), &groups)?;
            let projects: HashMap<&str, &str> = sessions.iter().map(|s| (s.id.as_str(), s.project_label.as_str())).collect();
            // 版ごとのファイルと範囲は、全セッションを見て特定した値を多い順に採る
            let mut votes: HashMap<&str, IndexMap<(InstructionFile, &str), i64>> = HashMap::new();
            for r in &input.sessions {
                for i in &r.instructions {
                    if i.file == InstructionFile::Unknown {
                        continue;
                    }
                    *votes.entry(i.content_hash.as_str()).or_default().entry((i.file, i.scope.as_str())).or_insert(0) += 1;
                }
            }
            let resolve = |hash: &str| -> Option<ResolvedInstruction> {
                let m = votes.get(hash)?;
                let mut best: Option<(&(InstructionFile, &str), i64)> = None;
                for (k, n) in m {
                    if best.is_none_or(|b| *n > b.1) {
                        best = Some((k, *n));
                    }
                }
                best.map(|(k, _)| ResolvedInstruction { file: k.0.as_str().to_string(), scope: k.1.to_string() })
            };
            let page = render_instructions_html(&InstructionsPageOptions {
                css,
                generated_at: &generated_at,
                code,
                groups: &groups,
                session_name: &|id: &str| names.get(id).cloned().unwrap_or_else(|| js::utf16_slice(&WS.replace_all(id, " "), 0, 60).into_owned()),
                session_project: &|id: &str| projects.get(id).map(|s| s.to_string()),
                resolve_instruction: &resolve,
            });
            write_text(&instructions_path, &page)?;
            Some(LibraryStat {
                groups: groups.len() as u64,
                versions: groups.iter().map(|g| g.versions.len() as u64).sum(),
                files: w.files,
                bytes: w.bytes,
                secret_hits: w.secret_hits,
                path: instructions_path.clone(),
            })
        }
        None => None,
    };

    let html_bytes = byte_length(&html);
    Ok(BuildResult {
        html_path,
        html_bytes,
        oversized: html_bytes >= HTML_SIZE_LIMIT,
        embedded_bytes: html_bytes as i64 - byte_length(&input.template) as i64,
        detail_dir,
        detail_pages: input.sessions.len(),
        detail_bytes,
        transcripts: tr_stat,
        full: full_out,
        library: lib_out,
        stale,
        ms: t0.elapsed().as_secs_f64() * 1000.0,
    })
}

static WS: LazyLock<Regex> = LazyLock::new(|| Regex::new(&format!("{}+", js::RE_S)).unwrap());

/// ファイルを 1 本のスレッドで順に書く(描くスレッドは待たせない。溜める数は 64 まで)。最初の失敗を finish で返す
struct FileWriter {
    tx: std::sync::mpsc::SyncSender<(PathBuf, String)>,
    handle: std::thread::JoinHandle<std::io::Result<()>>,
}

impl FileWriter {
    fn new() -> Self {
        let (tx, rx) = std::sync::mpsc::sync_channel::<(PathBuf, String)>(64);
        let handle = std::thread::spawn(move || -> std::io::Result<()> {
            let mut first: std::io::Result<()> = Ok(());
            for (path, text) in rx {
                if first.is_ok() {
                    first = write_text(&path, &text).map_err(|e| std::io::Error::new(e.kind(), format!("{} を書けません: {e}", path.display())));
                }
            }
            first
        });
        FileWriter { tx, handle }
    }

    fn write(&self, path: PathBuf, text: String) {
        // 受け手が止まっていれば finish が理由を返す
        let _ = self.tx.send((path, text));
    }

    fn finish(self) -> Result<()> {
        drop(self.tx);
        self.handle.join().map_err(|_| anyhow!("ファイルを書くスレッドが止まりました"))??;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compact_css_like_ts() {
        assert_eq!(compact_css("/* c */\n.a  >  .b {\n  color : red ;\n}\n\n.c{x:1;}"), ".a>.b{color:red}.c{x:1}");
    }

    #[test]
    fn code_stamp_placeholder() {
        assert_eq!(embed_code_stamp("a __ATLAS_CODE__ b", "x1").unwrap(), "a x1 b");
        assert!(embed_code_stamp("a b", "x1").unwrap_err().to_string().contains("__ATLAS_CODE__"));
    }
}
