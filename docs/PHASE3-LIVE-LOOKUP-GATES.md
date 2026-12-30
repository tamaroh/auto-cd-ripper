# Phase 3：実照会前の安全ゲートとrequest準備

履歴：以下は3ea8854／350テスト時点。本人が08:48 JSTにAを承認した後の新規private root ACL・実入力準備・reviewer-held CLIは[次sliceの結果](PHASE3-AUTHORIZED-PREPARATION.md)を参照。初期空rootの拒否を成功へ書換えず、新しく承認されたrootだけを用意した。実GETは引き続き0。

2026-12-30、Dotがf0b46ddをレビューし、この小さい準備sliceを許可した。**通常CLIの実通信はまだ無効**。実盤／既存実FLAC／実Disc ID／実HTTP／artwork／タグ／光学操作は使わない。例外は、新規作成した空の専用テストrootに限るread-only Windows検査。ACL・権限・恒久設定は変更しない。

## 固定専用rootと実測

`DedicatedRoot`はアプリ／レビュアーが決めた1つの絶対pathとprobeから構成する。CLIのprivate-rootは同じpathでなければ拒否する。環境から別rootを自動選択せず、既存の任意共有folder／古いprivate rootを採用しない。初期化時は空rootだけを許可し、そのdev/inodeを新規markerへ固定。以後の差替え・link・未知の初期化状態は失敗にする。

`windowsRootProbe`はWindows PowerShell 5.1から.NETのDirectory.GetAccessControl／DriveInfo／DirectoryInfoをread-onlyで呼ぶ。現在ユーザーowner、Fixed NTFS、rootと祖先がreparseでないこと、DACLの存在と許可先／継承を確認する。許可ACEは現在ユーザー・SYSTEM・Administratorsだけとし、未知／conditional／deny ACEも保留する。現在ユーザーにrootと子file／directoryへ適用されるFullControlを要求する。これは保守的allowlistであり、Windowsの全effective-access規則を再実装したものではない。owner／administrator／SYSTEM自体からの秘密保持は主張しない。

