// 操作への案内の文。ボタンがあるのは atlas serve から開いた画面だけなので、開き方で文を分ける
// (surface brief の EDIT MODE: 編集できないときは操作の代わりに 1 行の案内)。
export interface HintContext {
  /** serve から開き、操作できる */
  editable: boolean;
}

/** 案内する判定の値(工数と依頼ごとの採用は、1 回の判定にまとめた。どちらも同じ「判定」を選ぶ) */
export type JudgeTarget = '工数' | '依頼ごとの採用';

/** 判定の案内(文末の「。」まで) */
export function judgeHint(_target: JudgeTarget, c: HintContext): string {
  if (c.editable) return '右上の「判定する…」で「判定(工数と依頼ごとの採用)」を選ぶと実行できます。';
  return `atlas.bat で開いた画面の「判定する…」から実行できます(この共有用のファイルからは実行できません)。`;
}

/** 集計し直しの案内(文末の「。」まで) */
export function refreshHint(c: HintContext): string {
  if (c.editable) return '右上の「集計し直す」で入ります。';
  return 'atlas.bat で集計し直すと入ります。';
}
