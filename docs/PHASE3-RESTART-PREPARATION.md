# Phase 3：次の通常再起動に向けた復旧準備

f733717レビュー後の小さい準備。**今すぐの再起動は依頼しない。** 実boot query・実private root/旧証拠/音声/metadataには触れず、fake bootと新規test rootのみで検証。新しい実試行は未承認、通常CLIは封印、receiptはすべて非実行。

## bootとclock

`restart-proof.ts`のWindows probeはrunner必須の注入専用。固定PowerShellでCIM LastBootUpTime/uptime、SystemのKernel-General 12/Kernel-Boot 27と旧record、clock-change記録を読む設計。実queryは一度も実行していない。PowerShell ASTで構文検査だけ実施（parse error 0、probe未実行）。欠落・権限不足・未知schema・5秒期限/終了不明は失敗。固定標準Windows pathを使うprototypeで、実環境のpath/event版とBootType対応の確認は別途必要。

旧PIDやfile時刻だけでは旧bootを証明できない。事前の**レビュー済みcheckpoint**が、旧bootのevent identity/time・controller/end時刻・完全inventory pinを結ぶ。次のfull bootでは旧recordが引き続き同一時刻で参照でき、新event ID/timeが増え、CIMとuptimeが整合することを要求する。Fast Startup/resume/same boot、clock-change/欠落log、未承認checkpointやpin不一致は拒否。過去clockをunknownからcontinuousへ書換えない。checkpointが存在しなければ再起動だけで合格にしない。

既知のrate not-before/Retry-Afterを尊重し、現在boot内で最低60秒、必要なら既知期限まで待つ。wait前後で同じboot record、単調時計経過、wallとのずれ250ms以内を確認。未知のRetry-Afterを60秒で切り捨てるfallbackはない。実際の待機やboot問い合わせは実装callerに接続しておらず、このsliceではfake sampleの比較のみ。

一次資料：[MicrosoftのFast Startupの説明](https://learn.microsoft.com/en-us/windows-hardware/drivers/kernel/distinguishing-fast-startup-from-wake-from-hibernation)、[Win32_OperatingSystem](https://learn.microsoft.com/en-us/windows/win32/cimwin32prov/win32-operatingsystem)、[Windowsのuptime/時刻](https://learn.microsoft.com/en-us/windows/win32/sysinfo/windows-time)、[clock巻戻りとevent timestampの注意](https://learn.microsoft.com/en-us/troubleshoot/windows-server/active-directory/client-clock-reverts-to-previous-time)。event 27のBootType実装は[Microsoft Q&Aの説明](https://learn.microsoft.com/en-us/answers/questions/2643576/workaround-to-black-screen-with-cursor-at-boot-tim)も参考にしたprototypeで、Q&Aを当該PCのvendor schema実証とは扱わない。

## 完全inventoryとnative journal

`recovery-journal.ts`は、固定rootのreview済みmanifestを権威として、全legacy recordの相対名/byte数/SHA/identity/timestamp、directory identity、必須controller/end/approval/once/claim/lease/source/request/rateのrole/pinを再照合する。case/NFC衝突・link・root差替え・欠落/追加/破損JSON/変更は失敗。空fixtureや非JSON fileもbyte pinへ含む。source/requestはここでは**recordのpin**であり、元音声の再検査や意味上の完全対応を自動で証明するものではない。

新規test rootで実filesystem操作を検証した。guardは固定root/ACL/boot/checkpoint/cooldown/reviewerを確認する必須注入境界で、テストではfake。実環境guard・legacy schema readerを実装したとは主張しない。native adapterに任意rootを与えて実用起動する入口もない。

1. 同じroot内の固定`recovery-v1`に排他的anchorを作り、manifest/root/directory identityを結ぶ。既存の未完成anchorは採用しない。
2. 全協調processが共用する**固定gate.json一つ**を最初にwx作成。その後に新しい個別approval、receiptをwx追記する。一つの旧rootから準備できる後継はこのMVPでは一世代だけ。親trial/新trial/新approval/scope/最大2/有効期限/review pinを区別し、旧IDを再利用しない。
3. 各fileをsync/closeしてreadback、各段階でlegacy manifest/guard/clockを再検査。receiptはgate/approvalのhashとfile identityを含み、receipt自身の外部保持identity/pinがなければ再open後の受入れを拒否する。
4. partial/競合/取消し/clock変化/観測可能なfile・root・journal置換/ABAは失敗。占有slotを消さず、別IDで迂回せず保持する。旧lease/once/claim/evidenceには一切writeしない。

これは実requestを開始するtokenではない。全recordが`executable:false`、旧`MusicBrainzLease`や普通CLIの封印も変更しない。準備後の実start/新once/終了terminal、次世代への進行・部分予約の明示照合は未実装。file sync/readbackはdirectory entryの電源断耐久、任意I/O stall、悪意あるowner/adminによるatomicな差替えやOS log巻戻りへの保証ではない。完全bootは旧process/I/Oが残らない根拠を補うが、旧writeの耐久性は別に全pinで確認しなければならない。

## 実用までの最小残件

- まずこの準備をレビュー。既存の[実preflight不足](PHASE3-RECOVERY-PREFLIGHT-RESULT.md)は未解決のまま。現在の旧記録にboot checkpointがあるとは主張しない。
- 次に許可範囲を具体化して、通常shutdown前のread-only boot/旧record完全inventoryと同一root/source/request対応を確認し、必要なcheckpointだけのappendを別途承認してもらう。現actual legacy controllerのtrial ID/承認のschemaとrole mapの取込みも要レビューで、自動に仮IDを作って既存記録へ書き戻さない。
- 次の通常起動後、固定read-only native probe/event schemaを実機で確認。Fast Startup/同boot/clock不明なら止め、設定を勝手に変更しない。再起動が必要かはその結果と本人の都合で判断する。
- 正式なroot privacy/boot/clock guard、同一rootの全runnerによる一つのgate、新once/runtime pin/期限/receipt→実startの結合をレビュー・検証する。未知Retry-Afterや完全性/pinが解決しなければ進まない。
- すべて確認後も、新しい試行ID・送信範囲に対する本人の直接個別承認が必要。旧lease削除/reset・別root・旧A承認の再利用で進めない。

## 検証

追加50件：full/new boot、Fast Startup/hibernate/same boot、checkpoint/旧record/時刻/clock不明、rate/Retry-After、fake Windows queryの形式/期限/中止、全inventory/source/request mix、root/file/journal ABA、部分record、個別承認/期限/scope、receipt再読pin、二つのローカルNode process競合、gate後取消しと旧記録保全。native filesystem対象はすべて新規test root。Windows queryはfake runnerだけで、nativeboot実行は0。

Windows／Node 24.14.1で`npm run check`と`npm test`（build含む）合格、21ファイル518テスト。追加2ファイル50テストの単独実行も合格。以前のlocal選択readerの6件はこの総数へ加算していない。実環境のboot/ACL/復旧/CI合格ではない。

品質A/fresh AR・CTDB not-run/review-required/公開不可、旧wire/HTTP/clock unknownと消費済み状態は維持。実boot/private root/旧証拠/元11曲/metadata read/write、再起動/kill/権限/恒久設定、実GET/tag/art/光学操作なし。同じdraft PR #4で停止しレビュー待ち。