一次資料：[Directory.GetAccessControl](https://learn.microsoft.com/en-us/dotnet/api/system.io.directory.getaccesscontrol?view=netframework-4.8.1)、[FileSystemRights](https://learn.microsoft.com/en-us/dotnet/api/system.security.accesscontrol.filesystemrights)を参照。個人SID・名前・ACL本文は返さず、固定schemaのbooleanだけを返す。失敗も固定stage/categoryだけにする。旧PowerShellの出力を失わない非detached起動を既存adapter同様に使い、子process内の進捗表示だけを抑制。権限や永続設定は変えず、5秒期限／終了・pipe状態も検査する。

新規空テストrootのnative結果：

| 条件 | 結果 |
|---|---|
| Windows／Fixed NTFS | true |
| ownerが現在ユーザー | true |
| 現在ユーザーのFullControl継承 | true |
| root／祖先がplain | true |
| 厳格DACL allowlist | **false** |
| rootの採用 | **拒否** |
| 検査後も空／ACL変更 | 空のまま／なし |

この結果から実際のevidence用rootの秘密性は合格としていない。どのACE／SIDかを外へ出したり、判定基準を緩めたり、ACLを書換えて成功扱いにもしていない。今後、明示承認された専用rootの権限をローカルでレビューする必要がある。既存rootには触れていない。

## 送信・保存・clockの境界

- source検証→rate待ち→root再検査→source再検証→中止確認→固定transportの順とする。待機前のhashだけで送らない。native HTTPS側も直前にcanonical GETを再検査する。
- MbHttpのbounded body／JSON検査後、EvidenceSinkがresponse-Nをwxで書き、file syncを終えるまでdetail lookupへ進まない。保存失敗／保存中の期限／未知閉鎖は後続禁止、private evidenceとpersistent leaseを保持する。途中fileを上書き・削除しない。
- 同じrootを守る協調processは単一MusicBrainz leaseを共有する。UTCのnotBeforeに加え、同一lease内の予約と通常解放に単調時計の1.1秒以上を要求する。小さな時計補正で間隔を短縮せず、大きな不連続（wall/monotonic差250 ms超）ならlease保持。解放時に1.5秒超のcooldownが残る長いRetry-Afterも自動解放せず、復旧レビュー対象にする。
- crash／電源断／unknown leaseをPIDや時刻で自動削除しない。別root・他アプリ・別PCの同IP通信を制御するものではない。Windows suspend/resume等でclockが不連続なら安全側で停止する。実OS/filesystemの無期限stallや電源断transactionを保証しない。

通常終了2はreview-requiredでありmetadata一致／rip品質合格／公開許可ではない。失敗・長いcooldown・保存／閉鎖不明の1は保全と復旧待ち。安全な停止は3だが、復旧が必要なら1を優先する。requestは5秒（rate・再hash・保存も含む）、job全体は120秒。大きな実盤hashの所要時間は未検証で、時間不足でも検査を省略せず停止する。

## receiptの利用条件

completed.jsonがあるだけでは使わない。`readMetadataReceipt`はroot-policy／request／before／after／全intent・response／candidate／resultを有限のstrict JSONとして再読し、receiptの全file hash・bytes・集合と照合する。response Base64のcanonical表現・長さ・hash、固定request、TOC、snapshotを検査し、保存した応答からrelease／medium候補を再計算してcandidateと比較する。欠落・途中JSON・異なるcandidateをchecksumだけ更新したものも拒否する。

failure/recovery/未知fileがあれば完成扱いしない。必要responseが不完全でも同様。receipt生成後に実際に読み戻して検査する。現在のreceipt経路は正常200／404の有限応答を対象とし、503等で証拠要件が揃わない／長期cooldownなら復旧／失敗に保全する。sourceは使用直前に改めてhash等を確認する必要があり、このreceiptは入力を将来にわたり原子的に固定しない。署名・第三者認証でもない。

## 明示requestを作る手順（レビュー後の契約）

現在の通常CLIで以下の2コマンドは、**入力を読む前にdisabled-pending-review／exit 1**を返す。実行を有効にするflagはない。以下は次sliceのレビュー対象となる利用形で、今回は架空fixtureを注入する同じ入口だけを試した。

```text
metadata-prepare --source-job DIR --validation-job DIR --private-root ROOT
metadata --request FILE --request-sha256 HASH --private-root ROOT
```

1. 本人が許可した同じCDの既存完了source jobと、対応するPhase 2 offline-ar独立検証jobを明示選択する。曲数・全TOC長・MD5・hashが合格した記録を使う。再ripやCD操作は不要。**今回、実jobの選択・読取りはしていない。**
2. 元jobと重ならない専用ROOTを事前承認し、全client/processで一意に固定する。ACL検査が通らなければ止める。既存folderのACLを自動で直したり別rootへ逃げたりしない。
3. prepare入口は8 manifestのhashと独立TOCからrequestを作り、入力契約に再照合する。新規ROOT/requests/metadata-*のrequest.jsonとinvocation.jsonへ明示SHAを保存する。root proofも保存し、失敗時は途中fileとfailureを残す。consoleへpath・hash・Disc ID・CRCを出さない。
4. ユーザーはそのinvocation.jsonをローカルで確認する。args配列にはmetadata呼出し用のFILE／HASH／ROOTがある。内容をチャット・GitHub・ログへ貼らず、他のsource/validationと混ぜない。同じsource claimの再実行は自動許可されない。
5. 実際の開放時にはSIGINT→AbortSignalの配線と終了値をbuilt CLIから改めて確認する。現状は入口が封印され、テストでは明示AbortSignalで停止を検証している。現段階でCLIの実通信やSIGINT実運用を合格扱いしない。

実際に許可を求める送信は、最初にDisc IDだけの固定HTTPS GET（cdstubs=no、fmt=json）、一意releaseの場合だけそのMBIDの詳細GETの最大2回。TOC近似への自動fallbackはなく、音声・音声hash／CRC・path・私有ログは送らない。公開User-Agentを付け、redirect／cookies／auth／proxy fallbackを禁止する。Cover/AR/CTDB/repair/submitも呼ばない。

## 検証・次の判断

check/build／16ファイル350テスト合格、既存318＋追加32件。固定rootの拒否、owner/ACL等が未知／false、nonempty root、時計の前進・巻戻し・小補正、rate後の入力変化、response先行保存・保存失敗、欠けた／切断／再checksum化candidateのreceipt、private request準備、通常CLI封印を確認。lookupはすべてfake／架空TOC・metadataで、音声fixtureは新規合成非音楽だけ。nativeの空root拒否は別のread-only実測であり、実evidence root合格・実HTTP・CI合格の証拠ではない。

次に必要なのは、**専用root/ACLの明示レビューと承認、封印CLIのroot設定・SIGINT配線のレビュー、既存同一盤jobのread-only hash/request準備と最大2 GETの個別実行許可**。実TLS／サービス応答、実入力hash所要時間、private file ACL・復旧運用はその後の限定実測。今はこれらを未実施として、同じdraft PRで停止する。ユーザーの媒体差替えは不要。品質A、AR/CTDB not-run、review-required、Phase 4／公開／排出／常駐／恒久変更／Full access／main直接変更／マージ不可を維持する。
