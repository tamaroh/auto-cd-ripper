# 固定観測wrapper：capture → 本人Restart → verify（offline）

126d947の観測checkpointへ、固定wrapperと独立receipt一件を接続した。source/testと架空手順だけで、実pointer/root/source/record/boot/processへはアクセスしない。実checkpoint/pin保存も行わず、通常CLI/実runnerの開放や実操作の依頼はしない。旧trialの所属boot・旧clock正常性を捏造しない。

## 固定入口と保存先

- scripts/observation-fixed.mjsはNode built-inだけで開始し、公開版のREVIEWED=nullなら入力を読まずdisabled終了。環境変数、config path、root指定flagを入口にしない。将来reviewするprivate copyにplan/approvalを定数で埋める。
- private copyは起動中Nodeのcanonical path/byte pinとbootstrap pinを検査してからproject codeをimportする。fixedObservationEntryも全compiled JS集合・各SHA、Node/PowerShell pinを照合してからwrapperを動的import。root/dataのreparse/hardlink拒否は維持し、pinned system binariesだけはcanonical identity/contentを検証してNTFS hardlinkを許す。
- planは既存lookup pointerの固定file/SHA、LegacyTrust、完全legacy manifest pin、独立source binding pin、runtimeと関連owner scriptの絶対path、review済みcooperative scopeを固定。値の変更は新reviewが必要で、現在値を自動採用してpinを更新しない。
- captureは同じrootの固定observation-checkpoint-receipt-v1.jsonをwxで先に予約して同時captureを排他化し、観測checkpoint一件だけを作る。receiptはcheckpoint FileSnapshot、固定plan/approval pin、pointer snapshot、元binding、source/validation全treeのidentity/hashを保管してsync・再読する。checkpointとreceipt以外の記録・gate/lease/once/claim/plan/ACLは書き換えない。partial予約も保全する。
- verifyはreceiptのprivate file guard、identity・canonical bytes・payload checksum・固定planとの一致を検査し、保存されたcheckpoint pinで既存のreadAfterObservationRestartを呼ぶ。前後の全legacy inventory/独立source/関連tree/pointer/code guardを通った場合だけrestart-verifiedを返す。最終確認失敗時は成功proof flagを返さない。verifyは書込みをしない。

比較時だけ固定二basenameを元inventoryから除外する。その他の追加・変更や旧lease不一致は隠さず、通常のscan/native journalは二件を含む。独立receiptはprivateなローカル保管の仕組みであり、電子署名やcurrent user/adminによる意図的な再作成への防御ではない。root/receiptの保護、固定planとprivate launcher自体のreview/保護を信頼境界とする。

既存workspace pointerはpinで保護するlocatorとして扱い、そのACL変更やprivate化を要求しない。新checkpoint/receiptには既存private rootの継承条件とfile guardを要求し、失敗時に権限を自動修正しない。

## 限定owner/IO確認

完全Restartでcheckpoint以前のlocal ownerが終わったことを確認した後、probeObservationOwnersを前後で実行する。

1. reviewed Node executableと固定の当該controller/observer scriptだけを、Win32_Processのserver側filterで対象化。現在のobserver自身は除外する。ProcessId以外をprojectionせず、返すのは成功/失敗のみ。無関係なprocess一覧、name/command line、個別PID等を収集・出力・保管しない。
2. 同じlegacy records、source/validation全tree、checkpoint/receiptの既知fileを、Read/FileShare.Noneで一時openする。書込み・killはせず、全handleをfinallyで閉じる。active writerや他のreaderでも共有検査が失敗すればunknown停止し、回避しない。
3. related ownerあり、CIM/権限/共有検査不明、異常/未閉鎖/超過stdout、cooperative scope未review、unsupported filter文字を検出したら0へ丸めず失敗。入力のpathにwildcard等を認めず、広いqueryへfallbackしない。

これは**reviewした協調runtimeと固定file scope内**の確認であり、任意の未登録process/driver/OS cacheを網羅する証明ではない。scopeの全既知write-capable controllerを列挙し、絶対canonical起動の運用と他協調client停止を確認できなければcooperativeScopeReviewedをtrueにしてはならない。scope外ownerがいる/分からない場合も実行不可。privileged/不可視ownerの安全性をquery成功だけで仮定しない。

完全Restart、新bootでの関連process不在、共有検査、前後inventory/source不変を組み合わせ、対象appの保留writerがないという限定attestationを既存checkpoint portへ接続する。物理writeの耐久性や全OS I/Oの無停止を保証せず、writesDurable=falseは維持する。media player/antivirus等による共有失敗も成功にせず、未登録ownerへの対処を自動化しない。

## 期限・停止・出力

private templateの起動から120秒parentをbootstrap/wrapperへ伝搬し、子PowerShellは最大30秒。SIGINTはAbortSignalへ伝え、partialや不明を保全し再実行しない。待機1時間をこの120秒に押し込まず、verifyは1時間を測定しない。返却は有限stage/status/成果物状態とbooleanのみで、hourWaitProven=false/queryAllowed=falseを常に保持する。

