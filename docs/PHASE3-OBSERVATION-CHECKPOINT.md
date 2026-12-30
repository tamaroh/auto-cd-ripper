# 現在の観測checkpoint＋後日の完全Restart（offline）

**次slice：** [固定wrapper＋独立receipt一件](PHASE3-OBSERVATION-FIXED-WRAPPER.md)をofflineで追加。pin保持と限定owner確認のsourceを接続した。以下のwrapper未接続は本slice時点の履歴で、実値/private copyはまだ未作成、live入口は現在も封印。

既存のconservative successor分岐5向けの、最小の新しい観測checkpoint。**旧trialが観測bootに属した、旧clockが正常だった、とは証明しない。** 証明する境界は「checkpointを観測した時点以前のlocal owner」であり、旧unknown/history/lease/once/claimは維持する。今回のsource/test/docsは架空データのみ。実読取り結果・実ログ・個別pin/path/boot情報をこのPRへ追加していない。

## 実装したもの

- prepareObservationCheckpoint：固定rootのprivate guard、完全legacy manifest、in-root requestの固定SHA、独立bindInput/source snapshot pinを検査し、二つの新しいboot/clock sampleの間でsource/inventoryを再照合する。合格時だけobservation-checkpoint-v1.jsonをwx作成・sync・identity/payload hash再読する。一件だけで、既存/partialは採用・上書き・削除しない。新journal/自動実行stateは追加しない。
- captureのbootは完全boot type、必要event/recordのidentity・log完整性を確認する。過去のclock eventがあってもその値を消さず、二つの新anchor間の同一boot/clock instance、last clock-change record、wall/monotonic/uptimeの継続を検査する。従来のvalidateBoot/proveRestartの厳格な条件は緩めず、新しいidentity-only検査を分離した。
- 新sampleはwallとmonotonic、uptime、最新clock-change event recordを結ぶ。sample間でwall差とmono差のずれ250ms超、uptime差とmono差のずれ2秒超、clock event/instance/boot変化なら停止する。uptimeの許容幅は元の秒単位providerの分解能を考慮したもので、wallの時計変更を2秒まで無視する設定ではない。
- proveObservationRestart：次bootのrecord ID増加、旧start record/StartTimeとの厳密対応、完全Restart・logを検証する。旧wall時刻と新wall時刻を並べて旧clock正常性を仮定しない。別の新clock instanceを要求し、戻り値はownersBeforeObservationStopped=true/writesDurable=false/historicalTrialBoot=unknown/historicalClock=unknown/executable=false。
- readAfterObservationRestart：checkpointのreview済みFileSnapshot、identityとpayload pin、同じ旧manifest・独立source bindingをread-only再検査。新bootでの他ownerなし/pending write=0を前後で確認し、新しいclock anchorを返す。Restartは既存writeの耐久性や新bootでの自動起動owner不存在まで保証しないため、別のowner attestationが必要。
- proveObservedHour：その新anchorから同一boot/instanceで1時間の連続monotonic待機を検査し、既知server期限/明示block/現在のclock条件を尊重する。返却はwaitProvenだけで、停止証明・未知header失効・HTTP許可を代行しない。既存conservative policy・新個別承認へ別に結ぶ。

二回のread/write手順には120秒の協調期限、固定Windows observerには30秒の子期限がある。uncooperative portで中止された場合は後続を進めず、作成済みfileは保全する。停滞filesystem I/Oや電源断の厳密な終了・durabilityまでは保証しない。

## 既存の仕組みとの関係

scanLegacyは比較時だけ新checkpoint一件を除外できる。除外は固定basename一つに限り、旧recordsの不一致や他の新規recordを隠さない。最終の通常scanとnative recovery journalのmanifestには新checkpoint自体も含める。移行用IDはroot/controller/approval pin由来なので、新checkpointが追加されても変化しない。旧leaseやgateの解放・resetは行わない。

checkpointは旧manifestと独立source binding、二つの現在sampleだけを持ち、controller日時から旧trialのbootを推測しない。checkpoint内のboot時刻はevent identityの対照に使い、その時刻からboot以降の旧wall連続性を導出しない。capture前のclock履歴はそのまま残し、新anchor以後に実測した継続だけを使う。

windowsObservationSamplerは固定したread-only PowerShell/CIM/event queryのsourceを持つが、明示runner/新clock instanceの注入を必須とし、既定live entryはない。native samplerの検証はfake runnerだけ。root privacy・current-owner attestationも注入portであり、テストのfakeを実OS証拠として使ってはならない。標準CLI/実runnerは封印。

