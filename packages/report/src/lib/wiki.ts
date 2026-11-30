// llm-wiki の参照の数え方。画面のどこ(集計明細・プロジェクト別・人別・改善点)でも、この関数で数える。
// 「参照した」= 索引の読み取り + 個別ページの読み取り + wiki の skill の呼び出し + そのほかの呼び出し(vault の検索・一覧など)が 1 回以上。
// 書き込みは入れない(書き込みだけのセッションは「書き込みだけ」で、参照したには入れない)。
// Rust の同じ判定は crates/atlas-core/src/wiki.rs の wiki_referenced(並びをそろえる。npm run parity:fixture の wiki で突き合わせる)。
// DOM や node: に依存しない。LLM は使わない。

/** セッションの wiki の回数。版 15 以前の埋め込みには otherCalls が無く、作りかけの値では wiki ごと無いことがある(どちらも 0 として読む) */
export interface WikiCounts {
  indexReads?: number;
  pageReads?: number;
  skillCalls?: number;
  writes?: number;
  otherCalls?: number;
}

const n = (v: number | undefined): number => v ?? 0;

/** 参照の回数(索引・個別ページ・wiki の skill・そのほかの呼び出しの和。書き込みは入れない) */
export function wikiReferenceCount(w: WikiCounts | null | undefined): number {
  return w ? n(w.indexReads) + n(w.pageReads) + n(w.skillCalls) + n(w.otherCalls) : 0;
}

/** wiki を参照したか */
export function wikiReferenced(w: WikiCounts | null | undefined): boolean {
  return wikiReferenceCount(w) > 0;
}

/** vault に触れたか(参照か書き込みが 1 回以上)。Rust の WikiUsage::touched と同じ */
export function wikiTouched(w: WikiCounts | null | undefined): boolean {
  return wikiReferenced(w) || n(w?.writes) > 0;
}

/** セッションの扱い: 参照した(書き込みもあってよい)/ 書き込みだけ / 参照なし(vault に触れていない) */
export type WikiKind = 'referenced' | 'write-only' | 'none';

export function wikiKind(w: WikiCounts | null | undefined): WikiKind {
  if (wikiReferenced(w)) return 'referenced';
  return n(w?.writes) > 0 ? 'write-only' : 'none';
}

/**
 * 集計の状態。counted = 数えた、not-counted = vault を指定せずに集計した(どのセッションも 0 だが「参照していない」の意味ではない)、
 * no-record = vault を指定していたかの記録が無い古い集計で、vault に触れた(参照か書き込みをした)セッションも無い(数えていないのか、使っていないのか分からない)。
 * 書き込みだけのセッションがあれば vault は指定されていた(数えた)と分かるので counted。
 * Rust の同じ判定は crates/atlas-core/src/wiki.rs の wiki_state(詳細ページ・判定パケットで使う)
 */
export type WikiState = 'counted' | 'not-counted' | 'no-record';

/**
 * 集計の状態を決める。絞り込みで表示が変わらないよう、絞り込み前の全セッションで 1 度だけ決める。
 * wikiVaults: 参照を数えた vault の数(0 なら数えていない。古い集計では undefined)
 */
export function wikiState(sessions: readonly { wiki?: WikiCounts | null }[], wikiVaults: number | undefined): WikiState {
  if (wikiVaults === 0) return 'not-counted';
  if (wikiVaults === undefined && !sessions.some((s) => wikiTouched(s.wiki))) return 'no-record';
  return 'counted';
}

/** vault を指定せずに集計したときの理由(crates/atlas-core/src/wiki.rs の WIKI_NOT_COUNTED と同じ文) */
export const WIKI_NOT_COUNTED = 'この集計では llm-wiki の vault を指定していないので、wiki の参照は数えていません(0 件という意味ではありません)。atlas.config.json の wikis で vault を指定して集計し直すと数えます。';

