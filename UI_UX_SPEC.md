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

## Görsel kimlik (güncelleme)

- **Yazı tipi:** Roboto ailesi, uygulamayla paketlenir (`@fontsource-variable`, dış kaynak yok): gövde Roboto, başlıklar Roboto Condensed (ağır), sayılar ve numaralar Roboto Mono. Türkçe karakterler için `latin-ext` alt kümesi gelir.
- **Renk:** Baskın renkler elektrik mavisi `#2A63F6` (eylem, bağlantı, odak) ve asit sarısı `#E7E84E` (vurgu kalemi: etkin menü, başlık işareti, ilerleme çubuğunun dolgusu, öne çıkan düğme). Sarı yalnızca koyu mürekkep (`#0A1128`) metinle birlikte kullanılır. Açık ve koyu tema aynı belirteçleri (`globals.css`) kullanır; kenar çubuğu her iki temada koyu mürekkep renklidir.
- **Arka plan:** Nokta ızgarası üzerine sağ üstte mavi, sol altta sarı yumuşak ışıma; giriş sayfasında geometrik şekiller.
- **Hareket:** Her sayfa girişinde içerik kademeli (`animation-delay`) yükselerek gelir; kartlar imleçle kalkar ve altlarında sarı çizgi çizilir; başlık işareti açılır. Yalnızca CSS; `prefers-reduced-motion` ile kapanır.
- **Dikkat:** Sarı metin rengi olarak kullanılmaz (kontrast); `text-transform: uppercase` kullanılmaz (Türkçe i/İ).
