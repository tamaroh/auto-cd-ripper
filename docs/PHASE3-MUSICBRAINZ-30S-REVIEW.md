# MusicBrainz：30秒HTTP予算と次回実照会の条件

**次slice：** [既存contract/gateによる保守的新規試行policy](PHASE3-CONSERVATIVE-SUCCESSOR.md)をoffline追加。旧unknown/marker不変、全outputは非実行。次に必要なread-only範囲とcheckpoint-dependent分岐を整理した。以下の「未実装」はこの30秒slice時点の履歴であり、実照会入口は現在も封印。

本人の「自動でアルバム情報を取得できるMVP」を優先したoffline slice。公開の公式文書だけを確認し、Disc ID照会やAPI実行はしない。旧MusicBrainz・タグ試験のroot/source/record/plan/evidence/lease/once/claim、既存controller/launcherには触れず、再実行しない。通常CLIは封印。

## 期限とfake検証

- MbHttpと固定HTTPS transport、候補clientの既定/上限を共通の30,000msへ変更。DNS/接続/headers/body EOF/閉鎖までをHTTP予算に含め、短いabort閉鎖確認猶予250msとunknown保全は維持する。接続の再利用、proxy/redirect/fallback、自動retryは追加しない。
- ローカルpreflight/rate待ち・postflight・intent/evidence保存はHTTP timerの外、既存の全体120秒parentの内。最大2 GET、1.1秒gate、既知Retry-After、1MiB上限、response先行保存、再hash/ACL、閉鎖不明時のgate/lease保全は変更しない。
- 20秒正常応答、29.999秒body EOF、30秒timeout/unknownをfake clock/transportで検証。native HTTPSポートもevent-only mockで20秒body正常・30秒DNS待ち・閉鎖不明を確認し、実socket/DNS/GETは生成しない。
- 2通信各29秒、各preflight8秒/postflight1秒/保存5秒/観測保存0.5秒、通信間1.1秒のfake構成は88.1秒で厳密解決する。2通信とも旧5秒を超える。より遅いローカル構成は120秒parentで不合格となり、遅れて完了しても解決済みにしない。

HTTP最大30秒×2＋最小gap1.1秒なら61.1秒、残り約58.9秒を全体のローカル作業に使える計算。ただし実ファイルhash/ACL/fsyncの所要時間を保証する値ではない。今回は120秒を維持し、180秒へは変更しない。実測でローカル作業が残り予算を超えるなら、計測理由付きで全体180秒を別途レビューする。Retry-Afterが残り予算を超えれば停止し、期限延長を既知制限の迂回に使わない。

## 公式資料の確認（公開文書のみ）

