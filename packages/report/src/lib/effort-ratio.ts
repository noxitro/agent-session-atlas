// 「推定人手工数 ÷ AI の実働」の比。概況の「効いているか」(セッション単位のとき)・「何が効くか」と「AI 投入量 vs 推定人手工数」の節で同じ値を出すため、ここで 1 回だけ決める。
// 比の分子と分母は同じセッション(合計に入れた推定と実働の記録の両方があるもの。集計の ratioBase)で数える
import type { Bucket } from './aggregate.ts';
import { COMPARE_MIN_SESSIONS } from './compare.ts';
import { dec, duration, int, percent } from './format.ts';

const H = 3_600_000;

/**
 * 比を出す、比の母集団(合計に入れた推定と実働の記録の両方があるセッション)の数の下限。
 * 新しい数を作らず、「比べる」が割合と平均を出す件数(COMPARE_MIN_SESSIONS)を使う。「モデルと推論強度の効果」が
 * 1 AIU あたりの推定人手工数を出す件数(lib/model-value.ts の MIN_SESSIONS)も同じ数で、推定人手工数をほかの量で割る比として意味がいちばん近い。
 * 1〜数件の比は、その数件の推定でほぼ決まってしまうので、大きな字で出さない
 */
export const EFFORT_RATIO_MIN_SESSIONS = COMPARE_MIN_SESSIONS;

type RatioInput = Pick<Bucket, 'humanSessions' | 'ratioBase'>;

/** 推定人手工数 ÷ 同じセッションの AI の実働(時間)。比の母集団が無い・実働が 0 なら null。下限は見ない */
export function effortRatio(b: Pick<Bucket, 'ratioBase'>): number | null {
  const r = b.ratioBase;
  if (r.sessions === 0 || r.activeMs <= 0) return null;
  return r.hours / (r.activeMs / H);
}

/**
 * 比を出すか、出さない理由(none: 合計に入れた推定が無い / noActive: 合計に入れた推定のセッションに実働の記録が無い・実働が 0 /
 * few: 比の母集団が下限に届かない)
 */
export type GatedRatio = { ratio: number; why: null } | { ratio: null; why: 'none' | 'few' | 'noActive' };

/** 下限を掛けた比。画面の比はどこもこれを使う(同じページで、出す所と出さない所が食い違わないように) */
export function gatedEffortRatio(b: RatioInput, min: number = EFFORT_RATIO_MIN_SESSIONS): GatedRatio {
  if (b.humanSessions === 0) return { ratio: null, why: 'none' };
  if (b.ratioBase.sessions === 0) return { ratio: null, why: 'noActive' };
  if (b.ratioBase.sessions < min) return { ratio: null, why: 'few' };
  const r = effortRatio(b);
  return r == null ? { ratio: null, why: 'noActive' } : { ratio: r, why: null };
}

/** 数と単位の間の、改行しない空白(「約 20 倍」が「約 20 / 倍」と割れないように) */
const NB = ' ';

/** これより小さい比は「0.1 倍未満」と書く(小数 1 桁に丸めると 0 になり、「約 0 倍」と読めてしまうため) */
const RATIO_FLOOR = 0.1;

/**
 * 比の数(10 以上は整数、10 未満は小数 1 桁)。推定に幅があるので、それより細かい桁は意味を持たない
 */
function ratioNum(r: number): string {
  return dec(r >= 10 ? Math.round(r) : Math.round(r * 10) / 10);
}

/**
 * 申告どうしの比の書き方: 「3 倍」「5.5 倍」(丸めは ratioText と同じ。LLM の推定の比ではないので「約」を付けない)。0.1 未満は「0.1 倍未満」。null は「—」
 * (Rust の effort_ratio::plain_ratio_text と同じ。parity の format-ratio で確かめる)
 */
export const plainRatioText = (r: number | null): string => (r == null ? '—' : r < RATIO_FLOOR ? `0.1${NB}倍未満` : `${ratioNum(r)}${NB}倍`);

/** 「約 20 倍」「約 5.5 倍」の形(推定の比なので「約」を付ける)。0.1 未満は「0.1 倍未満」。null は「—」 */
export const ratioText = (r: number | null): string => (r == null ? '—' : r < RATIO_FLOOR ? `0.1${NB}倍未満` : `約${NB}${ratioNum(r)}${NB}倍`);

