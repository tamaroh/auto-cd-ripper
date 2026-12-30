# Phase 3：A承認後のprivate準備と一度だけの照会入口

履歴：以下はbcac8f3での準備完了記録。その後の一度だけの試験は[結果](PHASE3-FIRST-LOOKUP-RESULT.md)を参照。現在はrelease/onceを消費しrecovery leaseを保全した状態で、以下の起動計画を再実行しない。

## 承認と今回の境界

本人が2026-12-30 08:48 JSTにAを選択したとDotから連絡：新規ログ専用rootだけのACLを本人／SYSTEM／Administratorsに限定し、昨日の許可済み同一CDのDisc IDと、必要な一意release MBIDだけをMusicBrainzへ最大2 GETする限定試験を承認。3ea8854レビュー後の今回の指示は**実GET直前まで準備して停止**。root・入口・準備の短いレビュー後に、同じAの範囲で起動する。追加の人間承認待ちとはしない。

音声・hash／CRC・path・私有logを送らない。再decode／再rip／タグ／artwork／光学操作、Phase4／公開／排出／常駐／他の恒久設定／Full access／main直接変更／マージは対象外。

## 実際のrootと準備結果（私有値は非公開）

新規の一意なLocalAppData直下pathを選び、未存在・絶対path・非reparse・Fixed NTFSを確認して非recursive作成した。その新規rootだけに保護DACL（親の継承を止め、現在ユーザー／SYSTEM／AdministratorsのFullControlを子dir/fileへ継承）と現在ユーザーownerを設定。親／既存folderのACLやOS設定は変えていない。以前の不合格empty-rootを採用せず、条件も緩めていない。

| 実測 | 結果 |
|---|---|
| 新規rootのFixed NTFS／plain／owner／厳格DACL／継承 | 全合格 |
| 新規子directoryと空fixture fileのowner／DACL | 全合格 |
| 実context／session／request fileのprivate gate | 合格 |
| 既存設定・引継ぎ・manifestから同じ許可済みsource／validationを選択 | 各1件、独立TOC一致、11曲 |
| 現在の11 FLAC hash／file identity／長さ／manifestと保存済み独立検証の照合 | 合格、原本不変、再decodeなし |
| built authorized-prepare CLI | native exit 2、private request/session/検証証拠の生成完了 |
| held-run入口の検査 | held-for-review。HTTP factoryを強制禁止して確認 |
| review-release／run-once marker | いずれも未作成 |
| 実HTTP GET | **0** |

root path・個人SID・実Disc ID・音声hash／CRC・私有logはconsole/GitHubへ出していない。Root/context/session/起動計画はprivate root内、rootを指すlocal pointerは追跡source外に保存した。秘密性をNode mode値だけで推定せず、Windows descriptorをread-onlyで再確認した。file probeでは`userFullInheritance`は、fileへ継承・適用された現在ユーザーFullControlを意味し、file自体にdirectoryの伝播flagを要求しない。

今回のhash確認は過去の全decode／MD5／TOC長検査を現在の同一bytesへ結ぶもの。新しいdecode合格やfresh AR/CTDB一致を主張しない。atime以外のsnapshotと内容が維持されることを確認し、元jobへwriteしていない。新規rootには音声をコピーしていない。

## 実用入口とprivate設定

一般のmetadata／metadata-prepareは引き続き封印。A用入口だけを追加した：

```text
node dist/cli.js metadata-authorized-prepare --settings FILE --settings-sha256 HASH
node dist/cli.js metadata-authorized-run --settings FILE --settings-sha256 HASH
```

FILE／HASHはprivate値なので、実値を例・console・PRへ貼らない。入口はLocalAppData直下の固定形式の新規専用rootにあるcontext.json／session.jsonだけを扱う。root marker、owner/DACL、settings fileのowner/DACL、明示SHA、exact schema、scope、同じroot/source/validationを確認。URL・provider・認証情報等の未知fieldやmaxGets変更を拒否する。環境から別rootを探すfallbackはなく、local設定の同じrootを全processで使う。

