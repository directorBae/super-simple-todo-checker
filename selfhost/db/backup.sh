#!/bin/bash
# Supabase(checker) DB를 이 서버로 백업한다. 접속 정보는 같은 폴더의 source.env (값은 따옴표 없이 그대로).
# 원본에는 읽기만 한다. 결과: backup/<시각>/
set -euo pipefail
cd "$(dirname "$0")"
umask 077
IMG=postgres:17
OUT="backup/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$OUT"
grep -q '^PGPASSWORD=.\+' source.env || { echo "source.env의 PGPASSWORD가 비어 있어요."; exit 1; }
grep -q 'REGION' source.env && { echo "source.env의 PGHOST에 리전을 넣어 주세요."; exit 1; }
pg() { docker run --rm -i --env-file source.env -u "$(id -u):$(id -g)" -v "$PWD/$OUT:/out" "$IMG" "$@"; }

echo "[1/5] 접속 확인"
pg psql -X -At -c "select version()" | tee "$OUT/server-version.txt"
echo "[2/5] 역할"
pg pg_dumpall --roles-only --no-role-passwords -f /out/roles.sql
echo "[3/5] 데이터 (public, auth, storage)"
pg pg_dump -Fc -n public -n auth -n storage -f /out/db.dump
echo "[4/5] 전체 스키마 정의 (참고용)"
pg pg_dump --schema-only -N pgsodium -N vault -f /out/schema-all.sql || echo "  (일부 스키마 권한 문제로 건너뜀, db.dump에는 영향 없음)"
echo "[5/5] 검증용 행 수"
pg psql -X -At -F $'\t' -c "select table_schema||'.'||table_name, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint from information_schema.tables where table_schema in ('public','auth','storage') and table_type='BASE TABLE' order by 1" > "$OUT/row-counts.tsv"
pg psql -X -At -c "select extname||' '||extversion from pg_extension order by 1" > "$OUT/extensions.txt"
pg psql -X -At -c "select format('select cron.schedule(%L, %L, %L);', jobname, schedule, command) from cron.job where active order by jobid" > "$OUT/cron-jobs.sql"
( cd "$OUT" && sha256sum * > SHA256SUMS )
ls -lh "$OUT"; echo "완료: $PWD/$OUT"
