# Phase 3：ローカル手動metadataのcopy-only fallback

**現在：** [一回の直前確認で停止・launcher未起動](PHASE3-MANUAL-TRIAL-RESULT.md)。原本不変、コピー/タグ/onceなし。以下の準備完了・fixture記述は履歴。

**最新状態：** [実準備の非識別結果](PHASE3-MANUAL-PREPARATION-STATUS.md)。本人の直接許可後、同じ11曲のread-only照合・新規tag-only rootと固定private record/plan/launcher準備を完了。実タグ/copy/launcher起動/once消費は未実施、Dotレビュー待ち。以下のfixture限定記述は実準備前の実装・テスト履歴。

旧照会の復旧と独立した最小経路。本人が確認した一つのローカルJSON recordから**新しいコピーだけ**にタグを書く。MusicBrainz exact一致ではなく、provenance=manual-review、MusicBrainz=not-run。MBIDの入力欄/タグはなく、候補や名前を捏造・補完しない。現在は架空recordと新規silence FLAC/test rootの結合試験のみで、実音声/実metadataは未使用、通常manual-tag/tag/metadata CLIも封印。

## 最小UX

1. 承認済みのローカルTOC/source pinから、tool側で曲順・source file/hash・安全なoutput basenameを用意する。本人にhashやTOCを手入力させない。composeBoundManualRecordが外部固定request pinから既存Phase2 bindInputで独立照合し、pure関数composeManualRecordへ渡す。今は合成fixtureでだけ接続し、実job読取りはまだしていない。
2. 本人がalbum・albumArtist・disc番号/総数・各曲番号/title/artistだけを明示入力する。日本語・Various Artists・`甲 feat. 乙`等の表示文字列をそのまま採用し、空欄から他の値へfallbackしない。
3. 本人は表示名一覧を確認する。対応TOC/source pin/順序/安全名は独立照合の結果から機械で結び、record全体のfile SHAをprivate実行設定に固定する。表示名の確認と実操作の許可を区別し、同じ返信で提供できる許可案を準備する。
4. review用のrunManualTrialが外部request pin/個別操作承認/固定設定を確認してtagManualRecordへ渡す。公開出力は非識別summaryだけ。record/pin/path/metadata本文はprivateのまま。

本人が用意する表示部分の**架空例**（実CD情報ではない）:

```json
{
  "album": "架空の手動盤",
  "albumArtist": "Various Artists",
  "discNumber": 1,
  "discCount": 1,
  "tracks": [
    {"number": 1, "title": "架空曲一", "artist": "甲 feat. 乙"},
    {"number": 2, "title": "架空曲二", "artist": "演奏家丙"}
  ]
}
```

対応source/TOCは別albumと混ぜない。曲数/順序や独立TOC長は機械検査するが、「この曲の正しいタイトルか」は本人の確認事項。今回この例を本人の承認済み実metadataとして扱っていない。

## 実装と受入れ

- 単一recordをstrict UTF-8/JSON・closed schemaで読み、本人確認flag/file pinを検証。tocと全source/output名がrecordと一致することも検査し、native/最終境界でfileを再確認。変更時は新jobを失敗にして証拠/コピーを保持する。
- 手動fieldsにlookup/release/MBID等を混ぜない。tagはALBUM/TITLE/ARTIST/ALBUMARTIST、track/disc番号・総数だけ。表示文字はpath変換と分離し、危険文字を含む表示名でも安全な別basenameを明示する。case/NFC/予約名/衝突拒否は既存処理を再利用。
- 既存tagCopiesのsource hash、全PCM decode/STREAMINFO MD5、44.1kHz/16bit/2ch、独立TOC完全長、wx copy、UTF-8 tag import/readback、全source/outputの最終snapshotを再利用。正しいmanual metadataでも6フレーム短いFLACは失敗。
- 新copyの旧commentは置換するので、元にあったMusicBrainzタグをコピー側へ残して「一致済み」と誤認させない。元fileへのtag writerは起動せず、元byte/hashは不変。
- metadata-provenance.jsonとresultにmanual-review/record pin/userConfirmed/MusicBrainz not-runを保存。AR/CTDBもnot-run、statusはreview-required、publication=false。旧MusicBrainz job/lease/once/claimを更新しない。manual入力は旧試行の履歴を解決したことにならない。

## 結合試験と実用前の確認

新規silence FLACと架空metadataで、既存の公式flac/metaflacを使いcopy-only edit→readback→全decodeを実行。日本語/VA/join phrase、pathとタグの分離、MBID非生成/継承排除、確認なし/古いpin/record変更拒否、TOC/曲順/品質、元file不変、通常built manual-tag CLI封印を検証。root privacyはfake proof、実private root/音声/metadata/bootへは触れていない。

Windows／Node 24.14.1で`npm run check`と`npm test`（build含む）合格、24ファイル572テスト。以前の559件を維持し、独立binding/限定wrapperの13件を追加。新manual/既存taggingの初期結合55件も通過したうえで、UX組立ケース追加後の全体を確認した。実サービス/実音声/ACL/CIの合格ではない。

本人入力として必要なのは、同じ許可済みCDのalbum/albumArtist/disc情報と全曲title/artistのローカル確認。実試験の前に、review済みwrapper/private固定設定で既存TOC/source jobをread-only確認してrecordを組み立て、本人が最終recordを確認する必要がある。今は実recordを作ったり本人入力をチャットへ求めたりしていない。

その後に別途求める操作承認案は、**確認済みrecordと同じ許可済みsourceのみをread-onlyで読み/全decodeし、新規専用private stagingのcopyへだけタグを書き、前後PCM/長さ/hash/読戻しを検証する一度の手動試験**。最大120秒（各process30秒）、既存file・衝突・partialは上書き/削除せず保全停止。公開出力は非識別summaryのみ。必要なroot/子fileのprivacy/ACLや空き容量、runtime pinsとmetadata source pinは実行前にreviewする。追加媒体/別sourceやrootの権限変更はこの案へ含めない。

実native入口はまだ開放せず、本人への質問・実試験はこのreview後。GET、旧復旧marker解除、再起動/boot query、画像、SMB/公開/Phase4/常駐/恒久設定/Full access/main変更/マージは一切含めない。失敗/停止保全とquality Aを維持し、同じdraft PR #4で停止する。

次の一度の実試験へ向けた固定request/source/record/runtime/操作承認、private guardとonce保全、本人の一回の表示入力/許可案・具体的な実行順は[限定wrapper準備](PHASE3-MANUAL-TRIAL-PREPARATION.md)を参照。現時点でlauncherの実行や実データ準備はしていない。
