# Phase 1：現在のPCとDW316での検証記録

実施日：2026-12-29。状態：**初回の未補正11曲はFLAC・独立TOC長検査に合格。追加のoffset +6全曲試験では最終曲が6サンプル不足し、正式採用は保留。**

本書は初回の未補正試験の履歴。[追加の異常系・外部精度・offset検証結果](PHASE1-FAILURE-QUALITY-RESULTS.md)に最新の実測とブロッカーを記載する。以下の「未実施」は特記のない限り初回試験時点を示す。

## 対象と実行環境

ユーザーの指示により、当初想定のOliviaではなく現在のWindows PCで検証する。ユーザーが接続したDW316と、試験用として挿入したCDを使用。既存音楽、SMB、Navidrome、常駐設定は変更しない。

通常のPowerShellからユーザーが実行した読み取り結果：

| 確認 | 実測 |
|---|---|
| Win32_CDROMDrive | Dell DVD+/-RW DW316 USB Device |
| ドライブ | F: |
| MediaLoaded / Status | True / OK |
| freaccmd側の番号・デバイスパス | 0 / 1:0:0 |
| freaccmd | 1.1.7 (x86-64) |
| FLACエンコーダーのヘルプ | FLAC Audio Encoder v1.4.2 |

こちらの制限付きシェルからはCIM/PnP照会がアクセスエラー、freaccmd起動がDLL再配置エラーになった。一方、ユーザーの通常のPowerShellでは上表の照会・起動が成功した。このため、先の起動失敗だけをfre:acの不適合やDW316の問題と分類しない。両者の差が生じる詳細原因は未確定。

## 入手物・設定

