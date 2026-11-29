//! 判定の返答の取り込み(工数と依頼ごとの採用を 1 回で)。チャットの返答 1 つ・結果のファイル 1 つ・結果のフォルダ(results/)のどれでも受ける。
//! - 返答の形: { judge, sessions: [工数の項目], turns: [依頼ごとの項目] }(judge_bundle.rs の reply_json_schema)。
//!   前の版の束への返答({ items: [...] }・項目の並び・項目 1 つ。工数だけ、または依頼ごとだけ)も読む(項目に turn があれば依頼ごと、無ければ工数)。
//! - 形が合わない項目が 1 件でもあると、どちらのファイルにも何も書かない(何件目のどのセッション・依頼の、どの欄が違うかを並べる)。
//! - 書くのは今までどおり judgments.json と turn-judgments.json。どちらもファイルのロックの中で読み直し、工数はセッションごと、
//!   依頼ごとはセッションと依頼番号ごとに混ぜる(両方に書くときは judgments.json → turn-judgments.json の順にロックを取る)。
//! - 版(rubricVersion)と基準(basis)は返答からは取らず、束の manifest.json のそのセッションの値を付ける。付けるのは、今の束のパケットに
//!   照らした項目だけ: 結果のファイル(results/<パケットの名前>.json)はそのパケットの範囲(セッション・工数を返すか・判定する依頼)だけを受け、
//!   今の形の返答({ sessions, turns })は束のどれかのパケットの範囲に当たる項目だけを受ける(範囲外は形の誤りとして挙げ、何も取り込まない)。
//!   前の形の返答(items・項目の並び・項目 1 つ)は範囲を確かめず、版と基準を付けない(版の記録なし)。

use crate::judge_bundle::{JudgeManifest, ManifestPacket};
use crate::judgments_io::{broken_judgments, read_judgments, write_judgments};
use crate::schema::{empty_judgments, item_problems, json_candidates, merge_judgments, validate_judgment_item, wiki_pages_note, FileJudge, JudgeMeta, JudgmentItem, JudgmentValidationError};
use crate::turn_schema::{empty_turn_judgments, merge_turn_judgments, read_turn_judgments, turn_item_problems, write_turn_judgments, TurnJudge, TurnJudgment};
use anyhow::{bail, Result};
use atlas_core::jsdate;
use indexmap::IndexMap;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

/// 取り込む返答 1 つ(label はエラーで指す名前。None は「貼り付けた返答」)
#[derive(Debug, Clone, PartialEq)]
pub struct ReplySource {
    pub label: Option<String>,
    pub text: String,
}

pub struct ReplyImportOptions<'a> {
    pub judgments: &'a Path,
    pub turn_judgments: &'a Path,
    /// 依頼ごとの項目の工程名として認めるもの
    pub phases: &'a [String],
    /// 版と基準を付ける束(無ければ付けない)
    pub manifest: Option<&'a JudgeManifest>,
    pub known_ids: Option<&'a HashSet<String>>,
    /// セッション ID → 依頼ごとの記録がある依頼の数(範囲外の依頼番号を知らせる)
    pub turns_by_session: Option<&'a HashMap<String, usize>>,
    pub now: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct ReplyImportResult {
    /// 工数: 取り込んだ数・既存を上書きした数・返答の中の重複・取り込んだ後の全体の数
    pub sessions: usize,
    pub sessions_overwritten: usize,
    pub duplicates: usize,
    pub sessions_total: usize,
    /// 依頼ごと: 取り込んだ数・既存を上書きした数・取り込んだ後の全体の数
    pub turns: usize,
    pub turns_overwritten: usize,
    pub turns_total: usize,
    /// 集計に無いセッション(工数)・依頼
    pub unknown_ids: Vec<String>,
    pub unknown_turns: Vec<String>,
    /// 束に無いセッションの項目の数(版と基準を付けずに取り込んだ)
    pub unversioned: usize,
    /// llm-wiki のページごとの判定の一部を捨てた、などの知らせ
    pub notes: Vec<String>,
}

impl ReplyImportResult {
    pub fn imported(&self) -> usize {
        self.sessions + self.turns
    }
    pub fn overwritten(&self) -> usize {
        self.sessions_overwritten + self.turns_overwritten
    }
}

/// `{ ...it }`(配列は添字をキーにしたオブジェクトになる)。judgments_io と同じ
fn spread(it: &Value) -> Value {
    match it {
        Value::Array(a) => Value::Object(a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect()),
        other => other.clone(),
    }
}

