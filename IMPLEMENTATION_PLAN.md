# IMPLEMENTATION_PLAN.md — Kurum İçi Eğitim Platformu

Bu belge ürünün ne olduğunu, hangi sırayla inşa edileceğini ve her adımın ne
zaman "bitti" sayılacağını tanımlar. Kod yazılmadan önce okunur, her faz
kapandığında güncellenir.

**Durum:** Planlama. Henüz kod yok.

> **Bekleyen girdi.** Ürün sahibinin hazırladığı istek dokümanı bu plan
> yazılırken elimize ulaşmadı. Plan; "Udemy benzeri, şirket içi, on-prem,
> ödeme altyapısı yok" tanımına ve aşağıda önerilen eklemelere dayanıyor.
> Doküman geldiğinde içindeki her istek §6.3'e işlenecek, etkilediği fazlar
> güncellenecek ve plan ile çelişen bir madde varsa açıkça not edilecek.

---

## 1. Ürün tanımı

Çalışanların kurs izlediği, sınava girdiği, sertifika aldığı; iç eğitmenlerin
kurs hazırladığı; eğitim ekibinin zorunlu eğitimleri atayıp takip ettiği,
tamamen şirket ağı içinde çalışan bir öğrenme platformu.

Udemy'den alınan şey deneyimdir: kurs sayfası, bölüm/ders yapısı, video
oynatıcı, ilerleme, soru-cevap, sertifika. Udemy'den farklı olan şey işin
kurumsal tarafıdır: kimin hangi eğitimi ne zamana kadar alması gerektiği,
kimin geciktiği, kurumun yıl boyunca kaç saat eğitim verdiği.

### Kullanıcı rolleri

| Rol                          | Ne yapar                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| Öğrenen                      | Tüm çalışanlar. Kurslara kaydolur, izler, sınava girer, sertifika alır.                   |
| Eğitmen                      | Konu uzmanı çalışan. Kurs hazırlar, sorulara cevap verir, ödev puanlar.                   |
| Yönetici                     | Ekibi olan çalışan. Ekibinin eğitim durumunu görür, hatırlatma gönderir.                  |
| Eğitim Yöneticisi (L&D / İK) | Kursları yayına onaylar, zorunlu eğitimleri atar, raporları alır, kategorileri yönetir.   |
| Sistem Yöneticisi            | Kullanıcılar, roller, SAML, SMTP, saklama süreleri, arka plan işleri, yedek, sertifikalar. |

Roller birbirini dışlamaz; bir yönetici aynı zamanda eğitmen olabilir.

### Kapsam dışı

- Ödeme, fiyatlandırma, kupon, eğitmen gelir paylaşımı.
- Dışarıdan kayıt olan kullanıcılar ve herkese açık kurs pazaryeri.
- Mobil uygulama. Arayüz telefonda ve tablette sorunsuz çalışan duyarlı bir web
  uygulamasıdır.
- Canlı video konferans sunucusu. Sınıf içi/çevrim içi oturumlar için yalnızca
  zaman, yer ve bağlantı metni tutulur (bkz. F24).
- Yapay zekâ özellikleri (otomatik altyazı, içerik önerisi, otomatik puanlama).
  Bu bir varsayımdır, onay bekliyor (§10).

---

## 2. Değişmez kısıtlar

1. **On-prem.** Sistem internet erişimi olmayan bir müşteri ağında, eksiksiz
   çalışır. Bulut hesabı, S3, Redis, Kafka, Elasticsearch veya Kubernetes
   gerekmez.
2. **Dış kaynak yok.** CDN betiği, Google Fonts, analitik yok. Video oynatıcı
   dâhil her kütüphane uygulamayla birlikte paketlenir.
3. **İzin verilen dış entegrasyonlar** yalnızca şunlardır: Microsoft Entra ID
   (SAML 2.0), kurumsal SMTP sunucusu ve isteğe bağlı olarak müşterinin kendi
   PostgreSQL sunucusu.
4. **Ödeme altyapısı yok.**
5. **Yetkilendirme sunucu tarafında yapılır.** Bir düğmeyi gizlemek güvenlik
   kontrolü değildir. Video bölütleri, sınav cevapları ve raporlar dâhil her
   istek sunucuda yetkilendirilir.
6. **Tamamlama kaydı ve sertifika kursun belirli bir sürümüne bağlanır**,
   kursun o anki değişken hâline değil.
7. **Sınav puanlaması deterministiktir.** Çoktan seçmeli sorular kurala göre,
   açık uçlu sorular ve ödevler bir insan tarafından puanlanır.
8. **Öğrenme kayıtları kişisel veridir.** Saklama süreleri yapılandırılabilir
   ve 6698 sayılı KVKK'ya uygun yönetilir (F17).

---

## 3. Mevcut projeden devralınacak altyapı

`social-media-post-approval` deposu bu platformla aynı ortamda çalışmak için
yazıldı: on-prem, Entra ID SAML, SMTP, PostgreSQL, Docker/Podman, Nginx,
Ubuntu kurulum betikleri. O projenin 28 fazından 13'ü (kimlik, yetki, dosya
depolama, bildirim, e-posta, saklama, yönetim, denetim kaydı, yedekleme,
güvenlik, dağıtım) doğrudan altyapıdır ve bu platformda da aynen gereklidir.

Öneri: bu modülleri **kopyalayarak** devralmak. Ortak bir paket ya da monorepo
kurmak iki ürünün sürüm döngülerini birbirine bağlar, bu aşamada getirdiği
karmaşıklık kazancından büyük. Bedeli şu: bir güvenlik düzeltmesi iki depoya
ayrı ayrı uygulanmalı. Bunu yönetmek için devralınan her modülün kaynak
commit'i (`54221fb`) `ARCHITECTURE.md`'de kayıt altına alınır.

