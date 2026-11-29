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
}