prepareは8 manifestと独立TOCから新規requestを作り、検証済みsourceとの結合を再確認。request／invocation／verified-input／prepared receiptを新規private request directoryへ保存し、sessionはwxで一度だけ作る。中止・失敗の準備はfailure markerで無効になり、sessionだけ残ってもrunに使えない。実際にこの入口で準備し、20 input snapshots（request＋8 manifest＋11曲）をprivate evidenceへ残した。

runはsession hashに結び付く**review-release.jsonがなければheld/exit 1**で、HTTP factoryを作らない。これはユーザーのAを取り消したものではなく、今回要求された短いレビューの順序を守るlocal workflow gate。owner／administratorに対する暗号署名の認証境界ではない。

レビュアーの次指示でだけ、private launch planのsession hashとscopeに合うreleaseを新規作成する。現時点では作っていない。runは準備完了receipt・failure無し・source selectionを再確認し、HTTP factory生成前にrun-once.jsonをwxで作成する。以後は再実行不可。0 GETの失敗でも自動resetしない。既存source claim／MusicBrainz lease／response保存／receipt検証も維持し、新rootを作ってbudgetを逃れない。

private launch planは実settings引数と主要runtime codeのhashを持ち、追加のfull planはcompiled JS全体のfile集合／hash manifestにも結ぶ。public docに私有値を転記しない。次回はfull plan・公開PR headとmaterialized buildが一致することを確認してから起動する。Node／OS自体の改変やprivileged actorへの防御を保証するものではない。

## 送信・停止・終了値

最大2回はコード内でも独立に数え、3回目をport前で拒否する。canonical HTTPS GETだけを受け、redirect／proxy fallback／cookies／auth／body／retryは追加しない。最初はexact Disc ID lookup（cdstubs=no、fmt=json）、一意候補のときだけrelease MBID detail（recordings／artist-credits／discids）。TOC近似やcover URL等を追わない。音声／音声hash／CRC／path／log／AR/CTDB／repair／Submitは送信・取得しない。

SIGINTは最初からAbortSignalへ渡し、設定読取り／準備／rate待ち／HTTPSを中止する。同じbridgeをbuilt CLIから使用し、handlerを必ず解除する。deadline理由をcancelへ変更しない。元音声や既存evidenceを消さず、unknown closure・保存失敗ではleaseとonce状態を残す。

- 2：prepared-privateまたはreview-required。metadata resolvedでもrip品質・公開の合格ではない。
- 1：held、失敗、期限、unknown/recovery等。heldは次のレビュー待ちであり、勝手にretryしない。
- 3：安全に確定できるユーザー中止。復旧が必要なら1を優先する。

全体120秒、各request5秒、所有HTTPSのclose確認とbounded evidenceを維持する。実GETのTLS／サービス応答／外部照合結果はまだ未検証。時間不足や不一致なら検査を省略せず停止・保全する。

## テストと次の指示

check/build／16ファイル366テスト合格。350件を維持し16件追加：private file ACL mode、private準備→held（factory未生成）、release後のfake2 GET／once再実行拒否、scope/root/budget/endpoint/approval不整合、settings/release pin・privacy拒否、SIGINT／deadlineとhandler解除、失敗準備session拒否、第三GET拒否、built CLIの秘密値をechoしない入口を検証した。通信はすべてfake、音声fixtureは新規合成非音楽。実rootと実job準備は上表の別実測で、CI合格や実HTTP成功とは扱わない。

**次はDotの短いレビュー後、既存Aに基づくprivate reviewer-release作成と一度だけの最大2 GET起動指示**。rootとrequest準備のブロッカーは解消済み。追加の本人操作や媒体差替えは不要。新たなsource／root／権限／送信範囲を広げる必要が生じた場合だけ停止して確認する。今回はreleaseを作らず同じdraft PRで停止。品質A、fresh AR/CTDB not-run、review-required、公開不可を維持する。
