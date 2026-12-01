# DEPLOYMENT.md

Hedef: tek Ubuntu 22.04/24.04 sunucu, Docker veya Podman. Önerilen başlangıç: 4 çekirdek, 8 GB bellek, içerik için ayrı disk (1 saat video ≈ 3,9 GB HLS).

Bileşenler (compose): `nginx`, `app` (Next.js), `worker` (aynı imaj, `npm run worker`; FFmpeg içerir), `db` (PostgreSQL 16, ya da müşterinin sunucusu).

## Adımlar

1. Docker/Podman ve Compose kur.
2. Depoyu çek (ya da `docker load` ile imaj aktar; sunucu internetsizse imaj dışarıda üretilir).
3. `.env` ve `secrets/` (`SESSION_SECRET`, `SECRETS_KEY_FILE`, DB parolaları) oluştur.
4. TLS: `scripts/install.sh` kendinden imzalı geçici sertifika üretir; gerçek sertifika Yönetim → Ayarlar → SSL'den JKS olarak yüklenir. Nginx sertifika dosyalarının özetini izler ve açık bağlantıları koparmadan yeniler.
5. `docker compose up -d`, ardından `npm run db:deploy` ve `npm run db:bootstrap` (ilk Admin).

## Nginx

TLS sonlandırma, HSTS, `client_max_body_size` parça boyutuna göre, uygulama için `proxy_read_timeout`, giriş uçlarında `limit_req`.

## Log

Pino JSON, stdout/journald. SIEM için journald → syslog yönlendirmesi.

## Güvenlik duvarı / WAF / IDS

Kurulum ekibine öneri: yalnızca 443 dışarıya açık; dizin için 636'ya, SMTP'ye çıkış izni. WAF ve IDS altyapı ekibinin kararıdır.

Boyutlandırma ölçümleri F5 ve F15 sonunda bu belgeye işlenir.
