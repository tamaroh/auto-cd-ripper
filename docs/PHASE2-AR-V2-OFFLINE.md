# Phase 2：AR v2のオフライン最小実装

以下は7a05fc3の数値/API prototypeの記録。その後、[既存FLACとのオフライン結合](PHASE2-OFFLINE-FLAC-RESULTS.md)を承認範囲で追加した。実通信・総合matchedへの変更は行っていない。

本人は後に外部DB照合を延期してローカル基準でPhase 2を区切ることを承認した。[現在の受入基準・後続バックログ](PHASE2-CLOSEOUT.md)を参照。このprototypeの残件を、現在のローカル受入の未合格条件とは扱わない。

2026-12-29。Dotが8c4b372のARCUE停止判断をレビューし、代替API案の最小実装・合成PCM／架空応答のテストまで承認。**実在盤の検証と実DB通信は今回行わない。** 既存ARCUE、実11曲、実盤ID、生ログは開かず、再rip・実媒体操作もしていない。

計算・リクエスト記述・応答判定を分離した内部APIを追加した。実HTTP transport、実FLAC→計算器の接続、CLIオプションは提供しない。製品の外部判定はnot-run／review-requiredのまま。ARだけで総合matchedへ移す判断はDotの別レビュー待ち。

## 補填しないoffset +6の必要範囲

