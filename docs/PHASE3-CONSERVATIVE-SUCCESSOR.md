# 旧unknownを保持する新規個別試行：offline経路

**分岐5の次slice：** [現在inventoryの観測checkpoint＋後日の完全Restart](PHASE3-OBSERVATION-CHECKPOINT.md)をoffline実装。旧trialのboot/clockはunknownのまま、新しい観測と新bootで対照する。fixed wrapper/安全なpin保持/owner attestationのreviewと限定承認が必要で、実操作は未開放。以下は当初の分岐整理を含む履歴。

自動metadata取得のMVPを優先し、d34635bの30秒HTTP予算に続く小さな復旧policyを実装。旧試行を復活させず、旧wire/HTTP/clock/Retry-After unknown、lease/once/claim/証拠を残したまま、別の個別承認・試行IDを用意する。**現在はfake/新規test rootだけ、全receiptはexecutable=false。実行入口・通常CLIは封印、実rootへのアクセスや新規GETはない。**

## 追加した最小経路

既存planRecovery/recordRecoveryProposalへ明示的なconservative-unknown-response-v1 policyを追加。従来のpolicyなしの厳格経路は変更せず、そちらは未知cooldownを拒否する。新policyは以下すべてを要求する。

- 全旧runがterminalで、root/source/request pinと完全な履歴が一致。各process instance・所有I/O・pending writeの停止証明が揃い、未知ownerなし。rootの秘密性・固定NTFS・同一性も証明する。単なる親exitやPID不存在だけでは足りない。
- 判明しているserver指示は完全に列挙し、明示blockなし、既知not-before/Retry-Afterを必ず尊重する。**既知指示を評価する現在の時計が不明なら拒否**。旧未観測responseとは区別する。
- 停止確認と全既知期限の後に始めた、同じclock instanceの連続したmonotonic待機が3,600,000ms以上。wallとの差250ms超、逆行、anchor/instance変更は拒否する。この1時間はrequestの120秒とは別の準備待機で、HTTP予算に入れない。
- 同一rootのgate使用、他の協調clientが停止していることを確認。共有IPの別clientも運用上確認が必要。wait/known期限/残余リスク/協調状態をpolicy snapshotに固定し、各append境界で再観測する。後からblockや期限・状態が変われば停止する。
- 旧response/Retry-Afterが分からない残余リスクを、本人とreviewerが**新しい個別承認で明示的に受容**する。承認は全history/policy snapshotに結び、新trial ID/approval IDは旧値を再利用しない。期限切れ・不一致は拒否。測定済みの1時間の後に承認してもよいが、停止確認より前の承認を再利用しない。

1時間はprojectの保守的な新試行方針であり、**未知headerの失効やserver処理終了の証明ではない**。timeout自体もserverの明示的禁止ではない。既知blockを待機だけで取り消したり、経過時間からunknownを「headerなし/未送信」に書き換えたりしない。[公式条件と従来の根拠](PHASE3-MUSICBRAINZ-30S-REVIEW.md)を維持する。

## 同じgate・追記・旧schema

既存の固定successor slotを先に排他的確保し、approval→receipt→prepared new-runをappend-onlyで保存。新runはstate=not-started、最大2 GET/HTTP30秒/全体120秒/retry=false、executable=false。全4 recordを再読照合し、partial/欠落/競合では利用不可にして占有を残す。消去/reset・別rootや別IDでpartialを回避しない。

既存NativeRecoveryJournalのroot-global recovery-v1/gate.jsonもそのまま使用できる、限定prepareLegacyを追加。対象はbcac8f3のcontroller/review-release既知schemaだけ。旧recordにはtrialId/approvalIdが存在しないため、**固定root pin＋検証済みcontroller/approvalのbyte pinから移行用IDを導出**する。旧recordにそのIDが元から存在したとは扱わず、書き戻さない。後日のcheckpoint追加でも移行IDは安定し、承認はその時点の完全manifestと全文consent pinに別途結び直す。変化した承認や旧tokenは拒否する。

native journalもprepared-only receiptを排他保存・再読するだけで、旧leaseを解放したりHTTP runnerを起動したりしない。guardはimportLegacy・boot/停止・新policy・固定consentの検証を毎回行う必要がある。テストではこのguardのOS証明部分をfakeにしている。actual legacyの完全importや停止証明が不要になったわけではない。

fakeでは新規承認→同一root reservation/新run記録→最大2回の架空Disc ID/release GET→厳密解決までを組み合わせた。これはテストが明示的にmock clientを呼ぶもので、receiptを実行許可へ昇格させるproduction経路ではない。新世代の実runnerが旧gateを認識して一度だけ動く接続は、最終reviewと本人の個別実照会承認前には作動させない。

