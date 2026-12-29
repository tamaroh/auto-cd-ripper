# Phase 2：既存FLACとオフラインAR v2の結合

この文書はdad6ed9時点の実装・155テスト・1回の実計算の記録。以後、本人がローカル基準でPhase 2を区切ることを承認し、[仕上げ・受入記録](PHASE2-CLOSEOUT.md)を追加した。外部照合は延期、review-requiredを維持し、仕上げ時に実音声を再計算していない。

2026-12-29。Dotの7a05fc3レビュー後、独立FLAC検査とオフライン算式の接続だけを実装した。許可済みPhase 2出力11曲でoffset +6を**1回**計算し、全ローカル条件が合格。保存済みPhase 1の同一入力に対応するv2値とも11/11一致した。新しいDB照合ではなく、総合statusはreview-required、AR/CTDBはnot-runのまま。

## 入口と判定

```powershell
# 許可済み完了jobと、その独立TOCを持つ私有設定を指定する。
node dist/cli.js offline-ar --config local.config.json --input-job C:\RippingTrial\completed-job --offset 6
$offlineExitCode = $LASTEXITCODE
Write-Output "Native offline exit=$offlineExitCode"
exit $offlineExitCode
```

入力は既存の手動rip job形式。request.json／inventory.json／tools.json／result.jsonとtrack-NN/NN.flacを用いる。出力は別の新規jobへJSON・診断ログだけ。PCM・FLAC・WAV・タグ・補填音声を生成しない。実CRC・PCM MD5・盤IDは私有result.jsonだけに保存し、consoleへ出さない。

kind=offline-ar-v2、calculationValid=trueは「この入力のオフライン数値が独立検査を通った」の意味で、DB matchedではない。external.status=not-run、ctdb=not-run、publicationImplemented=falseを記録する。正常完了でもexit 2、不合格は1、中止は3。offline-arのCtrl+Cは最初の1回から読取プロセスの中止要求であり、ripの曲境界停止とは別。実キー入力のWindows配送は未検証。

## 結合した条件とI/O境界

1. 設定の許可済み独立TOCと元jobのTOC・方針A／保存offset 0を照合する。完了source jobだけを対象に、曲ディレクトリ集合・曲順・canonical filename・inventoryの重複／不足／余分／非空tempを検査する。元statusやファイル名だけを音声の証明には使わない。
2. 入力とツールはCLIでFixed確認したstagingと同一volumeに限定。UNC、symlink/junction、非regular fileを拒否。保持したXiph flac／metaflacのSHA-256と実ツールを照合する。元manifestは署名された証明ではなく、明示したローカル入力との対応記録である。
3. 全入力・4manifest・ツールの事前SHA-256、size、device/inode、mtime/ctime nanosecondsを記録し、音声が元inventoryと一致しなければデコードへ進まない。並行hashはallSettledで回収してから失敗を返す。
4. metaflacの読取り専用showオプションで44.1 kHz／16-bit／2ch・STREAMINFO完全TOC長を確認し、Xiph flacのdecode/stdout/raw little-endian signed経路を起動。1曲1回の全PCMを実byte count・MD5とAR sinkへ同時に流す。captureStdout=falseでPCMをログに保存しない。
5. プロセス正常終了・pipe回収・診断、全デコードの実frames、STREAMINFOとのMD5一致、形式、曲順、各曲前後hashがすべて合格して初めてsinkの曲完了を受け入れる。exit 0とMD5一致でも6 frames不足なら失敗。最終AR数値はまだ有効化しない。
6. 全曲後に全入力・manifest・ツールを再snapshotし、事前との一致を要求する。最後の非同期証拠保存後にも停止を検査した完了checkpointでのみsink.finishする。それ以前の異常・中止はcalculation=null。部分計算を成功へ変換しない。

ソースjobへの書込みはない。新規jobにoffline-request/before/after、曲別metadata／decodeログ、events、resultを保持。単曲上限はconfigと120秒の小さい方、全体はconfigと600秒の小さい方。hash読取りもAbortSignalを受ける。稼働不明ならJobStoreが次のnative処理を拒否し、source単位のleaseとrecovery-requiredを保持する。lockを自動削除しない。

