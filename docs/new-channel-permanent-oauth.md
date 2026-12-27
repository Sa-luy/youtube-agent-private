# Hướng dẫn Thêm Kênh Mới, Tạo Google App Riêng & Lấy Token Vĩnh Viễn

Áp dụng chung cho **Máy 1 · Laptop 2 · VPS** (tránh trùng kênh/ngách/chủ đề và tránh lỗi **hết hạn token sau 7 ngày** của chế độ *Testing*).

> **Quy tắc bảo mật:** KHÔNG bao giờ commit `.env`, `client_secret_*.json`, `credentials.json`, `tokens.json`, email Gmail hay Channel ID lên GitHub.

---

## Bước 1 — Kiểm tra chống trùng trên Channel Registry

Luôn kéo bản mới nhất trước khi nghĩ tên hoặc chọn ngách:

```bash
git pull --ff-only private master
node scripts/channel-registry.js list
node scripts/channel-registry.js check \
  --name "Tên Kênh Mới" \
  --handle "@handlemoi" \
  --niche "Ngách mới" \
  --keywords "kw1,kw2,kw3"
```

- Chỉ khi báo **`OK`** (`exit 0`) mới được làm tiếp.
- Chọn **giọng đọc `edge-tts`**, **nhạc nền `.mp3`** và **giờ đăng VN** chưa kênh nào dùng (kiểm tra danh sách bằng `channel-registry.js list`).
- Sau khi chốt kênh, đăng ký và đẩy ngay lên GitHub private:

```bash
node scripts/channel-registry.js add-channel \
  --name "Tên Kênh Mới" \
  --handle "@handlemoi" \
  --niche "Ngách mới" \
  --keywords "kw1,kw2,kw3" \
  --voice "en-XX-..." \
  --bgm "ten-nhac.mp3" \
  --machine "machine-1|laptop-2|vps" \
  --slot "22:30"
git add config/channel-registry.json
git commit -m "chore(registry): reserve <Tên Kênh Mới>"
git push private master
```

---

## Bước 2 — Tạo kênh YouTube & cài đủ thông số Studio

1. Tạo kênh trên Gmail riêng (hoặc Brand Account).
2. **Tùy chỉnh → Hồ sơ:**
   - **Banner:** `2048×1152` PNG (`< 6 MB`), chữ nằm giữa vùng an toàn.
   - **Avatar:** `800×800` PNG (`< 4 MB`), cắt tròn rõ ở cỡ `48×48`.
   - **Name**, **Handle**, **Description** tiếng Anh chuẩn thị trường US/UK/AU/CA.
3. **Cài đặt → Kênh:**
   - **Từ khóa kênh:** `< 500` ký tự, không trùng từ khóa chủ lực của kênh khác.
   - **Cài đặt nâng cao → Đối tượng:** chọn *Không dành cho trẻ em*.
   - **Điều kiện sử dụng tính năng:** xác minh SĐT (bật custom thumbnail & video > 15 phút).
4. **Cài đặt → Chế độ mặc định tải lên:**
   - Hiển thị: `Riêng tư` (tool tự hẹn giờ phát).
   - Danh mục: đúng ngách (vd `Science & Technology` = `28`, `Education` = `27`).
   - Ngôn ngữ video & tiêu đề/mô tả: `English (United States)`.

---

## Bước 3 — Tạo Google Cloud Project riêng & bật đủ 2 API

*(Mỗi project riêng cho thêm **`10,000` quota YouTube API/ngày độc lập**.)*

1. Vào https://console.cloud.google.com/ → tạo project mới (vd `ten-kenh-agent`).
2. Vào **APIs & Services → Library** → bấm **Enable** đủ **cả 2 API**:
   - **`YouTube Data API v3`** *(bắt buộc — upload, hẹn giờ, cập nhật metadata)*
   - **`YouTube Analytics API`** *(bắt buộc để Dashboard đổ báo cáo retention/view/watch time)*

---

## Bước 4 — Lấy **Token Vĩnh Viễn** (`In production`, không hết hạn 7 ngày)

1. **Tạo link Privacy Policy miễn phí (15 giây, không cần mua domain hay chạm VPS web):**
   - Mở https://docs.google.com → tạo tài liệu mới tên `Privacy Policy`.
   - Dán mẫu tiếng Anh sau:
     ```text
     Privacy Policy — Personal YouTube Automation Tool
     This application is a private, single-owner automation tool used solely by its owner to manage, schedule, and review analytics for the owner's own YouTube channels via the official YouTube Data API v3 and YouTube Analytics API.

     No third-party user data is collected, stored, sold, or shared.
     Credentials and OAuth tokens are stored locally with restricted permissions.
     Access may be revoked at any time at https://myaccount.google.com/permissions.
     Contact: <điền Gmail kênh>
     ```
   - Bấm **Share → General access: `Anyone with the link` (`Viewer`)** → **Copy link**.

