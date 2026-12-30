# Phase 3：rate/Retry-Afterと旧照会の判断

**新policy案のoffline実装：** [保守的新規試行](PHASE3-CONSERVATIVE-SUCCESSOR.md)。旧unknownを永久禁止のAPI規則とはせず、停止/既知制限/1時間monotonic待機/残余riskの独立承認を満たす別経路を追加した。1時間で未知headerが満たされたと証明するものではない。実runnerは未開放、既知制限の迂回や旧履歴変更なし。以下は厳格な旧経路の判断。

**更新：** [30秒HTTP予算と現実的な次回照会の最小条件](PHASE3-MUSICBRAINZ-30S-REVIEW.md)。本人の自動metadata MVPを優先するが、旧unknown/markerは維持。次回の残余unknownリスクと個別承認・停止/履歴/pin確認を整理した設計であり、実復旧/GETは未開放。以下は従来の保守的判断と根拠。

c65e3c5レビュー後、公式公開文書だけを確認。API・Disc ID照会や運営への問い合わせはしていない。結論は**現実装の旧照会復旧を保留し、今は再起動を求めない**。旧wire/HTTP/clock unknown、消費済み承認・lease/once/claimは変更しない。

MusicBrainzはUser-Agent・送信元IP・全体負荷で制限し、公開頁ではIP当たり平均1 req/s、識別可能なUser-Agent等を説明する。ruleは変更され得る。これはクライアント一rootの間隔だけでサービス可用性を保証する規則でも、lost responseのheaderが何秒後に消滅するという期限でもない。[MusicBrainz公式rate rule](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting)

Retry-Afterは受信後の秒数またはHTTP-date。503は一時的な過負荷/保守等を表し、headerは任意で、serverが503を返さず接続を拒否する場合もある。したがってtimeoutは「503ではなかった」「headerがなかった」の証拠にならない。[RFC 9110 §10.2.3](https://www.rfc-editor.org/rfc/rfc9110.html#section-10.2.3)、[§15.6.4](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.6.4)

| 得られた証拠 | 最小限の扱い |
|---|---|
| 有効なresponse/Retry-Afterを確認済み | 受信時刻/時計/秒数またはdateに結びつけ、既知deadlineと通常rateを尊重。期限切れだけで旧onceや承認が復活するわけではない |
| 完全なresponseを確認しheader不存在も検証 | server指定のwaitはない。通常rateと別途承認したretry/backoff方針の問題であり、RFC既定の待ち秒数はない |
| transport未開始を信頼できる記録で証明 | その処理がHTTP responseを受けていないことは区別できる。旧markerは消さず、別の明示承認・state handoffはなお必要 |
| responseを観測できず接続終了のみ確認 | clientが受信しなかったことと、serverがrequestを受けなかったことを混同しない。header不存在とはしない |
| response取得/送信自体が不明（旧試行） | historical unknownを保持。受信基準時刻やheader値を捏造せず、60秒等の有限fallbackを標準由来の保証として置かない |

RFCはネットワークエラー後の永久禁止を規定しているわけではない。**今回の保留は本projectの証拠・実装・承認条件**による。再起動はローカル旧process/I/Oの停止には関係するが、remote responseやRetry-Afterを回復せず、server側rateもresetしない。既存の60秒floorは既知boundに対する準備modelのproject方針であって、未知headerの上限証明ではない。

再試行の正規経路には、未知応答をどう扱うかの明示的な判断、既知header/rateの尊重、停止/全record/pin整合、同一root協調gate/new generation/期限/新once/receiptの実装・review、そして新trial ID/送信範囲への本人の直接承認が必要。今はこの経路が完成/承認されておらず、実GETは行わない。別root/IP/UA、旧lease削除やA承認の使い回しで進めない。運営への問い合わせも今回行わず、根拠のない回復時刻を約束しない。

ユーザーの作業は[独立した手動metadata fallback](PHASE3-MANUAL-TAGGING.md)で前進させる。metadata由来をmanual-reviewとし、音声検査/AR・CTDB not-run/review-required/公開不可は緩めない。
