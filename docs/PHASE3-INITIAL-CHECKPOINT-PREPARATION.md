# Phase 3：通常再起動前のcheckpoint準備

**別のoffline案：** [現在inventory観測checkpoint](PHASE3-OBSERVATION-CHECKPOINT.md)。ここで説明する旧trial所属bootの厳格証明は変更せず、別kindで現在観測と後日の完全Restartを対照する。実操作はまだ求めず、実データの読取り結果を追記しない。

後続reviewの現判断は[rate/復旧判断](PHASE3-RATE-RECOVERY-DECISION.md)。旧HTTP/Retry-After不明が残るため、今このcheckpoint承認や再起動を本人へ依頼しない。以下は準備履歴であり、実操作の承認ではない。

b9cb5cbレビュー後、初回採取までを最小の独立sliceで接続。**実環境への問い合わせ・書込みはまだ一切行っていない。** fake bootと新規合成11曲silence/架空の過去検証記録だけを使用。通常CLIは封印、checkpointも非実行。本人への承認質問・再起動依頼はこのレビュー後にちゃこが調整する。

## 確認した実schema

[bcac8f3 source](https://github.com/tamaroh/auto-cd-ripper/tree/bcac8f3c631f8e470932363bf3a445b0a47d5000/src/metadata)と[d294870 source](https://github.com/tamaroh/auto-cd-ripper/tree/d29487023f5f1fec30fb1c5089fe6469c2ae3158/src/metadata)のauthorized/command/input/private-store/prepareの5fileは、public Git treeのblob一致を確認。加えてworkspaceに保存されたreview済みone-shot helper **source** のwrite文を確認した。private実record・pointer・payloadは読んでいない。

| role / 実record | schemaと結合 |
|---|---|
| controller / trial-controller.json | version, reviewedHead, scope, sessionSHA256, maxGetsのみ。trialId/JSON内時刻は存在しない |
| ended / trial-native-process.json | code/signal/termination/stdout/stderr/error/pid/processState/drainComplete/safeToReleaseLockのProcessResult。今回対象は通常終了code 1/stdio回収済みのfailed-once分岐 |
| session/context | version 1、固定root、scope/maxGets/旧approval、requestSHA256/contextSHA256、sourceJob/validationJobの一致 |
| approval / review-release.json | sessionSHA256、reviewed=true、maxGets=2と固定scope |
| once / run-once.json | 同じsession pin/scope/maxGets。削除・再利用なし |
| claim / claims/動的名.json | input.ts通り、source path小文字＋sourceNames順manifest pinのJSONをdigestした名前。値はjobDirectoryのみ |
| lease/rate | control/musicbrainz.leaseはtoken/pid、control/rate.jsonは有限notBefore。PIDは親ProcessResultと照合 |
| source role / trial-preflight.json | sourceBeforeの全snapshot。架空のsource.jsonへ置換しない。bindInputで同じ11曲/manifest/TOCと現在hashをread-only確認 |
| request role / requests/metadata-…/request.json | version/toc/sourceJob/validationJob/sourceManifests/validationManifests。外部session/request pinから固定し、prepared/verified-input/invocation/root-policyも照合 |
| jobs/metadata-… | request、before/after、intent-1、未応答response-1、unavailable candidate/result、root-policy、recovery-requiredの実v1分岐。completed/observation/failure等が混ざる未知分岐は自動採用しない |
| summary / trial-summary-private.json | helperのfinished/source不変/parent closed/exit 1/wire unknown上限1/recovery保持という構造のみ。timeout原因は確定しない |

実controller/endedに時刻がないため、pin付きinventoryのfile stat mtimeをmsへ切り下げてcontroller/end観測時刻にする。JSONへ時刻や仮trial IDを書き戻さない。旧clockの値を新たにcontinuousへ変更もしない。停止/部分controllerや未知schema、別root/session/source/request、欠落・余分job・claim/rate不整合は止める。

## 初回採取と保存・再読

`windowsInitialBootProbe`はpreviousStartRecordなしで現bootを採取する入口。旧record lookupを行わずprior欄は0で、これ自体は再起動後の証明ではない。runnerは注入必須、今回real PowerShell queryは実行していない。初回/後続scriptのASTをそれぞれparseしてerror 0、実行0。

`legacy-checkpoint.ts`は既存のread-only bindInputと全record scannerを再利用する。外部の固定root/session/request pinとread-only privacy guardを必須にし、実schema import→初回boot→再import→二回目boot→checkpoint追記→再import/再読をfixtureで接続。源11曲のbyte hashを比較するが、decoder/光学drive/DBを使わない。

旧boot開始 **<= controller stat時刻 <= ended stat時刻 <= 旧観測時刻**、同boot identity、CIM/uptime/clock-change/logの整合が必須。初回がFast Startup、log/clock不明、controllerが現boot以前なら保存しない。将来のproveRestartもcheckpoint.clockState unknown/旧Fast Startupを拒否する。checkpointのverifiedは新しい採取区間の証拠であり、historyのwire/HTTP/clock unknownやRetry-After未知を上書きしない。今回対象のHTTP/Retry-Afterはunknownのままで、新しいGETを許可する情報にはならない。

追加するのは固定rootの **boot-checkpoint-v1.json一つ**（wx、最大256KiB）だけ。非実行payload/root/source/request/manifest pinとpayload hash、作成handleのdevice/inode/birth identityを保存しsync/closeして再読。既存file・partialは上書き/削除せず停止する。再読は同じguard/pin/schema/全inventory/source hash/identityで照合し、byteが同一でもfile置換なら拒否。scannerは再読時だけこの固定checkpoint一つを循環pin対象から除外し、journal書込APIには変更しない。

全体はAbortSignalで120秒、boot queryは各5秒・最大2回。OS I/O stallの強制停止や電源断耐久、悪意あるowner/adminの全記録再偽造は保証しない。返却recordはprivate専用でconsoleへ出してはいけない。公開するのはboolean/件数/欠落種類だけ。既存source・lease/once/claim・journalへ書かない。

## 次に求める一度の承認文面案（まだ送らない）

> 通常再起動前のcheckpoint準備だけを許可しますか？ 対象は既に承認済みの同じ専用private rootと、session/request pinで固定された同じ11曲のsource/validationだけです。最大120秒で、root/fileのACL・owner・NTFS・非reparse、既存record inventory/pin、元11 FLACと既存manifestのread-only hash（decodeなし）、現bootの必要フィールドだけ（各5秒・最大2回）を確認します。すべて合格した場合だけ、そのrootに新規boot-checkpoint-v1.json一つを排他追記・sync・再読します。既存/部分checkpointや未知schema/clock等なら保全して停止し、自動再実行はしません。出力はboolean/件数/欠落種類のみで、private path・ID・hash・payload/logは外部へ出しません。旧record/journal/lease/once/claimの変更・削除、音声decode/書換、再起動/kill/設定変更、GET/新規試行、タグ/art/公開は行いません。これはcheckpointだけの承認で、実照会の承認とは別です。

| 区別 | 限定対象 |
|---|---|
| read-only | 固定rootの関連record/ACL/inventory/pins、元の11曲とsource/validationの既存manifest・snapshot、初回bootの時刻/record ID/BootType/uptime/log/clock-change有無だけ。event message/host名/秘密情報は出さない |
| 新規append | 同じrootのcheckpoint一fileのみ。部分fileは保持、旧recordやrecovery-v1は更新しない |
| output/期限 | 非識別summaryのみ、120秒・boot各5秒最大2、拒否/不明/期限時は停止。実行source/runtimeと絶対path/期待pinはprivate設定でreview固定 |
| 別承認 | 次の通常再起動タイミング、その後のprobe/復旧start、特に新trial IDへの実GET承認はここに含めない |

この案のreview後、既存read-only root/file probeを使うguardとprivate固定設定を短い実行wrapperへ注入し、限定コマンドをreviewしてから本人へ一度だけ確認する。通常CLIは開放しない。現在その承認を受けたとは扱わず、実query/appendを実行しない。

## fixture検証・残件

実11曲構造に合わせた新規silence fixtureと架空の過去検証・legacy recordを使用。旧独立検証はtest内のfabricated historyであり、今回実盤や新規decodeを実証したとはしない。source/request/claim formula、既存時刻順序、初回probe、checkpoint保存/再読、未知schema/混在/partial controller、clock/log/Fast Startup、既存checkpoint/byte同一置換を検査。過去データや新IDをでっち上げて書き戻すことはない。

Windows／Node 24.14.1で`npm run check`と`npm test`（build含む）合格、22ファイル537テスト。前回518から19件追加（legacy/checkpoint 16＋旧boot境界3）。対象2ファイル46件の単独実行も合格。初回/後続PowerShellのAST検査2件ともerror 0、native query実行0。CIや実private rootの適格性は主張しない。

実環境のevent schema/guard/権限・全record整合はまだ未検証。特に前sliceのjournal prototypeはcontroller.trialId等の正規化fixtureを前提としており、この実legacy importをそのまま新試行へ渡す接続は今回行わない。post-rebootの後継generation/新once/runtime/承認への結合は別reviewで、旧recordを改造して合わせない。checkpointの存在だけで公開・新試行を許可しない。

実private root/旧証拠/元音声/実metadata/pointer、実boot query/再起動/kill/設定、GET/tag/art/Phase4/公開/常駐は一切なし。品質A/fresh AR・CTDB not-run/review-required/公開不可、通常CLI封印と旧消費済み状態を維持。同じdraft PR #4で停止してreview待ち。