| Eski modül / klasör                                  | Bu projede                                                                                     |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `auth` (yerel giriş, SAML, oturum, kilitleme)        | Aynen devralınır.                                                                              |
| `authorization` (RBAC)                               | Devralınır; izin listesi bu ürüne göre yeniden yazılır.                                        |
| `audit`                                              | Aynen devralınır.                                                                              |
| `email` (outbox + SMTP)                              | Aynen devralınır; yeni şablonlar eklenir. `.ics` takvim eki desteği F24'te gelir.              |
| `notifications`                                      | Aynen devralınır; yeni bildirim türleri eklenir.                                               |
| `src/jobs` (PostgreSQL kuyruğu, zamanlayıcı, worker) | Devralınır; video işleri için ayrı eşzamanlılık sınırlı bir `media` kuyruğu eklenir.          |
| `attachments` (FileStorage, yükleme hattı, ffprobe)  | Devralınır; büyük video için parçalı ve devam ettirilebilir yükleme eklenir (F5).              |
| `administration`                                     | Kullanıcı, rol, grup, departman, ayarlar, e-posta, işler, denetim ekranları devralınır.        |
| `retention`                                          | Çerçeve devralınır, politikalar yeniden tanımlanır (F17).                                      |
| `reports`                                            | CSV dışa aktarma ve formül enjeksiyonu koruması devralınır; raporlar yeni yazılır.             |
| `certificates` (TLS sertifika yönetimi)              | Devralınır ve **`tls` olarak yeniden adlandırılır**; `certificates` adı kurs sertifikalarına ayrılır. |
| `src/server` (Zod yapılandırma, Pino logger), CSP middleware | Aynen devralınır.                                                                       |
| `Dockerfile`, `docker-compose*`, `nginx/`, `systemd/`, `scripts/` | Devralınır ve uyarlanır (F21).                                                     |
| `approvals`                                          | Kod alınmaz. "Tek durum makinesi, ikinci kod yolu yok" kalıbı kurs yayın onayında kullanılır (F7). |
| `sla`, `digest`, `comments`                          | Kod alınmaz; kalıpları son tarih hatırlatmaları (F13) ve soru-cevap (F12) için örnek alınır.   |
| `posts`                                              | Alınmaz.                                                                                       |

---

## 4. Mimari kararlar (özet)

Ayrıntılar F1'de `ARCHITECTURE.md`'ye ADR olarak yazılır. Buradaki maddeler
planın dayandığı kararlardır.

**Yığın.** Mevcut projeyle aynı: Next.js 15 (App Router), React 19, TypeScript
5 strict, Node.js 22 LTS, Tailwind + shadcn/ui + Radix, React Hook Form + Zod,
Tiptap, TanStack Query/Table, PostgreSQL 16, Prisma, Argon2id, SAML 2.0,
Nodemailer, Sharp + FFmpeg, Pino, Vitest + Playwright, Docker/Podman, Nginx.
Mimari **modüler monolit**: tek uygulama, tek worker süreci, ayrı servis yok.

**Yeni modüller.**

| Modül          | Sorumluluk                                                                  |
| -------------- | --------------------------------------------------------------------------- |
| `organization` | Departman, pozisyon, yönetici ilişkisi, CSV içe aktarma                     |
| `catalog`      | Kategori, kurs, kurs sürümü, bölüm, ders, ders kaynakları                   |
| `media`        | Video dönüştürme (HLS), altyazı, oynatma listesi, imzalı bağlantılar        |
| `enrollments`  | Kayıt (gönüllü veya atanmış), son tarih, atama kuralları, periyodik yenileme |
| `progress`     | İzleme aralıkları, ders/kurs tamamlama hesabı                               |
| `assessments`  | Soru bankası, sınav, deneme, ödev teslimi, puanlama                         |
| `certificates` | Kurs sertifikası PDF'i, doğrulama kodu, geçerlilik süresi                   |
| `discussions`  | Ders bazında soru-cevap, duyurular                                          |
| `paths`        | Öğrenme yolları                                                             |

"Zorunlu eğitim ataması" ayrı bir kavram değil, `source = ASSIGNED` ve
`dueAt` alanı dolu bir kayıttır. Böylece "atama" (zorunlu eğitim) ile "ödev"
(teslim edilen çalışma) kelimeleri kodda karışmaz.

