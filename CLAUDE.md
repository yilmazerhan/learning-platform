# CLAUDE.md — Bu Depo İçin Çalışma Kuralları

Bu depoya dokunan her geliştirici ve kodlama ajanı için kısa bir yönerge.
Bağlayıcı ayrıntılar işaret edilen dokümanlardadır.

## Bu ürün nedir

Şirket içinde, **on-prem** çalışan, Türkçe arayüzlü, Udemy benzeri bir
**eğitim platformu**. Katılımcılar bölümlerdeki videoları izler, bölüm sonu
sınavlarına girer, sertifika alır. Eğitmenler kurs hazırlar. Kullanıcılar ve
gruplar AD'den veya bir LDAP sunucusundan gelir; roller kullanıcılara ve
gruplara verilir. Yetkili kişiler eğitim atar, son tarih koyar.

Bir kurs pazaryeri _değildir_: ödeme yoktur, dışarıdan kayıt yoktur.

Ürün sahibinin istekleri [docs/istek-dokumani.md](./docs/istek-dokumani.md)
dosyasındadır. Planın bu dokümandan ayrıştığı yerler `IMPLEMENTATION_PLAN.md`
§5.4'te gerekçeleriyle yazılıdır; çelişki görürsen plan geçerlidir, ama
sessizce geçme, söyle.

## Değişmez kısıtlar

1. **Zorunlu bulut yok.** Sistem internet erişimi olmayan bir müşteri ağında
   çalışır. S3, Redis, Kafka, Elasticsearch, Kubernetes, harici video servisi yok.
2. **Dış kaynak yok.** CDN betiği, Google Fonts, analitik yok. Video oynatıcı
   dâhil her şey paketlenir.
3. **İzin verilen entegrasyonlar:** Microsoft Entra ID (SAML 2.0), şirket içi
   Active Directory veya başka bir LDAP sunucusu (LDAPS: senkronizasyon ve
   LDAP bind girişi), kurumsal SMTP ve isteğe bağlı müşteri PostgreSQL'i. Microsoft Graph, SharePoint ve
   OneDrive yok. Başka bir şey yok.
4. **Ödeme altyapısı yok. Ürüne yapay zekâ özelliği yok.**
5. **Yetkilendirme sunucu tarafındadır.** Video bölütleri, sınav soruları ve
   raporlar dâhil.
6. **Kullanıcı kimliği oturumdan, puan sunucudan gelir.** İstek gövdesindeki
   `userId` veya `score` alanına asla güvenilmez.
7. **Sınav kilidi, deneme hakkı, yeniden izleme ve tamamlama sunucuda
   işletilir.** İstemcinin "bitti" demesi yetmez.
8. **Sınav cevapları, deneme bitmeden hiçbir API yanıtında yer almaz.**
9. **Tamamlama ve sertifika kursun belirli bir sürümüne bağlanır.**

## Yığın (belgelenmiş teknik gerekçe olmadan değiştirilmez)

Next.js 15 (App Router) · React 19 · TypeScript 5 strict · Node.js 22 LTS ·
Tailwind CSS · shadcn/ui + Radix · Lucide · React Hook Form + Zod · Tiptap ·
TanStack Query + TanStack Table · date-fns · PostgreSQL 16 · Prisma + Prisma
Migrate · Argon2id · SAML 2.0 · Nodemailer/SMTP · Sharp + FFmpeg (HLS) · hls.js ·
Pino · Vitest + Playwright · ESLint + Prettier · npm · Docker/Podman · Nginx.

Mimari: **modüler monolit**. Mikroservis yok.

## Kod yazmadan önce oku

| Doküman                                            | Ne belirler                                        |
| -------------------------------------------------- | -------------------------------------------------- |
| [IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) | Kapsam, faz sırası, bitiş kriterleri, açık sorular |
| [docs/istek-dokumani.md](./docs/istek-dokumani.md) | Ürün sahibinin istekleri (değiştirilmez)           |

