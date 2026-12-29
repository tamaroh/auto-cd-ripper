# Phase 1：リッピングエンジン候補比較・検証計画

調査日：2026-12-29。状態：机上調査完了／実機検証未着手／エンジン未選定。

## 結論

**fre:ac 1.1.7 Windows portable版の `freaccmd.exe` を最初の実機検証候補とする。採用決定ではない。** 曲指定、出力先、FLACエンコーダー、トラック単位のタイムアウトを明示できる点を優先した。secure読み取り設定、AccurateRipのCLI経路、全曲の失敗検知、標準ユーザーでのDW316動作は未検証であり、採否ゲートとする。

CUERipper GUIとConsole Ripperを区別する。CUETools 2.2.6のConsole Ripperは存在するが、確認したソースは単一WAV＋CUE出力で、例外を捕捉して表示するだけの経路がある。曲別FLACへの直接出力と信頼できる終了コードを満たすと仮定しない。現段階では補助比較候補に留める。[CUETools v2.2.6 ソース](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.Ripper.Console/Program.cs)

本スパイクの現在の成果は候補比較と検証計画。ソフトのダウンロード・インストール・実行、CD読み取り、排出、SMBアクセス、アプリ実装、常駐設定は実施していない。Phase 1全体は未完了。

## 参照したプロジェクト要件

本調査は `AGENTS.md`、`README.md`、`docs/SPEC.md`、`docs/PLAN.md` に基づく。要件参照時点のmainコミットは `f5190875654797d307d3cb780d4bca025b0323ea`。

