//! 静的ページ(詳細・用語・改善点・指示文・失敗の台帳・記録の表示)の小さな印。字の記号(→ ↗ × ✓ ▶)の代わりに使う。
//! 形と書き方は atlas.html の packages/report/src/app/components/Icon.svelte と同じ(線 1.5・currentColor・1em)。
//! 大きさと揃え方は base.css の svg.icon が持つ。読み上げには出さない(aria-hidden)。意味は横の言葉か、読み上げ用の文(.sr-only)で伝える。
//! xmlns は書かない(HTML の中の svg は名前空間を付けなくても描ける。静的ページに http:// の字を入れないため)。

/// viewBox 12 の線の印の共通の頭(Icon.svelte の既定の形)
macro_rules! icon12 {
    ($body:literal) => {
        concat!(
            "<svg class=\"icon\" width=\"1em\" height=\"1em\" viewBox=\"0 0 12 12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\">",
            $body,
            "</svg>"
        )
    };
}

/// 右矢印(先へ進むリンク)
pub const ARROW_RIGHT: &str = icon12!("<path d=\"M2 6h8M7 3l3 3-3 3\"/>");
/// 左矢印(戻るリンク。右矢印を左右に返した形。atlas.html には戻るリンクが無いので、静的ページだけの形)
pub const ARROW_LEFT: &str = icon12!("<path d=\"M10 6H2M5 3 2 6l3 3\"/>");
/// 別のウィンドウで開く
pub const NEW_WINDOW: &str = icon12!("<path d=\"M5 2.5H2.5v7h7V7M7 2.5h2.5V5M9.5 2.5 5.5 6.5\"/>");
/// 別のページ(同じウィンドウで別のページを開くリンク。目次の「別のページ」の群。Icon.svelte の page と同じ形)
pub const PAGE: &str = icon12!("<path d=\"M3 1.5h4l2.5 2.5v6.5h-6.5zM7 1.5V4h2.5\"/>");
/// 閉じる・外す
pub const CLOSE: &str = icon12!("<path d=\"M3 3l6 6M9 3 3 9\"/>");
/// 済み(判定済みなど。横に「済み」の言葉を必ず置く。静的ページだけの形)
pub const CHECK: &str = icon12!("<path d=\"M2.5 6.5 5 9l4.5-6\"/>");

/// 注意の三角(Icon.svelte の warn と同じ形。横に言葉を必ず置く)
pub const WARN: &str = "<svg class=\"icon\" width=\"1em\" height=\"1em\" viewBox=\"0 0 16 16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M8 1.8 15 14H1z\"/><path d=\"M8 6.2v3.6\"/><circle cx=\"8\" cy=\"11.8\" r=\"0.9\" fill=\"currentColor\" stroke=\"none\"/></svg>";

/// 開閉の山形(Icon.svelte の chevron。「読み方」では下向き → 開くと上向き、summary.disc では右向き → 開くと下向き。向きは CSS が決める)
pub const CHEV: &str = "<svg class=\"icon chev\" width=\"1em\" height=\"1em\" viewBox=\"0 0 10 10\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M2 3.5 5 6.5 8 3.5\"/></svg>";

/// 「読み方」の印(丸に i)。packages/report/src/app/components/Explain.svelte と同じ形
pub const INFO: &str = "<svg width=\"14\" height=\"14\" viewBox=\"0 0 16 16\" aria-hidden=\"true\" focusable=\"false\"><circle cx=\"8\" cy=\"8\" r=\"6.5\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\"/><path d=\"M8 7.2v4\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\"/><circle cx=\"8\" cy=\"4.9\" r=\"0.95\" fill=\"currentColor\"/></svg>";

/// 節の説明の続き(「読み方」)。見出しの行(.section-head.explained)に置く。of は節の名前(読み上げで、どの節の読み方かを添える)。
/// body は描いた HTML(段落の p などを含む)。見た目は base.css の details.explain。Explain.svelte と同じ形
pub fn explain(of: &str, body: &str) -> String {
    format!(
        "<details class=\"explain\"><summary>{INFO}<span class=\"sr-only\">{}の</span>読み方{CHEV}</summary><div class=\"explain-body\">{body}</div></details>",
        crate::html::esc(of)
    )
}

/// 見出しの行でない所(ページの表題の説明の下など)に置く「読み方」。Explain.svelte の inline と同じ形
pub fn explain_inline(of: &str, body: &str) -> String {
    format!(
        "<details class=\"explain inline\"><summary>{INFO}<span class=\"sr-only\">{}の</span>読み方{CHEV}</summary><div class=\"explain-body\">{body}</div></details>",
        crate::html::esc(of)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn icons_have_no_external_text() {
        for s in [ARROW_RIGHT, ARROW_LEFT, NEW_WINDOW, PAGE, CLOSE, CHECK, WARN, INFO, CHEV] {
            assert!(s.starts_with("<svg ") && s.ends_with("</svg>") && s.contains("aria-hidden=\"true\""), "{s}");
            assert!(!s.contains("://"), "{s}");
        }
        let e = explain("依頼ごとの経過", "<p>a</p>");
        assert!(e.contains("<span class=\"sr-only\">依頼ごとの経過の</span>読み方") && e.ends_with("<div class=\"explain-body\"><p>a</p></div></details>"), "{e}");
    }
}
