# ARCHITECTURE.md

Kararların kısa kaydı. Kapsam ve fazlar için [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md).

## 1. Bağlam

Tek sunucuda çalışan, şirket ağından çıkmayan bir sistem.

```
Tarayıcı ──HTTPS──▶ Nginx ──▶ Next.js uygulaması ──▶ PostgreSQL 16
                                    │                    ▲
                                    ├──▶ Yerel dosya deposu (STORAGE_PATH)
                                    ├──▶ SMTP sunucusu
                                    └──▶ AD / LDAP (LDAPS)
Entra ID ◀──SAML 2.0──▶ Uygulama
Worker süreci (aynı kod tabanı) ──▶ PostgreSQL iş kuyruğu, FFmpeg, PDF üretimi
```

Başka dış bağlantı yok (CLAUDE.md, değişmez kısıtlar).

## 2. Stil: modüler monolit

Tek Next.js uygulaması, tek worker süreci. Mikroservis yok.

Katmanlar, yukarıdan aşağıya bağımlılık:

1. `src/app` — sayfalar ve route handler'lar. Ayrıştırır, yetkilendirir, devreder.
2. `src/modules/<modül>` — iş mantığı. Her modülün `index.ts`'i genel yüzeyidir; başka modül yalnızca oradan içe aktarır.
3. `src/server` — yapılandırma, veritabanı, logger, HTTP yardımcıları.

Prisma tipleri modül sınırında kalır; dışarıya DTO çıkar.

### Modüller

| Modül                    | Sorumluluk                                      | Kaynak                   |
| ------------------------ | ----------------------------------------------- | ------------------------ |
| `auth`                   | Yerel giriş, SAML, LDAP bind, oturum, kilitleme | devralınan + LDAP bind   |
| `authorization`          | Rol, izin, grup rolü, geçerli izin hesabı       | devralınan, genişletilen |
| `directory`              | AD/LDAP senkronizasyonu                         | yeni                     |
| `audit`                  | Denetim kaydı, hash zinciri                     | devralınan               |
| `email`, `notifications` | Outbox, SMTP, bildirim                          | devralınan               |
| `settings`               | Platform adı, logo, SMTP, TLS sertifikası       | yeni (TLS devralınan)    |
| `attachments` → `files`  | FileStorage, yükleme hattı                      | devralınan               |
| `catalog`                | Kategori, kurs, sürüm, bölüm, ders              | yeni                     |
| `media`                  | HLS dönüştürme, oynatma                         | yeni                     |
| `enrollments`            | Kayıt, atama, son tarih, hatırlatma             | yeni                     |
| `progress`               | İzleme aralıkları, tamamlama                    | yeni                     |
| `assessments`            | Sınav, deneme, durum makinesi                   | yeni                     |
| `certificates`           | Kurs sertifikası PDF, doğrulama                 | yeni                     |
| `reports`                | Raporlar, CSV/JSON                              | yeni                     |
| `jobs` (`src/jobs`)      | PostgreSQL kuyruğu, zamanlayıcı, worker         | devralınan               |

Devralınan kodun kaynağı: `social-media-post-approval` deposu, commit `54221fb`. Güvenlik düzeltmeleri iki depoya ayrı uygulanır.

## 3. İstek akışı

Veri değiştiren her uç nokta: **kimlik doğrula → yetkilendir → Zod ile doğrula → transaction içinde çalıştır → denetim kaydı yaz**. Kullanıcı kimliği her zaman oturumdan gelir.

## 4. Kararlar (ADR)

**ADR-001 Modüler monolit.** 150 kullanıcı, tek sunucu; ek servis yalnızca hata noktası ekler.

**ADR-002 Sunucu tarafı oturum, JWT yok.** Dizinde devre dışı bırakılan kullanıcının oturumu anında düşer. Çerez HttpOnly, SameSite=Lax. (Plan A3)

**ADR-003 Üç giriş yöntemi.** SAML, LDAP bind, yerel. Her biri `AuthMethodSetting` ile açılıp kapanır; kapalı yöntem API'de de reddedilir. Bir yöntemin _kullanılabilir_ olması için ayrıca yapılandırılmış olması gerekir (LDAP için açık dizin bağlantısı, SAML için ortam ayarları). En az bir yöntem kullanılabilir kalmalıdır. Parolayı hangi yöntemin doğrulayacağını kullanıcının `source` alanı belirler.

**ADR-004 Kullanıcı kaynağı.** `User.source` = `LOCAL | DIRECTORY`. Dizin kullanıcısının kalıcı kimliği `externalId` (AD `objectGUID`, LDAP `entryUUID`).

**ADR-005 Yetki modeli.** İzin = `kaynak.işlem` (`course.view`, `course.edit`, `course.delete`, `enrollment.assign`...). Rol izin kümesidir; rol kullanıcıya veya gruba verilir. Geçerli izin = doğrudan roller ∪ grup rolleri. Yasaklama yok. (Plan A15)

