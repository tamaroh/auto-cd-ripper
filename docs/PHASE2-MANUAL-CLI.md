# Phase 2：手動CLIの最初の実装

2026-12-29。本人がPR #2のマージ・Phase 1終了・freaccmd条件付き採用・Phase 2開始を明示承認。main `6566669eb42b19d0190d3c6b0ef64a1361c33763`を基点とする。これはPhase 2の最初の小さい実装で、全実機結合の完了や後続フェーズの実装ではない。

## 使う入口

Node 24 LTSとnpmを使用。開発依存はlockfileで固定し、npm lifecycle scriptsを実行せず取得する。独立検査にはPhase 1で確認したXiph flac／metaflacが別途必要で、バイナリは同梱しない。

```powershell
npm ci --ignore-scripts
npm run check
npm run build
node dist/cli.js --help
node dist/cli.js devices
```

`devices`はWindowsの機器情報を読み取るだけ。実行前に通常の権限・対象を確認する。`config.example.json`を`local.config.json`へコピーし、実際のPNPDeviceID・ツールの絶対パス・専用ローカルstagingRoot・本人が許可した盤の独立TOCを入力する。例のTOCは合成テスト用の1秒盤を表すダミーであり、実CDの許可情報ではない。私有の設定・ID・TOCをGitへ追加しない。

```powershell
# 同定と許可済みTOC一致だけ。抽出なし。
node dist/cli.js probe --config local.config.json

# このコマンドは実際にCDを読む。許可済み盤の確認後だけ実行する。
node dist/cli.js rip --config local.config.json

# 既存FLACは変更せず、ログと結果を新しいstaging jobへ保存。
node dist/cli.js validate --config local.config.json --toc approved-toc.txt --audio-dir C:\MyLocalTrial\audio

# 既存の完了jobを独立検査し、AR v2数値だけ計算。DB通信・PCM出力なし。
node dist/cli.js offline-ar --config local.config.json --input-job C:\MyLocalTrial\completed-job --offset 6
```

実機コマンドはWindows nativeのみ。stagingは固定ローカルボリュームに限定し、UNC・ネットワークドライブ・symlink/junction・既存job/trackの再利用を拒否する。毎回新しいjobと単曲出力先を作り、同じ機器の全jobは同じstagingRootを共有する。ロックはそのroot内で排他するため、異なるrootや別の手動リッパーまで排他できるとはしない。stale lockの自動解除はない。

抽出のMVPは単一光学ドライブに限定する。CIM機器数が1、確認済みDW316型、PNP識別子、TOCを読んだ機器、engine側の全列挙も1台で同型、という一意対応を初回と各曲のspawn直前に確認する。enginePathを起動用にキャッシュせず、観測した機器・ドライブ文字・列挙pathが初回から変われば起動拒否。各曲の実引数と直前のdevice／TOC／enginePathを結果に保持する。これは最終照会後の物理的な抜き差しまで原子的に固定するAPIではないため、処理中の構成変更を許可する証拠にはしない。

## 結果と停止

| 終了値 | 意味 |
|---:|---|
| 0 | probe/devicesの成功、または全独立条件を満たすvalidated判定 |
| 1 | 失敗・不完全・期限超過・識別不一致 |
| 2 | review-required。ローカル検査が通っても外部照合が未実行等 |
| 3 | 停止要求済み。個別曲が完全でも全盤成功にしない |

**初回sliceにはオンライン外部照合アダプターがない。実際のrip/validateは、ローカル検査が合格しても外部not-runで終了値2になる。** matchedの経路はテストで注入するポートだけ。JSONや任意フラグで実行していない照合を一致へ変更する入口はない。公開機能自体がなく、すべての結果にpublicationImplemented=falseを記録する。

Ctrl+Cの1回目は現在曲の自然終了を待ち、次曲を起動しない。2回目は起動した子プロセスを強制停止する。単曲期限と全体期限は停止要求と別に記録する。音声エンジンはWindowsの別コンソールグループへ隔離し、Ctrl+Cがfreaccmdの削除経路へ直接届くことを避ける設計。unrefはせず、通常はcloseまで待つ。読み取り専用PowerShell照会は、別コンソールでは出力が空になる実測があったため通常のリダイレクト経路を使う。空のJSON出力も成功にしない。

job内のevents.jsonl、request/result、ツール版を識別するhash、元のstdout/stderr、音声・残存tempを保持する。原音声の削除・タグ編集・offset補完はしない。独立デコードPCMはカウントとMD5だけに流し、音声として再生・保存しない。0-byte tempも勝手に消さない。

