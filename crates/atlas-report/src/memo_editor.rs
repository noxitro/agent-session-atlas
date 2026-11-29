//! 詳細ページのメモの編集(packages/report/src/memo-editor.ts の移植)。atlas serve のときだけ GET /api/memo-editor.js で配る。
//! 静的ページには埋め込まない。中身は assets/memo-editor.js(ここが元。TS の元はもう無い)。

pub const MEMO_EDITOR_JS: &str = include_str!("../assets/memo-editor.js");

#[cfg(test)]
mod tests {
    use super::*;

    /// 編集の script が足すメモの本文の CSS は、静的ページに埋め込む memo.css と同じ規則(メモの無いページで書いたメモも同じ見た目にする)
    #[test]
    fn memo_body_css_matches_memo_css() {
        for line in crate::memo_render::MEMO_CSS.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("/*")) {
            assert!(MEMO_EDITOR_JS.contains(&format!("\\n{line}\\n")), "memo-editor.js に memo.css の規則がありません: {line}");
        }
    }

    /// 編集の script が書き直す更新日時は、静的に描いた節(format.rs の date_time: ローカル時刻の YYYY-MM-DD HH:mm)と同じ形。
    /// script の組み立て方と、Rust の描き方の両方を確かめる(toLocaleString の「2026/11/29 12:20:39」に戻さない)
    #[test]
    fn memo_stamp_matches_static_format() {
        assert!(MEMO_EDITOR_JS.contains("'更新 '+t.getFullYear()+'-'+p(t.getMonth()+1)+'-'+p(t.getDate())+' '+p(t.getHours())+':'+p(t.getMinutes())"));
        assert!(!MEMO_EDITOR_JS.contains("toLocaleString"));
        let s = crate::format::date_time_n(Some("2026-11-29T03:20:39.000Z"));
        assert!(regex::Regex::new(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$").unwrap().is_match(&s), "{s}");
    }
}