**ADR-006 Dizin senkronizasyonu.** `ldapts` ile LDAPS/StartTLS, salt okunur servis hesabı, yapılandırılabilir öznitelik eşlemesi (AD ve OpenLDAP için hazır varsayılanlar). Kullanıcılar kalıcı kimlikle (`objectGUID` / `entryUUID`) eşlenir, ada göre değil. İç içe gruplar AD'nin `IN_CHAIN` kuralıyla değil **istemci tarafında** çözülür: aynı kod hem AD'de hem OpenLDAP'ta çalışır ve gerçek bir sunucuya karşı test edilebilir. Dizinden kaybolan kullanıcı silinmez, pasifleşir; `%50`'den fazlasının kaybolması senkronizasyonu güvenlik gerekçesiyle durdurur. Gruplar LMS'te salt okunurdur. Aynı kod yolu kuru çalıştırmayı (transaction geri alınır) ve gerçek çalıştırmayı sürer.

**ADR-007 Video: HLS, FFmpeg worker'da.** Kalite merdiveni yapılandırılır (varsayılan 360/720/1080). Oynatma listesi ve her bölüt uygulamadan, oturum ve kayıt kontrolüyle akıtılır. İmzalı bağlantı yok (150 kullanıcı, ≤10 eşzamanlı). `X-Accel-Redirect` ileride eklenebilir.

**ADR-008 Parçalı yükleme.** Kendi basit protokolümüz: `POST /uploads` (oturum aç) → `PUT /uploads/:id?offset=` (parça) → `POST /uploads/:id/complete`. Kaldığı yerden devam için `GET /uploads/:id` sunucunun aldığı bayt sayısını döner; ofseti tutmayan parça 409 ile reddedilir. tus kütüphanesi eklenmez.

**ADR-009 Kurs sürümü.** Yayındaki `CourseVersion` değişmez. Düzenleme yeni taslak sürüm açar; dersler sürümler arasında `lessonKey` ile sabit kimlik taşır.

**ADR-010 İzleme hesabı.** İstemci `[start,end]` aralıkları gönderir; sunucu birleştirir. Tamamlama: kapsanan süre ≥ süre − 2 sn. Bir sinyal, gerçek geçen süre × azami hız (varsayılan 2×) + tolerans kadar aralık bildirebilir.

**ADR-011 Sınav durum makinesi.** Katılımcı×bölüm için `LOCKED → OPEN → PASSED | REWATCH`. Tek fonksiyondan geçer (`assessments/state-machine.ts`). Eski deneme ve izleme kayıtları `cycle` numarasıyla saklanır. Hakkı biten bölüm `REWATCH` olur ve döngü bir artar; yeni döngüde videolar yeniden izlenir ve deneme sayısı baştan sayılır.

**ADR-012 Sır şifreleme.** Veritabanındaki sırlar AES-256-GCM; anahtar `SECRETS_KEY` (veya `SECRETS_KEY_FILE`) ortam değişkeninden, SHA-256 ile 32 bayta türetilir. Sır API'den geri dönmez.

**ADR-013 PDF.** `pdf-lib` + paketlenmiş yazı tipi (Türkçe karakter); QR için `qrcode`. Worker'da üretilir.

**ADR-014 Arama.** PostgreSQL FTS (`turkish`), `unaccent`, `pg_trgm`.

**ADR-015 Denetim kaydı bütünlüğü.** `AuditLog` yalnızca eklenir (satır tetikleyicisi UPDATE/DELETE'i, ayrı bir tetikleyici ve geri alınmış yetki TRUNCATE'i engeller; uygulama rolü şemanın sahibi olduğu için bunu yeniden açabilir, ayrı migration rolü önerisi SECURITY.md'dedir); her satır önceki satırın SHA-256 özetini taşır.

## 5. Eşzamanlılık

Sınav denemesi ve izleme sinyali `SELECT … FOR UPDATE` ile satır kilidi alır; aynı anda tek açık deneme veritabanı kısıtıyla (kısmi benzersiz indeks) garanti edilir.

## 6. İşler

PostgreSQL kuyruğu (`FOR UPDATE SKIP LOCKED`). İş türleri: `EMAIL_SEND`, `DIRECTORY_SYNC`, `VIDEO_TRANSCODE`, `CERTIFICATE_RENDER`, `ASSIGNMENT_REMINDER`, `TEMP_FILE_CLEANUP`, `SESSION_CLEANUP`, `RETENTION_CLEANUP`. `media` kuyruğu tek eşzamanlıdır.

## 7. Test

Vitest (birim, entegrasyon), Playwright (e2e, axe). Entegrasyon testleri gerçek PostgreSQL'e karşı; dizin testleri Samba AD DC ve OpenLDAP konteynerlerine karşı.
