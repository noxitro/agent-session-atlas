// 「推定人手工数 ÷ AI の実働」の比。概況の「AI の効果(推定)」と「AI 投入量 vs 推定人手工数」の節で同じ値を出すため、ここで 1 回だけ決める。
import type { Bucket } from './aggregate.ts';
import { COMPARE_MIN_SESSIONS } from './compare.ts';
import { dec, duration } from './format.ts';

/**
 * 比を出す、合計に入れた判定済みセッション(humanSessions)の数の下限。
 * 新しい数を作らず、「比べる」が割合と平均を出す件数(COMPARE_MIN_SESSIONS)を使う。「モデルと推論強度の効果」が
 * 1 AIU あたりの推定人手工数を出す件数(lib/model-value.ts の MIN_SESSIONS)も同じ数で、推定人手工数をほかの量で割る比として意味がいちばん近い。
 * 1〜数件の比は、その数件の推定でほぼ決まってしまうので、大きな字で出さない
 */
export const EFFORT_RATIO_MIN_SESSIONS = COMPARE_MIN_SESSIONS;

type RatioInput = Pick<Bucket, 'humanHours' | 'humanSessions' | 'judgedAi'>;

/** 推定人手工数 ÷ 同じセッションの AI の実働(時間)。実働が分かる判定済みセッションが無ければ null。下限は見ない */
export function effortRatio(b: RatioInput): number | null {
  const ai = b.judgedAi;
  if (ai.activeKnown === 0 || ai.activeMs <= 0) return null;
  return b.humanHours / (ai.activeMs / 3_600_000);
}

/** 比を出すか、出さない理由(few: 合計に入れた判定済みが下限に届かない / noActive: 実働の記録が無い / none: 合計に入れた判定済みが無い) */
export type GatedRatio = { ratio: number; why: null } | { ratio: null; why: 'none' | 'few' | 'noActive' };

/** 下限を掛けた比。画面の比はどこもこれを使う(同じページで、出す所と出さない所が食い違わないように) */
export function gatedEffortRatio(b: RatioInput, min: number = EFFORT_RATIO_MIN_SESSIONS): GatedRatio {
  if (b.humanSessions === 0) return { ratio: null, why: 'none' };
  if (b.humanSessions < min) return { ratio: null, why: 'few' };
  const r = effortRatio(b);
  return r == null ? { ratio: null, why: 'noActive' } : { ratio: r, why: null };
}

/** 数と単位の間の、改行しない空白(「約 20 倍」が「約 20 / 倍」と割れないように) */
const NB = ' ';

/**
 * 比の数(10 以上は整数、10 未満は小数 1 桁)。推定に幅があるので、それより細かい桁は意味を持たない
 */
function ratioNum(r: number): string {
  return dec(r >= 10 ? Math.round(r) : Math.round(r * 10) / 10);
}

/** 「約 20 倍」「約 5.5 倍」の形(推定の比なので「約」を付ける)。null は「—」 */
export const ratioText = (r: number | null): string => (r == null ? '—' : `約${NB}${ratioNum(r)}${NB}倍`);

/**
 * 比の幅: 推定の幅の下端・上端(humanLow・humanHigh)を、同じ AI の実働で割ったもの。実働の記録が無ければ null。
 * 比そのものと同じく、下限を掛けたうえで使う(gatedEffortRatio が比を出すときだけ)
 */
export function effortRatioRange(b: RatioInput & Pick<Bucket, 'humanLow' | 'humanHigh'>): { low: number; high: number } | null {
  const ai = b.judgedAi;
  if (ai.activeKnown === 0 || ai.activeMs <= 0) return null;
  const h = ai.activeMs / 3_600_000;
  return { low: b.humanLow / h, high: b.humanHigh / h };
}

/** 「幅 約 10〜30 倍」の形(丸めは ratioText と同じ)。null は空 */
export const ratioRangeText = (r: { low: number; high: number } | null): string => (r == null ? '' : `幅${NB}約${NB}${ratioNum(r.low)}〜${ratioNum(r.high)}${NB}倍`);

/** 比を出さないときの 1 文(「。」まで)。出すときは空。件数は合計に入れた推定の数(推定が覆う範囲の「判定済み」とは別の数なので、言葉を分ける) */
export function ratioWhyText(g: GatedRatio, humanSessions: number, min: number = EFFORT_RATIO_MIN_SESSIONS): string {
  if (g.why === 'few') return `合計に入れた推定が ${humanSessions} 件のため、比は出していません(下限 ${min} 件)。`;
  if (g.why === 'noActive') return '判定済みのセッションに実働の記録が無いため、比は出していません。';
  if (g.why === 'none') return '合計に入れる推定が無いため、比は出していません。';
  return '';
}

/**
 * 時間の値の表示(主役の枠・プロジェクト上位・タスクの組の棒の値)。1 時間以上は「n 時間」(100 時間以上は整数、それより小さいものは小数 1 桁)、
 * 1 時間未満は表や指標と同じ分・秒の書き方(duration。「9分」「8秒」)。同じ実働を、画面の場所によって「0.16 時間」と「10分」のように
 * 違う書き方で出さないため
 */
export function hoursText(h: number): string {
  if (h < 1) return duration(h * 3_600_000, '—');
  return `${hoursNum(h)} 時間`;
}

/**
 * 同じ物差しで並べる棒の値。1 時間未満の値は、並べた相手に 1 時間以上の値があれば、時間の単位を括弧で添える(「9分(0.16 時間)」)。
 * 棒の長さを読み比べるのに、単位のそろった数も見えるようにするため。丸めて 0 時間になるごく短い値には添えない(「8秒」だけ)
 */
export function hoursPairText(h: number, peers: readonly number[]): string {
  const t = hoursText(h);
  if (h >= 1 || !peers.some((p) => p >= 1)) return t;
  const n = Math.round(h * 100) / 100;
  return n > 0 ? `${t}(${dec(n)} 時間)` : t;
}

/** 推定の幅「100〜300 時間」(丸めは hoursText の 1 時間以上と同じ) */
export function hoursRangeText(low: number, high: number): string {
  return `${hoursNum(low)}〜${hoursNum(high)} 時間`;
}

function hoursNum(h: number): string {
  const a = Math.abs(h);
  return dec(a >= 100 ? Math.round(h) : a >= 1 ? Math.round(h * 10) / 10 : Math.round(h * 100) / 100);
}