プロセス実行期限、kill後の終了確認猶予（既定2秒）、root終了後のpipe drain期限（既定2秒）を分離した。rootのexitだけではabort監視を解除せず、pipeを別プロセスが保持しても無期限にcloseを待たない。回収不能時は読み取り側だけを閉じ、他PIDを停止しない。killのfalse／例外や終了未確認はprocessState=unknown、safeToReleaseLock=falseとし、recovery-required.jsonとロックを残す。新たなnativeコマンドも拒否する。未確認writerのinventoryはサイズ等のsnapshotのみで、変化中の音声hashを保証しない。unknown時だけ監督プロセスの有界復帰のためunrefするが、子の終了は主張せずPIDを残す。

## 小さいモジュールと設計理由

| モジュール | 責務と理由 |
|---|---|
| config / windows / toc | 設定、PNP同定、独立TOCを分離。メディアあり・一覧exit 0だけでは抽出に進めない |
| process | 引数配列とshell:false、明示期限、起動handleだけの停止、出力と終了状態を保持。exit/close競合で別PIDを名前検索して殺さない |
| verification | STREAMINFOに加え全PCMの実サンプル数とMD5を独立検査。exit 0や有効FLACでも短い結果を拒否 |
| assessment | 全対象曲、TOC長、形式、診断、停止状態、外部照合を別条件で判定する純粋関数 |
| staging | 新規ディレクトリ、排他、空き容量、ログ・inventory保持。エンジンに上書き確認がない前提で出力先を分ける |
| orchestrator / cli | 単曲を逐次起動し各境界で機器・TOCを再確認。製品の入口とアダプター注入によるテストを分ける |

freaccmd本体とlibdiscidはPhase 1確認済みのhashを固定する。portableの再帰コピーは行わない。resources/freac-1.1.7-x64-runtime.jsonに列挙した21ファイル（CLIと同梱core/CDRip/FLAC等DLL、COPYING、Readme）だけをjob内へコピーし、専用phase2-manualプロファイルを新規作成する。GUI・外部command encoder・通知音源・任意の私有ファイル・元のfreac.xmlはコピーしない。コピー元とコピー後の全21ファイルをsize/SHA-256で確認し、実行先の未知ファイル・DLL変更・profile変更も起動前に拒否する。アプリは音楽の抽出アルゴリズムを実装しない。

manifestはscripts/Build-FreacManifest.ps1で、Phase 1記録済みZIP SHA-256 `EF45665AAE6C1C0EB4C0ECD8ECC6BED24F02F3CDDF6CFD72D8E5C9BC858BF110`の明示entryから生成した。21配置先のhashとscopeをコードレビュー可能にし、runtimeのZIP展開やsource全体の走査はしない。追加したrootのOgg.dllだけはsourcePath=codecs/Ogg.dllを持ち、同じ公式entryの同一バイト列を配置する。任意のsourcePathは拒否する。初回20ファイル版の非抽出preflightではFLAC encoderが未対応と出た。PE importでFLAC.dllのOgg.dll依存を確認し、21ファイル版の実ヘルプでFLAC 1.4.2認識まで確認した。PATH・OS設定は変更していない。これは公式配布先から取得した当時の記録物との同一性で、メーカー公開チェックサムやOS由来DLLまで独立認証したという主張ではない。バイナリはリポジトリに含めない。

## 実行した検証