## 実機での次手順案（一回の対象限定承認、まだ依頼しない）

レビュー後に、対象rootと固定source/request/manifest、root guard、owner確認範囲、observer/runtime、checkpoint pin保持方法を固定したprivate wrapperを用意する。実privateデータやpin/pathはconsole/Gitへ出さない。

1. **一回の限定承認での作成**：同じprivate root/source/既存記録と必要bootを読み、private/local固定rootを確認。新しい観測checkpoint一件だけを排他作成する。ACLや設定、旧records/lease/once/claim/launcherは変更しない。保存/再読が失敗すれば占有を残し停止。
2. **本人の後日の通常Windows Restart**：都合の良いとき本人がWindowsのRestartを行う。shutdown＋Fast Startupを完全Restartの代わりにしない。自動再起動・service/監視・予定taskを作らず、今回この操作を求めない。
3. **同じ承認に含めたread-only対照**：本人が固定wrapperの確認段階を手動で開始する。review済みcheckpoint pinと同じ旧inventory/sourceを再読し、旧startとの対応・完全Restart・log・new owner/pending write・新anchorを検証する。record変更・boot/clock不整合・Fast Startup・欠落があれば停止。ここではGET/tagはしない。
4. **その後の待機と新照会判断**：同一root/gate、他協調client停止、既知server指示を確認し、新bootの新しいclockで1時間を連続測定する。monitor process/clock instanceを失えば測定を再開し、wall経過や旧checkpointのmono値を足さない。残余unknownを明示した新trialの最終reviewと、本人の新しい個別GET承認は別途必要。

実操作の許可文面は、上記1の新規checkpoint保存と3の必要boot/known-owner/同じ記録のreadを一つにまとめる想定。本人による2のRestartは本人が選んだ時点の手動操作とし、wrapperが再起動する許可へ読み替えない。新実照会・音声copy/tag・新folder/ACL/既存設定変更は含めない。

### 実行可能性の制限

library/固定sampler sourceと合成結合は完成しているが、**実機wrapperは未作成・未接続、実checkpoint/Restart/owner probeは未承認・未検証**。次のreviewで固定実行対象とread-only owner確認を具体化する必要がある。ownerを証明できなければ通さない。

prepareが返すcheckpointSnapshotを、Restartをまたいでprivateなreview済みローカル手順で保持し、後のreadへ固定pinとして渡す必要がある。今のlibraryは保存先を勝手に選ばず、既存planや証拠を更新しない。このpin保持とwrapperの保護を一回承認の具体的対象に含めてreviewできなければ、実機手順はまだ開始不可。protected ticket等を追加するなら、それも許可範囲へ明示し、新checkpointを複数作ったり新journal frameworkを導入したりしない。旧rootにある現在fileを見て、それを無条件にreview済みpinとして採用してはならない。

このため「次にRestartすれば必ずGETできる」とは約束しない。event schema/retention、OSのclock調整、root保護、owner証明、pin保持、同じ入力の不変など、どれか不成立なら保全停止。新1時間の経過も、未観測Retry-Afterを完全に満たした保証ではない。

## 合成検証

架空boot/clockと新規test rootだけで、旧trialのbootが不明・旧clock eventを保持したcapture→checkpoint一件→別boot/新instanceで対照→新1時間のpositiveを確認。旧wallと新wallの順序に依存しない。Fast Startup/log欠落/新clock event・wall跳躍/instance変更/source・inventory変更/誤ったprior bootやpin/partial/競合/中止/new owner・pending write/不足待機/既知block・期限/不明server clock、native応答の未閉鎖・上限超過・prior/instance不一致を拒否する。

新checkpointテストのsource bytesと過去検証記録は架空fixtureであり、有効なFLACの実decode成功を主張しない。既存全体回帰の合成silence/独立FLAC検査は維持する。Windows/Node 24.14.1、npm run checkとnpm test（build含む）、27ファイル648件合格（615＋33）。初期のcheckpoint/restart重点59件も合格後、native境界4件を追加して全648件を実行した。

このsliceでは実root/source/record/plan/launcher/evidence・実bootにはアクセスしていない。直前の実読取り結果をGitへ追加せず、実metadata/ログ/個別pin/path/boot値/audioも含めない。実checkpoint作成/再起動/実GET/tag/光学/画像/設定/公開/Phase4/SMB/常駐/排出/Full access/main変更/mergeなし。quality A/manual-review/MusicBrainz・fresh AR/CTDB not-run/review-required/公開不可と通常入口封印を維持し、同じdraftでレビュー待ち。
