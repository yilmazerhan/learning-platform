# BACKUP_RESTORE.md

Yedeklenecekler: PostgreSQL veritabanı, `STORAGE_PATH` (videolar, logo, sertifika PDF'leri), `secrets/` (özellikle `SECRETS_KEY_FILE`: kaybolursa şifreli sırlar çözülemez), `.env`, `TLS_CERT_DIR`.

- **Veritabanı:** `pg_dump -Fc`, günlük. Yedek `age` veya `gpg` ile şifrelenir.
- **Dosyalar:** `rsync`/`restic` ile artımlı, şifreli.
- **Tutarlılık:** Her veritabanı yedeği bir işaret dosyası (zaman damgası) yazar; geri yüklemede dosya yedeği bu işaretten eski olmamalıdır.
- **Geri yükleme:** boş sunucuda kurulum → veritabanı `pg_restore` → dosyalar → `secrets/` → `docker compose up`. Tatbikat F16'da gerçek bir sunucuda yapılır ve adımlar buraya işlenir.

## Betikle yedek (`lms-backup`, `lms-restore`) — doğal kurulum

- `install-ubuntu.sh` `/etc/lms/backup.key` üretir (0600, root). **Anahtarı yedeklerden ayrı bir yere kopyalayın;** kaybedilirse yedekler açılamaz. Günlük yedeği `lms-backup.timer` alar (`systemctl list-timers lms-backup`); elle: `sudo lms-backup`.
- Her çalışma `<BACKUP_DIR>/<zaman>/` altına `db.dump.enc`, `storage-full|incr-N.tar.enc`, `env.enc`, `SHA256SUMS` ve **`SHA256SUMS.hmac`** yazar. Şifreleme AES-256-CBC (PBKDF2); kimlik doğrulama, anahtardan ayrı türetilen anahtarla `SHA256SUMS` üzerinde HMAC-SHA256'dır. `lms-restore` hiçbir şey çözmeden önce HMAC'i ve sağlama toplamlarını doğrular; tutmazsa hiçbir şeye dokunmadan durur (HMAC'i olmayan eski yedekler de reddedilir: yeniden yedek alın).
- Tam yedek `last-full` damgasına göre `FULL_EVERY_DAYS` (30) günde bir alınır, aradakiler artımlıdır. Saklama zincire duyarlıdır: `KEEP_DAYS`'ten eski olan **en yeni tam yedek** ve sonrası tutulur, yalnızca ondan öncekiler silinir; geri yüklenebilir bir tam yedek her zaman kalır.
- `lms-restore <klasör> [--with-env]`: seçilen yedekten önceki en yeni tam yedek + sonraki artımlılar sırayla uygulanır; `tar` uygulama kullanıcısıyla ve sahiplik uygulanmadan çalışır. `--with-env` ile gelen ortam dosyası çalıştırılmaz; her satırı `KEY=VALUE` (çift tırnaklı veya güvenli karakterli) olmalıdır, aksi halde geri yükleme durur. Veritabanı parolası komut satırına girmez (`PGPASSWORD`).
- Betikleri `/opt/lms` altından root olarak çalıştırmayın: `/opt/lms` uygulama kullanıcısınca yazılabilir. `lms-backup`/`lms-restore` komutları root'a ait kopyayı çalıştırır.
