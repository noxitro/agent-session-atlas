// 判定結果(judgments.json)の表示ラベル。atlas.html と詳細ページで共用する。
import { dateTime, int } from './format.ts';
import type { SessionSummary } from './types.ts';

export const CATEGORY_LABEL: Record<string, string> = {
  feature: '機能追加',
  bugfix: '不具合修正',
  investigation: '調査・質問',
  refactor: 'リファクタリング',
  docs: '文書',
  ops: '環境・運用',
  other: 'その他',
};

export function categoryLabel(c: string | null | undefined): string {
  if (!c) return '未分類';
  return CATEGORY_LABEL[c] ?? c;
}

const EFFECT_LABEL: Record<string, string> = {
  '-2': '明確に悪影響',
  '-1': 'やや悪影響',
  '0': '影響なし・未使用',
  '1': 'やや役立った',
  '2': '明確に役立った',
};

export function effectLabel(score: number | null | undefined): string {
  if (score == null) return '記録なし';
  const s = score > 0 ? `+${score}` : String(score);
  return `${s}(${EFFECT_LABEL[String(score)] ?? '範囲外'})`;
}

/** 確信度(0〜1)を「確信度 60%」に */
export function confidenceLabel(c: number | null | undefined): string {
  return c == null ? '確信度 不明' : `確信度 ${Math.round(c * 100)}%`;
}

export const BACKEND_LABEL: Record<string, string> = {
  external: '外部 LLM(取り込み)',
  'copilot-cli': 'copilot -p',
  opencode: 'opencode',
  anthropic: 'Anthropic API',
};

export function backendLabel(b: string | null | undefined): string {
  if (!b) return '不明';
  return BACKEND_LABEL[b] ?? b;
}

/** 判定の出所(バックエンドとモデル)ごとの件数。unrecorded は、項目ごとの出所の記録が無い古い判定の件数 */
export interface JudgmentOrigins {
  rows: { backend: string | null; model: string | null; n: number }[];
  unrecorded: number;
}

/**
 * 表示中の判定済みセッション(推定人手工数のあるもの。確信度の低い推定も含む)の、判定の出所ごとの件数。
 * 出所は各判定の記録(項目の judge)から読む。項目に judge が無い古い判定は、バックエンドとモデルがファイル全体の値(最後に書き込んだ回)で
 * そのセッションのものとは限らないので数えず、unrecorded に数える(項目の judge は日時を必ず持つので、日時の有無で見分ける)
 */
export function judgmentOrigins(sessions: readonly Pick<SessionSummary, 'judgment'>[]): JudgmentOrigins {
  const rows = new Map<string, JudgmentOrigins['rows'][number]>();
  let unrecorded = 0;
  for (const s of sessions) {
    const j = s.judgment;
    if (j?.hours == null) continue;
    if (!j.ranAt) {
      unrecorded++;
      continue;
    }
    const backend = j.backend || null;
    const model = j.model || null;
    const key = JSON.stringify([backend, model]);
    const r = rows.get(key);
    if (r) r.n++;
    else rows.set(key, { backend, model, n: 1 });
  }
  return { rows: [...rows.values()].sort((a, b) => b.n - a.n || backendLabel(a.backend).localeCompare(backendLabel(b.backend)) || (a.model ?? '').localeCompare(b.model ?? '')), unrecorded };
}

/** 判定の出所の 1 行。「判定: 外部 LLM(取り込み)・m365 58 件、copilot -p 12 件」。項目ごとの出所が無い古い判定は、ファイル全体の値に「最後の判定:」を付ける */
export function judgmentOriginText(o: JudgmentOrigins, meta: { backend: string | null; model: string | null; ranAt: string | null }): string {
  const last = `最後の判定: ${backendLabel(meta.backend)}${meta.model ? `・${meta.model}` : ''}${meta.ranAt ? `・${dateTime(meta.ranAt)}` : ''}`;
  if (o.rows.length === 0) return last;
  const rows = o.rows.map((r) => `${backendLabel(r.backend)}${r.model ? `・${r.model}` : ''} ${int(r.n)} 件`).join('、');
  return `判定: ${rows}${o.unrecorded > 0 ? `、出所の記録が無い ${int(o.unrecorded)} 件(${last})` : ''}`;
}
