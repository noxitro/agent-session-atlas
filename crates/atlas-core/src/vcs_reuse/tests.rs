//! 前の照合の結果の使い回し。使い回したときの結果が、全部照合し直したときと同じになるか(VCS を呼んだ回数とファイルを読んだ回数も数える)。
//! git は一時フォルダに実際のリポジトリを作り、svn と p4 は偽の CLI で答える。イベントとパスはすべて架空のもの

use super::*;
use crate::vcs::{default_run, RunResult, VcsKind, VcsRunner};
use crate::vcs_retention::tests::{at, fake_vcs_ws, git, join, rev, write, Tmp};
use crate::vcs_retention::{Outcome, UnattributableReason, UNATTRIBUTABLE_REASONS};
use crate::vcs_step::{read_vcs_retention, run_vcs_step_reusing, ReuseOutcome, VcsStepOptions};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

/// 1 セッション分の events.jsonl(開始 → 編集 → 終わり)。時刻は at の (時, 分)。branch が None なら記録しない
fn events_on(cwd: &str, head: Option<&str>, branch: Option<&str>, start: (i64, i64), end: (i64, i64), edits: &[(&str, &[&str])]) -> String {
    let mut ctx = json!({"cwd": cwd, "gitRoot": cwd});
    if let Some(b) = branch {
        ctx["branch"] = json!(b);
    }
    if let Some(h) = head {
        ctx["headCommit"] = json!(h);
    }
    let mut ev = vec![json!({"type": "session.start", "timestamp": at(start.0, start.1), "data": {"context": ctx}})];
    for (i, (path, added)) in edits.iter().enumerate() {
        let p = path.replace('\\', "/");
        let mut diff = vec![format!("diff --git a/{p} b/{p}"), format!("--- a/{p}"), format!("+++ b/{p}"), "@@ -1,1 +1,2 @@".into()];
        diff.extend(added.iter().map(|l| format!("+{l}")));
        diff.push(String::new());
        let t = at(start.0, start.1 + 1 + i as i64);
        let id = format!("c{i}");
        ev.push(json!({"type": "tool.execution_start", "timestamp": t, "data": {"toolCallId": id, "toolName": "edit", "arguments": {"path": path, "old_str": "", "new_str": added.join("\n")}}}));
        ev.push(json!({"type": "tool.execution_complete", "timestamp": t, "data": {"toolCallId": id, "success": true, "result": {"content": "ok", "detailedContent": diff.join("\n")}}}));
    }
    ev.push(json!({"type": "assistant.turn_end", "timestamp": at(end.0, end.1), "data": {}}));
    ev.iter().map(|e| e.to_string()).collect::<Vec<_>>().join("\n") + "\n"
}

fn events(cwd: &str, head: Option<&str>, start: (i64, i64), end: (i64, i64), edits: &[(&str, &[&str])]) -> String {
    events_on(cwd, head, Some("main"), start, end, edits)
}

fn write_session(snap: &str, id: &str, jsonl: &str) {
    let dir = join(snap, &["session-state", id]);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(join(&dir, &["events.jsonl"]), jsonl).unwrap();
}

/// 呼んだ回数(すべて / ファイルを読んだもの)
#[derive(Clone, Default)]
struct Count {
    calls: Arc<AtomicUsize>,
    reads: Arc<AtomicUsize>,
}

/// ファイルを読む副コマンド(git show・svn cat・p4 print)
fn is_read(args: &[String]) -> bool {
    args.iter().any(|a| a == "show" || a == "cat" || a == "print")
}

/// VCS を呼んだ回数を数える runner(中身は inner)
fn counting(inner: VcsRunner) -> (VcsRunner, Count) {
    let n = Count::default();
    let c = n.clone();
    (
        Arc::new(move |cmd, args: &[String], cwd: &str| {
            c.calls.fetch_add(1, Ordering::SeqCst);
            if is_read(args) {
                c.reads.fetch_add(1, Ordering::SeqCst);
            }
            inner(cmd, args, cwd)
        }),
        n,
    )
}

