// AI の費用(定価換算の目安)。AIU(nano AIU ÷ 10^9)を、1 AIU = 1 GitHub AI クレジットとみなして USD にする。
// プランに含まれる枠や割引は引かないので、実際の請求額ではない(画面と用語の説明にそう書く)。利用者に単価を入力させない。
// 母集団の決め方(どのセッションの AIU を足すか)は呼ぶ側が渡す。AIU の記録が無いセッションは足さず、件数だけ数える
import { isLowConfidence } from './aggregate.ts';
import { COMPARE_MIN_SESSIONS } from './compare.ts';
import type { SessionSummary } from './types.ts';

/**
 * 1 AIU の USD の単価。GitHub の公式の課金の文書(https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing、
 * 2026-11-29 に確かめた)の「1 AI credit = $0.01 USD」から、1 AIU を 1 AI クレジットとみなした値。
 * nano AIU と AI クレジットの対応は公式に明記が無い(SDK の文書は「便宜上 10 億で割る」とだけ書く)ので、目安として使う
 */
export const USD_PER_AIU = 0.01;

/** nano AIU → AIU */
export const aiuOfNano = (nano: number): number => nano / 1e9;

/** AIU → USD(定価換算の目安) */
export const usdOfAiu = (aiu: number): number => aiu * USD_PER_AIU;

const usdFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 「$123.45」の形。0 より大きく 1 セント未満は「$0.01 未満」(0 に丸めて費用が無いと読ませない)。null は「—」 */
export function usdText(usd: number | null | undefined): string {
  if (usd == null || Number.isNaN(usd)) return '—';
  if (usd > 0 && usd < 0.005) return '$0.01 未満';
  return `$${usdFmt.format(usd)}`;
}

/** 費用を数えるのに使うセッションの項目 */
export type CostSession = Pick<SessionSummary, 'tokens'>;

/** 母集団の費用の合計と、記録の内訳 */
export interface CostTally {
  /** 母集団のセッションの数(等分の重みが 0 のものは入れない) */
  sessions: number;
  /** そのうち AIU の記録があるもの(足したもの) */
  withAiu: number;
  /** AIU の記録が無く、premium request だけあるもの(古い課金のセッション。金額にしない) */
  premiumOnly: number;
  /** AIU も premium request も記録が無いもの */
  noRecord: number;
  /** 足した AIU(等分の重みを掛けたもの) */
  aiu: number;
  /** 足した AIU の定価換算(USD)。足したセッションが無ければ null */
  usd: number | null;
}

/**
 * セッションの AIU を足して USD にする。share を渡すと、セッションごとの重み(タスクの等分。0〜1)を掛けて足す(重みが 0 のセッションは母集団に入れない)。
 * AIU の記録が無いセッションは足さず、premium request だけのものと記録が無いものを分けて数える
 */
export function costTally<T extends CostSession>(sessions: readonly T[], share: (s: T) => number = () => 1): CostTally {
  const t: CostTally = { sessions: 0, withAiu: 0, premiumOnly: 0, noRecord: 0, aiu: 0, usd: null };
  for (const s of sessions) {
    const w = share(s);
    if (!(w > 0)) continue;
    t.sessions++;
    const nano = s.tokens.nanoAiu;
    if (nano != null) {
      t.withAiu++;
      t.aiu += aiuOfNano(nano) * w;
    } else if (s.tokens.premiumRequests != null) t.premiumOnly++;
    else t.noRecord++;
  }
  t.usd = t.withAiu > 0 ? usdOfAiu(t.aiu) : null;
  return t;
}

/** 推定人手 1 時間あたりの AI の費用 */
export interface CostPerHour {
  /** 推定人手工数(合計に入れるもの)と AIU の記録の両方があるセッションの数 */
  sessions: number;
  /** そのセッションの推定人手工数(時間。等分の重みを掛けたもの) */
  hours: number;
  /** そのセッションの AI の費用(USD。等分の重みを掛けたもの) */
  usd: number;
  /** usd ÷ hours。セッションが下限に届かない・推定人手工数が 0 なら null */
  perHour: number | null;
  /** 出さない理由(few: 下限に届かない、none: 該当なし、zero: 推定人手工数の合計が 0 時間)。出すときは null */
  why: 'few' | 'none' | 'zero' | null;
  /** 出す下限(COMPARE_MIN_SESSIONS) */
  min: number;
}

/**
 * 推定人手 1 時間あたりの AI の費用。推定人手工数(確信度の低い推定を除く)と AIU の記録の両方があるセッションだけで、
 * 費用の合計 ÷ 推定人手工数の合計。件数が COMPARE_MIN_SESSIONS に届かなければ出さない(新しい下限は作らない)
 */