| 資料 | この用途での扱い |
| --- | --- |
| [MusicBrainz API・Authentication](https://musicbrainz.org/doc/MusicBrainz_API#Authentication) | 非商用利用は無料、API key不要。公開Disc ID/release metadataのGETに認証は不要。投稿・ユーザー情報付き要求は別扱いであり、この実装では使わない。商用化等の用途変更時は再確認する |
| [Rate Limiting](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting) | アプリの意味あるUAと公開連絡先が必要。UAは既存のapp/versionと公開repo issues URLを固定使用。原則1req/s以下、IP/UA/全体負荷も制限対象。このアプリの1.1秒gateだけでは他clientや共有IPの負荷を制御できない |
| [Data License](https://musicbrainz.org/doc/About/Data_License) | coreはCC0、supplementaryはCC BY-NC-SA 3.0。API接続条件と返却データのライセンスは別。私的なmetadata利用から再配布・商用へ用途を変える場合は対象field/条件を再確認する |
| [MetaBrainz Privacy](https://metabrainz.org/privacy) | サーバーはIP、UA、endpoint/page、parametersをrequest logに記録する。Disc ID/MBID照会も完全匿名とは約束しない。音声/hash/CRC/path/private logやcredentials、cookie/auth/body等の不要な情報を送らない |
| [Cover Art Archive API](https://musicbrainz.org/doc/Cover_Art_Archive/API) | 画像は別serviceのAPIで、redirectや取得先の扱いも現metadata APIと異なる。metadataが利用可能だから画像も同条件で使えるとはしない。今回画像照会/取得はなし、後続の別レビューが必要 |

ライセンス・rate・privacyは確認時点の公開一次資料に基づく。UAの公開URLは連絡手段であり、このsliceで運営へ問い合わせたり情報を投稿したりはしていない。画像の権利がmetadataのCC0に含まれるとは扱わない。

## 旧unknownを残した実用的な復旧方針（設計、未開放）

旧一回試行のwire/HTTP/clock/Retry-After unknownは履歴のまま保全する。timeout延長は旧原因の確定や、旧承認/token/leaseの再有効化ではない。[以前のrate/RFC整理](PHASE3-RATE-RECOVERY-DECISION.md)も保持する。API仕様はネットワーク障害後の永久禁止を定めていない一方、経過時間だけで不明headerが失効したと証明することもできない。

次回の小さな実照会を判断する最小条件は以下。現sliceでその実行経路は開けない。

1. 旧process/子process/所有I/O/保留writeの停止を信頼できる証拠で確認し、記録集合・root/source/request pinの完全性を証明する。不明を停止済みにしない。新しい個別試行IDと本人の新しい承認を、旧履歴と別のappend-only記録へ結ぶ。
2. 既知のrate/有効Retry-After・cooldown・clock条件を尊重する。全協調runnerは同じrootの単一gateを使い、同IPの別clientも重複しない運用を確認する。旧unknownを「header無し/送信ゼロ」へ変えない。
3. 旧responseを回復できない残余リスク（未観測のserver cooldown/remote処理が分からない）と、次回は独立した最大2 GET・30秒HTTP・120秒全体・retryなしであることを、レビューと新しい個別承認に明記する。通常rateを満たす待機はできても、未知Retry-Afterを満たす数学的保証にはならない。固定秒数をその保証として置かない。
4. このリスクをどう扱うか、現状の保守的gateから新承認世代へ安全に引き継ぐ実装とレビューが必要。今の旧履歴/停止証拠だけでは実行可能とは判定しない。新承認も既知の制限を無視する許可ではなく、既知block/Retry-Afterが残れば実行しない。必要な情報がなければ保留する。
5. 承認対象は同じ固定source/requestからのexact Disc ID、候補一意の場合だけrelease detail。失敗/404/複数候補/timeout/unknownで停止する。新世代は旧lease/once/claimを削除/resetせず一つのgateで排他appendする必要があり、現在の復旧contractはまだ非実行。

別root/IP/UAへ移る、旧markerを消す、同じ一回承認を再利用する、制限を避けるためにhostを変えることはしない。自動metadataが得られない限りMVPの自動経路は未完了であり、manual-reviewをMusicBrainz exact一致の代わりに成功表示しない。次の具体的判断は「残余unknownを明示した新試行方針」と「停止/履歴/pinの証明方法」のレビュー。その後にだけ新しい実照会の本人承認を求める。

## 手動タグgate：静的確認と小さな診断案

失敗した旧controllerはroot・子directory/空file・plan files・runtime・容量の複数確認を一つのstageで捕捉していた。失敗記録だけから特定のACL/容量/環境バグを断定できないので、旧root/plan/launcher/controllerは再実行も変更もしない。

新しい未接続helper classifyTagPreflightはroot/child-directory/fixture-file/plan-files/runtime/spaceの固定順と、check-failed/inspection-error/cancelledだけを返す。raw exception、path、hash、metadataを結果へ入れず、最初の失敗で後続を呼ばない。架空checkと新規test root/空fileのみで検証する。既存controllerへの接続や実I/O分類は未実施で、checkは既存の全体期限へ協調する必要がある。追加の復旧frameworkや実タグ再試行はない。

この分類結果はprocess/I/O停止やlease解放の証明ではない。cancel/errorを返しても、別途の停止/閉鎖/保留write確認が必要。旧失敗の個別原因は未確定のまま保持する。

公開するのは安全なsource/test/docsのみ。通常CLI封印、quality A/manual-review、fresh AR/CTDB not-run/review-required/公開不可は維持。新コードのbuildは作業repoの生成物を更新するが、旧private manifest/pin/evidenceは変更しない。旧prepared launcherを新buildで起動してはならず、新たな実行には新しいreview/pinが必要。

## 検証結果

Windows / Node 24.14.1、npm run checkとnpm test（build含む）合格、25ファイル586件。以前の572件＋14件。重点3ファイル76件も合格。native requestポートはmock、音声は新規の合成silence FLACのみ、rootは新規test fixture。通常CLI封印の回帰を維持し、実root/source/metadata/旧試行/launcher/証拠へのアクセスや実APIはなし。実サービスの30秒以内の応答、旧試行の復旧、新実照会/タグの成功を証明した結果ではない。同じdraftでレビュー待ち。
