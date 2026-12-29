# Phase 1：異常系・中断・外部精度照合の追加検証

最新の採否判断材料は[本人向け意思決定メモ](PHASE1-DECISION-BRIEF.md)。本人はAを選択済み。[停止・保全の追加検証](PHASE1-STOP-RESULTS.md)と[本人操作チェックリスト](PHASE1-OPERATOR-CHECKLIST.md)へ進み、正式採用は保留を維持する。

実施日：2026-12-29。対象はユーザーが許可した現在のWindows PC、DW316、同じ試験用CD。Phase 2、常駐化、SMB公開、既存ライブラリ変更、Full accessは使用していない。

状態：異常系・中断後復帰・外部照合・読取offset付き全曲再読を実測済み。**offset +6の再読で最終曲が6サンプル短く、TOC長検査は不合格。正式採用とPhase 1完了は保留。**

## 実行範囲と保全

実行はworkspace-write／on-request／auto_reviewを維持し、実機アクセスを必要とする実験だけを対象限定で承認申請した。公式ツールの取得と照合データへのネットワーク接続は別に許可を取得した。設定は各専用portableコピー内だけに保存し、OSやドライブの恒久設定は変更していない。

各試行は新規の作業用フォルダーで実施し、同じドライブへの操作は逐次実行した。停止対象は実験自身が起動したPIDとその子だけ。元の検査済み11曲はハッシュ比較で不変を確認。ログ・部分出力・ダミーファイル・中断結果はローカルに保持する。

## 無効入力・出力エラー

| 試験 | 終了コード | 秒 | 実測と判断 |
|---|---:|---:|---|
| 存在しないエンコーダー | -2 | 0.619 | stdoutに未対応の診断、音声出力なし |
| 存在しないドライブ999、入力曲なし | -2 | 0.620 | 先頭ドライブにfallbackする警告を確認。入力を指定しなかったため抽出は未実施 |
| 11曲の盤でtrack 99を指定 | -1 | 0.722 | 曲を処理できない診断、音声出力なし |
| 出力親ディレクトリの代わりに通常ファイルを指定 | -1 | 0.829 | 出力作成不能の診断。作業用のブロッカーファイルは不変 |
| 既存出力と同名のダミーにFLACファイル変換 | 0 | 1.392 | 確認なしでダミーを上書き。変換元と元アルバムは不変 |

