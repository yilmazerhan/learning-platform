# IMPLEMENTATION_PLAN.md — Kurum İçi Eğitim Platformu

Bu belge ürünün ne olduğunu, hangi sırayla inşa edileceğini ve her adımın ne
zaman "bitti" sayılacağını tanımlar. Kod yazılmadan önce okunur, her faz
kapandığında güncellenir.

**Durum:** Planlama. Henüz kod yok.

**Girdi:** Ürün sahibinin istek dokümanı,
[docs/istek-dokumani.md](./docs/istek-dokumani.md). Dokümandaki her istek
§5.3'te bir faza bağlandı. Dokümanla planın ayrıştığı ve karar gereken
noktalar gerekçeleriyle §5.4'te.

---

## 1. Ürün tanımı

Çalışanların kurs izlediği, bölüm sonu sınavlarına girdiği ve sertifika
aldığı; eğitmenlerin kurs hazırladığı; yöneticilerin kimin neyi ne zaman
tamamladığını raporlayabildiği, tamamen şirket ağı içinde çalışan, Türkçe
arayüzlü bir öğrenme yönetim sistemi.

Udemy'den alınan şey deneyimdir: kurs sayfası, bölüm/ders yapısı, video
oynatıcı, ilerleme, sertifika. Udemy'den farklı olan taraf kurumsal
denetimdir. Videonun gerçekten izlenip izlenmediği, sınava kaçıncı denemede
geçildiği, sertifikanın kime ne zaman verildiği kanıtlanabilir olmalı.

### Kullanıcı rolleri

| Rol               | Kaynak   | Ne yapar                                                                                                  |
| ----------------- | -------- | --------------------------------------------------------------------------------------------------------- |
| Katılımcı         | Doküman  | Kursları izler, bölüm sonu sınavlarına girer, sertifikasını indirir.                                     |
| Eğitmen           | Doküman  | Kurs, bölüm, video ve sınav oluşturur. Yalnızca kendi kurslarını düzenler ve kendi kurslarının raporlarını görür. |
| Admin             | Doküman  | Kullanıcı, rol ve yetki yönetimi, AD senkronizasyonu, tüm kurslar ve raporlar, sistem ayarları.           |
| Yönetici          | Öneri    | Ekibinin eğitim durumunu görür, hatırlatma gönderir (F20).                                                |
| Eğitim Yöneticisi | Öneri    | Kursları yayına onaylar, zorunlu eğitimleri atar, kurum geneli raporları alır (F7, F19).                  |

Roller veridir. Hangi rolün hangi ekranda görüntüleme, düzenleme veya silme
hakkı olduğu yönetim ekranındaki matristen değiştirilir; yeni bir rol eklemek
kod değişikliği gerektirmez.

### Kapsam dışı

- Ödeme, fiyatlandırma, dışarıdan kayıt, herkese açık kurs pazaryeri.
- Mobil uygulama. Arayüz telefonda ve tablette çalışan duyarlı bir web uygulamasıdır.
- Canlı video konferans sunucusu.
- Yapay zekâ özellikleri. Doküman ürün için böyle bir özellik istemiyor.
- DRM (Widevine, PlayReady, FairPlay). Gerekçesi §5.4/A5'te.
- Mikroservisler ve Kubernetes. Gerekçesi §5.4/A2'de.

---

## 2. Değişmez kısıtlar

1. **On-prem.** Sistem internet erişimi olmayan bir şirket ağında eksiksiz
   çalışır. Bulut hesabı, S3, Azure Blob, CDN, Redis, Kafka, Elasticsearch
   veya Kubernetes gerekmez.
2. **Dış kaynak yok.** CDN betiği, Google Fonts, analitik yok. Video oynatıcı
   dâhil her kütüphane uygulamayla birlikte paketlenir.
3. **İzin verilen dış entegrasyonlar:** Microsoft Entra ID (SAML 2.0), şirket
   içi Active Directory (LDAPS üzerinden salt okuma), kurumsal SMTP ve isteğe
   bağlı olarak müşterinin kendi PostgreSQL sunucusu. Microsoft Graph
   (SharePoint/OneDrive) ancak §5.4/A7 kararından sonra, yalnızca içe aktarma
   için eklenebilir.
4. **Ödeme altyapısı yok.**
5. **Yetkilendirme sunucu tarafında yapılır.** Bir düğmeyi gizlemek güvenlik
   kontrolü değildir. Video bölütleri, sınav soruları ve raporlar dâhil her
   istek sunucuda yetkilendirilir.
6. **Kimlik ve puan sunucudan gelir.** İşlemi yapan kullanıcı her zaman
   oturumdan belirlenir, istek gövdesinden asla. Sınav puanı sunucuda
   hesaplanır; istemci yalnızca cevaplarını gönderir.
7. **Öğrenme kuralları sunucuda uygulanır.** Sınav kilidi, deneme hakkı,
   yeniden izleme zorunluluğu ve tamamlama hesabı istemcide değil sunucuda
   işletilir.
8. **Tamamlama ve sertifika kursun belirli bir sürümüne bağlanır.**
9. **Öğrenme kayıtları kişisel veridir.** Saklama süreleri yapılandırılabilir
   ve 6698 sayılı KVKK'ya uygun yönetilir (F13).

---

## 3. Mevcut projeden devralınacak altyapı

`social-media-post-approval` deposu bu platformla aynı ortam için yazıldı:
on-prem, Entra ID SAML, SMTP, PostgreSQL, Docker/Podman, Nginx, Ubuntu kurulum
betikleri. O projenin 28 fazından 13'ü (kimlik, yetki, dosya depolama,
bildirim, e-posta, saklama, yönetim, denetim kaydı, yedekleme, güvenlik,
dağıtım) doğrudan altyapıdır ve burada da aynen gerekiyor.

Öneri: bu modülleri **kopyalayarak** devralmak. Ortak bir paket ya da monorepo
iki ürünün sürüm döngülerini birbirine bağlar. Bedeli şu: bir güvenlik
düzeltmesi iki depoya ayrı ayrı uygulanmalı. Bunu yönetmek için devralınan her
modülün kaynak commit'i (`54221fb`) `ARCHITECTURE.md`'de kayıt altına alınır.

| Eski modül / klasör                                  | Bu projede                                                                                                         |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `auth` (yerel giriş, SAML, oturum, kilitleme)        | Aynen devralınır. LDAP bind girişi gerekirse F3'te eklenir.                                                        |
| `authorization` (Role, Permission, RolePermission)   | Devralınır. Model dokümanın ekran × işlem matrisini zaten karşılıyor: izin anahtarları `course.view`, `course.edit`, `course.delete` biçiminde, kategori alanı ekranı temsil ediyor. Eksik olan matrisi yönetimden düzenleyen ekran (F2). |
| `audit`                                              | Devralınır. Uygulamanın veritabanı rolü bu tabloda güncelleme ve silme yapamıyor. Dokümanın "manipülasyona kapalı" şartı için F14'te hash zinciri eklenir. |
| `email` (outbox + SMTP)                              | Aynen devralınır; yeni şablonlar eklenir.                                                                          |
| `notifications`                                      | Aynen devralınır.                                                                                                  |
| `src/jobs` (PostgreSQL kuyruğu, zamanlayıcı, worker) | Devralınır; video işleri için ayrı, eşzamanlılığı sınırlı bir `media` kuyruğu eklenir.                            |
| `attachments` (FileStorage, yükleme hattı, ffprobe)  | Devralınır; büyük video için parçalı ve devam ettirilebilir yükleme eklenir (F5).                                  |
| `administration`                                     | Kullanıcı, rol, grup, departman, ayarlar, e-posta, işler ve denetim ekranları devralınır.                          |
| `retention`                                          | Çerçeve devralınır, politikalar yeniden tanımlanır (F13).                                                          |
| `reports`                                            | CSV dışa aktarma ve formül enjeksiyonu koruması devralınır; raporların kendisi yeni yazılır (F12).                 |
| `certificates` (TLS sertifika yönetimi)              | Devralınır ve **`tls` olarak yeniden adlandırılır**. `certificates` adı kurs sertifikalarına ayrılır.              |
| `src/server` (Zod yapılandırma, Pino logger), CSP    | Aynen devralınır.                                                                                                  |
| `Dockerfile`, `docker-compose*`, `nginx/`, `systemd/`, `scripts/` | Devralınır ve uyarlanır (F17).                                                                        |
| `approvals`                                          | Kod alınmaz. "Tek durum makinesi, ikinci kod yolu yok" kalıbı kurs yayın akışında (F7) ve sınav deneme kuralında (F10) kullanılır. |
| `sla`, `digest`, `comments`                          | Kod alınmaz; kalıpları son tarih hatırlatmaları (F19) ve soru-cevap (F22) için örnek alınır.                       |
| `posts`                                              | Alınmaz.                                                                                                           |

Mevcut projede olmayan ve sıfırdan yazılacak iki altyapı parçası var: Active
Directory senkronizasyonu (F3) ve CI hattı (F2).

---

## 4. Mimari kararlar (özet)

Ayrıntılar F1'de `ARCHITECTURE.md`'ye ADR olarak yazılır.

**Yığın.** Mevcut projeyle aynı: Next.js 15 (App Router), React 19, TypeScript
5 strict, Node.js 22 LTS, Tailwind + shadcn/ui + Radix, React Hook Form + Zod,
Tiptap, TanStack Query/Table, PostgreSQL 16, Prisma, Argon2id, SAML 2.0,
Nodemailer, Sharp + FFmpeg, Pino, Vitest + Playwright, Docker/Podman, Nginx.
Doküman örnek olarak Python/Flask veriyor ama başka dil ve çatıya açıkça izin
veriyor. TypeScript yığınında kalmanın nedeni §3: altyapının yarısı test
edilmiş hâlde hazır.

