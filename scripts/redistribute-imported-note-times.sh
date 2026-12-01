#!/usr/bin/env bash

set -euo pipefail

print_help() {
  cat <<'EOF'
用法：npm run notes:redistribute-imported-times -- [选项]
      或：bash scripts/redistribute-imported-note-times.sh [选项]

把 source_type = imported 的笔记重新分配 created_at、published_at 和 updated_at：
  - 保留指定数量的笔记在最近 7 个自然日（含基准日及此前 6 天），
    其中默认 3 篇放在最近 3 个自然日，其余放在第 4～7 个自然日；
  - 其余笔记从第 10 个自然日开始分配，每个自然日最多指定数量，
    第 8、9 个自然日保持空档；
  - created_at、published_at 与 updated_at 设置为同一时间；
  - 同步 note_chunks.metadata_json 中的 publishedAt。
  - 重建 note_versions，使每篇导入笔记只保留一条与重新分配时间一致的
    “新增”记录，不保留重新分配前的编辑历史。

支持两种分配方法：
  - random：按随机种子打乱笔记后分配时间，保持原有行为；
  - ordered：按当前 updated_at 从新到旧迁移，所有笔记的相对顺序保持不变。

选项：
  --apply                 实际写入；不传时只预览
  --purge-deleted-history 同时删除已经不存在的笔记所遗留的全部操作记录
  --db <路径>             SQLite 文件，默认 storage/app.db
  --method <方法>         分配方法：random 或 ordered，默认 random
  --keep-recent <数量>    最近 7 个自然日保留数量，默认 5
  --keep-last-3-days <数量>
                          最近 3 个自然日保留数量，默认 3（不会超过 --keep-recent）
  --per-day <数量>        第 10 个自然日起每天的笔记数，默认 10
  --seed <文本>           random 方法的随机种子，默认使用基准日期 YYYY-MM-DD
  --now <时间>            基准时间，默认当前时间；如 2026-07-13T12:00:00+08:00
  --help                  显示帮助

依赖：bash、sqlite3、sort，以及 sha256sum 或 shasum
EOF
}

fail() {
  printf '错误：%s\n' "$*" >&2
  exit 1
}

require_value() {
  local option=$1
  local value=${2-}
  [[ -n "$value" && "$value" != --* ]] || fail "$option 缺少参数"
}

require_non_negative_integer() {
  local option=$1
  local value=$2
  [[ "$value" =~ ^[0-9]+$ ]] || fail "$option 必须是非负整数"
}

require_positive_integer() {
  local option=$1
  local value=$2
  [[ "$value" =~ ^[1-9][0-9]*$ ]] || fail "$option 必须是正整数"
}

sql_quote() {
  local value=${1//\'/\'\'}
  printf "'%s'" "$value"
}

hash_hex() {
  printf '%s\037%s\037%s' "$seed" "$1" "$2" | hash_digest | awk '{print $1}'
}

random_epoch() {
  local start=$1
  local end=$2
  local label=$3
  local id_hex=$4
  local span=$((end - start))
  local hash value

  ((span > 0)) || span=1
  hash=$(hash_hex "$label" "$id_hex")
  value=$((16#${hash:0:7}))
  printf '%s' $((start + value % span))
}

format_epoch() {
  if [[ "$date_flavor" == gnu ]]; then
    date -d "@$1" '+%Y-%m-%dT%H:%M:%S%:z'
  else
    python3 - "$1" <<'PY'
from datetime import datetime
import sys

print(datetime.fromtimestamp(int(sys.argv[1])).astimezone().isoformat(timespec="seconds"))
PY
  fi
}

parse_epoch() {
  if [[ "$date_flavor" == gnu ]]; then
    date -d "$1" +%s 2>/dev/null
  else
    python3 - "$1" <<'PY'
from datetime import datetime
import re
import sys

value = sys.argv[1].strip()
chinese = re.fullmatch(r"(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?", value)
local = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?", value)
match = chinese or local
if match:
    parts = [int(part) if part is not None else 0 for part in match.groups()]
    parsed = datetime(*parts[:3], *parts[3:]).astimezone()
else:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.astimezone()
print(int(parsed.timestamp()))
PY
  fi
}

start_of_local_day_epoch() {
  local day_offset=${2:-0}
  if [[ "$date_flavor" == gnu ]]; then
    local local_date
    local_date=$(date -d "@$1" +%F)
    date -d "$local_date $day_offset days 00:00:00" +%s
  else
    python3 - "$1" "$day_offset" <<'PY'
from datetime import datetime, timedelta
import sys

value = datetime.fromtimestamp(int(sys.argv[1]))
day_offset = int(sys.argv[2])
start = value.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=day_offset)
print(int(start.timestamp()))
PY
  fi
}

apply=false
purge_deleted_history=false
db_path='storage/app.db'
method='random'
keep_recent=5
keep_last_3_days=3
per_day=10
seed=''
now_input=''

while (($# > 0)); do
  case "$1" in
    --apply)
      apply=true
      shift
      ;;
    --purge-deleted-history)
      purge_deleted_history=true
      shift
      ;;
    --db)
      require_value "$1" "${2-}"
      db_path=$2
      shift 2
      ;;
    --method)
      require_value "$1" "${2-}"
      method=$2
      shift 2
      ;;
    --keep-recent)
      require_value "$1" "${2-}"
      require_non_negative_integer "$1" "$2"
      keep_recent=$2
      shift 2
      ;;
    --keep-last-3-days)
      require_value "$1" "${2-}"
      require_non_negative_integer "$1" "$2"
      keep_last_3_days=$2
      shift 2
      ;;
    --per-day)
      require_value "$1" "${2-}"
      require_positive_integer "$1" "$2"
      per_day=$2
      shift 2
      ;;
    --seed)
      require_value "$1" "${2-}"
      seed=$2
      shift 2
      ;;
    --now)
      require_value "$1" "${2-}"
      now_input=$2
      shift 2
      ;;
    --help|-h)
      print_help
      exit 0
      ;;
    *)
      fail "未知选项：$1"
      ;;
  esac
