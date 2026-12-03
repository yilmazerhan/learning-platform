# Yürütücü Özeti

Bu rapor, kurum içi kullanım için tasarlanmış, Türkçe ara yüzlü bir **Öğrenim Yönetim Sistemi (LMS)** geliştirme planını içerir. Platform; **kullanıcı yönetimi, kurs ve içerik yönetimi, video oynatma, quiz modülü, sertifikasyon ve raporlama** gibi temel bileşenleri kapsar. Kullanıcılar hem manuel eklenebilecek hem de **Active Directory/LDAP** ile senkronize edilebilecek; rol tabanlı erişim denetimi (RBAC) ile **her kullanıcıya özelleştirilmiş ekran görüntüleme ve işlem hakları** tanımlanacaktır. Eğitmenler (rolü izin verilen kullanıcılar) yeni kurs ve içerik ekleyebilecek, bölümler oluşturabilecek, her bölüm altında video ve quiz düzenleyebilecektir. Quiz’lerde geçme yüzdesi ayarlanabilir olacak; varsayılan olarak her quiz için **ilk deneme + 2 tekrar (toplam 3 deneme)** hakkı tanınacaktır. Başarısızlık durumunda belirlenen tekrar sınırını aşan kullanıcı, ilgili bölümdeki tüm videoları tekrar izlemeye zorlanacaktır. Videolar ya LMS sunucusunda barındırılacak ya da **OneDrive/SharePoint** entegrasyonu ile güvenli şekilde servis edilecektir. Videonun tamamlanma takibi ile bölüm sonu quiz erişimi kontrol edilecek; kullanıcının videoyu gerçekten izlediği doğrulanacaktır.

Quiz’leri başarıyla geçen kullanıcılara **PDF sertifika** otomatik oluşturulacak; bu sertifikada benzersiz bir kimlik numarası, tarih, kullanıcı adı ve eğitim adı yer alacaktır. Kullanıcılar sertifikalarını indirebilecek ve gerekirse doğrulayabilecek. Ayrıca **kapsamlı raporlama** ile her kullanıcının hangi videoyu ne zaman izlediği, quiz puanları, tekrar denemeleri ve sertifika veriliş zamanı gibi veriler takip edilecektir.

Mimari açıdan, sistem **mikroservis veya modüler bir arka uç** üzerine kurulabilir; kimlik doğrulama, kurs yönetimi, medya (video) hizmeti, quiz motoru, sertifika servisi ve raporlama gibi bileşenler ayrılabilir. Veri katmanında ilişkisel veritabanı (örneğin PostgreSQL/MySQL) kullanılacak; OneDrive/SharePoint için Microsoft Graph API ile **eşzamanlı senkronizasyon** sağlanacaktır. Güvenlik gereksinimleri kapsamında, **TLS/HTTPS** ile tüm trafik şifrelenir, veriler en az **AES-256** ile korunur. LDAP/AD bağlantıları için TLS ve imzalama kullanılarak kimlik doğrulama güvenliği artırılacaktır. SSO entegrasyonu için **OpenID Connect (OIDC)** veya SAML tercih edilebilir; OIDC modern OAuth2 tabanlı bir kimlik doğrulama protokolüdür. Audit loglama ile kullanıcı etkinlikleri kaydedilip yetkisiz değişiklikler izlenecek (OWASP log kaydı ilkelerine uygun şekilde).

Önemli varsayımlar ve karar noktaları, güvenlik-tradeoff’lar ve belirsizlikler ilerleyen bölümlerde açıkça listelenmiştir. Rapor kapsamında fonksiyonel ve fonksiyonel olmayan gereksinimler, güvenlik gereksinimleri, detaylı mimari ve veri modeli, REST API tasarımı, kullanıcı arayüzü ekranları ve izin matrisi, kabul kriterleri, test senaryoları, MVP yol haritası ve **AI kod asistanı** için tek seferde çalıştırılabilir bir komut örneği yer almaktadır. Tüm teknik detaylar resmi dokümanlar ve birincil kaynaklar ışığında hazırlanmıştır.

## Varsayımlar, Karar Noktaları ve Güvenlik Ödünleri

