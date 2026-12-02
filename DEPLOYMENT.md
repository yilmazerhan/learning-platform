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

TLS sonlandırma, HSTS, `client_max_body_size` parça boyutuna göre, uygulama için `proxy_read_timeout`, giriş uçlarında (`/api/v1/auth/`) `limit_req` (IP başına dakikada 60, patlama 30), genel `limit_req`/`limit_conn` ve yavaş istemci (slowloris) zaman aşımları (`client_header_timeout`, `client_body_timeout`). Kurum çıkışında çok kullanıcı tek IP görünüyorsa hızları yapılandırmada artırın.

Nginx ayarları (nginx/nginx.conf ve `install-ubuntu.sh`'in ürettiği blok): `server_tokens off` (sürüm gizli), tanınmayan `Host` başlığı (ör. IP ile erişim) `install-ubuntu.sh` kurulumunda yapılandırılan ada yönlendirilir (301, hedef sabit: istekteki `Host` yansıtılmaz; Docker yapılandırmasında `444`). IP ile `https://` erişimde tarayıcı önce sertifika adı uyuşmazlığı uyarısı verir, çünkü sertifika ad içindir, `client_max_body_size 32m` (video parçaları en çok 16 MB), `/_next/static/` konumunda güvenlik başlıkları yinelenir (konumdaki `add_header` üsttekileri iptal eder). Next.js `X-Powered-By` göndermez.

## Sertifika (kendinden imzalı sertifika yerine kurum CA'sı)

IP adresine verilmiş kendinden imzalı sertifika üretimde kullanılmaz: tarayıcılar uyarı gösterir, kullanıcılar uyarıyı geçmeyi öğrenir ve araya giren biri fark edilmez. Bunun yerine: (1) sunucuya bir DNS adı verin (ör. `egitim.sirket.local`); (2) kurum içi CA'dan bu ada sertifika isteyin (SAN: yalnızca bu ad, `localhost`/`127.0.0.1` eklemeyin; geçerlilik en çok 397 gün); (3) CA kök sertifikasını istemcilere GPO/MDM ile dağıtın; (4) `--cert/--key` ile kurun veya Yönetim → Ayarlar → SSL'den yükleyin. `install-ubuntu.sh` sertifika verilmezse yalnızca `--host` değerini içeren, 397 günlük geçici bir sertifika üretir; loopback SAN'ı eklemez. Sunucuda yerel denetim için `curl --resolve` kullanın (adı `127.0.0.1`'e çözer, sertifika doğrulanır).

**Arayüzden yüklenen sertifika ve Nginx:** Yönetim → Ayarlar → SSL ile yüklenen sertifika `/etc/lms/certs/server.crt` ve `server.key` dosyalarına yazılır; Nginx bu dosyaları yalnızca başlarken ve yeniden yüklenirken okur. Docker kurulumunda `nginx/watch-and-reload.sh` bunu 10 saniye içinde yapar. `install-ubuntu.sh` ise `lms-cert-reload.path` (systemd) kurar: sertifika klasörü değişince 3 saniye bekler, `nginx -t` geçerse Nginx'i yeniden yükler. Betik çalıştırılmamış eski bir kurulumda sertifikayı elle uygulamak için: `sudo nginx -t && sudo systemctl reload nginx`. Sunulan sertifikayı doğrulamak için: `echo | openssl s_client -connect training.krontech.com:443 -servername training.krontech.com 2>/dev/null | openssl x509 -noout -subject -issuer -dates`.

## Hazır olma ucu (`/api/ready`)

Kimliği doğrulanmamış uzak çağıran yalnızca `{"status":"ready"|"not_ready"}` ve HTTP kodunu alır. Disk, işçi (worker), e-posta ve başarısız iş ayrıntıları yalnızca sunucudaki loopback çağrısına (`curl https://adres/api/ready` sunucunun kendisinden) veya `JOB_VIEW` yetkili oturum açmış kullanıcıya gösterilir.

## Log

Pino JSON, stdout/journald. SIEM için journald → syslog yönlendirmesi.

## Güvenlik duvarı / WAF / IDS

Kurulum ekibine öneri: yalnızca 443 dışarıya açık; dizin için 636'ya, SMTP'ye çıkış izni. WAF ve IDS altyapı ekibinin kararıdır.

Boyutlandırma ölçümleri F5 ve F15 sonunda bu belgeye işlenir.

## Video dönüştürme süresi ve disk

FFmpeg/ffprobe yalnızca yerel dosya ve boru (`-protocol_whitelist file,pipe`) ile mp4/mov/Matroska/WebM çözücüleriyle (`-format_whitelist`) çalışır; 8K (7680x4320) üstü çözünürlük reddedilir; `VIDEO_TRANSCODE_TIMEOUT_SEC` (varsayılan 7200) aşan dönüştürme öldürülür. İşçi birimine `PrivateNetwork=yes` konmaz: aynı süreç PostgreSQL, SMTP ve LDAP'a bağlanır; ağ erişimini FFmpeg düzeyinde yukarıdaki beyaz liste kapatır. Docker/Podman'da da aynı: işçi kapsayıcısının ağı veritabanı/SMTP/LDAP için gerekir. Birim `RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6` ile sınırlıdır.