done

[[ "$method" == random || "$method" == ordered ]] || fail "--method 必须是 random 或 ordered"

for command in sqlite3 date sort awk; do
  command -v "$command" >/dev/null 2>&1 || fail "缺少命令：$command"
done

if command -v sha256sum >/dev/null 2>&1; then
  hash_digest() { sha256sum; }
elif command -v shasum >/dev/null 2>&1; then
  hash_digest() { shasum -a 256; }
else
  fail '缺少命令：sha256sum 或 shasum'
fi

if date --version >/dev/null 2>&1; then
  date_flavor=gnu
else
  command -v python3 >/dev/null 2>&1 || fail '非 GNU date 环境还需要 python3'
  date_flavor=bsd
fi

[[ -f "$db_path" ]] || fail "数据库文件不存在：$db_path"

if [[ -n "$now_input" ]]; then
  now_epoch=$(parse_epoch "$now_input" 2>/dev/null) || fail "--now 不是有效时间：$now_input"
else
  now_epoch=$(date +%s)
fi

now_iso=$(format_epoch "$now_epoch")
[[ -n "$seed" ]] || seed=${now_iso:0:10}
db_path=$(realpath "$db_path")

work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT
notes_file="$work_dir/notes.tsv"
schedule_file="$work_dir/schedule.tsv"
sql_file="$work_dir/apply.sql"

# ID 用十六进制传递，标题中的制表符和换行只为终端显示而替换，避免破坏 TSV。
if [[ "$method" == ordered ]]; then
  sqlite3 -batch -noheader -separator $'\t' "$db_path" \
    "SELECT hex(CAST(id AS BLOB)), replace(replace(CAST(id AS TEXT), char(9), ' '), char(10), ' '), replace(replace(title, char(9), ' '), char(10), ' ') FROM notes WHERE source_type = 'imported' ORDER BY datetime(updated_at) DESC, id DESC;" |
    awk -F '\t' 'BEGIN {OFS="\t"} {printf "%012d\t%s\t%s\t%s\n", NR - 1, $1, $2, $3}' >"$notes_file"
else
  sqlite3 -batch -noheader -separator $'\t' "$db_path" \
    "SELECT hex(CAST(id AS BLOB)), replace(replace(CAST(id AS TEXT), char(9), ' '), char(10), ' '), replace(replace(title, char(9), ' '), char(10), ' ') FROM notes WHERE source_type = 'imported' ORDER BY id;" |
    while IFS=$'\t' read -r id_hex id_display title; do
      printf '%s\t%s\t%s\t%s\n' "$(hash_hex order "$id_hex")" "$id_hex" "$id_display" "$title"
    done |
    sort >"$notes_file"
fi

