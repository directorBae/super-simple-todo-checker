#!/bin/bash
# 백업(backup.sh 결과)을 checker DB 컨테이너에 복원하고 행 수를 원본과 대조한다.
# 사용: ./restore.sh <db 컨테이너 이름> <백업 폴더> [--with-cron]
#   --with-cron: 예약 작업(pg_cron)까지 등록. 운영 전환 때만 쓴다(등록 즉시 functions_url로 호출이 나간다).
set -euo pipefail
C="$1"; B="$(cd "$2" && pwd)"; CRON="${3:-}"
P() { docker exec -i "$C" psql -X -U supabase_admin -d postgres "$@"; }
[ "$(P -At -c "select count(*) from information_schema.tables where table_schema='public'")" = 0 ] || { echo "public 스키마가 비어 있지 않아요. 빈 DB에만 복원합니다."; exit 1; }

echo "[1/5] 확장 준비, 이미지 기본 auth 스키마 비우기"
P -v ON_ERROR_STOP=1 -q <<'SQL'
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
drop schema auth cascade;
SQL

echo "[2/5] 복원 (public, auth)"
docker cp -q "$B/db.dump" "$C:/tmp/db.dump"
docker exec "$C" bash -c "pg_restore -l /tmp/db.dump | grep -v -E '^[0-9]+; [0-9]+ [0-9]+ [A-Z ]+ (- )?storage( |$)|^[0-9]+; [0-9]+ [0-9]+ [A-Z ]+ storage ' > /tmp/db.list"
docker exec "$C" pg_restore -U supabase_admin -d postgres --no-comments -L /tmp/db.list /tmp/db.dump > "$B/restore.log" 2>&1 || true
docker exec "$C" rm -f /tmp/db.dump /tmp/db.list
echo "  pg_restore 오류: $(grep -c '^pg_restore: error' "$B/restore.log" || true)건 (자세히: $B/restore.log)"

echo "[3/5] 로그인 서버용 권한, API 스키마 새로고침"
P -v ON_ERROR_STOP=1 -q <<'SQL'
alter role supabase_auth_admin set search_path = auth;
grant usage on schema auth to anon, authenticated, service_role;
notify pgrst, 'reload schema';
analyze;
SQL

echo "[4/5] 행 수 대조"
P -At -F $'\t' -c "select table_schema||'.'||table_name, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint from information_schema.tables where table_schema in ('public','auth') and table_type='BASE TABLE' order by 1" > "$B/restored-counts.tsv"
if diff <(grep -v '^storage\.' "$B/row-counts.tsv") "$B/restored-counts.tsv" > "$B/count-diff.txt"; then echo "  일치: $(wc -l < "$B/restored-counts.tsv")개 테이블"; else echo "  불일치:"; cat "$B/count-diff.txt"; fi

echo "[5/5] 예약 작업"
if [ "$CRON" = "--with-cron" ]; then P -v ON_ERROR_STOP=1 -q -f - < "$B/cron-jobs.sql" >/dev/null; P -At -c "select jobname||' '||schedule from cron.job"; else echo "  건너뜀 (--with-cron 없음)"; fi
