// 概況の「何が効くか」: 設定(モデルと推論強度・llm-wiki の参照・skill・agent・MCP サーバー)の群ごとに、セッション単位の値を並べる。
// どの値も既存の計算(compare.ts の手戻りのないセッションと Newcombe の幅・effort-ratio.ts の比・verdicts.ts の採用率)を使う。
// 群の差は相関で、条件(期間・作業の中身・人)の違いが原因とは限らない(画面にそう書く)。人の軸は作らない(人の評価に使わない)。
// LLM の判定(採用率・wiki の見立て)と記録(手戻り)は別の列・欄に置き、1 つの点数にしない。
// AI の変更の残存は群どうしで並べない(比べる版と日数をそろえ、照合不可の理由と開始時の基準の記録 / 推定を分けて出す決まりは、「比べる」の節が満たす)
import { bucket } from './aggregate.ts';
import { COMPARE_MIN_SESSIONS, compareSide, newcombeDiff, reworkOfTurns } from './compare.ts';
import { costTally } from './cost.ts';
import { effortRatioRange, gatedEffortRatio, shortRatio, type GatedRatio } from './effort-ratio.ts';
import { effortLabel } from './exec-labels.ts';
import { modelLabel } from './format.ts';
import { mainEffortOf } from './main-effort.ts';
import type { SessionSummary } from './types.ts';
import { bucketVerdictView, VERDICT_RATE_MIN_TURNS } from './verdicts.ts';
import { wikiPageTable, wikiReferenced } from './wiki.ts';

export const SETTING_AXES = ['model', 'wiki', 'skill', 'agent', 'mcp'] as const;
export type SettingAxis = (typeof SETTING_AXES)[number];
export const SETTING_AXIS_LABEL: Record<SettingAxis, string> = { model: 'モデルと推論強度', wiki: 'llm-wiki の参照', skill: 'skill', agent: 'agent', mcp: 'MCP サーバー' };

/** skill・agent・MCP サーバーで「使った / 使わなかった」を並べる名前の数(使ったセッションの多い順。表を縦に伸ばしすぎないための表示の上限) */
export const SETTING_NAMES_MAX = 5;

/** 群の値(どれも群のセッションだけで数え、下限に届かないものは null) */
export interface GroupStats {
  sessions: number;
  /** 手戻りのないセッション(compare.ts と同じ定義)。rate は採点できたセッションが COMPARE_MIN_SESSIONS に届かなければ null */
  noRework: { scored: number; clean: number; rate: number | null };
  /** 1 セッションあたりの実働(ms)。実働の記録があるセッションが下限に届かなければ null */
  active: { n: number; mean: number | null };
  /** 1 セッションあたりの AI の費用(USD の目安)。AIU の記録があるセッションの平均で、それが下限に届かなければ null */
  cost: { n: number; mean: number | null; premiumOnly: number };
  /** 推定人手工数 ÷ AI の実働(effort-ratio.ts の母集団と下限)と、その幅 */
  ratio: GatedRatio;
  range: { low: number; high: number } | null;
  /** 比を出し、その分母(比の母集団の AI の実働)が短いか(effort-ratio.ts の shortRatio。効いているかの比の注意と同じ判定) */
  ratioShort: boolean;
  /** 推定と実働の記録の両方があるセッション(比の母集団) */
  ratioSessions: number;
  /** 依頼の採用率(LLM の判定。そのまま採用 ÷ 判定できた作業の依頼。分母が VERDICT_RATE_MIN_TURNS に届かなければ null) */
  adopt: { workDecided: number; rate: number | null };
}