note_count=$(wc -l <"$notes_file" | tr -d ' ')
((keep_recent < note_count)) && recent_count=$keep_recent || recent_count=$note_count
((keep_last_3_days < recent_count)) && last_3_days_count=$keep_last_3_days || last_3_days_count=$recent_count
days_4_to_7_count=$((recent_count - last_3_days_count))
older_count=$((note_count - recent_count))
# “最近 7 天”按自然日计算并包含基准日：例如基准日为 7 月 13 日，
# recent 的起点是 7 月 7 日 00:00:00。
recent_start=$(start_of_local_day_epoch "$now_epoch" -6)
# “最近 3 天”包含基准日及此前 2 天；[recent_start, last_3_days_start)
# 因而恰好是“3 天外、7 天内”的第 4～7 个自然日。
last_3_days_start=$(start_of_local_day_epoch "$now_epoch" -2)
# 最近 7 个自然日之后留出两个完整自然日，不给第 8、9 个自然日分配笔记。
# 例如基准日为 7 月 16 日，recent 覆盖 7 月 10～16 日，older 从 7 月 7 日开始。
first_older_day=$(start_of_local_day_epoch "$recent_start" -3)

index=0
while IFS=$'\t' read -r _hash id_hex id_display title; do
  if ((index < last_3_days_count)); then
    bucket=last-3-days
    if [[ "$method" == ordered ]]; then
      recent_span=$((now_epoch - last_3_days_start))
      ((recent_span > 0)) || recent_span=1
      recent_step=$((recent_span / (last_3_days_count > 0 ? last_3_days_count : 1)))
      ((recent_step > 0)) || recent_step=1
      published_epoch=$((now_epoch - index * recent_step))
    else
      published_epoch=$(random_epoch "$last_3_days_start" "$((now_epoch + 1))" "last-3-days-time-$index" "$id_hex")
    fi
  elif ((index < recent_count)); then
    bucket=days-4-to-7
    days_4_to_7_index=$((index - last_3_days_count))
    if [[ "$method" == ordered ]]; then
      days_4_to_7_span=$((last_3_days_start - recent_start))
      slot_step=$((days_4_to_7_span / (days_4_to_7_count + 1)))
      ((slot_step > 0)) || slot_step=1
      published_epoch=$((last_3_days_start - (days_4_to_7_index + 1) * slot_step))
    else
      published_epoch=$(random_epoch "$recent_start" "$last_3_days_start" "days-4-to-7-time-$days_4_to_7_index" "$id_hex")
    fi
  else
    bucket=older
    older_index=$((index - recent_count))
    day_offset=$((older_index / per_day))
    day_start=$(start_of_local_day_epoch "$first_older_day" "$((-day_offset))")
    day_end=$(start_of_local_day_epoch "$day_start" 1)
    if [[ "$method" == ordered ]]; then
      position_in_day=$((older_index % per_day))
      day_span=$((day_end - day_start))
      slot_step=$((day_span / (per_day + 1)))
      ((slot_step > 0)) || slot_step=1
      published_epoch=$((day_end - (position_in_day + 1) * slot_step))
    else
      published_epoch=$(random_epoch "$day_start" "$day_end" "older-time-$older_index" "$id_hex")
    fi
  fi
  printf '%s\t%s\t%s\t%s\t%s\n' "$bucket" "$id_hex" "$id_display" "$(format_epoch "$published_epoch")" "$title" >>"$schedule_file"
  index=$((index + 1))
done <"$notes_file"

older_date_count=$(awk -F '\t' '$1 == "older" {print substr($4, 1, 10)}' "$schedule_file" | sort -u | wc -l | tr -d ' ')

printf 'mode: %s\n' "$([[ "$apply" == true ]] && printf APPLY || printf DRY-RUN)"
printf 'method: %s\ndbPath: %s\n' "$method" "$db_path"
if [[ "$method" == random ]]; then
  printf 'seed: %s\n' "$seed"
fi
printf 'now: %s\n' "$now_iso"
printf 'importedNotes: %s\nrecentNotes: %s\nlast3DaysNotes: %s\ndays4To7Notes: %s\nolderNotes: %s\nolderDateCount: %s\n' \
  "$note_count" "$recent_count" "$last_3_days_count" "$days_4_to_7_count" "$older_count" "$older_date_count"
