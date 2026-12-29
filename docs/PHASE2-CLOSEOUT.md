# Phase 2：ローカルCLIの受入と仕上げ

2026-12-29、20:52 JST頃に本人がSlackで選択肢A（外部DB照合を延期し、ローカル検査とチェックサム計算でPhase 2を区切る）を明示承認したとDotから連絡された。Phase 1の品質方針Aを維持した上でのPhase 2受入範囲の決定である。この時点のdraftレビュー待ちは履歴となり、同日21:25 JST頃に本人がPR #3マージとPhase 3開始を別途承認。squash main `229d000c9e67d2edf700003c591b25358982ac9b`を確認した。以下の157テスト・実測・未検証事項はPhase 2完了時点の記録として保持する。Phase 3の最初の範囲は[別記](PHASE3-METADATA-SLICE.md)し、fresh照合未実施・公開不可は維持する。

## 今回の合否基準と証拠

| ローカルPhase 2の必須条件 | 結果・証拠 |
|---|---|
| 手動CLIで許可済み盤だけを同定し、新規ローカルstagingへ全曲抽出 | 実測済み11曲。毎曲直前の機器／独立TOC／engine対応と出力を記録。[実機結合結果](PHASE2-INTEGRATION-RESULTS.md) |
| 形式・全PCMデコード・MD5・全曲数・各曲の独立TOC完全長・診断を別検査 | 全11曲合格。Phase 1出力とのPCM／FLAC hash一致。exit 0や外部一致だけで不足を成功にしない |
| 既存FLACを変更せずAR v2数値を計算し、入力と元job・TOC・offsetを結び付ける | offline-arを1回実測。全入力／4manifest／toolの前後snapshot不変。保存済みPhase 1 v2値と11/11一致。[詳細と歴史的比較](PHASE2-OFFLINE-FLAC-RESULTS.md) |
| 失敗・中止・期限・稼働不明で成功扱いせず、既存／部分出力とログを保全 | 所有プロセスの期限／pipe／停止競合、部分保全、未知processのlock保持、原入力不変を合成回帰で確認。実機で未確認の範囲は下記のまま |
| CLIの終了値とオフライン結果を明確にする | offline-arの実測native exit 2を直接捕捉。calculationValid=trueでも総合review-required、AR/CTDB not-run。自動公開不可 |
| strict型検査・build・合成非音楽回帰を維持 | 最終check/build、10ファイル157テスト合格。dad6ed9時点の155件に停止境界2件を追加。CI合格ではなくローカル結果 |

この受入基準は満たした。fresh AR/CTDB照合は必須条件から外し、明示した後続バックログへ延期する。過去ログ一致をfresh DB matchへ変更しない。全盤jobの状態をvalidatedへ変更するコードや、公開機能も追加しない。Phase 2のローカル受入と、外部照合済み／公開済みという全体成功は別の状態である。

## 手動CLIと終了値

Node 24 LTS、npm、別途確認済みのfre:ac／libdiscid／Xiph flac・metaflacが必要。バイナリは同梱しない。[設定と起動方法](PHASE2-MANUAL-CLI.md)に従って私有local.config.jsonへ固定機器・許可済み独立TOC・専用stagingを設定する。

```powershell
npm ci --ignore-scripts
npm run check
npm run build
node dist/cli.js --help

# 読取り同定。実媒体は本人の使用許可が必要。
node dist/cli.js probe --config local.config.json
# 新たな抽出を行う場合だけ。今回の仕上げでは実行しない。
node dist/cli.js rip --config local.config.json
# 既存の完了jobから数値だけ。今回の仕上げでは再実行しない。
node dist/cli.js offline-ar --config local.config.json --input-job C:\RippingTrial\completed-job --offset 6
$cliExitCode = $LASTEXITCODE
Write-Output "Native CLI exit=$cliExitCode"
```

| exit | 現在のCLIでの意味 |
|---:|---|
| 0 | devices／probeの読取り確認に成功 |
| 1 | 失敗、不完全、期限超過、識別不一致など。ローカル受入の正常実行には数えない |
| 2 | review-required。正常なrip／validate／offline-arでも、外部DB未照合のためこの値。ローカル基準を満たしてよいが公開の許可ではない |
| 3 | 停止要求を記録。完全な個別ファイルが残っていても全盤完了とはしない |

PowerShellのshell終了値とnative値は分け、必要なら直後のLASTEXITCODEを記録する。初回ripのnative終了値未記録という限界は既存実測文書に残す。offline-arでの直接捕捉を、初回ripの観測へ遡及しない。

| コマンド | 最初のCtrl+C | 2回目 |
|---|---|---|
| rip | 現在曲の自然終了を待ち、次曲を起動しない | 所有プロセスだけを強制停止 |
| validate | 現在ファイルの検査終了を待ち、次ファイルへ進まない | 所有読取プロセスだけを強制停止 |
| offline-ar | 所有read-only decoderへ中止要求。未完了の計算値を無効化 | 同じ中止状態を維持。別PIDは触らない |

CLIのSIGINT handlerをビルド済み入口で注入する合成回帰を追加した。物理キー／Windows consoleへの実配送を検証したとはしない。recovery-requiredや残留lockがあれば自動削除・再開せず、jobとプロセス状態を確認する。

## 学習用の設計要約と自己レビュー

外部ツールのexitは「プロセスの終了」、TOC／全デコード／PCM MD5は「保存内容の整合性」、AR数値は「比較用の数値」、DB matchは「外部証拠」、公開は「ライブラリへの反映」を示す。別々に判定することで、短い有効FLACや歴史的な一致が他の不合格を隠さない。

純粋な算式・判定と、機器／プロセス／ファイルのadapterを分離した。期限後の稼働不明では復旧情報とlockを残し、判明していない状態を成功へ進めない。自己レビューでvalidateが停止後も次ファイルへ進む箇所を修正し、ヘルプをコマンド別にした。原入力不変・独立TOC長／MD5・失敗／中止保全の既存回帰は維持。仕上げでは合成fixtureとC: DriveInfoだけを使い、実音声再デコード、実機再rip、DB通信は行っていない。

## 繰り越す制限と後続バックログ

ローカルPhase 2の未合格条件として残すものではなく、現在の機能の限界として維持する。実キーCtrl+C隔離、任意の実freaccmd非ゼロ部分書込み、親クラッシュ／停電／journalのクラッシュ整合性、敵対的差替えの原子的防止、別stagingRootを跨ぐ排他は未証明。実データCD・困難盤・9曲目のプレイヤー原因も未検証。通常は境界停止を使い、未知状態を自動再開しない。

外部照合は別途レビュー・承認後のバックログとする。

- 独自AR clientの事前合意、HTTPS endpoint互換性、通信先／redirect／上限／終了確認の実transport検証。
- CTDBのchecksumだけを取得する経路、parity／repair／Submitへ入らない保証。
- 承認済み既製アプリの安全なAR-only・read-only・対象限定・無補填の経路。PerfectTUNESは資料上の候補に留め、まだ実行可と判断していない。
- fresh照合とローカル検査の結合、ARだけで総合matchedとするかの判断。公開閾値の承認はさらに別。

Phase 3、タグ、常駐／自動排出、SMB公開、恒久設定、Full access、main直接変更、マージへは進まない。仕上げを同じdraft PRへ記録し、最終レビュー待ちで停止する。
