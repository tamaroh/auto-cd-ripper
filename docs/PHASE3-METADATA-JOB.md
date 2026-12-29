# Phase 3：metadata入口とprivate jobの結合

履歴：以下はf0b46dd／318テスト時点の契約。レビュー後の専用rootゲート・clock対策・先行response保存・厳格receipt・private request準備は[次slice](PHASE3-LIVE-LOOKUP-GATES.md)を参照。通常CLIは引き続き封印され、実照会は行っていない。

2026-12-30、DotがPR #4 726860d／288テストをレビューし、本人の継続依頼を伝達。今回の範囲は明示入力・元jobの検証証拠・新規private evidenceを結ぶ小さいslice。実通信・既存実音声・実盤・光学ドライブ・タグ・artworkを使わない。Phase 2品質A、fresh AR/CTDB not-run、総合review-required、公開不可は維持する。

## 利用入口と入力契約

```text
metadata --request FILE --request-sha256 HASH --private-root DIR
```

現在の通常CLIは、このコマンドに**disabled-pending-review／exit 1**だけを返す。FILEを開く前に停止し、config／環境値／flagで実通信を有効化できない。helpとこの閉鎖をbuilt CLIでテストした。テスト／レビュー用の同じ入口`metadataMain(args, {transport, output, signal})`にだけfake MbTransportを注入する。既存HTTPS adapterは型として接続できるが、CLIからの呼出しはまだ存在しない。実起動許可ではない。

request JSONはversion=1、toc、sourceJob、validationJob、sourceManifests、validationManifestsを持つ。SHA-256を明示引数で固定する。manifest mapは次の正確な組を要求する。

| 入力 | 固定するmanifest |
|---|---|
| 完了済みPhase 2 sourceJob | request.json／inventory.json／tools.json／result.json |
| 独立検証済みoffline-ar validationJob | offline-request.json／offline-before.json／offline-after.json／result.json |

完全な架空requestの生成例は`tests/metadata-command.test.ts`のsetupにある。実path・盤ID・CRC・hash・ログをGitやconsoleへ貼る手順は設けない。入力pinの自動収集CLIや実データ用request作成は今回未実施。

元requestの方針A／保存offset0／TOC、sourceの完了状態、validationのkind／完了状態／calculationValidとnot-runを照合。全manifestの現在snapshotが独立検証before／afterに結び付き、全曲の順序・形式・完全長・decode／MD5一致・PCM MD5・FLAC SHA-256が成立していることを要求する。現在のFLAC bytes／hash／file identity／mtime／ctimeも検証時と同じでなければ拒否する。不完全・別job・別TOC・manifest混在・短い長さ・一部一致を通さない。

音声を再decodeせず、以前の独立検査を現在の同一bytesへ引き継ぐ設計。hash pinは署名や第三者認証ではなく、信頼するローカルの既存検証記録を明示選択するもの。整合する偽造一式を与えた攻撃者に対して実検証の実施を証明する仕組みではない。原本／元jobへのwriteを行わず、ファイル読取によるOSのatime更新までは不変を主張しない。

## 新規job・状態・保全

private-rootは元source／validationの内側にも外側の親にもできない、別の専用rootとする。新規jobs/metadata-*だけにrequest、before／after snapshots、intent-N、response-N、provisional candidate、result、completed receiptをwxで保存・syncする。responseは固定request／status／有限rawBodyのBase64で、私有情報を含み得る。元音声・既存manifestは書換・移動・削除しない。音声／PCM／タグ出力も作らない。

候補はprovisional。通常完了はcompleted.jsonがあり、failure.json／recovery-required.jsonがないreview-required jobだけ。resultやcandidateの存在だけでは完成扱いしない。中止・書込み失敗・入力変化のfailure markerがcandidate/result/completedに優先する。保存途中のfileや既にある証拠を削除・上書きしない。保存先そのものが壊れてmarkerを残せない場合、欠けたreceiptやclaim/leaseを含む不明なjobは手動レビュー対象とし、後続で使わない。自動tag consumerは未実装。