export function groupStats(list: readonly SessionSummary[]): GroupStats {
  const min = COMPARE_MIN_SESSIONS;
  const cs = compareSide(list);
  const nr = cs.noRework;
  const act = cs.values.activeMs;
  const cost = costTally(list);
  const b = bucket('g', '', [...list]);
  const ratio = gatedEffortRatio(b);
  const v = bucketVerdictView(b.turnVerdicts, VERDICT_RATE_MIN_TURNS);
  return {
    sessions: list.length,
    noRework: { scored: nr.scored, clean: nr.clean, rate: nr.scored >= min ? nr.clean / nr.scored : null },
    active: { n: act.length, mean: act.length >= min ? act.reduce((a, x) => a + x, 0) / act.length : null },
    cost: { n: cost.withAiu, mean: cost.withAiu >= min && cost.usd != null ? cost.usd / cost.withAiu : null, premiumOnly: cost.premiumOnly },
    ratio,
    range: ratio.ratio != null ? effortRatioRange(b) : null,
    ratioShort: shortRatio(b),
    ratioSessions: b.ratioBase.sessions,
    adopt: { workDecided: b.turnVerdicts.workDecided, rate: v.adoptRate },
  };
}

/** 群の手戻りのないセッションの割合と、比べる相手(ほかの群)との差(群 − 相手)と、その 95% の幅(Newcombe)。どちらかが下限に届かなければ null */
export interface ShareDiff {
  d: number;
  ci: [lo: number, hi: number] | null;
}

/** 手戻りのないセッションの数(compare.ts の reworkOfTurns。採点できるのは依頼の記録が 2 件以上のもの) */
function noReworkOf(list: readonly SessionSummary[]): GroupStats['noRework'] {
  let scored = 0;
  let clean = 0;
  for (const s of list) {
    const r = reworkOfTurns(s.turnRows);
    if (r == null) continue;
    scored++;
    if (!r) clean++;
  }
  return { scored, clean, rate: scored >= COMPARE_MIN_SESSIONS ? clean / scored : null };
}

function shareDiff(g: GroupStats['noRework'], other: GroupStats['noRework']): ShareDiff | null {
  const min = COMPARE_MIN_SESSIONS;
  if (g.scored < min || other.scored < min) return null;
  return { d: g.clean / g.scored - other.clean / other.scored, ci: newcombeDiff(other.clean, other.scored, g.clean, g.scored) };
}

/** 幅が 0 をまたぐか(下の端が負で上の端が正。用語の説明の「差の幅」と同じ決まり) */
export const crossesZero = (ci: readonly [number, number]): boolean => ci[0] < 0 && ci[1] > 0;

/**
 * 差があるかの読み: few = どちらかの件数が下限に届かず差を出していない、noCi = 差はあるが幅を出せない、
 * none = 幅が 0 をまたぐ(差があるとは言えない)、diff = 幅が 0 をまたがない(差がある。相関)
 */
export type DiffVerdict = 'few' | 'noCi' | 'none' | 'diff';

export function diffVerdict(d: ShareDiff | null | undefined): DiffVerdict {
  if (!d) return 'few';
  if (!d.ci) return 'noCi';
  return crossesZero(d.ci) ? 'none' : 'diff';
}

/** 差があるかの 1 文(llm-wiki の答えの大きな字の横に出す) */
export function diffVerdictText(v: DiffVerdict, min: number): string {
  if (v === 'few') return `差は出していません(どちらかの採点できたセッションが ${min} 件に届かない)`;
  if (v === 'noCi') return '差の幅を出せないので、差があるかは言えません';
  if (v === 'none') return '差があるとは言えません(幅が 0 をまたぐ)';
  return '差があります(幅が 0 をまたがない)。相関で、原因とは限りません';
}

/**
 * 「比べる」に渡す条件(その群を、期間をそろえて差の幅を見るための並べ方)。並べ方の無い軸は null。
 * effort: そのモデルの推論強度どうし(そのモデルに強度が 2 つ以上あるときだけ)。
 * model: モデルどうし(強度が 1 つしか無いモデルの群。A はその群のモデル、B はほかのモデル。effort は B にも同じ強度があればその強度、無ければ空 = すべて)。
 * どちらも A と B が違うものになる組だけ作る
 */
export type ComparePreset = { kind: 'effort'; model: string; effort: string } | { kind: 'model'; a: string; b: string; effort: string } | { kind: 'wiki' } | null;

