# auto-cd-ripper

Dell DW316でCDをFLACへ取り込むWindowsネイティブのプロジェクト。**Phase 2を承認・マージ済み、Phase 3の最初の小さい実装をdraftレビューへ提出する段階**です。本人は2026-12-29に外部DB照合を延期するPhase 2選択肢Aを承認し、21:25 JST頃にPR #3のマージとPhase 3開始を別途承認しました。[Phase 2受入記録と残件](docs/PHASE2-CLOSEOUT.md)を参照。

**現在：DB復旧と独立した手動タグ経路をレビュー待ち。** [公式rate/RFCに基づく整理](docs/PHASE3-RATE-RECOVERY-DECISION.md)では旧HTTP/Retry-After不明を解消できず、現実装の再照会は保留。今は再起動を求めません。[手動fallback](docs/PHASE3-MANUAL-TAGGING.md)は本人確認済みのローカルrecordとTOC/source pinからコピーだけにタグを書く設計で、MusicBrainz一致・MBIDを偽装しません。検証は合成silence/架空recordのみ、通常manual-tag/tag/metadata CLIは封印。実private root/元音声/実metadata/bootには触れず、旧消費済み状態とAR/CTDB not-run/review-required/公開不可を維持。[一度の手動試験の準備](docs/PHASE3-MANUAL-TRIAL-PREPARATION.md)として、外部request pinからの独立照合と限定wrapperを追加。実行・本人への入力依頼はレビュー後です。以下は各段階の履歴です。

今回のPhase 3は、独立TOCからMusicBrainz Disc IDを計算し、架空のAPI応答から候補を厳格に判定する内部APIまでです。日本語・artist credits・複数discを保持し、曖昧・欠落・危険なWindows名は保留します。実サービスへの照会、実音声の読取り、カバー取得、タグ書込みはまだ行いません。[設計・一次資料・再現テスト・未検証点](docs/PHASE3-METADATA-SLICE.md)を参照。check/buildと242テストが合格しました。メタデータが一意でもAR/CTDB not-run、総合review-required、公開不可は変わりません。

PR #4の初回レビュー後、固定MusicBrainz GET専用のNode HTTPS transportを追加しました。[送信条件・閉鎖確認・注入テスト](docs/PHASE3-HTTPS-TRANSPORT.md)を参照。CLI／jobへの接続と実照会は別sliceです。実通信なしの追加46件を含むcheck/build／288テストが合格しました。実TLSやMusicBrainz接続の実証ではありません。

2026-12-30の次sliceでは、元jobと独立検証jobを明示hashで結び、新規private metadata jobに候補・応答を保存する入口を追加しました。[入力契約・保全・共有lease・制約](docs/PHASE3-METADATA-JOB.md)を参照。通常の`metadata`コマンドは**レビュー待ちで無効**で、入力やネットワークへ触れる前にexit 1を返します。注入fakeを使う同じ入口の30テストを追加し、check/build／318テスト合格。既存実音声・実通信は使用していません。

f0b46ddのレビュー後、固定専用rootのread-only Windows検査、単調時計とlease保持、各responseの先行耐久保存、receiptの完全性・候補再計算、private request準備を追加しました。[実照会前ゲートと具体的な次の条件](docs/PHASE3-LIVE-LOOKUP-GATES.md)を参照。check/build／350テスト合格。新規空テストrootは厳格DACL条件を満たさず**拒否**され、ACLは変更していません。`metadata-prepare`も通常CLIでは無効。実照会はまだ承認・実行していません。

その後、本人が08:48 JSTに限定試験Aを承認。**新規LocalAppData rootだけ**のACLを限定し、root／子dir／空fileの秘密性を確認しました。許可済み11曲の原本不変・hash/manifest/TOC照合とprivate request準備も完了。[承認済み準備結果と一度だけの入口](docs/PHASE3-AUTHORIZED-PREPARATION.md)を参照。check/build／366テスト合格。SIGINTと最大2 GETのscoped CLIを追加していますが、review-token未作成で保持中。実GETは0件のまま、Dotの短いレビュー待ちです。

bcac8f3レビューと本人のこのチャットでの直接承認後、一度だけbuilt CLIを起動しました。[実測結果](docs/PHASE3-FIRST-LOOKUP-RESULT.md)：最初のrequest処理が5秒期限で停止、HTTP status／候補は未取得、exit 1。実送信件数は不明（上限1 GET）、原本不変。証拠・once状態・recovery leaseを保全し、再試行せず停止しています。コードは変更せず、前回366テストを今回の実通信合格と扱いません。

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

抽出先は毎回新規jobとし、失敗・停止時も音声とログを保持します。ripのCtrl+Cは1回目に現在曲の終了を待ち、2回目に所有プロセスを強制停止。validateは1回目に現在ファイルを終えて次へ進まず、offline-arは1回目から所有read-only decoderへ中止要求を出して未完了の計算値を無効化します。

正常なrip／validate／offline-arでも、外部DB未照合ならexit 2＝review-requiredです。ローカルPhase 2完了として受け入れますが、fresh AR/CTDB一致や自動公開の許可にはしません。exit 1は失敗、3は停止、0はdevices／probeの読取り確認です。

終了確認とpipe回収には別々の期限があります。kill失敗・稼働不明・継承pipeの回収不能なら復旧記録と機器ロックを残し、次のnative処理を止めます。ロックを自動削除して再開しません。

テストは合成非音楽FLACだけを生成します。独立XiphツールをPATHまたはFLAC_TEST_EXE／METAFLAC_TEST_EXEへ設定してからnpm testを実行します。生成物・設定・実音声はGitへ追加しません。

実行結果・設定・設計理由は[Phase 2実装ノート](docs/PHASE2-MANUAL-CLI.md)を参照。[仕様](docs/SPEC.md)、[計画](docs/PLAN.md)、[Phase 1品質条件](docs/PHASE1-CLOSEOUT-RECOMMENDATION.md)を維持します。同じ許可済み11曲の独立検査・全hash一致を[実測済み](docs/PHASE2-INTEGRATION-RESULTS.md)。fresh外部照合は後続バックログへ延期し、review-required・自動公開不可を保ちます。

公式ARCUEのrepair取得・仮想paddingを避ける[AR v2計算](docs/PHASE2-AR-V2-OFFLINE.md)を、独立FLAC検査へ接続しました。`offline-ar --config local.config.json --input-job C:\RippingTrial\completed-job --offset 6` は数値だけを新規jobへ保存し、DB通信しません。保存済みPhase 1記録との11/11一致は歴史的証拠です。dad6ed9時点155テスト、仕上げ後はcheck/build/157テスト合格。[実測・制限](docs/PHASE2-OFFLINE-FLAC-RESULTS.md)を参照。今回の仕上げでは実音声・実機の再検証をしていません。

将来の目標は、CD識別→タグ・アート→安全なSMB公開→Navidrome再生→排出。後続フェーズは別途承認後に進めます。DRM回避や既存ライブラリの上書きは対象外です。