これは観測した入力の整合性検査であり、他アプリの敵対的差替えをOSレベルで原子的に禁止する機構ではない。完了checkpoint後の外部変更、停電／親強制終了、journal書込みのクラッシュ整合性までは証明しない。実通信・公開への接続はない。

## 回帰と実ファイル1回の結果

check／build／**10ファイル155テスト**合格（既存133＋新規22）。合成FLACの正常／44,094-frame不足、STREAMINFO MD5破損、形式違い、exit 0＋短いPCMのMD5一致、未知process、期限・中止、曲間／最終証拠保存中の停止、manifest変更、同一bytes書戻しを含むファイル変更、unknown時のlease保持、ビルド済みCLIのnative exit 2を確認。合成fixtureは非音楽のみで、実音声への加工・変化試験はしていない。

実計算は生成済みの許可済み11曲だけをread-onlyで使用。全曲の形式／完全TOC長／全PCM MD5／プロセス状態が合格、総101,845,716 stereo frames。全入力・元4manifest・ツールの前後snapshot一致。新規音声ファイル0、残留lock／復旧要求0。CLIのnative終了値**2をその場で捕捉**した。トラック処理区間は20:39:59.076〜20:40:08.434 JST、9.358秒で、CLI全体の所要時間ではない。

私有証拠はwork/phase2-cli/staging/job-v7yjwNに保持。入力は既存job-JenXOsで、光学ドライブ・CIM・排出・再ripにはアクセスしていない。実CRC・盤ID・生ログ・個人設定・バイナリはGitへ含めない。実計算後の最終同一volumeガードは合成回帰と実設定のroot一致で確認し、実ファイルは再デコードしていない。

## 保存済みPhase 1ログとの比較

offset-plus-6.stdout.txt／実行context／入力不変記録／事前Hash manifest／CUEと、元albumの独立TOC・曲別検証記録を読み取った。Phase 1の音声コピー自体は開かず、保存記録だけを使った。

- 現在の全11ファイルSHA-256が歴史的な検証入力の保存SHA-256と元album検証記録に一致。PCM MD5・長さも対応。
- 独立TOCが完全一致。CUEの11 FILE／TRACKは同じ曲順、INDEX 01は各ファイル00:00:00。保存AR識別子とoffset +6も対応。
- 保存contextはexit 0／timeoutなし／元入力不変。主判定のv2行11曲が新計算と**11/11一致**。詳細と元記録hashは私有historical-comparison.jsonへ保存。

これは保存ログ・manifestの対応に基づく歴史的な再現性の証拠。第三者署名、現在のDB状態、fresh confidence、現在のAR/CTDB matchedを証明しない。新しいデータ照会・parity取得・Submit・ARCUE起動は0回で、総合review-requiredを変えない。

## 既製アプリの短い一次資料調査

将来の評価候補はIllustrateのPerfectTUNES AccurateRip。[製品公式help](https://www.dbpoweramp.com/Help/perfecttunes/accuraterip)は既存FLAC等の検証、confidence表示、既存AR tagを利用する設定を説明する。ただし削除操作もあり、[Control Center説明](https://www.dbpoweramp.com/Help/perfecttunes/perfecttunes)には初期対象として通常のMusic folderと、タグ・アート等の別機能がある。既存ライブラリをそのまま指定する提案ではない。

[AR公式互換一覧](https://www.accuraterip.com/software.htm)はdBpoweramp／EAC等を挙げるが、このページだけでPerfectTUNESの接続条件や全通信・書換え動作までは確認できない。AR-only・タグ利用無効・変更／削除なし・対象限定・送信内容・補填なしを保証する資料がまだ足りず、現時点では安全に実行可能と承認済みの選択肢にはしない。問い合わせ・取得・インストール・実行は行っていない。

実通信は依然未承認。独自clientの[AR第三者アクセス条件](https://www.accuraterip.com/3rdparty-access.htm)の合意、HTTPS互換性、CTDBのchecksum限定取得、ARのみで総合matchedとするかを別レビューへ残す。今回はPRのレビュー待ちに停止。本人の媒体差替え・端末操作は不要。
