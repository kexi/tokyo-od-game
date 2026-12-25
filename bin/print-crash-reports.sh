#!/usr/bin/env bash
# macOS が残したクラッシュの記録（.ips）から、落ちた理由と落ちたスレッドの呼び出し元を 1 行ずつ出す。
# 使い方: bin/print-crash-reports.sh [フォルダ]。CI のテストが落ちた後に使う。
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
  # 1 行目は見出しの JSON、2 行目から本体。クラッシュ以外の記録（faultingThread が無い）は理由だけ出す。
  tail -n +2 "$report" | jq -r '
    "\(.procName // "?"): \(.exception.type // "?") \(.exception.signal // "") \(.exception.subtype // "")",
    (.usedImages as $images | .faultingThread as $n | select($n != null) |
      "thread \($n) \(.threads[$n].name // .threads[$n].queue // "")",
      (.threads[$n].frames[:40][] |
        "  \($images[.imageIndex].name // "?")  \(.symbol // "+\(.imageOffset)")\(if .sourceFile then "  \(.sourceFile):\(.sourceLine)" else "" end)"))
  ' || echo "読めない記録: $report"
done <<<"$reports"