/// 依頼ごとの項目か(turn の欄がある)
fn is_turn(v: &Value) -> bool {
    v.get("turn").is_some()
}

/// 候補の JSON から項目を集める(並びは sessions → turns → items、項目の並び・項目 1 つ)。
/// 2 つ目は今の形の返答({ sessions, turns })の項目か(前の形の items・項目の並び・項目 1 つは false)
fn collect(c: &Value, out: &mut Vec<(Value, bool)>) {
    match c {
        Value::Array(a) => out.extend(a.iter().map(|x| (x.clone(), false))),
        Value::Object(o) if ["sessions", "turns", "items"].iter().any(|k| o.get(*k).is_some_and(Value::is_array)) => {
            let new_form = ["sessions", "turns"].iter().any(|k| o.get(*k).is_some_and(Value::is_array));
            for k in ["sessions", "turns", "items"] {
                if let Some(Value::Array(a)) = o.get(k) {
                    out.extend(a.iter().map(|x| (x.clone(), new_form)));
                }
            }
        }
        Value::Object(_) => out.push((c.clone(), false)),
        _ => {}
    }
}

/// 結果のファイルの名前(results/<パケットの名前>.json)から、今の束のパケットを引く(名前が当たらなければ None)
fn packet_of<'a>(m: Option<&'a JudgeManifest>, label: Option<&str>) -> Option<&'a ManifestPacket> {
    let base = label?.rsplit(['/', '\\']).next()?;
    let stem = base.strip_suffix(".json").or_else(|| base.strip_suffix(".JSON"))?;
    m?.packets.iter().find(|p| p.name == stem)
}

/// 依頼番号の並びの表記(「1〜8」「3・5」)
fn turns_text(t: &[i64]) -> String {
    if t.is_empty() {
        return "なし".into();
    }
    if t.windows(2).all(|w| w[1] == w[0] + 1) && t.len() > 1 {
        return format!("{}〜{}", t[0], t[t.len() - 1]);
    }
    t.iter().map(i64::to_string).collect::<Vec<_>>().join("・")
}

/// 今の束のパケットの範囲に当たるかを確かめる(当たらなければ問題の文)。packet は結果のファイルの名前で決まったパケット
/// (そのパケットの範囲だけを受ける)。無ければ、今の形の返答の項目を、束のどれかのパケットの範囲と照らす
fn range_problem(m: &JudgeManifest, packet: Option<&ManifestPacket>, item: &Value, head: &str) -> Option<String> {
    let sid = item.get("sessionId").and_then(Value::as_str).map(atlas_core::js::trim)?;
    let turn = item.get("turn").and_then(Value::as_f64).filter(|t| t.fract() == 0.0).map(|t| t as i64);
    match (packet, is_turn(item)) {
        (Some(p), false) if !p.effort => Some(format!("{head}は工数の項目ですが、パケット {} は工数を判定しないパケットです(sessions は空の配列 [] にします)", p.name)),
        (Some(p), _) if p.session_id != sid => Some(format!("{head}のセッション ID が、パケット {} のセッション({})と違います", p.name, p.session_id)),
        (Some(p), true) if !turn.is_some_and(|t| p.turns.contains(&t)) => Some(format!("{head}は、パケット {} で判定する依頼ではありません(判定する依頼: {})", p.name, turns_text(&p.turns))),
        (Some(_), _) => None,
        (None, false) if !m.packets.iter().any(|p| p.effort && p.session_id == sid) => Some(format!("{head}の工数は、今の束のどのパケットでも判定させていません")),
        (None, true) if !m.packets.iter().any(|p| p.session_id == sid && turn.is_some_and(|t| p.turns.contains(&t))) => Some(format!("{head}は、今の束のどのパケットでも判定させていない依頼です")),
        (None, _) => None,
    }
}