fn real() -> VcsRunner {
    Arc::new(|cmd, args: &[String], cwd: &str| default_run(cmd, args, cwd))
}

struct Run {
    file: VcsRetentionFile,
    reuse: ReuseOutcome,
    calls: usize,
    reads: usize,
}

/// 1 回照合する(日数は lag)。previous があれば使い回す
fn run_with(snap: &str, now: &str, lag: i64, previous: Option<Previous>, mode: EvalMode, code: &str, inner: VcsRunner) -> Run {
    let (runner, n) = counting(inner);
    let opts = VcsStepOptions {
        retention: RetentionOptions { runner, mode, lag_days: lag, now_ms: jsdate::parse_ms(now), ..Default::default() },
        previous,
        code: code.into(),
        ..Default::default()
    };
    let (file, reuse) = run_vcs_step_reusing(Path::new(snap), &opts).unwrap();
    Run { file, reuse: reuse.expect("この PC で照合した"), calls: n.calls.load(Ordering::SeqCst), reads: n.reads.load(Ordering::SeqCst) }
}

fn run(snap: &str, now: &str, lag: i64, previous: Option<Previous>, mode: EvalMode, code: &str) -> Run {
    run_with(snap, now, lag, previous, mode, code, real())
}

/// fixed・日数 1 で照合する
fn fixed(snap: &str, now: &str, previous: Option<Previous>) -> Run {
    run(snap, now, 1, previous, EvalMode::Fixed, "code1")
}

/// 結果と記録をファイルに書いて読み直す(atlas vcs と同じ読み方で、次の照合に渡す)
fn persist(dir: &str, r: &Run) -> Previous {
    let (f, k) = (join(dir, &["vcs-retention.json"]), join(dir, &[VCS_REUSE_FILE]));
    std::fs::write(&f, crate::json::to_js_string_pretty(&r.file).unwrap()).unwrap();
    std::fs::write(&k, crate::json::to_js_string_pretty(&r.reuse.record).unwrap()).unwrap();
    Previous { file: read_vcs_retention(Path::new(&f)).unwrap(), record: read_reuse_record(Path::new(&k)).unwrap() }
}

/// 結果の中身(照合した時刻 generatedAt を除く)
fn body(f: &VcsRetentionFile) -> String {
    crate::json::to_js_string(&json!({"summary": f.summary, "sessions": f.sessions})).unwrap()
}

fn session<'a>(f: &'a VcsRetentionFile, id: &str) -> &'a SessionRetention {
    f.sessions.iter().find(|s| s.session_id == id).unwrap()
}

fn json_of(s: &SessionRetention) -> String {
    crate::json::to_js_string(s).unwrap()
}

/// 使い回しの数・照合した数・ファイルを読んだ回数
fn counts(r: &Run) -> (usize, usize, usize) {
    (r.reuse.reused, r.reuse.measured, r.reads)
}

/// git のリポジトリ(base を at(9,0) に、AI の変更を取り込んだ版を at(20,0) にコミット)と、それを編集した 3 つのセッション、
/// 今は無い作業フォルダのセッション 1 つ
struct World {
    tmp: Tmp,
    repo: String,
    snap: String,
    head: String,
}