if [[ "$purge_deleted_history" == true ]]; then
  deleted_history_count=$(sqlite3 -batch -noheader "$db_path" "
    SELECT COUNT(*)
    FROM note_versions
    WHERE NOT EXISTS (
      SELECT 1 FROM notes WHERE notes.id = note_versions.note_id
    );
  ")
  printf 'deletedNoteHistoryRows: %s\n' "$deleted_history_count"
fi

printf '\n最近 3 个自然日保留的笔记：\n'
printf '%-36s  %-25s  %s\n' ID PUBLISHED_AT TITLE
awk -F '\t' '$1 == "last-3-days" {printf "%-36s  %-25s  %s\n", $3, $4, $5}' "$schedule_file"

if ((days_4_to_7_count > 0)); then
  printf '\n第 4～7 个自然日保留的笔记：\n'
  printf '%-36s  %-25s  %s\n' ID PUBLISHED_AT TITLE
  awk -F '\t' '$1 == "days-4-to-7" {printf "%-36s  %-25s  %s\n", $3, $4, $5}' "$schedule_file"
fi

if ((older_count > 0)); then
  printf '\n第 10 个自然日起的每日分布：\n'
  printf '%-10s  %s\n' DATE COUNT
  awk -F '\t' '$1 == "older" {count[substr($4, 1, 10)]++} END {for (date in count) print date, count[date]}' "$schedule_file" |
    sort -r |
    awk '{printf "%-10s  %s\n", $1, $2}'
fi

if [[ "$apply" != true ]]; then
  if [[ "$method" == random ]]; then
    printf '\n当前仅预览，确认后添加 --apply 执行。使用相同的 --seed 和 --now 可确保预览与执行结果完全一致。\n'
  else
    printf '\n当前仅预览，确认后添加 --apply 执行。数据库内容不变时，使用相同的 --now 可确保预览与执行结果完全一致。\n'
  fi
  exit 0
fi

invalid_chunk=$(sqlite3 -batch -noheader "$db_path" "
  SELECT note_chunks.id
  FROM note_chunks
  JOIN notes ON notes.id = note_chunks.note_id
  WHERE notes.source_type = 'imported'
    AND CASE WHEN json_valid(note_chunks.metadata_json) THEN json_type(note_chunks.metadata_json) <> 'object' ELSE 1 END
  LIMIT 1;
")
[[ -z "$invalid_chunk" ]] || fail "note_chunks.metadata_json 不是有效 JSON 对象，chunk_id=$invalid_chunk"

printf '.bail on\nBEGIN IMMEDIATE;\n' >"$sql_file"
if [[ "$purge_deleted_history" == true ]]; then
  printf 'DELETE FROM note_versions WHERE NOT EXISTS (SELECT 1 FROM notes WHERE notes.id = note_versions.note_id);\n' >>"$sql_file"
fi
while IFS=$'\t' read -r _bucket id_hex _id_display published_at _title; do
  quoted_time=$(sql_quote "$published_at")
  printf "UPDATE notes SET created_at = %s, published_at = %s, updated_at = %s WHERE hex(CAST(id AS BLOB)) = '%s' AND source_type = 'imported';\n" \
    "$quoted_time" "$quoted_time" "$quoted_time" "$id_hex" >>"$sql_file"
  printf "DELETE FROM note_versions WHERE hex(CAST(note_id AS BLOB)) = '%s';\n" "$id_hex" >>"$sql_file"
  printf "INSERT INTO note_versions (id, note_id, version_number, lifecycle_status, operation, note_type, source_type, source_name, note_status, title, tags, content_markdown, audio_path, audio_length, transcript, published_at, note_created_at, note_updated_at, created_at) SELECT lower(hex(randomblob(16))), id, 1, 'active', 'create', note_type, source_type, source_name, status, title, tags, content_markdown, audio_path, audio_length, transcript, published_at, created_at, updated_at, created_at FROM notes WHERE hex(CAST(id AS BLOB)) = '%s' AND source_type = 'imported';\n" \
    "$id_hex" >>"$sql_file"
  printf "UPDATE note_chunks SET metadata_json = json_set(metadata_json, '$.publishedAt', %s) WHERE hex(CAST(note_id AS BLOB)) = '%s';\n" \
    "$quoted_time" "$id_hex" >>"$sql_file"
done <"$schedule_file"
printf 'COMMIT;\n' >>"$sql_file"

sqlite3 "$db_path" <"$sql_file"
printf '\n已完成写入。\n'