/**
 * 比の幅: 推定の幅の下端・上端(ratioBase の low・high)を、同じ AI の実働で割ったもの。比の母集団が無ければ null。
 * 比そのものと同じく、下限を掛けたうえで使う(gatedEffortRatio が比を出すときだけ)
 */
export function effortRatioRange(b: Pick<Bucket, 'ratioBase'>): { low: number; high: number } | null {
  const r = b.ratioBase;
  if (r.sessions === 0 || r.activeMs <= 0) return null;
  const h = r.activeMs / H;
  return { low: r.low / h, high: r.high / h };
}

/** 「幅 約 10〜30 倍」の形(丸めは ratioText と同じ。0.1 未満の端は「0.1 倍未満」)。null は空 */
export function ratioRangeText(r: { low: number; high: number } | null): string {
  if (r == null) return '';
  if (r.high < RATIO_FLOOR) return `幅${NB}0.1${NB}倍未満`;
  if (r.low < RATIO_FLOOR) return `幅${NB}0.1${NB}倍未満〜約${NB}${ratioNum(r.high)}${NB}倍`;
  return `幅${NB}約${NB}${ratioNum(r.low)}〜${ratioNum(r.high)}${NB}倍`;
}

type ScopeInput = Pick<Bucket, 'sessions' | 'judgedSessions' | 'humanSessions' | 'ratioBase'>;

/**
 * どのセッションの比かの 1 文(「。」まで)。表示中のセッション(S)のうち、比の母集団(K)・合計に入れた推定(N)・判定済み(J。確信度の低い推定も含む)の違いを 1 文で言い分ける。
 * 比に入れた件数の割合は件数で出す(表示中のうちどれだけで比べたかを、大きな数字の近くで読めるように)。
 * 「推定が覆う範囲」の帯の「判定済み」(J)とは別の数なので、言葉を分ける
 */
export function ratioScopeText(b: ScopeInput): string {
  const k = b.ratioBase.sessions;
  const n = b.humanSessions;
  const low = b.judgedSessions - n;
  const shown = `表示中 ${int(b.sessions)} セッションのうち、`;
  if (k < n) return `${shown}実働の記録がある ${int(k)} 件(${percent(k, b.sessions)})で比べています(合計に入れた推定 ${int(n)} 件のうち${low > 0 ? `。判定済み ${int(b.judgedSessions)} 件から確信度の低い ${int(low)} 件を除いた数` : ''})。`;
  return `${shown}合計に入れた推定 ${int(n)} 件(${percent(n, b.sessions)})で比べています${low > 0 ? `(判定済み ${int(b.judgedSessions)} 件のうち。確信度の低い ${int(low)} 件は除外)` : ''}。`;
}

/** 比を出さないときの 1 文(「。」まで)。出すときは空。件数は合計に入れた推定の数と、そのうち実働の記録がある数(推定が覆う範囲の「判定済み」とは別の数なので、言葉を分ける) */
export function ratioWhyText(g: GatedRatio, b: RatioInput, min: number = EFFORT_RATIO_MIN_SESSIONS): string {
  const n = b.humanSessions;
  const k = b.ratioBase.sessions;
  if (g.why === 'few') {
    return k < n
      ? `実働の記録がある推定が ${int(k)} 件のため(合計に入れた推定 ${int(n)} 件のうち)、比は出していません(下限 ${min} 件)。`
      : `合計に入れた推定が ${int(n)} 件のため、比は出していません(下限 ${min} 件)。`;
  }
  if (g.why === 'noActive') return k === 0 ? '合計に入れた推定のセッションに実働の記録が無いため、比は出していません。' : '合計に入れた推定のセッションの実働が 0 のため、比は出していません。';
  if (g.why === 'none') return '合計に入れる推定が無いため、比は出していません。';
  return '';
}

/** 時間の書き方が「n 時間」に切り替わる境目(時間)。これより短い時間は分・秒で書く */
export const HOURS_TEXT_FLOOR = 1;

/**
 * 1 時間以上として「n 時間」で書くか。境目は丸めた後の値で決める(duration で 60 分に丸まる値は「1時間」になるので、
 * 「1時間(1 時間)」と二重に書かないよう、時間の書き方にそろえる)。
 * 比の分母(AI の実働)が短いときの注意を出す境目もこれ(AI の実働が分・秒で書かれるときに出す。shortActive)
 */