/// 結果のフォルダ(results/)か束のフォルダを読む。束のフォルダなら results/ の *.json を、そうでなければフォルダの中の *.json を読む。
/// 束の manifest.json(束のフォルダ、または results/ の 1 つ上)があれば、その束の場所も返す(版と基準はその束の値を付ける)
pub fn read_result_folder(dir: &Path) -> Result<(Vec<ReplySource>, Option<PathBuf>)> {
    // 束のフォルダで、結果のフォルダがまだ無い(manifest.json などを返答として読まない)
    if dir.join("manifest.json").exists() && !dir.join(crate::judge_bundle::RESULTS_DIR).is_dir() {
        bail!(
            "結果のファイルがまだありません({} がありません)。エージェントが結果を書いた results フォルダか、それを含む束のフォルダを指してください",
            dir.join(crate::judge_bundle::RESULTS_DIR).display()
        );
    }
    let (files_dir, bundle) = if dir.join(crate::judge_bundle::RESULTS_DIR).is_dir() && dir.join("manifest.json").exists() {
        (dir.join(crate::judge_bundle::RESULTS_DIR), Some(dir.to_path_buf()))
    } else {
        let up = dir.parent().filter(|p| p.join("manifest.json").exists()).map(Path::to_path_buf);
        (dir.to_path_buf(), up)
    };
    let mut names: Vec<PathBuf> = std::fs::read_dir(&files_dir)?.filter_map(|e| e.ok().map(|e| e.path())).filter(|p| p.is_file() && p.extension().is_some_and(|x| x.eq_ignore_ascii_case("json"))).collect();
    names.sort();
    if names.is_empty() {
        bail!("{} に結果のファイル(*.json)がありません", files_dir.display());
    }
    let mut out = Vec::new();
    for p in names {
        let label = match &bundle {
            Some(b) => p.strip_prefix(b).map(|r| r.to_string_lossy().replace('\\', "/")).unwrap_or_else(|_| p.display().to_string()),
            None => p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        };
        out.push(ReplySource { label: Some(label), text: crate::read_text(&p)? });
    }
    Ok((out, bundle))
}