fn world() -> World {
    let mut tmp = Tmp::new();
    let repo = join(&tmp.dir(), &["repo"]);
    std::fs::create_dir_all(&repo).unwrap();
    git(&repo, &["init", "-q", "-b", "main"], &at(9, 0));
    for f in ["a.ts", "b.ts", "c.ts"] {
        write(&join(&repo, &[f]), &["base"]);
    }
    git(&repo, &["add", "-A"], &at(9, 0));
    git(&repo, &["commit", "-q", "-m", "base"], &at(9, 0));
    let head = git(&repo, &["rev-parse", "HEAD"], &at(9, 0));
    // 取り込んだ版: alpha は残り、beta は直され、gamma は残り、delta は無い
    write(&join(&repo, &["a.ts"]), &["base", "export const alpha = 1;", "export const beta = 22;"]);
    write(&join(&repo, &["b.ts"]), &["base", "export const gamma = 3;"]);
    write(&join(&repo, &["c.ts"]), &["base", "something else entirely"]);
    git(&repo, &["add", "-A"], &at(20, 0));
    git(&repo, &["commit", "-q", "-m", "work"], &at(20, 0));
    let snap = tmp.dir();
    let a = join(&repo, &["a.ts"]);
    let b = join(&repo, &["b.ts"]);
    let c = join(&repo, &["c.ts"]);
    write_session(&snap, "s1", &events(&repo, Some(&head), (10, 0), (10, 30), &[(&a, &["export const alpha = 1;", "export const beta = 2;"])]));
    write_session(&snap, "s2", &events(&repo, Some(&head), (11, 0), (11, 30), &[(&b, &["export const gamma = 3;"])]));
    write_session(&snap, "s3", &events(&repo, Some(&head), (12, 0), (12, 30), &[(&c, &["export const delta = 4;"])]));
    // 作業フォルダがこの PC に無い(後で置かれうるので、使い回さない)
    let gone = join(&tmp.dir(), &["gone"]);
    write_session(&snap, "s4", &events(&gone, None, (12, 0), (12, 30), &[(&join(&gone, &["x.ts"]), &["export const omega = 9;"])]));
    World { tmp, repo, snap, head }
}

const DAY: i64 = 24;

