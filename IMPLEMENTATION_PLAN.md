# IMPLEMENTATION_PLAN.md — Kurum İçi Eğitim Platformu

Bu belge ürünün ne olduğunu, hangi sırayla inşa edileceğini ve her adımın ne
zaman "bitti" sayılacağını tanımlar. Kod yazılmadan önce okunur, her faz
kapandığında güncellenir.

**Durum:** F1–F15 tamamlandı. F16 sırada.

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

| Rol               | Kaynak  | Ne yapar                                                                                                                   |
| ----------------- | ------- | -------------------------------------------------------------------------------------------------------------------------- |
| Katılımcı         | Doküman | Kursları izler, bölüm sonu sınavlarına girer, sertifikasını indirir.                                                       |
| Eğitmen           | Doküman | Kurs, bölüm, video ve sınav oluşturur. Yalnızca kendi kurslarını düzenler ve kendi kurslarının raporlarını görür.          |
| Admin             | Doküman | Kullanıcı, grup, rol ve yetki yönetimi, AD/LDAP senkronizasyonu, eğitim ataması, tüm kurslar ve raporlar, sistem ayarları. |
| Yönetici          | Öneri   | Ekibinin eğitim durumunu görür, hatırlatma gönderir (F20).                                                                 |
| Eğitim Yöneticisi | Öneri   | Kursları yayına onaylar, kurala göre otomatik atamaları yönetir, kurum geneli raporları alır (F7, F19).                    |

Roller veridir. Bir rol, ekran bazında görüntüleme, düzenleme ve silme
izinlerinden oluşan bir kümedir ve yönetim ekranındaki matristen düzenlenir.
Rol doğrudan bir kullanıcıya ya da AD/LDAP'tan alınan bir gruba verilebilir
(Ü8). Yeni bir rol eklemek kod değişikliği gerektirmez. Eğitim atama gibi bir
yetkiyi Admin dışındaki kişilere vermek de böyle olur (Ü7).

### Kapsam dışı

- Ödeme, fiyatlandırma, dışarıdan kayıt, herkese açık kurs pazaryeri.
- Mobil uygulama. Arayüz telefonda ve tablette çalışan duyarlı bir web uygulamasıdır.
- Canlı video konferans sunucusu.
- Yapay zekâ özellikleri. Doküman ürün için böyle bir özellik istemiyor.
- DRM (Widevine, PlayReady, FairPlay). Gerekçesi §5.4/A5'te.
- SharePoint/OneDrive entegrasyonu ve Microsoft Graph. Ürün sahibinin kararı (§5.4/A7).
- Mikroservisler ve Kubernetes. Gerekçesi §5.4/A2'de.

---

## 2. Değişmez kısıtlar

1. **On-prem.** Sistem internet erişimi olmayan bir şirket ağında eksiksiz
   çalışır. Bulut hesabı, S3, Azure Blob, CDN, Redis, Kafka, Elasticsearch
   veya Kubernetes gerekmez.
2. **Dış kaynak yok.** CDN betiği, Google Fonts, analitik yok. Video oynatıcı
   dâhil her kütüphane uygulamayla birlikte paketlenir.
3. **İzin verilen dış entegrasyonlar:** Microsoft Entra ID (SAML 2.0), şirket
   içi Active Directory veya başka bir LDAP sunucusu (LDAPS üzerinden
   senkronizasyon ve LDAP bind girişi), kurumsal SMTP ve isteğe bağlı olarak
   müşterinin kendi PostgreSQL sunucusu.
   Microsoft Graph, SharePoint ve OneDrive kullanılmaz.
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

