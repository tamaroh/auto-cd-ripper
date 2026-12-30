# 手動copy-tag試験：直前確認で停止、実起動なし

Dotは79d2e2dの準備結果と8863d78の実装、本人の直接の一回許可を確認し、固定planの一回試験を承認した。対象限定の正規承認で一回用controllerを起動したが、**直前のroot-runtime-privacy段階が合格せず、launcher起動前に停止**した。再実行はしていない。

## 非識別の結果

| 項目 | 結果 |
| --- | --- |
| reviewed source/build入力 | 8863d78に一致 |
| plan/record/操作承認/held launcher pinとscope | 事前照合を通過 |
| compiled runtime | 全40 JS集合と保存済みpinが一致 |
| 同じsource/request/validation/TOC/11曲hash | 独立bindingを通過 |
| root/runtime/privacy/容量の直前確認 | この複合段階で失敗。全体preflight不合格 |
| 全体preflight合格 | false |
| launcher起動回数 | 0 |
| controller exit | 1（直前確認で停止） |
| native launcher exit/試験所要時間 | 未取得（起動していない） |
| 元source/manifest/検証記録 | 停止後の全snapshot再確認で不変 |
| 新規タグ音声/完了曲数 | 0 / 0 |
| reviewer-release/approval-once/tagging出力/controller開始記録 | read-only再読でいずれも未作成 |
| 全decode/PCM MD5/TOC長/タグreadbackの実測 | 未実施 |
| 外部GET/音声等送信/機器操作 | なし |

失敗記録を既存tag-only private rootへ排他的に保持した。状態確認はread-onlyで行い、承認や過去の記録を削除・reset・上書きしていない。準備済みrecord/plan/launcher/runtimeの変更、別rootへの移動、条件緩和、再試行なし。旧MusicBrainz root/job/lease/once/claim/response/logを変更しない。

## 何が分かり、何が未確定か

記録が保持する失敗箇所はroot-runtime-privacyという複合段階まで。この中のroot/子file owner・ACL・非reparse検査、tool pin、read-only容量検査の**どの個別条件/呼出しが失敗したかは特定できない**。ACLが変わった、runtimeが不一致だった、容量不足だった、PowerShellや環境だけが原因だった、とは断定しない。準備時の合格を今回のgate合格へ読み替えない。

controllerは個別errorを公開せず保存stageだけに絞っており、その診断粒度が不足している。次のレビューでは、私有値を出さない個別段階/有限reason codeを既存ローカル記録にどう追加するかを検討できるが、**このsliceで診断を作り直してpreflightを再実行したり、試験へ進めたりはしない**。今回の停止を解消した結果・実11曲copy-tagの品質/所要時間/SIGINT/timeoutは未検証。

## 停止状態

実タグの一回許可は消費されていないが、今回の「失敗なら保全停止・再実行なし」という指示を守り、同じdraftで結果レビュー待ち。追加の一般化・リファクタ・コード本体変更・テスト再実行はなし。既存check/build/572テストは8863d78時点の履歴であり、実機試験成功ではない。controller構文確認だけ合格。

実metadata/album/曲名/ID/個別hash/path/log/audio、controller/launcher/バイナリはGitへ載せない。通常CLI封印、quality A/manual-review/MusicBrainz・fresh AR/CTDB not-run/review-required/publication=falseを維持。外部通信/画像/音源取得/再rip/補填/修復/光学/boot/再起動/恒久設定/既存folder変更/Full access/Phase4/公開/常駐/排出/main直接変更/マージには進まない。
