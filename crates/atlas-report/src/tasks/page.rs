//! タスクの詳細ページ(out/tasks/<名前>.html)のファイルの名前。名前はここで決め、画面(atlas.html のタスクのタブ)は
//! 埋め込みの tasks.items[].page をそのまま使う(数え直さない)。
//!
//! タスクの ID は管理ツールが決めるので、ファイル名に使えない字(/ \ : * ? " < > | 空白など)や、大文字と小文字だけが違う ID がありうる
//! (Windows のファイル名は大文字と小文字を区別しない)。そこで、
//! - ID の英数字と - はそのまま、ほかの字は _ にした先頭 40 字(空なら task)に、
//! - ID の UTF-8 の FNV-1a(32 ビット)の 16 進 8 桁を - でつなぐ(字を _ にそろえた ID どうしや、大文字と小文字だけが違う ID でも名前が分かれる)。
//! - それでも(小文字にそろえて)同じ名前が出たら、後のものに -2・-3 … を足す(一覧の順で決まる)。
//!
//! 名前は必ず「-16 進 8 桁」で終わるので、予約された名前(CON・NUL など)にも、ドットや空白で終わる名前にもならない。

use std::collections::HashSet;

/// タスクの詳細ページを置く、出力先の下のフォルダ
pub const TASK_PAGE_DIR: &str = "tasks";

/// 名前の先頭に使う、ID の字の数の上限
const STEM_CHARS: usize = 40;

fn fnv1a32(s: &str) -> u32 {
    let mut h: u32 = 0x811c_9dc5;
    for b in s.as_bytes() {
        h ^= *b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    h
}

fn stem(id: &str) -> String {
    let s: String = id.chars().take(STEM_CHARS).map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).collect();
    if s.is_empty() { "task".into() } else { s }
}

/// タスクの ID の並び(一覧の順)から、それぞれのページのファイルの名前(<名前>.html)。同じ並びなら、いつも同じ名前になる
pub fn page_names<'a>(ids: impl IntoIterator<Item = &'a str>) -> Vec<String> {
    let mut used: HashSet<String> = HashSet::new();
    ids.into_iter()
        .map(|id| {
            let base = format!("{}-{:08x}", stem(id), fnv1a32(id));
            let mut name = base.clone();
            let mut n = 2;
            while !used.insert(name.to_lowercase()) {
                name = format!("{base}-{n}");
                n += 1;
            }
            format!("{name}.html")
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 使えない字は _ に、大文字と小文字だけが違う ID・_ にそろえると同じになる ID でも名前が分かれる。同じ並びなら同じ名前
    #[test]
    fn names_are_safe_and_distinct() {
        let ids = ["ABC-12", "abc-12", "a/b", "a b", "a_b", "", "CON", "T-2 β", "x.", &"長".repeat(80)];
        let names = page_names(ids);
        assert_eq!(names.len(), ids.len());
        let lower: HashSet<String> = names.iter().map(|n| n.to_lowercase()).collect();
        assert_eq!(lower.len(), names.len(), "{names:?}");
        for n in &names {
            let stem = n.strip_suffix(".html").unwrap();
            assert!(stem.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'), "{n}");
            assert!(stem.len() <= STEM_CHARS + 12, "{n}");
            // 予約された名前にならない(必ず「-16 進 8 桁」で終わる)
            assert!(stem.rsplit('-').next().is_some_and(|h| h.len() == 8 && h.chars().all(|c| c.is_ascii_hexdigit())), "{n}");
        }
        assert!(names[0].starts_with("ABC-12-") && names[2].starts_with("a_b-") && names[5].starts_with("task-"), "{names:?}");
        assert_eq!(page_names(ids), names);
        // 同じ ID が 2 回あれば(ありえないが)、後のものに -2 を足す
        assert_eq!(page_names(["Q", "Q"])[1], format!("Q-{:08x}-2.html", fnv1a32("Q")));
    }
}