Ölçüm (geliştirme makinesi, 4 vCPU, `VIDEO_X264_PRESET=veryfast`, 360/720/1080 üçlüsü, tek dönüştürme): 2 dakikalık 1080p kaynak (121 MB) 76 saniyede hazır oldu; süre yaklaşık gerçek sürenin %63'ü. Bir saatlik eğitim videosu için kabaca 40 dakika beklenir. Dönüştürme CPU'yu sonuna kadar kullanır; `TRANSCODE_CONCURRENCY=1` bırakın, izleyicilerin aynı sunucuda takılmaması için gerekirse yoğun saatlerin dışında yükleyin. Ölçüm referans sunucuda F15'te yinelenir.

Disk: HLS çıktısı kaynağın kabaca yarısı ile bir katı arasındadır; `KEEP_ORIGINAL_VIDEOS=true` iken orijinal de saklanır. Kapasiteyi buna göre planlayın.

## Şifreleme anahtarını yenileme (`SECRETS_KEY`)

Veritabanındaki sırlar (SMTP parolası, dizin servis hesabı parolası) `SECRETS_KEY` ile şifrelidir. Anahtarı yılda bir veya sızıntı şüphesinde yenileyin:

1. Yedek alın (`BACKUP_RESTORE.md`).
2. Yeni anahtarı üretin: `openssl rand -base64 48`.
3. Uygulamayı çalışır bırakarak, eski ve yeni anahtarla çalıştırın:
   `OLD_SECRETS_KEY=<eski> NEW_SECRETS_KEY=<yeni> npm run secrets:rotate` (konteynerde `docker compose exec app npm run secrets:rotate`).
   Komut tüm sırları tek işlemde yeniden şifreler ve her birini yeni anahtarla çözerek doğrular; bir hata olursa hiçbir şey değişmez.
4. `SECRETS_KEY` (veya `SECRETS_KEY_FILE` içeriğini) yeni değerle değiştirin ve uygulama ile worker'ı yeniden başlatın.
5. Kuyrukta bekleyen e-posta işlerinin gövdesi de `SECRETS_KEY` ile şifrelidir ve bu komut onları yeniden şifrelemez: anahtarı değiştirmeden önce e-posta kuyruğunun boşalmasını bekleyin (yönetici panelinde bekleyen/başarısız `EMAIL_SEND` işi kalmamalı); kalanlar çözülemez ve `DEAD` olur.
6. Eski anahtarı güvenli biçimde silin. Yedekler eski anahtarla alınmış sırlar içerir; eski yedekten geri yüklerseniz eski anahtar gerekir.

## Veri saklama

Worker her gece 03:00'te (`retention-cleanup`) şunları yapar; her değer `0` ile kapatılır:

| Değişken                         | Varsayılan | İşlem                                                                                                                |
| -------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------- |
| `RETENTION_ANONYMIZE_AFTER_DAYS` | 1095       | Pasif hesabın ad, e-posta, kullanıcı adı, parola ve bağlantıları silinir; kayıtlar (izleme, deneme, sertifika) kalır |
| `RETENTION_NOTIFICATION_DAYS`    | 180        | Okunmuş bildirimler silinir                                                                                          |
| `RETENTION_EMAIL_LOG_DAYS`       | 365        | Gönderilmiş/başarısız e-posta kayıtları silinir                                                                      |
| `RETENTION_JOB_DAYS`             | 30         | Biten arka plan işleri silinir                                                                                       |

Denetim kaydı bu işle silinmez. **Süreler hukuk ekibiyle teyit edilmelidir** (KVKK); varsayılanlar öneridir.

## Yük testi sonuçları (F15)

Yöntem: `npm run build` sonrası üretim sunucusu (`next start`), 4 vCPU / 16 GB geliştirme makinesi, PostgreSQL aynı makinede. `scripts/load/setup.ts` 20 katılımcıyı kaydeder, `scripts/load/run.mjs` her biri için gerçek hızda oynatma yapar: 6 sn'de bir bölüt, 15 sn'de bir izleme bildirimi, giriş ve öğrenme ekranı verisi dâhil; 60 sn sonra 10 sn'lik zorlama evresi (60 eşzamanlı bağlantı, yalnızca bölüt).

| İstek                         | Adet | p50 (ms) | p95 (ms) | p99 (ms) |
| ----------------------------- | ---- | -------- | -------- | -------- |
| Bölüt (20 eşzamanlı izleyici) | 196  | 13       | 19       | 30       |
| Ana liste / değişken listesi  | 60   | 138-153  | 161-208  | 220      |
| İzleme bildirimi              | 80   | 21       | 197      | 211      |
| Öğrenme ekranı verisi         | 20   | 237      | 312      | 312      |
| Zorlama: bölüt, 60 bağlantı   | 1554 | 388      | 457      | 539      |

