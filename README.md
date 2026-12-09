# Claude + Antigravity CLI (`agy`) Bridge (Chat MCP + Code Skill)

Bu depo, **Claude Desktop (`Chat` ve `Code` sekmeleri)** ile **Claude Code** içerisinden yerel **Google Antigravity CLI (`agy`)** modellerine (Gemini vb.) **sohbet geçmişini kaybetmeden, tek pencerede model değiştiriyormuş gibi** geçiş yapabilmeniz için hazırlanmış tam entegrasyon paketidir.

Hem normal **Chat** sekmesi için **sıfır bağımlılıklı MCP sunucusu** (`mcp-server/agy-mcp-server.mjs`), hem de **Code** sekmesi için **Skill dosyası** (`skills/agy-cli/SKILL.md`) içerir.

---

## Öne Çıkan Özellik: Bağlam Korumalı Model Geçişi (Zero Context Loss)

1. **Otomatik Bağlam Aktarımı (Context Handoff):** Sohbetin ortasında *"Gemini'ye geç"* dediğinizde Claude, o ana kadarki konuşma özetini, alınan kararları, kod/dosya bağlamını ve son mesajları paketleyip `agy`'ye otomatik aktarır.
2. **Kesintisiz Oturum Devamı (`-c` / `continue_session`):** Gemini'de kaldığınız sürece sonraki mesajlarınız aynı `agy` oturumu üzerinden devam eder; Gemini kendi hafızasını korur.
3. **Çift Yönlü Senkronizasyon (Delta Sync):** Tekrar Claude'a dönüp birkaç mesaj konuştuktan sonra yeniden Gemini'ye geçerseniz, aradaki yeni konuşmalar da özetlenip mevcut `agy` oturumuna eklenir.
4. **Doğrudan Yanıt Deneyimi:** Claude araya girip *"komutu çalıştırdım, şunu dedi"* diye özetlemek yerine, modelin yanıtını doğrudan (`**[Gemini]**` etiketiyle) size iletir.

> **Not:** Bu entegrasyon Claude'un arka planda yerel `agy` aracını tetiklemesine dayanır; Claude'un aracı çağırabilmesi için aktif Claude kullanım kotası gerekir.

---

## Ön Koşullar

- Bilgisayarınızda **Antigravity CLI (`agy`)** kurulu ve giriş yapılmış olmalı.
- **Chat sekmesi (MCP)** için bilgisayarınızda **Node.js (v18+)** kurulu olmalı (hiçbir `npm install` gerekmez).

---

## Kurulum

### 1. Claude Desktop — `Chat` Sekmesi İçin Kurulum (MCP Sunucusu)

Normal **Chat** sekmesinin yerel `agy`'ye erişebilmesi için `mcp-server/agy-mcp-server.mjs` dosyasını Claude Desktop MCP ayarlarına ekleyin:

1. Claude Desktop'ta **Settings → Developer → Edit Config** butonuna tıklayarak `claude_desktop_config.json` dosyasını açın.
2. Dosyaya şu bloğu ekleyin (dosya yolunu bu repoyu indirdiğiniz klasöre göre güncelleyin):

```json
{
  "mcpServers": {
    "antigravity-agy": {
      "command": "node",
      "args": [
        "C:/KLASOR_YOLU/claude-antigravity-cli-connect-skill/mcp-server/agy-mcp-server.mjs"
      ]
    }
  }
}
```

3. Claude Desktop'ı tamamen kapatıp yeniden açın. Artık Chat sekmesinde `ask_agy` ve `list_agy_models` araçları otomatik aktif olur! *(İsteğe bağlı olarak `skills/agy-cli/SKILL.md` dosyasını Claude Desktop Project / Custom Skills kısmına da ekleyebilirsiniz.)*

### 2. Claude Desktop — `Code` Sekmesi / Claude Code İçin Kurulum (`SKILL.md`)

`skills/agy-cli` klasörünü Claude'un global skill dizinine kopyalayın:

- **Windows (PowerShell):**
  ```powershell
  Copy-Item -Recurse -Force .\skills\agy-cli "$env:USERPROFILE\.claude\skills\agy-cli"
  ```
- **macOS / Linux:**
  ```bash
  cp -r ./skills/agy-cli ~/.claude/skills/agy-cli
  ```

---

## Örnek Kullanım

Kurulumdan sonra hem **Chat** hem **Code** sekmesinde sohbetin herhangi bir anında şunları diyebilirsiniz:
- *"Gemini'ye geç ve az önce konuştuğumuz mimariyi değerlendir."*
- *"Bundan sonra Gemini ile devam edelim."* (Siz *"Claude'a dön"* diyene kadar tüm mesajlar bağlam korunarak Gemini'ye gider.)
- *"Antigravity (`agy`) içindeki mevcut modelleri listele."*

---

## Güvenlik Mimarisi

Bu depo açık kaynak (public) paylaşıma ve yerel kullanıma uygun olarak güvenlik öncelikli tasarlanmıştır:
- **Sıfır Kişisel Veri / Anahtar:** Depoda hiçbir token, API anahtarı, oturum bilgisi veya kişisel bilgisayar yolu bulunmaz.
- **Sıfır Harici Paket (`npm` bağımlılığı yok):** `agy-mcp-server.mjs` yalnızca yerleşik Node.js standart kütüphanelerini kullanır; üçüncü parti paket kaynaklı tedarik zinciri (supply-chain) riski yoktur.
- **Ağ Portu Açmaz (`stdio`):** Sunucu dışarıya hiçbir HTTP/TCP portu açmaz; internetten veya yerel ağdan kimse bağlanamaz, yalnızca bilgisayarınızdaki Claude Desktop uygulaması konuşabilir.
- **Komut Enjeksiyonu Koruması (`shell: false`):** İşletim sistemi kabuğu (`cmd` / `powershell` / `bash`) üzerinden komut çalıştırmaz ve parametreleri sıkı doğrulamadan geçirir.
- **Varsayılan Güvenli Mod (`--mode plan`):** MCP sunucusu varsayılan olarak salt-okunur/planlama modunda çalışır ve `--dangerously-skip-permissions` bayrağına asla izin vermez.
