# CONFIGURATION.md

Ortam değişkenleri tek bir Zod şemasında (`src/server/config.ts`) doğrulanır; eksik veya geçersiz değer sunucuyu başlatmaz. `<AD>_FILE` biçimi sırları dosyadan okur. Kullanıcı arayüzünden yönetilenler (platform adı, logo, SMTP, giriş yöntemleri, dizin) ortam değişkeni değildir; veritabanındadır.

| Değişken | Varsayılan | Açıklama |
| --- | --- | --- |
| `NODE_ENV` | development | |
| `APP_URL` | — (zorunlu) | Dış adres, `https://…` |
| `APP_NAME` | Eğitim Platformu | Yalnızca ilk değer; sonra ayarlardan |
| `DATABASE_URL` | — | `app` rolü |
| `MIGRATION_DATABASE_URL` | — | `migrator` rolü |
| `SESSION_SECRET` | — | ≥ 32 karakter |
| `SESSION_TTL_HOURS` / `SESSION_IDLE_MINUTES` | 12 / 60 | |
| `SECRETS_KEY_FILE` | — | 32 bayt base64, sır şifreleme anahtarı |
| `STORAGE_PATH` | /var/lib/lms/storage | Video, logo, sertifika PDF'leri |
| `UPLOAD_MAX_GB` | 4 | Tek video üst sınırı |
| `UPLOAD_TMP_TTL_MINUTES` | 1440 | Yarım yüklemeler |
| `HLS_RENDITIONS` | 360,720,1080 | Kalite merdiveni |
| `TRANSCODE_CONCURRENCY` | 1 | |
| `WATCH_COMPLETION_TOLERANCE_SEC` | 2 | |
| `WATCH_MAX_RATE` | 2 | İzin verilen en yüksek oynatma hızı |
| `WATCH_SIGNAL_INTERVAL_SEC` | 15 | |
| `LOGIN_MAX_FAILURES` / `LOGIN_LOCK_MINUTES` | 5 / 15 | LDAP eşiğinden düşük olmalı |
| `TLS_CERT_DIR` | /opt/lms/certs | `server.crt`, `server.key` |
| `LOG_LEVEL` | info | |
| `SMTP_*` | — | Yalnızca ilk kurulum başlangıç değeri |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | true | `false` için `ALLOW_INSECURE_SMTP=true` gerekir; arayüzde yok |
| `JOB_STALE_AFTER_SECONDS` | 600 | |
