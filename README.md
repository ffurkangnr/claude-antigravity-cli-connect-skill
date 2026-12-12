# Claude + Antigravity CLI (`agy`) Bridge `v2.0.0` (Chat MCP + Code Hook Lock)

**Claude Desktop (`Chat` ve `Code` sekmeleri)** ile **Claude Code** içerisinden yerel **Google Antigravity CLI (`agy`)** modellerine (Gemini vb.) **sohbet geçmişini kaybetmeden, tek pencerede model değiştiriyormuş gibi** geçiş yapmanızı sağlayan açık kaynak köprü.

`v2.0.0` sürümüyle birlikte **kalıcı mod kilidi (`UserPromptSubmit` hook + `set_agy_mode`)** içerir: Claude içinde `/model` veya `/compact` çalıştırsanız ya da *"hangi modelsin?"* diye sorsanız bile siz **"Claude'a dön"** diyene kadar Claude araya girmez, her mesajı doğrudan seçtiğiniz Gemini modeline iletir.

---

## Neler Sağlar?

1. **Kırılmaz Mod Kilidi (Persistent Bridge Lock — `v2.0.0`):** `prompt-hook.mjs` her mesajdan önce `<15ms` içinde çalışır; Gemini modu aktifken Claude'u tamamen görünmez bir yönlendiriciye dönüştürür. *"Gemini hidrojen medium geç"* gibi doğal Türkçe/İngilizce model adlarını da otomatik çözümler (`gemini-4-hydrogen-medium`).
2. **Sıfır Bağlam Kaybı (Zero Context Loss):** Sohbetin ortasında geçiş yaptığınızda o ana kadarki konuşma özeti ve kod bağlamı otomatik aktarılır; sonraki turlarda `-c` ile aynı `agy` oturumu devam eder.
3. **Başsız (Headless) Dosya Düzenleme & Doğrulama:** Proje klasörünüz içinde `--dangerously-skip-permissions` kullanmadan hem dosya okuma/yazma (`accept-edits`) hem de güvenli geliştirici komutları (`python`, `node`, `git`, `ffmpeg`, `pytest`, `tsc`) sorunsuz çalışır.
4. **Maksimum Claude Token Tasarrufu:** Kod değişikliklerini doğrudan Gemini dosyaya uygular; hata olmadıkça Claude dosyaları tekrar baştan okuyup gereksiz token harcamaz.

> **Not:** Bu köprü Claude'un arka planda yerel `agy` aracını tetiklemesine dayanır; aracın çağrılabilmesi için aktif Claude kullanım kotası gerekir. Ayrıca `npx expo start` / `npm run dev` gibi hiç kapanmayan etkileşimli geliştirme sunucularını QR kod ve kısayolları görebilmek için kendi terminal sekmenizde başlatmanız önerilir.

---

## Ön Koşullar

- **Antigravity CLI (`agy`)** kurulu ve giriş yapılmış olmalı.
- **Node.js (v18+)** kurulu olmalı (hiçbir `npm install` veya harici paket gerekmez).

---

## Tek Komutla Kurulum

```bash
git clone https://github.com/ffurkangnr/claude-antigravity-cli-connect-skill.git
cd claude-antigravity-cli-connect-skill
node install.mjs
```

Kurulum betiği otomatik olarak:
- MCP sunucusunu (`~/.agy-mcp/server.mjs`) ve mod kilidi kancasını (`~/.agy-mcp/prompt-hook.mjs`) kurar,
- `~/.claude/settings.json` içine `UserPromptSubmit` mod kilidini ve MCP otomatik izinlerini ekler,
- Claude Desktop (`claude_desktop_config.json` — Windows Store/MSIX dahil) ve Claude Code MCP ayarlarını yedek alarak günceller,
- Global `SKILL.md` ve `~/.claude/CLAUDE.md` kurallarını tanımlar ve kendi kendine bağlantı testi yapar.

Kurulum bittikten sonra **Claude Desktop'ı tamamen kapatıp (`File → Exit` / `Quit`) yeniden açmanız** yeterlidir.

---

## Örnek Kullanım

- *"Gemini hidrojen medium geç"* (Modu diske kilitler; siz *"Claude'a dön"* diyene kadar tüm mesajlar doğrudan `gemini-4-hydrogen-medium`'a gider — arada `/model` ile Claude'u Haiku'ya çekip Claude token tasarrufunu maksimuma çıkarabilirsiniz!)
- *"Bu özelliği ekle ve doğrula."* (Dosyaları doğrudan Gemini düzenler.)
- *"Claude'a dön"* (Kilidi kapatır ve tekrar Claude yanıt vermeye başlar.)

---

## Güvenlik Mimarisi

- **Sıfır Kişisel Veri / Anahtar:** Depoda hiçbir token, API anahtarı veya kişisel dosya yolu bulunmaz.
- **Sıfır Harici Paket (`npm` bağımlılığı yok):** Yalnızca Node.js standart kütüphaneleri kullanılır.
- **Ağ Portu Açmaz (`stdio`):** Dışarıya hiçbir HTTP/TCP portu açmaz.
- **Komut Enjeksiyonu Koruması (`shell: false`):** İşletim sistemi kabuğu üzerinden metin birleştirme yapmaz.
- **Kapsamlı İzin Sınırı (`Deny > Allow`):** Yalnızca belirtilen `workspace_dir` klasöründe çalışır, yıkıcı sistem komutlarını (`rm -rf`, `Remove-Item`, `format` vb.) açıkça reddeder ve `--dangerously-skip-permissions` bayrağını asla kullanmaz.