- **Kullanıcı Yönetimi:** Kuruluşta halihazırda bir **Active Directory** veya benzer LDAP tabanlı dizin hizmeti kullanılmaktadır. Bu dizindeki kullanıcı ve gruplar, LMS ile senkronize edilecektir. Eğer Azure AD (Microsoft Entra) kullanılıyorsa **OIDC/SAML** ile entegrasyon tercih edilebilir. Manuel kullanıcı ekleme özelliği de zorunludur.
- **Rol ve İzin Modeli:** RBAC tercih edilir; temel roller (ör. _Admin, Eğitmen, Katılımcı_) tanımlanır. AD gruplarıyla bu rolleri eşleyerek **grup-tabanlı RBAC** uygulanacak. İleride daha ince kontrol gerekiyorsa ABAC (ör. zaman, konum kısıtlaması) düşünülebilir, ancak başlangıçta RBAC basitliği tercih edilecektir.
- **Kimlik Doğrulama ve SSO:** Kurum içi güvenlik için **OIDC/OAuth2 veya SAML** entegrasyonu yapılacaktır. Modern bir yaklaşımla, Microsoft Entra ID (Azure AD) gibi bir kimlik sağlayıcı üzerinden SSO kurulabilir. LDAP entegrasyonu için **TLS/LDAPS** ve imzalama kullanılmalıdır.
- **Video Depolama:** Videolar LMS sunucusunda veya **OneDrive/SharePoint**’te tutulabilir. SharePoint/OneDrive entegrasyonu Microsoft Graph API üzerinden yapılacaktır (veri aktarımı için uygulama izinleri ve OAuth token akışları kullanılacak). Videoların güvenli teslimi için HLS/DASH akışı tercih edilebilir; daha yüksek güvenlik için **DRM (Widevine/PlayReady/FairPlay)** düşünülebilir, ancak DRM lisans yönetimi karmaşıklığı getirecektir.
- **Video İzlenme Kontrolü:** Kullanıcının videoyu gerçekten izlediğini doğrulamak için **HTML5 Video API olayları** veya benzeri mekanizmalar kullanılacak. Tamamlanma yüzde 100 olarak algılandığında bölüm sonu quiz kilidi kaldırılacaktır. Gerektiğinde video oynatıcı üzerinde “ileri atlama” engellenebilir. Tamamen atlatmayı teknik olarak önlemek zordur; izleme süresini ve tamamlama yüzdesini kaydederek hile kontrolleri yapılacaktır.
- **Quiz Politikası:** Her quiz için geçme yüzdesi (ör. %80) ayarlanabilir olmalıdır. Varsayılan olarak “ilk + 2 tekrar” (toplam 3 deneme) hakkı verilecektir. Üst üste 3 başarısızlık durumunda kullanıcı aynı bölümün videolarını yeniden izlemeye zorlanır ve quiz hakkı sıfırlanır. Bu iş akışı LMS içinde özelleştirilmiş bir kural olarak uygulanır.
- **Sertifika:** Eğitimi tamamlayanlara PDF sertifika oluşturulacak. Sertifikada **benzersiz bir sertifika numarası**, tarih, kullanıcı adı ve eğitim adı bulunur. Gerektiğinde sertifika doğrulama için numara veya QR kod sağlanabilir. Sertifika veritabanı güvenli bir biçimde tutulur (sahtecilik önlemleri).
- **Raporlama:** Kullanıcı etkinlikleri (video izleme zamanları, quiz denemeleri ve puanları, sertifika işlemleri) detaylı loglanacak. Loglar harici bir analitik veya SIEM sistemine aktarılabilir. Log güvenliği için merkezi loglama veya immutable log önerilir. GDPR/KVKK gibi yasal gereklilikler kapsamında kişisel veriler işlenirken şifreleme ve anonimleştirme gerekebilir.
- **Güvenlik Ödünleri:** Son kullanıcı deneyimini yüksek tutmak ile güvenlik arasında denge kurulacaktır. Örneğin, sertifikalar online doğrulama olmadan verilecektir (ek yük getirmemek için), fakat sertifika doğrulama gerektiren durumlar kabul edilebilir. DRM kullanmak materyal güvenliğini artırır ancak geliştirme maliyeti ve kullanıcı uyumluluğu düşebilir. LDAP basit bind yerine **LDAPS/TLS ve SASL** ile yapılandırılmalıdır. Tüm erişimler HTTPS üzerinden yapılacak. Sensitive veri (şifre, token) loglanmamalı, gerekirse maskelenmelidir.

## Fonksiyonel Gereksinimler

- **Kullanıcı Yönetimi:**
  - Yönetici (Admin) kullanıcı rolüyle manuel kullanıcı ekleyip silebilmeli. Kullanıcı bilgileri ad soyad, e-posta, şifre, rol gibi alanlar içermeli.
  - **Active Directory/LDAP Entegrasyonu:** Belirli periyotlarla veya talep üzerine AD/LDAP üzerinden kullanıcı ve grup senkronizasyonu yapılabilmeli. AD içindeki gruplar LMS rollerine otomatik atanabilmeli. Örneğin “Eğitmenler” AD grubuna girenlere otomatik Eğitim Yöneticisi rolü verilebilir. AD bağlantısı için güvenli kanallar (LDAPS) ve imzalama kullanılmalıdır. AD’den gelen kullanıcıların şifrelerini LMS saklamamalı (SSO veya LDAP bind ile kimlik doğrulama yapılmalı).
- **Erişim Kontrolü (Authorization):**
  - Her kullanıcının **ekran bazında** yetkileri tanımlanmalı. Örneğin bazı kullanıcılar “Kurs Yönetimi” ekranını görebilirken, edit yetkisi olmayabilir. Yetkiler: _görüntüleme_ (view), _düzenleme_ (edit), _silme_ (delete) şeklinde tanımlanacak. Basit RBAC ile roller belirlenir, istenirse ABAC benzeri kurallarla (örneğin departman veya zaman kısıtı) genişletilebilir. RBAC’ın basitliği tercih edilse de gerektiğinde dinamik kurallar eklenebilir.
  - Erişim kontrolleri hem frontend (UI) hem backend (API) seviyesinde sağlanmalı. API çağrılarında JWT veya benzeri token tabanlı kimlik doğrulama kullanılmalı. Kullanıcı yetkisine göre API endpoint’lerine erişim kısıtlanmalı.