/// 返答(いくつでも)を検証し、工数を judgments.json に、依頼ごとを turn-judgments.json に取り込む
pub fn import_replies(sources: &[ReplySource], o: ReplyImportOptions<'_>) -> Result<ReplyImportResult> {
    let multi = sources.len() > 1;
    let mut model: Option<String> = None;
    let mut ran_at: Option<String> = None;
    let mut problems: Vec<String> = Vec::new();
    // 2 つ目は、版と基準を付けるか(今の束のパケットの範囲で確かめた項目だけ。前の形の返答には付けない)
    let mut effort_raw: Vec<(Value, bool)> = Vec::new();
    let mut turn_raw: Vec<(Value, bool)> = Vec::new();
    let mut empty_sources: Vec<String> = Vec::new();
    for src in sources {
        let label = src.label.clone().unwrap_or_else(|| "貼り付けた返答".into());
        let text = src.text.strip_prefix('\u{feff}').unwrap_or(&src.text);
        let cands = json_candidates(text);
        if cands.is_empty() && !multi {
            bail!("{label} から JSON を取り出せません(JSON ファイルか、```json のコードブロックを含む Markdown を指定してください)");
        }
        if cands.is_empty() {
            problems.push(format!("{label} から JSON を取り出せません(JSON のファイルか、```json のコードブロックを含む返答を指定してください)"));
            continue;
        }
        for c in &cands {
            let Some(j) = c.as_object().and_then(|c| c.get("judge")).and_then(Value::as_object) else { continue };
            if model.is_none()
                && let Some(m) = j.get("model").and_then(Value::as_str).filter(|m| !m.is_empty())
            {
                model = Some(m.to_string());
            }
            if ran_at.is_none()
                && let Some(r) = j.get("ranAt").and_then(Value::as_str).filter(|r| jsdate::parse_ms(r).is_some())
            {
                ran_at = Some(r.to_string());
            }
        }
        let mut items: Vec<(Value, bool)> = Vec::new();
        for c in &cands {
            collect(c, &mut items);
        }
        // 結果のファイル(results/<パケットの名前>.json)は、そのパケットの範囲だけを受ける
        let packet = packet_of(o.manifest, src.label.as_deref());
        if items.is_empty() {
            empty_sources.push(label.clone());
            continue;
        }
        let pre = if multi { format!("{label}: ") } else { String::new() };
        for (i, (it, new_form)) in items.iter().enumerate() {
            let sid = it.get("sessionId").and_then(Value::as_str).filter(|s| !s.is_empty() && it.is_object());
            // 版と基準を付けるのは、今の束のパケットに照らした項目だけ(パケットの名前の結果のファイルか、今の形の返答)
            let versioned = o.manifest.is_some() && (packet.is_some() || *new_form);
            let check_range = |head: &str, problems: &mut Vec<String>| {
                if let (true, Some(m)) = (versioned, o.manifest)
                    && let Some(p) = range_problem(m, packet, it, head)
                {
                    problems.push(p);
                }
            };
            if is_turn(it) && it.is_object() {
                let t = it.get("turn").filter(|t| t.is_number());
                let head = format!("{pre}{} 件目{}", i + 1, sid.map(|s| format!("(セッション {s}{})", t.map(|t| format!(" の依頼 {}", atlas_core::js::to_js_string(t))).unwrap_or_default())).unwrap_or_default());
                problems.extend(turn_item_problems(it, &head, Some(o.phases)));
                check_range(&head, &mut problems);
                turn_raw.push((it.clone(), versioned));
            } else {
                let mut x = spread(it);
                if let Some(m) = x.as_object_mut() {
                    m.shift_remove("judge");
                }
                let head = format!("{pre}{} 件目{}", i + 1, sid.map(|id| format!("(セッション {id})")).unwrap_or_default());
                for p in item_problems(&x, &head) {
                    problems.push(p.replacen(&format!("{head}."), &format!("{head}の "), 1).replacen(&format!("{head} が"), &format!("{head}が"), 1));
                }
                if x.is_object() {
                    check_range(&head, &mut problems);
                }
                effort_raw.push((x, versioned));
            }
        }
    }
    let what = if multi { format!("{} 個の返答", sources.len()) } else { sources.first().and_then(|s| s.label.clone()).unwrap_or_else(|| "貼り付けた返答".into()) };
    if !problems.is_empty() {
        return Err(JudgmentValidationError::with_prefix(problems, &format!("{what} の判定が形式に合いません(何も取り込んでいません)")).into());
    }
    if effort_raw.is_empty() && turn_raw.is_empty() {
        bail!("{what} に判定の項目(sessions・turns・items)がありません");
    }
    let now = o.now.clone().unwrap_or_else(jsdate::now_iso);
    let ran_at = ran_at.unwrap_or_else(|| now.clone());
    let mark = |id: &str| o.manifest.and_then(|m| m.session(id).map(|s| (m.rubric_version, s.basis.clone())));
    let mut r = ReplyImportResult::default();
    let mut unversioned: HashSet<String> = HashSet::new();

    let mut by: IndexMap<String, JudgmentItem> = IndexMap::new();
    for (x, versioned) in &effort_raw {
        let mut v = validate_judgment_item(x, "item")?;
        if let Some(n) = wiki_pages_note(x) {
            r.notes.push(format!("セッション {}: {n}", v.session_id));
        }
        if by.contains_key(&v.session_id) {
            r.duplicates += 1;
        }
        v.judge = Some(JudgeMeta { backend: "external".into(), model: model.clone(), ran_at: ran_at.clone() });
        let m = mark(&v.session_id).filter(|_| *versioned);
        if m.is_none() {
            unversioned.insert(format!("s:{}", v.session_id));
        }
        v.rubric_version = m.as_ref().map(|m| m.0);
        v.basis = m.map(|m| m.1);
        by.insert(v.session_id.clone(), v);
    }
    let effort: Vec<JudgmentItem> = by.into_values().collect();
    let tj = TurnJudge { backend: "external".into(), model: model.clone(), ran_at: ran_at.clone() };
    let mut tby: IndexMap<String, TurnJudgment> = IndexMap::new();
    for (it, versioned) in &turn_raw {
        let mut t = crate::turn_schema::normalize_reply_item(it);
        t.judge = Some(tj.clone());
        let m = mark(&t.session_id).filter(|_| *versioned);
        if m.is_none() {
            unversioned.insert(format!("t:{}#{}", t.session_id, t.turn));
        }
        t.rubric_version = m.as_ref().map(|m| m.0);
        t.basis = m.map(|m| m.1);
        tby.insert(format!("{}#{}", t.session_id, t.turn), t);
    }
    let turns: Vec<TurnJudgment> = tby.into_values().collect();
    r.unversioned = unversioned.len();

    let write_effort = || -> Result<(usize, usize)> {
        let base = read_judgments(o.judgments).map_err(|e| broken_judgments(o.judgments, e))?.unwrap_or_else(|| empty_judgments("external", model.as_deref(), &now));
        let existing: HashSet<&str> = base.items.iter().map(|i| i.session_id.as_str()).collect();
        let over = effort.iter().filter(|i| existing.contains(i.session_id.as_str())).count();
        let merged = merge_judgments(&base, &effort, FileJudge { backend: "external".into(), model: model.clone(), ran_at: now.clone(), usage: None });
        write_judgments(o.judgments, &merged)?;
        Ok((over, merged.items.len()))
    };
    let write_turns = || -> Result<(usize, usize)> {
        let base = read_turn_judgments(o.turn_judgments).map_err(|e| broken_judgments(o.turn_judgments, e))?.unwrap_or_else(|| empty_turn_judgments(o.phases, "external", model.as_deref(), &now));
        let existing: HashSet<String> = base.items.iter().map(|i| format!("{}#{}", i.session_id, i.turn)).collect();
        let over = turns.iter().filter(|i| existing.contains(&format!("{}#{}", i.session_id, i.turn))).count();
        let merged = merge_turn_judgments(&base, &turns, o.phases, tj.clone());
        write_turn_judgments(o.turn_judgments, &merged)?;
        Ok((over, merged.items.len()))
    };
    use atlas_report::tasks::with_file_lock as lock;
    let ((eo, et), (to, tt)) = match (effort.is_empty(), turns.is_empty()) {
        (false, true) => (lock(o.judgments, write_effort)?, (0, 0)),
        (true, false) => ((0, 0), lock(o.turn_judgments, write_turns)?),
        _ => lock(o.judgments, || {
            lock(o.turn_judgments, || {
                // 書く前に、もう一方のファイルも読めるか確かめる(片方だけ書いて止まらないように)
                read_judgments(o.judgments).map_err(|e| broken_judgments(o.judgments, e))?;
                read_turn_judgments(o.turn_judgments).map_err(|e| broken_judgments(o.turn_judgments, e))?;
                let e = write_effort()?;
                Ok((e, write_turns()?))
            })
        })?,
    };
    r.sessions = effort.len();
    r.sessions_overwritten = eo;
    r.sessions_total = et;
    r.turns = turns.len();
    r.turns_overwritten = to;
    r.turns_total = tt;
    if let Some(k) = o.known_ids {
        r.unknown_ids = effort.iter().map(|i| i.session_id.clone()).filter(|id| !k.contains(id)).collect();
    }
    if let Some(m) = o.turns_by_session {
        r.unknown_turns = turns.iter().filter(|i| i.turn > *m.get(&i.session_id).unwrap_or(&0) as i64).map(|i| format!("{} の依頼 {}", i.session_id, i.turn)).collect();
    }
    for l in empty_sources {
        r.notes.push(format!("{l} には判定の項目がありませんでした"));
    }
    Ok(r)
}

