//! atlas の各コマンド(packages/cli/src/commands.ts の移植)。コマンドごとにファイルを分ける。
//! 元データ(~/.copilot)は snapshot 経由でだけ読む(コピーしてから開く)。

use crate::args::CliOptions;
use crate::chat_parts::ChatTarget;
use crate::m365::{powershell_driver, run_m365_judge, M365Options, M365Paths, M365_DEFAULT_MODEL};
use crate::paths::{resolve_paths, PathInputs, Paths};
use anyhow::Result;
use atlas_core::jsnum::to_fixed;
use std::time::Duration;

mod all;
pub mod build;
mod bundle;
mod extract;
pub(crate) mod judge;
mod memo;
mod metrics;
pub mod open;
pub mod serve;
mod skill_draft;
mod snapshot;
pub(crate) mod tasks;
pub(crate) mod turns;
mod vcs;

/// 進み具合を 1 行ずつ出す先(TS 版の Log)
pub type Log<'a> = &'a (dyn Fn(&str) + Sync);

/// 所要時間(TS 版の ms())
pub(crate) fn ms(d: Duration) -> String {
    format!("{} 秒", to_fixed(d.as_secs_f64(), 1))
}

/// 容量(TS 版の mb())
pub(crate) fn mb(b: u64) -> String {
    format!("{} MB", to_fixed(b as f64 / 1024.0 / 1024.0, 2))
}

/// build・export・all の結果(main がレポートの場所を出す)
pub use build::BuildResult;

#[derive(Debug, Clone, Default)]
pub struct RunResult {
    pub build: Option<BuildResult>,
}

pub fn paths_of(o: &CliOptions) -> Paths {
    resolve_paths(PathInputs { home: o.home.as_deref(), out: o.out.as_deref(), judgments: o.judgments.as_deref(), bundle: o.bundle.as_deref(), notes_dir: o.notes_dir.as_deref() })
}

/// out/ に書くコマンド。実行中は out/.job.json に印を置き、他のプロセス(画面のジョブ・別の atlas)と並行して書かない
const WRITES_OUT: [&str; 11] = ["snapshot", "extract", "metrics", "build", "export", "bundle", "judge", "turns", "tasks", "skill-draft", "all"];

pub fn run(o: &CliOptions, log: Log<'_>) -> Result<RunResult> {
    if o.command == "open" {
        return open::run_open(o, log, None);
    }
    let mut p = paths_of(o);
    // 設定のフォルダ(--settings か、開いたフォルダの出力先の記録)があれば、その設定ファイルを読み、タスクの置き場も決める
    let o = &crate::settings_dir::apply_settings(o, &mut p, log)?;
    let lock = if WRITES_OUT.contains(&o.command.as_str()) { Some(crate::jobs::acquire_out_lock(&p.out, &o.command, "cli")?) } else { None };
    let r = run_command(o, &p, log);
    if let Some(l) = lock {
        l.release();
    }
    r
}

/// judge・turns・tasks の import・m365 に、そこでは効かない絞り込みを付けたときの知らせ(黙って返答や添付の全体を扱わないように止める)
pub(crate) fn ignored_filters_message(cmd: &str, action: &str, flags: &[String]) -> String {
    let list = flags.join(" ");
    let (what, bundle, make) = match cmd {
        "turns" => ("依頼", "out/turn-bundle", "bundle"),
        "tasks" => ("セッションの紐づけ", "out/task-bundle", "tasks bundle"),
        _ => ("セッション", "out/bundle", "bundle"),
    };
    match action {
        "import" => format!("{list} は {cmd} import では使えません(返答に入っている{what}をすべて取り込みます)"),
        // turns bundle は無くなった(bundle にまとめた)。turns m365 が送るのは、前の版で作ってある添付だけ
        _ if cmd == "turns" => format!("{list} は {cmd} {action} では効きません。送るのは、前の版の turns bundle で作ってある添付({bundle})のファイルです。\n今の判定は、bin\\atlas.exe {make} {list} --unjudged で束を作って渡します"),
        // tasks bundle は --session だけで絞る(期間やプロジェクトでは絞らない)
        _ if cmd == "tasks" => format!("{list} は {cmd} {action} では効きません。送るのは、作ってある添付({bundle})のファイルです。\nセッションを絞るときは、先に bin\\atlas.exe {make} --session <セッション id> で添付を作ってから {cmd} {action} を実行してください"),
        _ => format!("{list} は {cmd} {action} では効きません。送るのは、作ってある添付({bundle})のファイルです。\n絞り込むときは、先に bin\\atlas.exe {make} {list} --unjudged で添付を作ってから {cmd} {action} を実行してください"),
    }
}

