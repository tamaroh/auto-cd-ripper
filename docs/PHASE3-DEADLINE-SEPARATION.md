# Phase 3：ローカル処理とHTTP期限の分離

Dotによるd294870レビュー後の小さなオフライン修正。以前の実試行は最初のrequest処理で期限停止したが、その根因は未確定。今回の回帰で構造上の期限混在を直しても、過去にどこで時間を消費したか、wireにGETが出たかは証明できない。

## 期限と保全

| 範囲 | 期限・扱い |
|---|---|
| session全体 | 既存の最大120秒。preflight、rate待ち、通信、保存を含む |
| ローカルpreflight | intent保存→元入力再hash→共有lease/rate待ち→ACL→再hash→中止確認。HTTP timerは未開始 |
| HTTP | transport呼出し直前から最大5秒。本体受信と所有I/O閉鎖まで。Native HTTPSにも独立5秒上限 |
| timeout/cancelの閉鎖確認 | 最大250msのgrace。destroy要求だけで確定扱いしない |
| postflight／保存 | HTTP timer外、全体期限内。永続cooldown→raw response→段階証拠を保存してから次の候補detailへ |
| 不明なworker・閉鎖・保存 | failed／recovery、lease保持、次request拒否。後から返るworkerで成功へ変えない |

MbHttpのローカルhookとtransportを分離した。RateGateの直列化・完了後1.1秒以上の間隔、永続leaseとRetry-After、送信直前の再hash／ACLを維持。通信失敗でも閉鎖が確定する場合と、不明で復旧が必要な場合を分ける。上位jobはpostflight未完了・保存失敗・稼働不明でもleaseを保持する。最大2 GET、once、no retryは変えない。

120秒は新しいI/Oを止め、成功候補を無効化する期限であり、OSのfsync／ACL照会の強制停止や電源断からの完全復旧保証ではない。遅いローカルwriteが後で完了する可能性は保全/recoveryで扱う。閉鎖graceや保全処理によりCLIの実経過時間が120秒を超える可能性もある。

## 段階証拠

preflight、transport-start、response-observed、closure-confirmed、postflight、persistenceを、固定ラベル・状態・相対経過msだけで観測する。未開始とunknownを区別し、terminal状態は凍結する。request intentやtransport-startをwire送信完了と数えない。transport開始後のwireStateはunknownのまま。新観測はprivate job内のobservation-N.jsonに保存する設計で、公開するのは集計だけ。

新しいresponse／completed receiptはversion 2。従来の入力不変・raw応答hash・厳密JSON・候補再計算に加え、preflight/postflight/persistence完了、transport/response観測、確定閉鎖を要求する。段階証拠の欠落、不明閉鎖、versionのdowngradeはledgerを作り直しても拒否。旧versionを自動移行・再分類しない。失敗/recoveryはreceiptより優先する。

通常CLIのmetadata/metadata-prepareとauthorized-prepare/runを入力読取り前に封印。環境値やCLI引数で解除する入口はない。注入したfake root/file/transport portsだけがテストで動く。再開の可否は別レビューで判断し、今回解除・実照会しない。

## 検証

Node 24.14.1／Windowsで`npm run check`と`npm test`（buildを含む）合格。17ファイル・387テスト、bcac8f3の366件から21件追加。追加ケースは架空TOC・架空metadata・fake clock/transport、既存の合成非音楽fixtureだけ。CIや実サービス合格とは扱わない。

- preflight／postflight／raw保存／段階保存が各6,001msでも、40ms通信は50msの試験用HTTP期限内で成功。2段階候補照会でも、保存を終えるまでdetailを開始しない。
- 6,001msのrate待ちはHTTP予算外。送信前guard失敗・全体期限・中止ではtransportを開始しない。
- HTTP timeoutは別途失敗。協調的な確定閉鎖と無応答/不明閉鎖を区別し、native注入port経由の閉鎖通知も検証。
- 応答後の保存失敗、postflight clock/rate失敗、全体期限後の遅いwriteは成功にしない。確定閉鎖だけで保存失敗を覆さない。
- receipt段階欠落・unknown・downgrade、通常built CLI封印、既存のRetry-After／lease／最大2／once／SIGINT／元入力不変の回帰を維持。

実HTTP/TLS/APIの挙動、実private-rootの再検査、実音声/manifestの再hash・decode、既存証拠の読取りは行っていない。実試行の原因を特定したとは主張しない。過去のrelease/once/claim/recovery leaseを読取り・削除・解除・変更せず、別rootで再試行しない。品質A、fresh AR/CTDB not-run、総合review-required・公開不可を維持。同じdraft PR #4で停止し、レビュー待ち。