captureの成功はcheckpoint-prepared、verifyの成功はrestart-verified、launcher exitはどちらも2（後続review-required）。exit1は失敗/停止。成功はGET許可・自動metadata取得成功・公開許可ではない。停滞filesystem I/Oや悪意ある同一userとの完全な原子的実行は保証しない。

## review後の固定実行手順（今は依頼しない）

実値を読まないoffline作業なので、private filled plan/copyはまだ作っていない。次は同じ既存pointerで対象化したroot/sourceだけを用い、runtime/manifest/source pinとowner scopeをprivateに具体化する。**filled planとprivate copyの保護/byte pinをreviewし、sourceは旧lookup rootのinventory外に置く**。既存の安全なローカル実行場所を使い、なければ保存先・新source fileの保護を同じ対象限定承認へ明示する。勝手なfolder/ACL作成・変更はしない。private code copyは追加のcheckpoint/journalではなく、実値を含むためGitへ入れない。

その固定copyは引数にcapture/verifyだけを取り、同じplan/approvalを使う。通常CLIへは接続しない。

```powershell
# 対象限定承認とfilled plan/固定copyのreview後だけ。今は実行しない。
node '<reviewed private observation-fixed.mjs>' capture
# 成功を確認してから、本人が都合のよい時にWindowsで完全Restart。
node '<same reviewed private observation-fixed.mjs>' verify
```

root/source/codeやreceiptが変わった場合、新しい値を自動採用しない。失敗/partial/unknownならそこで停止し、別root/IDで回避せず再実行しない。private source copyの事前review/byte確認はbootstrapのcompiled pinを代用しない。

### 一回の限定承認に含める前・後の文面案

以下の二段階を同じ許可範囲にまとめる。実際にはfilled対象をprivateに確認してから求める。現在この依頼を本人へ送らない。

> **Restart前**：同じ既存MusicBrainz lookup root・source/request/検証記録と必要bootをread-onlyで照合し、reviewした固定private code copyを使用して、同じprivate rootへ観測checkpoint一件と独立receipt一件だけを排他保存することを許可してください。private copyの保存が必要なら、その固定場所/新source fileだけを明示した範囲に含めます。原本/旧記録/lease/once/claim/既存plan/ACL/設定は変更しません。最大120秒、子30秒、失敗は保全停止します。
>
> **本人の完全Restart後**：同じ固定copyで、同じroot/source/旧履歴、checkpoint/receipt pinとboot/clockをread-only対照し、当該runtime/scriptに限定したownerと対象file共有を確認することを許可してください。無関係なprocess情報は収集しません。不明/不一致は停止し、記録は書き換えません。
>
> どちらもGET/音声copy・tag/画像/光学/外部送信/再起動command/設定/公開を行いません。本人のRestartは本人が選ぶ手動操作で、agentへの再起動許可ではありません。

前段でpointer/runtime/sourceを固定するreadとprivate source準備を行ったら、**checkpoint保存前にfilled plan/copyをDotがreviewする**。その後のcaptureと、本人が後日Restartした後のreadは同じ具体的許可を使う。scopeやcodeが変われば黙って引き継がない。実機のevent/owner query/保管の可否は未検証で、成立しなければ止まる。

verify後にも、新bootでの新1時間連続観測、既知server期限・他client停止、未知header残余リスク、新trial/新しい個別GET承認と最終reviewが必要。現wrapperは待機monitor/HTTP runnerを始めず、旧unknown/lease/once/claimを復活させない。

## offline検証

fixed entryからfake loader/runner、新規test root、架空pointer/legacy/source履歴・boot/ownerでpositive capture→receiptのpin保持→verify read-onlyを検証。誤approval/code/runner/未知JS/pointer/scope、partial/改変、関連tree変化、owner不明/Fast Startup、競合/重複/SIGINT、最終確認失敗、owner query境界を拒否。public templateはdisabledで入力へ触れない。実行source pinとdata hardlink拒否、binary限定hardlink許容も検証する。

実root/source/record/boot/processへのアクセス、checkpoint/pin実保存、タグ・実音声・画像・実GET/再試行・音源取得/送信/生成/修復・再起動・設定変更はなし。以前の実読取り結果をGitへ追加しない。新たな未検証点はnative owner/filter/共有検査とprivate filled copyの実環境だけで、native証明にfakeを流用しない。通常入口封印、quality A/manual-review/MusicBrainz・fresh AR/CTDB not-run/review-required/公開不可、Phase4/SMB/常駐/排出/Full access/main変更/merge不可を維持し、同じdraftでreview待ち。

Windows / Node 24.14.1、npm run checkとnpm test（build含む）合格、28ファイル672件（648＋24）。wrapper新規23件＋既存legacy parserへの二件限定除外の回帰1件。最終保存失敗のproof flag回帰も含む確定sourceで全672件を実行した。public templateのnode --checkも合格。実Windows owner/IO確認や実checkpointの成功という結果ではない。