- **Eğitim Yönetimi:**
  - **Kurs (Education) Oluşturma ve Düzenleme:** Eğitimler, başlık, açıklama, oluşturulma tarihi, eğitmen, geçme yüzdesi gibi bilgileri içerecek. Yalnızca yetkili kullanıcılar (Eğitmen rolü) yeni kurs oluşturabilir ve düzenleyebilir. Her eğitim düzenlenebilir; gerekli hallerde silinebilir.
  - **Bölümler (Sections):** Her eğitim çoklu bölümler içerecek şekilde tasarlanır. Bölüm, video ve quiz’leri gruplayacak. Bölümler sıraya alınabilir ve eklenip çıkarılabilir. Eğitmenler bölüm ekleyebilir/düzenleyebilir.
  - **Videolar:** Her bölümün altında bir veya birden fazla video yer alacak. Video kaynağı ya LMS sunucusuna yüklenmeli (örn. CDN destekli HLS/DASH formatında) ya da OneDrive/SharePoint’te saklanıp entegre edilmelidir. Her video için başlık, açıklama, dosya yolu/URL, süre vb. metadata tutulur. Videoların “view-only” oynatımı sağlanmalı; indirme veya paylaşım önleyici önlemler (token doğrulama, erişim kontrolü) uygulanabilir.
  - **Quiz (Sınavlar):** Her bölüm sonunda quiz yapısı olacak. Quiz, çoktan seçmeli sorulardan oluşabilir. Her sorunun metni, seçenekleri ve doğru cevabı saklanacak. Quiz için ayrı bir tablo/entite bulunacak. Quiz'e özel _geçme yüzdesi_ (ör. %80) tanımlanabilecek; bu değeri Eğitmen ayarlayabilecek. Quizlerin _maksimum deneme sayısı_ varsayılan 3 (1+2) olacak ancak yöneticilerce bu sayı değiştirilebilir. Kullanıcı sınavı cevapladığında skor hesaplanıp kaydedilecek.
  - **İzlenme Koşulu:** Quiz ekranı, o bölümdeki tüm videolar %100 izlenmedikçe açılmayacak (kilitlenecek). Videoların izlenme ilerlemesi istemcide takip edilerek backend’e kaydedilecek. Böylece "yalançı" başarıyı önleyecek (**tamamlama** olayı video oynatıcıdan alınıp işlenecek).
- **Sertifika Yönetimi:**
  - Eğitimdeki tüm bölümlerin quiz’leri başarıyla geçildiğinde (geçme yüzdesinin üzerinde tamamlanan) sistem **otomatik sertifika** oluşturacak. Sertifika PDF formatında olacak ve kullanıcıya indirilebilir şekilde sunulacak. Sertifika içeriği: kullanıcı adı, eğitim adı, sertifika veriliş tarihi, benzersiz sertifika numarası/ID. Gerektiğinde QR kod veya doğrulama bağlantısı eklenebilir. Sertifikalar, sistemde dökümantasyona uygun olarak oluşturulmalı; her sertifika verisi veri tabanında kayıtlı tutulmalıdır.
- **Raporlama ve İzleme:**
  - **Kullanıcı Aktivite Kayıtları:** Her kullanıcının hangi videoyu ne zaman izlediği, quiz’leri ne zaman çözdüğü, aldığı puanlar ve tekrar bilgileri kayıt altına alınacak.
  - **Deneme Takibi:** Bir quiz’e kaçıncı denemede geçildiği, başarısız denenme sayısı vs. izlenecek. Bu sayede “2 denemede başaramadıysa videoları yeniden izletme” kuralı doğrulanacak.
  - **Sertifika Raporu:** Hangi kullanıcı hangi sertifikayı ne zaman almış soruları cevaplanabilir olacak.
  - Raporlar JSON veya CSV formatında export edilebilmeli; gerektiğinde grafiksel gösterimler (metrikler, ilerleme vs.) eklenebilir. Audit loglarında kritik hatalar ve güvenlik olayları da tutulacak.

## Güvenlik Gereksinimleri

- **Şifreleme ve Gizlilik:** Tüm iletişim **TLS/HTTPS** ile sağlanacak. Veritabanı bağlantıları ve API çağrıları şifreli olmalı. Veriler **uygulama düzeyinde** AES-256 gibi güçlü algoritmalarla saklanmalı (önemli PII alanları için hash/salt ve encryption). OneDrive/SharePoint içeriği Microsoft tarafında zaten disk ve dosya bazında AES-256 ile şifrelenmektedir.
- **Kimlik Doğrulama:** Parola tabanlı girişlerde güçlü parola politikası (karmaşıklık, süreli yenileme) uygulanmalı. **OAuth2/OIDC** akışında JSON Web Token (JWT) kullanılacaksa token içinde PII (e-posta, id gibi) şifreli tutulabilir. LDAP/AD bağlantılarında **LDAPS (port 636)** kullanılmalı; LDAP imzalama özelliği etkinleştirilmeli. Bu, LDAP sorgularının bütünlüğünü sağlar.
- **Yetkilendirme:** Kullanıcılara sadece gerekli minimum yetkiler tanımlanmalı (en az ayrıcalık prensibi). Yönetici olmayan bir kullanıcı yönetici ekranlarına veya başkasının sertifikasına erişememeli. Backend, her istekte kullanıcının rolünü kontrol edip uygun erişim kontrolünü sağlamalı. Kullanıcı ID’leri karmaşık, tahmin edilmesi zor olmalı ve gerektiğinde token/sesison mekanizmaları güvenle yönetilmeli.
- **Audit ve Loglama:** Tüm kritik işlemler (kullanıcı ekleme/silme, kurs/quiz ekleme/düzenleme, sertifika oluşturma, başarısız giriş denemeleri vb.) kaydedilecek. Log kayıtları **dışardan manipülasyona kapalı** bir formatta tutulmalı ve düzenli yedeklenmeli. OWASP Loglama Kılavuzu’na uygun olarak, loglar yetkisiz erişime ve değişikliğe karşı korunmalıdır. Örneğin, kullanıcı IP’si, kimlik, zaman damgası gibi bilgiler loglanabilir; ancak parolalar veya hassas bilgiler kesinlikle loglanmamalıdır.
- **SSO Güvenliği:** OIDC veya SAML entegrasyonu yapıldığında, yönlendirme URL’leri ve callback endpoint’leri sıkı kontrol edilmeli. Kimlik sağlayıcı (IdP) olarak Azure AD gibi güvenilir servis kullanılmalı. OAuth izin akışında _state_ parametresi, CSRF önleme için kullanılmalıdır. Ayrıca tokenlerin ömrü kısıtlanabilir ve yenileme tokenleri güvenle saklanmalıdır.
- **Veri Koruma ve Yedekleme:** Kullanıcı veritabanı ve sertifika kayıtları düzenli olarak yedeklenecek. Yedekler şifrelenerek saklanmalı. Sunucu tarafında saldırılara karşı uygulama katmanı (rate limiting, Web Application Firewall) ve altyapı katmanı ( güvenlik duvarı, IDS/IPS) önlemleri düşünülebilir. Kullanıcı verileri KVKK gibi yasalara uygun korunmalıdır.
- **DRM ve Erişim Kontrolü (İleri Seviye):** Videoların yüklenip indirilmesi veya ekran görüntüsü alınması gibi korsanlık senaryoları için _DRM (Digital Rights Management)_ düşünülebilir. Azure Media Services (önceki Microsoft Stream) Widevine/PlayReady/FairPlay DRM desteği sunmaktadır. DRM kullanımı, tüm cihazlarda test gerektirir; maliyet/karmaşıklık nedeniyle MVP’de seçmeli olabilir. En azından video URL’leri tekil ve geçici token’larla korunan bir CDN üzerinden sunulmalıdır.