/// 取り込みの後にレポートを作り直す export の指定。取り込みのコマンドに付いた絞り込み(--since・--project・--client・--model・
/// --branch・--session・--task)と記録の出し方(--full・--tool-output・--max-chars)は引き継がず、既定の出し方ですべてのセッションで作る
/// (絞り込んだレポートで、前に作った全体のレポートを置き換えないように)。出力先・設定のフォルダ・判定のファイルは引き継ぐ
pub(crate) fn export_after_import(o: &CliOptions) -> CliOptions {
    CliOptions {
        command: "export".into(),
        since: None,
        project: None,
        client: None,
        model: None,
        branch: None,
        sessions: None,
        task: None,
        tool_output: crate::args::ToolOutput::Fail,
        max_chars: None,
        full: false,
        snapshot_all: false,
        snapshot_prune: false,
        judge: None,
        turns: None,
        tasks_cmd: None,
        memo_cmd: None,
        skill_draft: None,
        ..o.clone()
    }
}

/// 取り込みの後の作り直しに失敗したときに添える文
pub(crate) const REBUILD_FAILED: &str = "取り込みは済んでいます。bin\\atlas.exe export でレポートを作り直してください";

/// 取り込みの後の作り直し(export_after_import)。失敗したら、取り込みは済んでいることと、作り直し方を添えて返す
pub(crate) fn rebuild_report(o: &CliOptions, p: &Paths, log: Log<'_>) -> Result<RunResult> {
    run_command(&export_after_import(o), p, log).map_err(|e| anyhow::anyhow!("{e:#}\n{REBUILD_FAILED}"))
}

/// judge m365 / turns m365 / tasks m365: 開いている M365 Copilot のアプリを操作して未判定の添付ファイルを送り(m365.rs)、
/// 1 件でも取り込めたらレポートに反映する(export)。送れなかった・取り込めなかったファイルがあれば、反映した後に失敗にする
pub(crate) fn run_m365_command(o: &CliOptions, p: &Paths, target: ChatTarget, model: Option<&str>, limit: Option<u64>, timeout_sec: u64, log: Log<'_>) -> Result<RunResult> {
    let s = run_m365_judge(
        &M365Paths { out: p.out.clone(), notes: p.tasks_dir.clone(), sessions: p.sessions.clone(), judgments: p.judgments.clone(), turn_judgments: p.turn_judgments.clone(), turn_bundle: p.turn_bundle.clone(), settings: p.settings.clone() },
        &M365Options { target, model: model.unwrap_or(M365_DEFAULT_MODEL).to_string(), limit, timeout_sec, retries: None },
        &|m: &str| log(m),
        &powershell_driver,
        cfg!(windows) || crate::m365::fake_driver().is_some(),
        &std::thread::sleep,
    )?;
    let build = if s.imported > 0 { rebuild_report(o, p, log)?.build } else { None };
    if !s.failed.is_empty() {
        anyhow::bail!(
            "M365 Copilot で判定できなかったファイルが {} 個あります: {}",
            s.failed.len(),
            s.failed.iter().map(|f| format!("{}({})", f.name, f.reason)).collect::<Vec<_>>().join(" / ")
        );
    }
    Ok(RunResult { build })
}

/// judge import・turns import の後に、1 件以上取り込めて集計の結果(sessions.json)があれば、レポートを作り直す(export。tasks import と同じ)。
/// 設定のフォルダを使うときも、同じ設定(o と p は当てた後のもの)で作り直す。絞り込みと記録の出し方は引き継がない(export_after_import)
fn rebuild_after_import(o: &CliOptions, p: &Paths, imported: usize, log: Log<'_>) -> Result<RunResult> {
    if imported == 0 || !p.sessions.exists() {
        return Ok(RunResult::default());
    }
    rebuild_report(o, p, log)
}