/** vault を指定していたかの記録が無く、vault に触れたセッションも無いときの理由(crates/atlas-core/src/wiki.rs の WIKI_NO_RECORD と同じ文) */
export const WIKI_NO_RECORD = 'この集計には、llm-wiki の vault を指定していたかの記録がありません(集計し直すと記録されます)。wiki を参照・書き込みしたセッションが無いので、数えていないのか、使っていないのかは分かりません。';

/** 表(プロジェクト別・人別)で wiki の列を出さないときの短い断り。全文は集計明細などに出す */
export const WIKI_NOT_COUNTED_SHORT = 'wiki の列は出していません(この集計では wiki の参照を数えていません。理由は集計明細)。';
export const WIKI_NO_RECORD_SHORT = 'wiki の列は出していません(この集計では wiki の参照を数えたかどうかが分かりません。理由は集計明細)。';

/** 件数の代わりに出す理由の文。数えた集計では null */
export function wikiStateNote(state: WikiState): string | null {
  return state === 'not-counted' ? WIKI_NOT_COUNTED : state === 'no-record' ? WIKI_NO_RECORD : null;
}

/**
 * 概況の節(何が効くか・改善点・比べる)で、wiki の値の代わりに出す短い断り。理由の全文(wikiStateNote)は集計明細に 1 回だけ出す。
 * 数えた集計では null
 */
export function wikiStateBrief(state: WikiState): string | null {
  return state === 'not-counted' ? 'この集計では llm-wiki の参照を数えていません(0 件ではありません。理由は集計明細)。' : state === 'no-record' ? 'この集計で llm-wiki の参照を数えたかどうかは分かりません(理由は集計明細)。' : null;
}

/** 表で wiki の列を出さないときの短い断り。数えた集計では null */
export function wikiStateShortNote(state: WikiState): string | null {
  return state === 'not-counted' ? WIKI_NOT_COUNTED_SHORT : state === 'no-record' ? WIKI_NO_RECORD_SHORT : null;
}

/** 改善点の「llm-wiki の利用」の箱の件数(率は出さない) */
export interface WikiUsageSummary {
  /** セッションの数 */
  sessions: number;
  /** 参照したセッション(書き込みもあったものを含む) */
  referenced: number;
  /** そのうち書き込みもあったもの */
  referencedWithWrites: number;
  /** 書き込みだけのセッション */
  writeOnly: number;
  /** vault に触れていないセッション */
  none: number;
  /** 参照の内訳(全セッションの延べ)。索引の読み取り・個別ページの読み取り・wiki の skill の呼び出し・そのほかの呼び出し */
  indexReads: number;
  pageReads: number;
  skillCalls: number;
  otherCalls: number;
}

/**
 * LLM にページごとの「役立ったか」を判定させるページの数の上限(1 セッション。読んだ順の先頭から)。
 * crates/atlas-core/src/wiki.rs の WIKI_JUDGED_PAGES_MAX と同じ値(npm run parity:fixture の要約で突き合わせる)
 */
export const WIKI_JUDGED_PAGES_MAX = 10;

/** 読んだページの名前を、重複を除いて読んだ順に(crates/atlas-core/src/wiki.rs の unique_pages) */
export function uniquePages(pageReads: readonly string[]): string[] {
  return [...new Set(pageReads)];
}

/** 判定のパケットに載せるページ(重複を除いて読んだ順の先頭 WIKI_JUDGED_PAGES_MAX 件。crates/atlas-core/src/wiki.rs の judged_wiki_pages) */
export function judgedWikiPages(pageReads: readonly string[]): string[] {
  return uniquePages(pageReads).slice(0, WIKI_JUDGED_PAGES_MAX);
}

/**
 * 埋め込みの llm-wiki のページの名前の辞書(ReportData.wikiPageNames)。全セッションの読んだページを、セッションの並び・読んだ順に重複なく並べる。
 * 要約は名前の代わりにこの番号を持つ(crates/atlas-report/src/summarize.rs の WikiPageIndex と同じ並び)
 */
