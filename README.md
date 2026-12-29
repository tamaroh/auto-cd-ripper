# auto-cd-ripper

Dell DW316 を使って音楽 CD を **挿入するだけ** で FLAC として取り込み、MusicBrainz でタグ付けし、Olivia-server 上の Navidrome から聴けるようにするための Windows ネイティブ自動化プロジェクト。

> **状態：設計段階。** 現時点で実装・無人リッピング・音質検証・本番運用は未完了。ソースコードは意図的に未実装。

## 理想の使い方

1. Olivia に接続した Dell DW316 に音楽 CD を挿入する。
2. アプリが挿入を検知し、CD を識別・リッピングする。
3. FLAC にタグとジャケットを埋め込み、安全に Navidrome のライブラリへ転送する。
4. 正常完了した CD は自動排出される。Ampsonic などで再生できる。
5. エラー・候補不一致・重複があれば、データを失わず確認待ちにする。普段の GUI 操作は不要。

## 想定環境

- **Olivia**: Windows ホスト。Dell DW316 USB 接続 DVD/CD ドライブ。
- **Olivia-server**: Olivia 上の Hyper-V / Ubuntu Server。Navidrome は Docker Compose で稼働。
- **保存先**: Olivia-server の `/srv/music`、Windows から SMB でアクセス。
- **プレーヤー**: Navidrome / Ampsonic。
- **検証済み**: PowerShell から DW316 のメディア挿入状態を読み取り、Shell.Application の `Eject` で排出できた（ユーザーの実機確認）。
- **未検証**: 無人リッピングエンジン、正確な Disc ID、AccurateRip 相当の検証、自動タグ付け品質、SMB 書き込み、サービスアカウント実行。

詳細は [設計仕様](docs/SPEC.md)、実装順序は [計画](docs/PLAN.md)、Codex への指示は [AGENTS.md](AGENTS.md) を参照。

## 技術方針

TypeScript / Node.js、PowerShell（Windows ドライブ制御）、Vitest を採用。リッピングそのものは実績ある外部エンジンに委譲する（**エンジン未選定**）。MusicBrainz API と Cover Art Archive を用い、FLAC タグの編集は検証後に実装手段を決める。Windows タスクスケジューラによる無人起動は最終段階で実装する。

## 進め方

最初は **手動起動した CLI で CD 1 枚を FLAC として取り込み、各曲と終了結果を確認する** スパイクから。成功後にメタデータ、転送、状態遷移、自動検知・排出を段階的に追加する。

## 安全上の原則

既存の音楽ファイルを勝手に上書き・削除しない。未完了ファイルを公開先に置かない。処理が失敗したらローカルにデータ・ログを残し、原因を分かる形で報告する。Git に認証情報、実音源、個人環境固有の秘密情報を追加しない。

個人が正当に所有・利用できる音楽 CD のローカル管理を想定。著作権保護技術の回避機能は対象外。