## Mimari Tasarım (Bileşenler ve Dağıtım)

Aşağıdaki mimari diyagramı temel alınarak sistem modüler olarak tasarlanabilir:

```mermaid
graph LR
    User[Son Kullanıcı (Browser)] -->|HTTPS| WebUI[Web Uygulaması]
    WebUI -->|API çağrısı| API[Backend API Sunucusu]
    subgraph Backend
        API --> Auth[Kullanıcı/Yetki Servisi]
        API --> Course[Kurs Yönetimi Servisi]
        API --> Section[Bölüm Yönetim Servisi]
        API --> Quiz[Quiz & Sınav Servisi]
        API --> Video[Video Oynatma/Depolama Servisi]
        API --> Certificate[Sertifika Servisi]
        API --> Report[Raporlama Servisi]
        Auth --> DB[(Veritabanı)]
        Course --> DB
        Section --> DB
        Quiz --> DB
        Certificate --> DB
        Report --> DB
    end
    Video -->|akış| SharePoint[OneDrive/SharePoint]
    Auth -->|LDAP/AD\ Sorgu| AD[Active Directory Server]
```

- **Web Uygulaması:** HTML/CSS/JS ile yazılmış ön yüz (ör. React/Vue/Angular) bulunur. Kullanıcı giriş, kurs listesi, içerik görüntüleme, video oynatımı ve quiz ekranları içerir. Arka uç API’sine isteklerle (REST) bağlanır.
- **Backend API:** REST mimarisiyle tasarlanmış, örneğin Python Flask/Django veya Node.js Express tabanlı hizmet. Tüm iş mantığını barındırır. Modüler bir yapıda, yukarıdaki servislere ayrılmıştır (ör. `auth-service`, `course-service` gibi). Her servis kendi veritabanı tabloları veya modelleriyle çalışır.
- **Veritabanı:** İlişkisel DB (PostgreSQL, MySQL vb.) kullanılabilir. **Veri modeli** bölümündeki tablolar burada tutulur. Yüksek erişilebilirlik için DB klaster veya yedekli replikasyon düşünülebilir.
- **Video Depolama/Streaming:** Videolar için dosyalar CDN destekli sunucularda (ör. Azure Blob/CDN) saklanabilir. SharePoint entegrasyonunda, kullanıcı videoyu isterse web arayüzü üzerinden SharePoint’e yönlendirebilir; token’lı erişim kontrolü yapılır. Video servisi, kullanıcının izleme bilgilerini (başlama, bitiş, yüzde izlenme) yakalar ve rapor servisine gönderir.
- **Active Directory/LDAP:** Kurum içi dizin hizmeti. Kullanıcı kimlik doğrulama için OIDC/SAML (Azure AD) ya da LDAP bind kullanılır. AD grup bilgileri, kullanıcı rolleri ile eşlenir.
- **Teknik Seçimler ve Dağıtım:**
  - _Sunucu tarafı:_ Mikroservisler veya monolitik ama modüler bir mimari. Docker/Kubernetes ile ölçeklenebilir konteynerler tercih edilebilir.
  - _Kimlik:_ Azure AD/OAuth2 (OIDC) veya LDAP servisi. Giriş yönetimi için ör. IdentityServer4 (Çerez/OIDC) veya Auth0 benzeri bir kimlik sağlayıcı entegre edilebilir.
  - _Depolama:_ Veritabanı ayrı sunucuda veya bulut hizmetinde; medya dosyaları CDN üzerinde/OneDrive’da; yedekler güvenli bulut ortamında.
  - _Yük Dengeleme:_ Artan kullanıcı sayısı için yük dengeleyici, ölçeklendirilebilir API sunucuları kullanılacak.
  - _Çevreler:_ Geliştirme, test, üretim ortamları izole; CI/CD boru hattı ile otomatik test/yayın.

## Veri Modeli (ER Diyagramı ve Tablolar)

Aşağıda kritik veri modelleri ve aralarındaki ilişkiler özetlenmiştir:

```mermaid
erDiagram
    USER ||--o{ USER_ROLE_ASSIGN : memiliki
    ROLE ||--o{ USER_ROLE_ASSIGN : memiliki
    ROLE ||--o{ ROLE_PERMISSION : memiliki
    PERMISSION ||--o{ ROLE_PERMISSION : miliki
    USER ||--o{ VIDEO_PROGRESS : izler
    USER ||--o{ QUIZ_ATTEMPT : çözer
    USER ||--o{ CERTIFICATE : alır
    COURSE ||--o{ SECTION : içerir
    SECTION ||--o{ VIDEO : içerir
    SECTION ||--o{ QUIZ : içerir
    QUIZ ||--o{ QUESTION : içerir
    QUIZ ||--o{ QUIZ_ATTEMPT : sahiptir
    VIDEO ||--o{ VIDEO_PROGRESS : izlenir
    COURSE ||--o{ CERTIFICATE : sertifikalar
```

**Başlıca Tablolar:**

- **User (Kullanıcı):** `id, adSoyad, eposta, parolaHash, ad_guid (AD Id), ...`
- **Role (Rol):** `id, rolAdi (Admin, Eğitmen, Katılımcı, ...)`
- **Permission (İzin):** `id, kaynakEkran, işlem (view/edit/delete), açıklama`
- **User_Role_Assign (Kullanıcı-Rol):** `userId, roleId`
- **Role_Permission (Rol-İzin):** `roleId, permissionId` (her role hangi ekran/işlemlere yetkili)
- **Course (Eğitim):** `id, ad, aciklama, passRate, olusturanUserId, olusturmaTarihi`
- **Section (Bölüm):** `id, courseId, baslik, siralamaIndex`
- **Video:** `id, sectionId, baslik, dosyaYolu/URL, sure, siralamaIndex`
- **Quiz:** `id, sectionId, passRate, maxAttempts`
- **Question (Soru):** `id, quizId, soruMetni, secenekler (JSON), dogruSecenek`
- **Quiz_Attempt (Deneme):** `id, userId, quizId, puan, attemptNo, bitisZamani`
- **Video_Progress (İzleme Kayıt):** `id, userId, videoId, baslangic, bitis, izlemeYuzdesi`
- **Certificate (Sertifika):** `id, userId, courseId, verilisTarihi, sertifikaNo`

Bu model; **ders – bölüm – video – quiz** hiyerarşisini ve kullanıcı etkinliklerini takip edecek şekilde tasarlanmıştır.

## REST API Tasarımı (Örnek Uç Noktalar)

Temel kaynaklar için RESTful API uç noktaları aşağıdaki gibidir. Örnekler, **JSON** veri yapısı kullanılarak verilmiştir.

| Endpoint                      | HTTP   | Açıklama                                  | Yetki         | Örnek İstek / Yanıt                                                                       |
| ----------------------------- | ------ | ----------------------------------------- | ------------- | ----------------------------------------------------------------------------------------- |
| `/api/auth/login`             | POST   | Kullanıcı girişi (email, şifre)           | Public        | `{ "email":"x@ex.com", "password":"***" }` <br/> Yanıt: `{ "token":"...", "user":{...} }` |
| `/api/users`                  | GET    | Tüm kullanıcıları listele                 | Admin         | Yanıt: `[ {id:1,adSoyad:"...",eposta:"..."}, ... ]`                                       |
| `/api/users`                  | POST   | Yeni kullanıcı oluştur (manuel)           | Admin         | `{ "adSoyad":"Ali Veli", "eposta":"ali@...", "rol":"Eğitmen" }`                           |
| `/api/ad-sync`                | POST   | AD/LDAP’den kullanıcıları içe aktar       | Admin         | `{ "syncAll": true }` → Yanıt: `{ "imported": 12, "updated": 3 }`                         |
| `/api/roles`                  | GET    | Roller listesi (Admin, Eğitmen, vs.)      | Admin         | `["Admin","Eğitmen","Katılımcı"]`                                                         |
| `/api/permissions`            | GET    | İzin listesi (ekran/işlem)                | Admin         | `[{"id":1,"kaynak":"Course","action":"edit"}, ...]`                                       |
| `/api/courses`                | GET    | Tüm kursları listele                      | Authenticated | `[{id:10,ad:"NodeJS Eğitimi", passRate:80}, ...]`                                         |
| `/api/courses`                | POST   | Yeni kurs oluştur                         | Eğitmen/Admin | `{ "ad":"Python Temelleri", "passRate":80 }`                                              |
| `/api/courses/{id}`           | PUT    | Kursu güncelle                            | Eğitmen/Admin | `{ "ad":"Güncel Python", "passRate":85 }`                                                 |
| `/api/courses/{id}`           | DELETE | Kursu sil                                 | Eğitmen/Admin | 204 No Content                                                                            |
| `/api/courses/{id}/sections`  | POST   | Belirli bir kursa bölüm ekle              | Eğitmen/Admin | `{ "baslik":"Giriş", "siralama":1 }`                                                      |
| `/api/sections/{id}/videos`   | POST   | Bölüme video ekle                         | Eğitmen/Admin | `{ "baslik":"Video1", "dosyaUrl":"https://onedrive...", "sure":300 }`                     |
| `/api/sections/{id}/quiz`     | POST   | Bölüme quiz ekle                          | Eğitmen/Admin | `{ "passRate":80, "maxAttempts":3, "questions":[ {...} ] }`                               |
| `/api/videos/{id}/watch`      | POST   | Video izleme kaydı (başlangıç/bitiş)      | Authenticated | `{ "userId":5, "videoId":10, "baslangic":123, "bitis":423 }`                              |
| `/api/quiz/{id}/attempt`      | POST   | Quiz çözüm kaydet (puan hesapla)          | Authenticated | `{ "userId":5, "quizId":8, "answers":[...], "score":75 }`                                 |
| `/api/certificate/{courseId}` | GET    | Kullanıcının sertifika PDF indirir        | Authenticated | PDF döküm dosyası                                                                         |
| `/api/reports/user-progress`  | GET    | Kullanıcıların ilerleme raporu (CSV/JSON) | Admin         | `[{userId:5,course:"...","score":80,...}, ...]`                                           |

