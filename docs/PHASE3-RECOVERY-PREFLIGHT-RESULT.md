# Phase 3：限定read-only復旧preflight結果

6047f3aのレビュー後、承認済みの同じ専用private rootで既存記録だけを確認。**現記録だけでは実照会を再開不可**。旧lease/once/claimや証拠を解除・移動・書換えせず、新しい実試行は未承認のまま停止する。

## 読取り範囲と再現方法

workspaceのローカル補助scriptでpointerのroot項目だけを選択し、既存の専用LocalAppData namespace・canonical path・regular file/非link・256KiB上限を確認。対象はtrial-controller/preflight/native-process/controller-stopped/summaryの既存record群、controlのrate値とlease stat時刻、root/control/jobs配下のrecord名件数に限定した。終了recordのstdout/stderrやpreflightのsourceBefore等は投影しない。hash値・source path・metadataの内容は解釈/抽出しない。

controllerはscope/maxGets、preflightはprivacy/runtime確認boolean、終了証拠は親process state/drain/release-safeと固定summary項目だけを型解釈。process/boot/所有I/O等の追加証明はキーの有無だけを検査し、identity値は取得しない。job内のcandidate/response/intent/before/after/completedの内容、run-once/reviewer-release/leaseのtokenやhashは開かない。record名は外に出さず既知カテゴリの件数のみ集計した。

上限30秒のread-only補助処理を正規の限定承認で一度実行、exit 0。書込みAPIやapplicationの`DedicatedRoot.verify`は使っていない（後者はmarkerを書き得る）。選択recordはread前後のstatが一致し、root identity/entry時刻も不変。これは全privateファイルのhash不変を測ったという主張ではない。

## 非識別の実測

| 項目 | 結果 |
|---|---|
| 許可root namespace/canonical確認、root identity/entry時刻不変 | true / true |
| 投影対象record群の存在数 | 5種中4。controller/preflight/親終了証拠あり |
| 旧preflight privacy/runtime一致、controller最大2の固定scope | true / true |
| 親process終了/stdio drain/release-safeの記録、旧summary closed | すべてtrue。新たなprocess照会ではない |
| 旧PIDの記録 | あり。数値は出さず、生成時刻と結合できない |
| process生成identity / boot証拠 | なし / なし |
| 所有I/O全体の閉鎖 / 保留write停止 / 子process・不明ownerの証拠 | いずれもなし |
| clock連続性の証拠 | なし |
| once / reviewer-release / MusicBrainz lease | すべて存在・保持 |
| job / intent / response record | 1 / 1 / 1。response内容は未読、HTTP応答成功とは数えない |
| observation / completed receipt | 0 / 0 |
| failure marker / recovery marker | 0 / 1。failure markerがなくても成功にはしない |
| 未知job record名 / 余分なrate record | 0 / 0。内容や全hash整合の保証ではない |
| lease stat時刻の有限性・未来ではないこと | true / true |
| 永続rate not-beforeの有限性・現在wall clockでの経過 | true / true。絶対時刻値は非公開 |
| source/request pin/個別hash整合の再検査 | 未実施（今回の対象外） |
| 旧summaryのsource不変 | trueという歴史的記録。今回sourceを開いて確認したのではない |
| 旧wire件数 | unknown・上限1を維持 |
| resumeAllowed / 新実試行の承認 | false / なし |

## 判定と最小の次手

親process終了とそのstdio drainは、任意の子process・所有socket/stream・遅いローカルwriteがすべて停止した証明と同じではない。PID再利用を除外する生成identityやboot記録もない。有限rate値が今の時計より前でも、時計連続性・元応答のRetry-Afterとの対応・pin/全履歴整合は今回証明していない。したがって旧timeoutの根因やwire送信有無を確定せず、[復旧契約](PHASE3-RECOVERY-CONTRACT.md)の適格性を満たしたとは扱わない。

次の候補は、**本人が作業を保存して通常のPC再起動を行った後**、許可された最小のread-only boot照会と旧trial/controller時刻の比較で「旧bootのprocess/I/Oが残らない」ことを確認する方法。これは提案だけで、今は再起動・kill・boot照会・権限変更をしていない。boot時刻だけで不完全/遅いwriteの保存結果や旧record整合まで証明できるわけでもない。

その手順のレビュー後にも、旧記録を変更せず欠落・部分record・同一root/source/request bindingを照合する限定範囲、native世代管理/新trial専用lease・once・durable journal/receiptの実装と検証、新しい試行IDへの本人の**直接の個別承認**が必要。古いleaseを消す、別rootへ移る、古いAの承認を使い回す方法は採らない。今回の結果だけで新規承認を求めたり実試行を起動したりしない。

## 検証と停止状態

選択読取りのローカル補助に6件の架空fixture検査を実行：UTF-8/chunk境界、非選択payload/hashの非投影、存在しない証明の未補完、重複選択キー/破損・途中recordの拒否、scalar型の拒否、identityを取得しないpresence検査。6/6合格。アプリcode/buildは6047f3aから変更せず、既存468テストは前sliceの履歴で再実行・加算していない。今回PR差分は文書だけ。

実rootの記録追加/変更/削除、lease/once/claim解除、元11曲/実metadata payloadの読取り・hash再計算・decode、process/boot query、再起動/kill、実HTTP/再試行、タグ/art/光学操作はなし。品質A/fresh AR・CTDB not-run/review-required/公開不可、通常tag/metadata CLI封印と旧消費済み復旧状態を維持。同じdraft PR #4で停止してレビュー待ち。