pub fn run_command(o: &CliOptions, p: &Paths, log: Log<'_>) -> Result<RunResult> {
    match o.command.as_str() {
        "snapshot" => {
            snapshot::run_snapshot(p, o.since.as_deref(), log, o.snapshot_all, o.snapshot_prune)?;
            Ok(RunResult::default())
        }
        "extract" => {
            extract::run_extract(p, o.since.as_deref(), log, o.temp_dirs.as_deref(), o.config.as_deref())?;
            Ok(RunResult::default())
        }
        "metrics" => {
            metrics::run_metrics(p, &metrics::SessionFilter::from_cli(o), o.config.as_deref(), log)?;
            Ok(RunResult::default())
        }
        "vcs" => {
            vcs::run_vcs(p, log, o.vcs_mode.as_deref(), o.config.as_deref(), o.vcs_full)?;
            Ok(RunResult::default())
        }
        "build" | "export" => {
            let transcripts = (o.command == "export").then(|| build::TranscriptCli { tool_output: o.tool_output, max_chars: o.max_chars, full: o.full });
            let b = build::run_build(p, &build::BuildOptions { filter: metrics::SessionFilter::from_cli(o), transcripts, config: o.config.clone(), refreshed: None }, log)?;
            Ok(RunResult { build: Some(b) })
        }
        "bundle" => {
            bundle::run_bundle(p, &metrics::SessionFilter::from_cli(o), &bundle::BundleCliOptions { include_empty: o.include_empty, per_part: o.per_part, unjudged: o.unjudged, zip: o.zip, config: o.config.clone() }, log)?;
            Ok(RunResult::default())
        }
        "turns" => {
            let t = o.turns.as_ref().ok_or_else(|| anyhow::anyhow!("turns の操作がありません"))?;
            if !t.ignored_filters.is_empty() {
                anyhow::bail!("{}", ignored_filters_message("turns", &t.action, &t.ignored_filters));
            }
            if t.action == "m365" {
                return run_m365_command(o, p, ChatTarget::Turns, t.model.as_deref(), t.limit, t.timeout_sec, log);
            }
            let imported = turns::run_turns(p, t, log)?;
            rebuild_after_import(o, p, imported, log)
        }
        "judge" => {
            let j = o.judge.as_ref().ok_or_else(|| anyhow::anyhow!("judge の操作がありません"))?;
            if !j.ignored_filters.is_empty() {
                anyhow::bail!("{}", ignored_filters_message("judge", &j.action, &j.ignored_filters));
            }
            if j.action == "m365" {
                return run_m365_command(o, p, ChatTarget::Effort, j.model.as_deref(), j.limit, j.timeout_sec, log);
            }
            let imported = judge::run_judge_import(p, j, log)?;
            rebuild_after_import(o, p, imported, log)
        }
        "tasks" => tasks::run_tasks_command(o, p, log),
        "memo" => {
            let m = o.memo_cmd.as_ref().ok_or_else(|| anyhow::anyhow!("memo の操作がありません"))?;
            memo::run_memo(p, m, log)?;
            Ok(RunResult::default())
        }
        "serve" => {
            serve::run_serve(p, serve::ServeCli { port: o.port, open: o.open, config: o.config.clone(), home: None, reports: None, settings: p.settings.clone() }, log)?;
            Ok(RunResult::default())
        }
        "skill-draft" => {
            let sd = o.skill_draft.as_ref().ok_or_else(|| anyhow::anyhow!("skill-draft の番号がありません"))?;
            skill_draft::run_skill_draft(p, sd, log)?;
            Ok(RunResult::default())
        }
        "open" => open::run_open(o, log, None),
        "all" => Ok(RunResult { build: Some(all::run_all(o, p, log)?) }),
        other => Err(anyhow::anyhow!("不明なコマンドです: {other}")),
    }
}

#[cfg(test)]
mod tests;