| Eski modül / klasör                                               | Bu projede                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth` (yerel giriş, SAML, oturum, kilitleme)                     | Aynen devralınır. Üçüncü giriş yöntemi olarak LDAP bind F3'te eklenir.                                                                                                                                                                                                            |
| `authorization` (Role, Permission, RolePermission)                | Devralınır. Model dokümanın ekran × işlem matrisini zaten karşılıyor: izin anahtarları `course.view`, `course.edit`, `course.delete` biçiminde, kategori alanı ekranı temsil ediyor. Eklenecekler: matrisi yönetimden düzenleyen ekran (F2) ve rolün gruba da verilebilmesi (F3). |
| `audit`                                                           | Devralınır. Uygulamanın veritabanı rolü bu tabloda güncelleme ve silme yapamıyor. Dokümanın "manipülasyona kapalı" şartı için F14'te hash zinciri eklenir.                                                                                                                        |
| `email` (outbox + SMTP)                                           | Devralınır; yeni şablonlar eklenir. SMTP ayarları ortam değişkenlerinden veritabanına taşınır ve ayarlar sayfasından düzenlenir (F2).                                                                                                                                             |
| `notifications`                                                   | Aynen devralınır.                                                                                                                                                                                                                                                                 |
| `src/jobs` (PostgreSQL kuyruğu, zamanlayıcı, worker)              | Devralınır; video işleri için ayrı, eşzamanlılığı sınırlı bir `media` kuyruğu eklenir.                                                                                                                                                                                            |
| `attachments` (FileStorage, yükleme hattı, ffprobe)               | Devralınır; büyük video için parçalı ve devam ettirilebilir yükleme eklenir (F5).                                                                                                                                                                                                 |
| `administration`                                                  | Kullanıcı, rol, grup, departman, ayarlar, e-posta, işler ve denetim ekranları devralınır. `Group` ve `UserGroup` modelleri, dizinden gelen gruplar için kaynak ve kalıcı kimlik alanlarıyla genişletilir (F3).                                                                    |
| `retention`                                                       | Çerçeve devralınır, politikalar yeniden tanımlanır (F13).                                                                                                                                                                                                                         |
| `reports`                                                         | CSV dışa aktarma ve formül enjeksiyonu koruması devralınır; raporların kendisi yeni yazılır (F12).                                                                                                                                                                                |
| `certificates` (TLS sertifika yönetimi)                           | Devralınır ve **`tls` olarak yeniden adlandırılır**. `certificates` adı kurs sertifikalarına ayrılır. Ayarlar sayfasının SSL sekmesi olur (F2).                                                                                                                                   |
| `src/server` (Zod yapılandırma, Pino logger), CSP                 | Aynen devralınır.                                                                                                                                                                                                                                                                 |
| `Dockerfile`, `docker-compose*`, `nginx/`, `systemd/`, `scripts/` | Devralınır ve uyarlanır (F17).                                                                                                                                                                                                                                                    |
| `approvals`                                                       | Kod alınmaz. "Tek durum makinesi, ikinci kod yolu yok" kalıbı kurs yayın akışında (F7) ve sınav deneme kuralında (F10) kullanılır.                                                                                                                                                |
| `sla`, `digest`, `comments`                                       | Kod alınmaz; kalıpları son tarih hatırlatmaları (F19) ve soru-cevap (F22) için örnek alınır.                                                                                                                                                                                      |
| `posts`                                                           | Alınmaz.                                                                                                                                                                                                                                                                          |

Mevcut projede olmayan ve sıfırdan yazılacak iki altyapı parçası var: AD/LDAP
senkronizasyonu (F3) ve CI hattı (F2).

---

## 4. Mimari kararlar (özet)

Ayrıntılar F1'de `ARCHITECTURE.md`'ye ADR olarak yazılır.

**Yığın.** Mevcut projeyle aynı: Next.js 15 (App Router), React 19, TypeScript
5 strict, Node.js 22 LTS, Tailwind + shadcn/ui + Radix, React Hook Form + Zod,
Tiptap, TanStack Query/Table, PostgreSQL 16, Prisma, Argon2id, SAML 2.0,
Nodemailer, Sharp + FFmpeg, Pino, Vitest + Playwright, Docker/Podman, Nginx.
Doküman örnek olarak Python/Flask veriyor ama başka dil ve çatıya açıkça izin
veriyor. TypeScript yığınında kalmanın nedeni §3: altyapının yarısı test
edilmiş hâlde hazır. Ürün sahibi bu tercihi onayladı (Ü9).

**Mimari.** Modüler monolit: tek uygulama, tek worker süreci. Doküman
"mikroservis veya modüler arka uç" diyor; ikincisini seçiyoruz (§5.4/A2).

**Oturum.** Sunucu tarafında tutulan oturum ve HttpOnly çerez (devralınan).
Doküman "JWT veya benzeri token" diyor; çerez tabanlı oturum bu tanıma girer.
Avantajı şu: AD'de devre dışı bırakılan kullanıcının oturumu anında
sonlandırılabilir, JWT'de ise token süresi dolana kadar geçerli kalır. API'yi
tüketen başka bir uygulama olmadığı için JWT'nin taşınabilirliğine ihtiyaç yok.

**Kimlik doğrulama.** Üç giriş yöntemi birlikte desteklenir; her biri yönetim
ekranından ayrı ayrı açılıp kapatılır ve giriş sayfası yalnızca açık olanları
gösterir (§5.4/A6):

- **Entra ID SAML.** Kod hazır. Entra'daki çok faktörlü doğrulama ve koşullu
  erişim kuralları da devreye girer.
- **LDAP bind.** Kullanıcı dizindeki kullanıcı adını ve parolasını LMS'in
  giriş formuna yazar; LMS bunu LDAPS üzerinden AD'ye veya LDAP sunucusuna
  doğrulatır. Parola LMS'ten geçer ama saklanmaz ve loglanmaz. Bu yol
  Entra'nın çok faktörlü doğrulamasını atlar; bu yüzden ayrı bir ayardır.
  LMS'in kendi kilitleme eşiği dizin sunucusununkinden düşük tutulur, böylece
  LMS'e yapılan hatalı denemeler dizindeki hesabı kilitlemez.
- **Yerel hesap.** Dizinde olmayan kullanıcılar için. Admin ekler, parola
  Argon2id ile saklanır.

Kullanıcının kaynağı (dizin veya yerel) ile giriş yöntemi ayrı tutulur.
Dizinden gelen bir kullanıcı, hangisi açıksa SAML ile de LDAP bind ile de
girebilir; yerel kullanıcı yalnızca kendi parolasıyla girer. SAML, Entra ID'de
karşılığı olan AD kullanıcıları içindir.

**Dizin senkronizasyonu (AD veya LDAP).** Kullanıcılar ve kullanıcı grupları
Active Directory'den ya da başka bir LDAP sunucusundan (OpenLDAP, FreeIPA vb.)
içe aktarılır (Ü8). Bağlantı LDAPS (636) veya StartTLS üzerinden, salt okunur
bir servis hesabıyla kurulur. Hangi kullanıcıların ve grupların alınacağı
arama tabanı ve filtreyle belirlenir; böylece dizindeki yüzlerce gruptan
yalnızca gerekenler gelir. Sunucu türleri farklı şema kullandığı için
öznitelik eşlemesi yapılandırılabilir; AD ve OpenLDAP için hazır varsayılanlar
gelir:

| Ne               | Active Directory                                                                                 | Genel LDAP                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| Kalıcı kimlik    | `objectGUID`                                                                                     | `entryUUID` ([RFC 4530](https://www.rfc-editor.org/rfc/rfc4530))    |
| Kullanıcı adı    | `sAMAccountName` veya `userPrincipalName`                                                        | `uid`                                                               |
| Grup üyeliği     | `member`; iç içe gruplar `LDAP_MATCHING_RULE_IN_CHAIN` ile tek sorguda çözülür                   | `member`, `uniqueMember` veya `memberUid`; yalnızca doğrudan üyelik |
| Devre dışı hesap | Varsayılan kullanıcı filtresi `userAccountControl` bitiyle devre dışı hesapları dışarıda bırakır | Kullanıcı filtresiyle tanımlanır                                    |

AD'deki iki eşleşme kuralı Microsoft'un
[arama filtresi sözdizimi](https://learn.microsoft.com/en-us/windows/win32/adsi/search-filter-syntax)
sayfasında tanımlı. OpenLDAP'ta iç içe grubu sunucu tarafında çözen bir
karşılık yok; gerekirse LMS'in kendisi çözer (§10, soru 7).

Gruplar LMS'te salt okunurdur: üyelikleri dizinden gelir, LMS'te
değiştirilmez. Ad, soyad, e-posta, departman, unvan ve yönetici de eşlenir.
Senkronizasyon zamanlanmış olarak ve talep üzerine çalışır; değişiklikler
uygulanmadan önce kuru çalıştırmayla önizlenebilir. Kullanıcı filtresine artık
uymayan (devre dışı bırakılmış veya silinmiş) hesap LMS'te pasifleşir ve
oturumları sonlandırılır (§5.4/A9). LDAP kütüphanesi F1'de seçilir.

**Yetki modeli.** İzin, bir ekranda bir işlemdir (görüntüle, düzenle, sil)
ya da ekrana bağlı olmayan bir eylemdir (ör. eğitim atama). Rol, izinlerden
oluşan adlandırılmış bir kümedir (doküman). Rol bir kullanıcıya veya bir gruba
verilir (Ü8). Kullanıcının geçerli izinleri, kendisine verilen rollerin ve
üyesi olduğu grupların rollerinin birleşimidir. Yasaklama kuralı yoktur, izin
yalnızca eklenir; bu, "bu kişi bu ekranı neden görüyor?" sorusunu basit tutar.
Kullanıcı sayfası her geçerli izni, hangi rolden ve hangi gruptan geldiğiyle
birlikte gösterir. Kişi dizinde bir gruptan çıkarılınca, bir sonraki
senkronizasyonda o gruptan gelen izinleri kendiliğinden düşer; kullanıcıya
doğrudan verilen rollere senkronizasyon dokunmaz. Bunun üstüne kaynak bazlı
kurallar gelir: eğitmen yalnızca kendi kurslarını düzenler (D9). Tek tek izin
yerine rol üzerinden gitme kararı §5.4/A15'te.

**Yeni modüller.**

| Modül          | Sorumluluk                                                                   |
| -------------- | ---------------------------------------------------------------------------- |
| `directory`    | AD/LDAP senkronizasyonu, kullanıcı ve grup içe aktarma, departman, yönetici  |
| `catalog`      | Kategori, kurs, kurs sürümü, bölüm, ders                                     |
| `media`        | Video dönüştürme (HLS), oturumla yetkilendirilen oynatma listesi ve bölütler |
| `enrollments`  | Kurs kaydı, eğitim ataması, son tarih ve hatırlatmalar                       |
| `progress`     | İzleme aralıkları, izleme oturumları, video ve kurs tamamlama hesabı         |
| `assessments`  | Bölüm sınavı, soru, deneme, deneme kuralı durum makinesi                     |
| `certificates` | Sertifika PDF'i, QR kodu, doğrulama, iptal                                   |

Önerilen eklemeler onaylanırsa `discussions` (F22) ve `paths` (F21) modülleri
gelir. Eğitim ataması ayrı bir modül değil; `enrollments` içinde
`source = ASSIGNED` olan ve atayan kişiyi ve son tarihi taşıyan bir kayıttır.
Hatırlatmaları worker'daki zamanlayıcı gönderir.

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
kuyruğunda varsayılan olarak tek eşzamanlı işle çalışır, böylece web
isteklerini yavaşlatmaz.

**Video teslimi: her istek oturumla yetkilendirilir.** Doküman "CDN destekli,
token'lı erişim" diyor. 150 çalışan ve aynı anda en fazla 10 izleyici (Ü5)
için ne CDN'e ne de Nginx'e devredilen imzalı bağlantılara gerek var. Oynatma
listesi de her video bölütü de uygulamaya gelir; uygulama oturumu ve kurs
kaydını kontrol edip dosyayı diskten akıtır. 10 izleyici, 6 saniyelik
bölütlerle saniyede iki civarında istek demek; Node.js bunu rahatça taşır.
Paylaşılabilecek bir bağlantı da yoktur: oturumu olmayan, bölütün adresini
bilse bile dosyayı alamaz. Ölçek bir gün büyürse dosya gönderimi
`X-Accel-Redirect` ile Nginx'e devredilebilir, yetkilendirme modeli değişmez.
Oynatıcıda kullanıcı adı filigranı gösterilir. Ekran kaydını hiçbir web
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

| Udemy'de                                     | Bu platformda                                                         | Faz     |
| -------------------------------------------- | --------------------------------------------------------------------- | ------- |
| Kurs kataloğu, kategoriler, arama, filtreler | Aynı; görünürlük departman/grup bazında kısıtlanabilir                | F8      |
| Kurs tanıtım sayfası                         | Ne öğreneceksiniz, müfredat, süre, eğitmen                            | F8      |
| Bölüm/ders yapısı                            | Bölümde sıralı videolar ve bölüm sonu sınavı                          | F4      |
| Video oynatıcı                               | Kalite seçimi, hız, altyazı, klavye kısayolları, kaldığı yerden devam | F6      |
| İlerleme ve "öğrenmeye devam et"             | Aynı, sunucuda hesaplanır                                             | F9      |
| Sınavlar                                     | Bölüm sonu sınavı, geçme yüzdesi, deneme hakkı, yeniden izleme kuralı | F10     |
| Tamamlama sertifikası                        | PDF, benzersiz numara, QR kodu, doğrulama sayfası                     | F11     |
| Eğitmen paneli                               | Kurs oluşturucu, kendi kurslarının raporları                          | F4, F12 |
| Soru-cevap, duyurular, notlar, puanlar       | Öneri                                                                 | F22     |
| Ödevler                                      | Öneri                                                                 | F27     |

### 5.2 Kurum içi kullanım için önerdiğim eklemeler

Dokümanda olmayan ama kurumsal bir eğitim platformunda işe yarayacağını
düşündüğüm maddeler. "MVP'ye aldım" diye işaretlenenler ya bir doküman
isteğinin uygulama biçimi ya da mimari bir gereklilik; diğerleri ürün sahibinin
onayını bekliyor.

| #   | Ekleme                                     | Neden                                                                                                                                                                                                                             | Önerim        | Faz     |
| --- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------- |
| 1   | Kurs sürümleri                             | Kurs yayındayken düzenlenirse, devam eden sınav denemeleri ve verilmiş sertifikalar hangi içeriğe dayandığını kaybeder.                                                                                                           | MVP'ye aldım  | F7      |
| 2   | Denetim kaydında hash zinciri              | Dokümanın "dışarıdan manipülasyona kapalı log" isteğinin uygulaması. Veritabanı yöneticisi bir satırı değiştirse bile zincir kırılır ve tespit edilir.                                                                            | MVP'ye aldım  | F14     |
| 3   | Oturumla yetkilendirilen video ve filigran | Dokümanın "view-only, token doğrulama" isteğinin on-prem karşılığı.                                                                                                                                                               | MVP'ye aldım  | F6      |
| 4   | KVKK araçları                              | Aydınlatma metni onayı, saklama süreleri, anonimleştirme, kişinin kendi verisini dışa aktarması ([6698 sayılı Kanun](https://www.mevzuat.gov.tr/mevzuatmetin/1.5.6698.pdf), md. 7, 10, 11). Dokümanın KVKK maddesinin uygulaması. | MVP'ye aldım  | F13     |
| 5   | Erişilebilirlik                            | WCAG 2.2 AA hedefi ([W3C](https://www.w3.org/TR/WCAG22/)), WebVTT altyazı ([W3C](https://www.w3.org/TR/webvtt1/)), klavyeyle tam kullanılabilen oynatıcı.                                                                         | MVP'ye aldım  | F6, F18 |
| 6   | Kurala göre atama, yöneticiye bildirim     | Atama, son tarih ve hatırlatma artık MVP'de (F8). Bunun üstüne: gecikmede yöneticiye bildirim; gruba, departmana veya yeni işe girenlere kuralla otomatik atama (gruba sonradan katılan da atanır).                               | Pilota al     | F19     |
| 7   | Periyodik yenileme                         | Bilgi güvenliği, KVKK ve İSG eğitimleri aralıklarla tekrarlanır. İSG eğitimini sağlamak 6331 sayılı Kanun'un 17. maddesiyle işverenin yükümlülüğü ([ÇSGB](https://csgb.gov.tr/Media/fldk2co0/6331_isgkanunu_tr.pdf)).             | Pilota al     | F19     |
| 8   | Kurs yayın onayı                           | Şirket adına yayımlanan içerik bir kontrolden geçer: eğitmen gönderir, eğitim yöneticisi onaylar veya düzeltme ister.                                                                                                             | Pilota al     | F7      |
| 9   | Yönetici ve eğitmen panoları               | Yönetici ekibinin eksik eğitimlerini, eğitmen kendi kursunda takılan katılımcıları (ör. yeniden izleme döngüsünde kalanları) görür.                                                                                               | Pilota al     | F20     |
| 10  | Öğrenme yolları                            | İşe başlama gibi sıralı kurs setleri, ön koşullar.                                                                                                                                                                                | Pilot sonrası | F21     |
| 11  | Soru-cevap, duyurular, notlar, puanlar     | Udemy deneyiminin etkileşim tarafı.                                                                                                                                                                                               | Pilot sonrası | F22     |
| 12  | SCORM 1.2 / 2004                           | Dışarıdan satın alınan hazır eğitimler çoğunlukla SCORM paketi olarak gelir. Çalışma zamanı: [scorm-again](https://github.com/jcputney/scorm-again) (MIT).                                                                        | Soru (§10)    | F24     |
| 13  | Sınıf içi eğitimler                        | Kontenjan, bekleme listesi, `.ics` davet, yoklama.                                                                                                                                                                                | Pilot sonrası | F25     |
| 14  | Eğitim pasaportu                           | Platform dışı eğitimlerin belgeyle kaydı; çalışan başına yıllık eğitim saati.                                                                                                                                                     | Pilot sonrası | F26     |
| 15  | Ödevler                                    | Dosya teslimi ve eğitmen puanlaması.                                                                                                                                                                                              | Pilot sonrası | F27     |
| 16  | Eğitim değerlendirme anketleri             | Kurs sonu memnuniyet anketi, ön test/son test. Kirkpatrick modelinin ilk iki seviyesi ([Training Industry](https://trainingindustry.com/wiki/evaluation/the-kirkpatrick-model/)).                                                 | Pilot sonrası | F28     |
| 17  | Yetkinlik matrisi ve rozetler              | Kurs ↔ yetkinlik, pozisyon ↔ gerekli yetkinlik eşlemesi ve açık raporu. Liderlik tablosu varsayılan olarak kapalı.                                                                                                                | Pilot sonrası | F29     |

### 5.3 İstek dokümanındaki maddeler

Her satır dokümandaki bir isteği ve plandaki karşılığını gösterir. "TC"
numaraları dokümandaki test senaryolarıdır; her biri ilgili fazda otomatik
bir teste dönüşür.

| #   | İstek (doküman)                                                                            | Plandaki karşılığı                                                                   | Faz          |
| --- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | ------------ |
| D1  | Türkçe arayüz                                                                              | Arayüz tek dilli, Türkçe                                                             | Tümü         |
| D2  | Admin manuel kullanıcı ekler ve siler                                                      | Yerel hesap oluşturma; silme yerine pasifleştirme (A9)                               | F3           |
| D3  | AD/LDAP ile periyodik ve talep üzerine kullanıcı/grup senkronizasyonu                      | Zamanlanmış + talep üzerine senkronizasyon, kuru çalıştırma önizlemesi (TC2)         | F3           |
| D4  | AD grupları rollere otomatik eşlenir                                                       | Dizinden alınan gruba rol verilir; üyeler rolü gruptan alır (Ü8)                     | F3           |
| D5  | LDAP bağlantısında LDAPS ve imzalama                                                       | LDAPS (636) veya StartTLS; DC'deki imzalama ve kanal bağlama ayarlarıyla kabul testi | F3           |
| D6  | AD kullanıcılarının parolası LMS'te saklanmaz                                              | Entra ID SAML ve LDAP bind; ikisinde de parola saklanmaz (A6)                        | F2, F3       |
| D7  | Ekran bazında görüntüle / düzenle / sil yetkileri; rol-izin matrisi                        | Devralınan RBAC + matris düzenleme ekranı; rol kullanıcıya veya gruba verilir        | F2           |
| D8  | Yetki kontrolü hem arayüzde hem API'de (TC3, TC9)                                          | Menü yetkiye göre şekillenir; asıl kontrol her istekte sunucuda                      | F2, F14      |
| D9  | Eğitmen yalnızca kendi kurslarını düzenler, kendi kurslarının raporlarını görür            | Kaynak bazlı yetki kuralı                                                            | F4, F12      |
| D10 | Kurs: başlık, açıklama, tarih, eğitmen, geçme yüzdesi; düzenlenir, gerekirse silinir (TC4) | Kurs modeli; kaydı olan kurs silinmez, arşivlenir                                    | F4           |
| D11 | Bölümler sıralanır, eklenip çıkarılır                                                      | Kurs oluşturucu                                                                      | F4           |
| D12 | Bölümde bir veya birden fazla video; başlık, açıklama, süre                                | Video dersi; süre `ffprobe`'dan otomatik                                             | F4, F5       |
| D13 | Video LMS sunucusunda (HLS/DASH) veya OneDrive/SharePoint'te                               | Yalnızca LMS sunucusuna yükleme → HLS. SharePoint yok (A7)                           | F5           |
| D14 | Yalnızca izleme; indirme ve paylaşımı önleme, token doğrulama                              | Her bölüt isteği oturumla yetkilendirilir, indirme düğmesi yok, filigran             | F6           |
| D15 | İleri atlatma sınırlı; izleme süresi ve oranıyla hile kontrolü                             | İleri sarma varsayılan kapalı; sunucuda aralık birleştirme ve gerçek süre kontrolü   | F6, F9       |
| D16 | Bölümdeki tüm videolar %100 izlenmeden sınav açılmaz (TC5)                                 | Durum makinesi: KİLİTLİ → AÇIK                                                       | F9, F10      |
| D17 | Bölüm sonu sınavı; çoktan seçmeli; soru, şıklar, doğru cevap                               | Tek seçim, çoklu seçim, doğru/yanlış                                                 | F10          |
| D18 | Sınav geçme yüzdesini eğitmen ayarlar (ör. %80)                                            | Kurs düzeyinde varsayılan, sınav bazında değer (A13)                                 | F10          |
| D19 | Deneme hakkı varsayılan 3 (1 + 2), yönetici değiştirebilir                                 | Sistem varsayılanı ve sınav bazında değer; değiştirme yetkisi Admin'de               | F10          |
| D20 | Hak bitince bölüm videoları yeniden izlenir, hak sıfırlanır (TC6)                          | Durum makinesi: YENİDEN_İZLEME (A1)                                                  | F10          |
| D21 | Puan hesaplanıp kaydedilir                                                                 | Puan sunucuda hesaplanır; istemciden gelen puan kabul edilmez (A8)                   | F10          |
| D22 | Tüm bölüm sınavları geçilince otomatik PDF sertifika (TC7)                                 | Worker'da üretim                                                                     | F11          |
| D23 | Sertifikada ad, eğitim adı, tarih, benzersiz numara; isteğe bağlı QR / doğrulama           | QR kodu ve iç ağ doğrulama sayfası dâhil                                             | F11          |
| D24 | Katılımcı sertifikasını indirir; Admin/Eğitmen kullanıcıların sertifikalarını görür        | İndirme yalnızca sahibine; görüntüleme Admin'e (tümü) ve Eğitmen'e (kendi kursları)  | F11          |
| D25 | Hangi video ne zaman izlendi, sınav denemeleri, puanlar, tekrarlar, sertifika tarihi (TC8) | İzleme oturumları ve deneme kayıtları; kullanıcı ilerleme raporu                     | F9, F10, F12 |
| D26 | Raporlar CSV ve JSON olarak dışa aktarılır; grafikler                                      | İkisi de; formül enjeksiyonu korumalı CSV                                            | F12          |
| D27 | Kritik işlemler, başarısız girişler ve güvenlik olayları denetim kaydında                  | Devralınan denetim kaydı + güvenlik olayları                                         | F2, F14      |
| D28 | Loglar manipülasyona kapalı; parola ve token loglanmaz                                     | Yalnızca eklemeye açık tablo + hash zinciri; maskeleme                               | F14          |
| D29 | Loglar SIEM'e aktarılabilir                                                                | JSON log, journald/syslog yönlendirme belgesi                                        | F17          |
| D30 | Tüm trafik TLS; veritabanı bağlantısı şifreli                                              | Nginx TLS, PostgreSQL TLS, LDAPS, SMTP STARTTLS                                      | F17          |
| D31 | Önemli kişisel veri alanları AES-256 ile korunur                                           | Sırlar AES-256-GCM; kişisel alanların kapsamı A11'de                                 | F2, F13      |
| D32 | Güçlü parola politikası, süreli yenileme                                                   | Devralınan parola politikası; süreli yenileme A10'da                                 | F14          |
| D33 | En az ayrıcalık; tahmin edilemez kimlikler                                                 | Varsayılan rol en dar yetkili; birincil anahtarlar UUID                              | F2           |
| D34 | SSO güvenliği: callback kontrolü, CSRF koruması, token ömrü                                | Devralınan SAML: RelayState doğrulama, tekrar oynatma koruması, oturum süresi        | F2           |
| D35 | Şifreli ve düzenli yedekler                                                                | Veritabanı ve video yedekleri şifreli                                                | F16          |
| D36 | Oran sınırlama; WAF, güvenlik duvarı, IDS/IPS                                              | Uygulamada oran sınırlama; altyapı önlemleri için kurulum belgesinde öneri           | F14, F17     |
| D37 | KVKK: silmede kişisel veri silinir veya anonimleştirilir (TC9)                             | Saklama süresi sonunda anonimleştirme                                                | F13          |
| D38 | Geliştirme, test, üretim ortamları ayrı; CI/CD                                             | Ortam bazlı yapılandırma; GitHub Actions ile CI                                      | F2, F17      |
| D39 | Eşzamanlı kullanıcı yükünde kararlılık (TC10)                                              | Yük testi ve boyutlandırma                                                           | F15          |

#### Ürün sahibinin sonradan verdiği kararlar

| #   | Karar (1 Aralık 2026)                                                                                            | Plana etkisi                                                                                                                             | Faz         |
| --- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| Ü1  | Yeniden izleme 3 başarısızlıktan sonra                                                                           | A1 kapandı                                                                                                                               | F10         |
| Ü2  | Giriş yöntemleri: Entra ID SAML, LDAP bind ve yerel hesap; üçü de olmalı                                         | A6 kapandı; LDAP bind MVP'ye girdi                                                                                                       | F3          |
| Ü3  | SharePoint/OneDrive olmayacak                                                                                    | A7 kapandı; Microsoft Graph entegrasyon listesinden çıktı, F23 kaldırıldı                                                                | —           |
| Ü4  | Kişilere eğitim ataması yapılabilmeli                                                                            | Yeni MVP kapsamı                                                                                                                         | F8, F12     |
| Ü5  | 150 çalışan; aynı anda en fazla 10 kişi video izler                                                              | Video teslimi sadeleşti: imzalı bağlantı ve Nginx `secure_link` yerine her istek oturumla yetkilendiriliyor; kapasite hesabı güncellendi | F6, F15, §8 |
| Ü6  | Atamalara son tarih ve hatırlatma eklensin                                                                       | F19'un bu kısmı MVP'ye taşındı                                                                                                           | F8, F12     |
| Ü7  | Admin dışında yetki verilen kullanıcılar da atama yapabilsin                                                     | "Eğitim atama" izni bir role konur; rol kullanıcıya veya gruba verilir                                                                   | F2, F8      |
| Ü8  | Kullanıcılar ve gruplar AD'den veya LDAP sunucusundan içe aktarılır; yetki kullanıcıya veya gruba tanımlanabilir | Dizin senkronizasyonu genel LDAP'ı da kapsıyor; yetki modeline gruba rol verme eklendi (A15)                                             | F2, F3      |
| Ü9  | TypeScript altyapısıyla devam                                                                                    | Yığın kesinleşti                                                                                                                         | —           |
| Ü10 | Logo, isim, SSL sertifikası ve e-posta yapılandırmasının yönetildiği bir ayarlar sayfası                         | F2'ye eklendi; SMTP ayarları veritabanına taşındı; sırların şifrelenmesi F13'ten F2'ye alındı                                            | F2          |
| Ü11 | SSL sertifikası için JKS yeterli                                                                                 | PEM ve PFX desteği eklenmeyecek; devralınan yükleyici olduğu gibi kalıyor                                                                | F2          |

### 5.4 Dokümanla ayrıştığımız noktalar ve karar gerekenler

Her madde için varsayılan bir öneri yazdım. Ürün sahibi aksini söylemezse F1
sonunda bu varsayılanlarla ilerlenir. A1, A6 ve A7 ürün sahibinin kararıyla
kapandı.

#### A1 · Yeniden izleme kaç başarısızlıktan sonra? — kapandı

Doküman burada kendi içinde çelişiyor. Yönetici özeti, varsayımlar ve TC6
"3 denemenin üçü de başarısız olunca" diyor; kabul kriteri ve raporlama
bölümü ise "iki başarısızlıktan sonra" diyor. Ayrıca yeniden izleme
döngüsünün bir üst sınırı olup olmadığı yazmıyor.

**Karar (Ü1):** 3 başarısız denemeden sonra yeniden izleme zorunlu. Döngü
sınırı belirtilmedi, sınırsız kabul edildi. Kaç döngü yaşandığı raporda ve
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
anlaşması gerekir; iç eğitim videoları için bu yük orantısız. Her isteğin
oturumla yetkilendirilmesi ve filigran yeterli kabul edilir.

#### A6 · Kimlik doğrulama — kapandı

**Karar (Ü2):** Entra ID SAML, LDAP bind ve yerel hesap birlikte desteklenir;
her biri yönetimden açılıp kapatılır (§4/Kimlik doğrulama). Bilinmesi gereken
bir ödünleşim var: LDAP bind açıkken bir AD kullanıcısı Entra'nın çok
faktörlü doğrulamasından geçmeden de girebilir. LDAP bind'in yalnızca gerçekten
gerektiği ortamda açılmasını öneriyorum.

Doküman ayrıca örnek olarak IdentityServer4'ü anıyor; bu ürün 13 Aralık 2022'de
destek dışı kaldı ([Duende](https://docs.duendesoftware.com/identityserver/upgrades/identityserver4-to-duende-identityserver-v7/))
ve bu mimaride ihtiyaç yok.

#### A7 · SharePoint/OneDrive — kapandı

**Karar (Ü3):** SharePoint/OneDrive desteği olmayacak; videolar yalnızca LMS
sunucusuna yüklenir. Microsoft Graph entegrasyon listesinden çıkarıldı, F23
kaldırıldı. Bu karar iki riski birlikte ortadan kaldırıyor: sunucunun internete
çıkma ihtiyacı ve izleme takibinin bizim oynatıcımızın dışına taşması.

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
kursları gösterir; katılımcı kendisi kaydolabilir. Kişiye atanan kurslar (F8)
ana sayfada ayrıca öne çıkar.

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

#### A15 · Kullanıcıya ve gruba yetki: rol üzerinden mi, tek tek izin mi?

Ürün sahibi "kullanıcılara veya kullanıcı gruplarına yetki tanımlanabilsin"
dedi (Ü8). Bunun iki yorumu var:

1. **Rol üzerinden.** Kullanıcıya veya gruba bir rol verilir, rolün içindeki
   izinler gelir. Tek bir izin vermek gerekiyorsa tek izinli bir rol
   oluşturulur (ör. yalnızca "eğitim atama" içeren "Atama Yetkilisi").
2. **Tek tek izin.** Kullanıcıya veya gruba rol olmadan, doğrudan izin verilir.

**Varsayılan:** Birinci yol. Doküman rol-izin matrisini istiyor, ve izinlerin
tek bir yerden, rollerden gelmesi "bu kişi bu ekranı neden görüyor?"
sorusunu cevaplamayı kolaylaştırıyor. İkinci yol istenirse model buna açık;
ek iş, bir izin verme ekranı ve geçerli izin hesabında bir kaynak daha.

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

| Kilometre taşı                 | Faz | Ad                                                                    | Boyut | Kapsam      |
| ------------------------------ | --- | --------------------------------------------------------------------- | ----- | ----------- |
| K0 · Temel                     | F1  | Mimari kararlar ve doküman seti                                       | M     | MVP         |
|                                | F2  | İskelet, altyapı devralma, yetki modeli, ayarlar sayfası, CI          | L     | MVP         |
|                                | F3  | AD/LDAP senkronizasyonu, kullanıcı ve grup yönetimi, giriş yöntemleri | L     | MVP         |
| K1 · İçerik üretimi            | F4  | Kurs, bölüm ve video modeli; kurs oluşturucu                          | L     | MVP         |
|                                | F5  | Video işleme hattı                                                    | L     | MVP         |
|                                | F6  | Video oynatma ve güvenli teslim                                       | M     | MVP         |
|                                | F7  | Kurs sürümleri ve yayın akışı                                         | M     | MVP + öneri |
| K2 · Öğrenme ve ölçme          | F8  | Katalog, kayıt ve eğitim ataması                                      | L     | MVP         |
|                                | F9  | Öğrenme ekranı ve izleme takibi                                       | L     | MVP         |
|                                | F10 | Bölüm sonu sınavları ve deneme kuralı                                 | L     | MVP         |
|                                | F11 | Sertifikalar                                                          | M     | MVP         |
|                                | F12 | Raporlar ve aktivite kayıtları                                        | M     | MVP         |
| K3 · Üretime hazırlık ve pilot | F13 | KVKK, veri saklama ve şifreleme                                       | M     | MVP         |
|                                | F14 | Güvenlik sıkılaştırma ve denetim kaydı bütünlüğü                      | M     | MVP         |
|                                | F15 | Performans ve kapasite                                                | S     | MVP         |
|                                | F16 | Şifreli yedekleme ve geri yükleme                                     | S     | MVP         |
|                                | F17 | Dağıtım, TLS ve log yönlendirme                                       | M     | MVP         |
|                                | F18 | Uçtan uca test, son UX cilası, pilot                                  | M     | MVP         |
| K4 · Önerilen eklemeler        | F19 | Kurala göre atama, yöneticiye bildirim, yenileme                      | L     | Öneri       |
|                                | F20 | Yönetici ve eğitmen panoları                                          | M     | Öneri       |
|                                | F21 | Öğrenme yolları                                                       | M     | Öneri       |
|                                | F22 | Soru-cevap, duyurular, notlar, puanlar                                | M     | Öneri       |
|                                | F23 | Kaldırıldı (SharePoint, Ü3)                                           | —     | —           |
|                                | F24 | SCORM 1.2 / 2004                                                      | L     | Öneri       |
|                                | F25 | Sınıf içi eğitimler                                                   | M     | Öneri       |
|                                | F26 | Eğitim pasaportu                                                      | M     | Öneri       |
|                                | F27 | Ödevler                                                               | M     | Öneri       |
|                                | F28 | Eğitim değerlendirme anketleri                                        | S     | Öneri       |
|                                | F29 | Yetkinlik matrisi ve rozetler                                         | M     | Öneri       |

**MVP = K0 + K1 + K2 + K3**: dokümanın istediği her şey; ürün sahibinin
sonradan eklediği atama, son tarih, hatırlatma ve gruba yetki verme; bunların
güvenli ve denetlenebilir çalışması için gereken parçalar. K4'teki fazlar ürün
sahibinin onayına bağlı. Benim önerim F20'nin (onaylanırsa F7'deki yayın
onayıyla birlikte) pilottan önce K2'nin arkasına alınması; pano olmadan
yönetici ekibinin durumunu ancak rapor indirerek görebilir.

**Dokümandaki aşamaların karşılığı:**

| Dokümandaki aşama                                 | Doküman süresi | Plandaki fazlar | Not                                                                                                                    |
| ------------------------------------------------- | -------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1 · Gereksinim analizi ve mimari                  | 2 hafta        | F1              |                                                                                                                        |
| 2 · Kullanıcı yönetimi, AD/LDAP, kimlik doğrulama | 3 hafta        | F2, F3          | Kimlik doğrulama, oturum, RBAC ve denetim kaydı devralınıyor; asıl yeni iş AD/LDAP senkronizasyonu ve gruba rol verme. |
| 3 · Kurs, bölüm, video; SharePoint prototipi      | 2 hafta        | F4–F7           | HLS dönüştürme dokümanın tahmininde yok; SharePoint kapsam dışı (A7).                                                  |
| 4 · Quiz ve sertifika                             | 2 hafta        | F8–F11          | Katalog ve öğrenme ekranı dokümanda ayrı bir aşama değil; burada sınavın ön koşulu olduğu için bu aşamada.             |
| 5 · Raporlama ve loglama                          | 1,5 hafta      | F12             | Log bütünlüğü F14'te.                                                                                                  |
| 6 · Test, güvenlik, üretime hazırlık              | 2 hafta        | F13–F18         |                                                                                                                        |

---

### K0 · Temel

#### F1 · Mimari kararlar ve doküman seti — M

**Hedef:** Kod yazmadan önce her önemli kararın yazılı olması.

**Kapsam:**

- `ARCHITECTURE.md` (katmanlar, modüller, ADR'ler, devralınan modüllerin kaynak commit'i), `DATABASE.md`, `AUTHENTICATION.md`, `API.md`, `UI_UX_SPEC.md` (iki ana ekran: kurs oluşturucu ve öğrenme ekranı), `SECURITY.md`, `CONFIGURATION.md`, `DEPLOYMENT.md`, `BACKUP_RESTORE.md`
- ADR'ler: HLS ve kalite merdiveni, oturumla yetkilendirilen video teslimi, parçalı yükleme protokolü, kurs sürüm modeli, sınav durum makinesi, ilerleme hesabı, JWT yerine sunucu oturumu, üç giriş yöntemi ve kullanıcı kaynağı modeli, yetki modeli (rolün kullanıcıya ve gruba verilmesi), dizin öznitelik eşlemesi, LDAP kütüphanesi, PDF ve QR kütüphanesi, şifreleme kapsamı, devralma yöntemi
- `API.md`: dokümandaki uç noktaların karşılığı, A8'deki düzeltmelerle
- §5.4 ve §10'daki kararların kapanması

**Bitti sayılır:** Dokümanlar ürün sahibince okunmuş; A1–A15 için karar
verilmiş veya varsayılan kabul edilmiş.

#### F2 · İskelet, altyapı devralma, yetki modeli, CI — L

**Hedef:** Giriş yapılabilen, yetki modeli çalışan, CI'ı yeşil, boş ama sağlam bir uygulama.

**Kapsam:**

- §3'teki modüllerin kopyalanması; gönderiye özgü kodun temizlenmesi; `certificates` → `tls`
- Ekran × işlem izinleri: her ekran için görüntüle, düzenle, sil anahtarları; ekrana bağlı olmayan "eğitim atama" izni (Ü7)
- Rol × izin matrisini düzenleyen yönetim ekranı
- Rolün kullanıcıya verilmesi; kullanıcı sayfasında geçerli izinler ve her birinin hangi rolden geldiği (gruba rol verme F3'te, gruplar geldiğinde)
- Temel roller (Admin, Eğitmen, Katılımcı) ve izinlerinin tohum verisi; varsayılan rol en dar yetkili olan
- Türkçe uygulama kabuğu; menü yalnızca görüntüleme izni olan ekranları gösterir
- CI (GitHub Actions): lint, tip kontrolü, birim testleri, PostgreSQL servis konteyneriyle e2e testleri
- Geliştirme, test ve üretim yapılandırmalarının ayrılması
- Veritabanında saklanan sırların (SMTP parolası, F3'teki LDAP servis hesabı parolası, SAML özel anahtarı) AES-256-GCM ile şifrelenmesi; anahtar sunucudaki bir dosyadan okunur. F13'te planlanmıştı, ama F2 ve F3 buna daha önce ihtiyaç duyuyor.
- Ayarlar sayfası (Ü10), aşağıda

**Ayarlar sayfası.** Yönetim menüsünde dört sekmeli tek bir sayfa. Erişim
"Ayarlar" ekranının görüntüle ve düzenle izinleriyle; tohum verisinde yalnızca
Admin'de. Her değişiklik eski ve yeni değeriyle denetim kaydına yazılır
(parolalar hariç).

| Sekme           | İçerik                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Genel           | Platform adı. Üst menüde, tarayıcı sekmesinde, giriş sayfasında, e-postalarda ve sertifika PDF'inde (F11) kullanılır. Kurulumdaki `APP_NAME` yalnızca ilk değerdir.                                                                                                                                                                                                                                                                                                           |
| Logo            | PNG, JPEG veya WebP yükleme; SVG reddedilir, çünkü içinde betik taşıyabilir. Devralınan yükleme hattından geçer: uzantı ve gerçek içerik kontrolü, Sharp ile yeniden kodlama, meta veri temizliği, boyut sınırı. Üst menüde, giriş sayfasında, e-postalarda ve sertifika PDF'inde görünür. E-postada gömülü ek olarak gider; alıcının LMS sunucusuna erişmesi gerekmez. Logo yoksa platform adı yazıyla gösterilir.                                                           |
| SSL sertifikası | Mevcut sertifikanın konusu, yayıncısı, geçerlilik tarihleri, parmak izi ve kendinden imzalı olup olmadığı. 30 günden az kaldıysa uyarı. Yeni sertifika yükleme: yalnızca JKS anahtar deposu ve parolası (devralınan, Ü11). Kaydetmeden önce anahtarın sertifikayla eşleştiği, sürenin dolmadığı ve sertifikanın platformun alan adını kapsadığı kontrol edilir. Dosyalar atomik olarak değiştirilir, Nginx yeni sertifikayı açık bağlantıları koparmadan yükler (devralınan). |
| E-posta         | SMTP sunucusu, port, bağlantı güvenliği (yok, STARTTLS, TLS), kullanıcı adı, parola, gönderen adresi, yanıt adresi, gönderim açık/kapalı. "Test e-postası gönder" düğmesi, girilen ayarları kaydetmeden önce dener. Parola şifreli saklanır ve ekrana hiçbir zaman geri gelmez; yalnızca "tanımlı" bilgisi görünür, değiştirmek için yeniden girilir.                                                                                                                         |

Eski projede SMTP ayarları ortam değişkenlerinden okunuyor ve ekranda yalnızca
görüntüleniyordu. Burada veritabanına taşınıyor; ortam değişkenleri yalnızca
ilk kurulumda başlangıç değeri olarak kullanılıyor. SMTP sunucusunun
sertifika doğrulamasını kapatma seçeneği bilerek arayüze konmadı; ortam
değişkeninde kalıyor, çünkü yanlışlıkla kapatılırsa e-posta trafiği araya
girmeye açık hâle gelir.

**Bitti sayılır:** Devralınan testler bu depoda geçiyor; yerel giriş ve SAML
(test IdP'si ile) çalışıyor; Katılımcı yönetim ekranının adresine doğrudan
gidince 403 alıyor (TC3); matristeki değişiklik bir sonraki istekte geçerli ve
denetim kaydında; CI her push'ta çalışıyor. Ayarlar sayfası için: yeni
platform adı başlıkta ve e-postada görünüyor; SVG ve uzantısı değiştirilmiş
dosya reddediliyor; anahtarı uyuşmayan, süresi dolmuş veya alan adını
kapsamayan sertifika reddediliyor; geçerli sertifika yüklenince Nginx açık
bağlantıları koparmadan yeniliyor; yanlış SMTP ayarıyla test e-postası
anlaşılır bir hata veriyor; SMTP parolası hiçbir API yanıtında ve logda yok,
veritabanında şifreli; Katılımcı ayarlar sayfasını API'den de açamıyor.

**Faz raporu (F2).** Eski projeden devralınan altyapı çalışır hâlde: giriş (yerel
ve SAML), oturum, yetki, denetim kaydı, e-posta/bildirim, iş kuyruğu, TLS
yükleme, yönetim ekranları. Yeni: yetki kataloğu ekran × görüntüle/düzenle/sil
biçiminde, rolün gruba verilmesi (`GroupRole`) ve kullanıcının geçerli
izinlerinin kaynağını gösteren `explainPermissions`; sır şifreleme
(`src/server/secrets.ts`); ayarlar sayfası (Genel, Logo, SSL, E-posta) ve
altındaki API'ler; SMTP ayarlarının veritabanına taşınması; GitHub Actions CI.
Testler: 180 birim/entegrasyon + 6 uçtan uca (axe dâhil) geçiyor; `lint`,
`typecheck`, `format:check`, `build` temiz.

Kararlar ve sapmalar:

- Roller: `PARTICIPANT`, `INSTRUCTOR`, `ADMIN` (anahtarlar İngilizce, adlar Türkçe).
- `certificates` → `tls`; `attachments` → `files` (yalnızca depolama; video hattı F5'te).
- Gönderi, onay, yorum, SLA, özet, saklama ve rapor modülleri alınmadı. Saklama F13'te, raporlar F12'de yeniden yazılacak. `RetentionPolicy`/`RetentionRun` tabloları şemada duruyor, F13'e kadar kullanılmıyor.
- `AuditLog` hash zinciri F14'te; `User.source`/`externalId` ve `Group` kaynak alanları F3'te.
- TLS yüklemesine anahtar eşleşmesi, süre ve alan adı kontrolü eklendi.
- Yönetim ekranlarının (Kullanıcılar, Gruplar, İşler...) iç metinleri henüz İngilizce; F18'deki metin geçişinde Türkçeleşecek. Giriş, parola sıfırlama, menü ve ayarlar sayfası Türkçe.
- CSP satır içi stil özniteliği uyarıları geliştirme konsolunda görünüyor ve işlevi bozmuyor (Select, Tabs doğrulandı); CSP gevşetilmedi.
- Dağıtım betikleri, systemd ve Nginx dosyaları hâlâ eski adlarla; F17'de uyarlanacak.

#### F3 · AD/LDAP senkronizasyonu, kullanıcı ve grup yönetimi, giriş yöntemleri — L — **tamamlandı**

**Hedef:** Dizindeki kullanıcıların ve grupların LMS'te olması, gruba verilen
yetkinin üyelere geçmesi, dizinde kapatılan hesabın LMS'te de kapanması, üç
giriş yönteminin de çalışması.

**Kapsam:**

- Admin'in elle kullanıcı eklemesi, düzenlemesi, pasifleştirmesi (TC1)
- Dizin bağlantısı yönetim ekranından: sunucu türü (AD veya LDAP), LDAPS/StartTLS, servis hesabı, kullanıcı ve grup için arama tabanı ve filtre; "bağlantıyı test et" düğmesi
- Öznitelik eşlemesi; AD ve OpenLDAP için hazır varsayılanlar (§4)
- Kullanıcıların ve grupların içe aktarılması (Ü8); grup üyeliklerinin senkronizasyonu; AD'de iç içe gruplar dâhil
- Gruba rol verme; gruptan gelen izinlerin kullanıcının geçerli izinlerine ve kaynak görünümüne eklenmesi
- Zamanlanmış ve talep üzerine senkronizasyon; kuru çalıştırma önizlemesi (eklenecek, değişecek, pasifleşecek kullanıcılar ve gruplar); senkronizasyon geçmişi ve hata raporu
- Kullanıcı filtresine artık uymayan hesap → pasif, oturumları sonlandırılır (A9); dizinden kaldırılan grup → pasif, verdiği roller etkisini yitirir
- SAML ile giriş yapan kullanıcının dizin kaydıyla eşleşmesi (eşleşme anahtarı müşterinin Entra yapılandırmasına göre belirlenir)
- LDAP bind girişi: kullanıcı servis hesabıyla dizinde bulunur, kendi kimliğiyle LDAPS üzerinden doğrulanır; parola saklanmaz ve loglanmaz
- Giriş yöntemlerinin (SAML, LDAP bind, yerel) yönetimden ayrı ayrı açılıp kapatılması; giriş sayfasının yalnızca açık yöntemleri göstermesi
- LMS kilitleme eşiğinin dizin sunucusunun kilitleme eşiğinin altında tutulması

**Bitti sayılır:** Samba AD DC ve OpenLDAP test konteynerlerine karşı
entegrasyon testleri geçiyor: kullanıcılar ve gruplar geliyor; gruba verilen
rol üyelere geçiyor; AD'de alt gruptaki kullanıcı üst gruba verilen rolü
alıyor; gruptan çıkarılan kullanıcı o gruptan gelen izni kaybediyor ama
kendisine doğrudan verilen rolü koruyor; devre dışı bırakılan pasifleşiyor ve
oturumu düşüyor (TC2). SAML, LDAP bind (AD ve OpenLDAP) ve yerel giriş için
ayrı testler geçiyor; kapalı bir yöntemle giriş API'den de reddediliyor; LMS'e
yapılan hatalı LDAP denemeleri test dizinindeki hesabı kilitlemiyor. Servis
hesabı parolası loglarda görünmüyor, veritabanında şifreli. Müşterinin
dizininde kabul testi yapılmış; dizin AD ise domain controller'ların imzalama
ve kanal bağlama ayarlarıyla.

---

### K1 · İçerik üretimi

**Faz raporu (F3).** Dizin modülü (`src/modules/directory`): bağlantı ayarları
(bind parolası şifreli, hiç geri dönmez), bağlantı testi, kuru çalıştırma ve
gerçek senkronizasyon, geçmiş, zamanlanmış iş. Giriş tek akışta birleşti:
kullanıcının `source` alanı parolayı yerel Argon2id ile mi yoksa dizine bind ile
mi doğrulayacağını belirler; üç yöntem yönetimden açılıp kapanıyor ve kapalı
yöntem API'de de reddediliyor. Gruba rol verme, kullanıcının geçerli
yetkilerinin kaynağıyla birlikte gösterilmesi ve yönetimde "Dizin ve giriş"
bölümü tamam.

Testler: toplam 225 birim/entegrasyon (içinde **gerçek bir OpenLDAP sunucusuna**
karşı 30 test: bağlantı, senkronizasyon, giriş) ve 10 uçtan uca test geçiyor.

Kararlar ve sapmalar:

- İç içe gruplar AD'nin `IN_CHAIN` kuralıyla değil istemci tarafında çözülüyor. Bu, aynı kodun AD'de ve OpenLDAP'ta çalışmasını ve gerçek sunucuyla test edilmesini sağlıyor (ADR-006 güncellendi). AD'nin `member;range` sayfalaması (1500+ üye) uygulandı ama yalnızca birim düzeyinde doğrulanabildi.
- **Gerçek bir Active Directory'ye karşı test yapılamadı.** Bu ortamda Samba AD DC yok. AD'ye özgü parçalar (`objectGUID` bayt sırası, `userAccountControl` filtresi, `sAMAccountName`, `member;range`) birim testleriyle ve sentetik girdilerle kapsanıyor; müşterinin AD'sinde kabul testi hâlâ gerekli (risk kaydında).
- Senkronizasyon güvenlik durdurması: aktif dizin kullanıcılarının yarısından fazlası sonuçta yoksa (en az 10 kullanıcı varken) hiçbir şey değiştirilmez.
- Parolalı bir yerel hesapla aynı e-postaya sahip dizin kaydı **bağlanmaz**, uyarı olarak raporlanır; parolasız hesap (SAML ile oluşmuş) bağlanır. Dizinde yeniden oluşturulup yeni kimlik alan, eskiden senkronizasyonun pasifleştirdiği hesap aynı kişi sayılıp yeniden bağlanır.
- Dizin erişilemezse giriş 503 döner ve başarısız deneme sayılmaz.
- LMS kilitleme eşiği LDAP kullanıcıları için ayrı (`LDAP_LOCKOUT_THRESHOLD`, 3).
- Yönetici hesabı gibi yerel hesaplar dizin kapalıyken de girebilir; "en az bir yöntem açık kalmalı" kuralı kilitlenmeyi önler.

#### F4 · Kurs, bölüm ve video modeli; kurs oluşturucu — L — **tamamlandı**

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

**Faz raporu (F4).** Katalog modülü (`src/modules/catalog`): kurs, sürüm,
bölüm, ders, kategori, ortak eğitmen, görünürlük kuralı. Kurs oluşturucu
ekranı (`/courses/[id]/edit`): sürükle-bırak ve klavyeyle sıralanabilen
müfredat (`@dnd-kit`, MIT, paketlenir), düğmeyle yukarı/aşağı taşıma, dersi
başka bölüme taşıma, satır içi başlık düzenleme, kurs bilgileri, görünürlük,
ortak eğitmenler, "katılımcı gözüyle önizle". Kurslarım listesi, sidebar
bağlantısı.

Testler: 243 birim/entegrasyon (18'i katalog: sahiplik, IDOR, sıralama,
bayat istemci, silme/arşivleme) ve 15 uçtan uca (axe dâhil) geçiyor.

Kararlar ve sapmalar:

- Yetki: `COURSE_VIEW/EDIT/DELETE` yalnızca kursun sahibi ve ortak eğitmenleri için geçerli; `COURSE_MANAGE_ALL` (Admin) hepsine erişir. Başkasının kursu API'de 403, sayfada 404.
- Sürüm durumu `DRAFT` ve `CHANGES_REQUESTED` dışında içerik değiştirilemez (sunucuda zorlanıyor). Durumları değiştiren makine F7'de; şimdilik her kurs taslak başlıyor, testler diğer durumları doğrudan veritabanında kuruyor.
- Silme kuralı: hiç yayımlanmamış kurs silinir; yayımlanmış kurs arşivlenir. "Kayıtlı katılımcısı varsa silinmez" kuralı kayıt modeli (F8) gelince genişleyecek; o güne kadar yayımlanma ölçütü kullanılıyor.
- Sıralama tek istekte tüm müfredatı gönderir; eksik veya fazla öğe içeren (bayat) istek 409 ile reddedilir, sessizce içerik silmez.
- Ders türü şimdilik yalnızca video (makale ve PDF öneriydi, kapsama alınmadı). Derslerde video bağlantısı F5'te eklenecek; oluşturucu "Video eklenmedi" gösteriyor.
- Kapak görseli alanı (`coverKey`) şemada var ama yükleme arayüzü yok; ayrı bir ihtiyaç doğarsa F8'de eklenir.
- Bölüm sınavının yeri F10'da `Section`'a bağlanacak `Quiz` modeliyle gelecek.

#### F5 · Video işleme hattı — L — **tamamlandı**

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

**Faz raporu (F5).** Medya modülü (`src/modules/media`): parçalı yükleme
(8 MB parça, ofset protokolü, satır kilidi), `ffprobe` doğrulaması, tek
FFmpeg çağrısıyla çok kaliteli HLS (kaynaktan büyük basamak üretilmez),
kapak karesi, WebVTT altyazı, durum takibi ve temizlik işi. Worker'da
dönüştürme ayrı bir döngüde, `TRANSCODE_CONCURRENCY` ile sınırlı çalışır;
genel işler uzun bir dönüştürmenin arkasında beklemez. Oluşturucuda ders
satırından yükleme: ilerleme çubuğu, iptal, kopmada kaldığı yerden devam,
hazırlık durumu ve hata mesajı.

Testler: 27 yeni entegrasyon testi (gerçek FFmpeg ile hazırlanmış dosyalar:
parça birleştirme bayt bayt, tekrarlanan/atlanan parça, boyut ve tür reddi,
metin dosyası/sahte MP4/yalnız ses reddi, sesiz video, basamak planı, orijinali
silme ayarı, worker ölümü sonrası iş geri alma, yetkisiz erişim, altyazı,
temizlik) ve 2 yeni uçtan uca test geçiyor.

Kararlar ve sapmalar:

- Devam ettirme için `HEAD` yerine `GET /uploads/:id` kullanılıyor (gövdeli yanıt istemciyi sadeleştiriyor); ADR-008 güncellendi.
- Eski `MAX_UPLOAD_SIZE`, `ALLOWED_*_TYPES`, `THUMBNAIL_WIDTH` ayarları ve çok parçalı (multipart) video yolu kaldırıldı; kapsamı yalnızca logo yükleme karşılıyor.
- Kabul edilen kapsayıcılar: mp4, m4v, mov, webm, mkv; en az bir video akışı zorunlu, yalnız ses reddedilir. Süre sınırı `MAX_VIDEO_MINUTES` (240).
- Dönüştürme süresi bu geliştirme makinesinde (4 vCPU, `veryfast`) ölçüldü: 2 dakikalık 1080p kaynak (121 MB) 360/720/1080 üçlüsüne 76 sn'de dönüştü, yani gerçek sürenin yaklaşık %63'ü. Dokümandaki "1 GB'lık video" ölçütü için gerçek boyutlu bir deneme referans sunucuda F15'te yapılacak; burada yalnızca oran doğrulandı.
- Altyazı arayüzü (yükleme düğmesi) yalnızca API olarak var; oynatıcı F6'da altyazıları gösterecek, eğitmen ekranına altyazı yönetimi F6'da eklenecek.

#### F6 · Video oynatma ve güvenli teslim — M — **tamamlandı**

**Hedef:** Hızlı, erişilebilir, yetkisiz erişime kapalı oynatma.

**Kapsam:**

- Oynatıcı: hls.js, kalite seçimi, oynatma hızı (üst sınır yapılandırmayla), altyazı, klavye kısayolları, tam ekran, kaldığı yerden devam
- İzlenen en uzak noktanın ötesine atlama engeli (varsayılan açık, kurs bazında kapatılabilir)
- Oynatma listesi ve bölüt uç noktaları: her istekte oturum ve kurs kaydı kontrolü, dosyanın diskten akıtılması
- Oynatıcı üzerinde kullanıcı adı filigranı
- İndirme düğmesi yok, sağ tık menüsü kapalı

**Bitti sayılır:** Oturumu olmayan istek bölüt alamıyor; kursa kayıtlı olmayan
kullanıcı ne oynatma listesini ne bölütleri alabiliyor; tüm kontroller
klavyeyle kullanılabiliyor (axe temiz); Playwright ile oynat-durdur-devam et
senaryosu geçiyor.

**Faz raporu (F6).** `VideoPlayer` bileşeni (hls.js, paketlenir, dış kaynak
yok; Safari'de yerel HLS yedeği): kalite seçimi (otomatik dâhil), oynatma hızı
(`WATCH_MAX_RATE` üst sınırı), WebVTT altyazı, tam ekran, klavye kısayolları
(boşluk/k, ←/→ 5 sn, j/l 10 sn, m, f, c), kaldığı yerden başlatma parametresi,
ileri sarma engeli (`allowSeekAhead=false` iken en uzak oynatılan noktanın
ötesine geçilemez), her 30 sn'de köşe değiştiren kullanıcı adı filigranı,
yerel indirme ve sağ tık menüsü kapalı. Teslim `src/modules/media/delivery.ts`:
`GET /videos/:id/hls/*`, `/poster`, `/subtitles/:lang`; her istek oturumu ve
erişimi denetler, yalnızca dönüştürücünün ürettiği dosya adları kabul edilir
(izin listesi), `READY` olmayan video hiçbir şey vermez, başkasının videosu 404.
Kurs önizlemesinde ders başlığına tıklayınca gerçek oynatıcı açılır; oluşturucuda
altyazı yönetimi (dil, etiket, dosya, silme) eklendi.

Testler: 6 yeni entegrasyon testi (sahip/ortak eğitmen/Admin erişir; ilgisiz
eğitmen ve katılımcı her dosya türü için 404; yol aşımı ve üretilmeyen adlar
reddi; `READY` olmadan teslim yok) ve 1 uçtan uca (yükle → dönüştür → altyazı →
oynat/duraklat/klavye → hız tavanı, kalite, filigran, indirme yok → axe temiz →
oturumsuz 401, katılımcı 404). 18 uçtan uca test toplamda geçiyor.

Kararlar ve sapmalar:

- Kayıtlı katılımcıya teslim F8'e bağlı: kayıt modeli yok, bu yüzden bugün yalnızca videonun yükleyicisi, kursun eğitmenleri ve Admin görebilir. `canAccessVideo` kayıt kuralını F8'de ekleyecek tek yer. "Kayıtsız kullanıcı alamıyor" ölçütü şimdilik katılımcının hiçbir şey alamamasıyla sağlanıyor.
- Uç nokta adları `playlist.m3u8` / `segments/*` yerine `hls/*` oldu (göreli URL'lerle oynatıcı ve Safari için daha sade); API.md güncellendi.
- Teslim dosyayı baştan sona akıtıyor, `Range` desteği yok: bölütler küçük (6 sn) ve hls.js bölütleri bütün istiyor. Büyük orijinal dosya hiç teslim edilmiyor.
- "Kurs bazında ileri sarma kapatılabilir" ayarı oynatıcıda parametre olarak var (`allowSeekAhead`); kurs ayarı olarak depolanması ve öğrenme ekranına bağlanması F9'da yapılacak. Önizleme serbest sarmaya izin verir.
- Sunucu tarafındaki asıl izleme güvencesi (aralık birleştirme, hız sınırı) F9'dadır; oynatıcıdaki sarma engeli yalnızca kullanım kolaylığıdır, güvenlik kontrolü sayılmaz.

#### F7 · Kurs sürümleri ve yayın akışı — M — **tamamlandı**

**Hedef:** Yayındaki içeriğin değişmemesi ve her değişikliğin izlenebilmesi.

**Kapsam:**

- Yayındaki sürüm değişmez; düzenleme yeni bir taslak sürüm açar; sınav soruları sürüme dâhil
- Değişmeyen derslerde ilerlemenin yeni sürüme taşınması
- Durum makinesi. Yayın onayı (öneri §5.2/8) kabul edilirse: `DRAFT → IN_REVIEW → CHANGES_REQUESTED | APPROVED → PUBLISHED → ARCHIVED`. Edilmezse: `DRAFT → PUBLISHED → ARCHIVED`, eğitmen kendisi yayımlar. Her iki durumda da tek bir durum makinesi.
- Önceki sürümle karşılaştırma (eklenen, silinen, değişen dersler ve sorular)

**Bitti sayılır:** Yayındaki sürüm API'den değiştirilemiyor; denemesi süren
katılımcı denemeyi eski sürümün sorularıyla bitiriyor; her geçiş için birim
testi var ve her geçiş denetim kaydında.

**Faz raporu (F7).** `src/modules/catalog/workflow.ts` tek durum makinesi
(saf fonksiyon; her sürüm geçişi `nextStatus`'tan geçer), `versions.ts`
geçişleri uygular. `COURSE_REVIEW_REQUIRED` kapalıyken `DRAFT → PUBLISHED`,
açıkken `DRAFT → IN_REVIEW → CHANGES_REQUESTED | APPROVED → PUBLISHED`; yeni
sürüm yayımlanınca eskisi `ARCHIVED` olur. Yayındaki sürüm `Course.publishedVersionId`
ile işaretlenir (katılımcılar bunu görür), oluşturucu `currentVersionId`'yi düzenler.
"Yeni sürüm aç" yayındaki sürümün ayrıntı, müfredat, video ve görünürlük
kurallarını taslağa kopyalar; dersler aynı `lessonKey`'i taşır. Sürümler
karşılaştırılır (ayrıntılar, bölümler, eklenen/silinen/değişen dersler).
Yayın öncesi denetim: ad, en az bir bölüm, her bölümde ders, her derste `READY`
video. İnceleme: gönderilince `COURSE_REVIEW` sahiplerine, karar verilince
gönderene bildirim; her geçiş denetim kaydında (geçiş öncesi/sonrası durum,
yorum). Oluşturucuda "Yayın" paneli: durum, eksikler, sonraki adım, düzeltme
notu, sürüm geçmişi, karşılaştırma, yayın onay penceresi.

Testler: 20 entegrasyon (eksik sürüm reddi ve nedenleri; yayın; yayındaki sürümün
sekiz farklı içerik işlemiyle değiştirilememesi; iki eşzamanlı yayından yalnızca
birinin geçmesi; bayat ekran; yetki; taslak kopyası ve yayındakinin bozulmaması;
tek açık taslak; arşivleme; karşılaştırma; inceleme akışı, yorum zorunluluğu,
kendi gönderisini onaylayamama, salt okunur inceleyici, bildirimler, arşivli kurs),
13 birim (durum makinesi tüm durum×eylem×ayar çiftleri için) ve 1 uçtan uca
(eksikler → yayın → donmuş → yeni sürüm → karşılaştırma → yayın, axe temiz).
Ayrıca `toast` kapat düğmesine erişilebilir ad eklendi (axe bulgusu).

Kararlar ve sapmalar:

- İnceleme zorunluluğu ortam değişkeniyle (`COURSE_REVIEW_REQUIRED`, varsayılan kapalı) açılır; pilot sonrası karar verilmediği için ayar sayfasına taşınmadı. Açık soru olarak duruyor.
- İnceleyen kişi, gönderdiği sürümü onaylayamaz (Admin dâhil). Tek yöneticili kurulumda inceleme kapalı tutulmalı.
- Yeni yetki `COURSE_REVIEW` (Admin'de varsayılan). Sahip olan her kursu salt okunur görür ve listeler; düzenlemek için sahiplik veya `COURSE_MANAGE_ALL` gerekir. Bir inceleyici rolü için `COURSE_VIEW` + `COURSE_REVIEW` yeterlidir.
- Yayından kaldırma (yalnızca "arşivle") ve açık taslağı silip yayındakine dönme eylemleri yapılmadı; ilki kurs arşivleme ile karşılanıyor, ikincisi talep gelirse eklenir.
- Altyazı dosyaları videoya bağlı olduğundan, yayındaki sürümde de değiştirilebilir. Bunu sürüme bağlamak F9'da, oynatıcı altyazıyı sürümden okurken ele alınacak.
- İlerlemenin yeni sürüme taşınması F9'da (izleme kaydı geldiğinde) `lessonKey` üzerinden yapılacak; sınav sorularının sürümle kopyalanması F10'da `openDraftVersion`'a eklenecek. Bu iki madde F7'nin "bitti sayılır" ölçütündeki "denemesi süren katılımcı eski sürümle bitirir" maddesine de bağlı ve o fazlarda test edilecek.

---

### K2 · Öğrenme ve ölçme

#### F8 · Katalog, kayıt ve eğitim ataması — L — **tamamlandı**

**Kapsam:**

- Ana sayfa: bana atanan eğitimler, devam eden kurslar, yeni kurslar
- Kategori sayfaları, filtreler, kurs tanıtım sayfası, Türkçe tam metin arama
- Kursa kendi isteğiyle kayıt (A12)
- Kişilere eğitim ataması (Ü4): bir kurs ve bir veya birden fazla kişi seçilir; kişi seçerken bir grup seçmek, grubun o anki üyelerini seçer; atanan kişiye uygulama içi bildirim ve e-posta gider; atama iptal edilebilir; her atama ve iptal denetim kaydında
- Son tarih (Ü6): atama sırasında girilir; girilmezse hatırlatma gitmez. Atanan kişiye son tarihten 7 ve 1 gün önce ve son tarih geçtiğinde hatırlatma gider (gün sayıları sistem ayarı). Ana sayfada ve raporda geciken atamalar işaretlenir.
- Atanan kurs, görünürlük kuralı dışında kalsa bile atanan kişiye açılır
- Atama yetkisi (Ü7): "eğitim atama" izni; bu izni içeren rol kullanıcıya veya gruba verilir; tohum verisinde yalnızca Admin rolünde

**Bitti sayılır:** Türkçe karakter testleri geçiyor ("is guvenligi" araması
"İş Güvenliği" kursunu buluyor; "ı/I" ve "i/İ" dönüşümleri doğru); görünürlük
kısıtı aramada da uygulanıyor; yetkisi olmayan kullanıcı API'den atama
yapamıyor; atama izni gruptan gelen kullanıcı atama yapabiliyor, gruptan
çıkınca yapamıyor; aynı kişiye aynı kurs ikinci kez atanamıyor; pasif
kullanıcıya atama yapılamıyor; atanan kişi bildirimi ve e-postayı alıyor; her
hatırlatma tam bir kez gidiyor (zamanlayıcı iki kez tetiklense de);
tamamlanmış veya iptal edilmiş atamaya hatırlatma gitmiyor.

**Faz raporu (F8).** `src/modules/enrollment` (kayıt, atama, hatırlatma,
görünürlük) ve `catalog/browse.ts` (katalog, arama). Katılımcı ekranları:
Ana sayfa (bana atananlar, devam edenler, tamamlananlar, yeni kurslar),
`/catalog` (arama, kategori ve seviye süzgeci), `/catalog/[id]` (kurs sayfası,
"Kursa kaydol"); yetkililer için `/assignments` (liste, süzgeç, yeni atama
penceresi, iptal). Kayıt, o an yayında olan sürüme bağlanır; sonradan yayımlanan
sürüm mevcut kayıtlıyı taşımaz. Atama: kişi veya grup (grup, o anki üyelere
açılır), isteğe bağlı son tarih, uygulama içi bildirim + e-posta, iptal; her
atama ve iptal denetim kaydında. Görünürlük kuralı (departman/grup) listede,
aramada, kurs sayfasında ve kayıtta uygulanır; atama kuralı aşar. Hatırlatma:
`ASSIGNMENT_REMINDER` işi saatlik çalışır; her aşama `EnrollmentReminder`'a
benzersiz anahtarla, bildirimle aynı işlemde yazıldığı için tam bir kez gider.
Kayıtlı katılımcı artık kendi sürümündeki videoları alabiliyor (F6'da bırakılan
`canAccessVideo` kuralı).

Testler: 36 entegrasyon (Türkçe arama: "is guvenligi", "IŞIK/ışık/ISIK", "ÇALIŞAN",
"sağlık→sağlığı"; açıklama, kazanım ve ders başlığı eşleşmesi; her kelime
gerekli; `%`/`_`/`\` düz karakter; başlık sıralaması; kategori/seviye süzgeci;
grup ve departman kısıtının liste/arama/ayrıntı/kayıtta uygulanması; atamanın
kuralı aşması ve iptalle kapanması; eş zamanlı kayıt/atama tek kayıt üretir;
pasif kullanıcıya atama yok; aynı kişiye ikinci atama yok; yetkisiz kullanıcı
atayamaz; yetki gruptan gelir ve gruptan çıkınca biter; geçmiş tarih ve
yayında olmayan kurs reddi; iptal ve yeniden atama; tamamlanmış veya
kendi seçilmiş kayıt iptal edilemez; hatırlatma çizelgesi, üç aşamanın tek
seferlik gönderimi, üç eş zamanlı zamanlayıcı, tamamlanmış/iptal/pasif/tarihsiz
kayıtlara gönderilmemesi) ve 3 uçtan uca (arama → kayıt → ana sayfa; atama →
bildirim → iptal; yetkisiz erişim; axe temiz). Toplam 22 uçtan uca test.

Kararlar ve sapmalar:

- Arama PostgreSQL FTS değil, katlanmış metinde alt dize eşleşmesi: `unaccent` sonrası `ğ→g` olunca Türkçe kök bulucu "sağlığı"yı "sağlık"a indirgeyemiyor (denendi: katlanmış metinde eşleşme yok, katlanmamış metinde var). ASCII yazılmış sorgu ("is guvenligi") ancak katlama ile bulunabildiği için katlama seçildi; beş harften uzun kelimeler son harfsiz de eşleşir (sağlık→sağlığı, güvenlik→güvenliği). Gerçek bir kök bulucu değildir: "kitaplar" sorgusu "kitap"ı bulmaz. Kurs sayısı yüzlerle sınırlı olduğundan başlıkta `pg_trgm` indeksi yeterli.
- Hatırlatma gün sayıları "sistem ayarı" yerine ortam değişkeni (`REMINDER_FIRST_DAYS`=7, `REMINDER_FINAL_DAYS`=1); ayar sayfası alanı istenirse F13'te taşınır. Atama anında zaten geçmiş olan aşama atlanır (son tarihe 3 gün kala atanan kişiye "7 gün kaldı" gitmez); zamanlayıcı uzun süre kapalı kalırsa yalnızca en son aşama gider.
- Kendi seçtiği kursa sonradan atama: zaten kayıtlı sayılır ve atanmaz (sebebi "zaten kayıtlı" olarak gösterilir). Kişiyi gerçekten bağlamak istenirse mevcut kaydın atamaya çevrilmesi ayrı bir karar.
- Tamamlanmış kayıt yeniden atamayı engeller (aynı kişiye aynı kurs ikinci kez atanamaz kuralı); yıllık tekrar eğitimi F19 önerilerinde.
- Kurs sayfasında "Öğrenmeye başla" bağlantısı yok: öğrenme ekranı F9'da gelecek ve düğme o zaman eklenecek.
- Atayanın kurs listesi, görünürlük kuralından bağımsız tüm yayındaki kurslardır (atama kuralı aşar); ancak yalnızca `ENROLLMENT_ASSIGN` sahibi görür.
- Tohum verisinde izin yalnızca Admin rolünde. Başka role vermek için Yönetim > Roller.
- Kurs oluşturucuda gerçek bir yarış düzeltildi (F4'ten kalma, aralıklı uçtan uca hatası olarak yakalandı): art arda yapılan iki değişiklik (örn. yukarı taşı, sonra başka bölüme taşı) sunucuya ters sırada ulaşıp eskisi kazanabiliyordu. Artık istekler kullanıcının yaptığı sırayla birbiri ardına gönderiliyor ve ekrana yalnızca en yeni yanıt yazılıyor.

#### F9 · Öğrenme ekranı ve izleme takibi — L — **tamamlandı**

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

**Faz raporu (F9).** `src/modules/progress` (izleme hesabı) ve
`src/modules/assessments/state-machine.ts` (bölüm kapısı; her geçiş buradan
geçer). Öğrenme ekranı `/learn/[courseId]`: solda müfredat (ders işareti, yüzde,
bölüm sınavı durumu), ortada oynatıcı, altta genel bakış; ana sayfa ve kurs
sayfasından "Öğrenmeye devam et" son konumdan açar. Oynatıcı izlediği aralıkları
(medya saniyesi) her 15 sn'de ve durdurma/sarma/bitiş/sekme gizlenme anlarında
bildirir; ilerleme çubuğu ve `aria-live` duyurusu var.

Sunucu hesabı: bildirim yalnızca aralık taşır (`.strict()`: `userId`, `score`,
`completed` reddedilir; kişi oturumdan gelir). Aralıklar videonun içine kırpılır,
birleştirilir (aynı saniye bir kez sayılır) ve bir bildirimin sayılabilecek
toplamı `son bildirimden bu yana gerçek süre × azami hız + pay` ile sınırlanır;
aşan kısım kesilir (ilk saniyeler tutulur) ve oturumda `rejectedSec` olarak
kaydedilir. Gerçek süre bildirim başına `3 × WATCH_SIGNAL_INTERVAL_SEC` ile
sınırlı: uzun bir sessizlik uzun bir iddia satın alamaz. Saat ders (kayıt) başına
tek olduğundan iki sekme birlikte gerçek zamandan hızlı ilerleyemez. Ders,
kapsanan süre ≥ süre − 2 sn olunca biter; bölümün tüm dersleri bitince kapı
`LOCKED → OPEN` olur. Atlanan kısım boşluk bırakır, izlenmeden ders bitmez.
`WatchSession`/`WatchInterval` raporlar için kimin neyi ne zaman izlediğini tutur.

Testler: 11 birim (aralık aritmetiği) ve 20 entegrasyon (dürüst bildirim dizisi
dersi bitirir; saniyeler içinde "tüm videoyu izledim" iddiası sayılmaz; azami hız
geçilemez; uzun sessizlik iddia satın alamaz; çakışan ve tekrarlanan saniye bir
kez sayılır; atlama boşluk bırakır; tolerans 98 sn'de tamam, 97'de değil; video
sınırına kırpma; oturum kaydı; kapı yalnızca bölümün tüm dersleri bitince açılır
ve bir kez açılır; kayıtsız kullanıcı, başkasının oturumu, iptal edilmiş kayıt,
başka sürümün dersi 404; gövdedeki sahte alanlar reddi; yenilemede ilerleme ve
devam noktası; iki sekme aynı anda kayıp ve çift sayım olmadan; iki sekme tek
saat) ve 1 uçtan uca TC5 (kayıt → 2x oynat → ders tamamlandı → "Sınav açık" →
yenilemede korunuyor; sahte iddia ve sahte alanlar; kayıtsız kişi 404; axe temiz).
Toplam 23 uçtan uca test.

Kararlar ve sapmalar:

- Kapı yalnızca LOCKED/OPEN'a gidiyor; sınav (PASSED, REWATCH, deneme) F10'da aynı durum makinesine eklenecek. Ekranda bölüm durumu şimdilik yalnızca "Sınav kilitli / açık".
- Kayıt, sürümüne bağlı kaldığı ve başka sürüme taşınmadığı için "ilerlemenin yeni sürüme taşınması" bugün gerekmiyor; `lessonKey` bunun için hazır. Taşıma, yinelenen eğitim (F19) kaydı yeni sürüme geçirdiğinde yapılacak.
- İleri sarma engeli oynatıcıda açık (öğrenme ekranında); yalnızca "en uzak izlenen" noktaya kadar sarılır. Kurs bazında kapatma ayarı yapılmadı: atlanan bölüm zaten tamamlanmayı engellediğinden kullanıcı deneyimi dışında bir işlevi yok; istenirse F13'te `CourseVersion` alanı olarak eklenir.
- "Kaynaklar" sekmesi yok: derse bağlı ek dosya kapsamda değil. Genel bakış tek bölüm olarak gösteriliyor.
- Hileye karşı sınır: gerçek zamanda oynatılmış gibi görünen ama izlenmemiş (sessiz, arka planda açık) video ayırt edilemez; dokümanın da kabul ettiği gibi bu sınır yalnızca hızlı atlatmayı ve toplu sahte iddiayı engeller.
- Bildirim sırasında ağ hatası olursa oynatıcı aralıkları saklar ve bir sonraki bildirimle yollar; sekme kapanırken `keepalive` ile son bildirim gönderilir. Bu kayıp tolere edilen tek durumdur: son 15 saniye eksik kalabilir, ders yeniden açılınca tamamlanır.

#### F10 · Bölüm sonu sınavları ve deneme kuralı — L — **tamamlandı**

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

**Faz raporu (F10).** `src/modules/assessments`: durum makinesi
(`state-machine.ts`, saf), tek geçiş noktası (`applySectionEvent`: durumu okur,
makineye sorar, yazar, denetler, döngüyü artırır, son bölüm geçilince kaydı
tamamlar), yazım (`quiz.ts`), deneme (`attempts.ts`). Sınav bölüme bağlı olduğundan
sürümün parçası: yayındaki sürümün soruları değişmez, yeni taslak soruları aynı
`questionKey`'lerle kopyalar, sürüm karşılaştırması soru ve sınav ayarı
farklarını gösterir. Yayın için her bölümde en az bir sorulu sınav gerekir.
Oluşturucuda bölüm başına "Sınav" penceresi (tür, soru, şık, doğru işareti,
geçme yüzdesi, karıştırma); öğrenme ekranında "Sınava gir", sınav, sonuç ve
yeniden izleme mesajı; Yönetim > Ayarlar > Sınav'da varsayılan deneme hakkı.

Kurallar: sınav yalnızca bölüm `OPEN` iken açılır; kişi başına tek açık deneme
(yeniden istek açık olanı döndürür, eşzamanlı iki istek tek deneme üretir);
puan sunucuda hesaplanır, bir soru ancak tam doğru şık kümesiyle doğru sayılır,
geçme `>=` eşiği; cevap gövdesi `.strict()` (puan, geçti, kimlik reddedilir) ve
yalnızca sorunun kendi şıklarını kabul eder; deneme başkasının adına açılamaz
veya gönderilemez (404). Doğru cevaplar hiçbir yanıtta yok; yalnızca geçtikten
sonra sonuç yanıtında gösterilir, başarısız denemede soru başına doğru/yanlış
bilgisi var ama cevap yok. Son hak da başarısızsa bölüm `REWATCH` olur ve döngü
2'ye geçer: dersler ve deneme sayacı bu döngüde sıfırdan sayılır, eski kayıtlar

1. döngü olarak kalır; videolar yeniden izlenince `OPEN` ve hak 3/3. Tüm bölümler
   geçilince kayıt `COMPLETED` olur (`ENROLLMENT_COMPLETED` denetim kaydı).

Testler: 14 birim (durum makinesi: her geçiş ve her red tek tek) ve 29 entegrasyon
(şema doğrulaması; kaydet-oku-değiştir; sahiplik; yalnızca yöneticinin deneme
sayısını değiştirmesi; sistem varsayılanı; yayındaki sürümde değişmezlik ve yayın
şartı; taslağa kopya ve karşılaştırma; kilitliyken açılamama; yanıtta doğru cevap
yok; tek açık deneme ve eşzamanlılık; başkasının denemesi; karıştırma; puanlama
(tek/çoklu/doğru-yanlış, eşik, boş cevap); geçersiz cevaplar; ikinci gönderim;
eşzamanlı iki gönderim; TC6 üç başarısızlık → yeniden izleme → yeni döngü; son
hakta geçiş; tek haklık sınav; sistem varsayılanı; denetim kayıtları; kursun
tamamlanması; sınavsız bölüm) ve 2 uçtan uca (sınav yazımı; TC6'nın tamamı: kayıt →
izle → 3 başarısız → videolara dön → yeniden izle → geç → kurs tamamlandı; başkası
denemeyi okuyamaz veya puan gönderemez). Toplam 25 uçtan uca test.

Kararlar ve sapmalar:

- Her bölüm için sınav yayın şartı (dokümanın "her bölüm sonunda quiz"i). F10 öncesi sınavsız yayımlanmış sürümlerde bölüm, videoları bitince tamamlanmış sayılır; kurs onlarla da tamamlanabilir. Yeni yayında sınavsız bölüm kalmaz.
- Başarısız denemede doğru cevap gösterilmiyor (paylaşılmasın), geçince gösteriliyor. İstenirse eğitmen bazında "cevapları göster" seçeneği eklenebilir.
- Deneme süresi sınırı yok; açık deneme sayfa kapanınca saklanır ve "Sınava devam et" ile sürer. Süreli sınav istenirse F19 önerileri arasında.
- Soru ve şık karıştırma kişi ve deneme başına bir kez yapılıp `layout` olarak saklanır; devam edince aynı sıra gelir.
- Deneme sayısını yalnızca `COURSE_MANAGE_ALL` sahibi (Admin) değiştirir; sınav yazarken eğitmen mevcut değeri bozmadan sorulara devam edebilir. Sistem varsayılanı `SETTINGS_EDIT` ile.
- Kayıt tamamlanınca sertifika F11'de üretilecek; tamamlanma anı (`completedAt`) ve denetim kaydı hazır.

#### F11 · Sertifikalar — M — **tamamlandı**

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

**Faz raporu (F11).** `src/modules/certificates`: kayıt tamamlanınca
(`completeEnrollmentIfDone`) aynı işlemde `CERTIFICATE_RENDER` işi kuyruğa
girer (`certificate:<kayıt>` anahtarıyla), worker `issueCertificate` ile PDF
üretir. Kayıt başına tek sertifika benzersiz anahtarla güvence altında; numara
(`SRT-XXXX-XXXX-XXXX`, karışan harfler yok) rastgele ve `number` benzersiz
kısıtlı, çakışırsa yeniden denenir; ad ve eğitim adı kopyalanır, belge sonradan
değişmez. PDF (pdf-lib, A4 yatay): logo, başlık, ad, metin, tarih, numara,
imzalayan, QR (`/verify/<numara>`). Türkçe için pakete eklenmiş DejaVu Sans
gömülür (`assets/fonts`). Şablon (başlık, `{name}`/`{course}` metni, imzalayan)
Yönetim > Ayarlar > Sertifika'da. İndirme yalnızca sahibine (başkası, Admin dâhil,
404); kayıt listesini Admin tümü, Eğitmen kendi kursları için görür; iptali
yalnızca Admin gerekçeyle yapar, iptal edilen sertifika doğrulamada "geçersiz"
görünür ve indirilemez. Doğrulama sayfası giriş yapmış kişiye açık. Ekranlar:
`/certificates` (benim sertifikalarım, doğrula, kayıt, iptal), `/verify/[numara]`.

Testler: 11 entegrasyon (numara biçimi ve çeşitliliği; tamamlanmadan verilmez;
üç eş zamanlı çalıştırma tek sertifika; veritabanı numara çakışmasını reddeder;
`pdftotext` ile PDF'te "Çağrı Işıklı Şükrü Öğüt İğne" doğru; şablon yetkisi; indirme
yalnızca sahibine; kayıt kapsamı; doğrulama büyük/küçük harften bağımsız ve bilinmeyen
numara 404; iptal yetkisi, gerekçe, denetim, geçersiz görünme) ve TC7 (TC6 akışının
devamı: tamamlama → worker → sertifika → PDF indirme → Admin indiremez → doğrulama
geçerli → iptal → geçersiz → sahibi indiremez; axe temiz).

Kararlar ve sapmalar:

- İmza görseli yüklemesi yapılmadı; şablonda imzalayan adı ve unvanı yazı olarak var, logo marka ayarından geliyor. Görsel imza istenirse şablona dosya alanı eklenir.
- Sertifika üretimi PDF'i ilk kez yazarken bildirim gönderir; yeniden çalıştırma ikinci bildirim üretmez (PDF zaten var).
- Yeni bildirim türü `CERTIFICATE_ISSUED`.
- Doğrulama yalnızca giriş yapmış kişiye açık (iç ağ); QR kod yabancı biri tarafından okutulursa giriş sayfasına düşer.
- Çok sürümlü kurslarda sertifika, kaydın bağlı olduğu sürümü (`versionId`) kaydeder.

#### F12 · Raporlar ve aktivite kayıtları — M — **tamamlandı**

**Kapsam:**

- Kullanıcı ilerleme raporu: kurs, bölüm, izlenen videolar ve zamanları, sınav denemeleri, puanlar, döngü sayısı, sertifika tarihi
- Kurs raporu: kayıt, tamamlama, bölüm bazında takılma noktaları, "kaçıncı denemede geçti" dağılımı
- Sertifika raporu: kim, hangi sertifikayı, ne zaman
- Atama raporu: kime ne atandı ve son tarihi ne; kim başlamadı, kim devam ediyor, kim tamamladı, kim gecikti
- Filtreler, grafikler, CSV ve JSON dışa aktarma
- Eğitmen yalnızca kendi kurslarının raporlarını görür

**Bitti sayılır:** TC8 geçiyor; sayılar sabit test verisiyle beklenen
değerlerle eşleşiyor; CSV formül enjeksiyonu koruması geçiyor; Eğitmen başka
bir kursun raporunu API'den de alamıyor.

---

**Faz raporu (F12).** `src/modules/reports`: beş rapor, hepsi sunucuda
kapsamlanır (Admin tüm kurslar; Eğitmen yalnızca kendi kursları, başka kurs
istemek 403) ve tek fonksiyonla ekrana, JSON'a ve CSV'ye gider.
Kullanıcı ilerleme (kayıt başına: ilerleme %, geçilen bölüm, döngü, sınav
denemesi, sertifika no/tarihi), etkinlik kayıtları (kişi bazında video izleme
oturumu ve süresi, kabul edilmeyen saniyeler, sınav denemesi/puan/döngü,
sertifika, kayıt/atama; en yeni üstte), kurs (bölüm başına kayıtlı, sınavı açan,
geçen, bekleyen, yeniden izleyen, 1./2./3.+ denemede geçen dağılımı), atama
(başlamadı/devam ediyor/tamamladı/gecikti/iptal) ve sertifika raporu. Filtre:
kurs, kişi (ad/e-posta), durum, tarih aralığı. CSV mevcut tek koruyucudan geçer
(`= + - @`, sekme ve satır başı önüne `'`). Her rapor çalıştırması `REPORT_RUN`
olarak denetim kaydına yazılır. `/reports` ekranı: sekmeler, filtreler, özet,
kurs raporunda bölüm çubukları, CSV/JSON indirme.

Testler: 13 entegrasyon (sabit veriyle: Ada ikinci denemede geçip sertifika alır,
Cem üç kez kalıp videolara gönderilir, Bob atanıp gecikir; beklenen sayılar her
raporda eşleşir; TC8: bir kişinin izleme ve deneme listesi, puanlar, döngü,
sertifika tarihi; tarih ve kişi süzgeci; Eğitmen başka kursu hiçbir rapor türünde
alamaz ve kapsamsız istekte yalnızca kendininkini görür; Katılımcı reddi; denetim;
CSV formül koruması) ve 2 uçtan uca (Admin gezinir, CSV/JSON alır, axe temiz;
Eğitmen yabancı kursta 403, Katılımcı 404/403). Toplam 27 uçtan uca test.
Bu fazda ayrıca F11'de aralıklı görülen bir yarış düzeltildi: aynı sertifikayı eş
zamanlı üreten iki çalıştırma, PDF'i kaydeden dışında bildirim göndermiyor.

Kararlar ve sapmalar:

- Grafik olarak yalnızca kurs raporunda bölüm çubukları var; zaman serisi grafikleri yapılmadı (kayıt sayısı küçük, tablo yeterli).
- Her rapor en çok 5000 satır döner; ekranda ilk 200 gösterilir, kalanı dışa aktarmayla alınır.
- "Kişi" filtresi ad veya e-posta içerir araması; API ayrıca `userId` alır.
- Rapor izni ayrı bir yetkidir (`REPORT_VIEW`; Admin ve Eğitmen rollerinde var); yalnızca atama izni olan kişi atama raporunu göremez.
- Tarihler JSON ve CSV'de ISO-8601 (UTC); ekranda Türkiye biçimiyle gösterilir.

### K3 · Üretime hazırlık ve pilot

#### F13 · KVKK, veri saklama ve şifreleme — M — **tamamlandı**

**Kapsam:** İlk girişte aydınlatma metni ve onay kaydı; saklama politikaları;
pasif kullanıcının kişisel verisinin süre sonunda anonimleştirilmesi (A9);
kişinin kendi öğrenme kayıtlarını dışa aktarabilmesi; şifreleme anahtarını
yenileme prosedürü (sırların şifrelenmesi F2'de geldi); A11 kararına göre
alan düzeyinde şifreleme.

**Bitti sayılır:** TC9'un KVKK kısmı geçiyor; anonimleştirmeden sonra
raporlardaki toplamlar değişmiyor; saklama süreleri hukuk ekibiyle teyit
edilmiş.

**Faz raporu (F13).** `src/modules/privacy`. Aydınlatma metni: Yönetim >
Ayarlar > Gizlilik'te düzenlenir; "yeni sürüm" işaretlenirse herkes yeniden
onaylar. İlk girişte (ve sürüm değişince) `(app)` düzeni kişiyi `/consent`
ekranına yönlendirir, onay `PrivacyConsent`'e ve denetim kaydına yazılır. Kişinin
kendi verileri `GET /me/export` ile JSON olarak iner (kullanıcı menüsü > "Verilerimi
indir"; yalnızca oturumun sahibi, parola özeti yok, denetim kaydı var). Saklama:
her gece `retention-cleanup` işi pasif hesapları süre sonunda anonimleştirir
(ad, e-posta, kullanıcı adı, parola, bağlantılar, rol/grup, oturum ve bildirim
silinir; sertifikadaki ad değişir; izleme, deneme ve sertifika kayıtları kalır, bu
yüzden rapor toplamları değişmez), okunmuş bildirim, e-posta kaydı ve biten işleri
siler. Anahtar yenileme: `npm run secrets:rotate` SMTP ve dizin parolalarını tek
işlemde yeni `SECRETS_KEY` ile yeniden şifreler ve çözerek doğrular
(`DEPLOYMENT.md`'de prosedür).

Testler: 8 entegrasyon (onay: ilk durum, tek kayıt, tekrar onay zararsız, yeni sürümde
yeniden istenir, eski sürüm reddi, yetki; dışa aktarma yalnızca kişinin kendi
verisini içerir; anonimleştirme etkin hesaba dokunmaz, kimliği siler, kayıtları
tutar, rapor toplamları aynı kalır; saklama işi eşikleri ve `0` ile kapatmayı uygular;
anahtar yenileme eski anahtarı geçersiz kılar, yanlış eski anahtarda hiçbir şey
değişmez) ve 1 uçtan uca (yeni sürüm → giriş → onay ekranı, başka sayfa yönlendirir,
axe temiz → onay → verilerimi indir; katılımcı yönetim ucuna giremez). Mevcut tüm
uçtan uca testlerin `login` yardımcısı onay ekranını geçecek şekilde güncellendi.
Toplam 28 uçtan uca test.

Kararlar ve sapmalar:

- A9: pasif hesap önce kapanır, saklama süresi (varsayılan 3 yıl) sonunda anonimleşir. **Süre hukuk ekibiyle teyit edilmedi**; bu F13'ün "bitti sayılır" ölçütünün açık kalan tek maddesidir (açık soru olarak duruyor).
- A11: alan düzeyinde şifreleme yapılmadı (ad ve e-posta arama/sıralamayı bozar); sırlar AES-256-GCM, kişisel veri disk şifrelemesi, TLS ve şifreli yedekle korunur. Belirli bir alan (ör. çalışan numarası) için istek gelirse eklenir.
- Denetim kaydındaki `actorEmail` anonimleştirmede değiştirilmez: denetim kaydı değiştirilemez olmalı (F14'te hash zinciri) ve güvenlik kanıtıdır. Hukukla teyit edilecek ikinci madde.
- Onay kapısı yalnızca arayüzde (sayfa düzeni); API uçları onaysız çağrılabilir. Aydınlatma bir bilgilendirme/kayıt yükümlülüğüdür, yetkilendirme değil; giriş yolu arayüzden geçtiği için pratikte atlanamaz.
- Mevcut `RetentionPolicy` tablosu ve `dryRun` seçeneği kullanılmadı; süreler ortam değişkeniyle ayarlanır (daha az hareketli parça). Kuru çalıştırma istenirse F19'da eklenir.

#### F14 · Güvenlik sıkılaştırma ve denetim kaydı bütünlüğü — M — **tamamlandı**

**Kapsam:** `SECURITY.md` tehdit tablosunun baştan sona taranması; IDOR
testleri (başkasının izleme kaydı, denemesi, sertifikası, raporu); oran
sınırlama (giriş, sınav gönderimi, izleme sinyali); CSP; denetim kaydına hash
zinciri ve zinciri doğrulayan komut; başarısız giriş ve yetki reddi
olaylarının kaydı; parola politikası (A10); SQL enjeksiyonu testleri; kontrol
listesi için [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/).

**Bitti sayılır:** TC9 geçiyor; zincirde bir satır elle değiştirildiğinde
doğrulama komutu kırılan yeri gösteriyor; tehdit tablosundaki her satırın
karşılığında bir test veya yazılı gerekçe var.

**Faz raporu (F14).** `SECURITY.md` tehdit tablosu satır satır tarandı; her
satırın karşılığı bir test dosyası veya yazılı gerekçe olarak tabloya işlendi.
Denetim kaydı hash zincirine bağlandı: veritabanı tetikleyicisi (`seq`, `prevHash`,
`hash`; advisory kilit altında, eş zamanlı yazmada bile doğru sıra) ve satırın
değiştirilmesini/silinmesini engelleyen ikinci tetikleyici; mevcut satırlar geçişte
zincire alındı. `npm run audit:verify` ve `GET /admin/audit-logs/verify` zinciri
yeniden hesaplayıp ilk kırık satırı (`hash`, `previous-hash`, `gap`) söyler. Her
yetki reddi (`AUTHZ_DENIED`: kişi, yol, yöntem, IP, istenen yetki) denetim kaydına
yazılır; başarısız giriş kaydı F3'ten var. Oran sınırı: her yazma isteği kişi başı
dakikada `RATE_LIMIT_MUTATION_MAX`, izleme sinyali 90, sınav açma/gönderme 20
(429). Ara katman, `%00` içeren adresleri 400 ile reddeder.

Testler: 7 entegrasyon (25 eş zamanlı yazma tek zincir; uygulama üzerinden
UPDATE/DELETE reddi; kullanıcı silinince kayıt kalır ve zincir sağlam; satır elle
değiştirilince doğrulama o satırı gösterir; satır silinince "boşluk"; arama, rapor ve
sertifika numarasında enjeksiyon dizileri yalnızca veri) ve 2 uçtan uca (CSP ve
başlıklar, `unsafe-inline` yok; yetki reddi denetim kaydında, zincir sağlam, izleme
sinyalinde 429). Toplam 30 uçtan uca test. Tarama sırasında iki gerçek hata bulunup
düzeltildi: aramada NUL baytı veritabanı hatası (500) üretiyordu; denetim listesi
yeni `seq` (BigInt) alanını serileştiremiyordu.

Kararlar ve sapmalar:

- Zincir veritabanında (tetikleyici) olduğundan uygulamayı atlayan yazarlar da zincire girer; süper kullanıcı tetikleyiciyi kapatabilir, bu yüzden veritabanı erişimi kısıtlanmalı ve baş özet dışarıda saklanmalıdır (`SECURITY.md`).
- Son satırların silinmesi içeriden tespit edilemez; çözüm baş özetin SIEM'e yazılması (F17 log yönlendirme belgesinde).
- Oran sınırları süreç içi (tek sunucu, `checkRateLimit`); birden çok kopya çalıştırılırsa paylaşımlı bir depo gerekir. Nginx tarafı F17'de.
- OWASP ASVS kontrol listesi baştan sona işaretlenmedi; tehdit tablosu eşlemesi yapıldı. ASVS taraması pilot öncesi güvenlik incelemesine (`scripts/security-review.sh`) bırakıldı.
- Gerçek AD'ye karşı LDAPS/imzalama kabul testi hâlâ müşteri ortamı gerektiriyor (F18 pilot).

#### F15 · Performans ve kapasite — S — **tamamlandı**

**Kapsam:** Yük testi (k6 veya autocannon): aynı anda video izleyen ve sınav
gönderen katılımcılar, pay bırakmak için hedefin iki katıyla (20 eşzamanlı
izleyici); veritabanı indeks gözden geçirmesi; depolama hesabı (§8).

**Bitti sayılır:** TC10 geçiyor; 20 eşzamanlı izleyicide bölüt yanıt süreleri
oynatmayı kesmiyor; sonuçlar ve sunucu boyutu `DEPLOYMENT.md`'de.

**Faz raporu (F15).** `scripts/load/setup.ts` ve `scripts/load/run.mjs`: 20
eşzamanlı izleyici (hedefin iki katı), gerçek hızda bölüt çekme, 15 sn'de bir izleme
bildirimi, giriş, öğrenme verisi ve zorlama evresi. Sonuç: 0 hata, bölüt p95 19 ms,
zorlama evresinde saniyede ~155 bölüt; tablo ve yöntem `DEPLOYMENT.md`'de. Sınav
gönderimi yük senaryosuna girmedi (kısa, tek yazımlık işlem; entegrasyon testlerinde
eşzamanlılık doğrulandı). Ölçüm tek makinede ve ağ gecikmesiz yapıldı; ağ ve Nginx
etkisi F17'de gözden geçirilecek.

#### F16 · Şifreli yedekleme ve geri yükleme — S

**Kapsam:** Veritabanı yedeği devralınan betikle; video deposu için artımlı
dosya yedeği; yedeklerin şifrelenmesi; geri yükleme tatbikatı.

**Bitti sayılır:** Boş bir sunucuya şifreli yedekten gerçek bir geri yükleme
yapılmış; adımlar `BACKUP_RESTORE.md`'de.

#### F17 · Dağıtım, TLS ve log yönlendirme — M

**Kapsam:** `install.sh` / `update.sh` uyarlaması; Nginx (büyük yükleme
sınırları, zaman aşımları, oran sınırlama); PostgreSQL TLS; systemd birimleri;
tek sunucu kurulumu; internetsiz kurulum için imaj aktarımı (`docker save` /
`load`); SIEM'e log yönlendirme belgesi; altyapı ekibi için güvenlik duvarı,
WAF ve IDS önerileri.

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

#### F19 · Kurala göre atama, yöneticiye bildirim, yenileme — L

F8'deki atama, son tarih ve hatırlatmaların üzerine: gecikmede yöneticiye
bildirim; grup, departman, pozisyon veya "yeni işe giren" kuralıyla otomatik
atama (F8'deki grup seçiminden farkı, gruba sonradan katılanın da atanması);
göreli son tarih (ör. işe girişten 30 gün sonra); gerekçeli muafiyet;
sertifika süresi dolmadan yeni atama. Bitti: kural motoru deterministik testlerle doğrulanmış;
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

#### F23 · Kaldırıldı

SharePoint/OneDrive'dan içe aktarma için ayrılmıştı; ürün sahibinin kararıyla
(Ü3) kapsamdan çıktı. Diğer faz numaraları kaymasın diye numara boş bırakıldı.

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

Ürün sahibinin verdiği ölçek (Ü5): 150 çalışan, aynı anda en fazla 10 video
izleyicisi. Aşağıdaki rakamlar F5 ve F15'te ölçümle doğrulanır.

**Bant genişliği.** 10 kişi aynı anda 1080p izlese bile sunucu çıkışı yaklaşık
50 Mbps olur (10 × 5 Mbps). Yerel ağ için önemsiz bir yük.

**İstek yükü.** 6 saniyelik bölütlerle 10 izleyici saniyede iki civarında
bölüt isteği gönderir; buna 15 saniyede bir gelen izleme sinyalleri eklenir.
Uygulama sunucusu için hafif bir yük, bu yüzden video teslimi ayrı bir katmana
devredilmiyor (§4).

**Depolama.** Kullanıcı sayısına değil içerik miktarına bağlı. Kalite
merdiveni 1080p ≈ 5 Mbps, 720p ≈ 2,8 Mbps, 360p ≈ 0,8 Mbps kabul edilirse bir
saatlik video yaklaşık 3,9 GB HLS çıktısı üretir (8,6 Mbps × 3.600 sn ≈ 3.870
MB). 100 saatlik içerik ≈ 390 GB; orijinal dosyalar saklanırsa bunun üzerine
eklenir.

**Sunucu.** Tek sunucu yeterli: uygulama, worker ve PostgreSQL aynı makinede.
Başlangıç tahmini 4 çekirdek ve 8 GB bellek. İşlemciyi en çok video dönüştürme
kullanır, o da yalnızca yüklemeden sonra ve arka planda. Kesin boyut F5'teki
dönüştürme ölçümüne göre belirlenir.

---

## 9. Risk kaydı

| Risk                                                                                                                                                                      | Önlem                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Dokümandaki belirsizlikler (A12, A13) yanlış yorumlanır                                                                                                                   | Her biri için yazılı varsayılan; F1 sonunda ürün sahibinin onayı.                                                 |
| Dizindeki departman, unvan ve yönetici alanlarının boş veya tutarsız olması                                                                                               | F3'te kuru çalıştırma raporu eksik alanları gösterir; raporlar boş departmanı ayrı kategori olarak işler.         |
| Gerçek AD'ye karşı otomatik test yok (yalnızca OpenLDAP)                                                                                                                  | AD'ye özgü mantık birim testlerinde; müşterinin AD'sinde kabul testi F3 kapanışının parçası olarak yapılmalı.     |
| Domain controller'larda zorunlu LDAP imzalama ve kanal bağlama ayarları ([Microsoft Learn](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/ldap-signing)) | LDAPS ile bağlanılır; F3'te müşterinin DC ayarlarıyla kabul testi.                                                |
| Katılımcının yeniden izleme döngüsünde takılı kalması                                                                                                                     | Döngü sayısı raporda; F20 onaylanırsa eğitmen panosunda uyarı.                                                    |
| Video dönüştürmenin web isteklerini yavaşlatması                                                                                                                          | Dönüştürme yalnızca worker'da, tek eşzamanlı işle; boyutlandırma belgesi.                                         |
| Şube/VPN kullanıcılarında bağlantı kalitesi                                                                                                                               | HLS uyarlamalı akış düşük kaliteye iner.                                                                          |
| Ekran kaydının engellenememesi                                                                                                                                            | Filigran; sınır ürün sahibine açıkça söylendi.                                                                    |
| AD dışındaki LDAP sunucularının farklı şema kullanması                                                                                                                    | Yapılandırılabilir öznitelik eşlemesi; AD ve OpenLDAP için hazır varsayılanlar; ikisiyle de CI testi (F3).        |
| Gruba verilen yetkilerde kimin neyi neden görebildiğinin karışması                                                                                                        | Yasaklama kuralı yok, izin yalnızca eklenir; kullanıcı sayfasında her iznin hangi rol ve gruptan geldiği görünür. |
| LMS'e yapılan hatalı LDAP bind denemelerinin dizindeki hesabı kilitlemesi                                                                                                 | LMS kilitleme eşiği dizin sunucusununkinin altında; F3'te testli.                                                 |
| LDAP bind'in Entra çok faktörlü doğrulamasını atlaması                                                                                                                    | Ayrı ayarla açılır; yalnızca gerektiğinde açılması önerilir (A6).                                                 |
| Mevzuata bağlı eğitimlerin (ör. İSG) çevrim içi verilebilme koşulları                                                                                                     | Hangi eğitimlerin platformdan verileceği İSG uzmanı ve hukukla teyit edilir.                                      |
| Devralınan kodun iki depoda ayrışması                                                                                                                                     | Kaynak commit kaydı; güvenlik düzeltmeleri iki depoya birlikte uygulanır.                                         |
| Kapsamın yapay zekâ, ödeme veya dış pazaryerine kayması                                                                                                                   | Üçü de kapsam dışı; böyle bir istek görev değil, şartname değişikliğidir.                                         |
| İnternetsiz ortamda `npm install`                                                                                                                                         | İmaj, kayıt defterine erişimi olan bir makinede üretilip taşınır.                                                 |

---

## 10. Açık sorular

Karar bekleyenler (varsayılanları §5.4'te):

1. **A15** · Kullanıcıya veya gruba yetki rol üzerinden mi verilsin, tek tek
   izin olarak mı?
2. **Atama kapsamı** · Atama izni olan kişi her kursu her kullanıcıya
   atayabilir (varsayılan). Kısıt gerekiyor mu, ör. yalnızca kendi ekibine?
3. **A10** · Süreli parola yenileme gerçekten isteniyor mu?
4. **A11** · Ayrıca şifrelenmesi gereken kişisel alan var mı?
5. **A12** · Katılımcı tüm kursları mı görür, yalnızca kayıtlı ve atanmış
   olduklarını mı?
6. **§5.2** · Diğer önerilerden hangileri pilota girsin? Özellikle panolar
   (F20) ve yayın onayı (F7).

Bilgi gerekenler:

7. **Dizin.** Hangi sunucu kullanılacak: AD mi, OpenLDAP/FreeIPA gibi başka
   bir LDAP sunucusu mu, ikisi birden mi? Departman, unvan ve yönetici
   alanları dolu mu? Hesap kilitleme eşiği kaç? AD dışında bir sunucuysa iç
   içe grup kullanılıyor mu (varsayılan: orada yalnızca doğrudan üyelik)?
8. **SCORM.** Satın alınmış SCORM eğitim paketi var mı?
9. **Mevzuata bağlı eğitimler.** İSG, KVKK, bilgi güvenliği eğitimleri bu
   platformdan mı verilecek?
10. **Ekip.** Geliştirmeyi kim yapacak, takvim hangi kapasiteye göre çıkarılacak?

Kapananlar: istek dokümanı okundu; ürüne yapay zekâ özelliği eklenmeyecek
(doküman istemiyor); arayüz Türkçe; yeniden izleme 3 başarısızlıktan sonra
(Ü1); SAML, LDAP bind ve yerel hesabın üçü de desteklenir (Ü2); SharePoint
yok (Ü3); kişilere atama MVP'de (Ü4); ölçek 150 çalışan ve en fazla 10
eşzamanlı izleyici (Ü5); atamada son tarih ve hatırlatma var (Ü6); atama
yetkisi Admin dışındaki kullanıcılara ve gruplara da verilebilir (Ü7);
kullanıcılar ve gruplar AD'den veya LDAP sunucusundan gelir, yetki kullanıcıya
veya gruba verilir (Ü8); TypeScript yığınıyla devam (Ü9); logo, isim, SSL ve
e-posta ayarları tek bir ayarlar sayfasında (Ü10); SSL sertifikası yalnızca
JKS olarak yüklenir (Ü11).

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
- PostgreSQL 16: [metin arama sözlükleri](https://www.postgresql.org/docs/16/textsearch-dictionaries.html), [unaccent](https://www.postgresql.org/docs/16/unaccent.html), [pg_trgm](https://www.postgresql.org/docs/16/pgtrgm.html)
- [Microsoft Learn — LDAP imzalama](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/ldap-signing)
- [Microsoft Learn — Arama filtresi sözdizimi (LDAP eşleşme kuralları)](https://learn.microsoft.com/en-us/windows/win32/adsi/search-filter-syntax)
- [RFC 4530 — LDAP `entryUUID` özniteliği](https://www.rfc-editor.org/rfc/rfc4530)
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