İstek/yanıtlar JSON formatında olacak ve HTTP statü kodları kullanılacak (200,201,204,400,401,403 vb.). Örneğin, `/api/quiz/{id}/attempt` endpoint’i bir kullanıcının quiz denemesini kaydeder ve başarı durumu/puanı döner. Her endpoint için yetki kontrolü yapılır (ör. yalnızca Eğitmen rolüyle kurs silinebilir).

## Kullanıcı Arayüzü Ekranları ve İzin Matrisi

Başlıca arayüz ekranları ve roller arası erişim izinleri aşağıdaki şekilde olabilir:

- **Giriş (Login) Ekranı:** Tüm kullanıcılar. E-posta/şifre veya SSO giriş seçeneği.
- **Kullanıcı Yönetimi:** Yalnızca **Admin** erişir (Kullanıcı ekle, sil, rol ata).
- **Kurs Listesi/Eğitim Paneli:** **Admin** ve **Eğitmen** kurs ekleyebilir/görebilir; **Katılımcı** sadece kayıtlı olduğu kursları görür (veya tümü).
- **Kurs Düzenleme:** **Eğitmen** (oluşturduğu kurs), **Admin** (tüm kurslar) düzenleyebilir. Diğerleri görüntüleyebilir.
- **Bölüm Düzenleme:** Eğitmen/Admin bölüm ekleyebilir/sıralayabilir.
- **Video Oynatıcı:** Tüm role’ler video izleyebilir; Eğitmen/Admin video ekleyebilir. İleri atlatma sınırlı.
- **Quiz Ekranı:** **Katılımcı** sınava girebilir; Eğitmen yeni quiz oluşturabilir/soruları düzenleyebilir.
- **Raporlar ve Analitik:** **Admin** ve **Eğitmen** kendi kurslarının raporlarını görüntüler; Eğitmen sadece kendi eğitimleriyle ilgili rapor görür.
- **Sertifika Yönetimi:** Sertifika oluşturma otomatik, indirme **Katılımcıya** aittir. Admin/Eğitmen sadece kullanıcıların sertifikalarını görebilir.
- **SSO/AD Senkronizasyon:** Yalnızca **Admin** butonu (örn. “AD Senkronizasyonu”).

Özet izin matrisi (Örneğin):

| Ekran/İşlem            | Admin | Eğitmen | Katılımcı |
| ---------------------- | :---: | :-----: | :-------: |
| Kullanıcı Ekleme       |  Ok   | Kapalı  |  Kapalı   |
| Rol Atama              |  Ok   | Kapalı  |  Kapalı   |
| Kurs Oluşturma         |  Ok   |   Ok    |  Kapalı   |
| Kurs Düzenleme         |  Ok   |   Ok*   |  Kapalı   |
| Bölüm/Video Ekleme     |  Ok   |   Ok    |  Kapalı   |
| Video İzleme           |  Ok   |   Ok    |    Ok     |
| Quiz Görüntüle         |  Ok   |   Ok    |    Ok     |
| Quiz Çözme             |  Ok   |   Ok    |    Ok     |
| Sertifika İndir        |  Ok   |   Ok    |    Ok     |
| Rapor Görüntüleme      |  Ok   |  Ok**   |  Kapalı   |
| AD/LDAP Senkronizasyon |  Ok   | Kapalı  |  Kapalı   |

_\* Eğitmen sadece kendi kursları üzerinde düzenleme yapar._  
_\** Eğitmen sadece kendi kurslarının raporlarını görür._

## Kabul Kriterleri

Her özellik için tamamlanma koşulları (Done kriterleri) aşağıdaki gibidir:

- **Kullanıcı Yönetimi:** Yönetici arayüzünden yeni kullanıcı başarıyla eklenebilmeli; eklenen kullanıcı listede görünmeli. Kullanıcı şifreleri güvenli hashlenmeli. AD/LDAP senkronizasyonu çalıştığında yeni AD kullanıcıları LMS’e eklenmeli ve AD’den silinenler LMS’ten otomatik kaldırılmalı.
- **Giriş ve SSO:** Kullanıcı AD bilgisiyle giriş yapabilmeli (SSO); yanlış şifreyle giriş engellenmeli. JWT/çerez düzgün oluşturulmalı. Oturum süresi gereksinimlerine uygun olmalı.
- **Yetki Kontrolü:** Rol dışı bir kullanıcı, yetkisi olmadığı ekranları görememeli veya işlemleri yapamamalı. Örneğin Katılımcı “Kurs Yönetimi” ekranını açmaya çalıştığında 403 hatası verilmeli.
- **Eğitim Oluşturma:** Eğitmen hesabı yeni kurs ekleyebilmeli. Eklenen kurs veritabanında saklanmalı ve listede gözükmeli. Kurs adı, geçme yüzdesi gibi bilgiler güncellenebilmeli.
- **Bölüm ve Video Yönetimi:** Eğitmen bir kursa bölüm ekleyebilmeli. Bölümler sıralanabilmeli. Bölüme video eklenip oynatılabilmeli (video URL’si veya dosya yolu doğru yakalanmalı). Video oynatıcısı yüzde 100 izleme kaydını backend’e göndermeli ve bölüm sonu quiz açılmalı.
- **Quiz ve Deneme Politikası:** Eğitmen yeni quiz ekleyebilmeli ve soruları tanımlayabilmeli. Kullanıcı quiz’i çözdüğünde puanı hesaplanmalı ve başarı kontrolü yapılmalı. Başarılı olursa quiz kapısı açılmalı; başarısızsa tekrar hakkı sınırına göre işlem yapılmalı. İki başarısızlıktan sonra tüm videolar tekrar izlenene kadar quiz kilitli kalmalı.
- **Sertifika Oluşumu:** Kullanıcı tüm bölümlerin quiz’lerini başarıyla geçtikten sonra sistem otomatik sertifika üretmeli. Sertifika dosyasında kullanıcı adı, eğitim adı, tarih ve benzersiz ID doğru görünmeli. Sertifika indirilebilir olmalı ve açıklanan kurallara uygun biçimde oluşturulmalı.
- **Raporlama:** Kullanıcıların video izleme ve quiz deneme kayıtları veritabanında tutulmalı. Admin panelinden bu kayıtlar filtrelenebilir/indirilebilir rapor olarak alınabilmeli. Örneğin belirli bir kullanıcının bir videoyu ne zaman izlediği raporda listelenmeli.
- **Güvenlik:** Tüm uç noktalar doğru yetkilendirme kontrolleriyle korunmalı. Bilinmeyen veya hatalı isteklerde uygun hata kodları (401, 403) döndürülmeli. LDAP üzerinden kimlik doğrulama yapılırken TLS kullanılmalı. Gereksiz veriler (şifre, token) loglanmamalı.

## Test Senaryoları (Örnekler)

- **TC1:** Admin kullanıcı ekleme – Admin olarak oturum aç, yeni bir kullanıcı oluştur (manuel). Başarılı ekleme mesajı alındıktan sonra `/api/users` ile kullanıcı listesinde yeni kullanıcının göründüğünü doğrula.
- **TC2:** AD/LDAP senkronizasyon – AD’de yeni bir kullanıcı oluştur ve bir gruba ata. LMS’de “AD Senkronize Et” işlemi yap. LMS kullanıcı listesinde bu kişinin göründüğünü ve doğru role atandığını kontrol et. Silinen AD kullanıcıların LMS’den otomatik silindiğini de doğrula.
- **TC3:** Rol bazlı erişim – Katılımcı rolündeki bir kullanıcı ile giriş yap, kurs ekleme ekranına gitmeye çalış. Erişim reddedilmeli (403). Aynı kullanıcı kurs izleme ekranını normal şekilde görebilmeli.
- **TC4:** Eğitim ekleme ve düzenleme – Eğitmen rolüyle giriş yap, “Yeni Eğitim Ekle” diyaloğu doldur ve gönder. Eğitimin başarıyla oluşturulduğu görülsün. Oluşturulan eğitim üzerinde adını güncelle ve kaydet; güncelleme veritabanında da görülmeli.
- **TC5:** Video izlenme ve quiz açılma – Katılımcı yeni bir eğitimdeki ilk bölüme girsin. Bölümdeki video %100 izlenmediği sürece quiz erişimi engellensin. Videonun sonuna kadar izleyip backend’e izlenme bilgisi kaydedildikten sonra bölüm sonu quiz’i aktif hale gelsin.
- **TC6:** Quiz deneme hakkı – Bir quiz’i çözen kullanıcı geçemediğinde, ikinci ve üçüncü denemelerinde sistem doğru biçimde puan hesaplasın. Üçüncü başarısız denemenin ardından yeni deneme için videoları yeniden izleme mesajı gösterilsin.
- **TC7:** Sertifika oluşturma – Katılımcı, tüm bölümlerin quiz’lerini geçsin. Sistemin otomatik olarak sertifika oluşturduğunu ve kullanıcının sertifika indir sayfasında PDF’yi alabildiğini kontrol et. PDF içeriğinde isim ve eğitim adı doğru yer almalı. Sertifika numarasının benzersiz olduğunu doğrula.
- **TC8:** Raporlama – Admin hesabıyla giriş yap, belirli bir kullanıcı için “Kullanıcı İlerleme Raporu” al. Rapor dosyasında kullanıcının video izleme ve quiz denemeleri doğru listelenmeli. Sertifika veriliş tarihi raporda yer almalı.
- **TC9:** Güvenlik testi – Farklı rollerle yetkisiz eylem yapmayı dene (ör. Katılımcı rolüyle kurs silmeyi). Sunucu doğru hatayı döndürmeli. Kullanıcı yönetim API’si üzerinde SQL injection testi yap; parametreler sanitize edilmelidir. GDPR kapsamında kullanıcı silme işlemi yapıldıktan sonra PII veriler silinmiş veya anonimleştirilmiş olmalı.
- **TC10:** Yük dayanıklılığı – Çoklu kullanıcı aynı anda video izleyip quiz çözdüğünde sistem stabil çalışmalı. Zorlu senaryoda API istek yoğunluğunda hizmet kesintisi olmamalıdır.

## MVP Yol Haritası ve Zaman Çizelgesi

Aşağıdaki **Gantt diyagramı**, MVP kapsamındaki aşamaları ve yaklaşık süre tahminlerini göstermektedir:

