# 手動タグ限定試験：実準備の履歴

**最新：** その後Dotレビューを経て直前確認を一回実行したが、root-runtime-privacy段階で停止しlauncher未起動。[結果と保全状態](PHASE3-MANUAL-TRIAL-RESULT.md)。以下は準備時の観測であり、今回のgate合格を意味しない。

本人がこのチャットで、昨日の同じ11曲FLAC/既存検証記録の読み取り・検査、新規タグ専用folder一つだけのアクセス権限定、新規コピーだけへのタグ書込み・検査を一回直接許可した。「まず準備だけ、ちゃこレビュー後に試験」の条件に従い、今回は準備で停止した。表示情報は本人指定資料からDotが整形した値をそのままprivate recordへ保存。実metadata本文・ID・個別pin/hash/path/log/audioは公開しない。

## 非識別の実測結果

| 項目 | 準備結果 |
| --- | --- |
| 同じ既存source/request/validation | 独立pin/TOC/全11曲/current hash/保存済み検証snapshotが一致 |
| reviewed source | 実行source/build入力はレビュー済み8863d78に一致。後続headは文書のみ |
| 公式FLAC runtime | 既存receipt/source tool pinと実行ファイル一致。flac/metaflac/libFLAC.dllの3点は既存配布ZIP内とbyte hash一致 |
| compiled runtime | 40 JSの集合がreviewed source集合に一致、全file hashをprivate manifestに固定し準備後も不変 |
| 新規tag-only root | LocalAppData直下に一意な一つだけを作成。lookupには使用しない |
| root ACL/owner/locality | 固定NTFS、非reparse、本人owner、本人/SYSTEM/Administrators限定DACL、継承条件が合格 |
| 子directory/空fixture file | owner/ACL/privacyのread-only検査が合格 |
| 空き容量 | 元FLAC合計の2倍＋64MiBの準備時要件を満たす |
| private record/plan/operation approval | 排他的保存。request/source claim/確認済み表示情報/runtime/root/jobに固定。pin再読一致 |
| 固定launcher | privateに保存しpin固定。node --checkだけ合格、実行なし |
| 元source/manifest/検証記録/選択pin | 前後snapshot不変。旧lookup job/lease/once/claim/response/logは変更なし |
| reviewer-release/approval-once/tagging出力 | いずれも未作成、承認未消費 |
| 実launcher/copy/タグ/全decode/GET | いずれも未実施。今回の実音声検査はhash/既存検証履歴の照合まで |

準備本体は120秒上限で正常終了。別のread-only再読でplan/record/runtime/launcher pin、release/once/出力の未作成、構文を確認した。rootのACL以外にアクセス権や設定を変更していない。準備のnative subprocessは必要な対象限定承認を正規フローで取得した。

## 準備中の停止と解消

最初の申請は、伝達された許可をこのチャットのtrustedな本人メッセージとして確認できず、自動承認レビューでプロセス作成前に拒否された。迂回せず本人へ直接確認し、今回の明示許可後に正規の限定承認を取得した。

その後の最初のpreflightはsource一致後、配布ZIPとの比較に使ったPowerShell Get-FileHashのCommandNotFoundで停止。rootは未作成、runtimeの不一致を観測した結果ではなかった。read-only診断で既存receipt/source tool pin一致と標準エラー分類を確認し、同じZIP/3バイナリのSHA256比較を標準.NETへ置換して準備が完了した。安全条件や許可範囲の緩和、実タグ試験の再試行ではない。これらの補助スクリプト/実表示情報はローカルのみでGitへ含めない。

## 次の境界

**同じdraftでちゃこレビュー待ち。** 次は固定private plan/launcher/compiled manifestと操作承認、120秒/子30秒、元不変・独立PCM MD5/形式/TOC長/タグreadback・partial保全をレビューした後だけ、一回の試験へ進む。別root/別source/別planによる迂回や、旧MusicBrainz状態のresetは行わない。通常CLIは封印したまま。

実11曲のcopy-tag所要時間、実SIGINT/timeout、実タグreadback・前後全decode、電源断/停滞I/O等は今回未検証。準備時の容量/ACL/pinは実起動直前にも確認が必要。未確認・稼働不明・失敗は保全停止し、成功扱い/自動retryしない。今回コード本体は変更せず、8863d78のcheck/build/572テスト合格は履歴として維持（再実行なし）。

quality A/manual-review/MusicBrainz・fresh AR/CTDB not-run/review-required/公開不可を維持。外部送信・画像・機器/boot/再起動/既存folder・ACL変更・恒久設定・Phase4/SMB/排出/常駐/Full access/main直接変更/マージはしていない。