衝突試験はCD抽出ではなく既存FLACからのファイル変換で行った。自作の非音声ダミーを置いた専用出力先だけを対象にし、既存音楽への上書き試験はしていない。公開ソースにもconsole実行時の上書き確認省略経路がある。[convert.cpp](https://github.com/enzo1982/freac/blob/v1.1.7/src/jobs/engine/convert.cpp)

エラーはstderrだけでなくstdoutにも出た。将来の呼び出し側は両方を保存し、ドライブ一覧との厳密な対応、新規で空の出力先、曲数・形式・長さの検査を必須にする。fallback警告を正常なドライブ選択として扱わない。

主な再現引数（出力先は必ず試験専用、既存入力は読み取りのみ）：

```text
--config=phase1-probe --encoder=phase1_nonexistent -d <new-output> <validated-input.flac>
--config=phase1-probe --drive=999
--config=phase1-probe --encoder=flac --drive=<confirmed-device> --track=99 --timeout=5 -d <new-output> --pattern=<track>
--config=phase1-probe --encoder=flac --drive=<confirmed-device> --track=1 --timeout=5 -d <scratch-blocker-file> --pattern=<track>
--config=phase1-probe --encoder=flac --threads=1 -d <scratch-collision-output> --pattern=<filename> <validated-input.flac>
```

## タイムアウトとキャンセル

| 試験 | 実測 | 出力・復帰 |
|---|---|---|
| 内蔵timeoutを1秒に設定 | 約8.592秒で終了、**exit 0**。stdoutにtimeout／曲スキップの警告とdone | 8,491-byteのFLAC。独立デコード検査もexit 0だが、5,512 samplesしかなく、期待12,199,236 samplesと不一致 |
| 外側の期限3秒 | 約3.256秒で起動したプロセスツリーを強制停止。停止フラグあり、取得終了コード-1 | 0-byte FLACを保持、デコード検査はexit 1。直後の独立TOC取得は成功 |
| 通常のCtrl+C | 作成した専用端末セッションだけにCtrl+Cを送信し、abortedを観測。端末exit 1、shellのfinallyでnative exit -1を記録 | エンジンが中断中の01.flacを削除し、空のtempだけ残した。ログを保持 |
| 中断後の通常再試行 | 新規出力先で1曲目が65.333秒、exit 0、FLAC検査合格 | 12,199,236 samples、PCM MD5とFLAC SHA-256が元の1曲目と一致 |

各異常系の終了直後に子プロセス残留がないことを確認し、一連の異常系後のfreaccmd残留もなかった。Ctrl+C後も次の抽出開始前に既存freaccmdがいないことを確認し、再試行が成立した。

内蔵timeoutは、ソース上も読取呼び出しから戻った後に時間を判定している。値を1秒にしても処理全体を1秒で打ち切る保証はない。外側の期限が別途必要。[worker.cpp](https://github.com/enzo1982/freac/blob/v1.1.7/src/engine/worker.cpp)

**exit 0、done、FLACデコード合格、非ゼロサイズをすべて満たしても、曲が完結しているとは限らない。** 今回はTOC期待サンプル数によって、約0.125秒しかない不完全出力を確実に除外できた。

また、通常キャンセルではエンジン自体が部分音声を削除する。呼び出し側が「中断中の全音声も必ず保持する」と約束してはいけない。完成済みの曲と診断は保持できるが、途中音声の厳密な保持を必須とする場合は採用条件の再検討が必要。

## 0-byte tempの扱い

元のアルバムに残った11個は保存した。衝突試験でできた別コピー上のtempだけを対象に、以下を実測した。

1. 処理が終了していること、名前がNN.flac.temp、サイズ0であることを確認。
2. 移動元と移動先の解決済み絶対パスが専用試験フォルダー内に留まり、移動先が未存在であることを確認。
3. LiteralPath指定で隔離先へ移動し、マニフェストを保存。削除はしない。
4. 音声FLACのハッシュが不変で、空tempも隔離先に残っていることを確認。

この手順は「安全な隔離」の検証であり、非ゼロの部分出力を自動削除する規則ではない。FLAC taggerのソースにはmetadata更新用の.temp処理があるが、今回空のtempが残った具体的原因までは確定していない。[FLAC tagger](https://github.com/enzo1982/boca/blob/v1.0.6/components/tagger/flac/flac.cpp)

## 外部精度照合

公式[CUETools 2.2.6](https://github.com/gchudov/cuetools.net/releases/tag/v2.2.6) ZIP（4,129,596 bytes）を取得し、公開SHA-256 `103b209502935c911f2162a5babfb21550476413aee13d88187e39783a2a2e32` と一致を確認した。CUETools.ARCUE.exeのSHA-256は `d0ec0ac91c5f77349f83795702885c6fa16e0a57a7854c314c87c7872cb03b47`。同梱License.txtで本体GPL v2以降を確認し、依存部品の条件とは区別する。ランタイムの追加インストールは不要だった。

ARCUEのソースでVerify／NoAudio、ARログ・タグ書込み無効、metadata検索なしの経路を確認した。元アルバムとは別の音声コピーとCUEに対して実行し、全実行後も入力コピーのハッシュが不変であることを確認した。[ARCUEソース](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.ARCUE/Program.cs)

| 照合条件 | AccurateRip | CTDB | ツールexit |
|---|---|---|---:|
| 未補正の元抽出、offset指定なし | DB登録あり、全11曲No match | 初回は通信timeout | 0 |
| 同じコピー、検証時のoffset +6 | **全11曲AccurateRip v2一致**。曲3はconfidence 60、他10曲は61 | 再試行では全11曲一致、主なアルバム候補は705/712 | 0 |
| 同じコピー、検証時のoffset -6（対照） | 全11曲No match | 全11曲一致 | 0 |

```text
CUETools.ARCUE.exe --verbose <copied-album.cue>
CUETools.ARCUE.exe --verbose --offset 6 <copied-album.cue>
CUETools.ARCUE.exe --verbose --offset -6 <copied-album.cue>
```

これは検証時の整列条件の比較であり、元ファイルを補正して書き換えたものではない。CTDBの一致だけで絶対的なoffset整列まで確認したとは扱わず、ARの主判定行を区別する。照合ツール自身も、全曲No matchやDB通信エラーを含むログでexit 0を返すため、終了値だけを正確性の証明に使えない。

初回の日本語通信エラーは文字化けがあり、再試行ではCP932で読み取ってUTF-8で保存した。コンソールの記録は文字列としての保存であり、生バイトと同一とは主張しない。

## 読取offsetの設定と全曲再読

ARCUEの正のwrite offsetは先頭の指定サンプルを飛ばして末尾にゼロを補う実装であることを確認した。CDRipの正のread offsetも対応する先頭位置を進める実装のため、専用portableコピーでread offset +6を試験する。[CUESheet offset処理](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.Processor/CUESheet.cs)、[CDRip読取処理](https://github.com/enzo1982/boca/blob/v1.0.6/components/decoder/cdrip/cdrip.cpp)

設定キーの識別子は、実測したDrive名 `Dell DVD+/-RW DW316` のWindows UTF-16LEに対するCRC32を8桁の小文字16進数にする公開ソースの規則から導出した。識別子は `58bdcd3a`。個体のシリアル番号ではなく、このモデル名からの導出値である。[Device.GetID](https://github.com/enzo1982/boca/blob/v1.0.6/runtime/common/metadata/device.cpp)、[String.ComputeCRC32](https://github.com/enzo1982/smooth/blob/v0.9.10/classes/misc/string.cpp)、[Number.ToHexString](https://github.com/enzo1982/smooth/blob/v0.9.10/classes/misc/number.cpp)

専用プロファイル `phase1-offset6` のRipper節へ、次を追加した。既存のphase1-probeやユーザーの他の設定は変更していない。

```xml
<value name="UseOffsetDrive-58bdcd3a">1</value>
<value name="ReadOffsetDrive-58bdcd3a">6</value>
```

プロファイルSHA-256は `73515993AF2642631C68257833604F4C63882D0C534B55BEFBE6908B0F02542E`。同じ版の別portableコピーへ配置し、既存設定を変えずに次の全曲試験を実行した。

```text
--config=phase1-offset6 --encoder=flac --drive=1:0:0 --track=all
--timeout=600 --threads=1 -d <new-job>/audio --pattern=<track>
--cuesheet=<new-job>/output.cue
```

| 検査 | 実測 |
|---|---|
| エンジン | 384.435秒、exit 0、11曲、stderrに診断なし |
| 独立TOC | 再読前後と元の盤のTOCが一致 |
| 独立FLACデコード・形式 | 全11曲合格、44,100 Hz／16-bit／2ch |
| 曲1〜10のサンプル数 | 元の独立TOC期待値と一致 |
| 曲11のサンプル数 | **期待9,987,180、実測9,987,174。6サンプル不足** |
| 全体の判定 | **FAILED_TOC_LENGTH。成功アルバムとして扱わない** |

設定の実効性をファイルを書き換えず診断するため、両アルバムを独立デコードし、PCMをメモリ上のハッシュへ逐次入力した。元アルバムの先頭6ステレオサンプル（24 bytes）だけを除いた407,382,840 bytesと、今回保存された全PCM 407,382,840 bytesのSHA-256が一致した：`ceb7c456d2c936e7eb43a6e0ebf77ab897bd4c0abd7fa71283f105d1c5746156`。元PCM全体は407,382,864 bytes。末尾のゼロ補完や生PCMファイルの保存はしていない。

従って、配布バイナリでも読取位置が+6進んだことを支持する実測が得られた。一方、末尾6サンプル不足の根本原因は未確定で、補完・修復して成功へ置き換えない。

さらに今回の出力の別コピーをoffset指定なしのARCUEで照合した。3.810秒、exit 0、全11曲AR v2一致（confidence 60/61）、CTDBも全11曲一致だった。しかし先頭に **`Padded some input files to a frame boundary.`** と表示された。照合用コピーの音声ハッシュは前後不変であり、外部検証器が入力を解釈する際の補完と、保存されたファイルの正しい長さは別に判定する。**AR／CTDBの一致は、保存ファイルのTOC長不合格を取り消さない。**

## 採否判断と設計上の学び

freaccmdは手動CLI抽出、全曲の基本的な形式検査、期限・中断後の復帰、読取offset適用と外部精度照合まで実測できた。ただし、この版・設定をそのまま正式採用する判断は保留する。採用ゲートに対する具体的なブロッカーは次の通り。

- offset補正後の最終曲が6サンプル短い。末尾をどう扱うべきか、別設定・版・エンジンの比較を含めて方針をレビューし、必要な再試験を決める。
- 内蔵timeoutは不完全な有効FLACをexit 0で返した。曲数・TOC長・診断の検査を通らない結果は成功扱いにできない。
- Ctrl+Cで途中音声が削除される。未完了音声の保持要件とエンジンの挙動を整合させる必要がある。

重要な学びは、プロセス成功・デコード可能性・長さ・外部照合を独立した条件として確認すること。複数の検査が成功しても、別の検査で観測した欠落を隠さない。今回は修正コードや常駐処理を追加せず、採否判断に必要な証拠として止める。

## 残る判断・物理操作

- 人による試聴は未確認。追加の直接CLI試験ではGUI操作を要求されなかったが、初回のユーザー手動実行についての明示確認は未了。
- 空トレイ、データCD、読み取り困難盤の試験は未実施。無断排出・盤の損傷・既存盤への書込みはしない。
- 読み取り困難盤での残存エラー検出は未検証。外部DBが使えない場合の採否方針も未決定。
- 末尾不足への対応、中断途中の音声保持範囲、正式な採用判断はレビューで確定する。境界補完を勝手に仕様化しない。

不一致音源や部分音源を公開せず、失敗を成功扱いしない。Phase 2への移行やPRのマージは行わない。


## レビュー後の短い比較調査と次試験（2026-12-29、未実行）

Dotsの489cb7cレビュー後に公式公開ソースと配布内容だけを再確認した。追加のCD読取・排出・長い再読は行っていない。

| 論点 | 確認と限界 |
|---|---|
| 公式版 | [公式latest release](https://github.com/enzo1982/freac/releases/latest)は確認時点で1.1.7。別の安定版へ上げれば直るという根拠は得られない。continuous/masterは配布版と同一視しない |
| 最終曲の境界 | [BoCA 1.0.6](https://github.com/enzo1982/boca/blob/v1.0.6/components/decoder/cdrip/cdrip.cpp#L394)では正offsetの最終曲にappendSamplesを設定し、読取bytes==0時にゼロを返す経路がある。masterにも同種の経路が残る。現象の根本原因や修正版バイナリの存在まで立証したものではない |
| lead-out | この最終曲境界の経路と[設定](https://github.com/enzo1982/boca/blob/v1.0.6/components/decoder/cdrip/config.cpp)から、offset補正時にlead-out外を実読できる設定は確認できなかった。DW316自体のoverread能力は未測定。補完された長さやAR一致を、末尾6サンプルの実読の証拠としない |
| 代替：CUETools Console Ripper | 取得済み公式2.2.6 ZIPにCUETools.Ripper.Console.exeが存在することを読み取り確認。[ソース](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.Ripper.Console/Program.cs)にはdrive/offset/secure/C2指定と単一WAV+CUE出力がある。ただしメタデータ自動照会、例外時の終了値、同梱部品のライセンス差、境界の実読・中断保全は別確認が必要。今回は起動していない |
| その他の元候補 | Express Ripは元比較でAR・残存エラー・offset境界の根拠が不足。CoreConverterはCD抽出CLI未立証、CUERipper GUIはCLI要件を満たす証拠に転用できない。今回の最短切り分けより優先する新根拠はない |

**推奨する次試験は一つ：同じfreaccmd 1.1.7／分離したread offset +6設定で、最終曲11だけを非圧縮PCM WAVへ抽出し、FLAC経路との差を切り分ける。** これは原因調査であり、採用合格を約束する試験ではない。全曲を繰り返す前に、約226秒の音源1曲へ限定する。

- 事前に実機対応とTOC同一性を再確認し、専用portableコピーのヘルプでsndfileエンコーダーのWAV指定を確認する。[公開コンポーネント](https://github.com/enzo1982/boca/blob/v1.0.6/components/encoder/sndfile/sndfile.cpp)はsndfile-enc、WAV形式を定義するが、配布CLIのヘルプを確認せず実行引数を確定しない。
- 条件：track 11、read offset +6、DSP無効、44.1 kHz/16-bit/2ch、新規出力先、曲timeout 600秒／外側900秒、stdout/stderrと設定ハッシュ保存。既存FLACを入力変換して代用せず、CDからWAVへ読む。
- 長さ検査：RIFFのdata chunkを独立に読み、4で割ったステレオサンプル数をTOCの9,987,180と比較する。44-byte固定ヘッダーを仮定しない。
- 精度検査：WAVのPCMと、保持済み+6最終曲FLACを独立デコードしたPCMを比較する。さらに全曲の別コピーで11曲目だけを新WAVへ参照する検証用CUEを作り、ARCUE offset 0の主判定・confidence・padding診断を確認する。元CUE・元音声は不変とし、検証用CUEの変更も明記する。
- 6不足がWAVでも再現すればFLACエンコーダーだけの問題という仮説を退け、長さ不合格を保持して次候補判断へ戻す。長さが合っても自動補完の可能性を調べ、実読の証拠がない末尾を「正しく回収」としない。不一致／DB不可／補完診断ありは要確認として保全する。推定・合成・補完による成功化はしない。

**停止と保全の仕様は緩和しない。** 完成済み音声、停止後に存在する部分ファイル、ログを保全する。[worker.cpp](https://github.com/enzo1982/freac/blob/v1.1.7/src/engine/worker.cpp#L458)のcancel時削除は実測と整合する。安全な代案は、将来の手動試験を1曲ごとの独立起動とし、通常停止要求では現在曲の自然終了後に次曲を起動しない方法。現在曲の終了までは待つため即時停止とは異なり、期限超過時の強制停止にはファイルが未確定になる限界が残る。現時点で「部分音声を必ず有効な形で残す停止方法」や代替候補の保証は得られていない。

外部照合が通信不可・DB不在・不一致なら音声と診断を保全し、未検証／要確認として公開しない案を維持する。仕様変更や採用確定は本人確認前に行わない。

本人の必要操作は、まず保持済みの正常系出力の冒頭・末尾・曲境界の試聴と所見共有。上記次試験は同じ許可済みCDが挿入された状態で次回の限定承認を使う計画であり、今回は実行しない。空トレイ／データCDは別試験として、本人の取り出し・差替えが必要になった時点でまとめて依頼する。困難盤は別途明示許可が得られるまで使用しない。


## 最終曲WAV切り分け試験（2026-12-29、実測済み）

bc5da86で提案した試験を、既に許可された現在PC・DW316・試験CDで実行した。対象限定の承認でCIM／ヘルプ／独立TOCを先に確認し、TOC一致後に最終曲11だけをread offset +6で新規出力先へ抽出した。排出・媒体差替え・恒久設定変更はしていない。

### 実機・版・設定の確認

- DW316はF:、MediaLoaded=True、Status=OK。freaccmdの対応は番号0／1:0:0。前回と同じ許可対象PCであることもローカルに記録。
- libdiscidの独立TOCは元の11曲盤と抽出前後とも一致。最終曲は16,985 sectors、期待9,987,180 stereo samples。
- freaccmd 1.1.7.5891、署名Valid、exe SHA-256 `42CB5D046D743385FED6040AE4F0DE05A0A655437A342541202283F356990A3C`。別の専用portableコピーを使用。
- profile phase1-offset6のSHA-256 `73515993AF2642631C68257833604F4C63882D0C534B55BEFBE6908B0F02542E`。offset +6、cdparanoia、DSP／自動排出／オンラインメタデータ無効の従来設定を保持。
- 配布バイナリの `--help=sndfile` はSndFile v1.2.0、`-f <val>` のwav指定を表示。名前付きプロファイルの認識も実測。

実際の抽出引数（共有用のパス表記）：

```text
--config=phase1-offset6 --encoder=sndfile --drive=1:0:0 --track=11
--timeout=600 --threads=1 -d <new-job>/audio --pattern=<track> -f wav
```

外側上限900秒。今回も専用実験の子プロセスだけを管理する補助スクリプトを使用し、アプリや常駐処理は追加していない。

### 独立検査の結果

| 項目 | 実測 |
|---|---|
| 抽出 | 33.313秒、exit 0、stdoutにdone、stderr診断なし |
| WAV形式 | PCM tag 1、44,100 Hz／16-bit／2ch、block align 4、176,400 bytes/sec |
| WAVファイル長 | 39,952,986 bytes |
| RIFF data chunk | 39,948,696 bytes、**9,987,174 samples** |
| TOC長判定 | **期待より6 samples不足、不合格** |
| WAVファイルSHA-256 | `F6FC52B8710E7471921851254F0969EDE390D6C36B655DD9EC377E543FEA7B17` |
| data chunkのPCM SHA-256 | `4010fc79505ab5672746a8cd495c52e685a9600587b212562c17ec97e008297b` |
| 前回offset +6最終曲FLACの独立デコード | 同じ39,948,696 bytes、同じPCM SHA-256。**バイト単位のPCM一致** |
| 既存音声の保全 | 未補正11曲＋補正済み11曲の22ファイルでハッシュ変更0。freaccmd残留0 |

RIFFをチャンク単位に走査し、宣言サイズと物理長、各チャンクの境界・アラインメントを検査した。fmt、data、LIST、cart、id3チャンクを確認。今回のdata開始は44 bytesだったが、ヘッダーを44 bytesと決め打ちせず、data chunkだけからサンプル数とハッシュを求めた。ファイル全体の長さからタグ領域をPCMと誤算入しない。前回FLACはXiph FLAC 1.5.0で生PCMへ独立デコードし、ファイル保存せず逐次ハッシュへ入力した。

今回はWAVでも不足と同一PCMが再現したため、**FLACエンコーダーだけに固有の問題という仮説は支持されない**。共通のCD読取／デコーダー／処理終了経路側の切り分けが必要だが、失敗した内部APIや根本原因までは確定していない。末尾のデータがゼロであることも、不足分が正しく回収された根拠には用いない。音声の推定・合成・補完・修復は行っていない。

### 外部照合の証拠と今回の制限

前回のoffset +6アルバムは、ARCUE offset 0で全11曲AR v2／CTDB一致とframe-boundary padding診断を実測済み。今回は新規の検証用コピーに曲1〜10の同じFLACと曲11の新WAVを置き、コピー側CUEの11曲目FILE参照だけをwavへ変更した。曲1〜10のファイル一致と曲11の独立PCM一致により、順序付き全PCMが前回外部照合した補正済み入力と等価であることを確認した。元CUE・元音声は変更していない。

ただし、今回のネットワーク権限要求の応答では追加grantを確認できなかったため、新WAV／混在CUEでARCUEのDB再照会は実行していない。これは新規照合成功でもDB障害の実測でもない。**保持済みの照合結果と今回のPCM等価性が証拠であり、新CUEのARCUE処理は未検証**として残す。再照会が可能になっても、paddingを伴う外部一致で保存長の不合格を覆さない。

### 判断・次手・本人の操作

正式採用とPhase 1完了は引き続き保留。同条件での全曲再読は追加せず、次は別候補CUETools Console Ripperの最終境界・offset・停止保全経路をソースで確認し、末尾の実読と補完を区別できる比較試験に進めるか判断する。公式への問い合わせを行う場合も、まず音声を含めない最小再現情報を準備し、投稿は別途許可を得る。現エンジンの修正や仕様緩和には進まない。

未完了：新WAV／混在CUEの直接外部照合、DW316のlead-out外読取能力、根本原因、困難盤の残存エラー検出、空トレイ／データCD、本人による試聴。外部照合不可・不一致の出力は保全して未検証／要確認、公開しない案を維持する。

本人の次の操作は保持済み正常系の冒頭・末尾・曲境界の試聴と所見共有。媒体差替えは今回不要だった。空トレイ／データCD試験を行う段階で取り出し・差替えをまとめて依頼する。今回の証拠から採用合格とは断定しない。


## Console Ripper比較の追加判断

[CUETools Console Ripper 2.2.6の比較確認](PHASE1-CUETOOLS-COMPARISON.md)で、実バイナリのUsageと同梱資料を確認した。末尾は公開ソース上ゼロ補完、metadata照会無効のCLI経路は未確認、異常停止時のWAV確定も未保証。このため現条件での比較抽出を見送り、正式採用は保留のまま。既存PCMの外部再照会やネット権限追加は行わない。
