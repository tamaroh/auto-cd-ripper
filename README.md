# auto-cd-ripper

Dell DW316でCDをFLACへ取り込むWindowsネイティブのプロジェクト。現在は**Phase 2の手動CLIを実装中**。Phase 1は本人承認済みで、freaccmd 1.1.7を品質基準Aのもと条件付き採用しています。

最初の実装は、機器・独立TOC確認、単曲プロセス、全FLACデコードと長さ検査、新規ローカルstagingと停止・保全です。タグ付け、排出、監視・常駐化、SMB／Navidromeへの公開は未実装です。オンライン外部照合もこの初回sliceにはなく、実rip/validateがローカル検査に合格してもreview-requiredを返します。

## 準備と確認

Windows、Node 24 LTS、npm、および別途配置したPhase 1確認済みのfre:ac portable／libdiscid／Xiph flac・metaflacを使用します。バイナリは同梱しません。

```powershell
npm ci --ignore-scripts
npm run check
npm run build
node dist/cli.js --help
node dist/cli.js devices
```

config.example.jsonをlocal.config.jsonへコピーし、機器の正確なPNPDeviceID、ツールの絶対パス、専用ローカルstagingRoot、許可済みCDの独立TOCを設定してください。例のTOCは合成テスト用のダミーです。まず読み取り確認だけを行います。

MVPの抽出対象は、光学ドライブが1台だけで、確認済みDW316型・PNP機器・engine列挙が一意に対応する場合に限定します。複数ドライブ、列挙や機器の変化、不明な対応は拒否します。portableは許可リスト21ファイルだけをコピーし、元フォルダーの任意の私有ファイルを持ち込みません。

```powershell
node dist/cli.js probe --config local.config.json
# 実CDの使用許可とTOC一致を確認した後だけ実行
node dist/cli.js rip --config local.config.json
```

既存出力は再利用せず、失敗・停止時も音声とログを保持します。Ctrl+Cの1回目は現在曲の終了を待つ通常停止、2回目は起動プロセスの強制停止です。終了値0だけで音質を証明しません。

終了確認とpipe回収には別々の期限があります。kill失敗・稼働不明・継承pipeの回収不能なら復旧記録と機器ロックを残し、次のnative処理を止めます。ロックを自動削除して再開しません。

テストは合成非音楽FLACだけを生成します。独立XiphツールをPATHまたはFLAC_TEST_EXE／METAFLAC_TEST_EXEへ設定してからnpm testを実行します。生成物・設定・実音声はGitへ追加しません。

実行結果、終了値、設計理由、未検証点は[Phase 2実装ノート](docs/PHASE2-MANUAL-CLI.md)を参照。[仕様](docs/SPEC.md)、[計画・承認記録](docs/PLAN.md)、[Phase 1条件付き採用の条件](docs/PHASE1-CLOSEOUT-RECOMMENDATION.md)も維持します。安全修正後のprobeと、同じ許可済みCDの全11曲のローカル検査・Phase 1出力との全hash一致を[実機結合で確認](docs/PHASE2-INTEGRATION-RESULTS.md)しました。オンライン照合は未実装でreview-requiredのまま、Phase 2全体の完了ではありません。

外部照合では、公式ARCUEのrepair取得・仮想paddingを避ける[AR v2計算](docs/PHASE2-AR-V2-OFFLINE.md)を、既存FLACの独立全デコード・完全TOC長・MD5・前後hashへ接続しました。`offline-ar --config local.config.json --input-job C:\RippingTrial\completed-job --offset 6` は数値だけを新規jobへ保存し、DB通信しません。同じ許可済み11曲で1回計算し、保存済みPhase 1のv2値と全曲一致。check/build/155テスト合格。[実装・実測・制限](docs/PHASE2-OFFLINE-FLAC-RESULTS.md)を参照。CTDBと総合外部判定はnot-run／review-requiredのままです。

将来の目標は、CD識別→タグ・アート→安全なSMB公開→Navidrome再生→排出。後続フェーズは別途承認後に進めます。DRM回避や既存ライブラリの上書きは対象外です。