JSON manifestは256 KiB、hash対象の単一source fileは1 GBが上限。送信前、response/evidenceの後、および最後の保存・lease解放を経てcompleted receiptを作る直前にrequest／全manifest／全曲snapshotを再確認する。これは観測時点の不変性であり、入力の原子的固定や、その後に別processが変更しないことまでは証明しない。将来のconsumerも使用直前にhash等を再検証する必要がある。初期入力検査の失敗は安全な出力先を確定する前なので新規jobを作らない場合がある。consoleは固定のkind/status/not-run/publication=falseだけで、job path・TOC・ID・hash・候補内容を出さない。private failureにだけ詳細を保存する。

## 共有lease・レート・停止

全協調process/clientは**同じprivate-root**を使う。control/musicbrainz.leaseをwxで一意取得し、lookup全体で保持する。別Node processの競合取得拒否もテストした。既存leaseをPID／時刻で自動失効・削除せず、unknown I/O・クラッシュ・不確かな復旧では再実行を止める。source＋manifest hashesのclaimsもwxで永続化し、同じ入力を別job名で再照会しない。失敗後の再試行許可・claim解除ツールはない。

既存process内RateGateに加え、control/rate.jsonのnotBeforeを保存する。送信予約を保存し、response後にも1.1秒以上へ延長するため、遅い準備・fsyncが次processの間隔を消費しない。429/503のRetry-Afterを永続cooldownへ反映し、欠落／不正値は60秒、極端に長い値を短縮しない。長い待機は中止・期限で停止する。rate更新は専用lease下の新規temp＋renameで行い、失敗tempは残す。

全入口の期限は既定120秒、requestは5秒（再hash・rate待ちも含む）。signal abortを即時中止として扱い、閉鎖不明なら現行gateとpersistent leaseを保持しexit 1。安全に完了してからの停止はexit 3、正常な候補解決／曖昧／不在／サービス利用不可でも総合exit 2＝review-required。実通信のSIGINT配線は通常CLI開放時に改めて検証する。

## 検証と未証明事項

check／build／15ファイル318テスト合格。既存288件を維持し30件追加。1件は新規合成非音楽FLACを実際のPhase 2独立検証に通してからこの入口へ接続し、入力不変と応答の保存を確認。その他は架空検証記録・架空TOC／metadata／fake responseで不整合・保全・lease・レート・停止を検査した。unit用の64-byteファイルを実FLAC合格の証拠とはしない。実データや通信は使っていない。

再現：`npm run check`、`npm run build`、既存Xiph toolsを指定して`npx --no-install vitest run tests/metadata-command.test.ts --maxWorkers=1`。全回帰はnpm test。実query用のコマンドはまだ案内しない。

- Windows symlink/junction、hardlink、ADSや末尾alias、realpath変化、元jobへの出力重なりを拒否する。原子的なhandle-relative path固定、任意NTFS reparse tag、敵対的な同時差替え、mapped-driveのFixed証明は未実装。
- 新規fileはmode 0600／directoryは0700を要求するが、Windowsの継承ACLの秘密性はこれで証明できない。[Node 24のfs mode制約](https://nodejs.org/download/release/v24.14.1/docs/api/fs.html#fsopenpath-flags-mode-callback)でもWindowsの所有者／group／others区別を保証していない。実private-rootのACL検査／確定は実I/O前の残件。今回は権限・恒久設定を変更していない。
- 単一leaseは同じrootを守る協調processだけを制御する。別root／他アプリ／別PCからの同IPアクセスまで制限した証明ではない。永続待機時刻は通常のUTC時計を前提にし、時計の大きな前進／巻戻しへの安全性は未証明。通常CLIを開く前にrootの一意設定、時計・rate・回復方針をレビューする。
- fsync/renameは電源断時の全directory transactionやWindows power-loss耐性を証明しない。OS/filesystem I/Oそのものの無期限stallを中断できる保証もない。unknown claim／leaseは手動確認まで保持する。
- 実TLS、実MusicBrainz互換性、実盤TOCとの結合、既存実音声でのhash確認、tag/artworkは未検証。次の実照会で送る情報は既存固定GETのDisc ID／必要なrelease MBID等だけで、音声・音声hash／CRC・私有path／ログは送らない。入口・送信範囲・保全／停止をDotがレビューするまで実行しない。

このdraft PR更新で停止する。本人のCD差替えや端末操作は不要。Phase 4、SMB/Navidrome公開、排出、常駐、恒久設定、Full access、main直接書込み、マージは行わない。