Hata: 0. Zorlama evresinde saniyede yaklaşık 155 bölüt (32 MB/sn) teslim edildi. Hedef olan 10 eşzamanlı izleyici için gereken yük (saniyede yaklaşık 2 bölüt) bunun yaklaşık %1'idir; 20 izleyicide bölüt yanıtları 50 ms altında kaldı, oynatma kesilmez. Sınır, ağ bant genişliğidir: 720p bölüt akışı izleyici başına yaklaşık 3 Mbit/sn; 20 izleyici için 1 Gbit/sn kart yeterlidir.

Sınırlar: ölçüm tek makinede, ağ gecikmesiz yapıldı; gerçek ağda bant genişliği ve Nginx tamponlama belirleyicidir (F17). Dönüştürme çalışırken (CPU doygun) web yanıtlarının etkilenmemesi için `TRANSCODE_CONCURRENCY=1` ve ayrı süreç kullanılır. İndeksler: katalog araması başlık üzerinde `pg_trgm`, kayıt/izleme/deneme tablolarında kullanıcı, kayıt ve ders anahtarları üzerinde bileşik indeksler vardır; bu yükte yavaş sorgu görülmedi.

## Ubuntu'ya tek betikle kurulum (`scripts/install-ubuntu.sh`)

Ubuntu 24.04 (22.04 denenmedi) bir sunucuya, internet erişimi varken, kapsayıcısız kurulum yapar: Node.js 22 (NodeSource), PostgreSQL 16, FFmpeg, Nginx; `lms` sistem kullanıcısı; `/etc/lms/lms.env` (rastgele `SESSION_SECRET`, `SECRETS_KEY`, veritabanı parolası); derleme, migration, ilk yönetici; `lms-web` ve `lms-worker` systemd birimleri; HTTP→HTTPS yönlendirmeli TLS'li Nginx (sertifika verilmezse kendinden imzalı).

Güvenlik notları: `www-data` `lms` grubuna **eklenmez** (Nginx ana süreci root olarak sertifikayı kendisi okur; çalışan süreçler `lms.env`'yi okuyamaz; eski kurulumlardaki üyelik kaldırılır). `--host` yalnızca ad/IPv4, `--admin-email` basit e-posta biçimi olmalıdır; aksi halde betik reddeder. Yönetici bilgileri ve veritabanı parolası komut satırına/`ps`'e girmez (standart girdi); `--admin-password-file <dosya>` ile parola dosyadan okunabilir. systemd birimleri `ProtectSystem=strict`, `ProtectHome`, `PrivateDevices`, boş `CapabilityBoundingSet`, `RestrictAddressFamilies`, `SystemCallFilter=@system-service`, `UMask=0077`, `LimitNOFILE` ile sertleştirilir; `MemoryDenyWriteExecute` bilerek YOKTUR (V8 JIT'i çalışmaz). Uygulama kodu hizmet için salt okunurdur; yazılabilir yollar: depo, sertifika klasörü ve `.next/cache`. Yedek betikleri root'a ait `/usr/local/lib/lms/` altına kopyalanır (`lms-backup`, `lms-restore`), `/etc/lms/backup.key` üretilir ve `lms-backup.timer` her gün 03:15'te (rastgele ≤15 dk) yedek alır. Geliştirme yardımcıları (`prisma/delete-user-by-email.ts`, `prisma/reset-demo-login-attempts.ts`) sunucuya kopyalanmaz. Kurulu Node 22.23.5'ten eskiyse NodeSource'tan yükseltilir; Docker imajı `node:22.23.5-bookworm-slim`'e sabitlenmiştir (etiketin Docker Hub'da varlığını derlemeden önce doğrulayın).

```bash
# Depoyu sunucuya kopyalayın, proje kökünde:
sudo bash scripts/install-ubuntu.sh --host egitim.sirket.local --admin-email admin@sirket.local
# Önce yalnızca ön koşulları denetlemek için: --check
# Kurumsal sertifika için: --cert /yol/server.crt --key /yol/server.key
```

Betik yeniden çalıştırılabilir: gizli anahtarlar ve veriler korunur, kod ve migration güncellenir (güncelleme yolu budur). Veri `/var/lib/lms/storage` altındadır; yedeği `BACKUP_RESTORE.md` ile alın. Yönetici parolası verilmezse rastgele üretilir ve kurulum çıktısında bir kez gösterilir. Eski `scripts/install.sh` ve `update.sh` önceki bir projeden kalan kapsayıcı betikleridir ve F17'de değiştirilecektir.

## Geliştirme veritabanı (`docker-compose.dev.yml`)

PostgreSQL yalnızca `127.0.0.1:5432`'de dinler (ağdan erişilmez). Parola `POSTGRES_PASSWORD` ortam değişkeninden alınır; verilmezse yalnızca geliştirme için `ca_dev_password` kullanılır. Parolayı değiştirirseniz `DATABASE_URL`'i de eşleyin.