#[test]
fn reuses_settled_sessions_and_matches_full_run() {
    let mut w = world();
    let keep = w.tmp.dir();
    // 1 回目: 前の結果が無いので全部照合する
    let first = fixed(&w.snap, &at(5 * DAY, 0), None);
    assert_eq!((first.reuse.status, first.reuse.reused, first.reuse.measured), (PreviousStatus::Missing, 0, 4));
    assert!(first.reads > 0);
    let s1 = session(&first.file, "s1");
    assert_eq!((s1.outcome, s1.counts.kept, s1.counts.modified), (Outcome::Measured, 0, 1));
    assert_eq!(session(&first.file, "s3").counts.missing, 1);
    assert_eq!(session(&first.file, "s4").reason, Some(UnattributableReason::RepoNotFound));
    let prev = persist(&keep, &first);

    // 2 回目: 比べる日を過ぎた s1〜s3 は、版を探し直して同じなので使い回し、ファイルは読まない。作業フォルダの無い s4 だけ照合し直す
    let second = fixed(&w.snap, &at(6 * DAY, 0), Some(prev));
    assert_eq!(second.reuse.status, PreviousStatus::Used);
    assert_eq!(counts(&second), (3, 1, 0));
    // 版を探し直すのは、セッションごとに数回(ファイルを読むよりずっと少ない)
    assert!(second.calls < first.calls, "{} < {}", second.calls, first.calls);
    // 全部照合し直したときと同じ結果(使い回したセッションは、前の結果と 1 字も違わない)
    let full = fixed(&w.snap, &at(6 * DAY, 0), None);
    assert!(full.reads > 0);
    assert_eq!(body(&second.file), body(&full.file));
    for id in ["s1", "s2", "s3"] {
        assert_eq!(json_of(session(&second.file, id)), json_of(session(&first.file, id)));
    }
    // 送る側が添える atlas-vcs.json も、照合した日時(computedAt)のほかは同じ(送り直しが起きない)
    let sent = |f: &VcsRetentionFile, at: &str| crate::vcs_step::sender_vcs_json(session(f, "s1"), at, f.mode);
    assert_eq!(sent(&second.file, "T"), sent(&first.file, "T"));
    // 次の照合のための記録は、今回の結果の generatedAt と対になる
    assert_eq!(second.reuse.record.generated_at, second.file.generated_at);
    assert_eq!(second.reuse.record.sessions, first.reuse.record.sessions);

    // ふだんの使い方: 比べる日の後にコミットが増えても、比べる版(日時までの最後のコミット)は変わらないので使い回す
    write(&join(&w.repo, &["b.ts"]), &["base", "export const gamma = 3;", "later work"]);
    git(&w.repo, &["commit", "-q", "-am", "later"], &at(4 * DAY, 0));
    let prev = persist(&keep, &second);
    let after_commit = fixed(&w.snap, &at(7 * DAY, 0), Some(prev));
    assert_eq!(counts(&after_commit), (3, 1, 0));
    assert_eq!(body(&after_commit.file), body(&fixed(&w.snap, &at(7 * DAY, 0), None).file));

    // 後のセッション s5 が s1 と同じ行を足した: s1 の行の判定(後のセッションの分)が変わるので s1 は照合し直す。s2・s3 は使い回す
    let a = join(&w.repo, &["a.ts"]);
    write_session(&w.snap, "s5", &events(&w.repo, Some(&w.head), (13, 0), (13, 30), &[(&a, &["export const alpha = 1;"])]));
    let prev = persist(&keep, &after_commit);
    let third = fixed(&w.snap, &at(8 * DAY, 0), Some(prev));
    assert_eq!((third.reuse.reused, third.reuse.measured), (2, 3));
    let full = fixed(&w.snap, &at(8 * DAY, 0), None);
    assert_eq!(body(&third.file), body(&full.file));
    let s1 = session(&third.file, "s1");
    assert_eq!(s1.hunks[0].lines.unattributable, 1);
    assert_ne!(json_of(s1), json_of(session(&first.file, "s1")));
    // s5 の行も、前の s1 の行と重なるが、s5 は後なので自分の分(残る)として数える
    assert_eq!(session(&third.file, "s5").counts.kept, 1);

    // 照合し直したセッションは、次からは使い回せる(s5 と s1 も比べる日を過ぎている)
    let prev = persist(&keep, &third);
    let fourth = fixed(&w.snap, &at(9 * DAY, 0), Some(prev));
    assert_eq!(counts(&fourth), (4, 1, 0));
    assert_eq!(body(&fourth.file), body(&fixed(&w.snap, &at(9 * DAY, 0), None).file));

    // リポジトリを移した: 使い回さずに照合し直し、全部照合し直したときと同じく「作業フォルダがこの PC に無い」になる
    let prev = persist(&keep, &fourth);
    std::fs::rename(&w.repo, format!("{}-moved", w.repo)).unwrap();
    let fifth = fixed(&w.snap, &at(10 * DAY, 0), Some(prev));
    assert_eq!((fifth.reuse.reused, fifth.reuse.measured), (0, 5));
    let full = fixed(&w.snap, &at(10 * DAY, 0), None);
    assert_eq!(body(&fifth.file), body(&full.file));
    assert_eq!(session(&fifth.file, "s1").reason, Some(UnattributableReason::RepoNotFound));
}