export interface WikiPageIndex {
  names: string[];
  byName: ReadonlyMap<string, number>;
}

export function wikiPageIndex(records: readonly { wiki: { pageReads: readonly string[] } }[]): WikiPageIndex {
  const byName = new Map<string, number>();
  const names: string[] = [];
  for (const r of records)
    for (const p of uniquePages(r.wiki.pageReads))
      if (!byName.has(p)) {
        byName.set(p, names.length);
        names.push(p);
      }
  return { names, byName };
}

/** ページの番号。辞書は要約するセッションすべてから作るので、無いのは呼び方の誤り */
export function pageNumber(ix: WikiPageIndex, page: string): number {
  const n = ix.byName.get(page);
  if (n === undefined) throw new Error(`llm-wiki のページの辞書に ${page} がありません(辞書は要約するセッションすべてから作ること)`);
  return n;
}

/** ページごとの表の 1 行 */
export interface WikiPageRow {
  page: string;
  /** そのページを読んだセッション */
  sessions: number;
  /** 参照率(読んだセッション ÷ wiki を参照したセッション)。分母が閾値に届かなければ null */
  share: number | null;
  /** LLM の見立ての件数(セッションの数) */
  yes: number;
  no: number;
  unknown: number;
  /** 判定が無い(判定していない・版 1 の判定・判定のパケットに載らなかった・項目が壊れていた) */
  unjudged: number;
  /** 役立った率(yes ÷ (yes + no))。yes + no が閾値に届かなければ null */
  helpfulRate: number | null;
  /** そのページを読んだセッション(渡したセッションの並びでの位置と、LLM の見立て。null は未判定)。渡した順 */
  readers: { index: number; verdict: WikiPageVerdictValue | null }[];
}

/** LLM の見立ての値(役立った・役立たなかった・分からない) */
export type WikiPageVerdictValue = 'yes' | 'no' | 'unknown';

/** ページごとの表 */
export interface WikiPageTable {
  /** wiki を参照したセッション(参照率の分母。wikiReferenced で数える) */
  referenced: number;
  /** 読んだセッションの多い順(同じならページの名前の順) */
  rows: WikiPageRow[];
}

/** ページごとの表で、wiki と判定の欄だけを使うセッションの形(ページは辞書の番号) */
export interface WikiPageSession {
  wiki?: (WikiCounts & { pages?: readonly number[] }) | null;
  judgment?: { wikiPages?: readonly (readonly [number, string])[] } | null;
}

/**
 * 渡したセッション(絞り込み後)で、ページごとの参照率と役立った率を数える。names はページの名前の辞書(ReportData.wikiPageNames)。
 * 参照率の分母は wiki を参照したセッション、役立った率の分母は役立った + 役立たなかった(分からない・未判定は入れない)。
 * どちらも分母が minSessions に届かなければ率を null にする(閾値は呼ぶ側が既存の定数で渡す)。
 * ログで数えた参照率と、LLM の見立ての役立った率は別の列のまま返す(1 つの点数にしない)
 */
export function wikiPageTable(sessions: readonly WikiPageSession[], names: readonly string[], minSessions: number): WikiPageTable {
  const referenced = sessions.filter((s) => wikiReferenced(s.wiki)).length;
  const rows = new Map<string, WikiPageRow>();
  const nameOf = (n: number): string => names[n] ?? `(ページ ${n})`;
  sessions.forEach((s, index) => {
    const pages = s.wiki?.pages ?? [];
    if (!pages.length) return;
    const verdicts = new Map((s.judgment?.wikiPages ?? []).map(([p, h]) => [nameOf(p), h] as const));
    for (const page of new Set(pages.map(nameOf))) {
      const r = rows.get(page) ?? rows.set(page, { page, sessions: 0, share: null, yes: 0, no: 0, unknown: 0, unjudged: 0, helpfulRate: null, readers: [] }).get(page)!;
      r.sessions++;
      const h = verdicts.get(page);
      const verdict = h === 'yes' || h === 'no' || h === 'unknown' ? h : null;
      if (verdict) r[verdict]++;
      else r.unjudged++;
      r.readers.push({ index, verdict });
    }
  });
  const list = [...rows.values()];
  for (const r of list) {
    r.share = referenced >= minSessions ? r.sessions / referenced : null;
    r.helpfulRate = r.yes + r.no >= minSessions ? r.yes / (r.yes + r.no) : null;
  }
  list.sort(bySessions);
  return { referenced, rows: list };
}