- Node 24.14.1、npm 11.11.0、TypeScript 7.1.2、Vitest 5.1.2。レビュー修正とruntime配置修正後、型検査・build・6ファイル61テストに合格。npm導入時のauditは0件、install scriptsは実行していない。
- このセッションの制限付き環境ではWindows PowerShellのスクリプト照会が拒否されたため、DriveInfoを含むCLI入口テストは正規の対象限定承認で実行した。実行ポリシー・恒久設定・Full accessは変更していない。失敗や空出力を成功にする処理はない。
- 合成非音楽PCM（無音）の44,100／44,094 stereo framesをXiphで有効FLACへ変換し、実際の全デコードで両方が有効と確認。期待TOCの44,100に対して不足側は、exit 0／外部matchedのモックがあっても失敗になる。
- ビルド済みCLIのvalidate入口を、スペースを含む設定パスと実FLACで確認。正常はreview-required/2、不足はfailed/1。原ファイルhash不変。
- 実際のNode子プロセスで期限・強制停止・exit後タイマー解放・別PIDへの非干渉を確認。書きかけの非音楽バイナリと完成済みファイル・ログを保持できた。これは実freaccmdの書込み途中FLACの証明ではない。
- 未挿入／非音声／異なる機器／不明または変化したTOCで、リッパーが起動しないことをモックで確認。境界停止、部分・完成ファイル保持、未知ファイル拒否、外部不一致／未実行も検証。
- 安全修正55a7e07後の正規限定承認による実CLI probeが許可済みDW316／元11曲TOCと一致、exit 0、抽出なし。21ファイル版の非抽出preflightでprofile・単一機器対応・FLAC help・前後TOC・runtime全hashも合格。全曲結合結果は[実機結合記録](PHASE2-INTEGRATION-RESULTS.md)を参照。
- 列挙path変更、同型別PNP、文字変更、複数機器、TOC変化、途中の機器変化で実rip runnerへ進まない回帰を追加。遅いtrackDirectory／recordとnative準備中の境界停止、最後の同期beforeSpawn gateを確認。
- 実際の自己終了する非音楽Node子で、root終了後に別PIDが継承pipeを保持するケースと、その間の全体期限を検証。別PIDを停止せず失敗を返し、lock保持を確認。kill false／例外も終了不明として保持し、自然終了後も自動でlockを解除しないことを確認。
- 合成パッケージでsource/copyのEXE・DLL変更、未知DLL、profile変更、path逸脱、重複、任意source aliasを拒否し、私有ファイルをコピーしないことを検証。公式Ogg aliasの同一hashとコピーを回帰に追加。実パッケージのモジュール認識は上記preflightで確認した。

```powershell
$env:FLAC_TEST_EXE='C:\Tools\flac-1.5.0\flac.exe'
$env:METAFLAC_TEST_EXE='C:\Tools\flac-1.5.0\metaflac.exe'
npm run check
npm test
```

ツールがPATHにある場合は環境変数を省略できる。重要な実FLAC回帰をツール不在で黙ってskipしない。合成fixtureとログは.test-tmp、実機設定はlocal.config.json、jobはstaging配下でGit対象外。テストの生成物はレビュー用に保持する。実CD音声や合成FLACバイナリはコミットしない。

## 未検証点と次の小さい作業

実プロジェクト経由の1回の全曲リッピングと専用プロファイル／最小runtime認識は、[実機結合記録](PHASE2-INTEGRATION-RESULTS.md)で確認した。全11曲のローカル検査とPhase 1出力とのPCM／ファイルhash一致、既存23ファイル不変、未照合review-requiredを確認。ripのnative終了値自体は保存し損ねたため、shellの非ゼロ変換と区別して記録した。実キー入力によるWindows Ctrl+C隔離、オンラインAR/CTDB照合は未検証／未実装。実際のデータCD・困難盤、非ゼロ書込み途中FLAC、9曲目のプレイヤー原因も継承した未検証点。

プロセス停止は直接起動したhandleだけを対象とする。任意の孫プロセスを起動するラッパー、親プロセス強制終了や端末閉鎖、停電時の保全を保証しない。Windowsグループ隔離のため親異常終了時に子が残る可能性も未検証。stale lockがあれば自動で再開・削除せず、プロセスとjobを確認する。これらを常駐化・再起動耐性の実装済み証拠にはしない。

公式ARCUEの[停止理由](PHASE2-EXTERNAL-VERIFICATION-BLOCKER.md)は維持。Dotの承認後に[オフライン算式](PHASE2-AR-V2-OFFLINE.md)を[既存FLACの独立検査へ接続](PHASE2-OFFLINE-FLAC-RESULTS.md)し、offline-ar CLIを追加した。check/build/10ファイル155テスト合格。同じ許可済み11曲の1回の計算と歴史的v2記録との一致を確認したが、実HTTP clientは提供せず外部not-runを維持する。第三者アクセス合意・HTTPS・CTDB限定取得・AR単独の総合判定はレビュー待ち。Phase 3、タグ、排出、常駐化、SMB、恒久変更、無断マージは含めない。

参考：[Node releases](https://nodejs.org/en/about/previous-releases)、[child_process](https://nodejs.org/api/child_process.html)、[Vitest guide](https://vitest.dev/guide/)、[TypeScript strict](https://www.typescriptlang.org/tsconfig/strict.html)。