#[test]
fn git_head_moves_are_rechecked() {
    // ブランチを記録していない(または消えた)セッションは、比べる版を HEAD の履歴で探す。checkout で HEAD が変わると、
    // 全部照合し直したときの比べる版と「取り込まれた変更が無い」の判定が変わるので、前の結果を固定しない
    let mut w = world();
    let keep = w.tmp.dir();
    let a = join(&w.repo, &["a.ts"]);
    // 記録したブランチ topic はリポジトリに無いので HEAD で探す
    let c = join(&w.repo, &["c.ts"]);
    write_session(&w.snap, "h1", &events_on(&w.repo, Some(&w.head), Some("topic"), (10, 0), (10, 30), &[(&c, &["something else entirely"])]));
    write_session(&w.snap, "h2", &events_on(&w.repo, Some(&w.head), None, (10, 40), (10, 50), &[(&a, &["export const beta = 22;"])]));
    let first = fixed(&w.snap, &at(5 * DAY, 0), None);
    for id in ["h1", "h2"] {
        assert_eq!(session(&first.file, id).outcome, Outcome::Measured, "{id}");
    }
    // HEAD を base のコミットから作ったブランチへ移す(比べる日までのコミットは base だけ = 開始時の基準と同じ)
    git(&w.repo, &["checkout", "-q", "-b", "other", &w.head], &at(9, 0));
    let second = fixed(&w.snap, &at(6 * DAY, 0), Some(persist(&keep, &first)));
    let full = fixed(&w.snap, &at(6 * DAY, 0), None);
    assert_eq!(body(&second.file), body(&full.file));
    for id in ["h1", "h2"] {
        assert_eq!(session(&second.file, id).reason, Some(UnattributableReason::NoCommits), "{id}");
    }
    // ブランチ main を記録した s1〜s3 は、main の履歴で探すので checkout では変わらず使い回す。h1・h2 と s4 は照合し直す
    assert_eq!((second.reuse.reused, second.reuse.measured), (3, 3));
    // HEAD を main に戻す: 「取り込まれた変更が無い」の前の結果を固定せず、照合し直して照合できる
    git(&w.repo, &["checkout", "-q", "main"], &at(9, 0));
    let third = fixed(&w.snap, &at(7 * DAY, 0), Some(persist(&keep, &second)));
    let full = fixed(&w.snap, &at(7 * DAY, 0), None);
    assert_eq!(body(&third.file), body(&full.file));
    assert_eq!((third.reuse.reused, third.reuse.measured), (3, 3));
    for id in ["h1", "h2"] {
        assert_eq!(session(&third.file, id).outcome, Outcome::Measured, "{id}");
    }
    // 記録したブランチが後から消えた(HEAD で探すことになった)ときも、版が変われば照合し直す
    git(&w.repo, &["branch", "-q", "topic", &w.head], &at(9, 0));
    let fourth = fixed(&w.snap, &at(8 * DAY, 0), Some(persist(&keep, &third)));
    assert_eq!(body(&fourth.file), body(&fixed(&w.snap, &at(8 * DAY, 0), None).file));
    assert_eq!(session(&fourth.file, "h1").reason, Some(UnattributableReason::NoCommits));
    assert_eq!((fourth.reuse.reused, fourth.reuse.measured), (4, 2));
    git(&w.repo, &["branch", "-q", "-D", "topic"], &at(9, 0));
    let fifth = fixed(&w.snap, &at(9 * DAY, 0), Some(persist(&keep, &fourth)));
    assert_eq!(body(&fifth.file), body(&fixed(&w.snap, &at(9 * DAY, 0), None).file));
    assert_eq!(session(&fifth.file, "h1").outcome, Outcome::Measured);
    assert_eq!((fifth.reuse.reused, fifth.reuse.measured), (4, 2));
}

