# Phase 3：明示的な復旧と新規試行承認の契約

c18289eレビュー後のオフライン提案。timeout後に旧試行を自動再利用せず、停止・保全・cooldownを改めて確認し、新しい個別承認に結び付けた後継試行を記録する道筋を定める。今回は架空の証明とメモリ上のjournalだけで検証し、すべての出力は`executable:false`。新しい実試行の承認・実行はしていない。

## 提案する条件

| 確認対象 | 必須条件 |
|---|---|
| 同一性 | 固定private rootのidentity/ACL/固定NTFS、同じsourceとrequestのpin。別root・別sourceで回避しない |
| 旧履歴 | 承認・failure・once・claim・lease・journalの全pin、親子順序、一意trial/approval ID、terminal状態。旧記録を書き換えず完全inventoryを検証 |
| 停止 | 各trialのprocess instance（PID＋生成時刻等のidentity）と対応する停止証明。所有I/O閉鎖、未完了write=0、不明owner/子processなし。PID照会やdestroy要求だけでは不十分 |
| rate | 全履歴の有限not-beforeと既知Retry-After、停止確認時刻の最大値を過ぎる。そこから同一clock instanceで最低1.1秒の単調時計待ち、wallとの差は250ms以内 |
| 新しい承認 | 未使用trial ID/approval ID、旧親trial、上記snapshot pin、最大2 GETの固定scope、本人の新規承認とreview、発行/有効期限。旧A承認を使い回さない |
| 書込み中 | 各await後にroot/history/stop proof/pin/clock/承認期限を再検査。中止・deadline・変化・保存不明なら続行しない |

歴史的wireの「不明・上限1」は、そのまま累積履歴に残す。現在の所有I/Oが閉じたという後日の証明は、当時の送信有無を確定させない。新試行の予算と歴史的上限も別であり、過去の消費をゼロへ戻さない。

既知の有限cooldownが終わり、十分な停止証明と**新しい**個別承認があれば、旧leaseを削除せず後継提案を作れる。停止不明、履歴不完全、未知Retry-Afterやclock変動を「時間がたったから安全」と扱う道は設けない。

## 追記プロトコル

`src/metadata/recovery.ts`にはnative filesystem/process/network adapterがなく、通常CLIからimportもしない。fake portの`inspect`と`appendExclusive`だけで契約を試す。

1. 完全な旧inventory、root/source/request、全停止証明をsnapshot pinへ結ぶ。新規承認のpinと照合する。
2. **最初に**`successors/<old-trial>.json`を排他作成する。新trial/approval pinを含み、同じ親には一つだけ。ここで競合した実行は次を書かない。
3. `approvals/<new-approval>.json`へ個別承認と非実行planを排他追記する。
4. 両recordのpinを結ぶ`receipts/<new-trial>.json`を排他追記する。間の各awaitと最後に再検査する。

後継予約より先に承認を保存すると、承認保存中のクラッシュ後に別承認IDで親を予約できてしまう。親の一意スロットを先に取ることで防ぐ。新記録も既存slotを上書き・削除しない。途中writeはpartial/unknownのままslotを占有し、完了receiptなし・中止・最終再検査失敗はいずれも再開不可。遅いwriteが中止後に完了しても、後続appendは始めない。nativeの耐久性や電源断保証をこのfake testから主張しない。

## 実用接続前の具体的な阻害要因

- 現在の`MusicBrainzLease.acquire`は旧leaseがあれば拒否し、authorized CLIも封印中。このmoduleはそれを迂回も解除もしない。将来、同一rootの全協調runnerが、検証した後継chainと新trial専用lease/onceを使う世代管理adapterを別途レビューする必要がある。旧lease/claim/onceは元hashのまま履歴として残す。
- process instanceと所有socket/stream/子process/保留ローカルwriteがすべて停止したという**実証明**を取得するadapterは未実装。不明なら復旧不可。過去のprocess終了報告だけで、実trialがこの全条件を満たすとは判断しない。
- fake `inspect`は完全なreadonly inventory/hash/ACL/履歴照合の結果を表す信頼境界。実装時には旧証拠の欠落・部分record・残存reservationを列挙して拒否しなければならない。booleanや利用者が書いたJSONをそのままOS証明として信頼してはいけない。
- append専用の実private journal、schema/size/path/ACL/所有者検証、排他作成と耐久保存、完全receipt再読、クラッシュ後の明示的照合は未実装。部分予約は自動expireしない。別の新承認で部分slotを飛ばさず、次の明示的な照合設計まで保持する。
- このcontractは承認の内容/対応を検査するもので、本人認証や署名システムではない。実際の新規承認の確認とreview済みruntimeへの結合、全体120秒/HTTP5秒/最大2/新onceの実行gateも別途必要。recordやreceipt自体は通信権限を持たない。

したがって現時点の具体的な次手は、この契約と上記の証明・世代管理境界のレビュー。実private rootや旧証拠を触らず、実試行の新規承認もまだ求めない。実復旧を行う前には停止証明の取得方法・限定readonly確認範囲・新しい試行scopeを具体化し、本人が新たに承認できる形にする。

## fake回帰

47件の追加テスト：成功する非実行提案、有限cooldown後の新規承認、旧unknown/上限と元記録の不変、同一親での競合・重複、各追記段階のクラッシュ/部分writeと別承認での迂回拒否、不完全history/approval/停止証明、PID再利用、不明I/O/保留write、root/source/request混在、Retry-After/clock変動/承認失効、await中の状態変更、中止と遅いappend。データは架空のみ、実root/process/transportは未使用。

Windows／Node 24.14.1で`npm run check`と`npm test`（build含む）合格、18ファイル・434テスト。native復旧・実サービス・CI合格の主張ではない。

通常CLI封印、旧実trialの消費済み・recovery状態、実wire上限1/unknown、品質A/fresh AR・CTDB not-run/review-required/公開不可を維持。実private root/旧証拠/元11曲/metadataを読み書きせず、marker/lease変更・HTTP・タグ/art/機器操作なし。同じdraft PR #4で停止し、レビュー待ち。
