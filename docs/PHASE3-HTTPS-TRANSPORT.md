# Phase 3：最小HTTPS transport（注入試験のみ）

DotがPR #4 6b72ff4／242テストをレビューし、次の範囲をNode標準HTTPS transportと合成／注入テストだけに限定した。CLI／job接続・実queryは別slice。この更新でも実通信・実盤・実FLAC・実タグ・coverを扱わない。既存方針A、fresh AR/CTDB not-run、総合review-required、公開不可は維持する。

## 送信境界

`src/metadata/https.ts`の`musicBrainzHttps()`はMbTransportを返す。import／factoryの作成では接続せず、CLIやjobから参照もしない。テストでは唯一の注入口であるNode request関数をEventEmitterのdoubleへ差し替える。実request関数・DNS・socket・待受けserverを起動しない。

実行直前に既存canonical検査を共有し、元planから新しい固定planを再構築。許可するのはMusicBrainzの既存exact Disc IDとrelease detailの2形式のGETのみ。HTTPS、hostname／Host／SNI=musicbrainz.org、port=443、path／query完全一致、既定User-Agent／Accept／identityを明示する。HostとConnection: close以外の追加header、auth、cookie、body、redirect、任意URL、proxy fallbackはない。end()は引数なし。環境や設定からhost／header等を取り込まない。

requestごとに専用Agent（keepAlive=false、maxCachedSessions=0、proxyEnv={}）を作り、globalAgent・接続pool・TLS sessionを再利用しない。rejectUnauthorized=true、標準checkServerIdentity、Node同梱rootCertificatesを明示し、TLS 1.2以上。環境のproxyや証明書検証無効化へ依存しない。任意の実行コード注入や改変済みNode runtimeへの防御を意味しない。

一次資料：[Node 24.14.1 HTTPS request](https://nodejs.org/download/release/v24.14.1/docs/api/https.html#httpsrequestoptions-callback)、[HTTP Agent／proxy](https://nodejs.org/download/release/v24.14.1/docs/api/http.html#built-in-proxy-support)、[TLS hostname検査](https://nodejs.org/download/release/v24.14.1/docs/api/tls.html#tlscheckserveridentityhostname-cert)を参照。Nodeの標準requestはredirectを追跡せず、このadapterも3xx／Locationを失敗にする。

## 応答と閉鎖

`rawHeaders`でcase-insensitive重複を検査し、統合後headersによる重複見落としを避ける。既存上限（32組、name 64／value 512、body 1 MiB）とparser 16 KiBを併用する。200／404／429／503のみ。圧縮、Location、曖昧なContent-Length／Transfer-Encoding、trailer、JSON以外の200を拒否する。サイズをdata受信時に加算し、過大なchunkを蓄積しない。失敗時の部分responseをjobへ永続化する実装はまだない。

レスポンスは有限bufferへ収集し、`end`と`complete`、宣言長、rawTrailersを検査。その後に所有request／response／socketへdestroyを要求し、**3者のcloseイベントが揃ってから**既存MbHttpへbodyを渡す。destroyed flagやEOFだけで接続終了を主張しない。既存MbHttpも改めてJSON・上限・中止を検査する。参考：[rawHeaders](https://nodejs.org/download/release/v24.14.1/docs/api/http.html#messagerawheaders)、[complete](https://nodejs.org/download/release/v24.14.1/docs/api/http.html#messagecomplete)。

transport独自の絶対期限は5秒（接続／headers／body待ちを含む）、停止・EOFからの閉鎖確認は別に250 ms。signal abortは即座にdestroyを要求し、閉鎖未確認ならMetadataIoError(uncertain=true)で有界に戻る。既存MbHttpの期限が先に来る場合も、そのgateが後続requestを拒否する。現在のMbHttpはtransport内の失敗をbody完了前として保守的に扱うため、閉鎖確認済みの失敗でもgateが停止しうる。自動retry・lock解除・復旧判断は追加していない。

## 結果と限界

check／build／14ファイル288テスト合格。既存242件を維持し46件追加。固定options／偽造拒否、private Agent、proxy/TLS環境に依存しない選択、raw重複／異常header、redirect、超過、途中切断、不完全message、EOF・abort・3者closeの境界、絶対期限、未知閉鎖時のgate停止をメモリの架空dataで検査した。実socketのevent順序・証明書チェーン・DNS・proxy挙動・実MusicBrainz互換性・CI合格の証明ではない。

再現入口：`npm run check`、`npm run build`、`npx --no-install vitest run tests/metadata-https.test.ts --maxWorkers=1`。全回帰npm testには既存の独立Xiph toolsを指定し、生成するfixtureは合成非音楽のみ。

次はまずdraftレビュー。CLI／jobとの結合、承認済みTOCと私有evidence、cache／複数clientのrate、復旧判断、最小実queryの許可範囲は未実装・未検証のまま。本人の物理操作は不要。Phase 4・公開・排出・常駐・恒久設定・Full access・main直接変更・マージへ進まない。