- [AGENTS.md](https://github.com/tamaroh/auto-cd-ripper/blob/f5190875654797d307d3cb780d4bca025b0323ea/AGENTS.md)：Windows native、既存エンジン利用、手動実機スパイク先行、失敗・部分出力保持。
- [SPEC.md](https://github.com/tamaroh/auto-cd-ripper/blob/f5190875654797d307d3cb780d4bca025b0323ea/docs/SPEC.md)：全音声トラックのFLAC、デコード・曲数・長さ検査、外部照合状態の区別。
- [PLAN.md](https://github.com/tamaroh/auto-cd-ripper/blob/f5190875654797d307d3cb780d4bca025b0323ea/docs/PLAN.md)：Phase 1はCLI候補調査とDW316の手動試験。Phase 2への移行は別判断。

DW316のWindows検出と排出はユーザーの既存実測。CLI抽出、USBドライブアクセス権、AccurateRip、無人実行の証拠には転用しない。

## 候補比較

「資料確認」は公式ドキュメントまたは公開ソースを確認した意味であり、バイナリの起動確認ではない。全候補について、DW316、GUI操作ゼロ、プロセス停止後のデバイス解放は未検証。

| 候補 | 入手・保守・ライセンス | CLI／出力 | 読み取り品質・外部照合 | エラー／無人実行上の論点 | 判断 |
|---|---|---|---|---|---|
| fre:ac / freaccmd 1.1.7 | 公式Windows ZIPあり。GPL-2.0表記。安定版は2023年3月、continuous buildも存在。保守活動と安定版更新頻度は分けて評価 | CDドライブ一覧、曲指定、曲別出力、FLAC指定、出力先、曲単位timeoutをソース確認 | WindowsはCDRipライブラリ。アプリのAccurateRip対応とCLIからの有効化・結果取得は別途確認。補正モードと設定の再現性がゲート | 1.1.7で負のエラー終了コード追加。JSONログは未確認。存在しないドライブ番号から先頭ドライブにfallbackする経路あり | **優先検証** [F1–F4] |
| CUETools.Ripper.Console 2.2.6（旧ConsoleRipper） | 公式配布ページの現行表示は2.2.6。GPL表示はヘッダーと実行時表示に差があるため同梱ライセンスも確認。配布ZIP内のexe有無は未確認 | CLIは存在。確認ソースはWAV一枚＋CUE。出力先指定・曲別FLAC指定は確認できず | secure/paranoid、C2、offset、TOC、ARログ生成あり。DW316のoffset/C2を推測しない | stderrへのテキスト出力。void Mainと捕捉例外に非ゼロ終了の明示なし。内蔵timeout未確認。メタデータ先頭候補を自動使用 | 補助比較のみ。WAV分割＋FLAC変換を採るなら別途検証 [C1–C4] |
| CUERipper GUI / CUETools.exe | 同じ公式スイート。FLAC・AR・CTDBの機能は公式説明あり | GUIリッパーとファイル変換用CLIは別物。CUETools.exeのプロファイル実行は完了後に閉じないと公式記載 | GUI側の機能をConsole Ripperに一括して引き継げない | GUI自動クリックを無人CLIとして採用しない | 主経路から除外 [C1,C5] |
| NCH Express Rip | 公式Windows配布。非商用無料版／購入版、最終的なFLAC利用範囲・利用条件は導入時確認。今回バージョン番号・更新周期は未確定 | 公式CLIに全曲、曲別、ドライブ、出力フォルダー、hide。FLAC対応は製品ページで確認 | secure再読・AR・機械可読品質レポートは今回確認できず | 対話なしとの説明があるが前回設定を継承。hideはGUI不要の証明にならない。終了コードと完了待ち要検証 | freaccmd不適合時の第二候補 [N1,N2] |
| dBpoweramp CoreConverter | 公式CLIあり。ReferenceのCLI利用ライセンス条件あり | 確認できたのは音声ファイル変換CLI。CD-DA抽出CLIとしては未立証 | CD RipperのAR機能からCoreConverterのCD抽出能力を推定しない | 変換と抽出の混同を避ける | 今回の抽出候補から除外 [D1] |

whipper/cdparanoia等のLinux前提構成はWindows native方針により今回の実機候補にしない。cdda2wavは追加調査候補として残すが、現行の信頼できるWindows配布物・同梱依存・ライセンス・FLACまでの経路を今回確定していないため優先しない。

## freaccmdで先に解消する事項

1. 公式ZIPの `freaccmd.exe` と依存ファイル、FLACエンコーダーが揃っていること。ZIP・exeのSHA-256、版、配布URL、ライセンスファイルを保存する。SHA-256は手元の同一性記録であり、公式署名の代わりではない。
2. `--list-drives` の結果をWindowsのデバイス情報と突き合わせ、DW316を特定する。番号を永続設定にしない。未一致・複数候補・先頭ドライブへのfallback警告が出たら中止する。
3. 明示的FLAC指定、曲別出力、DSP無効、44.1 kHz／16-bit／2chの維持を確認する。CDDB照会と自動排出は要求しない。曖昧なメタデータを採用しない。
4. secure/paranoia、C2、drive read offset、ARの設定を、配布版のCLIヘルプと設定ファイル・依存コンポーネントから追跡する。確認前に `--secure` や `--accuraterip` などのオプションを作らない。既存ユーザー設定からの暗黙継承は避け、設定とハッシュを記録する。
5. 1.1.7のCLIソースは入力／出力検証を既定で無効化する箇所がある。GUIでAR対応でもCLIで同じ検証が動く保証はない。ARを使える場合は曲ごとの照合、confidence、offset、DB不在／通信失敗を取得できることを確認する。[F3]
6. secure設定がCLIまたは再現可能な隔離設定で成立しない、読み取りエラーが判定できない、実行中のGUI操作が必要な場合は不採用または保留。外部照合がないことだけで抽出失敗とはしないが、採用する場合も `unverified` を明示する。

## 手動検証手順（未実行）

### 0. 準備と範囲

対象はユーザーが検証利用を認めた、コピー保護のない標準CD-DA一枚。盤名・曲数・既知の長さを確認し、実施者が当該CDとドライブを使える状態で行う。実機試験開始前に使用CDと実施条件を確認する。

Oliviaで標準ユーザーとして実施。Windows版、PowerShell版、DW316モデル・firmware・デバイス識別子・現在のドライブ対応をローカル記録。ユーザー／機器固有情報は公開報告では伏せる。アーキテクチャに適合する公式portable ZIPを専用フォルダーに展開する計画とし、ランタイム追加等の永続変更が必要ならその時点で承認を得る。

試行ごとに既存でないローカル作業ディレクトリを作り、音声・ログを分離する。必要空き容量はTOCから非圧縮PCM容量（サンプル数×2ch×2byte）を計算し、FLAC、再試行、比較用デコード分と余裕を加える。既存ライブラリ、SMB、Navidromeは使わない。

### 1. ヘルプ・一覧・一曲試験

以下は**ソースで構文確認済みの未実行例**。変数のパス・ドライブ・出力先は当日の値に置換する。フラグの存在確認と成功実績を区別する。PowerShellのcall演算子と引数配列を使い、文字列をシェル式として評価しない。

```powershell
# 事前に絶対パスを設定：$freacExe, $jobDir, $driveId
# $jobDir は今回専用の新規ディレクトリ。既存の場所は再利用しない。
& $freacExe
& $freacExe '--help=flac'
& $freacExe '--list-drives'

# フェーズ1の一曲試験。ここまでにDW316と設定を確認する。
$ripArgs = @('--encoder=flac', "--drive=$driveId", '--track=1',
             '--timeout=600', '-d', $jobDir, '--pattern=<track>')
& $freacExe @ripArgs 1> (Join-Path $jobDir 'stdout.txt') 2> (Join-Path $jobDir 'stderr.txt')
$engineExitCode = $LASTEXITCODE
```

引数なし呼び出しはヘルプ表示用だが、ソース上は引数不足扱いの非ゼロ終了もあり、抽出失敗と混同しない。ヘルプに表示されたエンコーダーIDが `flac` であることを確認する。上記の600秒は試験用の一曲上限案であり、総実行時間の上限ではない。現在のCLIソースではtimeoutは既定無効で、古いWeb回答の既定120秒を流用しない。[F3]

ログは元のstdout/stderr、取得方法、文字コードを記録する。Windows PowerShellのリダイレクトは生バイト保存と同一とは限らない。エンジンが別途生成する生ログも保持する。`--quiet` は使わない。

### 2. 全曲試験

一曲試験が成功し設定が確定してから、新しい出力先で `--track=all` に変えて一枚を手動起動する。他の引数と確定した読み取り設定を記録する。実行開始から終了までダイアログ、許諾確認、メタデータ選択、キー入力なしで完了するか観察する。初回導入の設定操作と実行中のGUI操作は分けて記録する。

曲一覧と開始位置・長さ・lead-outは、候補ツールのTOC／CUEまたは別の検証済みTOCツールで取得する。ジャケットの曲数だけを正解にしない。出力後に作ったCUEだけではCD上のTOCと独立した照合にならない。TOCを取得できなければ完全性の判定は保留する。MusicBrainz Disc IDの導入はPhase 3とし、CDDB IDやAR IDを代用しない。

### 3. 出力検査

- TOCの全音声トラックとFLACを一対一対応させる。ゼロバイト・余分な曲・欠番・途中ファイル・データトラック混入を検出する。
- 全FLACをXiph `flac --test` でデコード検査する。`metaflac` でサンプル数、サンプルレート、bit depth、チャンネルを採取する。[X1,X2]
- 通常のCD-DAは1セクター588ステレオサンプル、75セクター／秒。曲境界、pregap、offset、端のpadding方針を明示してTOCと期待サンプル数を照合する。秒単位の丸め値だけで合格にしない。
- 全曲を再生可能か確認し、各曲の冒頭・末尾、連続曲の境界、代表区間を試聴する。クリック、無音切断、曲順の崩れを記録する。試聴だけで正確な抽出を証明しない。
- ARは全曲一致／一部不一致／DB不在／通信失敗／未実行を区別。FLACデコード成功はCD原音との一致の証拠ではない。
- 同じCDを新規ディレクトリにもう一度読み、同じ曲境界・offsetでPCMの一致を比較する。タグや圧縮レベルで変わるFLACファイル全体のハッシュだけで音声不一致としない。再読一致も外部照合の代わりにはしない。

```powershell
# 個別ファイルについての構文例。$flacExe / $metaflacExe / $trackFile は絶対パス。
& $flacExe '--test' $trackFile
$validationExitCode = $LASTEXITCODE
& $metaflacExe '--show-sample-rate' '--show-bps' '--show-channels' '--show-total-samples' $trackFile
```

### 4. 異常系・プロセス寿命

手動試験で実測し、将来のNodeアダプターの要求として記録する。今回ラッパーコードは作らない。内蔵の曲単位timeoutに加え、総時間上限120分を初期案とし、開始前に実施者が採用値を記録する。進捗停止は5分で調査対象とするが、再読中かを確認してから停止する。無限待機は合格にしない。

| 試験 | 期待する証拠／合格条件 |
|---|---|
| ドライブ空／データCD | 音声成功と判定しない。診断・exit code・生成物を保存 |
| 存在しないドライブ指定 | 別ドライブへのfallbackを検出して失敗。正常データが出ても合格にしない |
| 無効エンコーダー／不正曲指定 | 非ゼロまたは明確なエラーを確認。引数不足ヘルプと区別 |
| 読み取り困難盤（後続の任意試験） | 失敗曲・再読・補正・残存エラーを検出。試験のために盤を損傷しない |
| AR／メタデータ照会不能 | 外部照合失敗と抽出失敗を区別。待機時間を測り、音声を保持。ホスト全体のネット設定は変えない |
| 書込不可の専用出力先 | 明確な失敗。既存ファイル不変。実ディスクを満杯にする試験は不要 |
| 既存出力名の衝突 | 専用のダミーファイルで上書き挙動を調べる。上書き／対話がある場合は新規空ディレクトリ制約の必要性を記録 |
| 実行中キャンセル | Ctrl+C／当該PIDへの停止を試験。子プロセス残留なし、ドライブ解放、部分出力とログ保持。次の新規試行が可能 |
| 短い曲timeout／総時間上限 | 期限到達、停止要求、猶予、必要時のプロセスツリー停止を別記録。起動PIDだけを対象にし、同名プロセス一括停止はしない |

freaccmdは負の終了値がWindows呼び出し元で符号付き／符号なしのどちらに見えるかも記録する。`0`だけで成功にせず、ログ・全曲・FLAC検査と合わせて判定する。停止できないI/Oやハンドル残留があれば採用保留。

### 5. 後片付け

結果判定までは音声、CUE、ログ、設定をローカルに保持する。失敗・中断の部分出力も削除しない。検査後も自動削除せず、実施者が保管・削除を判断する。ZIP展開で残る設定ファイルやプロファイルも一覧化する。音声・ジャケット・機器固有情報・秘密情報をGitに追加しない。公開するのは匿名化したコマンド、版、結果表、音声を含まない必要最小限のログ抜粋のみ。

## 採否とPhase 1完了条件

| ゲート | 条件 | 現在 |
|---|---|---|
| G0 配布・許諾 | 公式配布と版・依存・利用条件を確認、実物とハッシュ記録 | 資料のみ確認、実物未確認 |
| G1 無人CLI | 指定DW316を標準ユーザーで操作し、実行中GUI入力ゼロ | 未実施 |
| G2 完全性 | 全音声曲、曲境界・サンプル数、全FLACデコード、再生を確認 | 未実施 |
| G3 品質 | 読み取り補正設定と残存エラーを把握。AR結果は独立状態で記録 | 未実施 |
| G4 障害・停止 | 失敗検知、上限・キャンセル・解放、再実行が成立 | 未実施 |
| G5 再現性 | 正確な引数、設定、版、所要時間、生ログ、再読結果を保存 | 計画のみ |

G0–G5の証拠が揃えば採用案を提出する。ARが使えない場合は `ripped-unverified` として採用可否を明示し、将来の自動公開方針は別に決める。AR不一致・残存読み取りエラー・曲不足は合格にしない。

freaccmdが不適合ならExpress Ripを同じゲートで検証する。CUETools Console Ripperを使う場合は、単一WAV＋CUEから曲別FLACを作る追加ツールの選定、ギャップ保持、全工程の失敗検知が新たに必要。未マージの修正や独自抽出コードで穴埋めせず、方式変更の判断を文書化する。

候補比較・検証計画は完成。進捗は [PLAN.md](PLAN.md)、実測の記録は [実機検証記録テンプレート](PHASE1-DEVICE-RESULT-TEMPLATE.md) を参照する。PLAN.mdの実機関連チェックは完了扱いにしない。Phase 2の雛形、Vitest、watcher、タスク、SMB公開は開始しない。

## 出典（2026-12-29確認）

- F1：[fre:ac公式Downloads](https://www.freac.org/downloads-mainmenu-33) — 1.1.7、Windows portable ZIP。
- F2：[fre:ac Releases](https://github.com/enzo1982/freac/releases) — 安定版／continuous、1.1.7のCLI終了コード変更。
- F3：[fre:ac v1.1.7 startconsole.cpp](https://github.com/enzo1982/freac/blob/c5d69e69990247ae13138bf029ffd063fd23b8ac/src/startconsole.cpp) — 引数、ドライブfallback、timeout、検証既定値。参照コミットで固定。
- F4：[fre:ac repository](https://github.com/enzo1982/freac)／[Readme](https://github.com/enzo1982/freac/blob/master/Readme) — ライセンス表記、Windows CDRip利用。
- C1：[CUETools Command-line Tools](https://cue.tools/wiki/Command-line_Tools) — 正式名 `CUETools.Ripper.Console.exe` と旧名、CUETools.exeの制約。Wiki自身が作成途中のためバイナリヘルプと照合する。
- C2：[CUETools Download](https://cue.tools/wiki/CUETools_Download) — 2.2.6、展開・依存・配布ハッシュ。今回ZIPは未取得。
- C3：[CUETools v2.2.6 Console Program.cs](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.Ripper.Console/Program.cs) — blob SHA `09886e6e8174975c72eda91e2574470668d27095`。WAV、CUE、ARログ、例外経路を確認。
- C4：[CUETools Releases](https://github.com/gchudov/cuetools.net/releases) — Console上書き防止等の履歴。
- C5：[CUERipper公式説明](https://cue.tools/wiki/CUERipper) — GUIリッパーの機能。
- N1：[Express Rip公式CLIヘルプ](https://help.nchsoftware.com/help/en/expressrip/win/commandline.html) — コマンドと前回設定の継承。
- N2：[Express Rip公式製品ページ](https://www.nch.com.au/rip/index.html) — Windows、FLAC、非商用無料版。
- D1：[dBpoweramp公式CLI encoding](https://dbpoweramp.com/developer-cli-encoder) — ファイル変換とCLIライセンス条件。
- X1：[Xiph flac CLI](https://xiph.org/flac/documentation_tools_flac.html) — デコード検査。FLAC検査を外部照合と混同しない。
- X2：[Xiph metaflac CLI](https://xiph.org/flac/documentation_tools_metaflac.html) — STREAMINFOの読み取り。
