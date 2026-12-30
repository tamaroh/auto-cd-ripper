# 手動タグ：一度の限定試験に向けた準備

**現在：** [実起動前の停止結果](PHASE3-MANUAL-TRIAL-RESULT.md)。Dotレビュー後の一回の直前確認が不合格、コピー/タグ/once消費なし。再実行せず結果レビュー待ち。以下は準備設計の履歴。

**最新：本人の直接許可を得て[実準備が完了](PHASE3-MANUAL-PREPARATION-STATUS.md)、launcherは未実行・Dotレビュー待ち。** 以下は8863d78時点のsource設計と承認案を含む履歴。実準備ではread-only照合と新規tag-only private record/plan/launcher作成までを実施し、コピー・タグ・once消費をしていない。 通常CLIは封印し、`manual-trial.ts`にも起動コードやネット接続を置かない。旧MusicBrainz試行の復旧、消費済み承認、lease/once/claimとは独立し、それらを読取り・更新しない。

## 固定するもの

レビュアーがローカルの固定設定として、既存Phase 2 requestの絶対path/SHA、source claim、表示名確認済みrecordのpath/SHA、新規専用private staging、job名、公式FLAC 1.5.0 runtimeのflac/metaflac/libFLAC.dll pinを固定する。任意CLI引数・環境変数でsource/root/toolを切り替える入口は作らない。設定全体のplan SHAと`copy-only-manual-tag`操作を本人の限定承認に結ぶ。pinは内容の固定であり、本人の同意や公式配布元の証明を代行しない。

`composeBoundManualRecord`は表示部分だけを受け、外部固定request→`bindInput`で既存source/validation manifest、独立TOC、完全長・形式・PCM MD5の検証履歴、現在の全source hashを独立照合する。曲順/TOC/source pinと`01.flac`等の安全名を機械で組み立てる。record自身のTOC/hashを根拠にsourceを選ばない。実行時もこの照合を再実施し、異なる組み合わせはFLACプロセス前に拒否する。

`runManualTrial`は固定rootのDedicatedRootとrecordのWindows file privacy proofを要求。private rootはローカル固定NTFS・本人owner・本人/SYSTEM/Administrators限定DACL・適用可能なFullControl・非reparseを既存probeで検査する。新job/音声/log用directoryは機密内容を置く前にdirectory probe、コピー/タグ入力fileはtag前にfile probe。親の継承条件と併せて確認するが、悪意ある同一ユーザーとの原子的ACL固定を保証しない。ACL変更やroot選択はwrapperの機能に含めない。

全preflight後、固定jobに結びつく`approval-once.json`をwx作成・syncしてから処理する。同じplanの重複・競合は片方だけ進む。失敗・取消し・稼働不明でも削除/resetしない。別job/rootを作る自動retryはない。これはこの一回のcopy-tag承認の消費記録であり、旧MusicBrainz tokenの代替や一般的な復旧journalではない。

全体120秒（preflightを含む）、子process最大30秒。呼出し元のAbortSignalも結合する。recordと独立入力をnative/最終境界で再検査し、原本を変更しない。コピーだけへタグを書き、前後の全decode/PCM MD5/独立TOC長・形式、source hash不変、UTF-8タグreadbackを確認する。中断・部分出力・失敗証拠・onceは保持し、不明processは下位adapterが以後のnative実行を止める。任意の停滞I/O/電源断に対する厳密な120秒内終了や耐久性、異なる承認plan間のプロセス排他は保証していない。稼働不明後に新planを承認して再試行してはならず、停止の確認が必要。

返却summaryはstatus/曲数/manual-review/MusicBrainz not-run/AR・CTDB not-run/publication=falseだけ。入力・metadata・pin・path・生logはローカルprivate内にとどめる。正常でもreview-requiredであり、公開可能にならない。

## 本人が一度だけ提供する入力と許可案（まだ送信・依頼しない）

[表示部分のテンプレート](PHASE3-MANUAL-TAGGING.md#最小ux)へalbum、albumArtist、disc番号/総数、全曲を順番にtitle/artistで記入する。TOC/SHA/ファイル名の入力は不要。ブックレット写真など本人提供の情報から下書きする場合も、読めない値は推定せず本人に確認する。実情報はローカルに保持しGitHubへ載せない。

レビュー後に一度だけ求める文面：

> 同じ許可済みCDについて、このローカルの表示名一覧が正しいことを確認し、対応する既存Phase 2 request/検証job/元FLACの読取り・hash確認・全decodeと、新規専用private stagingのコピーだけへのタグ書込み・検証を一回許可してください。記入した表示名を変更せず、機械でTOC/sourceを照合してrecordと操作設定を固定します。全体120秒・子process30秒、元ファイルは変更せず、失敗/部分ファイルを保持します。通信・画像・公開・機器操作・旧照会の復旧は行いません。

本人が名前確認とこの操作許可を同じ返信で提供できる形にする。表示内容を修正する必要が出れば勝手に承認を引き継がない。private rootの新設/ACL変更が必要なら、対象を具体化した別の限定許可が必要であり、この文面へ暗黙に含めない。

## レビュー後の実行手順

1. 上記入力/操作許可を得てから、同じ既存source/request/validationをread-only確認。承認済みの固定private stagingだけを使用し、root/子directory/fixture fileの実ACLと空き容量を確認する。不合格なら実recordを置かない。今sliceでは実root・実sourceを一切読んでいない。
2. display fieldsからcomposeBoundManualRecordで生成、元の表示一覧と完全一致を確認し、private recordを排他的に保存する。レビュアーがrequest/source claim/record/runtime/root/job/plan pinを固定した小さなローカルlauncherを確認する。実pathやpinは公開しない。runtimeの公式由来・pinはこれからの実測で再確認する。
3. launcherは固定planと個別承認だけを`runManualTrial`へ渡す。Windows probesと既存process adapterを接続し、SIGINTをAbortControllerの`cancel`へ結ぶ。通常CLIを開放しない。全体期限はwrapper側で120秒。起動は一度だけ、error/timeout/unknownでは停止して保全し、再実行しない。
4. summaryだけを報告し、詳細はprivate evidenceで確認。manual-review、外部未照合、公開不可を維持。同じCDの実タグ試験・実ACL/所要時間/SIGINT/実launcherは未検証。後続フェーズやマージへ進まない。

## 今回の検証

新規の合成silence FLAC、架空record、新規test rootとfake privacy proofだけ。実際のPhase 2 offline検証fixtureから独立binding→表示部分の合成→copyタグ→readback→全decodeを通し、元job全snapshot不変、TOC/source/request/claim/approval/root/runtimeの誤組合せ拒否、privacy/cancel、途中manifest変更、競合、partial保持を確認。既存の公式FLAC toolsを使用し、追加依存なし。通常CLI封印と既存回帰を維持する。実root/旧証拠/実音声/実metadata/HTTP/boot/機器/タグの試験ではない。

Windows / Node 24.14.1：`npm run check`合格、`npm test`（build含む）24ファイル572件合格。以前の559件＋新規13件。最初のsandbox内全体実行は564合格/8失敗（既存junction作成/PowerShell拒否とfixture期限超過を観測）。合成fixture用の限定承認で全体を再実行し572件すべて通過、テストや安全条件の緩和はしていない。実ACL/実launcher/実11曲の120秒内完了・CI成功を証明した結果ではない。
