// 「推定人手工数 ÷ AI の実働」の比。概況の「AI の効果(推定)」と「AI 投入量 vs 推定人手工数」の節で同じ値を出すため、ここで 1 回だけ決める。
import type { Bucket } from './aggregate.ts';
import { COMPARE_MIN_SESSIONS } from './compare.ts';
import { dec } from './format.ts';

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

/** 「9.1 倍」の形(小数 1 桁)。null は「—」 */
export const ratioText = (r: number | null): string => (r == null ? '—' : `${dec(Math.round(r * 10) / 10)} 倍`);

/** 比を出さないときの 1 文(「。」まで)。出すときは空 */
export function ratioWhyText(g: GatedRatio, humanSessions: number, min: number = EFFORT_RATIO_MIN_SESSIONS): string {
  if (g.why === 'few') return `判定済みが ${humanSessions} 件のため、比は出していません(下限 ${min} 件)。`;
  if (g.why === 'noActive') return '判定済みのセッションに実働の記録が無いため、比は出していません。';
  if (g.why === 'none') return '合計に入れる推定が無いため、比は出していません。';
  return '';
}

/**
 * 時間の値の表示(主役の枠とプロジェクト上位の棒の値)。100 時間以上は整数、それより小さいものは小数 1 桁、1 時間未満は小数 2 桁まで。
 * 棒の横に並べて大きさを読むための丸めで、表(集計明細・タスクの節)の小数 2 桁の値はそのまま
 */
export function hoursText(h: number): string {
  // 丸めて 0 になる小さな値を「0 時間」と書かない(0 と、ごく短い時間を分ける)
  if (h > 0 && h < 0.005) return '0.01 時間未満';
  return `${hoursNum(h)} 時間`;
}

/** 推定の幅「598〜1,255 時間」(丸めは hoursText と同じ) */
export function hoursRangeText(low: number, high: number): string {
  return `${hoursNum(low)}〜${hoursNum(high)} 時間`;
}

function hoursNum(h: number): string {
  const a = Math.abs(h);
  return dec(a >= 100 ? Math.round(h) : a >= 1 ? Math.round(h * 10) / 10 : Math.round(h * 100) / 100);
}
