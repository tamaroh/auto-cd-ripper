# Phase 2：手動CLIの実機結合結果

以下はe7c56d7時点の1回のrip結合測定。以後の本人決定による[ローカル受入と外部照合延期](PHASE2-CLOSEOUT.md)は別記録とし、当時の観測限界やnot-runを変更しない。今回の仕上げでは実機再ripをしていない。

2026-12-29。Dotの55a7e07安全修正レビュー後、本人承認済みの現在のWindows PC／DW316／元の11曲CDだけを使用。新規ローカルstagingへ手動CLIを**1回**実行した。全曲のローカル検査は合格、最終判定は外部照合未実装による **review-required**。この測定時点ではPhase 2受入の判断前だった。後のローカル受入は上記の別記録を参照し、公開可能・マージ済みとはしない。

## 事前確認とruntime配置修正

- 修正後の製品入口 `node dist/cli.js probe --config local.config.json` は、固定したPNP機器と許可済み独立TOCに一致。抽出なし、exit 0。
- 最初の20ファイルruntimeの非抽出preflightでは、専用profileと列挙は認識したが `--help=flac` がencoder未対応を報告。抽出には進まなかった。失敗jobとログを保持した。
- 公式配布のPE importを静的検査すると、codecs/FLAC.dllはOgg.dllを参照していた。公式ZIPのcodecs/Ogg.dllと同一のバイト列をrootのOgg.dllにも配置する、明示sourcePath aliasだけを追加。21配置先となる。任意alias・任意ファイルのコピーは認めない。PATHやOS設定は変更していない。
- 再preflightでは、単一CIM機器とengine全列挙の一意対応、phase2-manual認識、FLAC Audio Encoder 1.4.2の実ヘルプ、前後TOC一致、21ファイルのコピー後size/SHA-256とprofile完全性を確認。抽出なし、exit 0、復旧要求なし。
- manifestは[公式fre:ac 1.1.7 x64 ZIP](https://github.com/enzo1982/freac/releases/download/v1.1.7/freac-1.1.7-windows-x64.zip)の記録済みSHA-256で固定。root aliasと元entryのSHA-256はいずれも `885ee368298c4fb4052bf13e115491a5e942d8fb6376a9a98308ae3ceba6d86c`。追加回帰を含む型検査・build・Vitest **6ファイル61テスト**合格。ローカル実行結果であり、CI合格の主張ではない。

## 1回の全曲試験

実行入口は `node dist/cli.js rip --config local.config.json`。出力は新規jobのtrack-01〜11、read offsetは0のまま。各曲直前にruntime・CIM／独立TOC／engine対応を再確認し、その証跡と実引数を保持した。エンジンの実行は全11曲でexit 0、termination=none、error=null、終了・pipe回収確認済み、stderrは空。想定したdone診断に一致した。

最初のtrack-startから最後の独立検査完了まで **407.544秒**（17:12:01.215〜17:18:48.759 JST）。CLI全体の起動・後処理時間はこの値に含まない。

全曲で44.1 kHz／16-bit／2ch、STREAMINFOと実際の全デコードPCM長が独立TOCと一致。デコードPCM MD5もSTREAMINFOと一致した。さらに、Phase 1の元の無補正11曲と、**全曲のPCM MD5・FLACファイルSHA-256の両方が一致**した。今回の再読の再現性を示すが、盤端の実読証明を追加するものではない。

| 曲 | 独立TOCの期待stereo frames | 実デコードframes |
|---:|---:|---:|
| 1 | 12,199,236 | 12,199,236 |
| 2 | 7,260,036 | 7,260,036 |
| 3 | 8,704,752 | 8,704,752 |
| 4 | 7,492,296 | 7,492,296 |
| 5 | 7,926,828 | 7,926,828 |
| 6 | 7,970,928 | 7,970,928 |
| 7 | 9,036,972 | 9,036,972 |
| 8 | 6,967,800 | 6,967,800 |
| 9 | 11,129,664 | 11,129,664 |
| 10 | 13,170,024 | 13,170,024 |
| 11 | 9,987,180 | 9,987,180 |
| 合計 | 101,845,716 | 101,845,716 |

前後TOCは許可済み値と一致。新規出力の11個の0-byte tempは保持、非空tempは0。試験前後に既存23音声ファイルのSHA-256不変を確認。終了後runtime再検査も合格し、復旧要求・残留ロックは0、このjobのfreaccmd稼働プロセスも0。音声の変更・補填・再生・アップロード・排出は行っていない。

## 判定と終了コードの観測限界

result.jsonとstdoutは、status=review-required、唯一のissueが `External comparison: not-run`。verificationOffsetSamples=null、storageReadOffsetSamples=0、discEdgeRecoveryProven=false、publicationImplemented=false。Phase 1の歴史的なAR/CTDB照合（検証offset +6）を今回のオンライン照合として転記していない。

CLI実装上この判定の終了値は2で、製品入口の合成FLACテストでも確認済み。ただし今回のripコマンドはPowerShellから直接起動し、nativeのLASTEXITCODEを別途保存していなかったため、実行ツールが示したshell終了値は1。非音楽の `node -e "process.exit(2)"` でも同じshell値1を再現し、LASTEXITCODEを捕捉して明示的にexitすると2になることを確認した。**このripのnative終了値2そのものを直接記録したとはしない。** この確認のための再リッピングは行わない。次回の実機実行では以下のようにnative値をその場で記録する。

```powershell
# 別途許可された次回だけ。今回の再実行指示ではない。
node dist/cli.js rip --config local.config.json
$ripExitCode = $LASTEXITCODE
Write-Output "Native CLI exit=$ripExitCode"
exit $ripExitCode
```

## 証拠の保全と次のslice

私有設定・PNP／盤ID・実音声・生ログはGit対象外。ローカルのwork/phase2-cli/staging内に、修正後probe=job-QUfDim、失敗preflight=job-dwlZbt、成功preflight=job-V2IN1s、全曲試験=job-JenXOsを保持した。全曲jobのrequest/tools/events/result/inventory、曲ごとのengine・metadata・decodeログ、独立TOCを残し、integration-baseline-before.jsonとintegration-audit.jsonに既存23ファイルと曲別ハッシュの再確認結果を保存した。

学習点は、DLLのhash一致だけではロード成功を証明できず実ヘルプが必要なこと、ローカルの長さ・PCM検査とDB照合・公開判定を独立に扱うこと、native終了値とshell終了値も別々に記録すること。

今回はここで停止してレビューに出す。オンラインAR/CTDBアダプターは次sliceで未実装のまま。実キー入力のWindows Ctrl+C隔離、実freaccmd非ゼロ部分書込み、親クラッシュ／任意孫プロセス、実データCD・困難盤、9曲目のプレイヤー原因、最終照会後の物理差替えの原子的防止は未検証。ポリシーAと保全要件は維持し、外部未照合はreview-requiredのまま。Phase 3、常駐化、自動排出、SMB、恒久変更、マージには進まない。
