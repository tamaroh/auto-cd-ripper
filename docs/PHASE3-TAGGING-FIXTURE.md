# Phase 3：copy-onlyタグ付けの独立fixture slice

Dotのd5d7b2aレビュー後、実復旧・照会を保留してタグ部分だけを前進。架空TOC/厳密metadataと合成非音楽FLAC（silence）に限定し、既存11曲・実metadata・実private root・過去証拠は読み書きしない。通常CLIは`tag`も含め封印。追加のDB照会・再試行・実タグ操作は未承認。

## 入力とタグ

`planTags`は独立TOCに対してlookup/releaseを再解決し、一意なexact release/mediumと明示的な`adopt.releaseId/discNumber`の一致を要求。曖昧・欠落・NULL・曲順/TOC不一致は停止する。`tagCopies`は明示source hashと新規専用job名を受ける注入専用関数で、real metadata receipt/Phase 2 jobへ接続するCLIではない。

| タグ | 採用値 |
|---|---|
| ALBUM / TITLE | release / trackの表示名そのまま |
| ARTIST / ALBUMARTIST | creditのname＋joinphraseを順に連結。Various Artistsも明示値のみ |
| TRACKNUMBER / DISCNUMBER | 明示採用mediumの曲位置／disc位置 |
| TRACKTOTAL＋TOTALTRACKS / DISCTOTAL＋TOTALDISCS | 選択mediumの全曲数／releaseの全disc数 |
| MUSICBRAINZ_ALBUMID | release ID |
| MUSICBRAINZ_TRACKID / MUSICBRAINZ_RELEASETRACKID | recording ID／release track IDを区別 |
| MUSICBRAINZ_ARTISTID / MUSICBRAINZ_ALBUMARTISTID | 各creditのartist ID、複数値は順に保持 |

タグはUTF-8単行テキストにし、改行/NUL/不正Unicodeを拒否。読戻しはfield/valueの完全なmultiset一致を要求し、余分・欠落・重複を許容しない。日本語・join phrase・`=`等の表示値を勝手に置換しない。

パスは別入力の安全なflat basename（例`01.flac`）を使う。Windows予約名/危険文字/末尾dot・space、case/NFC衝突、保守的な全path長250を検査。タグからフォルダ名を自動生成・変換しない。既存resolverの保守的なWindows名拒否は緩和せず、そのmetadataは引き続き保留。危険文字の変換方針・完全階層命名は後続の別設計。

## コピーと独立検証

1. policy A/保存offset 0・AR/CTDB not-run、source全曲順/数/hash、source/staging非重複を確認。既存の公式flac/metaflacとWindowsの同一directoryのlibFLAC.dllを明示pinで確認。
2. 注入した固定root gateで新規fixture stagingを検査。jobは排他mkdir、既存jobは失敗markerも書かず保持。source全曲を独立全デコードし、PCM MD5＝STREAMINFO、44.1kHz/16bit/2ch、独立TOC完全長、source snapshot不変を確認する。
3. `wx`作成のstream copyへ書く。失敗時の自動削除を避け、部分ファイルを保持。copy hashと元snapshotを再検査。元ファイルには書込み操作を渡さない。
4. **作成したコピーだけ**にmetaflacのremove-all-tags/import-tags操作を行う。前者はこの新コピーのcommentを採用値に置換するためであり、元タグや既存出力は変更しない。importファイルは新規UTF-8・排他作成、shell経由なし。
5. exportしたraw logをfatal UTF-8で読み、stdoutと全tag multisetを照合。コピーを再び全デコードしPCM MD5/TOC長を元検査と比較する。全source/outputの最終snapshotと出力inventoryを再検査して初めてreview-required。FLAC全体hashの変更はタグによる意図したもの、元hashとPCMは不変である。

process上限30秒／全体abortは120秒。unknown processは以後のnative呼出しを止め、recovery-requiredを残す。failure/cancelではコピー・部分出力・タグ入力・logを保持し、再実行は同じjobを採用しない。root外/親/既存ACLの変更、cleanup、公開はない。

## ツール根拠と依存

既存公式Windows packageのREADME/manualがFLAC 1.5.0を識別し、同梱ヘルプでUTF-8制御・import/export操作を確認。package内COPYINGとREADMEの区分は、CLIがGPL、libFLACがXiphのBSD系ライセンス。実行fileと必要DLLは既存配置をread-onlyで使い、同梱・再配布・追加依存導入はしない。pinはfixture準備時と各native呼出し前に照合するが、OS DLL全体の真正性や敵対的raceを保証するものではない。

一次資料：[Xiph metaflac manual](https://xiph.org/flac/documentation_tools_metaflac.html)のUTF-8/import/export仕様、[MusicBrainz Picard tag mapping](https://picard-docs.musicbrainz.org/en/latest/appendices/tag_mapping.html)のVorbis field対応。package同梱`README-for-these-builds.txt`、`README-for-the-project.md`、`manuals/metaflac.md`、`COPYING.GPL`、`COPYING.Xiph`もread-only確認済み。資料の確認は盤ID等を伴わない公開文書参照だけ。

## fixture検証と限界

新しい合成silence FLACを実際の公式toolでタグ編集し、前後全デコードと読戻しを実行。架空の日本語・Various Artists・複数artist/join phrase・disc 2/2・MBID役割を検査。Windows危険名/case/NFC衝突、曖昧/欠落/混在metadata、元/tool pin、短い有効FLAC44,094 frames、部分source、既存job、コピー途中失敗、タグ読戻し不一致、PCM破損、unknown process/cancel、外部writerによるfixture元変更、余分な部分出力、通常built CLI封印を回帰確認。

Windows／Node 24.14.1で`npm run check`と`npm test`（build含む）合格。19ファイル468テスト、d5d7b2aの434から34件追加。tagging単体のfixture試験も実行済み。

rootのprivacy proofはfake注入であり、実private root/ACLの再検査や実音声タグ検証ではない。元入力変更のfault testは新規合成fixtureへの外部writerを模擬し、tagger自身の書込み命令は常にcopy先だけ。OS I/O stall/電源断/任意reparseや敵対的TOCTOU、実process強制停止、実metadata receiptへの接続、再開/receipt受入れ、artwork、全ライブラリ階層は未検証/未実装。result.jsonだけで公開を認めない。

[復旧の停止証明・世代管理・耐久journalの残件](PHASE3-RECOVERY-CONTRACT.md)を維持。旧trialのwire unknown/上限1・消費済み/復旧状態はそのまま、実HTTP/再試行/実タグ/画像/光学操作なし。品質A/fresh AR・CTDB not-run/review-required/公開不可。同じdraft PR #4で停止してレビュー待ち。