## 次に必要な実読取り（まだ依頼・実行しない）

最初に許可を求める対象は、**既存の同じMusicBrainz private rootと同じsource/request/validationのread-only照合、および必要なWindows boot記録だけ**。タグ専用root・停止したtag controller/launcherは対象外。上限120秒、非識別boolean/件数/欠落種類だけを報告し、GET・再decode・タグ・marker/lease変更・再起動・設定変更は含めない。

1. 固定local pointerから特定済みのrootだけを同定。owner/限定DACL・固定NTFS/非reparseをread-only確認。reviewed root/session/request pinを使い、既存importLegacyでcontroller/終了記録/旧approval/once/claim/lease/rate・完全inventoryとsource/validation/TOC/11曲hashを照合する。旧responseは既知の空envelopeかの検査まで、payloadの取得・表示や外部照会なし。未知schema/欠落/pin不一致なら停止。
2. 既存boot checkpointの有無・pinを調べ、必要なSystem boot eventのrecord ID/time/boot type・clock変更数・uptime等だけをread-onlyで確認する。PID/終了記録だけで所有I/Oやpending writeの停止を推定しない。以前の読取りでは停止証拠不足だったが、今回その実状態を読み直してはいない。
3. **信頼できる旧boot checkpointがあり、現在の完全Restartとの対応を既存proveRestartで証明できる場合**：前boot ownerの停止と、現在の完全inventory/source pin不変を別に検査。Restartは過去writeの耐久性の証明ではない。Fast Startup、event欠落、clock/order不明、変化したinventoryなら不合格。
4. **checkpointがないが旧trialと同じbootで初回checkpointを安全に採取できる場合**：別の対象限定承認を得て既存adapterで新規checkpoint一つを排他作成・再読する。その後、本人の後日の通常Windows Restartを利用し、次のread-only確認で対照する。今すぐ再起動を求めない。
5. **旧checkpointがなく、現在bootも旧trialと対応しない場合**：旧時点のcheckpointやclockを捏造しない。既存の厳格なproveRestartはこの状態を合格にできない。現在の完全inventoryを新しい観測checkpointに結び、次の通常Restartで「観測時点までのowner」を止める代替証明は最小の検討候補だが、旧trialがそのbootに属したとは主張せず、必要なschema/adapter変更を別レビューする。この場合、上記read許可だけで実GETへ直行できるとは約束しない。

停止証明のどの分岐が使えるかが判明してから、同一root/gateで1時間の新しい連続monotonic待機を測定する。clock instanceを失えば最初から測定し直し、電源断をwall時間だけで数えない。既知server期限や他client状態を再確認し、履歴/policyと新trialをreviewへ提出する。最後に本人へ、残余unknownと送信内容（exact Disc ID・候補一意時release MBIDだけ、最大2 GET）を示して**新しい個別実照会承認**を得る。今回その承認は取得していない。

native journalの最終manifestには検証済みcheckpoint自体も含める。importLegacyが旧inventory pin維持のためcheckpointを除外した結果を、そのままnative全inventoryの代わりに渡さない。checkpointは別にpin/再読し、最終scanLegacyの結果をguardと承認へ結ぶ。

## 検証と限界

fake停止/I/O/clock/policyで、positiveの1時間経路・旧unknown保持・2 fake GETを確認。停止不足/pending write/履歴欠落、既知期限（新しい正しいpinでも拒否）・block・clock不明、1時間未満/clock変動、承認不一致/旧token、重複/race、partial/receipt不一致、append後のserver/clock/history変化を拒否する。新規test rootでは既存native gateのknown legacy schema/移行ID/全文consent pin/receipt再読・旧record不変を確認する。

実旧root/source/record/plan/launcher/evidenceや実bootへはアクセスしていない。実HTTP・音声copy/タグ/再rip/取得/生成/補填・修復・画像・光学・再起動・設定・公開はなし。通常CLI/実行入口は封印、同じdraftでreview待ち。quality A/manual-review/MusicBrainz・fresh AR/CTDB not-run/review-required/公開不可を維持し、自動metadata MVPの実証はまだ未完了。

Windows / Node 24.14.1、npm run checkおよびnpm test（build含む）合格、26ファイル615件（従来586＋29）。重点recovery/journal 3ファイル99件も合格し、その後にconsent pin/時刻対応を強めた新規29件を再確認してから全体615件を実行した。native stop/boot/ACL/clock attestationはfake、filesystemは新規test rootのみ。実環境の停止証明や新実照会が可能になったという検証結果ではない。