export function costPerHumanHour<T extends CostSession & Pick<SessionSummary, 'judgment'>>(sessions: readonly T[], share: (s: T) => number = () => 1): CostPerHour {
  let n = 0;
  let hours = 0;
  let usd = 0;
  for (const s of sessions) {
    const w = share(s);
    if (!(w > 0)) continue;
    const j = s.judgment;
    const nano = s.tokens.nanoAiu;
    if (j?.hours == null || isLowConfidence(j) || nano == null) continue;
    n++;
    hours += j.hours * w;
    usd += usdOfAiu(aiuOfNano(nano)) * w;
  }
  const min = COMPARE_MIN_SESSIONS;
  if (n === 0) return { sessions: n, hours, usd, perHour: null, why: 'none', min };
  if (n < min) return { sessions: n, hours, usd, perHour: null, why: 'few', min };
  if (hours <= 0) return { sessions: n, hours, usd, perHour: null, why: 'zero', min };
  return { sessions: n, hours, usd, perHour: usd / hours, why: null, min };
}

/**
 * 推定人手 1 時間あたりの費用を出さないときの理由の 1 文(「。」は付けない)。出すときは、何で割ったかの 1 文。
 * scope は母集団の言い方(「比の母集団(推定と実働の記録の両方がある 12 セッション)」など)
 */
export function perHourText(p: CostPerHour, scope: string, int: (n: number) => string): string {
  if (p.why === 'none') return `${scope}に、推定人手工数と AIU の記録の両方があるセッションが無いので出していません`;
  if (p.why === 'few') return `${scope}のうち、推定人手工数と AIU の記録の両方があるセッションが ${int(p.sessions)} 件で、下限 ${int(p.min)} 件に届かないので出していません`;
  if (p.why === 'zero') return `${scope}のうち、推定人手工数と AIU の記録の両方がある ${int(p.sessions)} セッションの推定人手工数の合計が 0 時間なので出していません`;
  return `${scope}のうち、推定人手工数と AIU の記録の両方がある ${int(p.sessions)} セッションの、費用 ÷ 推定人手工数`;
}

/**
 * 主役の枠の「推定人手 1 時間あたりの AI の費用」の値の下の短い 1 行(「。」なし)。出すときは何件で割ったか、出さないときは理由。
 * 比の母集団のうちの何件か・下限の文の全文(perHourText)は「信じてよいか」の AIU の行に置く
 */
export function perHourShortText(p: CostPerHour, int: (n: number) => string): string {
  if (p.why === 'none') return '推定と AIU の両方があるセッションがありません';
  if (p.why === 'few') return `推定と AIU の両方がある ${int(p.sessions)} セッションで、下限 ${int(p.min)} 件に届きません`;
  if (p.why === 'zero') return `推定と AIU の両方がある ${int(p.sessions)} セッションの推定が計 0 時間です`;
  return `推定と AIU の両方がある ${int(p.sessions)} セッション`;
}

/** 費用の記録が一部だけか(AIU の記録が無いセッションがある。額は実際より少なく出る) */
export const costPartial = (t: Pick<CostTally, 'sessions' | 'withAiu'>): boolean => t.withAiu < t.sessions;

/** 費用の記録が一部だけのときの注意の言葉 */
export const COST_PARTIAL_TEXT = '記録が一部だけなので、実際より少なく出ます';

/** 主役の枠の費用の値の下に、記録の内訳と並べる短い注意の言葉(記録が一部だけのとき) */
export const COST_PARTIAL_SHORT = '実際より少なく出ます';

/**
 * 主役の枠の費用の値の下の短い 1 行(「。」なし)。「AIU の記録がある k / n セッション分」、全部にあれば「AIU の記録がある全 n セッション分」。
 * premium request だけのセッションの数は「信じてよいか」の AIU の行に置く
 */
export function costScopeShortText(t: Pick<CostTally, 'sessions' | 'withAiu'>, int: (n: number) => string): string {
  if (t.sessions === 0) return 'セッションがありません';
  return t.withAiu < t.sessions ? `AIU の記録がある ${int(t.withAiu)} / ${int(t.sessions)} セッション分` : `AIU の記録がある全 ${int(t.sessions)} セッション分`;
}

/**
 * 「推定人手工数 ÷ AI の実働」の比の母集団と同じセッション(合計に入れる推定と、実働の記録の両方があるもの。集計の ratioBase と同じ決め方)。
 * セッションが主役のときの「推定人手 1 時間あたりの AI の費用」は、このセッションで数える(費用の主の額は、表示中のセッション全体の AIU)
 */
export function ratioBaseSessions<T extends Pick<SessionSummary, 'judgment' | 'activeMs'>>(sessions: readonly T[]): T[] {
  return sessions.filter((s) => s.judgment?.hours != null && !isLowConfidence(s.judgment) && s.activeMs != null);
}
