#!/usr/bin/env python3
"""selfhost/db/.env 를 새 비밀값으로 만든다: DB 비밀번호, JWT 비밀값, 그 비밀값으로 서명한 공개 키(anon)와 서버 키(service_role).
사용: python3 make-env.py > .env   (공개 주소와 데이터 폴더는 만든 뒤 고친다)"""
import secrets, hmac, hashlib, base64, json, time

b64 = lambda x: base64.urlsafe_b64encode(x).rstrip(b'=').decode()
secret = secrets.token_hex(32)

def jwt(role):
    head = b64(json.dumps({'alg': 'HS256', 'typ': 'JWT'}, separators=(',', ':')).encode())
    now = int(time.time())
    body = b64(json.dumps({'role': role, 'iss': 'checker-selfhost', 'iat': now, 'exp': now + 10 * 365 * 86400}, separators=(',', ':')).encode())
    return f'{head}.{body}.' + b64(hmac.new(secret.encode(), f'{head}.{body}'.encode(), hashlib.sha256).digest())

print('POSTGRES_PASSWORD=' + secrets.token_hex(24))
print('JWT_SECRET=' + secret)
print('ANON_KEY=' + jwt('anon'))
print('SERVICE_ROLE_KEY=' + jwt('service_role'))
print('API_EXTERNAL_URL=https://api.checker.baejeongwon.com/auth/v1')
print('SITE_URL=https://api.checker.baejeongwon.com')
print('GATEWAY_BIND=127.0.0.1:4200')
print('DATA_DIR=/data/volumes/checker-db/pgdata')
print('NETWORK_NAME=checker-db')
