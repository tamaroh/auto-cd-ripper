# Phase 2：外部照合の着手前確認と停止理由

これは8c4b372時点の停止理由。その後[AR v2の最小実装](PHASE2-AR-V2-OFFLINE.md)と、承認済みの[既存FLACへのオフライン接続](PHASE2-OFFLINE-FLAC-RESULTS.md)を追加した。既存ARCUEの実行制限は維持し、実DB通信・再rip・総合matchedへの変更はしていない。

本人が選択したPhase 2のローカル区切りにより、この外部照合ブロッカーは[明示的な後続バックログ](PHASE2-CLOSEOUT.md)へ延期した。ローカル受入を未合格にはしないが、外部照合が通ったことにも変えない。

2026-12-29、e7c56d7のレビュー後。次sliceの依頼は、既存の同じ許可済みCD由来11曲を読み取り専用で検証し、AR v2／CTDBの照合・confidence・検証offsetを別記すること。同時に、修復データの取得、修復・変換・再構成・pad・タグ書換は禁止され、実行コマンドで保証できなければ停止する条件が付いている。

**公式CUETools.ARCUE 2.2.6の既存コマンドでは、この条件を保証できないため実照会前に停止した。** 外部アダプターは未実装、今回のAR/CTDB照会は0回。CLIの外部判定は引き続きnot-run／review-required。ソース確認のためのGitHubアクセスをDB照会の実測とは扱わない。

## 確認できた2つの経路

### CTDBの検証から修復用データ取得へ進む

[ARCUE Program.cs](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.ARCUE/Program.cs)はVerify／NoAudio、ARタグ・ARログ書込み無効、metadata検索なしの設定でCUESheet.Goを実行する。しかし、この設定はCTDB parity取得の禁止を意味しない。CLIで受け付ける引数は入力・offset・verboseのみで、CTDBを無効化する引数やparity取得を禁止する引数は見当たらない。

[CUESheet.Go](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.Processor/CUESheet.cs#L2764-L2767)は通常の検証後もCTDB.DoVerifyを呼ぶ。[DoVerify](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.CTDB/CUEToolsDB.cs#L436-L477)は、候補に差分がありparity参照先がある場合、FetchDBとVerifyParityへ進む。[FetchDB](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.CTDB/CUEToolsDB.cs#L200-L240)はDB応答のparity URLから範囲付きHTTP GETを行う。今回の許可は照合用の最小情報だけで、repairデータ取得は禁止されているため、この経路を持つコマンドは起動しない。

前回の全曲一致、exit 0、元ファイルhash不変は、今回の通信でこの分岐に入らない保証にならない。DBに複数候補や不一致候補が含まれる可能性を、既知の一致だけで除外しない。NoAudioもネットワークの取得対象を制限する機能ではない。

### offset指定が検証ストリームに仮想無音を加える

ARCUEのoffset引数はCUESheet.WriteOffsetへ渡る。[VerifyAudio](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.Processor/CUESheet.cs#L3727-L3739)もApplyWriteOffsetを呼び、[ApplyWriteOffset](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.Processor/CUESheet.cs#L3477-L3518)は正offsetの場合、先頭の指定framesを飛ばし、同数のPath=nullの仮想sourceを末尾へ追加する。[GetAudioSource](https://github.com/gchudov/cuetools.net/blob/v2.2.6/CUETools.Processor/CUESheet.cs#L4157-L4165)はこれをNULL decoderとして読む。

これは元FLACへの補填・保存ではなく検証中の仮想paddingであり、前回の元ファイル不変という観測とは矛盾しない。しかし、今回のpad禁止下で `--offset 6` を無条件に採用しない。SPEC方針Aの「保存offset 0と検証offsetを別記」「盤端実読未証明」を変更してよいという承認にも読み替えない。offset 0へ変更しても、上のCTDB取得分岐は残る。

## 実施したこと／していないこと

- Phase 1と同じv2.2.6の公開ソースで呼出し経路を追跡した。配布CLIの新規起動・音声の新規デコード・DB照会・修復データ取得は行っていない。
- 今回の作業後、既存の新規11曲を読み取り専用でSHA-256再確認し、e7c56d7時点のintegration-audit.jsonと全曲一致。既存23音声ファイルもbaselineと一致。実音声・私有盤ID・生ログ・バイナリはGitへ追加しない。
- アダプターの仮実装や、ログ中の一致文字列だけをmatchedへ変える処理は追加しない。61テストはe7c56d7時点の合格結果であり、今回外部アダプターがテスト済みという意味ではない。今回の差分は文書だけなので再実行していない。
- 再rip・実媒体操作・排出・権限追加・恒久変更・マージなし。既存結果・保全要件は維持する。

## 次に必要な設計判断

既存ARCUE CLIの起動は見送る。次案は、公式ライブラリの検証専用APIを使う小さなhelperで、PCM読取り／offset別チェックサム計算とネットワーク照会を分離すること。ただし、これはまだ利用可能と証明した代替ではない。DoVerify／FetchDB／Submit／WriteOffsetの経路に入らず、未提供サンプルの補完を行わずに必要な照合が可能か、API境界を先にレビューする必要がある。offset付き照合に必要な実在サンプルと盤端の扱いも明示する。

通信を行う将来案では、許可された照合先・照合エンドポイントだけに限定し、redirect／応答内URL／repair URLへ追従しない構造とする。応答サイズ・期限・TOC・曲順・全曲チェックサム・confidence・offsetを検証し、no-match／一部一致／曖昧／異常／中止を成功にしない。まず架空応答によるテストと検証APIの根拠をレビューに出し、保証が揃うまで実照会しない。

この時点では媒体差替えや端末操作を求めず、ブロッカーと次案をDotへ報告して停止した。後の数値実装・既存FLAC接続・本人によるローカル受入は上記の別記録を参照する。保全や公開条件の緩和、Phase 3の承認へは読み替えない。