/// 取り込みの結果のログの行(judge import・画面・M365 Copilot の自動操作で同じ文)。cmd は行の先頭の名前
pub fn import_lines(cmd: &str, r: &ReplyImportResult, judgments: &Path, turn_judgments: &Path) -> Vec<String> {
    let mut out = vec![format!(
        "{cmd}: 工数 {} 件・依頼 {} 件を取り込みました(既存の上書き 工数 {} 件・依頼 {} 件、取り込み元の重複 {} 件)→ {}(計 {} 件)・{}(計 {} 件)",
        r.sessions,
        r.turns,
        r.sessions_overwritten,
        r.turns_overwritten,
        r.duplicates,
        judgments.display(),
        r.sessions_total,
        turn_judgments.display(),
        r.turns_total
    )];
    let five = |v: &[String]| format!("{}{}", v.iter().take(5).cloned().collect::<Vec<_>>().join(", "), if v.len() > 5 { " …" } else { "" });
    if !r.unknown_ids.is_empty() {
        out.push(format!("{cmd}: 注意 sessions.json に無いセッション ID が {} 件あります(レポートには出ません): {}", r.unknown_ids.len(), five(&r.unknown_ids)));
    }
    if !r.unknown_turns.is_empty() {
        out.push(format!("{cmd}: 注意 集計に無い依頼が {} 件あります(レポートには出ません): {}", r.unknown_turns.len(), five(&r.unknown_turns)));
    }
    if r.unversioned > 0 {
        out.push(format!("{cmd}: 注意 前の形の返答(または今の束が無いときの返答)の判定 {} 件は、判定の版と基準を付けずに取り込みました(「版の記録なし」として数え、自動では判定し直しません)", r.unversioned));
    }
    for n in &r.notes {
        out.push(format!("{cmd}: 注意 {n}"));
    }
    out
}
