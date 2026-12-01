# BACKUP_RESTORE.md

Yedeklenecekler: PostgreSQL veritabanı, `STORAGE_PATH` (videolar, logo, sertifika PDF'leri), `secrets/` (özellikle `SECRETS_KEY_FILE`: kaybolursa şifreli sırlar çözülemez), `.env`, `TLS_CERT_DIR`.

- **Veritabanı:** `pg_dump -Fc`, günlük. Yedek `age` veya `gpg` ile şifrelenir.
- **Dosyalar:** `rsync`/`restic` ile artımlı, şifreli.
- **Tutarlılık:** Her veritabanı yedeği bir işaret dosyası (zaman damgası) yazar; geri yüklemede dosya yedeği bu işaretten eski olmamalıdır.
- **Geri yükleme:** boş sunucuda kurulum → veritabanı `pg_restore` → dosyalar → `secrets/` → `docker compose up`. Tatbikat F16'da gerçek bir sunucuda yapılır ve adımlar buraya işlenir.
