# Phase 1：CUETools Console Ripper 2.2.6の比較確認

確認日：2026-12-29。状態：**公式配布物・ソース・実バイナリのヘルプを確認。抽出条件が揃わずCD抽出は未実施。現条件での代替採用は保留。** freaccmdの6サンプル不足を解消した実績とはしない。

## 配布物・ライセンス・ヘルプ

取得済みの[公式2.2.6 ZIP](https://github.com/gchudov/cuetools.net/releases/tag/v2.2.6)を使用。公開SHA-256 `103b209502935c911f2162a5babfb21550476413aee13d88187e39783a2a2e32`との一致は先の取得時に確認済み。

| 部品 | 今回の読み取り確認 |
|---|---|
| CUETools.Ripper.Console.exe | 17,408 bytes、FileVersion 2.2.6.0、SHA-256 `69725D64BACAAECC284B0207409A6FCDDCD33F7D3BEFB6AF671E9F03E420D956` |
| plugins/CUETools.Ripper.SCSI.dll | FileVersion 2.2.6.0、SHA-256 `03F904CE77C4BF125235AD9E67176B9E3DE43289FA3A8953482D9B7A8ADC921E` |
| 同梱License.txt | SHA-256 `C191B371C08A5AFF28C01E29E99407F1673A74711DD780DF62720A4A490B7925`。CUEToolsはGPL v2以降の記載。他の部品は個別条項 |
| 実行時表示 | GPL v3以降。Console／SCSIの公開ソースヘッダーはGPL v2以降。表示を一律化せず、将来の再配布条件と依存部品の確認は別ゲートとする |
| runtime設定 | .NET Framework 4.7向け、plugins探索あり。今回のヘルプは既存環境で起動し、ランタイム追加は不要だった |

公式[Consoleソース](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.Ripper.Console/Program.cs)を確認してから、新規の空作業先で `CUETools.Ripper.Console.exe --help` を一度だけ実行した。この版のソースでは--helpを専用オプションとして扱わず、不明引数のUsage表示からreturnする。**引数なし実行は抽出へ進むためヘルプ目的に使わない。** Usageはドライブ列挙を行うが、CDをOpenする経路より前にreturnする。

実測は0.153秒、exit 0、timeoutなし。stderrへ2.2.6の版表示とUsage、F:の列挙、secure／burst／paranoid／drive／offset／C2／test／d8／beの説明を出力した。stdoutは空。音声・CUE・抽出ログは作成されず、補助側が保存したstdout／stderr／実行記録だけを保持した。Usageの名称はCUERipper.exeだが、起動したファイルは上表のConsole版であり、GUI版は起動していない。

## 境界・停止・照会・排出の比較

以下はv2.2.6公開ソースの確認であり、配布バイナリによる抽出・キャンセルの実測ではない。

| 項目 | 根拠と現条件の判断 |
|---|---|
| 正offsetの末尾 | [SCSIDrive.Read](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.Ripper.SCSI/SCSIDrive.cs#L1191)はPosition=sampleOffset-driveOffset、Length=588×TOC.AudioLength。sampleOffsetがLength以上でPositionがまだLength未満の範囲はゼロを返す。+6ならその末尾分を補完する経路であり、回収した実サンプルとは扱えない |
| overread | 同ファイルのPrefetchSectorは終端をTOC.AudioLengthに制限する。確認したCLIにlead-out overreadを選ぶ引数はない。この経路でDW316のlead-out外読取能力を証明できず、長さが揃っても欠落解決の合格にしない |
| 出力と試験範囲 | 単一の全盤WAV＋CUE。最終曲だけの選択や曲別FLAC、出力先を指定する引数は確認できない。新規作業先で衝突時に連番名を使う経路はあるが、今回の単曲切り分けと同じ短い比較にはならない |
| メタデータと外部照会 | Consoleの通常経路はCTDB ContactDB（MetadataSearch.Fast）とAccurateRip照会を抽出前に呼び、最初のメタデータ候補をファイル名／CUEへ使う。offsetを非ゼロで明示してもこの照会は省略されない。offline／metadata無効のCLI引数は確認できない |
| testの意味 | --testはTOC取得後の読取コマンド自動検出まで進むため、単なるヘルプでもdry-runでもない。今回実行していない |
| 排出 | ConsoleからEjectDiskを呼ぶ箇所や排出オプションは確認できない。SCSI側には排出APIがあるが、Consoleの正常Closeと区別する。無排出の実機抽出実績は今回なし |
| 通常終了 | 音声ループ後にWAV Close、抽出ログ保存、最後にCD Close。完了ログにはFailedSectors等の診断があるが、エラーをexit 0と区別できるとは仮定しない |
| Ctrl+C／例外 | Consoleに専用CancelKeyPress、途中出力の確定・CD Closeを保証するfinally／usingは見つからない。Release経路は例外をcatchして表示するがvoid Mainで失敗の非ゼロ値を設定していない。OS終了時のハンドル解放と正常確定は別問題 |
| 部分ファイル | [WAV writer](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.Codecs/WAV/AudioEncoder.cs)にはCloseとDeleteが別にある。ConsoleはDeleteを明示呼出ししないが、FinalSampleCountを予定全長に設定するため、異常停止後の残存WAVが長さ・ヘッダーとも正しいとは約束できない。部分保持の実測は未了 |

## 採否と次の一手

この配布版をそのまま動かしても、現時点では「末尾を実読できたか」の比較にならず、無効化できないメタデータ照会と停止保全の未確認も残る。**現行要件を緩めて採用せず、比較抽出も今回は実行しない。** ソースの補完経路を実行して長さを揃えたことを成功扱いしない。

次の一手は、公式で利用可能な変更なしのCLI経路に、(1) metadata／DB照会を無効化、(2) lead-outの実読と補完を区別、(3) 中断時の既存部分ファイルを保全、を満たす設定または別配布物があるか確認すること。現版で存在しない引数を作らず、独自パッチや抽出実装には進まない。

公式へ問い合わせる場合の短い確認案：

> Windows Console Ripper 2.2.6で、メタデータ照会を止め、正のread offsetの末尾をゼロ補完と区別して実読し、キャンセル時の部分WAVを保持する、公開されたCLI設定または公式ビルドはありますか。現在の公開ソースでは各条件を確認できませんでした。

これは問い合わせ案であり、投稿していない。送信が必要なら本人の許可を得る。条件を満たす別候補が見つかった後に、同じ許可済みCDのCIM／独立TOCを再確認し、新規専用出力・明示期限・既存音声ハッシュ保全・限定承認の比較計画を確定する。今回、抽出条件が先に不成立だったためCDの存在／TOCの再照会も行わず、ヘルプにF:があることをCD一致の証拠にはしていない。

既存の未補正／補正済み22ファイルは今回もハッシュ変更0、freaccmd／Console Ripper残留0。ネットワーク権限の追加要求、排出、恒久変更、SMB、Phase 2、マージは行っていない。本人の試聴は引き続き未確認。今回の比較のための媒体差替えや追加物理操作は不要。