2. **Google Auth Platform → `Branding`:**
   - **App name**, **User support email**, **Developer contact email:** điền đầy đủ.
   - **User type / Audience:** chọn **`External`**.
   - **Application home page:** link kênh YouTube thật (`https://www.youtube.com/channel/<ID>`).
   - **Application privacy policy link:** dán link Google Docs ở bước 1.
   - **Authorized domains:** thêm **CẢ HAI**:
     - `youtube.com`
     - `google.com` *(thiếu dòng này sẽ báo đỏ `Missing domain: google.com`!)*
   - Bấm **`Save`**.

3. **Google Auth Platform → `Audience`:**
   - Nút **`Publish app`** lúc này đã sáng → bấm **`Publish app` → `Confirm`** để chuyển sang **`In production`**.
   - *(Dùng cá nhân không cần nộp Google duyệt verification! Refresh token từ đây **không hết hạn sau 7 ngày** — chỉ mất nếu tự thu hồi hoặc 6 tháng không dùng.)*

4. **Google Auth Platform → `Clients` → `+ Create Client`:**
   - **Application type:** `Desktop app`
   - **Name:** `ten-kenh-desktop`
   - Bấm **`Create`** → **`Download JSON`** (`client_secret_*.json`).

---

## Bước 5 — Chuyển `credentials.json` đúng chuẩn & cấp `tokens.json`

`CredentialManager` yêu cầu **`redirect_uris` phải là MẢNG** (`["http://127.0.0.1"]`), KHÔNG phải chuỗi đơn:

```json
{
  "youtube": {
    "client_id": "COPY_TU_FILE_TAI_VE",
    "client_secret": "COPY_TU_FILE_TAI_VE",
    "redirect_uris": [
      "http://127.0.0.1"
    ]
  }
}
```

- **Đặt file:**
  - Workspace mặc định: `config/credentials.json`
  - Workspace phụ: `config/workspaces/<workspace-id>/credentials.json`
- **Cấp `tokens.json` vĩnh viễn** *(PowerShell trên máy có trình duyệt — nếu dùng VPS Linux không có trình duyệt, chạy 1 lần trên máy Windows rồi `scp` file `tokens.json` lên VPS với `chmod 600`)*:

```powershell
node scripts/auth-workspace.js <workspace-id> 8091
```

- Khi mở link OAuth, nếu hiện cảnh báo *"Google hasn't verified this app"* → bấm **`Advanced → Go to ... (unsafe) → Continue / Allow`**.
- **Lưu ý:** nếu chọn đúng **Brand Account** thì nhớ bấm đúng tên kênh phụ (không phải Gmail cá nhân).

---

## Bước 6 — Kiểm chứng sau khi kết nối

1. `tokens.json` có trường **`refresh_token`** (không rỗng).
2. Restart server (`npm start` hoặc `pm2 restart youtube-agent-vps`) → mở `/health` phải thấy đủ **`7/7` agent** (có **`publishing`** và **`analytics`**).
3. Kiểm tra `git status` **không hiện** `.env`, `credentials.json`, `tokens.json`, `client_secret_*.json`.
4. Với kênh trên VPS: cập nhật tên kênh, múi giờ `Asia/Ho_Chi_Minh`, `tts_voice`, `bgm_track_path` trong SQLite và `ENABLE_ANALYTICS=true` trong `.env`.

---

## Lỗi hay gặp & cách xử lý nhanh

| Lỗi | Nguyên nhân & Cách sửa |
|---|---|
| `invalid_grant: Token has been expired or revoked` | Project vẫn đang ở chế độ **`Testing`** (hết hạn sau 7 ngày) → làm **Bước 4** chuyển sang **`In production`** rồi chạy lại `auth-workspace.js`. |
| `Missing domain: google.com` | Chưa thêm `google.com` vào **Authorized domains** trong trang **`Branding`**. |
| `An error occurred while creating...` / `Failed to load /auth/*` | Lỗi UI tạm phía Google Cloud hoặc xung đột phiên → đợi 15–60 phút thử lại, hoặc dùng link trang cũ `/apis/credentials`. |
| `403: access_denied` | Project đang ở `Testing` mà chưa thêm Gmail vào **Test users** (chuyển `In production` sẽ hết). |
| `Unexpected token ... is not valid JSON` | File JSON lưu bằng PowerShell có **UTF-8 BOM** → `scripts/auth-workspace.js` đã tự cắt BOM; nếu vẫn lỗi thì lưu lại UTF-8 không BOM. |
| `redirect_uri_mismatch` hoặc `undefined` | Chưa dùng mảng `redirect_uris: ["http://127.0.0.1"]`. |
