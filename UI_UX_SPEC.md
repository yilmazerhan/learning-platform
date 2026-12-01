# UI_UX_SPEC.md

Türkçe arayüz, Tailwind + shadcn/ui + Radix, Lucide ikonlar, Inter (yerel paket). Açık/koyu tema. WCAG 2.2 AA. Dört kırılım: telefon, tablet, dizüstü, geniş ekran.

## Kabuk

Üst çubuk: logo (yoksa platform adı), arama, bildirimler, kullanıcı menüsü. Yan menü yalnızca görüntüleme izni olan ekranları gösterir (güvenlik kontrolü değildir).

## Ekranlar

- **Giriş** — yalnızca açık yöntemler: SSO düğmesi, kullanıcı adı/parola formu.
- **Ana sayfa** — bana atananlar (son tarih, gecikme rozeti), devam eden kurslar, yeni kurslar.
- **Katalog / arama / kurs tanıtımı**
- **Öğrenme ekranı (ana ekran A)** — solda müfredat: bölümler, dersler, tamamlanma işareti, sınavın durumu (Kilitli / Açık / Geçti / Yeniden izle). Ortada oynatıcı. Altta genel bakış ve kaynaklar. Oynatıcı: kalite, hız, altyazı, klavye kısayolları, filigran.
- **Sınav** — soru soru veya tek sayfa; deneme numarası ve kalan hak görünür; sonuç ekranı.
- **Sertifikalarım / doğrulama sayfası**
- **Kurs oluşturucu (ana ekran B)** — bölüm/ders ağacı sürükle-bırak, video yükleme ilerlemesi, sınav düzenleyici, önizleme.
- **Atama** — kurs, kişi/grup seçici, son tarih.
- **Raporlar** — filtre çubuğu, tablo + grafik, CSV/JSON.
- **Yönetim** — Kullanıcılar, Gruplar, Roller ve izin matrisi, Dizin, Ayarlar (Genel, Logo, SSL, E-posta), Denetim, İşler.

## Durumlar

Her liste için yükleniyor / boş / hata durumu. Hata mesajları Türkçe, ne olduğu ve ne yapılacağı ile.

## Erişilebilirlik

Odak halkası, klavye ile tam kullanım (oynatıcı dâhil), `aria-live` ile ilerleme duyuruları, kontrast ≥ 4.5:1, axe taraması CI'da.