const byPage = (a: WikiPageRow, b: WikiPageRow): number => (a.page < b.page ? -1 : a.page > b.page ? 1 : 0);
const bySessions = (a: WikiPageRow, b: WikiPageRow): number => b.sessions - a.sessions || byPage(a, b);

/** ページごとの表で並べ替えられる列 */
export type WikiPageSortKey = 'page' | 'sessions' | 'share' | 'yes' | 'no' | 'unknown' | 'unjudged' | 'helpfulRate';

/** ページごとの表を並べ替える(元は変えない)。率の null は向きにかかわらず最後。同じ値は読んだセッションの多い順、ページの名前の順 */
export function sortWikiPageRows(rows: readonly WikiPageRow[], key: WikiPageSortKey, asc: boolean): WikiPageRow[] {
  const dir = asc ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (key === 'page') return dir * byPage(a, b);
    const x = a[key];
    const y = b[key];
    if (x === null || y === null) return x === y ? bySessions(a, b) : x === null ? 1 : -1;
    return dir * (x - y) || bySessions(a, b);
  });
}

/**
 * ページの名前を表で短く出す: すべての名前に共通するフォルダ(/ 区切り)と、末尾の .md を除く。
 * 除くと同じ名前になるものがあれば .md は残す。prefix は除いたフォルダ(末尾の / を含む。無ければ '')
 */
export function shortPageNames(names: readonly string[]): { prefix: string; dropMd: boolean; short: Map<string, string> } {
  const dirs = names.map((n) => n.split('/').slice(0, -1));
  let common = dirs[0] ?? [];
  for (const d of dirs) {
    let i = 0;
    while (i < common.length && i < d.length && common[i] === d[i]) i++;
    common = common.slice(0, i);
  }
  const prefix = common.length ? `${common.join('/')}/` : '';
  const rest = names.map((n) => n.slice(prefix.length));
  const stripped = rest.map((n) => n.replace(/\.md$/i, ''));
  const dropMd = new Set(stripped).size === new Set(rest).size && stripped.some((n, i) => n !== rest[i]);
  return { prefix, dropMd, short: new Map(names.map((n, i) => [n, dropMd ? stripped[i]! : rest[i]!])) };
}

/** 埋め込みの版が古く(ページの名前が無い)、ページごとの表を出さないときの理由 */
export const WIKI_PAGES_OLD_DATA = 'この画面のデータは、ページの名前を記録する前の版で作ったので、ページごとの表は出せません。集計し直すと出ます。';

/** 渡したセッション(絞り込み後)の件数と参照の内訳 */
export function wikiUsageSummary(sessions: readonly { wiki?: WikiCounts | null }[]): WikiUsageSummary {
  const r: WikiUsageSummary = { sessions: sessions.length, referenced: 0, referencedWithWrites: 0, writeOnly: 0, none: 0, indexReads: 0, pageReads: 0, skillCalls: 0, otherCalls: 0 };
  for (const { wiki: w } of sessions) {
    const kind = wikiKind(w);
    if (kind === 'referenced') {
      r.referenced++;
      if (n(w?.writes) > 0) r.referencedWithWrites++;
    } else if (kind === 'write-only') r.writeOnly++;
    else r.none++;
    r.indexReads += n(w?.indexReads);
    r.pageReads += n(w?.pageReads);
    r.skillCalls += n(w?.skillCalls);
    r.otherCalls += n(w?.otherCalls);
  }
  return r;
}