#[test]
fn unresolved_session_revision_is_not_reused() {
    // ファイルが作業フォルダの外の別のリポジトリにあり、作業フォルダのリポジトリの比べる版を調べる呼び出しだけが失敗した。
    // まとまりには理由が付かず evaluated.rev が null のまま残るので、使い回さずに照合し直す
    let mut tmp = Tmp::new();
    let base = tmp.dir();
    let srepo = join(&base, &["srepo"]);
    let orepo = join(&base, &["orepo"]);
    for r in [&srepo, &orepo] {
        std::fs::create_dir_all(r).unwrap();
        git(r, &["init", "-q", "-b", "main"], &at(9, 0));
        write(&join(r, &["a.ts"]), &["base"]);
        git(r, &["add", "-A"], &at(9, 0));
        git(r, &["commit", "-q", "-m", "base"], &at(9, 0));
    }
    write(&join(&srepo, &["a.ts"]), &["base", "unrelated"]);
    git(&srepo, &["commit", "-q", "-am", "s work"], &at(20, 0));
    let f = join(&orepo, &["a.ts"]);
    write(&f, &["base", "export const outside = 1;"]);
    git(&orepo, &["commit", "-q", "-am", "o work"], &at(20, 0));
    let snap = tmp.dir();
    write_session(&snap, "o1", &events_on(&srepo, None, None, (10, 0), (10, 30), &[(&f, &["export const outside = 1;"])]));
    let failing: VcsRunner = Arc::new(|cmd, args: &[String], cwd: &str| {
        if args.iter().any(|a| a == "rev-list") && args.iter().any(|a| a.contains("srepo")) {
            return RunResult { code: 1, stdout: String::new(), stderr: "fatal: unexpected failure".into() };
        }
        default_run(cmd, args, cwd)
    });
    let keep = tmp.dir();
    let first = run_with(&snap, &at(5 * DAY, 0), 1, None, EvalMode::Fixed, "code1", failing);
    let o1 = session(&first.file, "o1");
    assert_eq!((o1.outcome, o1.vcs, o1.evaluated.as_ref().and_then(|e| e.rev.clone())), (Outcome::Measured, Some(VcsKind::Git), None));
    let second = fixed(&snap, &at(6 * DAY, 0), Some(persist(&keep, &first)));
    assert_eq!((second.reuse.reused, second.reuse.measured), (0, 1));
    assert!(session(&second.file, "o1").evaluated.as_ref().unwrap().rev.is_some());
    assert_eq!(body(&second.file), body(&fixed(&snap, &at(6 * DAY, 0), None).file));
    // 版が決まった結果は、次から使い回す
    let third = fixed(&snap, &at(7 * DAY, 0), Some(persist(&keep, &second)));
    assert_eq!(counts(&third), (1, 0, 0));
}

#[test]
fn svn_and_p4_reuse_follows_workspace_mapping() {
    // svn の版の番号・p4 の変更の番号は日時から決まり変わらないので探し直さず(サーバーに問い合わせない)、ファイルも読まない。
    // 作業コピーの対応づけ(svn switch・p4 のクライアントの view)が変わったら照合し直す
    for kind in [VcsKind::Svn, VcsKind::P4] {
        let mut tmp = Tmp::new();
        let root = tmp.dir();
        let f = join(&root, &["src", "a.c"]);
        write(&f, &["int base = 0;", "int kept = 1;"]);
        let ws = Arc::new(Mutex::new("trunk".to_string()));
        let make = |ws: &Arc<Mutex<String>>| {
            fake_vcs_ws(kind, &root, vec![rev(7, at(8, 0), &[("src/a.c", &["int base = 0;"])]), rev(9, at(12, 0), &[("src/a.c", &["int base = 0;", "int kept = 1;"])])], 0, ws.clone()).0
        };
        let snap = tmp.dir();
        write_session(&snap, "v1", &events_on(&root, None, None, (10, 0), (11, 0), &[(&f, &["int kept = 1;"])]));
        let keep = tmp.dir();
        let first = run_with(&snap, &at(5 * DAY, 0), 1, None, EvalMode::Fixed, "code1", make(&ws));
        assert_eq!(session(&first.file, "v1").outcome, Outcome::Measured, "{kind:?}");
        assert_eq!(first.reuse.record.pins.len(), 1, "{kind:?}");
        // 印はハッシュだけ(URL や対応づけを残さない)
        assert!(!crate::json::to_js_string(&first.reuse.record).unwrap().contains("trunk"));
        let second = run_with(&snap, &at(6 * DAY, 0), 1, Some(persist(&keep, &first)), EvalMode::Fixed, "code1", make(&ws));
        assert_eq!(counts(&second), (1, 0, 0), "{kind:?}");
        // 版を探す呼び出し(svn info -r・p4 changes)もしない(呼ぶのは作業コピーを探すものと、対応づけの印だけ)
        assert!(second.calls < first.calls, "{kind:?} {} < {}", second.calls, first.calls);
        assert_eq!(body(&second.file), body(&first.file));
        *ws.lock().unwrap() = "branches/x".into();
        let third = run_with(&snap, &at(7 * DAY, 0), 1, Some(persist(&keep, &second)), EvalMode::Fixed, "code1", make(&ws));
        assert_eq!((third.reuse.reused, third.reuse.measured), (0, 1), "{kind:?}");
        assert!(third.reads > 0);
        let fourth = run_with(&snap, &at(8 * DAY, 0), 1, Some(persist(&keep, &third)), EvalMode::Fixed, "code1", make(&ws));
        assert_eq!(counts(&fourth), (1, 0, 0), "{kind:?}");
    }
}

