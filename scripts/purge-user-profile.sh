#!/usr/bin/env bash

set -euo pipefail

print_help() {
  cat <<'EOF'
用法：npm run profile:purge -- [选项]
      或：bash scripts/purge-user-profile.sh [选项]

彻底删除 SQLite 中的用户画像数据，包括：
  - 用户画像及版本状态（user_profiles）
  - 当前和已软删除的画像条目（memory_items）
  - 画像变更记录（memory_operations）
  - 实时抽取运行记录（memory_extraction_runs）
  - 定时归纳运行记录（memory_summarization_runs）

默认只预览待删除记录数，不修改数据库。

选项：
  --apply                 实际执行删除；不传时只预览
  --db <路径>             SQLite 文件，默认 storage/app.db
  --user <用户 ID>        删除指定用户，默认 default
  --all-users             删除所有用户的全部画像数据
  --help                  显示帮助

示例：
  npm run profile:purge
  npm run profile:purge -- --apply
  bash scripts/purge-user-profile.sh --db /data/app.db --user default --apply

执行前必须停止应用服务，防止清理过程中或清理后立即重新生成画像数据。
脚本不会删除聊天会话、聊天消息、笔记、评测数据或外部数据库备份。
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

apply=false
db_path='storage/app.db'
user_id='default'
all_users=false
user_option_seen=false

while (($# > 0)); do
  case "$1" in
    --apply)
      apply=true
      shift
      ;;
    --db)
      require_value "$1" "${2-}"
      db_path=$2
      shift 2
      ;;
    --user)
      require_value "$1" "${2-}"
      user_id=$2
      user_option_seen=true
      shift 2
      ;;
    --all-users)
      all_users=true
      shift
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

[[ "$all_users" != true || "$user_option_seen" != true ]] || \
  fail '--all-users 与 --user 不能同时使用'

for command in sqlite3 realpath od tr sort; do
  command -v "$command" >/dev/null 2>&1 || fail "缺少命令：$command"
done
[[ -f "$db_path" ]] || fail "数据库文件不存在：$db_path"

db_path=$(realpath "$db_path")

required_tables=(
  user_profiles
  memory_items
  memory_operations
  memory_extraction_runs
  memory_summarization_runs
)

for table in "${required_tables[@]}"; do
  exists=$(sqlite3 -batch -noheader "$db_path" \
    "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = '$table';")
  [[ "$exists" == 1 ]] || fail "数据库缺少画像表：$table"
done

if [[ "$all_users" == true ]]; then
  target_label='全部用户'
  where_clause='1 = 1'
else
  user_hex=$(printf '%s' "$user_id" | od -An -tx1 | tr -d '[:space:]')
  [[ -n "$user_hex" ]] || fail '--user 不能为空'
  target_label="用户 $user_id"
  where_clause="user_id = CAST(X'$user_hex' AS TEXT)"
fi

count_rows() {
  sqlite3 -batch -noheader -separator $'\t' "$db_path" <<SQL
SELECT 'user_profiles', COUNT(*) FROM user_profiles WHERE $where_clause;
SELECT 'memory_items', COUNT(*) FROM memory_items WHERE $where_clause;
SELECT 'memory_operations', COUNT(*) FROM memory_operations WHERE $where_clause;
SELECT 'memory_extraction_runs', COUNT(*) FROM memory_extraction_runs WHERE $where_clause;
SELECT 'memory_summarization_runs', COUNT(*) FROM memory_summarization_runs WHERE $where_clause;
SQL
}

print_counts() {
  local title=$1
  local rows=$2
  printf '%s\n' "$title"
  printf '%-28s %s\n' TABLE ROWS
  while IFS=$'\t' read -r table count; do
    printf '%-28s %s\n' "$table" "$count"
  done <<<"$rows"
}

before_counts=$(count_rows)
printf 'mode: %s\n' "$([[ "$apply" == true ]] && printf APPLY || printf DRY-RUN)"
printf 'dbPath: %s\n' "$db_path"
printf 'target: %s\n\n' "$target_label"
print_counts '待删除记录：' "$before_counts"

if [[ "$apply" != true ]]; then
  printf '\n当前仅预览，确认数据库路径和记录数后添加 --apply 执行。\n'
  exit 0
fi

# 运行中的服务可能在脚本完成后立即重新创建默认画像。可用时先做显式检查；
# SQLite 的独占事务和 busy_timeout 仍会作为跨平台的最终并发保护。
if command -v lsof >/dev/null 2>&1; then
  open_handles=$(lsof -t -- "$db_path" "${db_path}-wal" "${db_path}-shm" 2>/dev/null | sort -u || true)
  if [[ -n "$open_handles" ]]; then
    open_handles_display=$(printf '%s' "$open_handles" | tr '\n' ' ')
    fail "数据库仍被进程占用（PID: $open_handles_display），请先停止应用服务"
  fi
else
  printf '警告：系统没有 lsof，无法预检查运行中的服务；将依赖 SQLite 独占锁。\n' >&2
fi

sqlite3 -batch "$db_path" <<SQL
.bail on
.timeout 5000
.output /dev/null
PRAGMA foreign_keys = ON;
PRAGMA secure_delete = ON;
PRAGMA wal_checkpoint(TRUNCATE);
PRAGMA locking_mode = EXCLUSIVE;
.output stdout
BEGIN EXCLUSIVE;
DELETE FROM memory_operations WHERE $where_clause;
DELETE FROM memory_extraction_runs WHERE $where_clause;
DELETE FROM memory_summarization_runs WHERE $where_clause;
DELETE FROM memory_items WHERE $where_clause;
DELETE FROM user_profiles WHERE $where_clause;
COMMIT;
CREATE TEMP TABLE purge_assertion (remaining INTEGER CHECK (remaining = 0));
INSERT INTO purge_assertion
SELECT
  (SELECT COUNT(*) FROM user_profiles WHERE $where_clause) +
  (SELECT COUNT(*) FROM memory_items WHERE $where_clause) +
  (SELECT COUNT(*) FROM memory_operations WHERE $where_clause) +
  (SELECT COUNT(*) FROM memory_extraction_runs WHERE $where_clause) +
  (SELECT COUNT(*) FROM memory_summarization_runs WHERE $where_clause);
DROP TABLE purge_assertion;
.output /dev/null
VACUUM;
PRAGMA wal_checkpoint(TRUNCATE);
.output stdout
SQL

after_counts=$(count_rows)
printf '\n'
print_counts '删除后记录：' "$after_counts"
printf '\n画像数据已删除，并已执行 secure_delete、WAL 截断和 VACUUM。\n'
