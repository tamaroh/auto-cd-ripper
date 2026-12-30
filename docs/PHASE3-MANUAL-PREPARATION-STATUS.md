# 手動タグ限定試験：実準備の停止結果

Dotは8863d78/572テストをレビュー済み。本人が情報取得・表示項目の整形と同じ既存11曲のcopy-onlyタグ試験、新規タグ専用folderだけの限定ACLを許可した旨を伝達した。今回は**実起動前の準備だけ**が対象。実metadata本文はPRに載せない。

準備用のローカルスクリプトを作成し、Nodeの構文検査は合格した。設計は、reviewed source集合→既存request/sessionの固定pin→Phase2 bindInput/TOC/11曲/current source hash/検証履歴→既存公式FLAC runtimeと配布archiveの一致をread-only確認するもの。合格後にだけ、一意な新規LocalAppDataタグ専用root一つへ限定ACL、root/子directory/空file privacyと空き容量、private record/固定plan/compiled-runtime集合/held launcherを準備する。lookupへ転用せず、旧job/lease/once/claimには変更を加えない。

**限定承認申請は自動承認レビューによりプロセス作成前に拒否された。** 理由は、このチャットの本人からのtrustedな直接メッセージだけでは、対象private source/validationのreadと新規folderのACL変更を許可したことを確認できない、というもの。伝達された本人の意向と、実行ゲートで確認できた承認は区別する。迂回・別root・間接実行・再申請はしていない。直接の限定許可を一問で確認し、返信待ち。

| 項目 | 今回の状態 |
| --- | --- |
| 対象 | 既に許可された同じ11曲を予定、今回の独立照合は未実施 |
| 元source/request/validationの現在pin/TOC/hash | 未検証 |
| 新規tag-only root/限定ACL | 未作成・未変更 |
| root/子file privacy、容量 | 未実測 |
| 公式runtime/compiled集合pinの実照合 | 未実施 |
| private record/plan/実launcher | 未生成 |
| trial起動/approval-once消費/音声コピー/実タグ | すべて未実施 |
| 外部GET/画像/機器/boot/既存ACL変更 | すべてなし |
| 原本・旧試行の不変 | 変更操作なし。今回の前後hashによる証明は未実施 |

今回新たなコード本体の変更やテストはない。既存8863d78のcheck/build/572合格は履歴として維持し、実準備・実ACL・実音声検証の合格には読み替えない。ローカル準備スクリプトは実表示値を扱うためGitへ追加しない。

直接許可が得られれば、この同じ準備コマンドの限定承認を正規フローで再確認できる。拒否/不明/時間不足なら停止し、既存証拠やmarkerを変更しない。今回の準備では実タグ・コピー・approval-once消費を行わず、held状態でDotレビューへ戻す。quality A/manual-review/MusicBrainz・fresh AR/CTDB not-run/review-required/公開不可を維持。通常CLI封印、Phase4/SMB/排出/常駐/恒久設定/Full access/main直接変更/マージは対象外。
