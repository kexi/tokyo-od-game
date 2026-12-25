#!/usr/bin/env bash
# macOS が残したクラッシュの記録（.ips）から、落ちた理由と落ちたスレッドの呼び出し元を 1 行ずつ出す。
# 使い方: bin/print-crash-reports.sh [フォルダ]。CI のテストが落ちた後に使う。
# 関数名の後の +0x… は関数の中の位置、image+0x… は実行ファイルの中の位置。CI のビルドは行番号を持たないので、
# 同じ関数の中のどこで落ちたかを探す手がかりとして、行番号があってもなくても出す。
set -euo pipefail

folder=${1:-$HOME/Library/Logs/DiagnosticReports}

# 記録は OS が別のプロセスで書くので、テストが終わった直後にはまだ無いことがある。
for _ in $(seq 1 15); do
  reports=$(find "$folder" -maxdepth 1 -name '*.ips' -mmin -60 2>/dev/null || true)
  [ -n "$reports" ] && break
  sleep 2
done

if [ -z "$reports" ]; then
  echo "クラッシュの記録は無い（$folder）"
  exit 0
fi

while IFS= read -r report; do
  echo "== $(basename "$report")"
  # 1 行目は見出しの JSON、2 行目から本体。
  tail -n +2 "$report" | jq -r '
    def hex: if . < 16 then "0123456789abcdef"[.:. + 1] else (. / 16 | floor | hex) + (. % 16 | hex) end;
    "\(.procName // "?"): \(.exception.type // "?") \(.exception.signal // "") \(.exception.subtype // "")",
    ((.asi // {}) | .[]? | .[]? | "  \(.)"),
    (.usedImages as $images | .faultingThread as $n | .threads[$n // 0] as $thread | select($thread != null) |
      "thread \($n // 0) \($thread.name // $thread.queue // "")",
      (($thread.frames // [])[:80][] |
        "  \(if .imageIndex then $images[.imageIndex].name // "?" else "?" end)  \(.symbol // "?") +0x\(.symbolLocation // 0 | hex)  image+0x\(.imageOffset // 0 | hex)\(if .sourceFile then "  \(.sourceFile):\(.sourceLine)" else "" end)"))
  ' || echo "読めない記録: $report"
done <<<"$reports"