export interface SettingRow {
  key: string;
  label: string;
  /** skill・agent・MCP の名前(「使った / 使わなかった」の 2 行で同じ名前) */
  name?: string;
  /** 使った / 使わなかった(skill・agent・MCP・wiki)。モデルと強度の群は無い */
  side?: 'used' | 'unused';
  /** 決まった組・混在・記録なし(モデルと強度だけ) */
  kind?: 'decided' | 'mixed' | 'none';
  stats: GroupStats;
  /** 手戻りのないセッションの割合の差(この群 − 比べる相手)。相手は、モデルと強度ではほかの群すべて、使った / 使わなかったでは使わなかった側。使わなかった側の行には出さない(undefined) */
  diff?: ShareDiff | null;
  compare: ComparePreset;
}

export interface SettingTable {
  axis: SettingAxis;
  rows: SettingRow[];
  /** 群を作る名前が無いときの理由(skill などで、使ったセッションが下限に届く名前が無い) */
  empty: string | null;
  /** skill・agent・MCP: 使ったセッションが下限に届いたが、表示の上限で出していない名前の数 */
  omitted: number;
}

/** 名前ごとの「使った」セッションの判定(回数が 1 以上) */
const USED: Record<'skill' | 'agent' | 'mcp', (s: SessionSummary) => string[]> = {
  skill: (s) => Object.entries(s.skills ?? {}).filter(([, t]) => t[0] + t[1] + t[2] > 0).map(([n]) => n),
  agent: (s) => Object.entries(s.agents?.byName ?? {}).filter(([, a]) => a[0] > 0).map(([n]) => n),
  mcp: (s) => Object.entries(s.tools?.mcp ?? {}).filter(([, by]) => Object.values(by).some((c) => c > 0)).map(([n]) => n),
};

/** 名前ごとの使ったセッションの数(多い順、同じなら名前の順) */
export function usedNames(sessions: readonly SessionSummary[], axis: 'skill' | 'agent' | 'mcp'): { name: string; sessions: number }[] {
  const n = new Map<string, number>();
  for (const s of sessions) for (const name of new Set(USED[axis](s))) n.set(name, (n.get(name) ?? 0) + 1);
  return [...n].map(([name, c]) => ({ name, sessions: c })).sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name));
}

/** 軸の群を作る。pool は絞り込み後(工程を選んでいれば、主な工程がその工程のセッションだけ) */
export function settingTable(pool: readonly SessionSummary[], axis: SettingAxis): SettingTable {
  if (axis === 'model') return modelTable(pool);
  if (axis === 'wiki') {
    const ref = pool.filter((s) => wikiReferenced(s.wiki));
    const no = pool.filter((s) => !wikiReferenced(s.wiki));
    const a = groupStats(ref);
    const b = groupStats(no);
    return {
      axis,
      rows: [
        { key: 'ref', label: '参照あり', side: 'used', stats: a, diff: shareDiff(a.noRework, b.noRework), compare: { kind: 'wiki' } },
        { key: 'noref', label: '参照なし', side: 'unused', stats: b, compare: { kind: 'wiki' } },
      ],
      empty: null,
      omitted: 0,
    };
  }
  const names = usedNames(pool, axis).filter((x) => x.sessions >= COMPARE_MIN_SESSIONS);
  if (!names.length) return { axis, rows: [], empty: `使ったセッションが ${COMPARE_MIN_SESSIONS} 件以上ある${SETTING_AXIS_LABEL[axis]}がありません`, omitted: 0 };
  const shown = names.slice(0, SETTING_NAMES_MAX);
  const rows: SettingRow[] = [];
  for (const { name } of shown) {
    const used = pool.filter((s) => USED[axis](s).includes(name));
    const unused = pool.filter((s) => !USED[axis](s).includes(name));
    const a = groupStats(used);
    const b = groupStats(unused);
    rows.push({ key: `${name}\0used`, label: '使った', name, side: 'used', stats: a, diff: shareDiff(a.noRework, b.noRework), compare: null });
    rows.push({ key: `${name}\0unused`, label: '使わなかった', name, side: 'unused', stats: b, compare: null });
  }
  return { axis, rows, empty: null, omitted: names.length - shown.length };
}