fre:acは[公式1.1.7 Windows x64 portable ZIP](https://github.com/enzo1982/freac/releases/download/v1.1.7/freac-1.1.7-windows-x64.zip)を使用。ZIPは22,135,545 bytes、SHA-256は `EF45665AAE6C1C0EB4C0ECD8ECC6BED24F02F3CDDF6CFD72D8E5C9BC858BF110`。freaccmd.exeのFileVersionは1.1.7.5891、SHA-256は `42CB5D046D743385FED6040AE4F0DE05A0A655437A342541202283F356990A3C`、AuthenticodeはValid（Robert Kausch）。本体の同梱COPYINGはGPL v2、CDRip.dllはv2.4で存在・署名を確認。依存部品の条件は本体ライセンスと区別する。ZIPハッシュは今回取得物の同一性記録であり、fre:ac公式チェックサムとの一致を確認したものではない。

32-bit版も起動切り分けのため取得したが、実際の抽出にはx64版を使用した。

抽出には公式ZIPから別途展開した専用コピーと、名前付き設定 `phase1-probe` を使用する。設定ファイルのSHA-256は `2DD723AFC4D3D20082ED6D1287308AE21BD650E87A79E97CA222345F30FFF2DA`。

- Ripperの `CDParanoia=1`、`CDParanoiaMode=3` を明示。
- DSP、チャンネル交換、自動CDDB照会、CD-Text/CDPlayer.ini参照、自動抽出、自動排出を無効化。
- AccurateRipはこの分離試験では無効。オフセット値は推定して設定しない。
- エンコーダーは `flac` を明示、出力名は曲番号のみ。FLACのタグにあるunknown値を正しいアルバム情報として公開しない。

設定名・XML構造はsmooth 0.9.10、設定キーとcdparanoiaモードはBoCA 1.0.6公開ソースで確認した。配布バイナリ側では名前付き設定の認識を確認し、設定入力と実行後コピーを保存している。設定の選択と、実際に残存エラーを検出できることは別の検証事項。

参考ソース：[freaccmd](https://github.com/enzo1982/freac/blob/v1.1.7/src/startconsole.cpp)、[CDRip decoder](https://github.com/enzo1982/boca/blob/v1.0.6/components/decoder/cdrip/cdrip.cpp)、[CDRip configuration](https://github.com/enzo1982/boca/blob/v1.0.6/components/decoder/cdrip/config.cpp)、[XML configuration](https://github.com/enzo1982/smooth/blob/v0.9.10/classes/misc/config.cpp)。

freaccmd 1.1.7の標準CLI経路には入力・出力のverification設定をFalseにする処理があり、GUIでのAccurateRip対応をそのままCLI検証済みと扱わない。独立した検査を継続する。

専用portableコピーの `freac.xml` に用いた入力設定（既存設定には上書きしない）：

```xml
<?xml version="1.0" encoding="UTF-8"?>
<ConfigFile>
  <configuration name="default" />
  <configuration name="BoCA::phase1-probe">
    <section name="Ripper">
      <value name="CDParanoia">1</value>
      <value name="CDParanoiaMode">3</value>
      <value name="SwapChannels">0</value>
      <value name="JitterCorrection">0</value>
      <value name="AutoReadContents">0</value>
      <value name="AutoRip">0</value>
      <value name="EjectAfterRipping">0</value>
      <value name="ReadCDText">0</value>
      <value name="ReadCDPlayerIni">0</value>
      <value name="ReadISRC">0</value>
    </section>
    <section name="Processing">
      <value name="EnableProcessing">0</value>
    </section>
    <section name="freedb">
      <value name="AutoCDDBQueries">0</value>
    </section>
    <section name="AccurateRip">
      <value name="Enabled">0</value>
    </section>
  </configuration>
</ConfigFile>
```

他のPCで再現する場合、通常PowerShellからCIMとfreaccmdのドライブ一覧を確認し、DW316に対応するデバイスパスへ置き換える。ドライブ番号やF:が恒久的に同じとは仮定しない。

## 手動1曲試験

通常のPowerShellから、ユーザーが手動検証用の補助スクリプトを起動した。実行するたびに新規のローカル作業ディレクトリを作成し、既存出力は再利用しない。補助スクリプトはPhase 1の実験用で、アプリ本体や常駐処理ではない。

実際のエンジン引数（パスは共有用に置換）：

```text
--config=phase1-probe --encoder=flac --drive=1:0:0 --track=1
--timeout=600 --threads=1 -d <new-job>/audio --pattern=<track>
--cuesheet=<new-job>/output.cue
```

| 項目 | 実測 |
|---|---|
| 開始（UTC） | 2026-12-29T02:47:17.9818741Z |
| 経過 | 67.026秒 |
| 終了コード | 0 |
| 外側の時間上限 | 900秒、到達せず |
| エンジンstdout | Track 1を処理してdoneと表示 |
| エンジンstderr | 診断テキストなし |
| 出力 | 01.flac、36,059,037 bytes |
| Xiph flac 1.5.0 --test | exit 0、ok |
| metaflacによる形式 | 44,100 Hz／16-bit／2ch |
| サンプル数 | 12,199,236（約276.6267秒） |
| 検査済みPCM MD5 | 8d786b81003666d1215c5085ab11e1ad |
| FLACファイルSHA-256 | 74E75E84BB86BF2FFDDF262AF11E62F6E17AC70931E2AF1D2E3F198473D57E22 |
| AccurateRip | 未実行 |
| 独立TOCとの長さ照合 | 20,747 sectors ×588 = 12,199,236 samplesで一致 |
| 試聴 | 未確認 |

生成CUEは1曲の出力を記述しているが、CD上の独立TOCの証拠には用いない。

初回の補助スクリプトはStart-Processが返すProcessオブジェクトから終了コードを取得できず、ドライブ一覧の段階で停止した。CD抽出前の補助側の不具合として記録し、ログと空の音声出力先を保持した。.NET Processで起動・待機・非同期stdout/stderr取得を行う形に修正し、独立FLACツールの正常終了0と不正オプション終了1を実測してから再試行した。

## 全曲試験と独立照合

同じCDを使用し、別の新規出力先で `--track=all` として手動起動した。1曲timeoutは600秒、外側の総時間上限は7,200秒。libdiscidで抽出前と後のTOCを取得し、同一であることを確認した。TOC取得はCDの読み取りだけで、オンライン照会はしていない。

| 項目 | 実測 |
|---|---|
| エンジン経過時間 | 384.260秒（6分24.260秒） |
| エンジン終了コード | 0、timeoutなし |
| 音声曲数／出力FLAC数 | 11／11 |
| 全FLACのデコード検査 | 11曲ともXiph flac --test exit 0 |
| 全曲の形式 | 44,100 Hz／16-bit／2ch |
| 全曲の長さ | 独立TOCの曲別セクター数×588と全曲で一致 |
| 総サンプル数／音声時間 | 101,845,716／2,309.426667秒 |
| 抽出前後TOC | 一致 |
| 1曲目の再読比較 | 検査済みPCM MD5とFLAC全体のSHA-256が先の1曲試験と一致 |
| AccurateRip／試聴 | 未実施／未確認 |

| 曲 | TOCの長さ（sectors） | 期待サンプル数 | FLACサンプル数 | デコード |
|---|---:|---:|---:|---|
| 01 | 20,747 | 12,199,236 | 12,199,236 | 合格 |
| 02 | 12,347 | 7,260,036 | 7,260,036 | 合格 |
| 03 | 14,804 | 8,704,752 | 8,704,752 | 合格 |
| 04 | 12,742 | 7,492,296 | 7,492,296 | 合格 |
| 05 | 13,481 | 7,926,828 | 7,926,828 | 合格 |
| 06 | 13,556 | 7,970,928 | 7,970,928 | 合格 |
| 07 | 15,369 | 9,036,972 | 9,036,972 | 合格 |
| 08 | 11,850 | 6,967,800 | 6,967,800 | 合格 |
| 09 | 18,928 | 11,129,664 | 11,129,664 | 合格 |
| 10 | 22,398 | 13,170,024 | 13,170,024 | 合格 |
| 11 | 16,985 | 9,987,180 | 9,987,180 | 合格 |

libdiscidのlead-out値173,357には開始側150セクターが含まれる。上表の曲別長さ合計173,207セクターを音声時間の根拠とし、表示されたディスクLengthをそのまま音声時間として転用しない。

全曲処理後に `NN.flac.temp` が11個、すべて0 bytesで残っていた。検査済みのFLACとは区別して保持する。生成原因と後片付け方法は未確認で、自動削除や完成アルバムへの同梱はしない。

全曲の再読一致を確認したわけではなく、再読比較は1曲目だけ。デコード成功・TOC長一致・1曲再読一致から、CD原音との完全一致や他のディスクへの一般的な信頼性を断定しない。

## 独立検査ツール

- [Xiph FLAC 1.5.0](https://github.com/xiph/flac/releases/tag/1.5.0)のWindows ZIPを取得。公開SHA-256 `53f1500f0d6e7c61379d7fee50d4a9f7f504c650009506d9ba015530d76c0dde` と一致。Win64のflac/metaflacを使用し、実際の1曲FLACのデコード・STREAMINFOを確認した。
- [libdiscid 0.7.0](https://musicbrainz.org/doc/libdiscid)の公式Windows ZIPを取得。公開SHA-256 `9a7b655e30401b6b5d5d0b2906c758e0d759619ed7f60e512f369e581473c555` と一致。同梱のdiscid.exeはTOCのみを読み、ネット送信や音声抽出を行わない。[同梱CLIのソース](https://github.com/metabrainz/libdiscid/blob/v0.7.0/examples/discid.c)
- 制限付きシェルからのdiscid F:はデバイスを開けずexit 1。通常のPowerShellからの抽出前後TOC取得は成功し、11曲の長さ照合に使用した。MusicBrainzへの照会・メタデータ付与には進まない。

## 最新状態と未完了事項

追加試験では異常系・timeout・Ctrl+C・安全な再試行、空temp隔離、AR/CTDB照合とoffset付き全曲再読を実測した。専用portable設定の読取offset +6は適用されたが、最終曲がTOCより6サンプル短く、長さ検査不合格。外部照合の一致でこの欠落を成功扱いにしない。詳細は[追加結果](PHASE1-FAILURE-QUALITY-RESULTS.md)を参照。

人による試聴、初回手動実行中のGUI操作不要の明示確認、読み取り困難盤での残存エラー検出、空トレイ／データCD、境界処理・途中音声保持・offline時の採用方針は未完了。正式採用とPhase 1完了を保留し、Phase 2への移行は行わない。

音声・機器固有情報・生の絶対パス入りログはローカルのwork内に保管し、リポジトリには追加しない。再現情報はエンジン版、設定、引数、下記検査コマンド、実測表で共有する。

```text
flac.exe --test <track.flac>
metaflac.exe --no-filename --show-sample-rate --show-bps --show-channels --show-total-samples --show-md5sum <track.flac>
discid.exe <confirmed-drive-letter:>
```

この記録は正常系一枚の途中成果。全体の[計画](PLAN.md)と[採否ゲート](PHASE1-RIPPING-ENGINE-SPIKE.md)を満たしたとは扱わない。