[公式開発者のAR v1/v2算式](https://forum.dbpoweramp.com/forum/other-topics/developers-corner/20117-accuraterip-crc-calculation)は1-basedの重みを使い、最初の曲の先頭2,939 stereo framesと最後の曲の末尾2,940 framesを対象から除く。v2は各32-bit stereo word×重みの64-bit積について上位32-bitと下位32-bitを加算し、全体をmod 2^32とする。signed 16-bit各chのバイト列をlittle-endianのunsigned 32-bit wordとして扱う。

曲iの長さをN_i、連結PCM上の曲頭をC_i、総framesをTとする。0-based曲内位置jの重みはj+1。除外後のjの半開区間は、先頭曲が[2939,N_i)、内部曲が[0,N_i)、最終曲が[0,N_i−2940)。単曲盤には両端の除外を適用する。検証offset δで実際に参照する位置はC_i+j+δであり、重みは元のj+1を維持する。

δ=+6では、先頭の参照位置は2945、最後の参照区間の終端はT−2934。曲境界では次曲の現存する先頭6 framesを参照する。連続した全曲PCMと有効な除外後区間があれば、すべて[0,T)に収まり、盤外のPCMや末尾ゼロは不要。これは数式と合成入力に対する証明で、実盤のサンプルを読んだ結果ではない。

planArV2はTOCと各曲の必要区間を先に検査し、どれかが[0,T)から出る・空になる場合は失敗する。対応offsetは−2939〜+2940に限定する。入力も全曲の完全なPCMを要求し、除外領域を含むファイルが6 frames短ければ計算完了にしない。切り詰め・推定・補填・PCM出力はない。保存offset 0と検証offsetは別で、盤端実読未証明という方針Aを変えない。

## 小さいAPIとI/O境界

| モジュール | 責務 |
|---|---|
| ar-plan | 独立TOCの整合性、必要PCM区間、AR識別子と固定GET記述。first INDEX 01=150、全音声・連続曲のみ。HTOA・mixed mode・未知のgapを推定しない |
| ar-v2 | 数値だけを返す同期sink。曲順・44.1 kHz／16-bit／2ch／LE・全曲の実バイト数を検査。chunkは最大1 MiB、持越しは最大3 bytes。abort／エラー後は再開せず、部分チェックサムを返さない |
| ar-records | packed little-endian DBレコードを厳密に検査し、ローカルv2数値と比較。別pressing間の部分一致を合成しない |
| ar-query | 注入されたテストtransportに1回だけリクエスト記述を渡す。応答の期限・上限・endpoint・identity等を検査し、限定した生応答bytesと判定を呼出し側へ返す。実通信機能はない |

ファイル・音声デコーダー・プロセス・ネットワーク・ログへの書込みはこれらのAPIの能力に含めない。入力PCMの由来と既存FLACの不変を保証する接続は、将来の別sliceで独立形式／全デコード／TOC長／前後hash検査と結び付ける必要がある。任意JSONの照合済み宣言を受け入れるCLIは追加していない。

## リクエスト範囲と信頼境界

識別子の計算とpacked形式は[CUETools 2.2.6 AccurateRip.cs](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.AccurateRip/AccurateRip.cs)とも照合した。TOC sectorから150を引いたLBAを用いる。送信候補はTOC由来のtrack count／id1／id2／freedbだけで、PCM・音声ファイル・パス・ファイルhash・PNP・ログ・タグは含まない。計算した曲CRCもDBへ送らず、取得したレコードとローカルで比較する。

予定リクエストは `GET https://www.accuraterip.com/accuraterip/{id1の下位3桁を逆順}/dBAR-{count:003}-{id1:08x}-{id2:08x}-{freedb:08x}.bin` の1つだけ。固定User-Agent、Accept=application/octet-stream、Accept-Encoding=identity、credentials=omit、redirect=error、bodyなし。任意host／URL／query／repair URLを入力する経路はない。例としてテストの架空TOC（150,225,leadout 300）はid1=225、id2=601、freedb=05000202となる。これは実盤IDではない。

公式算式の説明とCUEToolsの既存clientはHTTPを使用する。今回の記述ではHTTPSのみを候補にしたが、**DB endpointのTLS対応・互換性は実通信していないため未確認**。HTTPへのfallback、redirect先や応答URLへの追従、再試行は行わない。具体transportはまだ存在せず、注入portの仕様を偽のtransportで試した段階である。将来実装は、接続時からredirect無効・TLS検証・上限・I/O終了確認を満たす必要があり、返されたURLの検査だけで通信先を制限できたとはしない。

[公式の第三者アクセス条件](https://www.accuraterip.com/3rdparty-access.htm)は事前合意と承認済みプログラムによるアクセスを要求している。このプロジェクトの合意は未確認。CUEToolsの承認を独立したclientへ継承できるとは扱わない。実transportの有効化・実照会前に、この点と接続条件を確認する必要がある。今回は問い合わせも送っていない。

## 厳格な応答と判定

- 全体期限は10〜30,000 msの明示値。parent abortを監視する。最大256 KiB／256 records、headerは最大32個・name 64／value 512文字、重複・改行・圧縮・Locationを拒否。200／404以外、元URL以外はunavailable。404はnot-foundであり一致ではない。
- recordの長さは13+9×曲数。末尾不足・余剰、異なる曲数／3識別子、空／巨大応答は拒否。DB形式は完全なTOCを返さないため、3識別子一致を「DBから全TOCを独立証明した」とは呼ばない。曲順はレコード内の位置から決まり、ローカル順序と対応させる。
- confidenceは生値を保持し、0とCRC 0は一致にしない。公開仕様の200は飽和値で、正確な200回という統計に変換しない。200を超える未定義値はprototypeでは拒否。複数候補のconfidenceを足さない。
- DBのCRC欄はv1/v2共用で識別flagがない。calculationVersion=2はローカル算式を示す。全曲が同じ1 recordで一致した場合だけAR内部のall-tracks-matched。複数full records（重複を含む）はambiguous、曲間寄せ集めはpartial-match、ほかはno-match／not-found／unavailable。
- 応答・エラー・期限・中止の結果を保持して返し、失敗時に削除しない。非協力的transportやstreamの完了を証明できなければsafeToReleaseLock=false。有界に戻り、他PIDは触らない。これはfake portに対する状態値の検証であり、実socket終了やJobStoreのlease保持への接続の実証ではない。将来接続時はfalseを無視してlock解放しない。
- AR内部のall-tracks-matchedを既存ExternalCheck.matchedへ変換する処理は追加していない。CTDB not-run、ローカル独立検査失敗や停止をAR一致で覆さないという既存の判定は維持する。

## CTDBはnot-runのまま

[公式CTDBの説明](https://cue.tools/wiki/CTDB)はCRC32、offset-finding record、別保存のrecovery recordを区別する。公開DB本体はpublic domain、sample client／serverはLGPLと説明されているが、submission logは公開対象ではない。

[公式server lookup2.php（確認commit固定）](https://github.com/gchudov/db.cue.tools/blob/47ec9a2e822b50e0f9ecdc0f39128b2e2d9a3542/utils/docker/ctdbweb/db.cue.tools/lookup2.php)で、TOCに対する `version=3&ctdb=1&fuzzy=0&metadata=none` のlookup経路を確認した。ただし応答はcrc32／trackcrcsとともにparity／syndrome／hasparityも含み、チェックサムだけを選ぶfield指定は確認できなかった。repair URLを追わないだけで取得内容までチェックサムだけと保証したとはしない。今回はこのendpointも呼ばず、CTDB実装・本体lookup・parity GET・Submitをすべて追加していない。checksum限定の応答経路と、補填せずoffset・全曲confidenceを証明する方法のレビューが残る。CTDB不可能という一般的結論ではない。

## ライセンス・テスト・残件

追加ランタイム依存は0、package／lockfile変更なし。公開算式・packed形式から新規TypeScriptで実装し、CUETools DLLやclientコードは取り込んでいない。参照した[CUETools配布ライセンス](https://github.com/gchudov/cuetools.net/blob/v2.2.6/License.txt)の本体GPL v2以降と、公式wikiのCTDBコンポーネント説明、DB利用条件を別々に記録する。オープンソースの算式を実装しただけでDBへの接続許可が得られたとはしない。

check、build、**9ファイル133テスト**合格。既存61件に72件を追加した。追加分はメモリ上の合成非音楽PCMと架空packed records／fake transportのみ。定数wordの閉形式（v2=−対象frame数 mod 2^32）と別記述のBigInt参照計算、隣接曲の異なるword、任意chunk境界、符号bit、6-frame不足、TOC／形式／順序、offset範囲、全曲／部分／曖昧候補、confidence、破損／巨大／HTML応答、status／URL／redirect、期限／parent abort／未回収I/Oを検証した。元PCM不変も確認。既存44,100／44,094 framesの合成FLACによる独立長回帰も維持した。CI合格や実盤照合成功とは呼ばない。

次のレビュー対象は、この計算範囲と数値・DB形式の実装、第三者アクセス合意とHTTPSの接続方針、実FLAC読取り／hash不変／JobStore保全への接続、CTDB限定取得の可否、ARだけで総合matchedとするかの判断。実音声の性能・独立oracleとの実機比較も未検証。今回は最小実装とテストをPRへ記録して停止する。本人の媒体差替え・端末操作は不要。