/**
 * モデルと推論強度: 本体の主な組(main-effort.ts の mainEffortOf。本体のリクエストの 90% 以上が同じ組)ごとの群。
 * 決まらないものは「混在」、本体のリクエストの記録が無いものは「記録なし」(用語の main-effort と同じ言葉)。
 * 並びは決まった組のセッションの多い順(同じならモデル・強度の名前の順)、最後に混在・記録なし
 */
function modelTable(pool: readonly SessionSummary[]): SettingTable {
  const groups = new Map<string, { key: string; label: string; kind: 'decided' | 'mixed' | 'none'; model?: string; effort?: string; list: SessionSummary[] }>();
  for (const s of pool) {
    const m = mainEffortOf(s.exec?.mainModelEfforts);
    const key = m.kind === 'decided' ? `${m.model}\0${m.effort}` : `\0${m.kind}`;
    let g = groups.get(key);
    if (!g) {
      const label = m.kind === 'decided' ? `${modelLabel(m.model)} · ${effortLabel(m.effort)}` : m.kind === 'mixed' ? '混在' : '記録なし';
      groups.set(key, (g = { key, label, kind: m.kind, ...(m.kind === 'decided' ? { model: m.model, effort: m.effort } : {}), list: [] }));
    }
    g.list.push(s);
  }
  const rank = { decided: 0, mixed: 1, none: 2 } as const;
  const list = [...groups.values()].sort((a, b) => rank[a.kind] - rank[b.kind] || b.list.length - a.list.length || a.label.localeCompare(b.label));
  const all = noReworkOf(pool);
  const decided = list.filter((g) => g.kind === 'decided');
  const rows = list.map((g): SettingRow => {
    const stats = groupStats(g.list);
    // ほかの群すべて = 母集団 − この群(手戻りの数は足し引きできる)
    const scored = all.scored - stats.noRework.scored;
    const clean = all.clean - stats.noRework.clean;
    const rest = { scored, clean, rate: scored >= COMPARE_MIN_SESSIONS ? clean / scored : null };
    return { key: g.key, label: g.label, kind: g.kind, stats, diff: shareDiff(stats.noRework, rest), compare: g.kind === 'decided' ? modelPreset(g.model!, g.effort!, decided) : null };
  });
  return { axis: 'model', rows, empty: null, omitted: 0 };
}

/**
 * モデルと強度の群から「比べる」を開く条件(A と B が違う組だけ)。そのモデルにほかの強度の群があれば推論強度どうし、
 * 無ければモデルどうし(B は同じ強度の群があるモデルのうちセッションの多いもの、無ければほかのモデルのうち多いもの)。
 * 比べる相手が無ければ null(「比べる」を出さない)。groups は決まった組の群(セッションの多い順)。
 * 「比べる」の母集団(集計対象の全体)はこの絞り込みの母集団を含むので、ここで見つかった相手は「比べる」の選択肢にもある
 */
function modelPreset(model: string, effort: string, groups: readonly { model?: string; effort?: string; list: readonly unknown[] }[]): ComparePreset {
  if (groups.some((g) => g.model === model && g.effort !== effort)) return { kind: 'effort', model, effort };
  const same = groups.find((g) => g.model !== model && g.effort === effort);
  if (same) return { kind: 'model', a: model, b: same.model!, effort };
  // ほかのモデルの、強度によらないセッションの数の多い順
  const n = new Map<string, number>();
  for (const g of groups) if (g.model !== model) n.set(g.model!, (n.get(g.model!) ?? 0) + g.list.length);
  const other = [...n].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0];
  return other ? { kind: 'model', a: model, b: other[0], effort: '' } : null;
}

/**
 * 群の行に、判断に使える列(手戻りのないセッションの割合・推定人手工数 ÷ AI の実働・依頼の採用率)の値が 1 つでも出るか。
 * 差は手戻りのないセッションの割合が出る群にしか出ないので、割合で見る。実働・費用の平均は群の大きさの目安で、それだけでは群を比べられないので見ない
 */
export function rowHasValue(r: SettingRow, verdicts: boolean): boolean {
  const s = r.stats;
  return s.noRework.rate != null || s.ratio.ratio != null || (verdicts && s.adopt.rate != null);
}

