# Phase 3：Disc IDとメタデータ候補判定の最初のslice

履歴：以下はPR #4初回6b72ff4／242テスト時点の記録。レビュー後に許可された最小HTTPS transportと注入テストは[別記](PHASE3-HTTPS-TRANSPORT.md)。transportの実装は追加したが、CLI/job接続・実queryは行わず、実音声やタグの境界は維持する。

2026-12-29、21:25 JST頃の本人の承認をDotが伝達。PR #3のsquash main `229d000c9e67d2edf700003c591b25358982ac9b`を確認し、そこからfeat/phase3-metadata-resolutionを作成した。旧work/phase2-cliを保全し、Git blob一致を検査したmainの59ファイルをwork/phase3-metadataへ用意。依存は既存cacheからoffline／ignore-scriptsで導入し、package/lockfileは変えていない。

このsliceは**独立TOC→Disc ID→候補の厳格判定を、架空データ／fake portで検証するところまで**。実盤照会、実メタデータ取得、実音声I/O、カバー取得、タグ書込み、再ripは行わない。新たな実HTTP clientやfetch CLIもない。Phase 2の品質方針A、fresh AR/CTDB not-run、総合review-required、公開不可を維持する。

## 一次資料と仕様の選択

- [MusicBrainz Disc ID Calculation](https://musicbrainz.org/doc/Disc_ID_Calculation)と[libdiscid v0.7.0 disc.c](https://github.com/metabrainz/libdiscid/blob/v0.7.0/src/disc.c)：first／last、lead-outと99 offsetsを大文字hex ASCIIで表しSHA-1、専用Base64へ変換。現在のall-audio／first=1／連続TOCだけを対応範囲とし、混在盤・特殊TOCを推定しない。物理盤の種類・TOCの由来はこの純粋関数では証明しない。
- [MusicBrainz API](https://musicbrainz.org/doc/MusicBrainz_API#discid)：non-MBID lookupは関連releaseをすべて返す仕様。厳密lookupではcdstubs=no、tocなし。TOC付き近似は別planとし自動選択しない。通常のentity lookupの25件制限と混同せず、prototype自体は25候補を上限として超過時に保留する。
- [JSON serializer一次ソース](https://github.com/metabrainz/musicbrainz-server/tree/4ce1fbd44e5c35a605a66fb9063833d5cff817b7/lib/MusicBrainz/Server/WebService/Serializer/JSON/2)：CDTOC／Release／Medium／ArtistCreditを参照。release詳細から全mediaを受け、positionを検査する。JSONの明示的なtrack title／artist-creditを要求し、XMLのtitle省略規則を理由に値を補わない。
- [Rate Limiting](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting)：1 call/sec以下、app名・版・連絡URLを持つUser-Agent。clientの開始間隔を1.1秒以上に直列化し、429/503のRetry-Afterを扱う。
- [Data License](https://musicbrainz.org/doc/About/Data_License)：coreはCC0、supplementaryはCC BY-NC-SA 3.0。APIは非商用利用無料、商用条件は別。libdiscidは[LGPL 2.1以降](https://musicbrainz.org/doc/libdiscid)、参照server sourceはGPL v2以降。DLL・serverコード・実メタデータを取り込まず、算式/API形式から新規TS実装した。追加依存0。

## 小さいモジュールと判定

| モジュール | 責務 |
|---|---|
| metadata/discid | 独立TOCの整数・順序・全長・588倍の整合性、804文字のhash入力とDisc ID。入力を変更しない |
| metadata/resolve | 厳密lookupとrelease詳細の検証。resolved／ambiguous／not-found／review-required／unavailableを分ける |
| metadata/windows | 予約名、禁止文字、末尾／先頭余白、dot、Unicode等の候補component検査とcase/NFC衝突検査。置換・パス生成なし |
| metadata/http | 固定GET記述、rate gate、deadline、有限response、異常判定。実transportは未提供 |
| metadata/client | exact lookup→必要な場合だけrelease詳細、最大2 requests。approximate fallback・別URL追従なし |

唯一のrelease referenceでも、それだけではresolvedにしない。詳細のrelease MBID、選択mediumのDisc ID／全TOC、format=CD、track-count／track-offset、全曲の順序／number／title／track ID／recording ID／artist-creditを要求する。全media位置が1..Nと揃うことからdisc number/countを得る。同じIDが複数mediumにあればambiguous、複数releaseも選択しない。欠落・NULL・不一致は保留し、配列の並べ替えや先頭選択をしない。

artist creditの表示名・canonical artist名・joinphraseを区別し、そのまま保持する。Various Artistsのalbum creditをtrack artistで置き換えない。recording titleやalbum creditで欠落track title／creditを補わない。date・country・metadataの推定durationなど、このsliceで使わない任意情報は生成しない。pregap／data-tracks／未知formatは保留する。

メタデータのresolvedは「この厳密候補の必須情報が揃った」という意味。ripVerification=review-required、tagWritingImplemented=false、publicationImplemented=falseを常に保持する。Disc ID自体の衝突や未登録版もあり、実際の版や音声品質が独立に確認できたという意味ではない。

## リクエストとI/O境界

将来の送信候補は次の固定HTTPS GETだけ。Disc IDは検証TOCから、release MBIDは厳密lookupからのみ得る。

```text
https://musicbrainz.org/ws/2/discid/{id}?cdstubs=no&fmt=json
https://musicbrainz.org/ws/2/release/{mbid}?inc=recordings+artist-credits+discids&fmt=json
```

User-Agentは `auto-cd-ripper/0.1 ( https://github.com/tamaroh/auto-cd-ripper/issues )`。Accept=application/json、Accept-Encoding=identity、credentials=omit、redirect=error、bodyなし。音声・hash・私有ログ・ファイルパス・認証情報は含まない。approximatePlanはtocを使う別型の記述だけで、executorは受け付けない。exact 404時も自動で近似へ移らない。

response URLは元と完全一致、statusは200／404／429／503だけ。JSON content type、UTF-8、header数32／name 64／value 512、body 1 MiB、nesting 64を上限にし、重複header／JSON key（Unicode escapeの重複も）・Location・圧縮・サイズ不整合を拒否する。元データを変更せず、有限rawBodyとrequest/statusをメモリのevidenceとして返す。

デフォルトgateは同一processのclient間で共有し、単調時計で開始間隔1.1秒以上・同時実行なし。待ち時間もrequest deadline（既定5秒、明示10〜30,000 ms）へ含める。Retry-Afterは秒とHTTP-dateに対応し、長い値を短縮しない。waitを1秒以下に区切ってtimer overflowを防ぎ、不正な指定は60秒cooldown。自動retry／pollingはない。別processや他アプリのIP全体のrateを統制した証明ではない。

timeout／cancel／異常は候補未確定。I/O終了未確認ならioUncertain=trueとし、当該gateの新規requestを止める。非協力的streamのreturnを無限に待たない。これはfake portの状態検証であり、実socket終了・再起動を跨ぐ復旧・JobStoreへの永続化は未実装。将来の実transportは受信後検査だけでなく、送信時点からTLS／redirect禁止／credential禁止／終了確認を保証する必要がある。

Windows検査は保守的なcomponent候補だけで、120 UTF-16 units上限。メタデータを置換せず、危険候補はreviewにする。[Windows命名一次資料](https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file)の予約名等を扱うが、完全なファイル名／root内配置／長いフルパス／実在名衝突の解決器ではない。実pathに使う段階で改めて検査する。

## テストと利用入口

check／build／**13ファイル242テスト**合格。Phase 2の157件を維持し、85件を追加。追加分はメモリ上の架空TOC／metadata／responseだけ。Disc IDの架空2曲vectorを別実装の.NET SHA-1（804文字ASCII）でも確認。日本語、Various Artists、3枚組のdisc 2、joinphrase、複数release／medium、曲数・順序・欠落・NULL・unsafe names、fixed URL、rate／Retry-After、未知I/O、EOF中止、並行lookupの証拠分離を検証した。CI合格や実サービス互換性の実証ではない。

利用入口は内部API `MusicBrainzCandidates(fakeTransport, optionalTestGate).lookup(validatedToc)`。実際に実行できる再現入口は次のテストで、実lookup CLIは追加していない。

```powershell
npm run check
npm run build
.\node_modules\.bin\vitest.cmd run tests/metadata-disc.test.ts tests/metadata-resolve.test.ts tests/metadata-client.test.ts --maxWorkers=1
```

全回帰のnpm testには既存のXiph toolsをPATHまたはFLAC_TEST_EXE／METAFLAC_TEST_EXEへ指定する。全回帰が扱う音声fixtureは合成非音楽だけ。今回、実盤、実メタデータ、実音声、cover、タグ、AR/CTDBデータにはアクセスしていない。一次資料の閲覧とGitHub上のコード作業を、実サービスへの盤データ照会とは数えない。

## 次の実テスト前提と残件

この小さいdraft PRのレビューで停止する。実queryを許可するCLI／transport・承認済みTOCとの結合・JobStoreの私有evidence保全、他clientとのrate調整、cache／再試行方針、実JSON互換性を次sliceで検討する。実盤のDisc ID照合や最小の実メタデータ取得は、その送信範囲と本人の許可を確認してから。tag/artwork/write/renameはさらに別の実装と検証が必要。optional fieldsや特殊TOCへの推定fallbackは追加しない。

Phase 4、SMB/Navidrome公開、排出、監視／service、恒久設定、Full access、main直接変更、マージは行わない。本人の媒体差替えや端末操作は今は不要。