#[test]
fn conditions_and_pairing_disable_reuse() {
    let mut w = world();
    let keep = w.tmp.dir();
    let first = fixed(&w.snap, &at(5 * DAY, 0), None);
    let prev = persist(&keep, &first);
    // 日数が違う・atlas の版が違う: 全部照合する
    let r = run(&w.snap, &at(6 * DAY, 0), 2, Some(prev.clone()), EvalMode::Fixed, "code1");
    assert_eq!((r.reuse.status, r.reuse.reused, r.reuse.measured), (PreviousStatus::ConditionsChanged, 0, 4));
    let r = run(&w.snap, &at(6 * DAY, 0), 1, Some(prev.clone()), EvalMode::Fixed, "code2");
    assert_eq!((r.reuse.status, r.reuse.reused), (PreviousStatus::ConditionsChanged, 0));
    // worktree と committed は後から変わるので使い回さない(fixed の前の結果があっても)
    for mode in [EvalMode::Worktree, EvalMode::Committed] {
        let r = run(&w.snap, &at(6 * DAY, 0), 1, Some(prev.clone()), mode, "code1");
        assert_eq!((r.reuse.status, r.reuse.reused, r.reuse.measured), (PreviousStatus::NotFixed, 0, 4));
    }
    // 結果と記録が対になっていない(片方だけ書き直された)
    let mut unpaired = prev.clone();
    unpaired.record.generated_at = at(1, 0);
    let r = fixed(&w.snap, &at(6 * DAY, 0), Some(unpaired));
    assert_eq!((r.reuse.status, r.reuse.reused), (PreviousStatus::Missing, 0));
    // 前の worktree の結果は、条件の違い(見方)として使わない
    let wt = run(&w.snap, &at(5 * DAY, 0), 1, None, EvalMode::Worktree, "code1");
    let prev_wt = persist(&keep, &wt);
    let r = fixed(&w.snap, &at(6 * DAY, 0), Some(prev_wt));
    assert_eq!((r.reuse.status, r.reuse.reused), (PreviousStatus::ConditionsChanged, 0));
    // セッションの中身が変わった(編集が増えた)ものは照合し直す
    let prev = persist(&keep, &first);
    let b = join(&w.repo, &["b.ts"]);
    write_session(&w.snap, "s2", &events(&w.repo, Some(&w.head), (11, 0), (11, 30), &[(&b, &["export const gamma = 3;", "export const extra = 5;"])]));
    let r = fixed(&w.snap, &at(6 * DAY, 0), Some(prev));
    assert_eq!((r.reuse.reused, r.reuse.measured), (2, 2));
    let full = fixed(&w.snap, &at(6 * DAY, 0), None);
    assert_eq!(body(&r.file), body(&full.file));
}