/**
 * 判断に使える列の値が 1 つも出ない群を、表の下に畳む群に分ける(畳んだ表を開けば、実働・費用などの値も同じ列で見える)。
 * 「使った / 使わなかった」の組は割らず、使った側(llm-wiki は参照あり)の行に判断に使える値が出ないときに組ごと畳む
 * (使わなかった側は比べる相手で、使った側に値が無ければ、その設定について読める値が無い。使わなかった側が 0 件でも、使った側に値があれば組ごと残す)。
 * 並びは元のまま
 */
export function splitFolded(rows: readonly SettingRow[], verdicts: boolean): { shown: SettingRow[]; folded: SettingRow[] } {
  const shown: SettingRow[] = [];
  const folded: SettingRow[] = [];
  // 組: skill・agent・MCP は名前ごと、llm-wiki は参照あり / なしの 2 行
  const pairOf = (r: SettingRow): string | null => (r.side != null ? (r.name ?? '\0wiki') : null);
  for (const r of rows) {
    const name = pairOf(r);
    if (name != null) {
      const pair = rows.filter((x) => pairOf(x) === name);
      if (pair[0] !== r) continue;
      (pair.some((x) => x.side === 'used' && rowHasValue(x, verdicts)) ? shown : folded).push(...pair);
      continue;
    }
    (rowHasValue(r, verdicts) ? shown : folded).push(r);
  }
  return { shown, folded };
}

/**
 * llm-wiki の答え(参照を数えたレポートだけ): 記録(手戻りのないセッションの割合の参照あり / なし と差の幅)と、
 * LLM の見立て(ページの役立った率と、セッション全体の wiki の効果の分布)を、別の欄に分けて返す(混ぜない)
 */
export interface WikiAnswer {
  ref: GroupStats['noRework'] & { sessions: number };
  noref: GroupStats['noRework'] & { sessions: number };
  /** 参照あり − 参照なし(下限に届かなければ null) */
  diff: ShareDiff | null;
  /** 差があるかの読み(大きな字の横に必ず 1 文で出す) */
  verdict: DiffVerdict;
  /** ページ単位の見立て(ページ × 読んだセッションの延べ)。rate = yes ÷ (yes + no)。yes + no が下限に届かなければ null */
  pages: { yes: number; no: number; unknown: number; unjudged: number; rate: number | null };
  /** 参照したセッションの、セッション全体の判定の wiki の効果(−2〜+2)の分布。judged は値のあるセッションの数 */
  effects: { judged: number; helped: number; none: number; hurt: number };
  min: number;
}

export function wikiAnswer(pool: readonly SessionSummary[], pageNames: readonly string[]): WikiAnswer {
  const min = COMPARE_MIN_SESSIONS;
  const ref = pool.filter((s) => wikiReferenced(s.wiki));
  const no = pool.filter((s) => !wikiReferenced(s.wiki));
  const a = noReworkOf(ref);
  const b = noReworkOf(no);
  const rr = { sessions: ref.length, scored: a.scored, clean: a.clean, rate: a.scored >= min ? a.clean / a.scored : null };
  const nr = { sessions: no.length, scored: b.scored, clean: b.clean, rate: b.scored >= min ? b.clean / b.scored : null };
  const table = wikiPageTable(pool, pageNames, min);
  const pages = table.rows.reduce((t, r) => ({ yes: t.yes + r.yes, no: t.no + r.no, unknown: t.unknown + r.unknown, unjudged: t.unjudged + r.unjudged }), { yes: 0, no: 0, unknown: 0, unjudged: 0 });
  const effects = { judged: 0, helped: 0, none: 0, hurt: 0 };
  for (const s of ref) {
    const e = s.judgment?.effects?.wiki;
    if (e == null) continue;
    effects.judged++;
    if (e > 0) effects.helped++;
    else if (e < 0) effects.hurt++;
    else effects.none++;
  }
  const diff = shareDiff(rr, nr);
  return { ref: rr, noref: nr, diff, verdict: diffVerdict(diff), pages: { ...pages, rate: pages.yes + pages.no >= min ? pages.yes / (pages.yes + pages.no) : null }, effects, min };
}