```mermaid
gantt
    dateFormat  YYYY-MM-DD
    title MVP Geli\u015ftirme Yol Haritas\u0131
    section Planlama
    Gereksinim Analizi     :done,   a1, 2026-12-01, 7d
    Mimari Tasar\u0131m      :done,   a2, after a1, 5d
    section Geli\u015ftirme
    Kullan\u0131c\u0131 ve Kimlik Do\u011frulama   :active, a3, after a2, 21d
    E\u011fitim i\u00e7eri\u011fi ve Video Entegrasyonu  :        a4, after a3, 14d
    Quiz ve Sertifika Mekanizmas\u0131            :        a5, after a4, 14d
    Raporlama ve Loglama           :        a6, after a5, 10d
    section Test ve Da\u011f\u0131t\u0131m
    Test ve D\u00fczeltmeler       :        a7, after a6, 10d
    \u00dcr\u00fcn\u00fcme Haz\u0131rl\u0131k        :        a8, after a7, 5d
```

- **1. Aşama (2 hafta):** Gereksinimlerin kesinleştirilmesi, veri modeli ve mimari tasarım.
- **2. Aşama (3 hafta):** Kullanıcı yönetimi, AD/LDAP entegrasyonu, kimlik doğrulama altyapısı. JWT/OIDC kurulumu, temel güvenlik katmanı.
- **3. Aşama (2 hafta):** Eğitim/kurs yönetimi (kurslar, bölümler, videolar için CRUD). OneDrive/SharePoint bağlantısı prototip.
- **4. Aşama (2 hafta):** Quiz modülü ve sertifika üretimi. Quiz iş akışının kodlanması, PDF sertifika jenerasyonu.
- **5. Aşama (1.5 hafta):** Raporlama (kullanıcı ilerleme verilerinin toplanması ve raporlanması). Loglama altyapısı.
- **6. Aşama (2 hafta):** Entegrasyon testleri, güvenlik testleri, iyileştirmeler. Üretim ortamına hazırlık ve dokümantasyon.

Her aşamada kritik kilometre taşları tamamlanmalı. Örneğin, Kimlik Doğrulama tamamlandığında “Kullanıcı Girişi/SSO” özelliği test edilebilmeli. Süreler proje büyüklüğüne göre ayarlanabilir, önemli olan en hızlı şekilde işleyen temel MVP’yi oluşturmaktır.

## AI Kodlama Asistanı İçin Ana Prompt

Aşağıdaki tek seferde çalıştırılabilir komut, bir yapay zeka kodlama asistanına (örneğin büyük dil modeli destekli bir araç) MVP’yi uygulamaya yönelik yönerge verir. İstenilen altyapı örnek olarak Python/Flask üzerinde verilmiştir; farklı bir dil/framework tercih edilebilir.

```plaintext
Sen bir yapay zeka kodlama asistanısın. Bir Türkçe LMS sisteminin çekirdek MVP kodunu oluşturacaksın. Aşağıdaki özellikleri sağlamalısın:
- Python (Flask) veya benzer bir web framework kullan. RESTful API olarak tasarla.
- Kullanıcı yönetimi modülü: PostgreSQL veritabanı, SQLAlchemy ile User ve Role modelleri. Admin rolü ile kullanıcı ekleme/roller atama.
- Active Directory entegrasyonu için, config’te LDAP adresi ayarla (örnek kodda dummy olarak bırakabilirsin). OIDC için Authlib veya benzeri OAuth kütüphanesi kullanarak Azure AD login akışı kur.
- Kurs yönetimi modülü: Course, Section, Video tabloları oluştur. Eğitmen (role) veya admin kurs oluşturup düzenleyebilsin.
- Video oynatma desteği: Video URL kaydedilsin. HTML5 video player frontend, tamamlandığında backend'e zaman damgası gönder.
- Quiz modülü: Quiz ve Question modelleri. Kullanıcı bir quiz çözdüğünde puanı hesapla, tekrar hakkı kontrol et (ör: max 3 deneme).
- Sertifika: Eğitim başarıldığında (son quiz geçildiğinde) ReportLab kütüphanesiyle PDF sertifika oluştur ve kaydet. PDF'te kullanıcı adı, eğitim adı, tarih, ID yazsın.
- Rapor: Basit kullanıcı ilerleme raporu endpoint’i ekle (kullanıcı, video, puan).
- Tüm API isteklerinde JWT kimlik doğrulaması kullan (Flask-JWT-Extended). API dökümantasyonu için açıkça docstring veya örnek JSON ekleyebilirsin.
- Basit ön yüz (örneğin Flask-Admin veya basit HTML) ekleyebilirsin, önemli olan API’ler çalışsın.
- Projeyi uygulayıcıya aktarmak üzere `main.py` veya eşdeğeri bir çalıştırma betiği, `requirements.txt` ile paket bağımlılıklarını listeler şekilde hazırlayın.

Örnek istek/yanıt JSON ve basit kod şablonları vererek başlayabilirsin. Adım adım inşa et; modülleri üst üste entegre et.
Başarılı bir Flask uygulaması için gerekli temel yapılandırmaları (DB bağlantısı, JWT ayarları, OIDC config) dahil et. Kodlar Türkçe yorumlar içersin.
```

Bu talimat, bir AI kodlama asistanının tek seferde gerekli dosyaları ve kodu oluşturmasını sağlayacak şekilde tasarlanmıştır.

**Kaynaklar:** Yukarıdaki gereksinimler resmi dokümanlar ve güvenlik standartları dikkate alınarak hazırlandı. Bu dokümantasyon ve kaynakları kullanarak önerilen mimari ve çözümü doğrulayabilirsiniz.