**Video: HLS.** Yüklenen video worker'da FFmpeg ile birden fazla kaliteye
(varsayılan 360p, 720p, 1080p; yapılandırılabilir) HLS formatında dönüştürülür
([RFC 8216](https://datatracker.ietf.org/doc/html/rfc8216)). Tarayıcıda
[hls.js](https://github.com/video-dev/hls.js) (Apache-2.0) uygulamayla birlikte
paketlenir; Safari yerel HLS desteğini kullanır. Dönüştürme ağır bir iştir, bu
yüzden kendi kuyruğunda varsayılan olarak tek eşzamanlı işle çalışır ve
gerekirse aynı veritabanına ve paylaşımlı depolamaya bağlanan ayrı bir
sunucuda koşturulabilir.

**Video teslimi: uygulama yetkilendirir, Nginx dağıtır.** Her oynatma listesi
isteği uygulamaya gelir ve yetkilendirilir. Uygulama listeyi, içindeki her
bölüt için kısa ömürlü imzalı bağlantılarla yeniden yazar. Bölütleri Nginx,
[`secure_link`](https://nginx.org/en/docs/http/ngx_http_secure_link_module.html)
modülüyle imzayı ve süreyi doğrulayarak doğrudan diskten verir. Bu sayede
saniyede onlarca bölüt isteği Node.js sürecine hiç uğramaz. Nginx olmayan
geliştirme ortamında uygulama bölütleri kendisi akıtır.

İmzalı bağlantı, süresi dolana kadar taşıyıcı jetondur. Süre kısa tutulur
(varsayılan 10 dakika, oynatıcı listeyi yeniler). Ekran kaydını hiçbir web
uygulaması engelleyemez; oynatıcı üzerindeki kullanıcı adı filigranı
caydırıcıdır, koruma değildir. Bu, ürün sahibine bu açıklıkla söylenmelidir.

**Kurs sürümleri.** Yayındaki sürüm değişmez. Eğitmen düzenlemeye
başladığında yeni bir taslak sürüm açılır, yayına onaydan geçerek çıkar.
Dersler sürümler arasında sabit kimlik taşır; değişmeyen derslerdeki ilerleme
yeni sürüme aktarılır. Eğitim yöneticisi bir sürümü "yeniden tamamlama
gerektirir" diye işaretleyebilir (örneğin mevzuat değişikliği); bu durumda
o kursu tamamlamış herkese yeni bir atama açılır.

**İlerleme takibi.** Oynatıcı belirli aralıklarla (varsayılan 15 sn) izlenen
zaman aralıklarını sunucuya gönderir. Sunucu aralıkları birleştirir, dersin
izlenme oranını hesaplar. Ders, oran eşiği geçince tamamlanır (varsayılan %90).
Zorunlu eğitimlerde kurs bazında "ileri sarmayı engelle" seçeneği açılabilir.
Tamamlama her zaman sunucuda hesaplanır; istemcinin "bitti" demesi yetmez.

**Arama.** PostgreSQL tam metin arama: yerleşik `turkish` yapılandırması
(Snowball kök bulucu), aksan duyarsızlık için `unaccent`, yazım hatalarına
tolerans için `pg_trgm`
([PostgreSQL 16 sözlükler](https://www.postgresql.org/docs/16/textsearch-dictionaries.html),
[unaccent](https://www.postgresql.org/docs/16/unaccent.html),
[pg_trgm](https://www.postgresql.org/docs/16/pgtrgm.html)).
Ayrı bir arama motoru yok.

**Büyük dosya yükleme.** Birkaç GB'lık videolar tek bir HTTP isteğiyle
yüklenirse ağ kesintisinde her şey baştan başlar. Yükleme parçalı ve kaldığı
yerden devam edebilir olur. Protokol (tus veya basit bir kendi uç noktamız)
F1'de ADR ile seçilir.

**Sertifika PDF'i.** Worker'da, uygulamayla paketlenmiş bir yazı tipiyle (Türkçe
karakterler için) üretilir. Kütüphane F1'de seçilir; aday pdf-lib (MIT).

---

## 5. Özellik kapsamı

### 5.1 Udemy'deki temel işlevlerin karşılığı

| Udemy'de                                    | Bu platformda                                                                      | Faz |
| ------------------------------------------- | ---------------------------------------------------------------------------------- | --- |
| Kurs kataloğu, kategoriler, arama, filtreler | Aynı; görünürlük departman/grup bazında kısıtlanabilir                            | F8  |
| Kurs tanıtım sayfası                        | Ne öğreneceksiniz, müfredat, süre, eğitmen, puan                                   | F8  |
| Bölüm/ders yapısı                           | Video, makale, doküman (PDF), sınav, ödev dersleri; indirilebilir kaynaklar        | F4  |
| Video oynatıcı                              | Kalite seçimi, hız, altyazı, klavye kısayolları, kaldığı yerden devam              | F6  |
| İlerleme ve "öğrenmeye devam et"            | Aynı, sunucuda hesaplanır                                                          | F9  |
| Sınavlar                                    | Soru bankası, karıştırma, süre, deneme hakkı, geçme notu                           | F10 |
| Ödevler                                     | Dosya teslimi, rubrikle insan puanlaması                                           | F10 |
| Tamamlama sertifikası                       | PDF, doğrulama kodu, sürüme bağlı, isteğe bağlı geçerlilik süresi                  | F11 |
| Soru-cevap, duyurular                       | Ders bazında soru-cevap; eğitmen duyuruları                                        | F12 |
| Not alma                                    | Videoda zaman damgalı kişisel notlar                                               | F12 |
| Puan ve yorum                               | İsteğe bağlı, eğitim yöneticisi moderasyonuyla                                     | F12 |
| Eğitmen paneli                              | Kurs oluşturucu, öğrenci istatistikleri, cevaplanmamış sorular                     | F4, F15 |

### 5.2 Kurum içi kullanım için önerdiğim eklemeler

"Pilot" sütunu, eklemenin ilk canlı kullanıma girmesini önerip önermediğimi
gösterir. Hepsi ürün sahibinin onayına bağlıdır.

| #  | Ekleme                                    | Neden                                                                                                                                                                                                                         | Pilot | Faz |
| -- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | --- |
| 1  | Zorunlu eğitim ataması ve son tarih       | Kurumsal platformun asıl işi. Departmana, gruba, pozisyona veya yeni işe girenlere kuralla atama; T-7 ve T-1 hatırlatma; gecikmede yöneticiye bildirim.                                                                        | Evet  | F13 |
| 2  | Periyodik yenileme                        | Bilgi güvenliği, KVKK ve İSG eğitimleri belirli aralıklarla tekrarlanır. İSG eğitimini sağlamak 6331 sayılı Kanun'un 17. maddesiyle işverenin yükümlülüğü ([ÇSGB kanun metni](https://csgb.gov.tr/Media/fldk2co0/6331_isgkanunu_tr.pdf)). | Evet  | F13 |
| 3  | Organizasyon verisinin içe aktarılması    | SAML, kullanıcıyı ancak ilk girişinde oluşturur. Hiç giriş yapmamış bir çalışana zorunlu eğitim atanamaz. Yönetici ilişkisinin SAML ile gelip gelemeyeceği müşterinin Entra yapılandırmasına bağlı ([Entra SAML talepleri](https://learn.microsoft.com/en-us/entra/identity-platform/saml-claims-customization)). İK'dan alınan CSV ile kullanıcı, departman ve yönetici önceden yüklenir. | Evet  | F3  |
| 4  | Yönetici paneli                           | Yönetici kendi ekibinin eksik ve geciken eğitimlerini görür, tek tıkla hatırlatma gönderir.                                                                                                                                   | Evet  | F15 |
| 5  | Kurs yayın onayı                          | Şirket adına yayımlanan içerik kalite ve doğruluk kontrolünden geçer: eğitmen gönderir, eğitim yöneticisi onaylar veya düzeltme ister.                                                                                        | Evet  | F7  |
| 6  | Kurs sürümleri, sürüme bağlı sertifika    | Denetimde "bu kişi hangi içeriği tamamladı" sorusunun cevabı net olmalı.                                                                                                                                                       | Evet  | F7  |
| 7  | Zorunlu videolarda ileri sarma engeli     | Uyum eğitimlerinde "izlendi" kaydının anlamlı olması için.                                                                                                                                                                    | Evet  | F9  |
| 8  | Güvenli video teslimi ve filigran         | İç eğitimler gizli bilgi içerebilir. İndirme kapalı, bağlantılar kısa ömürlü, oynatıcıda kullanıcı adı.                                                                                                                      | Evet  | F6  |
| 9  | Erişilebilirlik                           | WCAG 2.2 AA hedefi ([W3C](https://www.w3.org/TR/WCAG22/)); WebVTT altyazı yükleme ([W3C WebVTT](https://www.w3.org/TR/webvtt1/)), klavyeyle tam kullanılabilen oynatıcı.                                                   | Evet  | F6, F22 |
| 10 | Öğrenme yolları                           | İşe başlama (onboarding) gibi sıralı kurs setleri; ön koşul, yol tamamlama sertifikası.                                                                                                                                       | Evet  | F14 |
| 11 | KVKK araçları                             | Aydınlatma metni onayı, saklama süreleri, ayrılan çalışanın verisinin anonimleştirilmesi, kişinin kendi verisini dışa aktarması ([6698 sayılı Kanun](https://www.mevzuat.gov.tr/mevzuatmetin/1.5.6698.pdf), md. 7, 10, 11). | Evet  | F17 |
| 12 | SCORM 1.2 / 2004 paket desteği            | Dışarıdan satın alınan hazır eğitimler (İSG, KVKK, yazılım) çoğunlukla SCORM paketi olarak gelir. Çalışma zamanı için [scorm-again](https://github.com/jcputney/scorm-again) (MIT).                                         | Soru  | F23 |
| 13 | Sınıf içi eğitimler                       | Yüz yüze veya Teams üzerinden yapılan eğitimler: kontenjan, bekleme listesi, `.ics` davet, yoklama. Platform dışı kalırsa eğitim kayıtları ikiye bölünür.                                                                    | Hayır | F24 |
| 14 | Eğitim pasaportu                          | Konferans, dış sertifika gibi platform dışı eğitimlerin belgeyle kaydı ve onayı; çalışan başına yıllık eğitim saati raporu.                                                                                                    | Hayır | F25 |
| 15 | Eğitim değerlendirme anketleri            | Kurs sonu memnuniyet anketi ve ön test/son test karşılaştırması. Kirkpatrick modelinin ilk iki seviyesi ([Training Industry](https://trainingindustry.com/wiki/evaluation/the-kirkpatrick-model/)).                      | Hayır | F26 |
| 16 | Yetkinlik matrisi ve rozetler             | Kurs ↔ yetkinlik, pozisyon ↔ gerekli yetkinlik eşlemesi ve açık raporu. Rozetler isteğe bağlı; liderlik tablosu varsayılan olarak kapalı.                                                                                     | Hayır | F27 |

### 5.3 İstek dokümanındaki maddeler

_Doküman bekleniyor._ Geldiğinde her madde buraya numaralı olarak işlenir,
karşısına ilgili faz ve varsa §5.2 ile örtüşmesi yazılır.

---

## 6. Her fazın kuralları

1. Faza başlamadan [CLAUDE.md](./CLAUDE.md) ve işaret ettiği dokümanlar
   okunur. Mimariden sapmanın gerekçesi `ARCHITECTURE.md`'ye ADR olarak yazılır.
2. Faz şu koşullarla biter: uygulama çalışıyor, fazın testleri yazılmış ve
   **geçiyor**, migration'lar boş veritabanına sorunsuz uygulanıyor,
   TypeScript ve ESLint hatası yok, dokunulan ekranlarda konsol veya sunucu
   hatası yok, dört kırılım noktasında (telefon, tablet, dizüstü, geniş ekran)
   görünüm kontrol edilmiş.
3. Her faz kısa bir raporla kapanır: ne yapıldı, hangi dosyalar değişti, hangi
   testler koştu ve sonucu, ne kaldı, hangi karar alındı.
4. Hiçbir şey sessizce atlanmaz. Yazıldığı gibi yapılamayan bir madde dile
   getirilir ve kayda geçer.

Boyut sütunu göreli iş miktarıdır: **S** küçük, **M** orta, **L** büyük.

---

## 7. Fazlar

| Kilometre taşı                  | Faz | Ad                                             | Boyut |
| ------------------------------- | --- | ---------------------------------------------- | ----- |
| K0 · Temel                      | F1  | Mimari kararlar ve doküman seti                | M     |
|                                 | F2  | İskelet ve altyapının devralınması             | L     |
|                                 | F3  | Organizasyon verisi ve içe aktarma             | M     |
| K1 · İçerik üretimi             | F4  | Kurs modeli ve kurs oluşturucu                 | L     |
|                                 | F5  | Video işleme hattı                             | L     |
|                                 | F6  | Video oynatma ve güvenli teslim                | M     |
|                                 | F7  | Yayın onayı ve kurs sürümleri                  | M     |
| K2 · Öğrenme deneyimi           | F8  | Katalog ve arama                               | M     |
|                                 | F9  | Kayıt ve öğrenme ekranı                        | L     |
|                                 | F10 | Sınavlar ve ödevler                            | L     |
|                                 | F11 | Kurs sertifikaları                             | M     |
|                                 | F12 | Soru-cevap, duyurular, notlar, puanlar         | M     |
| K3 · Kurumsal eğitim yönetimi   | F13 | Zorunlu eğitimler ve periyodik yenileme        | L     |
|                                 | F14 | Öğrenme yolları                                | M     |
|                                 | F15 | Yönetici, eğitmen ve eğitim yöneticisi panoları | M    |
|                                 | F16 | Raporlar                                       | M     |
| K4 · Üretime hazırlık ve pilot  | F17 | KVKK ve veri saklama                           | M     |
|                                 | F18 | Güvenlik sıkılaştırma                          | M     |
|                                 | F19 | Performans ve kapasite                         | M     |
|                                 | F20 | Yedekleme ve geri yükleme                      | S     |
|                                 | F21 | Dağıtım                                        | M     |
|                                 | F22 | Uçtan uca test, son UX cilası, pilot           | M     |
| K5 · Genişlemeler (pilot sonrası) | F23 | SCORM 1.2 / 2004                             | L     |
|                                 | F24 | Sınıf içi eğitimler                            | M     |
|                                 | F25 | Eğitim pasaportu                               | M     |
|                                 | F26 | Eğitim değerlendirme anketleri                 | S     |
|                                 | F27 | Yetkinlik matrisi ve rozetler                  | M     |

**Pilot sürüm = K0 + K1 + K2 + K3 + K4.** K5'teki fazlar pilottan gelen geri
bildirime göre sıralanır; SCORM ihtiyacı pilot öncesinde netleşirse F23 K4'ün
önüne alınır.

---

### K0 · Temel

#### F1 · Mimari kararlar ve doküman seti — M

**Hedef:** Kod yazmadan önce her önemli kararın yazılı olması.

**Kapsam:**
- `ARCHITECTURE.md` (katmanlar, modüller, ADR'ler, devralınan modüllerin kaynak commit'i)
- `DATABASE.md` (varlıklar, enum'lar, indeksler, kısıtlar)
- `AUTHENTICATION.md`, `API.md`, `UI_UX_SPEC.md` (tasarım sistemi ve iki ana ekran: kurs oluşturucu ve öğrenme ekranı), `SECURITY.md`, `CONFIGURATION.md`, `DEPLOYMENT.md`, `BACKUP_RESTORE.md`
- ADR'ler: HLS ve kalite merdiveni, Nginx `secure_link` ile teslim, parçalı yükleme protokolü, kurs sürüm modeli, ilerleme hesabı, PDF kütüphanesi, devralma yöntemi
- §10'daki açık soruların kapanması ve istek dokümanının §5.3'e işlenmesi

**Bitti sayılır:** Dokümanlar ürün sahibince okunmuş, açık sorular kapanmış
veya bilinçli olarak ertelenmiş.

#### F2 · İskelet ve altyapının devralınması — L

**Hedef:** Giriş yapılabilen, worker'ı çalışan, boş ama sağlam bir uygulama.

**Kapsam:**
- §3'teki modüllerin kopyalanması; `posts`, `approvals` ve gönderiye özgü kodun temizlenmesi
- `certificates` → `tls` yeniden adlandırması
- Yeni izin listesi ve rollerin tohum (seed) verisi
- Uygulama kabuğu: üst menü, rol bazlı gezinme, açık/koyu tema
- Yönetim ekranlarının (kullanıcı, rol, grup, departman, ayarlar, e-posta, işler, denetim) çalışır hâlde devralınması

**Bitti sayılır:** Devralınan testler bu depoda geçiyor; yerel giriş ve SAML
(test IdP'si ile) çalışıyor; worker kuyruktan iş alıyor; `npm run build`
temiz; migration'lar boş veritabanına uygulanıyor.

#### F3 · Organizasyon verisi ve içe aktarma — M

**Hedef:** Hiç giriş yapmamış çalışanlar dâhil tüm organizasyonun sistemde olması.

**Kapsam:**
- Departman ağacı, pozisyon/unvan, yönetici ilişkisi, işe giriş tarihi, çalışma durumu (aktif/ayrıldı)
- CSV içe aktarma: önce kuru çalıştırma (ne eklenecek, ne değişecek, hangi satırlar hatalı), sonra onayla uygulama; aynı dosya tekrar yüklenirse hiçbir şey değişmez
- SAML ile gelen kullanıcının içe aktarılmış kayıtla e-posta veya çalışan numarası üzerinden eşleşmesi
- Müşterinin Entra yapılandırmasında yönetici ve departman bilgisinin SAML talebi olarak gelip gelemediğinin doğrulanması

**Bitti sayılır:** 1.000 satırlık bir dosya ile test; hatalı satırlar satır
numarasıyla raporlanıyor; tekrar içe aktarma idempotent; her içe aktarma
denetim kaydında.

---

### K1 · İçerik üretimi

#### F4 · Kurs modeli ve kurs oluşturucu — L

**Hedef:** Eğitmenin uçtan uca bir kurs taslağı hazırlayabilmesi.

**Kapsam:**
- Varlıklar: `Category`, `Course`, `CourseVersion`, `Section`, `Lesson`, `LessonResource`
- Ders türleri: video, makale (Tiptap), doküman (PDF), sınav, ödev. SCORM türü F23'te eklenir.
- Kurs oluşturucu ekranı: bölüm ve ders ekleme, sürükle-bırak sıralama, ders düzenleme, kurs bilgileri (başlık, açıklama, kazanımlar, ön koşullar, seviye, kapak görseli), öğrenen gözüyle önizleme
- Kurs görünürlüğü: herkese, belirli departmanlara veya gruplara
- Ortak eğitmen ekleme

**Bitti sayılır:** Bir eğitmen 3 bölüm ve 10 dersli bir kursu oluşturup
sıralayabiliyor ve önizleyebiliyor; başka bir eğitmen bu kursu API'den dahi
düzenleyemiyor (test ile).

#### F5 · Video işleme hattı — L

**Hedef:** Yüklenen her videonun güvenle, arka planda HLS'e dönüşmesi.

**Kapsam:**
- Parçalı ve devam ettirilebilir yükleme, boyut ve süre sınırları yapılandırmayla
- `ffprobe` doğrulaması; bozuk veya desteklenmeyen dosya reddedilir
- Worker'da FFmpeg ile HLS dönüştürme, kalite merdiveni yapılandırmayla; kapak karesi ve önizleme görselleri
- Durum takibi: `UPLOADED → PROCESSING → READY | FAILED`; eğitmen ekranında ilerleme ve hata mesajı
- WebVTT altyazı yükleme (birden fazla dil)
- Orijinal dosyanın saklanıp saklanmayacağı ayarı (yeniden dönüştürme için varsayılan: sakla)
- Geçici dosya ve yarım kalmış yükleme temizliği

**Bitti sayılır:** 1 GB'lık test videosu dönüşüyor; bozuk dosya reddediliyor;
worker dönüştürmenin ortasında öldürülünce iş yeniden alınıp tamamlanıyor;
dönüştürme süresi referans sunucuda ölçülüp `DEPLOYMENT.md`'ye yazılmış.

#### F6 · Video oynatma ve güvenli teslim — M

**Hedef:** Hızlı, erişilebilir ve yetkisiz erişime kapalı oynatma.

**Kapsam:**
- Oynatıcı: hls.js, kalite seçimi, oynatma hızı, altyazı, klavye kısayolları, tam ekran, kaldığı yerden devam
- Oynatma listesi uç noktası: yetkilendirme + imzalı bölüt bağlantıları
- Nginx `secure_link` yapılandırması; kullanılan Nginx imajında modülün varlığı `nginx -V` ile doğrulanır
- Oynatıcı üzerinde kullanıcı adı filigranı (ayarla açılıp kapanır)
- İndirme düğmesi yok, sağ tık menüsü kapalı

**Bitti sayılır:** Süresi dolmuş bağlantı 403 dönüyor; kursa kayıtlı olmayan
kullanıcı oynatma listesini alamıyor; klavyeyle tüm kontroller kullanılabiliyor
(axe denetimi temiz); Playwright ile oynat-durdur-devam et senaryosu geçiyor.

#### F7 · Yayın onayı ve kurs sürümleri — M

**Hedef:** Hiçbir kursun onaysız yayına çıkmaması ve her değişikliğin izlenebilmesi.

**Kapsam:**
- Durum makinesi: `DRAFT → IN_REVIEW → CHANGES_REQUESTED | APPROVED → PUBLISHED → ARCHIVED`. Tüm geçişler tek bir yerden geçer.
- Onaycı ekranı: sürüm önizleme, önceki sürümle karşılaştırma (eklenen, silinen, değişen dersler), ders bazında yorum
- Yeni sürüm yayımlama, değişmeyen derslerde ilerlemenin taşınması
- "Yeniden tamamlama gerektirir" işareti
- Eğitmene ve onaycıya bildirim

**Bitti sayılır:** Her geçiş için birim testi; geçersiz geçiş reddediliyor;
yayındaki sürüm değiştirilemiyor (test ile); her geçiş denetim kaydında.

---

### K2 · Öğrenme deneyimi

#### F8 · Katalog ve arama — M

**Kapsam:** Ana sayfa (devam eden kurslar, atanmış eğitimler, yeni ve popüler
kurslar), kategori sayfaları, filtreler (kategori, süre, seviye, dil, zorunlu),
kurs tanıtım sayfası, Türkçe tam metin arama, favoriler.

**Bitti sayılır:** Türkçe karakter testleri geçiyor ("is guvenligi" araması
"İş Güvenliği" kursunu buluyor; "ı/I" ve "i/İ" dönüşümleri doğru); görünürlük
kısıtı aramada da uygulanıyor; 10.000 kurs ve dersle arama yanıt süresi ölçülmüş.

#### F9 · Kayıt ve öğrenme ekranı — L

Bu ürünün ana ekranıdır; tasarımı `UI_UX_SPEC.md`'de ayrıntılı olarak tanımlanır.

**Kapsam:**
- Gönüllü kayıt; görünürlük kuralına uymayan kursa kayıt API'den de engellenir
- Öğrenme ekranı: solda müfredat ve ilerleme, ortada ders içeriği, altta sekmeler (genel bakış, soru-cevap, notlar, kaynaklar, duyurular)
- İlerleme sinyali, aralık birleştirme, ders ve kurs tamamlama hesabı
- Kurs bazında "ileri sarmayı engelle" ve izleme eşiği ayarı
- "Öğrenmeye devam et" ve son konumdan açılış

**Bitti sayılır:** Sayfa yenilenince ilerleme kaybolmuyor; iki sekmede aynı
kurs açıkken ilerleme bozulmuyor; istemciden sahte "tamamlandı" isteği
reddediliyor; tamamlama oranı birim testleriyle doğrulanmış.

#### F10 · Sınavlar ve ödevler — L

**Kapsam:**
- Soru bankası; soru türleri: tek seçim, çoklu seçim, doğru/yanlış, boşluk doldurma, eşleştirme, açık uçlu
- Sınav ayarları: soru havuzundan rastgele seçim, şık karıştırma, süre, deneme hakkı, geçme notu, cevapların ne zaman gösterileceği
- Süre sunucuda tutulur; süre dolduktan sonra gelen cevap reddedilir
- Ödev: dosya teslimi, rubrik, eğitmen puanlama kuyruğu, geri bildirim
- Açık uçlu soruların elle puanlanması

**Bitti sayılır:** Puanlama birim testleri; doğru cevaplar sınav bitmeden hiçbir
API yanıtında yer almıyor (test ile); süre aşımı sunucuda reddediliyor;
aynı anda iki deneme açılamıyor.

#### F11 · Kurs sertifikaları — M

**Kapsam:** Yönetimden düzenlenebilen sertifika şablonu (logo, imza görseli,
metin alanları), worker'da PDF üretimi, benzersiz doğrulama kodu ve doğrulama
sayfası, sürüme bağlılık, isteğe bağlı geçerlilik süresi, eğitim yöneticisi
tarafından iptal (gerekçeyle).

**Bitti sayılır:** Türkçe karakterler PDF'te doğru; doğrulama kodu ile sorgu
çalışıyor; iptal edilen sertifika "geçersiz" görünüyor; üretim worker
çökmesinden sonra tekrarlanıyor.

#### F12 · Soru-cevap, duyurular, notlar, puanlar — M

**Kapsam:** Ders bazında soru-cevap (eğitmen cevabı, "çözüldü" işareti,
cevaplanmamış sorular listesi), kurs duyuruları (uygulama içi + e-posta),
videoda zaman damgalı kişisel notlar, isteğe bağlı puan ve yorum (eğitim
yöneticisi moderasyonu, ayarla tamamen kapatılabilir).

**Bitti sayılır:** Bildirimler doğru kişilere gidiyor; notlar yalnızca sahibine
görünüyor (test ile); moderasyondaki yorum yayımlanmıyor.

---

### K3 · Kurumsal eğitim yönetimi

#### F13 · Zorunlu eğitimler ve periyodik yenileme — L

**Kapsam:**
- Atama kuralları: departman, grup, pozisyon, "yeni işe giren" (işe girişten itibaren N gün içinde)
- Elle toplu atama; gerekçeli muafiyet
- Son tarih (mutlak veya göreli), T-7 ve T-1 hatırlatmaları, gecikmede çalışana ve yöneticisine bildirim
- Periyodik yenileme: sertifika süresi dolmadan önce yeni atama açılması
- Kural değişince etkilenecek kişi sayısının önizlemesi

**Bitti sayılır:** Kural motoru deterministik testlerle doğrulanmış; zamanlayıcı
aynı dakikada iki kez tetiklense de mükerrer atama oluşmuyor; ayrılan
çalışana hatırlatma gitmiyor.

#### F14 · Öğrenme yolları — M

**Kapsam:** Sıralı kurs setleri, ön koşullar, yol ilerlemesi, yol tamamlama
sertifikası, yolun bir bütün olarak atanabilmesi (ör. işe başlama yolu).

**Bitti sayılır:** Ön koşulu tamamlanmayan kurs kilitli (API dâhil); yol
ataması içindeki kursları doğru son tarihlerle açıyor.

#### F15 · Yönetici, eğitmen ve eğitim yöneticisi panoları — M

**Kapsam:**
- Yönetici: ekibin zorunlu eğitim durumu, gecikenler, tek tıkla hatırlatma
- Eğitmen: kurs bazında kayıt, tamamlama, ders bazında bırakma noktaları, cevaplanmamış sorular, puanlanmayı bekleyen ödevler
- Eğitim yöneticisi: kurum geneli uyum oranı, onay bekleyen kurslar, süresi dolmak üzere olan sertifikalar

**Bitti sayılır:** Yönetici yalnızca kendi ekibini (ve alt ekiplerini)
görüyor, test ile doğrulanmış.

#### F16 · Raporlar — M

**Kapsam:** Departman bazında tamamlama ve gecikme, kurs hunisi (hangi derste
bırakılıyor), soru analizi (her sorunun doğru cevaplanma oranı), çalışan
başına yıllık eğitim saati, eğitmen raporu, sertifika listesi. Hepsi
filtrelenebilir ve CSV olarak dışa aktarılabilir.

**Bitti sayılır:** Rapor sayıları sabit test verisiyle beklenen değerlerle
eşleşiyor; CSV formül enjeksiyonu koruması devralınmış testlerle geçiyor.

---

### K4 · Üretime hazırlık ve pilot

#### F17 · KVKK ve veri saklama — M

**Kapsam:** İlk girişte aydınlatma metni ve onay kaydı; öğrenme kayıtları için
saklama politikaları; ayrılan çalışanın verisinin süre sonunda
anonimleştirilmesi (mevzuat gereği saklanması gereken eğitim kayıtları ayrı
politikayla korunur); kişinin kendi öğrenme kayıtlarını dışa aktarabilmesi.

**Bitti sayılır:** Saklama işi kuru çalıştırma ile önizlenebiliyor;
anonimleştirmeden sonra raporlardaki toplamlar değişmiyor; saklama süreleri
hukuk ekibiyle teyit edilmiş.

#### F18 · Güvenlik sıkılaştırma — M

**Kapsam:** `SECURITY.md` tehdit tablosunun baştan sona taranması; video ve
dosya yükleme kuralları; sınav cevaplarının sızmaması; IDOR testleri
(başkasının kaydı, notu, ödevi, sertifikası); oran sınırlama; CSP;
devralınan `security-review` betiğinin uyarlanması. Kontrol listesi için
[OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/)
referans alınır.

**Bitti sayılır:** Tehdit tablosundaki her satırın karşılığında bir test veya
yazılı gerekçe var.

#### F19 · Performans ve kapasite — M

**Kapsam:** Eşzamanlı izleyici yük testi (k6 veya autocannon), veritabanı
indeks gözden geçirmesi, depolama ve bant genişliği hesabı (§8),
şube/VPN kullanıcıları için düşük kalite varsayılanı.

**Bitti sayılır:** Hedef eşzamanlı izleyici sayısı (§10, soru 4) referans
sunucuda sorunsuz; sonuçlar ve boyutlandırma tablosu `DEPLOYMENT.md`'de.

#### F20 · Yedekleme ve geri yükleme — S

**Kapsam:** Veritabanı yedeği devralınan betikle; video deposu için artımlı
dosya yedeği; geri yükleme tatbikatı. Videoların boyutu nedeniyle veritabanı ve
dosya yedekleri ayrı zamanlanır, ancak tutarlılık için yedek işaret dosyası
kullanılır.

**Bitti sayılır:** Boş bir sunucuya gerçek bir geri yükleme tatbikatı yapılmış,
adımlar `BACKUP_RESTORE.md`'de.

#### F21 · Dağıtım — M

**Kapsam:** `install.sh` / `update.sh` uyarlaması, Nginx yapılandırması
(`secure_link`, büyük yükleme sınırları, zaman aşımları), systemd birimleri,
dönüştürme worker'ının ayrı sunucuda çalıştırılma seçeneği, internetsiz kurulum
için imaj aktarımı (`docker save` / `load`).

**Bitti sayılır:** Temiz bir Ubuntu 24.04 sunucuya Docker ve Podman ile kurulum
belgedeki adımlarla çalışıyor.

#### F22 · Uçtan uca test, son UX cilası, pilot — M

**Kapsam:** Tam iş akışı e2e testi (eğitmen kurs hazırlar → eğitim yöneticisi
onaylar → kural çalışanlara atar → çalışan izler ve sınavı geçer → sertifika
üretilir → yönetici panosunda görünür → rapora yansır); axe erişilebilirlik
taraması; boş, yükleniyor ve hata durumları; metin gözden geçirmesi; pilot
grup ile kullanım.

**Bitti sayılır:** Tüm testler geçiyor; pilot geri bildirimleri toplanmış ve
K5 sıralaması buna göre güncellenmiş.

---

### K5 · Genişlemeler (pilot sonrası, onaya bağlı)

#### F23 · SCORM 1.2 / 2004 — L

ZIP paketinin doğrulanması (zip-slip, sıkıştırma bombası, boyut sınırı),
manifest okuma, ayrı ve kısıtlı bir yoldan sunma (iframe sandbox, ayrı CSP),
scorm-again çalışma zamanı, tamamlama ve puanın platform ilerlemesine
yansıması. Şirketin elindeki gerçek SCORM paketleriyle test edilir; satıcılar
arasındaki farklar bu fazın en büyük riskidir. xAPI ve cmi5 ayrı bir öğrenme
kayıt deposu (LRS) gerektirdiği için kapsam dışıdır.

#### F24 · Sınıf içi eğitimler — M

Oturumlar (tarih, yer veya çevrim içi bağlantı metni, eğitmen), kontenjan,
bekleme listesi, e-postayla `.ics` takvim daveti, eğitmen tarafından yoklama,
katılımın kurs ve öğrenme yolu tamamlamasına sayılması.

#### F25 · Eğitim pasaportu — M

Çalışanın platform dışı eğitimini (konferans, dış kurs, sertifika) belgeyle
girmesi, eğitim yöneticisi onayı, yıllık eğitim saati toplamına yansıması.

#### F26 · Eğitim değerlendirme anketleri — S

Kurs sonu anket şablonları, ön test/son test karşılaştırması, kurs bazında
sonuç raporu.

#### F27 · Yetkinlik matrisi ve rozetler — M

Yetkinlik tanımları, kurs ↔ yetkinlik ve pozisyon ↔ gerekli yetkinlik
eşlemesi, kişi ve departman bazında açık raporu. Rozetler isteğe bağlı,
liderlik tablosu varsayılan olarak kapalı.

---

## 8. Kapasite ve boyutlandırma (ön hesap)

Bu rakamlar varsayımdır; F5 ve F19'da gerçek ölçümle değiştirilir.

**Depolama.** Kalite merdiveni 1080p ≈ 5 Mbps, 720p ≈ 2,8 Mbps, 360p ≈ 0,8 Mbps
kabul edilirse bir saatlik video yaklaşık 3,9 GB HLS çıktısı üretir
(5 + 2,8 + 0,8 = 8,6 Mbps × 3.600 sn ≈ 3.870 MB). 100 saatlik içerik
≈ 390 GB, orijinal dosyalar saklanırsa bunun üzerine eklenir.

**Bant genişliği.** 200 kişi aynı anda 720p izlerse sunucu çıkışı yaklaşık
560 Mbps olur (200 × 2,8 Mbps). Merkez ofiste yerel ağda sorun değildir;
şube ve VPN bağlantılarında darboğaz olabilir. Bu yüzden zorunlu eğitimlerin
toplu açıldığı dönemler için düşük kalite varsayılanı ve kademeli atama
seçeneği önerilir.

**İşlemci.** Dönüştürme süresi işlemciye ve seçilen FFmpeg ön ayarına göre
çok değişir. F5'te referans sunucuda ölçülür.

---

## 9. Risk kaydı

| Risk                                                                                   | Önlem                                                                                                                                       |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| İstek dokümanı henüz okunmadı; plan değişebilir                                        | Doküman gelince §5.3 doldurulur, etkilenen fazlar F1 bitmeden güncellenir.                                                                  |
| Video işleme ve depolamanın mütevazı bir sanal sunucuyu zorlaması                     | Dönüştürme yalnızca worker'da, sınırlı eşzamanlılıkla; ayrı sunucu seçeneği; boyutlandırma belgesi.                                         |
| Şube/VPN kullanıcılarında bant genişliği                                               | Düşük kalite varsayılanı, uyarlamalı akış (HLS), kademeli atama.                                                                            |
| Yönetici bilgisinin SAML ile gelmemesi                                                 | CSV içe aktarma ana yol olarak tasarlanır (F3).                                                                                             |
| İmzalı bağlantıların süre dolana kadar paylaşılabilmesi; ekran kaydının engellenememesi | Kısa ömür, filigran; sınırlar ürün sahibine açıkça söylenir.                                                                                |
| SCORM paketlerinin satıcıya göre farklı davranması                                    | Gerçek paketlerle test; desteklenmeyen paket için net hata mesajı.                                                                          |
| Mevzuata bağlı eğitimlerin (ör. İSG) çevrim içi verilebilme koşulları                 | Hangi eğitimlerin platformdan verileceği İSG uzmanı ve hukuk ile teyit edilir; gerekirse sınıf içi eğitim (F24) öne alınır.                 |
| Devralınan kodun iki depoda ayrışması                                                  | Kaynak commit kaydı; güvenlik düzeltmeleri iki depoya birlikte uygulanır.                                                                   |
| Kapsamın yapay zekâ, ödeme veya dış pazaryerine kayması                                | Üçü de açıkça kapsam dışı; böyle bir istek görev değil, şartname değişikliğidir.                                                            |
| İnternetsiz ortamda `npm install`                                                      | İmaj, kayıt defterine erişimi olan bir makinede üretilip taşınır (`DEPLOYMENT.md`).                                                         |

---

## 10. Açık sorular

1. **İstek dokümanı.** İçeriği henüz okunmadı.
2. **Yapay zekâ.** Mevcut projede olduğu gibi tamamen kapsam dışı mı?
3. **Arayüz dili.** Yalnızca Türkçe mi, Türkçe + İngilizce mi? Çok dilli
   olacaksa altyapı F2'de kurulmalı; sonradan eklemek pahalı.
4. **Ölçek.** Toplam çalışan sayısı, beklenen eşzamanlı izleyici sayısı, şube
   veya VPN üzerinden bağlanan kullanıcı oranı.
5. **Taşeron, stajyer gibi Entra'da olmayan kullanıcılar** olacak mı? Olacaksa
   yerel hesapla mı giriş yapacaklar?
6. **SCORM.** Şirketin elinde satın alınmış SCORM eğitim paketi var mı? Varsa
   F23 pilot öncesine alınır.
7. **Mevzuata bağlı eğitimler.** İSG, KVKK, bilgi güvenliği eğitimleri bu
   platformdan mı verilecek?
8. **Oyunlaştırma.** Rozet ve liderlik tablosu kurum kültürüne uygun mu?
9. **İK sistemi.** Organizasyon verisi elle CSV yüklemesiyle mi gelecek, yoksa
   İK sisteminin belirli bir klasöre bıraktığı dosyadan düzenli olarak mı
   okunacak?

---

## 11. Ürün için "bitti" tanımı

Pilot kapsamındaki tüm fazlar tamamlanmış; migration'lar boş veritabanına
uygulanıyor; tüm test paketi geçiyor; `DEPLOYMENT.md`'deki adımlarla temiz bir
sunucuya Docker ve Podman kurulumu çalışıyor; `BACKUP_RESTORE.md`'deki geri
yükleme tatbikatı başarılı; pilot grup uçtan uca akışı gerçek kullanıcılarla
tamamlamış.

---

## 12. Kaynaklar

- HLS: [RFC 8216 — HTTP Live Streaming](https://datatracker.ietf.org/doc/html/rfc8216)
- [hls.js](https://github.com/video-dev/hls.js) — tarayıcıda HLS oynatma, Apache-2.0
- [Nginx `ngx_http_secure_link_module`](https://nginx.org/en/docs/http/ngx_http_secure_link_module.html)
- PostgreSQL 16: [metin arama sözlükleri](https://www.postgresql.org/docs/16/textsearch-dictionaries.html), [unaccent](https://www.postgresql.org/docs/16/unaccent.html), [pg_trgm](https://www.postgresql.org/docs/16/pgtrgm.html)
- [scorm-again](https://github.com/jcputney/scorm-again) — SCORM 1.2 / 2004 çalışma zamanı, MIT
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/) ve [WebVTT](https://www.w3.org/TR/webvtt1/) — W3C
- [Microsoft Entra ID — SAML token taleplerini özelleştirme](https://learn.microsoft.com/en-us/entra/identity-platform/saml-claims-customization)
- [6698 sayılı Kişisel Verilerin Korunması Kanunu](https://www.mevzuat.gov.tr/mevzuatmetin/1.5.6698.pdf)
- [6331 sayılı İş Sağlığı ve Güvenliği Kanunu](https://csgb.gov.tr/Media/fldk2co0/6331_isgkanunu_tr.pdf) — ÇSGB
- [Kirkpatrick modeli — Training Industry](https://trainingindustry.com/wiki/evaluation/the-kirkpatrick-model/)
- [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/)