**Mimari.** Modüler monolit: tek uygulama, tek worker süreci. Doküman
"mikroservis veya modüler arka uç" diyor; ikincisini seçiyoruz (§5.4/A2).

**Oturum.** Sunucu tarafında tutulan oturum ve HttpOnly çerez (devralınan).
Doküman "JWT veya benzeri token" diyor; çerez tabanlı oturum bu tanıma girer.
Avantajı şu: AD'de devre dışı bırakılan kullanıcının oturumu anında
sonlandırılabilir, JWT'de ise token süresi dolana kadar geçerli kalır. API'yi
tüketen başka bir uygulama olmadığı için JWT'nin taşınabilirliğine ihtiyaç yok.

**Kimlik doğrulama.** AD kullanıcılarının parolası LMS'te saklanmaz (doküman).
Önerilen yol Entra ID SAML: kod hazır ve Entra'daki çok faktörlü doğrulama ile
koşullu erişim kuralları da devreye girer. Entra kullanılamıyorsa LDAP bind:
parola LMS'ten geçer ama saklanmaz. Karar §5.4/A6'da. Admin'in elle eklediği
kullanıcılar yerel hesapla (Argon2id) girer.

**AD senkronizasyonu.** LDAPS (636) veya StartTLS üzerinden, salt okunur bir
servis hesabıyla. `objectGUID` kalıcı harici kimlik olarak saklanır; ad,
soyad, e-posta, departman, unvan, yönetici ve grup üyelikleri eşlenir. AD
grubu → rol eşlemesi yönetim ekranından yapılır. Senkronizasyon zamanlanmış
olarak ve talep üzerine çalışır; değişiklikler uygulanmadan önce kuru
çalıştırmayla önizlenebilir. AD'de devre dışı bırakılan veya silinen hesap
LMS'te pasifleşir ve oturumları sonlandırılır (§5.4/A9). Senkronizasyon
yalnızca AD kaynaklı rol atamalarını kaldırır; Admin'in elle verdiği rollere
dokunmaz. LDAP kütüphanesi F1'de seçilir.

**Yeni modüller.**

| Modül          | Sorumluluk                                                                     |
| -------------- | ------------------------------------------------------------------------------ |
| `directory`    | AD senkronizasyonu, grup → rol eşlemesi, departman, yönetici ilişkisi          |
| `catalog`      | Kategori, kurs, kurs sürümü, bölüm, ders                                       |
| `media`        | Video dönüştürme (HLS), oynatma listesi, imzalı bağlantılar                    |
| `enrollments`  | Kurs kaydı                                                                     |
| `progress`     | İzleme aralıkları, izleme oturumları, video ve kurs tamamlama hesabı           |
| `assessments`  | Bölüm sınavı, soru, deneme, deneme kuralı durum makinesi                       |
| `certificates` | Sertifika PDF'i, QR kodu, doğrulama, iptal                                     |

Önerilen eklemeler onaylanırsa `discussions` (F22) ve `paths` (F21) modülleri
gelir. Zorunlu eğitim ataması (F19) ayrı bir modül değil; `enrollments`
içinde `source = ASSIGNED` ve son tarihi dolu bir kayıttır.

**Kurs yapısı.** Doküman: Eğitim → Bölüm → Video(lar) → bölüm sonu sınavı.
Model bunu birebir izler: her bölümde sıralı dersler ve bölümün sonunda en
fazla bir sınav. Ders türü olarak video zorunlu; makale ve PDF ders türleri
öneri olarak eklenir. Geçme yüzdesi kurs düzeyinde tanımlanır, bölüm
sınavları bu değeri varsayılan olarak alır, eğitmen sınav bazında değiştirebilir
(§5.4/A13).

**Sınav kilidi ve deneme kuralı.** Her katılımcı-bölüm çifti için tek bir
durum makinesi:

```
KİLİTLİ        ── bölümün tüm videoları %100 izlendi ──────────────▶ AÇIK
AÇIK           ── geçti ──────────────────────────────────────────▶ GEÇTİ
AÇIK           ── kaldı, hakkı var ───────────────────────────────▶ AÇIK
AÇIK           ── kaldı, hakkı bitti ─────────────────────────────▶ YENİDEN_İZLEME
YENİDEN_İZLEME ── bölümün tüm videoları yeniden %100 izlendi ──────▶ AÇIK (haklar sıfırlanır, döngü +1)
```

Bütün geçişler `assessments` modülündeki tek bir fonksiyondan geçer; ikinci
bir kod yolu yoktur. Eski izleme ve deneme kayıtları silinmez, döngü
numarasıyla saklanır. Böylece rapor "kaçıncı denemede, kaçıncı döngüde geçti"
sorusunu cevaplayabilir. Hakkın kaç başarısızlıkta bittiği §5.4/A1'de.

**İzleme takibi.** Oynatıcı belirli aralıklarla (varsayılan 15 sn) izlenen
zaman aralıklarını sunucuya gönderir; sunucu aralıkları birleştirir.
Dokümandaki "%100 izlendi", izlenen aralıkların videonun tamamını kapsaması
demektir; oynatıcı ve bölüt yuvarlamaları için en fazla 2 saniyelik tolerans
tanınır. Hileye karşı sunucu bir kontrol daha yapar: bir sinyal, önceki
sinyalden bu yana geçen gerçek süre × izin verilen en yüksek oynatma hızından
daha uzun bir aralık bildiremez. İzlenen en uzak noktanın ötesine atlamak
varsayılan olarak kapalıdır (doküman: "ileri atlatma sınırlı"). Doküman
tamamen atlatmayı engellemenin zor olduğunu kabul ediyor; asıl kontrol
sunucudaki bu hesaptır, oynatıcıdaki engel yalnızca kullanıcı deneyimidir.
Raporlar için her izleme oturumu (video, başlangıç ve bitiş zamanı, izlenen
aralık) saklanır.

