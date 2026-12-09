# Claude + Antigravity CLI (`agy`) Bridge (Chat MCP + Code Skill)

**Claude Desktop (`Chat` ve `Code` sekmeleri)** ile **Claude Code** içerisinden yerel **Google Antigravity CLI (`agy`)** modellerine (Gemini vb.) **sohbet geçmişini kaybetmeden, tek pencerede model değiştiriyormuş gibi** geçiş yapmanızı sağlayan açık kaynak köprü.

Hem normal **Chat** sekmesi için **sıfır bağımlılıklı MCP sunucusu** (`mcp-server/agy-mcp-server.mjs`), hem **Code** sekmesi için **Skill & global kural desteği** (`skills/agy-cli/SKILL.md`), hem de tek komutluk otomatik kurulum aracı (`install.mjs`) içerir.

---

## Neler Sağlar?

1. **Sıfır Bağlam Kaybı (Zero Context Loss):** Sohbetin ortasında *"Gemini'ye geç"* dediğinizde Claude, o ana kadarki konuşma özetini, kararları ve kod bağlamını otomatik paketleyip `agy`'ye aktarır; sonraki turlarda `-c` ile aynı oturumdan devam eder.
2. **Başsız (Headless) Dosya Düzenleme & Doğrulama:** Proje klasörünüz içinde `--dangerously-skip-permissions` kullanmadan hem dosya okuma/yazma (`accept-edits`) hem de güvenli geliştirici komutları (`python`, `node`, `git`, `ffmpeg`, `pytest`, `tsc`) sorunsuz çalışır.
3. **Maksimum Claude Token Tasarrufu:** Kod değişikliklerini doğrudan Gemini dosyaya uygular; hata olmadıkça Claude dosyaları tekrar baştan okuyup gereksiz token harcamaz.
4. **Hem `Chat` Hem `Code` Desteği:** Claude Desktop'ın standart Windows, Microsoft Store (MSIX), macOS ve Linux kurulumlarını otomatik algılar.

> **Not:** Bu köprü Claude'un arka planda yerel `agy` aracını tetiklemesine dayanır; aracın çağrılabilmesi için aktif Claude kullanım kotası gerekir.

---

## Ön Koşullar

- **Antigravity CLI (`agy`)** kurulu ve giriş yapılmış olmalı.
- **Node.js (v18+)** kurulu olmalı (hiçbir `npm install` veya harici paket gerekmez).

---

## Tek Komutla Kurulum (Önerilen)

Depoyu indirin ve `install.mjs` betiğini çalıştırın:

```bash
git clone https://github.com/ffurkangnr/claude-antigravity-cli-connect-skill.git
cd claude-antigravity-cli-connect-skill
node install.mjs
```

Kurulum betiği otomatik olarak:
- MCP sunucusunu `~/.agy-mcp/server.mjs` konumuna kurar,
- Bilgisayarınızdaki Claude Desktop (`claude_desktop_config.json` — Windows Store/MSIX dahil) ve Claude Code MCP ayarlarını yedek alarak günceller,
- Global `SKILL.md` ve `~/.claude/CLAUDE.md` kurallarını tanımlar ve kendi kendine bağlantı testi yapar.

Kurulum bittikten sonra **Claude Desktop'ı tamamen kapatıp (`File → Exit` / `Quit`) yeniden açmanız** yeterlidir.

---

## Örnek Kullanım

Claude içinde (`Chat` veya `Code` fark etmeksizin) herhangi bir sohbetin ortasında:
- *"Gemini'ye geç ve kaldığımız yerden devam et."*
- *"Bu özelliği Gemini'ye yaptır."* (Dosyaları doğrudan Gemini düzenler ve doğrular.)
- *"Antigravity (`agy`) içindeki mevcut modelleri listele."*
- *"Claude'a dön."* (Tekrar Claude ile devam eder.)

---

## Güvenlik Mimarisi

- **Sıfır Kişisel Veri / Anahtar:** Depoda hiçbir token, API anahtarı veya kişisel dosya yolu bulunmaz.
- **Sıfır Harici Paket (`npm` bağımlılığı yok):** Yalnızca Node.js standart kütüphaneleri kullanılır; tedarik zinciri (supply-chain) riski yoktur.
- **Ağ Portu Açmaz (`stdio`):** Dışarıya hiçbir HTTP/TCP portu açmaz; internetten veya yerel ağdan erişilemez.
- **Komut Enjeksiyonu Koruması (`shell: false`):** İşletim sistemi kabuğu üzerinden metin birleştirme yapmaz.
- **Kapsamlı İzin Sınırı (`Deny > Allow`):** Yalnızca belirtilen `workspace_dir` klasöründe çalışır, yıkıcı sistem komutlarını (`rm -rf`, `Remove-Item`, `format` vb.) açıkça reddeder ve `--dangerously-skip-permissions` bayrağını asla kullanmaz.
