#!/bin/bash
# backup.sh          dump the database, prove the dump restores, upload it, prune old copies (the daily job)
# backup.sh list     list the stored copies
# backup.sh get NAME write one stored copy to standard output
# Any problem ends with a non-zero exit code and nothing old is deleted.
set -Eeuo pipefail   # -E: the FAILED line below is also written when a helper function fails
: "${S3_ENDPOINT:?}" "${S3_BUCKET:?}" "${S3_ACCESS_KEY_ID:?}" "${S3_SECRET_ACCESS_KEY:?}"
KEEP_DAYS="${KEEP_DAYS:-30}"       # every daily copy is kept this long
KEEP_MONTHS="${KEEP_MONTHS:-12}"   # the first copy of each month is kept this long
KEEP_MIN=7                         # never go below this many copies, whatever their age

export RCLONE_CONFIG=/tmp/none.conf RCLONE_CONFIG_B_TYPE=s3 RCLONE_CONFIG_B_PROVIDER=Other RCLONE_CONFIG_B_NO_CHECK_BUCKET=true RCLONE_CONFIG_B_FORCE_PATH_STYLE=false \
  RCLONE_CONFIG_B_ENDPOINT="$S3_ENDPOINT" RCLONE_CONFIG_B_REGION="${S3_REGION:-auto}" \
  RCLONE_CONFIG_B_ACCESS_KEY_ID="$S3_ACCESS_KEY_ID" RCLONE_CONFIG_B_SECRET_ACCESS_KEY="$S3_SECRET_ACCESS_KEY"
STORE="${BACKUP_STORE:-B:$S3_BUCKET/db}"   # BACKUP_STORE: a local folder, for tests only
rc() { rclone --log-level ERROR --retries 3 --contimeout 15s --timeout 60s "$@"; }
say() { echo "[backup] $*"; }
trap 'say "FAILED at line $LINENO: no old copy was deleted"' ERR

case "${1:-run}" in
  list) rc lsl "$STORE" | sort -k4; exit ;;
  get) rc cat "$STORE/${2:?file name}"; exit ;;
  run) ;;
  *) echo "unknown command $1" >&2; exit 2 ;;
esac

: "${DATABASE_URL:?}"
work=$(mktemp -d); name="cowabunga-$(date -u +%Y%m%dT%H%M%SZ).dump"; file="$work/$name"
src() { PGCONNECT_TIMEOUT=20 PGOPTIONS='-c default_transaction_read_only=on' "$@"; }
counts="select 'orders ' || count(*) from orders union all select 'order_items ' || count(*) from order_items union all select 'menu_items ' || count(*) from menu_items union all select 'users ' || count(*) from users order by 1"
tables="select count(*) from pg_tables where schemaname = 'public'"

before=$(src psql "$DATABASE_URL" -XAt -v ON_ERROR_STOP=1 -c "$counts")
want_tables=$(src psql "$DATABASE_URL" -XAt -v ON_ERROR_STOP=1 -c "$tables")
src pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges --schema=public --file="$file"
say "dump $name: $(stat -c %s "$file") bytes"

# Restore test: a backup that cannot be restored is not a backup.
initdb -D "$work/pg" -A trust -U postgres >/dev/null
pg_ctl -D "$work/pg" -o "-c listen_addresses='' -k $work -c fsync=off" -l "$work/pg.log" -w start >/dev/null
local_sql() { psql -h "$work" -U postgres -XAt -v ON_ERROR_STOP=1 "$@"; }
pg_restore -l "$file" | grep -v ' SCHEMA - public ' > "$work/list"
pg_restore --exit-on-error --single-transaction --no-owner --no-privileges -L "$work/list" -h "$work" -U postgres -d postgres "$file"
got=$(local_sql -c "$counts"); got_tables=$(local_sql -c "$tables")
pg_ctl -D "$work/pg" -m immediate stop >/dev/null
[ "$got_tables" = "$want_tables" ] || { say "FAILED: $got_tables tables restored, $want_tables expected"; exit 1; }
# Rows may be added while the dump runs, never removed (orders are never deleted), so "at least as many" is right.
while read -r t n; do
  m=$(awk -v t="$t" '$1==t{print $2}' <<<"$got")
  [ "${m:-0}" -ge "$n" ] || { say "FAILED: $t has ${m:-0} rows after the restore, $n expected"; exit 1; }
done <<<"$before"
say "restore test ok: $got_tables tables, $(tr '\n' ',' <<<"$got" | sed 's/,$//; s/,/, /g')"

rc copyto "$file" "$STORE/$name"
[ "$(rc cat "$STORE/$name" | sha256sum | cut -d' ' -f1)" = "$(sha256sum < "$file" | cut -d' ' -f1)" ] || { say "FAILED: the stored copy differs from the dump"; exit 1; }
say "uploaded and read back: identical"

# Prune. Names sort by date; only names this job writes are ever considered.
mapfile -t all < <(rc lsf "$STORE" | grep -E '^cowabunga-[0-9]{8}T[0-9]{6}Z\.dump$' | sort)
day_limit=$(date -u -d "-$KEEP_DAYS days" +%Y%m%d); month_limit=$(date -u -d "-$KEEP_MONTHS months" +%Y%m%d)
left=${#all[@]}; seen_month=""; removed=0
for f in "${all[@]}"; do
  d=${f:10:8}; first=no
  [ "${d:0:6}" = "$seen_month" ] || { first=yes; seen_month=${d:0:6}; }
  [[ "$d" < "$day_limit" ]] || continue
  if [ "$first" = yes ] && ! [[ "$d" < "$month_limit" ]]; then continue; fi
  [ "$left" -gt "$KEEP_MIN" ] || break
  rc deletefile "$STORE/$f"; left=$((left - 1)); removed=$((removed + 1))
done
rm -rf "$work"

# A small note for the dashboard ("Last backup ..."), only after a good run. It goes into another bucket, so the web service
# needs no key to the backups. If it cannot be written the backup itself is still good: the dashboard will say "overdue".
if [ -n "${STATUS_S3_BUCKET:-}" ]; then
  export RCLONE_CONFIG_S_TYPE=s3 RCLONE_CONFIG_S_PROVIDER=Other RCLONE_CONFIG_S_NO_CHECK_BUCKET=true RCLONE_CONFIG_S_FORCE_PATH_STYLE=false \
    RCLONE_CONFIG_S_ENDPOINT="$STATUS_S3_ENDPOINT" RCLONE_CONFIG_S_REGION="${STATUS_S3_REGION:-auto}" \
    RCLONE_CONFIG_S_ACCESS_KEY_ID="$STATUS_S3_ACCESS_KEY_ID" RCLONE_CONFIG_S_SECRET_ACCESS_KEY="$STATUS_S3_SECRET_ACCESS_KEY"
  orders=$(awk '$1=="orders"{print $2}' <<<"$got")
  printf '{"finishedAt":"%s","copies":%d,"orders":%d}' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$left" "$orders" > /tmp/status.json
  # At most a minute: a storage problem here must not keep a finished backup job hanging.
  if timeout 60 rclone --log-level ERROR --retries 2 --low-level-retries 2 --contimeout 10s --timeout 20s copyto /tmp/status.json "S:$STATUS_S3_BUCKET/${STATUS_KEY:-status/backup.json}"; then say "dashboard note written"; else say "WARNING: the dashboard note could not be written"; fi
fi
say "DONE: $left copies stored, $removed old ones removed"
