# 자체 서버 (DB · 로그인 · 연동 함수)

체커는 Supabase 클라우드 대신 자체 서버에서 돈다. 앱이 쓰는 API 모양은 그대로라서(`/rest/v1`, `/auth/v1`,
`/functions/v1/integrations`) 코드의 설정 이름에는 `SUPABASE_...`가 남아 있지만, 주소와 키는 모두 이 서버의 것이다.

공개 주소: `https://api.checker.baejeongwon.com`

| 경로 | 받는 곳 | 폴더 |
|---|---|---|
| `/rest/v1/` | PostgREST → PostgreSQL 17 | [`selfhost/db`](../selfhost/db) |
| `/auth/v1/` | 로그인 서버(GoTrue) | [`selfhost/db`](../selfhost/db) |
| 그 밖 (`/functions/v1/integrations/...`) | 연동 함수 (Deno) | [`supabase/functions`](../supabase/functions) |

## DB 스택 (`selfhost/db`)

```bash
python3 make-env.py > .env      # DB 비밀번호, JWT 비밀값, 공개 키(ANON_KEY), 서버 키(SERVICE_ROLE_KEY)
docker compose up -d            # db, rest, auth, gateway (게이트웨이만 127.0.0.1:4200 에 열린다)
```

- DB 이미지는 `supabase/postgres`: PostgreSQL 17에 `pg_cron`, `pg_net`과 API용 역할(anon, authenticated, service_role)이 들어 있다.
  예약 작업(푸시 알림 등)과 할 일 변경 트리거가 이 확장으로 연동 함수를 부른다.
- `init/*.sql`과 `gateway.conf`는 컨테이너 안의 다른 사용자가 읽으므로 모두가 읽을 수 있어야 한다(644).
- 다른 DB에서 옮겨 올 때: `source.env`에 원본 접속 정보를 넣고 `./backup.sh`, 그다음
  `./restore.sh <db 컨테이너> <백업 폴더> --with-cron`. 복원 뒤 테이블별 행 수를 원본과 대조한다.
- 메일(SMTP)은 설정하지 않았다: 가입은 바로 확인되고, 비밀번호 재설정 메일은 나가지 않는다.

## 연동 함수 (`supabase/functions`)

```bash
cp .env.example .env            # SUPABASE_ANON_KEY, SB_SECRET_KEY 는 selfhost/db/.env 의 ANON_KEY, SERVICE_ROLE_KEY
docker compose up -d --build
sudo ./setup-nginx.sh           # 처음 한 번: Nginx 사이트와 인증서
```

같은 도커 네트워크(`checker-db`)로 DB 게이트웨이에 붙는다(`SUPABASE_URL=http://checker-db-gateway:8000`).
바깥에서 보이는 자기 주소는 `FUNCTIONS_URL`이다.

## 앱이 쓰는 값

공개 주소와 공개 키는 `desktop/supabase.public.json`, `mobile/supabase.public.json`, `site/oauth/authorize.html`에 있다.
키를 다시 만들면(`make-env.py`) 이 세 곳과 연동 함수의 `.env`를 함께 바꾸고 앱을 다시 빌드한다.