export function asHours(h: number): boolean {
  return h >= HOURS_TEXT_FLOOR || Math.round(Math.round(h * 3600) / 60) >= HOURS_TEXT_FLOOR * 60;
}

/** 比の注意(比の分母の AI の実働の合計が 1 時間に届かないとき。比そのものは消さない) */
export const SHORT_ACTIVE_TEXT = 'AI の実働が短く、比は数十秒の違いで大きく動きます';

/** 表のセルに印と並べる、短い言葉(全文の SHORT_ACTIVE_TEXT は title と読み上げで) */
export const SHORT_ACTIVE_CELL = '実働が短い';

/**
 * 比の分母の AI の実働(時間)が短く、比に注意を添えるか(時間の書き方が分・秒になる値)。
 * 比を出す所(効いているか・AI 投入量 vs 推定人手工数・何が効くか)は、どこもこの判定で注意を出す。
 * 詳細ページの 1 セッションの比は Rust の effort_ratio.rs の short_active(同じ判定。境目の定数と言葉は parity で確かめる)
 */
export const shortActive = (h: number): boolean => !asHours(h);

/** 下限を掛けた比を出し、その分母(比の母集団の AI の実働)が短いか。集計の単位(全体・プロジェクト・群)の比の注意はこれで決める */
export function shortRatio(b: RatioInput, min: number = EFFORT_RATIO_MIN_SESSIONS): boolean {
  return gatedEffortRatio(b, min).ratio != null && shortActive(b.ratioBase.activeMs / H);
}

/**
 * 時間の値の表示(主役の枠・プロジェクト上位・タスクの組の棒の値と、比と並べる推定人手工数・AI の実働)。1 時間以上は「n 時間」(100 時間以上は整数、
 * それより小さいものは小数 1 桁)、1 時間未満は表や指標と同じ分・秒の書き方(duration。「9分」「8秒」)。同じ実働を、画面の場所によって
 * 「0.16 時間」と「10分」のように違う書き方で出さないため
 */
export function hoursText(h: number): string {
  if (!asHours(h)) return duration(h * H, '—');
  return `${hoursNum(h)} 時間`;
}

/**
 * 同じ物差しで並べる棒の値。1 時間未満の値は、並べた相手に 1 時間以上の値があれば、時間の単位を括弧で添える(「9分(0.16 時間)」)。
 * 棒の長さを読み比べるのに、単位のそろった数も見えるようにするため。丸めて 0 時間になるごく短い値には添えない(「8秒」だけ)
 */
export function hoursPairText(h: number, peers: readonly number[]): string {
  const t = hoursText(h);
  if (asHours(h) || !peers.some(asHours)) return t;
  const n = Math.round(h * 100) / 100;
  return n > 0 ? `${t}(${dec(n)} 時間)` : t;
}

/** 推定の幅「100〜300 時間」(丸めは hoursText の 1 時間以上と同じ) */
export function hoursRangeText(low: number, high: number): string {
  return `${hoursNum(low)}〜${hoursNum(high)} 時間`;
}

/**
 * 全体のうちの一部の時間「37.1 / 106.8 時間(35%)」(推定が覆う範囲を実働で見る)。1 時間以上は小数 1 桁(指標の実働時間の activeTotal と同じ桁。
 * 全体の値を指標と同じ数で読めるように)。全体が 1 時間未満なら、それぞれを hoursText で。note は割合の括弧の中に「。」で続ける補足
 */
export function hoursShareText(part: number, whole: number, note = ''): string {
  const p = note ? `${percent(part, whole)}。${note}` : percent(part, whole);
  const num = (h: number): string => dec(Math.abs(h) >= 1 ? Math.round(h * 10) / 10 : Math.round(h * 100) / 100);
  return asHours(whole) ? `${num(part)} / ${num(whole)} 時間(${p})` : `${hoursText(part)} / ${hoursText(whole)}(${p})`;
}

function hoursNum(h: number): string {
  const a = Math.abs(h);
  return dec(a >= 100 ? Math.round(h) : a >= 1 ? Math.round(h * 10) / 10 : Math.round(h * 100) / 100);
}
