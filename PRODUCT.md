# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

レポートは Vite + Svelte 5 を単一 HTML(`out/atlas.html`)にビルドし、`file://` でサーバ無しに開く。

## Users

- 主利用者: GitHub Copilot(デスクトップ autopilot / CLI / SDK)を主軸に複数プロジェクトを開発しており、自分の AI 活用を定量的に振り返りたい開発者。
- 二次読者: 利用者がレポートを見せる相手(上長、発表の聴衆など)。元セッションを知らず、結論だけを短い時間で読む。説明は 1 文で足り、詳しい読み方は畳んだ先と用語ページにあることが要る。
- 上長が知りたいこと: AI 活用の効果を、管理ツールのタスクごと・工程ごとに把握し、投資を続けるかと、どの作業にどのモデル・推論の強さ・拡張(skill・agent・MCP・hook)を当てるか、llm-wiki が役に立っているかを決める。物差しは浮いた工数(時間)・費用・成果物の量と質。人の評価には使わない。概況の最初の画面は、この順(効いているか → どこで効くか → 何が効くか → 信じてよいか)で答える。
- 閲覧環境は PC ブラウザが主。モバイルは崩れなければよい。

## Product Purpose

`~/.copilot` のセッションログ(events.jsonl、session-store.db 等)から、トークン使用量とコスト、skills / agents / hooks の利用、指示ファイルの注入、llm-wiki の参照、摩擦(compaction・abort・ask_user・permission・error)を **LLM を使わずに**抽出・集計し、プロジェクト別・期間別に可視化する。さらに「各タスクを人手でやった場合の工数」を LLM に推定させる評価バンドルを出し、外部 LLM(M365 Copilot 等)でもツール内(`copilot -p`)でも同じ形式 `judgments.json` で戻してレポートに合成する。

成功の定義: 各プロジェクトについて「AI にどれだけ投入し、どれだけの摩擦があり、人手比でどれだけ削減できたと推定されるか」が一画面で読め、絞り込みで根拠のセッションまで辿れること。

## Positioning

- ローカル完結。ログは手元で複製してから読み、元の `~/.copilot` を一切書き換えない(mtime 不変を E2E で保証)。
- Copilot の全クライアント(autopilot / cli / sdk / vscode)と、新旧のログ形式(usage_record の有無、skill の記録形式の違い)を一つの正規化レコードに揃える。
- 「集計(機械)」と「判定(LLM)」を分離し、判定は外部でも内部でも同じスキーマで往復できる。推定値は常に推定と明示する。

## Operating Context

- 入力: `~/.copilot`(Windows では `%USERPROFILE%\.copilot`)。Copilot が並行して書いている可能性がある。
- 実行: 集計して開くのは `atlas.bat`(snapshot → extract → vcs → metrics → export(セッション記録つき)→ serve)。起動後の操作(集計し直す・工数の判定・記録と全文記録の表示・メモ)は serve の画面から。判定は確認ダイアログ(件数・バックエンド・AI クレジットの消費)を通す。細かい指定と全件の全文記録はコマンド(docs/cli.md)。
- 出力: `out/atlas.html`(単一ファイル、集計と要約のみ埋め込み)、`out/sessions/<id>.html`(詳細)、`out/sessions.json` / `metrics.json` / `bundle/` / `judgments.json`。
- 共有: HTML をそのまま相手に渡す。名前やパスを伏せる機能は持たない(渡す前に利用者が中身を確かめる)。

## Capabilities and Constraints

- 実データは数百セッション・数百 MB 規模になりうる。入力トークンが分かるのは一部のセッションだけで、出力のみ・記録なしのセッションが多い。この欠測を UI で隠さない。
- HTML に生イベントは埋め込まない(サイズ上限の目安 5MB)。`file://` でも開けるよう、集計のデータは HTML に埋め込む(fetch で読み込まない。serve から開いた画面だけが API を呼ぶ)。
- フィルタ軸: プロジェクト、期間、クライアント、モデル、ブランチ、タスク分類(judgments があれば)、入力トークン記録の有無。
- 用語: nano AIU(AI クレジットの内部単位)、compaction(文脈圧縮)、skill / agent / hook(Copilot の拡張機構)、指示ファイル(AGENTS.md / CLAUDE.md / copilot-instructions.md)、llm-wiki(利用者の個人ナレッジ vault。名前と形式は設定で指定する)。
- 判定バックエンドは既存サブスク内(`copilot -p`)を既定にし、従量課金は明示指定のみ。
- 費用: AIU を金額にするときは、1 AIU を 1 GitHub AI クレジット($0.01。公式の課金の文書に明記)とみなした定価換算の目安として USD で出す。nano AIU と AI クレジットの対応は公式に明記が無く(SDK の文書は「便宜上 10 億で割る」とだけ書く)、プランに含まれる枠や割引も引かないので、実際の請求額ではないと画面に書く。利用者に単価を入力させない。
- 未決: 判定結果の品質をどう検証するか(人手評価との突合せ)。

## Evidence on Hand

- 実データ一式(手元のみ、リポジトリには入れない)。
- テスト時に架空の値だけで生成する fixture(`scripts/synthetic-fixtures.ts` → `.fixtures/`。リポジトリには置かない)と、既知のイベント種別名の一覧(`crates/atlas-core/src/event_types.rs`)。
- 集計の実出力 `out/live/sessions.json` / `metrics.json`(gitignore)。
- 存在しないもの: 人手工数の実測値、利用者の声、ベンチマーク。これらを捏造しない。

## Product Principles

1. 欠測を隠さない。推定は推定、記録なしは記録なしと表示する。
2. 元データを汚さない。読むだけ、複製してから開く。
3. 一画面で全体 → 絞り込み → 根拠のセッション、の順に辿れる。
4. 共有可能。文脈を知らない読者が用語の説明を見つけられる。
5. 判定(LLM)は差し替え可能で、集計(機械)の正しさに依存させない。

## Brand Commitments

- 見た目は、利用状況の分析ダッシュボードの定番に揃える(2026-11-29 に利用者が決めた)。独自の世界観より、読み慣れた形を高い水準で作ることを優先する。並べて見劣りしない相手は Vercel Analytics、Linear Insights、GitHub Copilot の利用状況ダッシュボード、Claude Code の analytics。
- 記録された値・推定の値・欠測を、どのグラフでも同じ描き分けで示す(Product Principles の 1)。

## Accessibility & Inclusion

ライト/ダーク両対応。色だけに頼らない(凡例・ラベル・パターン)。キーボードでフィルタ操作ができること。日本語 UI、数値は桁区切り。