#[test]
fn too_recent_and_margin() {
    let mut w = world();
    let keep = w.tmp.dir();
    // 比べる日(終わり + 7 日)の前: 決まった日数がまだ経っていないので、次も照合し直す
    let first = run(&w.snap, &at(3 * DAY, 0), 7, None, EvalMode::Fixed, "code1");
    assert_eq!(session(&first.file, "s1").reason, Some(UnattributableReason::TooRecent));
    let second = run(&w.snap, &at(4 * DAY, 0), 7, Some(persist(&keep, &first)), EvalMode::Fixed, "code1");
    assert_eq!((second.reuse.reused, second.reuse.measured), (0, 4));
    // 比べる日の直後(s1〜s3 の比べる日は 7 日後の 10:30〜12:30)に照合した結果は、余裕(1 日)が経つまで使い回さない
    let third = run(&w.snap, &at(7 * DAY + 13, 0), 7, Some(persist(&keep, &second)), EvalMode::Fixed, "code1");
    assert_eq!((third.reuse.reused, third.reuse.measured), (0, 4));
    assert_eq!(session(&third.file, "s1").outcome, Outcome::Measured);
    let fourth = run(&w.snap, &at(9 * DAY, 0), 7, Some(persist(&keep, &third)), EvalMode::Fixed, "code1");
    assert_eq!((fourth.reuse.reused, fourth.reuse.measured), (0, 4));
    // 余裕の後に照合した結果は、次から使い回す
    let fifth = run(&w.snap, &at(10 * DAY, 0), 7, Some(persist(&keep, &fourth)), EvalMode::Fixed, "code1");
    assert_eq!(counts(&fifth), (3, 1, 0));
    assert_eq!(body(&fifth.file), body(&fourth.file));
}

#[test]
fn concurrent_sessions_reuse_together() {
    // 時間の重なる 2 つのセッションが同じ行を足した(どちらも照合不可・重なり)。重なりの判定が変わらなければ使い回す
    let mut w = world();
    let keep = w.tmp.dir();
    let a = join(&w.repo, &["a.ts"]);
    write_session(&w.snap, "s6", &events(&w.repo, Some(&w.head), (10, 10), (10, 40), &[(&a, &["export const alpha = 1;"])]));
    let first = fixed(&w.snap, &at(5 * DAY, 0), None);
    assert_eq!(session(&first.file, "s6").reason, Some(UnattributableReason::ConcurrentSession));
    let second = fixed(&w.snap, &at(6 * DAY, 0), Some(persist(&keep, &first)));
    assert_eq!(counts(&second), (4, 1, 0));
    let full = fixed(&w.snap, &at(6 * DAY, 0), None);
    assert_eq!(body(&second.file), body(&full.file));
    // 重なっていた s6 が消えた: s1 は重なりの判定が変わるので照合し直す
    std::fs::remove_dir_all(join(&w.snap, &["session-state", "s6"])).unwrap();
    let third = fixed(&w.snap, &at(7 * DAY, 0), Some(persist(&keep, &second)));
    assert_eq!((third.reuse.reused, third.reuse.measured), (2, 2));
    let full = fixed(&w.snap, &at(7 * DAY, 0), None);
    assert_eq!(body(&third.file), body(&full.file));
    assert_eq!(session(&third.file, "s1").counts.modified, 1);
}

#[test]
fn settled_reasons() {
    let settled: Vec<&str> = UNATTRIBUTABLE_REASONS.iter().filter(|r| r.is_settled()).map(|r| r.as_str()).collect();
    assert_eq!(settled, ["concurrent_session", "later_session", "no_commits"]);
}

#[test]
fn record_without_previous_files() {
    // 記録が無い・版が違う・壊れているときは読まない(全部照合する)
    let mut tmp = Tmp::new();
    let d = tmp.dir();
    let p = join(&d, &[VCS_REUSE_FILE]);
    assert!(read_reuse_record(Path::new(&p)).is_none());
    std::fs::write(&p, r#"{"version":1,"conditions":"x","generatedAt":"y","sessions":{}}"#).unwrap();
    assert!(read_reuse_record(Path::new(&p)).is_none());
    std::fs::write(&p, "{").unwrap();
    assert!(read_reuse_record(Path::new(&p)).is_none());
    std::fs::write(&p, format!(r#"{{"version":{REUSE_VERSION},"conditions":"x","generatedAt":"y","sessions":{{"a":"k"}}}}"#)).unwrap();
    let r = read_reuse_record(Path::new(&p)).unwrap();
    assert_eq!((r.sessions.get("a").map(String::as_str), r.pins.len()), (Some("k"), 0));
}