| [ARCHITECTURE.md](./ARCHITECTURE.md) | Katmanlar, modüller, ADR'ler |
| [DATABASE.md](./DATABASE.md) | Varlıklar, kısıtlar, indeksler |
| [AUTHENTICATION.md](./AUTHENTICATION.md) | Üç giriş yöntemi, oturum, yetkilendirme |
| [API.md](./API.md) | Uç noktalar, hata kodları |
| [UI_UX_SPEC.md](./UI_UX_SPEC.md) | Tasarım sistemi, ekranlar |
| [SECURITY.md](./SECURITY.md) | Tehdit → kontrol → test |
| [CONFIGURATION.md](./CONFIGURATION.md) | Ortam değişkenleri |
| [DEPLOYMENT.md](./DEPLOYMENT.md) | Kurulum |
| [BACKUP_RESTORE.md](./BACKUP_RESTORE.md) | Yedek ve geri yükleme |

## Ev kuralları

- İş mantığı `src/modules/<modül>/` altında yaşar; React bileşeninde veya route
  handler içinde değil. Route handler ayrıştırır, yetkilendirir, devreder.
- Veri değiştiren her uç nokta: kimlik doğrula → yetkilendir → Zod ile doğrula →
  transaction içinde çalıştır → denetim kaydı yaz.
- `any` yok. Derleyiciyi susturmak için `as` yok. Sabit kodlanmış yapılandırma yok.
- Prisma tipleri modül sınırında kalır; API DTO döner.
- Kurs yayın geçişleri `src/modules/catalog/`, sınav kilidi ve deneme kuralı
  geçişleri `src/modules/assessments/` içindeki durum makinesinden geçer.
  İkinci bir kod yolu yoktur.
- Her şema değişikliği için migration. Uygulanmış migration düzenlenmez.
- Bir faz, `IMPLEMENTATION_PLAN.md`'nin tanımladığı biçimde (testler dâhil)
  bitmeden bir sonrakine geçilmez.
- Kod, tanımlayıcılar ve commit mesajları İngilizce; dokümanlar Türkçe.

---

## 1. Kodlamadan önce düşün

**Varsayma. Kafa karışıklığını saklama. Ödünleşimleri açıkça söyle.**

- Varsayımlarını açıkça yaz. Emin değilsen sor.
- Birden fazla yorum mümkünse hepsini göster; sessizce birini seçme.
- Daha basit bir yol varsa söyle. Gerektiğinde itiraz et.
- Bir şey belirsizse dur, neyin belirsiz olduğunu söyle, sor.

## 2. Önce sadelik

**Sorunu çözen en az kod. Spekülatif hiçbir şey.**

- İstenenin ötesinde özellik yok.
- Tek kullanımlık kod için soyutlama yok.
- İstenmemiş "esneklik" veya "yapılandırılabilirlik" yok.
- İmkânsız senaryolar için hata işleme yok.

Öncelik: şartnamenin istediği bir soyutlama (FileStorage, EmailService,
yapılandırılabilir saklama süresi, kalite merdiveni) istenmiş sayılır; benim
icat ettiğim sayılmaz.

## 3. Cerrahi değişiklikler

**Yalnızca gerekene dokun. Yalnızca kendi dağınıklığını topla.**

- Komşu kodu, yorumları veya biçimlendirmeyi "iyileştirme".
- Bozuk olmayanı yeniden düzenleme.
- Mevcut stile uy.
- İlgisiz ölü kod görürsen söyle, silme.
- Senin değişikliğinle kullanılmaz hâle gelen import, değişken ve fonksiyonları kaldır.

Test: değişen her satır doğrudan istenen işe bağlanabilmeli.

## 4. Hedefe yönelik yürütme

**Başarı ölçütünü tanımla. Doğrulanana kadar döngüde kal.**

- "Doğrulama ekle" → "Geçersiz girdiler için test yaz, sonra geçir."
- "Hatayı düzelt" → "Hatayı yeniden üreten bir test yaz, sonra geçir."
- "X'i yeniden düzenle" → "Testlerin öncesinde ve sonrasında geçtiğinden emin ol."

Çok adımlı işler için kısa bir plan yaz:

```
1. [Adım] → doğrula: [kontrol]
2. [Adım] → doğrula: [kontrol]
```