**Video: HLS.** Yüklenen video worker'da FFmpeg ile birden fazla kaliteye
(varsayılan 360p, 720p, 1080p; yapılandırılabilir) HLS formatında
dönüştürülür ([RFC 8216](https://datatracker.ietf.org/doc/html/rfc8216)).
Tarayıcıda [hls.js](https://github.com/video-dev/hls.js) (Apache-2.0)
uygulamayla paketlenir; Safari yerel HLS desteğini kullanır. Dönüştürme kendi
kuyruğunda varsayılan olarak tek eşzamanlı işle çalışır ve gerekirse aynı
veritabanına ve paylaşımlı depolamaya bağlanan ayrı bir sunucuda koşturulabilir.

**Video teslimi: uygulama yetkilendirir, Nginx dağıtır.** Doküman "CDN
destekli, token'lı erişim" diyor. On-prem'de CDN'in yerini Nginx alıyor. Her
oynatma listesi isteği uygulamaya gelir ve yetkilendirilir; uygulama listeyi,
her bölüt için kısa ömürlü imzalı bağlantılarla yeniden yazar. Bölütleri Nginx,
[`secure_link`](https://nginx.org/en/docs/http/ngx_http_secure_link_module.html)
modülüyle imzayı ve süreyi doğrulayarak doğrudan diskten verir. Saniyede
onlarca bölüt isteği Node.js sürecine hiç uğramaz. İmzalı bağlantı süresi
dolana kadar taşıyıcı jetondur; süre kısa tutulur (varsayılan 10 dakika) ve
oynatıcıda kullanıcı adı filigranı gösterilir. Ekran kaydını hiçbir web
uygulaması engelleyemez; filigran caydırır, korumaz.

**Kurs sürümleri.** Yayındaki sürüm değişmez. Eğitmen düzenlemeye başladığında
yeni bir taslak sürüm açılır. Sınav soruları da sürüme dâhildir; bir
katılımcı denemenin ortasındayken eğitmenin soruyu değiştirmesi o denemeyi
bozamaz. Dersler sürümler arasında sabit kimlik taşır; değişmeyen derslerdeki
ilerleme yeni sürüme aktarılır.

**Silme.** Kimsenin kaydolmadığı kurs silinebilir; kaydı veya sertifikası olan
kurs arşivlenir. Sertifikanın ve raporların dayandığı kayıt böylece kaybolmaz.

**Arama.** PostgreSQL tam metin arama: yerleşik `turkish` yapılandırması,
aksan duyarsızlık için `unaccent`, yazım hatası toleransı için `pg_trgm`
([sözlükler](https://www.postgresql.org/docs/16/textsearch-dictionaries.html),
[unaccent](https://www.postgresql.org/docs/16/unaccent.html),
[pg_trgm](https://www.postgresql.org/docs/16/pgtrgm.html)). Ayrı bir arama
motoru yok.

**Büyük dosya yükleme.** Birkaç GB'lık video tek bir HTTP isteğiyle
yüklenirse ağ kesintisinde her şey baştan başlar. Yükleme parçalı ve kaldığı
yerden devam edebilir olur; protokol F1'de seçilir.

**Sertifika.** Worker'da, uygulamayla paketlenmiş bir yazı tipiyle (Türkçe
karakterler için) PDF olarak üretilir. Sertifika numarası rastgele ve
tahmin edilemezdir; QR kodu iç ağdaki doğrulama sayfasına gider. PDF ve QR
kütüphaneleri F1'de seçilir (aday: pdf-lib, MIT).

**Şifreleme.** TLS her bağlantıda: tarayıcı ↔ Nginx, uygulama ↔ PostgreSQL
(veritabanı ayrı sunucudaysa), uygulama ↔ AD (LDAPS), uygulama ↔ SMTP
(STARTTLS). Veritabanında saklanan sırlar (SMTP ve LDAP servis hesabı
parolaları, SAML özel anahtarı) uygulama düzeyinde AES-256-GCM ile
şifrelenir. Disk düzeyinde şifreleme (LUKS) kurulum belgesinde önerilir.
Ad ve e-posta gibi kişisel alanların ayrıca şifrelenmesi §5.4/A11'de.

**Loglama.** Pino JSON logları stdout/journald'a yazılır; SIEM ajanı oradan
toplar veya syslog'a yönlendirilir. Parola, oturum çerezi, SAML yanıtı gibi
alanlar maskelenir (devralınan maskeleme listesi). İlke olarak
[OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
izlenir.

---

## 5. Özellik kapsamı

### 5.1 Udemy'deki temel işlevlerin karşılığı

| Udemy'de                                     | Bu platformda                                                         | Faz      |
| -------------------------------------------- | --------------------------------------------------------------------- | -------- |
| Kurs kataloğu, kategoriler, arama, filtreler | Aynı; görünürlük departman/grup bazında kısıtlanabilir                | F8       |
| Kurs tanıtım sayfası                         | Ne öğreneceksiniz, müfredat, süre, eğitmen                            | F8       |
| Bölüm/ders yapısı                            | Bölümde sıralı videolar ve bölüm sonu sınavı                          | F4       |
| Video oynatıcı                               | Kalite seçimi, hız, altyazı, klavye kısayolları, kaldığı yerden devam | F6       |
| İlerleme ve "öğrenmeye devam et"             | Aynı, sunucuda hesaplanır                                             | F9       |
| Sınavlar                                     | Bölüm sonu sınavı, geçme yüzdesi, deneme hakkı, yeniden izleme kuralı | F10      |
| Tamamlama sertifikası                        | PDF, benzersiz numara, QR kodu, doğrulama sayfası                     | F11      |
| Eğitmen paneli                               | Kurs oluşturucu, kendi kurslarının raporları                          | F4, F12  |
| Soru-cevap, duyurular, notlar, puanlar       | Öneri                                                                 | F22      |
| Ödevler                                      | Öneri                                                                 | F27      |

### 5.2 Kurum içi kullanım için önerdiğim eklemeler

Dokümanda olmayan ama kurumsal bir eğitim platformunda işe yarayacağını
düşündüğüm maddeler. "MVP'ye aldım" diye işaretlenenler ya bir doküman
isteğinin uygulama biçimi ya da mimari bir gereklilik; diğerleri ürün sahibinin
onayını bekliyor.

| #  | Ekleme                                    | Neden                                                                                                                                                                                                                       | Önerim             | Faz |
| -- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | --- |
| 1  | Kurs sürümleri                            | Kurs yayındayken düzenlenirse, devam eden sınav denemeleri ve verilmiş sertifikalar hangi içeriğe dayandığını kaybeder.                                                                                                    | MVP'ye aldım       | F7  |
| 2  | Denetim kaydında hash zinciri             | Dokümanın "dışarıdan manipülasyona kapalı log" isteğinin uygulaması. Veritabanı yöneticisi bir satırı değiştirse bile zincir kırılır ve tespit edilir.                                                                      | MVP'ye aldım       | F14 |
| 3  | Güvenli video teslimi ve filigran         | Dokümanın "view-only, token doğrulama" isteğinin on-prem karşılığı.                                                                                                                                                         | MVP'ye aldım       | F6  |
| 4  | KVKK araçları                             | Aydınlatma metni onayı, saklama süreleri, anonimleştirme, kişinin kendi verisini dışa aktarması ([6698 sayılı Kanun](https://www.mevzuat.gov.tr/mevzuatmetin/1.5.6698.pdf), md. 7, 10, 11). Dokümanın KVKK maddesinin uygulaması. | MVP'ye aldım | F13 |
| 5  | Erişilebilirlik                           | WCAG 2.2 AA hedefi ([W3C](https://www.w3.org/TR/WCAG22/)), WebVTT altyazı ([W3C](https://www.w3.org/TR/webvtt1/)), klavyeyle tam kullanılabilen oynatıcı.                                                                 | MVP'ye aldım       | F6, F18 |
| 6  | Zorunlu eğitim ataması ve son tarih       | Kurumsal platformun asıl işi: departmana, gruba veya yeni işe girenlere kuralla atama, hatırlatma, gecikmede yöneticiye bildirim. Doküman atamadan hiç söz etmiyor; yoksa kimin hangi eğitimi alması gerektiği takip edilemez. | Pilota al          | F19 |
| 7  | Periyodik yenileme                        | Bilgi güvenliği, KVKK ve İSG eğitimleri aralıklarla tekrarlanır. İSG eğitimini sağlamak 6331 sayılı Kanun'un 17. maddesiyle işverenin yükümlülüğü ([ÇSGB](https://csgb.gov.tr/Media/fldk2co0/6331_isgkanunu_tr.pdf)).    | Pilota al          | F19 |
| 8  | Kurs yayın onayı                          | Şirket adına yayımlanan içerik bir kontrolden geçer: eğitmen gönderir, eğitim yöneticisi onaylar veya düzeltme ister.                                                                                                      | Pilota al          | F7  |
| 9  | Yönetici ve eğitmen panoları              | Yönetici ekibinin eksik eğitimlerini, eğitmen kendi kursunda takılan katılımcıları (ör. yeniden izleme döngüsünde kalanları) görür.                                                                                        | Pilota al          | F20 |
| 10 | Öğrenme yolları                           | İşe başlama gibi sıralı kurs setleri, ön koşullar.                                                                                                                                                                          | Pilot sonrası      | F21 |
| 11 | Soru-cevap, duyurular, notlar, puanlar    | Udemy deneyiminin etkileşim tarafı.                                                                                                                                                                                         | Pilot sonrası      | F22 |
| 12 | SCORM 1.2 / 2004                          | Dışarıdan satın alınan hazır eğitimler çoğunlukla SCORM paketi olarak gelir. Çalışma zamanı: [scorm-again](https://github.com/jcputney/scorm-again) (MIT).                                                                | Soru (§10)         | F24 |
| 13 | Sınıf içi eğitimler                       | Kontenjan, bekleme listesi, `.ics` davet, yoklama.                                                                                                                                                                          | Pilot sonrası      | F25 |
| 14 | Eğitim pasaportu                          | Platform dışı eğitimlerin belgeyle kaydı; çalışan başına yıllık eğitim saati.                                                                                                                                               | Pilot sonrası      | F26 |
| 15 | Ödevler                                   | Dosya teslimi ve eğitmen puanlaması.                                                                                                                                                                                        | Pilot sonrası      | F27 |
| 16 | Eğitim değerlendirme anketleri            | Kurs sonu memnuniyet anketi, ön test/son test. Kirkpatrick modelinin ilk iki seviyesi ([Training Industry](https://trainingindustry.com/wiki/evaluation/the-kirkpatrick-model/)).                                        | Pilot sonrası      | F28 |
| 17 | Yetkinlik matrisi ve rozetler             | Kurs ↔ yetkinlik, pozisyon ↔ gerekli yetkinlik eşlemesi ve açık raporu. Liderlik tablosu varsayılan olarak kapalı.                                                                                                         | Pilot sonrası      | F29 |

### 5.3 İstek dokümanındaki maddeler

Her satır dokümandaki bir isteği ve plandaki karşılığını gösterir. "TC"
numaraları dokümandaki test senaryolarıdır; her biri ilgili fazda otomatik
bir teste dönüşür.

| #   | İstek (doküman)                                                                           | Plandaki karşılığı                                                                           | Faz           |
| --- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------- |
| D1  | Türkçe arayüz                                                                             | Arayüz tek dilli, Türkçe                                                                     | Tümü          |
| D2  | Admin manuel kullanıcı ekler ve siler                                                     | Yerel hesap oluşturma; silme yerine pasifleştirme (A9)                                       | F3            |
| D3  | AD/LDAP ile periyodik ve talep üzerine kullanıcı/grup senkronizasyonu                     | Zamanlanmış + talep üzerine senkronizasyon, kuru çalıştırma önizlemesi (TC2)                | F3            |
| D4  | AD grupları rollere otomatik eşlenir                                                      | AD grubu → rol eşleme ekranı                                                                 | F3            |
| D5  | LDAP bağlantısında LDAPS ve imzalama                                                      | LDAPS (636) veya StartTLS; DC'deki imzalama ve kanal bağlama ayarlarıyla kabul testi         | F3            |
| D6  | AD kullanıcılarının parolası LMS'te saklanmaz                                             | Entra ID SAML veya LDAP bind (A6)                                                            | F2, F3        |
| D7  | Ekran bazında görüntüle / düzenle / sil yetkileri; rol-izin matrisi                       | Devralınan RBAC + matris düzenleme ekranı                                                    | F2            |
| D8  | Yetki kontrolü hem arayüzde hem API'de (TC3, TC9)                                         | Menü yetkiye göre şekillenir; asıl kontrol her istekte sunucuda                             | F2, F14       |
| D9  | Eğitmen yalnızca kendi kurslarını düzenler, kendi kurslarının raporlarını görür           | Kaynak bazlı yetki kuralı                                                                    | F4, F12       |
| D10 | Kurs: başlık, açıklama, tarih, eğitmen, geçme yüzdesi; düzenlenir, gerekirse silinir (TC4) | Kurs modeli; kaydı olan kurs silinmez, arşivlenir                                           | F4            |
| D11 | Bölümler sıralanır, eklenip çıkarılır                                                     | Kurs oluşturucu                                                                              | F4            |
| D12 | Bölümde bir veya birden fazla video; başlık, açıklama, süre                               | Video dersi; süre `ffprobe`'dan otomatik                                                     | F4, F5        |
| D13 | Video LMS sunucusunda (HLS/DASH) veya OneDrive/SharePoint'te                              | Yerel yükleme → HLS. SharePoint: içe aktarma önerisi (A7)                                    | F5, F23       |
| D14 | Yalnızca izleme; indirme ve paylaşımı önleme, token doğrulama                             | İmzalı kısa ömürlü bağlantılar, indirme yok, filigran                                        | F6            |
| D15 | İleri atlatma sınırlı; izleme süresi ve oranıyla hile kontrolü                            | İleri sarma varsayılan kapalı; sunucuda aralık birleştirme ve gerçek süre kontrolü           | F6, F9        |
| D16 | Bölümdeki tüm videolar %100 izlenmeden sınav açılmaz (TC5)                                | Durum makinesi: KİLİTLİ → AÇIK                                                               | F9, F10       |
| D17 | Bölüm sonu sınavı; çoktan seçmeli; soru, şıklar, doğru cevap                              | Tek seçim, çoklu seçim, doğru/yanlış                                                         | F10           |
| D18 | Sınav geçme yüzdesini eğitmen ayarlar (ör. %80)                                           | Kurs düzeyinde varsayılan, sınav bazında değer (A13)                                        | F10           |
| D19 | Deneme hakkı varsayılan 3 (1 + 2), yönetici değiştirebilir                                | Sistem varsayılanı ve sınav bazında değer; değiştirme yetkisi Admin'de                      | F10           |
| D20 | Hak bitince bölüm videoları yeniden izlenir, hak sıfırlanır (TC6)                         | Durum makinesi: YENİDEN_İZLEME (A1)                                                          | F10           |
| D21 | Puan hesaplanıp kaydedilir                                                                | Puan sunucuda hesaplanır; istemciden gelen puan kabul edilmez (A8)                           | F10           |
| D22 | Tüm bölüm sınavları geçilince otomatik PDF sertifika (TC7)                                | Worker'da üretim                                                                             | F11           |
| D23 | Sertifikada ad, eğitim adı, tarih, benzersiz numara; isteğe bağlı QR / doğrulama          | QR kodu ve iç ağ doğrulama sayfası dâhil                                                     | F11           |
| D24 | Katılımcı sertifikasını indirir; Admin/Eğitmen kullanıcıların sertifikalarını görür       | İndirme yalnızca sahibine; görüntüleme Admin'e (tümü) ve Eğitmen'e (kendi kursları)          | F11           |
| D25 | Hangi video ne zaman izlendi, sınav denemeleri, puanlar, tekrarlar, sertifika tarihi (TC8) | İzleme oturumları ve deneme kayıtları; kullanıcı ilerleme raporu                             | F9, F10, F12  |
| D26 | Raporlar CSV ve JSON olarak dışa aktarılır; grafikler                                     | İkisi de; formül enjeksiyonu korumalı CSV                                                    | F12           |
| D27 | Kritik işlemler, başarısız girişler ve güvenlik olayları denetim kaydında                 | Devralınan denetim kaydı + güvenlik olayları                                                 | F2, F14       |
| D28 | Loglar manipülasyona kapalı; parola ve token loglanmaz                                    | Yalnızca eklemeye açık tablo + hash zinciri; maskeleme                                       | F14           |
| D29 | Loglar SIEM'e aktarılabilir                                                               | JSON log, journald/syslog yönlendirme belgesi                                                | F17           |
| D30 | Tüm trafik TLS; veritabanı bağlantısı şifreli                                             | Nginx TLS, PostgreSQL TLS, LDAPS, SMTP STARTTLS                                              | F17           |
| D31 | Önemli kişisel veri alanları AES-256 ile korunur                                          | Sırlar AES-256-GCM; kişisel alanların kapsamı A11'de                                         | F13           |
| D32 | Güçlü parola politikası, süreli yenileme                                                  | Devralınan parola politikası; süreli yenileme A10'da                                         | F14           |
| D33 | En az ayrıcalık; tahmin edilemez kimlikler                                                | Varsayılan rol en dar yetkili; birincil anahtarlar UUID                                      | F2            |
| D34 | SSO güvenliği: callback kontrolü, CSRF koruması, token ömrü                               | Devralınan SAML: RelayState doğrulama, tekrar oynatma koruması, oturum süresi                | F2            |
| D35 | Şifreli ve düzenli yedekler                                                               | Veritabanı ve video yedekleri şifreli                                                        | F16           |
| D36 | Oran sınırlama; WAF, güvenlik duvarı, IDS/IPS                                             | Uygulamada oran sınırlama; altyapı önlemleri için kurulum belgesinde öneri                   | F14, F17      |
| D37 | KVKK: silmede kişisel veri silinir veya anonimleştirilir (TC9)                            | Saklama süresi sonunda anonimleştirme                                                        | F13           |
| D38 | Geliştirme, test, üretim ortamları ayrı; CI/CD                                            | Ortam bazlı yapılandırma; GitHub Actions ile CI                                              | F2, F17       |
| D39 | Eşzamanlı kullanıcı yükünde kararlılık (TC10)                                             | Yük testi ve boyutlandırma                                                                   | F15           |

### 5.4 Dokümanla ayrıştığımız noktalar ve karar gerekenler

Her madde için varsayılan bir öneri yazdım. Ürün sahibi aksini söylemezse F1
sonunda bu varsayılanlarla ilerlenir.

#### A1 · Yeniden izleme kaç başarısızlıktan sonra?

Doküman burada kendi içinde çelişiyor. Yönetici özeti, varsayımlar ve TC6
"3 denemenin üçü de başarısız olunca" diyor; kabul kriteri ve raporlama
bölümü ise "iki başarısızlıktan sonra" diyor. Ayrıca yeniden izleme
döngüsünün bir üst sınırı olup olmadığı yazmıyor.

**Varsayılan:** Deneme hakkı bitince (varsayılan 3 deneme, üçü de başarısız)
yeniden izleme zorunlu. Döngü sayısı sınırsız; kaç döngü yaşandığı raporda ve
(onaylanırsa) eğitmen panosunda görünür.

#### A2 · Mikroservis değil, modüler monolit

Doküman ikisine de açık. On-prem bir kurulumda her ek servis; ayrı dağıtım,
ayrı izleme ve ayrı hata noktası demek. Modüller kod içinde katı sınırlarla
ayrılır, bu yüzden ileride bir parçayı (ör. video dönüştürme) ayırmak
gerekirse yapılabilir.

#### A3 · JWT değil, sunucu tarafı oturum

Gerekçesi §4/Oturum. Doküman "JWT veya benzeri" dediği için bu bir ayrışma
değil, bir tercih.

#### A4 · Bulut bileşenlerinin on-prem karşılıkları

Doküman yer yer Azure Blob/CDN, bulutta yedek, Kubernetes ve yük dengeleyici
öneriyor. Karşılıkları: yerel disk veya NFS + Nginx; şirket içi şifreli yedek;
Docker/Podman. Uygulama durumsuz olduğu için ileride Nginx arkasında birden
fazla kopya çalıştırılabilir, ama ilk sürüm tek sunucu için tasarlanır.

#### A5 · DRM yok

Doküman DRM'i MVP'de isteğe bağlı sayıyor ve örnek olarak Azure Media
Services'i gösteriyor. Bu servis 30 Haziran 2024'te kullanımdan kaldırıldı
([Microsoft Learn](https://learn.microsoft.com/azure/media-services/latest/azure-media-services-retirement)).
On-prem DRM için ayrı bir lisans sunucusu ve her DRM sistemi için ayrı lisans
anlaşması gerekir; iç eğitim videoları için bu yük orantısız. İmzalı
bağlantı ve filigran yeterli kabul edilir.

#### A6 · Kimlik doğrulama: SAML mı, LDAP bind mı?

Doküman ikisini de kabul ediyor. **Varsayılan:** Entra ID SAML. Kod hazır,
Entra'daki çok faktörlü doğrulama ve koşullu erişim kuralları da geçerli
olur. LDAP bind yalnızca Entra'nın kullanılmadığı bir ortam varsa eklenir.
Doküman ayrıca örnek olarak IdentityServer4'ü anıyor; bu ürün 13 Aralık 2022'de
destek dışı kaldı ([Duende](https://docs.duendesoftware.com/identityserver/upgrades/identityserver4-to-duende-identityserver-v7/))
ve bu mimaride ihtiyaç yok.

#### A7 · SharePoint/OneDrive

Doküman videonun SharePoint'te tutulup Microsoft Graph üzerinden
oynatılabileceğini söylüyor. Bunun üç yolu var:

1. **Doğrudan oynatma.** Sunucunun Graph'a sürekli erişmesi gerekir; bu, on-prem
   kısıtına sürekli bir istisna demek. Oynatıcı ve izleme takibi bizim
   kontrolümüz dışına çıkma riski taşır, ileri sarma engeli ve %100 kuralı
   zayıflar.
2. **İçe aktarma.** Eğitmen SharePoint'teki videoyu seçer, LMS dosyayı bir kez
   çeker ve yerelde HLS'e dönüştürür. Sonrasında video yerel yüklenmiş gibi
   davranır. Graph erişimi yalnızca içe aktarma anında gerekir ve yetki,
   açıkça atanan sitelerle sınırlı `Sites.Selected` iznine daraltılabilir
   ([Microsoft Learn](https://learn.microsoft.com/graph/permissions-selected-overview)).
3. **Hiç desteklememek.**

**Varsayılan:** Pilotta yalnızca yerel yükleme. SharePoint ihtiyacı netleşirse
ikinci yol (içe aktarma), F23 olarak.

#### A8 · Dokümandaki API örneklerinde iki güvenlik açığı

`POST /api/videos/{id}/watch` örneğinde istek gövdesinde `userId`,
`POST /api/quiz/{id}/attempt` örneğinde `userId` ve `score` var. Bu haliyle
herhangi bir kullanıcı, başka birinin adına izleme kaydı ve geçer not
yazabilir. Planda kullanıcı oturumdan alınır, puan sunucuda hesaplanır;
istemci yalnızca izlenen aralıkları ve cevaplarını gönderir (§2/6). API'nin
geri kalanı `API.md`'de bu kurala göre tasarlanır.

#### A9 · AD'den silinen kullanıcı LMS'ten silinmez, pasifleşir

Kabul kriteri "AD'den silinenler LMS'ten otomatik kaldırılmalı" diyor. Kaydı
hemen silmek; sertifikaları, sınav geçmişini ve denetim kayıtlarını da
götürür. Mevzuata bağlı eğitimlerde bu kayıtlar kanıttır. **Varsayılan:**
Kullanıcı anında pasifleşir, girişi ve oturumları kapanır, raporlarda
"ayrıldı" görünür. Kişisel verileri saklama süresi sonunda anonimleştirilir
(TC9 da "silinmiş veya anonimleştirilmiş" diyor).

#### A10 · Süreli parola yenileme

Doküman yerel hesaplar için süreli parola yenileme istiyor. NIST SP 800-63B-4
bunu açıkça yasaklıyor: parola yalnızca ele geçirildiğine dair bir belirti
varsa değiştirilmeye zorlanmalı
([NIST](https://pages.nist.gov/800-63-4/sp800-63b/authenticators)). Süreli
zorunlu değişim kullanıcıyı tahmin edilebilir parolalara itiyor.
**Varsayılan:** Süreli yenileme yok; uzunluk kuralı, yaygın parola listesi
kontrolü ve kilitleme var. Ürün sahibi yine de isterse ayar olarak eklenir.
Not: AD kullanıcılarının parolası LMS'te olmadığı için bu madde yalnızca
elle eklenen birkaç yerel hesabı etkiler.

#### A11 · Kişisel alanların AES-256 ile şifrelenmesi

Ad, soyad ve e-posta gibi alanları uygulama düzeyinde şifrelemek, bu alanlarda
arama ve sıralamayı bozar, ayrıca anahtar yönetimi getirir. Bir eğitim
platformunda hassas kişisel veri azdır. **Varsayılan:** Sırlar AES-256-GCM ile
şifrelenir; kişisel veriler disk şifrelemesi, TLS ve şifreli yedekle korunur.
Belirli bir alanın (ör. çalışan numarası) ayrıca şifrelenmesi gerekiyorsa
liste F1'de netleşir.

#### A12 · Katılımcı hangi kursları görür?

Doküman "kayıtlı olduğu kursları görür (veya tümü)" diyor ve kaydı kimin
yaptığını belirtmiyor. **Varsayılan:** Katalog, görünürlük kuralına uyan tüm
kursları gösterir; katılımcı kendisi kaydolabilir. Zorunlu atama (F19)
onaylanırsa atanan kurslar ayrıca öne çıkar.

#### A13 · Kursun geçme yüzdesi ile sınavın geçme yüzdesi

Doküman ikisini de tanımlıyor ama ilişkisini söylemiyor. **Varsayılan:** Kurs
değeri, o kurstaki sınavların varsayılanıdır; eğitmen bir sınav için farklı
değer girebilir. Kurs tamamlaması "tüm bölüm sınavları geçildi" demektir;
ayrıca bir kurs ortalaması hesaplanmaz.

#### A14 · Zaman çizelgesi

Dokümandaki 12,5 haftalık çizelge sıfırdan yazılan bir Flask uygulamasına göre
hazırlanmış ve videoyu yalnızca bir URL olarak ele alıyor. Bu planda kimlik
doğrulama aşamasının büyük kısmı devralındığı için kısalıyor; buna karşılık
HLS dönüştürme, güvenli teslim ve sunucu tarafı izleme takibi dokümanın
öngörmediği bir iş. Dokümandaki aşamaların plandaki karşılığı §7'deki
tabloda. Takvim, ekip yapısı netleşince (§10) çıkarılır.

---

## 6. Her fazın kuralları

1. Faza başlamadan [CLAUDE.md](./CLAUDE.md) ve işaret ettiği dokümanlar
   okunur. Mimariden sapmanın gerekçesi `ARCHITECTURE.md`'ye ADR olarak yazılır.
2. Faz şu koşullarla biter: uygulama çalışıyor, fazın testleri yazılmış ve
   **geçiyor**, migration'lar boş veritabanına sorunsuz uygulanıyor,
   TypeScript ve ESLint hatası yok, dokunulan ekranlarda konsol veya sunucu
   hatası yok, dört kırılım noktasında (telefon, tablet, dizüstü, geniş ekran)
   görünüm kontrol edilmiş, CI yeşil.
3. Dokümandaki kabul kriterleri ve TC1–TC10, ilgili fazın "bitti" koşuluna
   dâhildir ve otomatik teste dönüşür.
4. Her faz kısa bir raporla kapanır: ne yapıldı, hangi dosyalar değişti, hangi
   testler koştu ve sonucu, ne kaldı, hangi karar alındı.
5. Hiçbir şey sessizce atlanmaz. Yazıldığı gibi yapılamayan bir madde dile
   getirilir ve kayda geçer.

Boyut göreli iş miktarıdır: **S** küçük, **M** orta, **L** büyük.

---

## 7. Fazlar

| Kilometre taşı                   | Faz | Ad                                                           | Boyut | Kapsam |
| -------------------------------- | --- | ------------------------------------------------------------ | ----- | ------ |
| K0 · Temel                       | F1  | Mimari kararlar ve doküman seti                              | M     | MVP    |
|                                  | F2  | İskelet, altyapı devralma, ekran yetki matrisi, CI           | L     | MVP    |
|                                  | F3  | Active Directory senkronizasyonu ve kullanıcı yönetimi       | L     | MVP    |
| K1 · İçerik üretimi              | F4  | Kurs, bölüm ve video modeli; kurs oluşturucu                 | L     | MVP    |
|                                  | F5  | Video işleme hattı                                           | L     | MVP    |
|                                  | F6  | Video oynatma ve güvenli teslim                              | M     | MVP    |
|                                  | F7  | Kurs sürümleri ve yayın akışı                                | M     | MVP + öneri |
| K2 · Öğrenme ve ölçme            | F8  | Katalog ve arama                                             | M     | MVP    |
|                                  | F9  | Öğrenme ekranı ve izleme takibi                              | L     | MVP    |
|                                  | F10 | Bölüm sonu sınavları ve deneme kuralı                        | L     | MVP    |
|                                  | F11 | Sertifikalar                                                 | M     | MVP    |
|                                  | F12 | Raporlar ve aktivite kayıtları                               | M     | MVP    |
| K3 · Üretime hazırlık ve pilot   | F13 | KVKK, veri saklama ve şifreleme                              | M     | MVP    |
|                                  | F14 | Güvenlik sıkılaştırma ve denetim kaydı bütünlüğü             | M     | MVP    |
|                                  | F15 | Performans ve kapasite                                       | M     | MVP    |
|                                  | F16 | Şifreli yedekleme ve geri yükleme                            | S     | MVP    |
|                                  | F17 | Dağıtım, TLS ve log yönlendirme                              | M     | MVP    |
|                                  | F18 | Uçtan uca test, son UX cilası, pilot                         | M     | MVP    |
| K4 · Önerilen eklemeler          | F19 | Zorunlu eğitimler ve periyodik yenileme                      | L     | Öneri  |
|                                  | F20 | Yönetici ve eğitmen panoları                                 | M     | Öneri  |
|                                  | F21 | Öğrenme yolları                                              | M     | Öneri  |
|                                  | F22 | Soru-cevap, duyurular, notlar, puanlar                       | M     | Öneri  |
|                                  | F23 | SharePoint/OneDrive'dan video içe aktarma                    | M     | Karar (A7) |
|                                  | F24 | SCORM 1.2 / 2004                                             | L     | Öneri  |
|                                  | F25 | Sınıf içi eğitimler                                          | M     | Öneri  |
|                                  | F26 | Eğitim pasaportu                                             | M     | Öneri  |
|                                  | F27 | Ödevler                                                      | M     | Öneri  |
|                                  | F28 | Eğitim değerlendirme anketleri                               | S     | Öneri  |
|                                  | F29 | Yetkinlik matrisi ve rozetler                                | M     | Öneri  |

**MVP = K0 + K1 + K2 + K3**, yani dokümanın istediği her şey artı bunun güvenli
ve denetlenebilir çalışması için gereken parçalar. K4'teki fazlar ürün
sahibinin onayına bağlı. Benim önerim F19 ve F20'nin (ve onaylanırsa F7'deki
yayın onayının) pilottan önce K2'nin arkasına alınması; F19 olmadan
platform kimin hangi eğitimi alması gerektiğini bilemez.

**Dokümandaki aşamaların karşılığı:**

| Dokümandaki aşama                                 | Doküman süresi | Plandaki fazlar | Not                                                                                                             |
| ------------------------------------------------- | -------------- | --------------- | --------------------------------------------------------------------------------------------------------------- |
| 1 · Gereksinim analizi ve mimari                  | 2 hafta        | F1              |                                                                                                                 |
| 2 · Kullanıcı yönetimi, AD/LDAP, kimlik doğrulama | 3 hafta        | F2, F3          | Kimlik doğrulama, oturum, RBAC ve denetim kaydı devralınıyor; asıl yeni iş AD senkronizasyonu.                  |
| 3 · Kurs, bölüm, video; SharePoint prototipi      | 2 hafta        | F4–F7           | HLS dönüştürme ve güvenli teslim dokümanın tahmininde yok; SharePoint F23'e ayrıldı (A7).                       |
| 4 · Quiz ve sertifika                             | 2 hafta        | F8–F11          | Katalog ve öğrenme ekranı dokümanda ayrı bir aşama değil; burada sınavın ön koşulu olduğu için bu aşamada.      |
| 5 · Raporlama ve loglama                          | 1,5 hafta      | F12             | Log bütünlüğü F14'te.                                                                                           |
| 6 · Test, güvenlik, üretime hazırlık              | 2 hafta        | F13–F18         |                                                                                                                 |

---

### K0 · Temel

#### F1 · Mimari kararlar ve doküman seti — M

**Hedef:** Kod yazmadan önce her önemli kararın yazılı olması.

**Kapsam:**
- `ARCHITECTURE.md` (katmanlar, modüller, ADR'ler, devralınan modüllerin kaynak commit'i), `DATABASE.md`, `AUTHENTICATION.md`, `API.md`, `UI_UX_SPEC.md` (iki ana ekran: kurs oluşturucu ve öğrenme ekranı), `SECURITY.md`, `CONFIGURATION.md`, `DEPLOYMENT.md`, `BACKUP_RESTORE.md`
- ADR'ler: HLS ve kalite merdiveni, Nginx `secure_link`, parçalı yükleme protokolü, kurs sürüm modeli, sınav durum makinesi, ilerleme hesabı, JWT yerine sunucu oturumu, LDAP kütüphanesi, PDF ve QR kütüphanesi, şifreleme kapsamı, devralma yöntemi
- `API.md`: dokümandaki uç noktaların karşılığı, A8'deki düzeltmelerle
- §5.4 ve §10'daki kararların kapanması

**Bitti sayılır:** Dokümanlar ürün sahibince okunmuş; A1–A14 için karar
verilmiş veya varsayılan kabul edilmiş.

#### F2 · İskelet, altyapı devralma, ekran yetki matrisi, CI — L

**Hedef:** Giriş yapılabilen, yetki matrisi çalışan, CI'ı yeşil, boş ama sağlam bir uygulama.

**Kapsam:**
- §3'teki modüllerin kopyalanması; gönderiye özgü kodun temizlenmesi; `certificates` → `tls`
- Ekran × işlem izinleri: her ekran için görüntüle, düzenle, sil anahtarları
- Rol × izin matrisini düzenleyen yönetim ekranı
- Temel roller (Admin, Eğitmen, Katılımcı) ve izinlerinin tohum verisi; varsayılan rol en dar yetkili olan
- Türkçe uygulama kabuğu; menü yalnızca görüntüleme izni olan ekranları gösterir
- CI (GitHub Actions): lint, tip kontrolü, birim testleri, PostgreSQL servis konteyneriyle e2e testleri
- Geliştirme, test ve üretim yapılandırmalarının ayrılması

**Bitti sayılır:** Devralınan testler bu depoda geçiyor; yerel giriş ve SAML
(test IdP'si ile) çalışıyor; Katılımcı yönetim ekranının adresine doğrudan
gidince 403 alıyor (TC3); matristeki değişiklik bir sonraki istekte geçerli ve
denetim kaydında; CI her push'ta çalışıyor.

#### F3 · Active Directory senkronizasyonu ve kullanıcı yönetimi — L

**Hedef:** AD'deki kullanıcıların doğru rollerle LMS'te olması, AD'de kapatılanın LMS'te de kapanması.

**Kapsam:**
- Admin'in elle kullanıcı eklemesi, düzenlemesi, pasifleştirmesi (TC1)
- LDAPS/StartTLS bağlantı ayarları yönetim ekranından; "bağlantıyı test et" düğmesi
- Öznitelik eşleme: `objectGUID`, ad, soyad, e-posta, departman, unvan, yönetici, grup üyelikleri
- AD grubu → rol eşleme ekranı; rol atamasının kaynağı (AD veya elle) saklanır
- Zamanlanmış ve talep üzerine senkronizasyon; kuru çalıştırma önizlemesi; senkronizasyon geçmişi ve hata raporu
- Devre dışı bırakılan veya silinen hesap → pasif, oturumları sonlandırılır (A9)
- SAML ile giriş yapan kullanıcının AD kaydıyla eşleşmesi (eşleşme anahtarı müşterinin Entra yapılandırmasına göre belirlenir)
- A6 kararı LDAP bind ise: LDAP bind girişi

**Bitti sayılır:** Samba AD DC test konteynerine karşı entegrasyon testleri
geçiyor: yeni kullanıcı doğru rolle geliyor, devre dışı bırakılan pasifleşiyor
ve oturumu düşüyor, gruptan çıkarılanın AD kaynaklı rolü kalkıyor ama elle
verilen rolü kalıyor (TC2). Servis hesabı parolası loglarda görünmüyor,
veritabanında şifreli. Müşterinin AD'sinde, domain controller'ların imzalama
ve kanal bağlama ayarlarıyla kabul testi yapılmış.

---

### K1 · İçerik üretimi

#### F4 · Kurs, bölüm ve video modeli; kurs oluşturucu — L

**Hedef:** Eğitmenin uçtan uca bir kurs taslağı hazırlayabilmesi.

**Kapsam:**
- Varlıklar: `Category`, `Course` (başlık, açıklama, eğitmen, oluşturma tarihi, geçme yüzdesi, kapak, kazanımlar, seviye), `CourseVersion`, `Section`, `Lesson`, bölüm sınavı yeri
- Ders türleri: video; öneri olarak makale ve PDF
- Kurs oluşturucu: bölüm ekleme, çıkarma, sürükle-bırak sıralama; bölüme video ekleme ve sıralama; katılımcı gözüyle önizleme
- Sahiplik: kursu oluşturan eğitmen ve eklediği ortak eğitmenler
- Silme kuralı: kayıt yoksa sil, varsa arşivle
- Kurs görünürlüğü: herkese, belirli departmanlara veya gruplara
- Kategori yönetimi

**Bitti sayılır:** TC4 geçiyor; başka bir eğitmen kursu API'den dahi
düzenleyemiyor; kayıtlı katılımcısı olan kurs silinemiyor, arşivleniyor.

#### F5 · Video işleme hattı — L

**Hedef:** Yüklenen her videonun güvenle, arka planda HLS'e dönüşmesi.

**Kapsam:**
- Parçalı ve devam ettirilebilir yükleme; boyut ve süre sınırları yapılandırmayla
- `ffprobe` doğrulaması; bozuk veya desteklenmeyen dosya reddedilir; süre otomatik okunur
- Worker'da FFmpeg ile HLS dönüştürme; kapak karesi
- Durum takibi: `UPLOADED → PROCESSING → READY | FAILED`; eğitmen ekranında ilerleme ve hata mesajı
- WebVTT altyazı yükleme
- Orijinal dosyanın saklanıp saklanmayacağı ayarı (varsayılan: sakla, yeniden dönüştürme için)
- Geçici dosya ve yarım kalmış yükleme temizliği

**Bitti sayılır:** 1 GB'lık test videosu dönüşüyor; bozuk dosya reddediliyor;
worker dönüştürmenin ortasında öldürülünce iş yeniden alınıp tamamlanıyor;
dönüştürme süresi referans sunucuda ölçülüp `DEPLOYMENT.md`'ye yazılmış.

#### F6 · Video oynatma ve güvenli teslim — M

**Hedef:** Hızlı, erişilebilir, yetkisiz erişime kapalı oynatma.

**Kapsam:**
- Oynatıcı: hls.js, kalite seçimi, oynatma hızı (üst sınır yapılandırmayla), altyazı, klavye kısayolları, tam ekran, kaldığı yerden devam
- İzlenen en uzak noktanın ötesine atlama engeli (varsayılan açık, kurs bazında kapatılabilir)
- Oynatma listesi uç noktası: yetkilendirme + imzalı bölüt bağlantıları
- Nginx `secure_link` yapılandırması; kullanılan Nginx imajında modülün varlığı `nginx -V` ile doğrulanır
- Oynatıcı üzerinde kullanıcı adı filigranı
- İndirme düğmesi yok, sağ tık menüsü kapalı

**Bitti sayılır:** Süresi dolmuş bağlantı 403 dönüyor; kursa kayıtlı olmayan
kullanıcı oynatma listesini alamıyor; tüm kontroller klavyeyle kullanılabiliyor
(axe temiz); Playwright ile oynat-durdur-devam et senaryosu geçiyor.

#### F7 · Kurs sürümleri ve yayın akışı — M

**Hedef:** Yayındaki içeriğin değişmemesi ve her değişikliğin izlenebilmesi.

**Kapsam:**
- Yayındaki sürüm değişmez; düzenleme yeni bir taslak sürüm açar; sınav soruları sürüme dâhil
- Değişmeyen derslerde ilerlemenin yeni sürüme taşınması
- Durum makinesi. Yayın onayı (öneri §5.2/8) kabul edilirse: `DRAFT → IN_REVIEW → CHANGES_REQUESTED | APPROVED → PUBLISHED → ARCHIVED`. Edilmezse: `DRAFT → PUBLISHED → ARCHIVED`, eğitmen kendisi yayımlar. Her iki durumda da tek bir durum makinesi.
- Önceki sürümle karşılaştırma (eklenen, silinen, değişen dersler ve sorular)

**Bitti sayılır:** Yayındaki sürüm API'den değiştirilemiyor; denemesi süren
katılımcı denemeyi eski sürümün sorularıyla bitiriyor; her geçiş için birim
testi var ve her geçiş denetim kaydında.

---

### K2 · Öğrenme ve ölçme

#### F8 · Katalog ve arama — M

**Kapsam:** Ana sayfa (devam eden kurslar, kayıtlı kurslar, yeni kurslar),
kategori sayfaları, filtreler, kurs tanıtım sayfası, Türkçe tam metin arama,
kursa kayıt (A12).

**Bitti sayılır:** Türkçe karakter testleri geçiyor ("is guvenligi" araması
"İş Güvenliği" kursunu buluyor; "ı/I" ve "i/İ" dönüşümleri doğru); görünürlük
kısıtı aramada da uygulanıyor.

#### F9 · Öğrenme ekranı ve izleme takibi — L

Ürünün ana ekranı; tasarımı `UI_UX_SPEC.md`'de ayrıntılı olarak tanımlanır.

**Kapsam:**
- Öğrenme ekranı: solda müfredat ve ilerleme, ortada ders içeriği, altta genel bakış ve kaynaklar sekmeleri; bölüm sınavının kilitli/açık/yeniden izleme durumu müfredatta görünür
- İzleme sinyali, aralık birleştirme, gerçek süre kontrolü, %100 kuralı (§4)
- İzleme oturumlarının kaydı (video, başlangıç, bitiş, izlenen aralık)
- Bölüm videoları tamamlanınca sınav kilidinin açılması
- "Öğrenmeye devam et" ve son konumdan açılış

**Bitti sayılır:** TC5 geçiyor; istemciden gönderilen sahte veya gerçek
süreden uzun aralıklar tamamlama saymıyor; sayfa yenilenince ilerleme
kaybolmuyor; iki sekmede aynı kurs açıkken ilerleme bozulmuyor.

#### F10 · Bölüm sonu sınavları ve deneme kuralı — L

**Kapsam:**
- Soru türleri: tek seçim, çoklu seçim, doğru/yanlış
- Soru ve şık sırasını karıştırma seçeneği
- Geçme yüzdesi (eğitmen); azami deneme sayısı (varsayılan 3; sistem varsayılanını ve sınav bazında değeri yalnızca Admin değiştirir)
- §4'teki durum makinesi; döngü numarası
- Puan sunucuda hesaplanır; doğru cevaplar deneme bitmeden hiçbir API yanıtında yer almaz
- Aynı anda tek açık deneme
- Sonuç ekranı: geçti/kaldı, puan, kalan hak, gerekiyorsa yeniden izleme mesajı

**Bitti sayılır:** TC6 geçiyor; durum makinesinin her geçişi için birim testi
var; istekte gönderilen puan alanı yok sayılıyor; başka kullanıcı adına deneme
gönderilemiyor; yeniden izleme tamamlanmadan yeni deneme açılamıyor.

#### F11 · Sertifikalar — M

**Kapsam:**
- Tüm bölüm sınavları geçilince (sınavı olmayan bölümde tüm videolar izlenince) worker'da otomatik üretim
- İçerik: ad soyad, eğitim adı, veriliş tarihi, benzersiz numara, QR kodu
- Yönetimden düzenlenen şablon (logo, imza görseli, metin)
- İndirme yalnızca sahibine; görüntüleme Admin'e (tümü) ve Eğitmen'e (kendi kursları)
- Numara veya QR ile doğrulama sayfası (iç ağda, giriş yapmış kullanıcıya)
- Gerekçeli iptal (Admin)

**Bitti sayılır:** TC7 geçiyor; Türkçe karakterler PDF'te doğru; numara
benzersizliği veritabanı kısıtıyla güvence altında; başkasının sertifikası
indirilemiyor (IDOR testi); iptal edilen sertifika doğrulamada "geçersiz"
görünüyor.

#### F12 · Raporlar ve aktivite kayıtları — M

**Kapsam:**
- Kullanıcı ilerleme raporu: kurs, bölüm, izlenen videolar ve zamanları, sınav denemeleri, puanlar, döngü sayısı, sertifika tarihi
- Kurs raporu: kayıt, tamamlama, bölüm bazında takılma noktaları, "kaçıncı denemede geçti" dağılımı
- Sertifika raporu: kim, hangi sertifikayı, ne zaman
- Filtreler, grafikler, CSV ve JSON dışa aktarma
- Eğitmen yalnızca kendi kurslarının raporlarını görür

**Bitti sayılır:** TC8 geçiyor; sayılar sabit test verisiyle beklenen
değerlerle eşleşiyor; CSV formül enjeksiyonu koruması geçiyor; Eğitmen başka
bir kursun raporunu API'den de alamıyor.

---

### K3 · Üretime hazırlık ve pilot

#### F13 · KVKK, veri saklama ve şifreleme — M

**Kapsam:** İlk girişte aydınlatma metni ve onay kaydı; saklama politikaları;
pasif kullanıcının kişisel verisinin süre sonunda anonimleştirilmesi (A9);
kişinin kendi öğrenme kayıtlarını dışa aktarabilmesi; sırların AES-256-GCM ile
şifrelenmesi, anahtarın dosyadan okunması ve anahtar yenileme prosedürü; A11
kararına göre alan düzeyinde şifreleme.

**Bitti sayılır:** TC9'un KVKK kısmı geçiyor; anonimleştirmeden sonra
raporlardaki toplamlar değişmiyor; saklama süreleri hukuk ekibiyle teyit
edilmiş.

#### F14 · Güvenlik sıkılaştırma ve denetim kaydı bütünlüğü — M

**Kapsam:** `SECURITY.md` tehdit tablosunun baştan sona taranması; IDOR
testleri (başkasının izleme kaydı, denemesi, sertifikası, raporu); oran
sınırlama (giriş, sınav gönderimi, izleme sinyali); CSP; denetim kaydına hash
zinciri ve zinciri doğrulayan komut; başarısız giriş ve yetki reddi
olaylarının kaydı; parola politikası (A10); SQL enjeksiyonu testleri; kontrol
listesi için [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/).

**Bitti sayılır:** TC9 geçiyor; zincirde bir satır elle değiştirildiğinde
doğrulama komutu kırılan yeri gösteriyor; tehdit tablosundaki her satırın
karşılığında bir test veya yazılı gerekçe var.

#### F15 · Performans ve kapasite — M

**Kapsam:** Eşzamanlı izleyici ve sınav gönderimi yük testi (k6 veya
autocannon), veritabanı indeks gözden geçirmesi, depolama ve bant genişliği
hesabı (§8), şube/VPN kullanıcıları için düşük kalite varsayılanı.

**Bitti sayılır:** TC10 geçiyor; hedef eşzamanlı kullanıcı sayısı (§10)
referans sunucuda sorunsuz; sonuçlar ve boyutlandırma tablosu
`DEPLOYMENT.md`'de.

#### F16 · Şifreli yedekleme ve geri yükleme — S

**Kapsam:** Veritabanı yedeği devralınan betikle; video deposu için artımlı
dosya yedeği; yedeklerin şifrelenmesi; geri yükleme tatbikatı.

**Bitti sayılır:** Boş bir sunucuya şifreli yedekten gerçek bir geri yükleme
yapılmış; adımlar `BACKUP_RESTORE.md`'de.

#### F17 · Dağıtım, TLS ve log yönlendirme — M

**Kapsam:** `install.sh` / `update.sh` uyarlaması; Nginx (`secure_link`, büyük
yükleme sınırları, zaman aşımları, oran sınırlama); PostgreSQL TLS; systemd
birimleri; dönüştürme worker'ının ayrı sunucuda çalıştırılma seçeneği;
internetsiz kurulum için imaj aktarımı (`docker save` / `load`); SIEM'e log
yönlendirme belgesi; altyapı ekibi için güvenlik duvarı, WAF ve IDS önerileri.

**Bitti sayılır:** Temiz bir Ubuntu 24.04 sunucuya Docker ve Podman ile kurulum
belgedeki adımlarla çalışıyor; tüm bağlantılarda TLS doğrulanmış.

#### F18 · Uçtan uca test, son UX cilası, pilot — M

**Kapsam:** Tam iş akışı e2e testi: Admin AD'yi senkronize eder → Eğitmen kurs
hazırlar ve yayımlar → Katılımcı videoları izler → sınavdan üç kez kalır →
videoları yeniden izler → geçer → sertifika üretilir → raporda görünür. Axe
erişilebilirlik taraması; boş, yükleniyor ve hata durumları; metin gözden
geçirmesi; pilot grupla kullanım.

**Bitti sayılır:** TC1–TC10'un tamamı otomatik testlerde geçiyor; pilot geri
bildirimi toplanmış ve K4 sıralaması buna göre güncellenmiş.

---

### K4 · Önerilen eklemeler (onaya bağlı)

#### F19 · Zorunlu eğitimler ve periyodik yenileme — L

Departman, grup, pozisyon veya "yeni işe giren" kuralıyla atama; elle toplu
atama; gerekçeli muafiyet; mutlak veya göreli son tarih; T-7 ve T-1
hatırlatmaları; gecikmede çalışana ve yöneticisine bildirim; sertifika süresi
dolmadan yeni atama. Bitti: kural motoru deterministik testlerle doğrulanmış;
zamanlayıcı iki kez tetiklense de mükerrer atama oluşmuyor; pasif kullanıcıya
hatırlatma gitmiyor.

#### F20 · Yönetici ve eğitmen panoları — M

Yönetici: ekibin eksik ve geciken eğitimleri, tek tıkla hatırlatma. Eğitmen:
kurs bazında kayıt ve tamamlama, takılınan bölümler, yeniden izleme
döngüsündeki katılımcılar. Bitti: yönetici yalnızca kendi ekibini (ve alt
ekiplerini) görüyor.

#### F21 · Öğrenme yolları — M

Sıralı kurs setleri, ön koşullar, yol ilerlemesi ve sertifikası.

#### F22 · Soru-cevap, duyurular, notlar, puanlar — M

Ders bazında soru-cevap, kurs duyuruları, videoda zaman damgalı kişisel
notlar, moderasyonlu puan ve yorum.

#### F23 · SharePoint/OneDrive'dan video içe aktarma — M

A7 kararı "içe aktarma" olursa: `Sites.Selected` izinli Graph bağlantısı,
eğitmenin video seçmesi, dosyanın bir kez çekilip F5 hattına verilmesi.

#### F24 · SCORM 1.2 / 2004 — L

ZIP doğrulama (zip-slip, sıkıştırma bombası, boyut), manifest okuma, ayrı ve
kısıtlı bir yoldan sunma (iframe sandbox, ayrı CSP), scorm-again çalışma
zamanı, tamamlamanın ve puanın platform ilerlemesine yansıması. Şirketin
elindeki gerçek paketlerle test edilir.

#### F25 · Sınıf içi eğitimler — M

Oturumlar, kontenjan, bekleme listesi, `.ics` davet, yoklama, katılımın
tamamlamaya sayılması.

#### F26 · Eğitim pasaportu — M

Platform dışı eğitimin belgeyle girilmesi, onay, yıllık eğitim saati.

#### F27 · Ödevler — M

Dosya teslimi, rubrik, eğitmen puanlama kuyruğu, geri bildirim.

#### F28 · Eğitim değerlendirme anketleri — S

Kurs sonu anket şablonları, ön test/son test karşılaştırması.

#### F29 · Yetkinlik matrisi ve rozetler — M

Yetkinlik tanımları ve eşlemeleri, açık raporu, isteğe bağlı rozetler.

---

## 8. Kapasite ve boyutlandırma (ön hesap)

Bu rakamlar varsayımdır; F5 ve F15'te gerçek ölçümle değiştirilir.

**Depolama.** Kalite merdiveni 1080p ≈ 5 Mbps, 720p ≈ 2,8 Mbps, 360p ≈ 0,8 Mbps
kabul edilirse bir saatlik video yaklaşık 3,9 GB HLS çıktısı üretir
(8,6 Mbps × 3.600 sn ≈ 3.870 MB). 100 saatlik içerik ≈ 390 GB; orijinal
dosyalar saklanırsa bunun üzerine eklenir.

**Bant genişliği.** 200 kişi aynı anda 720p izlerse sunucu çıkışı yaklaşık
560 Mbps olur (200 × 2,8 Mbps). Merkez ofisin yerel ağında sorun değildir;
şube ve VPN bağlantılarında darboğaz olabilir.

**İşlemci.** Dönüştürme süresi işlemciye ve FFmpeg ön ayarına göre çok
değişir; F5'te referans sunucuda ölçülür.

---

## 9. Risk kaydı

| Risk                                                                                    | Önlem                                                                                                                                         |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Dokümandaki çelişkiler (A1, A12, A13) yanlış yorumlanır                                 | Her biri için yazılı varsayılan; F1 sonunda ürün sahibinin onayı.                                                                             |
| AD'deki departman, unvan ve yönetici alanlarının boş veya tutarsız olması               | F3'te kuru çalıştırma raporu eksik alanları gösterir; raporlar boş departmanı ayrı kategori olarak işler.                                     |
| Domain controller'larda zorunlu LDAP imzalama ve kanal bağlama ayarları ([Microsoft Learn](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/ldap-signing)) | LDAPS ile bağlanılır; F3'te müşterinin DC ayarlarıyla kabul testi.                                                                              |
| Katılımcının yeniden izleme döngüsünde takılı kalması                                    | Döngü sayısı raporda; F20 onaylanırsa eğitmen panosunda uyarı.                                                                                |
| Video işleme ve depolamanın mütevazı bir sunucuyu zorlaması                             | Dönüştürme yalnızca worker'da, sınırlı eşzamanlılıkla; ayrı sunucu seçeneği; boyutlandırma belgesi.                                           |
| Şube/VPN kullanıcılarında bant genişliği                                                | Düşük kalite varsayılanı, uyarlamalı akış.                                                                                                     |
| İmzalı bağlantının süre dolana kadar paylaşılabilmesi; ekran kaydının engellenememesi    | Kısa ömür, filigran; sınırlar ürün sahibine açıkça söylendi.                                                                                  |
| SharePoint entegrasyonunun on-prem kısıtını delmesi                                     | Varsayılan olarak yok; gelirse yalnızca içe aktarma ve `Sites.Selected` (A7).                                                                 |
| Dokümandaki yığından (Flask) ayrılmanın kabul görmemesi                                 | Gerekçe §4'te; F1'de onay.                                                                                                                    |
| Mevzuata bağlı eğitimlerin (ör. İSG) çevrim içi verilebilme koşulları                   | Hangi eğitimlerin platformdan verileceği İSG uzmanı ve hukukla teyit edilir.                                                                  |
| Devralınan kodun iki depoda ayrışması                                                   | Kaynak commit kaydı; güvenlik düzeltmeleri iki depoya birlikte uygulanır.                                                                     |
| Kapsamın yapay zekâ, ödeme veya dış pazaryerine kayması                                 | Üçü de kapsam dışı; böyle bir istek görev değil, şartname değişikliğidir.                                                                     |
| İnternetsiz ortamda `npm install`                                                       | İmaj, kayıt defterine erişimi olan bir makinede üretilip taşınır.                                                                             |

---

## 10. Açık sorular

Karar bekleyenler (varsayılanları §5.4'te):

1. **A1** · Yeniden izleme kaç başarısızlıktan sonra? Döngü sınırı var mı?
2. **A6** · Giriş Entra ID SAML ile mi, LDAP bind ile mi?
3. **A7** · SharePoint/OneDrive: hiç, içe aktarma, doğrudan oynatma?
4. **A10** · Süreli parola yenileme gerçekten isteniyor mu?
5. **A11** · Ayrıca şifrelenmesi gereken kişisel alan var mı?
6. **A12** · Katılımcı tüm kursları mı görür, yalnızca kayıtlı olduklarını mı?
7. **§5.2** · Önerilen eklemelerden hangileri pilota girsin? Özellikle zorunlu
   eğitim ataması (F19), panolar (F20) ve yayın onayı (F7).
8. **Teknoloji** · Dokümandaki Flask örneği yerine mevcut TypeScript yığınıyla
   devam etmek kabul mü?

Bilgi gerekenler:

9. **Ölçek.** Toplam çalışan sayısı, aynı anda video izleyecek en fazla kişi,
   şube veya VPN üzerinden bağlananların oranı.
10. **AD ve Entra.** Şirkette Entra ID kullanılıyor mu (hibrit)? AD'de
    departman, unvan ve yönetici alanları dolu mu?
11. **SCORM.** Satın alınmış SCORM eğitim paketi var mı?
12. **Mevzuata bağlı eğitimler.** İSG, KVKK, bilgi güvenliği eğitimleri bu
    platformdan mı verilecek?
13. **Ekip.** Geliştirmeyi kim yapacak, takvim hangi kapasiteye göre çıkarılacak?

Kapananlar: istek dokümanı okundu; ürüne yapay zekâ özelliği eklenmeyecek
(doküman istemiyor); arayüz Türkçe; Entra'da olmayan kullanıcılar Admin
tarafından elle eklenir; organizasyon verisi AD'den gelir.

---

## 11. Ürün için "bitti" tanımı

MVP kapsamındaki tüm fazlar tamamlanmış; dokümandaki kabul kriterlerinin ve
TC1–TC10'un tamamı otomatik testlerde geçiyor; migration'lar boş veritabanına
uygulanıyor; CI yeşil; `DEPLOYMENT.md`'deki adımlarla temiz bir sunucuya Docker
ve Podman kurulumu çalışıyor; `BACKUP_RESTORE.md`'deki geri yükleme tatbikatı
başarılı; pilot grup uçtan uca akışı gerçek kullanıcılarla tamamlamış.

---

## 12. Kaynaklar

- İstek dokümanı: [docs/istek-dokumani.md](./docs/istek-dokumani.md)
- HLS: [RFC 8216 — HTTP Live Streaming](https://datatracker.ietf.org/doc/html/rfc8216)
- [hls.js](https://github.com/video-dev/hls.js) — tarayıcıda HLS oynatma, Apache-2.0
- [Nginx `ngx_http_secure_link_module`](https://nginx.org/en/docs/http/ngx_http_secure_link_module.html)
- PostgreSQL 16: [metin arama sözlükleri](https://www.postgresql.org/docs/16/textsearch-dictionaries.html), [unaccent](https://www.postgresql.org/docs/16/unaccent.html), [pg_trgm](https://www.postgresql.org/docs/16/pgtrgm.html)
- [Microsoft Learn — LDAP imzalama](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/ldap-signing)
- [Microsoft Learn — Microsoft Graph "Selected" izinleri](https://learn.microsoft.com/graph/permissions-selected-overview)
- [Microsoft Learn — Azure Media Services kullanımdan kaldırma rehberi](https://learn.microsoft.com/azure/media-services/latest/azure-media-services-retirement)
- [Microsoft Learn — Entra ID SAML token taleplerini özelleştirme](https://learn.microsoft.com/en-us/entra/identity-platform/saml-claims-customization)
- [Duende — IdentityServer4'ten yükseltme (IdentityServer4'ün destek sonu)](https://docs.duendesoftware.com/identityserver/upgrades/identityserver4-to-duende-identityserver-v7/)
- [NIST SP 800-63B-4 — Authenticators](https://pages.nist.gov/800-63-4/sp800-63b/authenticators)
- [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
- [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/)
- [scorm-again](https://github.com/jcputney/scorm-again) — SCORM 1.2 / 2004 çalışma zamanı, MIT
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/) ve [WebVTT](https://www.w3.org/TR/webvtt1/) — W3C
- [6698 sayılı Kişisel Verilerin Korunması Kanunu](https://www.mevzuat.gov.tr/mevzuatmetin/1.5.6698.pdf)
- [6331 sayılı İş Sağlığı ve Güvenliği Kanunu](https://csgb.gov.tr/Media/fldk2co0/6331_isgkanunu_tr.pdf) — ÇSGB
- [Kirkpatrick modeli — Training Industry](https://trainingindustry.com/wiki/evaluation/the-kirkpatrick-model/)
