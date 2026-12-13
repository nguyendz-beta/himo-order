# HIMO Order — Hệ thống Quản lý Đơn hàng, Quỹ & Trợ lý AI

Ứng dụng web Full-stack quản lý vận hành cho shop order hàng (quản lý đơn hàng, quỹ cọc, chi phí, lợi nhuận theo chủ shop, thuế, kiểm toán minh bạch và trợ lý AI).

> **Tech Stack:** React 18 + Vite (Ember Obsidian Dark UI, responsive Desktop & Mobile) · Node.js ≥ 22.13 (zero-dependency REST API) · SQLite (`node:sqlite`, WAL, schema v7 migrations) · Gemini AI API · Custom SMTP TLS client · Pure-JS `.xlsx` exporter.

## Tính năng nổi bật

- **Quản lý đơn hàng & dòng tiền end-to-end:** Chuỗi trạng thái (`deposited → ordered → shipping → delivered`), quản lý nhiều chặng vận đơn, thu cọc / COD / hoàn tiền, tính giá vốn & lãi từng đơn, cảnh báo cọc < 80%.
- **Báo cáo doanh thu & Xuất Excel `.xlsx`:** Lọc theo khoảng ngày / tháng / năm, so sánh tăng trưởng cùng kỳ, Top sản phẩm & khách hàng, xuất file Excel **4 sheet thuần JS** có định dạng số tiền (`#,##0"vnd"`) và phần trăm thật (`0.0%`).
- **Tích hợp Gemini AI (`src/ai.js`):**
  - Bóc tách đơn hàng tự động từ tin nhắn Instagram/DM hoặc ảnh bill chuyển khoản (`POST /api/ai/parse-order`).
  - Trợ lý AI hỏi đáp số liệu shop theo thời gian thực, **cô lập dữ liệu chặt theo vai trò** (nhân viên không thể hỏi doanh thu/lợi nhuận của chủ shop).
  - Soạn tin nhắn chăm sóc / báo hàng / nhắc COD cho khách trong 1 chạm (`POST /api/ai/draft-message`).
- **Bảo mật & Minh bạch hai chủ shop:**
  - Chỉ cho phép đăng nhập bằng **Email (Gmail)** hoặc **Số điện thoại**; băm mật khẩu `scrypt` (`N=65536`), mã hóa `SMTP_PASS` bằng `AES-256-GCM`.
  - Quên mật khẩu, đổi mật khẩu, đổi email 2 lớp qua **OTP 6 số gửi Gmail (SMTP TLS tự viết)**.
  - **Audit Log bất biến nối băm (hash chain)** ở tầng DB trigger + cơ chế đồng duyệt (two-owner approval) cho thay đổi nhạy cảm.
- **Tối ưu ảnh & Trải nghiệm đa thiết bị:** Nén ảnh sản phẩm sang **WebP phía client** (~10–25 KB), tự dọn ảnh không còn dùng; giao diện mobile kiểu iOS (bottom dock, swipeable KPI cards, bottom sheet).

## Cấu trúc thư mục

```
himo/
├── frontend/          mã nguồn giao diện React 18 + Vite (src/, index.html, vite.config.js)
├── public/            bản build tĩnh của React (tự tạo khi chạy `npm run build`)
├── src/               backend REST API + nghiệp vụ (app.js, services.js, accounts.js, ai.js, governance.js, mailer.js, db.js, importer.js, util.js)
├── scripts/           CLI quản trị (create-user, list-users, reset-password, set-email, setup-mail, test-mail, encrypt-env, security-check, verify-audit, import, demo)
├── .env.example       mẫu cấu hình SMTP & Gemini AI (sao chép thành .env)
├── data/2026-08.json  dữ liệu mẫu tháng 8 để demo & test
├── test/              52+ unit & integration test (`npm test`)
└── schema.sql         cấu trúc database SQLite + triggers + views
```

## Chạy thử trong 10 giây

```bash
npm run demo        # tạo data/demo.db + dữ liệu tháng 8 + 2 tài khoản mẫu, mở http://127.0.0.1:3000
# Chủ shop : chu@himo.local (hoặc 0901000001) / demo-chu-123
# Nhân viên: nv@himo.local  (hoặc 0901000002) / demo-nv-123
```
Thử "Quên mật khẩu" với email `chu@himo.local`: khi chưa cấu hình SMTP, mã 6 số sẽ hiện ngay trong terminal đang chạy server.
(`demo` chỉ để thử trên máy cá nhân — mật khẩu mẫu là công khai.)

## Chạy thật

```bash
npm test                                   # 53 test, gồm đối chiếu số liệu tháng 8 với bảng gốc
HIMO_PASSWORD='mat-khau-dai' npm run create-user -- chu1 owner 1 chu1@gmail.com   # owner_id 1 hoặc 2; email để đăng nhập và quên mật khẩu
HIMO_PASSWORD='mat-khau-dai' npm run create-user -- nhanvien staff
npm run seed                               # nhập tháng 8 (data/2026-08.json) để thử
PORT=3000 npm start                        # web + API tại http://127.0.0.1:3000 (đăng nhập bằng tài khoản vừa tạo)
```

### Phát triển giao diện (React)

```bash
npm --prefix frontend install              # cài gói cho frontend (lần đầu)
npm run frontend:dev                       # chạy Vite dev server tại http://127.0.0.1:5173 (proxy /api → :3000)
npm run build                              # build React vào public/ để server Node.js phục vụ
```

Biến môi trường: `DB_FILE` (mặc định `./data/himo.db`), `PORT`, `HOST`, `CORS_ORIGIN` (ví dụ `https://shop-cua-ban.com`).
Đăng nhập: `POST /api/auth/login` → dùng `Authorization: Bearer <token>`.

## Sơ đồ quan hệ

```mermaid
erDiagram
  customers ||--o{ orders : "đặt"
  orders ||--|{ order_items : "gồm"
  orders ||--o{ order_payments : "khách trả/hoàn"
  orders ||--o{ shipments : "vận đơn (nhiều chặng)"
  orders ||--o{ fund_withdrawals : "rút quỹ"
  expense_categories ||--o{ expenses : "phân loại"
  orders |o--o{ expenses : "tùy chọn"
  products |o--o{ order_items : "tùy chọn"
  owners ||--o{ users : ""
  users ||--o{ sessions : ""
  users ||--o{ audit_log : ""
```

## Bảng gốc → database

| Trong bảng thu chi | Trong DB |
|---|---|
| Tờ tháng ("THÁNG 8") | cột `period` (`2026-08`) trên `orders` và `expenses` — **kỳ kế toán**, tách khỏi ngày thật |
| TÊN KHÁCH / TÊN IG / SĐT | `customers` (IG unique, SĐT không unique) |
| SẢN PHẨM, SỐ LƯỢNG | `order_items` (văn bản tự do; giá từng món có thể trống) |
| ĐÃ CỌC (CK) / KHÁCH CẦN TRẢ (COD) | `orders.deposit_amount` / `balance_amount`; **`total_amount` = CK + SHIP** tự tính |
| ĐỊA CHỈ, người nhận | `orders.recipient_name / recipient_phone / shipping_address` (ảnh chụp lúc đặt) |
| MVĐ, NGÀY NHẬP KHO TRUNG QUỐC | `shipments` (nhiều mã, 3 chặng) / `orders.warehouse_received_on` |
| TÌNH TRẠNG "Đã order hàng cho khách", "bỏ cọc" | `orders.status` |
| TỔNG TIỀN ĐÃ NHẬN ĐỦ; màu COD / CK / BACK LẠI CHO KHÁCH | `order_payments` (kind: deposit / balance / refund; method: bank_transfer / cod / grab / cash) |
| BẢNG CHI (CÁC MỤC, SỐ TIỀN, TIỀN SHIP) | `expenses` + `expense_categories` |
| Giá vốn của một đơn (bảng gốc không có) | các dòng `expenses` có `order_id` = đơn đó (mặc định khoản mục "Cọc hàng") |
| NGÀY RÚT CỌC | `fund_withdrawals` |
| CÒN TRONG QUỸ SẴN | **không lưu**, tính từ `orders` − `fund_withdrawals` (view `v_fund_by_period`) |
| TIỀN LỜI, bảng "TỔNG NĂM 2026" | view `v_monthly_pnl`, API `/api/reports/monthly` |
| KHÁCH VIP | tính từ tổng tiền các đơn (ngưỡng trong `settings`), có thể ghi đè thủ công |

## Giá vốn và lãi từng đơn

- **Nhập giá vốn:** ô "Giá vốn — tiền shop bỏ ra mua hàng" trong form thêm đơn (không bắt buộc). Có thể bổ sung sau bằng nút "Thêm giá vốn / chi phí" ở chi tiết đơn (vd cọc hàng đợt 2, ship nội địa TQ).
- **Cách lưu:** mỗi khoản là một dòng trong Bảng chi, gắn `order_id`. Nhờ vậy Bảng chi, lãi tháng, thuế vẫn là **một nguồn số liệu duy nhất**, không bị cộng hai lần.
- **Lãi đơn** = doanh thu đơn − giá vốn gắn đơn (tiền ship của khoản chi tính vào giá vốn). Doanh thu đơn hủy = 0 (khớp báo cáo tháng) nhưng tiền đã bỏ ra vẫn là chi phí. Đơn chưa có khoản chi nào gắn kèm thì **không có lãi** (không hiện lãi giả bằng doanh thu).
- **Đối chiếu:** doanh thu − giá vốn gắn đơn − chi phí chung chưa gắn đơn (QC, đóng gói, cọc hàng theo lô của bảng gốc…) = lợi nhuận kỳ. Bảng "Lãi theo từng đơn" ở tab Lợi nhuận có dòng đối chiếu này và khớp với bảng lợi nhuận theo tháng.
- **Phân quyền:** nhân viên ghi được giá vốn nhưng API không trả `profit_amount` / `margin_pct` cho nhân viên; chỉ chủ shop thấy lãi từng đơn.
- Không xóa được đơn đang có chi phí gắn kèm (xóa các khoản chi trước).

## Quy tắc quỹ (đã kiểm chứng trên tháng 8)

Quỹ của một tháng = **tổng giá trị đơn** (cả cọc lẫn COD) − **các lần rút**. Tháng 8: 41.250.000 − 36.660.000 = **4.590.000**,
và đúng bằng tổng phần COD chưa rút của 10 đơn. Mỗi lần rút có `kind`: `deposit` (rút tiền cọc) hoặc `balance` (rút phần COD khi đã thu).

## Quy tắc nghiệp vụ trong code

- Lợi nhuận kỳ = Σ `total_amount` đơn (trừ đơn hủy) − Σ (`amount` + `ship_fee`) chi phí; chia cho chủ shop theo `owners.share_bp` (phần lẻ về chủ đầu tiên để tổng luôn khớp).
- **Cọc tối thiểu 80%**: cấu hình `deposit_rule_mode` = `off` / `warn` (mặc định) / `block`. Bảng gốc có đơn cọc 70–72% nên mặc định chỉ **cảnh báo**.
- Trạng thái: `deposited → ordered → shipping → delivered`; `abandoned` (bỏ cọc) từ `deposited/ordered`; `cancelled` từ các bước trước khi giao. Chuyển sai trả `409`.
- Thêm vận đơn chặng VN khi đơn đang `ordered` → tự sang `shipping`. Sang `delivered` yêu cầu thu đủ tiền.
- Rút quỹ cho một đơn không vượt phần còn lại của đơn **và** không vượt số khách đã trả (kiểm ở service + trigger DB).
- Chỉ **chủ shop** xem quỹ, báo cáo, thuế, cài đặt, xóa, gộp khách, nhập dữ liệu. Nhân viên tạo/sửa đơn, khách, chi phí.
- Mọi thao tác ghi ghi vào `audit_log`; mỗi request ghi chạy trong 1 giao dịch.

## API

Mọi phản hồi API (`/api/*`): `{ "data": ..., "warnings"?: [...], "meta"?: {total,limit,offset} }`; lỗi: `{ "error": {code, message, details?} }`.

| Nhóm | Endpoint |
|---|---|
| Auth | `POST /api/auth/login {username (email hoặc SĐT), password}` · `POST /api/auth/logout` · `GET/PATCH /api/me` (tên, SĐT) · `POST /api/me/password/request` + `POST /api/me/password {current_password, code, new_password}` · `POST /api/me/email/request` + `/confirm {code, code_old}` |
| Đăng ký / quên mật khẩu | `POST /api/auth/register` · `/api/auth/forgot {identifier}` · `/api/auth/verify-code {identifier, code} → reset_token` · `/api/auth/reset {reset_token, new_password}` |
| Minh bạch (chủ) | `GET /api/audit?user_id=&group=&q=&from=&to=` · `GET /api/audit/verify` · `GET /api/changes` · `POST /api/changes/:id/approve\|reject\|cancel` (đổi cài đặt / tỷ lệ chia / rút quỹ vượt ngưỡng trả HTTP 202 + đề nghị chờ chủ kia duyệt) |
| Bàn giao (chủ) | `POST /api/handover {seat, to_user_id, old_account, new_name}` · `POST /api/me/email/recovery/request` + `/submit` (đều thành đề nghị chờ chủ kia duyệt, HTTP 202) |
| Tài khoản (chủ) | `GET /api/users` · `POST /api/users/:id/approve` · `PATCH /api/users/:id {active}` · `DELETE /api/users/:id` (chỉ tài khoản chờ duyệt) |
| Khách | `GET /api/customers?q=&vip=` · `POST` · `GET/PATCH /api/customers/:id` · `POST /api/customers/:id/merge {from_id}` (chủ) |
| Sản phẩm | `GET/POST /api/products` · `PATCH/DELETE /api/products/:id` (hỗ trợ ảnh nén WebP lưu tại `data/uploads/`) |
| Đơn | `GET /api/orders?q=&status=&period=&customer_id=` · `POST` · `GET/PATCH /api/orders/:id` · `DELETE` (chủ, chỉ đơn chưa phát sinh tiền) |
| | `POST /api/orders/:id/status {status}` · `/payments {kind,amount,method,paid_on}` · `/shipments {leg,carrier,tracking_no}` |
| Quỹ (chủ) | `GET /api/fund` · `GET /api/fund/pending` · `GET/POST /api/fund/withdrawals` · `DELETE /api/fund/withdrawals/:id` |
| Chi phí | `GET/POST /api/expenses?period=` · `PATCH/DELETE /api/expenses/:id` · `GET /api/expenses/breakdown?period=\|year=` · `GET/POST /api/expense-categories` |
| Báo cáo (chủ) | `GET /api/reports/dashboard?year=` · `/monthly?year=` · `/tax?year=&regime=household\|company&vat_rate=&pit_rate=&extra_deduction=` |
| Cài đặt (chủ) | `GET /api/settings` · `PUT /api/settings/:key {value}` · `PUT /api/owners {owners:[{id,name,share_bp}]}` |
| Nhập liệu (chủ) | `POST /api/import/month` (cùng định dạng `data/2026-08.json`) |
| Trợ lý AI (Gemini) | `GET /api/ai/status` · `POST /api/ai/parse-order` · `POST /api/ai/ask` · `POST /api/ai/draft-message` |

Ví dụ tạo đơn:

```json
POST /api/orders
{ "customer": { "full_name": "Nguyễn Minh Anh", "ig_handle": "minhanh.demo", "phone": "0901234567" }, "cost_amount": "980.000",
  "items": [{ "description": "Giày sneaker Light Grey size 38" }],
  "deposit_amount": "1.080.000", "balance_amount": 430000,
  "shipping_address": "123 Đường Mẫu, Quận 1, TP.HCM" }
```
Khách được tìm theo IG (không phân biệt hoa/thường), chưa có thì tự tạo. Tiền nhận số hoặc chuỗi `"1.080.000"`.

## Đăng nhập, đăng ký, quên mật khẩu

- **Đăng nhập** chỉ cho phép bằng **Email (Gmail)** hoặc **số điện thoại** (chặn tên đăng nhập thường). Có nút hiện/ẩn mật khẩu.
- **Đăng ký ngay:** ai cũng gửi được đăng ký, nhưng tài khoản mới là *nhân viên* ở trạng thái **chờ duyệt**; chủ shop vào tab **Tài khoản** bấm Duyệt thì mới đăng nhập được (hoặc Từ chối để xóa). Chủ shop cũng khóa / mở khóa được tài khoản ở đây.
- **Quên mật khẩu** (4 bước, đúng như thiết kế): nhập email → hệ thống gửi **mã 6 số** về email → nhập đúng mã → đặt mật khẩu mới. Mã hết hạn sau 10 phút, dùng 1 lần, sai 5 lần thì hủy; tối đa 3 mã/giờ và cách nhau 60 giây. Đổi xong, mọi thiết bị đang đăng nhập bị đăng xuất. Hệ thống trả lời giống nhau dù email có tồn tại hay không (không lộ ai đã đăng ký).
- Tài khoản cũ **chưa có email** thì chưa dùng được "Quên mật khẩu". Cách thêm: đăng nhập, bấm vào tên mình ở góc trên (hộp "Tài khoản của tôi") → **Thêm email**, hoặc quản trị chạy `npm run set-email -- tenban email@gmail.com`. Nút chìa khóa bên cạnh dùng để đổi mật khẩu.

### Chống chiếm tài khoản

Giả sử kẻ xấu cướp được phiên đăng nhập (máy dùng chung, quên đăng xuất) **hoặc đã biết mật khẩu**:

| Thao tác | Quy tắc |
|---|---|
| Đổi mật khẩu | 2 lớp: **mật khẩu hiện tại** + **mã 6 số gửi tới email của tài khoản**. Biết mật khẩu mà không vào được hộp thư thì không đổi được. Xong thì mọi thiết bị khác bị đăng xuất, email nhận thông báo. Tài khoản chưa có email phải thêm email trước |
| Đổi email | mật khẩu hiện tại + mã gửi tới **email cũ** (chính chủ cho phép) + mã gửi tới **email mới** (sở hữu địa chỉ). Thiếu một mã thì không đổi. Không sửa trực tiếp được, vì nếu được kẻ xấu sẽ đổi email của hắn rồi bấm "Quên mật khẩu" |
| Đổi số điện thoại | phải nhập lại mật khẩu hiện tại (SĐT cũng là tên đăng nhập) |
| Dò mật khẩu hiện tại | sai 5 lần / 15 phút → phiên đó **bị đăng xuất** và bị khóa các thao tác nhạy cảm |
| Mã 6 số (đổi mật khẩu, đổi email, quên mật khẩu) | chỉ lưu bản băm có salt; hết hạn 10 phút; dùng 1 lần; sai 5 lần thì hủy; gửi lại cách nhau 60 giây |
| Đặt lại mật khẩu (quên mật khẩu) | mọi thiết bị bị đăng xuất, email nhận thông báo |
| Trộm phiên bằng XSS | mọi chuỗi người dùng nhập đều được escape; **Content-Security-Policy** chặn chạy script lạ (chỉ cho script của chính trang, không cho script/handler nhúng) |

**Chính sách mật khẩu** (đăng ký, đổi, đặt lại, `create-user`, `reset-password` đều dùng chung): tối thiểu **8 ký tự**; chặn mật khẩu phổ biến (`12345678`, `matkhau123`, `password123`…), chuỗi lặp/liền nhau/chạy dọc bàn phím, và mật khẩu chứa tên đăng nhập hoặc email. Không bắt buộc ký tự đặc biệt: một cụm từ dài như `xanh-la-cay-2026` tốt hơn `P@ss1!`. Giao diện có thanh đo độ mạnh (chỉ gợi ý; máy chủ mới quyết định).

Những điều không thể tự bảo vệ bằng code:
- **Hộp thư email là gốc tin cậy.** Ai vào được Gmail thì lấy được các mã. Hãy bật xác minh 2 bước cho Gmail dùng với HIMO.
- Kẻ biết mật khẩu **vẫn đăng nhập và xem được dữ liệu** (chưa có xác thực 2 yếu tố cho lúc đăng nhập); các thao tác đổi mật khẩu/email/SĐT thì đã bị chặn như trên, và chủ nhận email cảnh báo ngay khi có người thử.
- Dùng HTTPS khi chạy thật.

Nếu tài khoản đã bị chiếm và chủ không vào được: quản trị máy chủ chạy `npm run list-users`, `npm run set-email -- <tên> <email đúng>` và `HIMO_PASSWORD='...' npm run reset-password -- <tên>` để lấy lại. Mọi lần đổi mật khẩu/email đều được ghi vào bảng `audit_log` (kèm thời điểm).

### Cấu hình gửi email (Gmail) để mã 6 số vào được hộp thư

Chưa cấu hình thì hệ thống ở **chế độ thử**: mã **không** gửi vào hộp thư mà chỉ hiện ở cửa sổ chạy server (server in dòng cảnh báo `⚠ Email: CHƯA cấu hình` khi khởi động, và trang "Quên mật khẩu" cũng báo như vậy).

Cách làm nhanh, chỉ cần một lệnh:

```powershell
npm run setup-mail
```

Lệnh hướng dẫn và hỏi 2 thứ:
1. **Gmail dùng để gửi mã** (vd `shop@gmail.com`; có thể dùng chính Gmail của bạn).
2. **Mật khẩu ứng dụng 16 ký tự** của Google. Đây không phải mật khẩu Gmail thường. Cách lấy: bật *Xác minh 2 bước* tại https://myaccount.google.com/security, rồi vào https://myaccount.google.com/apppasswords, đặt tên (vd HIMO) và bấm Tạo. Dán dãy ký tự vào (có dấu cách cũng được, màn hình chỉ hiện dấu `*`).

Lệnh gửi thử một email tới chính Gmail đó và **chỉ khi gửi thành công mới lưu** vào file `.env`. Sau đó **khởi động lại server** (`Ctrl + C`, rồi `npm start`): dòng `Email: đã cấu hình` sẽ hiện ra. Kiểm tra lại bất cứ lúc nào bằng `npm run test-mail -- ten@gmail.com`.

Nếu gửi thử thất bại, lệnh nói rõ nguyên nhân thường gặp: Gmail từ chối mật khẩu (sai mật khẩu ứng dụng / chưa bật Xác minh 2 bước), phần mềm diệt virus chặn kết nối bảo mật (Kaspersky, ESET, Avast…), mạng/tường lửa chặn cổng 465, hoặc mất Internet.

Cấu hình thủ công (tương đương `setup-mail`): sao chép `.env.example` thành `.env` (cùng thư mục với `package.json`) rồi điền. Cách viết giống nodemailer nên dán khối cấu hình từ dự án khác vào cũng chạy:

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=shop@gmail.com
SMTP_PASS=abcd efgh ijkl mnop
SMTP_FROM=HIMO <shop@gmail.com>
```

- `SMTP_SECURE`: `true` = TLS ngay khi kết nối (cổng 465, dùng với Gmail); `false` = STARTTLS (cổng 587). Bỏ trống thì tự đoán theo cổng. Cổng 465 luôn là TLS.
- `SMTP_FROM` (hoặc `MAIL_FROM`) là tên hiển thị người gửi; bỏ trống thì dùng `HIMO <SMTP_USER>`.
- `SMTP_PASS` là **mật khẩu ứng dụng** của Google, bỏ trống thì không gửi được (server khi khởi động nói rõ đang thiếu gì).
- Với STARTTLS, hệ thống từ chối gửi mật khẩu nếu máy chủ thư không hỗ trợ mã hóa.

Email gửi bằng `src/mailer.js` tự viết, không cần cài thư viện. Khi gửi lỗi, server in nguyên nhân kèm lời khuyên; người dùng vẫn nhận câu trả lời chung "nếu email đã đăng ký, mã đã được gửi" (để không lộ email nào có trong hệ thống).

### Mã hóa và băm mật khẩu

| Thứ cần bảo vệ | Cách bảo vệ |
|---|---|
| Mật khẩu đăng nhập của người dùng | **Băm một chiều** bằng scrypt (N=65536, r=8, p=1, ~64 MB RAM mỗi lần, salt ngẫu nhiên riêng từng tài khoản). Băm khác mã hóa: không ai, kể cả quản trị, xem lại được mật khẩu gốc, chỉ kiểm tra được "đúng/sai". Hash cũ (mức thấp hơn) vẫn đăng nhập được và **tự nâng cấp** ở lần đăng nhập kế tiếp. Tham số băm vô lý (dữ liệu bị sửa) bị từ chối, không làm treo máy |
| Mật khẩu ứng dụng Gmail (`SMTP_PASS` trong `.env`) | **Mã hóa AES-256-GCM** (có xác thực, IV ngẫu nhiên). Khóa nằm ở file riêng **ngoài thư mục dự án** (mặc định `%USERPROFILE%\.himo\secret.key`), nên nén/chia sẻ/đẩy nhầm thư mục dự án hoặc file `.env` cũng không lộ mật khẩu thật. `npm run setup-mail` đã tự lưu dạng mã hóa; với `.env` cũ chạy `npm run encrypt-env` |
| Phiên đăng nhập, mã 6 số | chỉ lưu bản băm SHA-256 (có salt với mã 6 số) |
| Truyền mật khẩu qua mạng | mặc định server chỉ nhận kết nối từ chính máy này (`127.0.0.1`). Cho cả mạng/Internet truy cập thì **bắt buộc đặt sau HTTPS** (Caddy/Nginx) |
| Toàn bộ database (`data/himo.db`) | **không** mã hóa (chứa tên, SĐT, địa chỉ khách). Hãy bật **BitLocker / Mã hóa thiết bị** của Windows để bảo vệ khi mất máy |

Xem tình trạng thật của máy bạn bằng một lệnh (không in ra mật khẩu hay mã băm):

```powershell
npm run security-check
```

Giới hạn cần biết: ai vào được tài khoản Windows của bạn và đọc được **cả** file khóa lẫn `.env` thì vẫn giải mã được `SMTP_PASS`, vì máy chủ phải tự dùng được mật khẩu để gửi thư. Lớp mã hóa này chống trường hợp `.env` bị lộ riêng lẻ, không phải két sắt. Đừng sao lưu file khóa chung nơi với `.env`; đổi máy thì chạy lại `npm run setup-mail`. Khóa mất hoặc sai thì server báo rõ "Không đọc được SMTP_PASS đã mã hóa" và vẫn chạy (mã hiện ở cửa sổ server).

### Minh bạch giữa hai chủ shop (ngang quyền, cùng thấy như nhau)

Hai chủ có quyền **y hệt nhau**: cùng thấy mọi số liệu, cùng thấy một nhật ký, và không ai làm được việc quan trọng mà người kia không biết hoặc không đồng ý. Xem tất cả ở tab **Minh bạch** (chỉ hai chủ thấy; nhân viên không thấy).

| Cơ chế | Cách hoạt động |
|---|---|
| **Nhật ký chung bất biến** | Mọi thao tác ghi đều vào nhật ký: ai, lúc nào, làm gì, **giá trị cũ → mới**, và khi xóa thì lưu **nguyên nội dung đã xóa** (số tiền, đơn, ghi chú). Chỉ thêm, **không sửa/xóa được** (khóa ở tầng database) và mỗi dòng **nối băm** với dòng trước (như chuỗi khối). Ai sửa hay xóa giữa chừng đều bị phát hiện: tab Minh bạch có banner toàn vẹn, hoặc chạy `npm run verify-audit` |
| **Email chéo** | Việc nhạy cảm của người này **báo ngay cho người kia** (và ngược lại, cùng một nội dung): rút quỹ, xóa/sửa khoản chi hay đơn, hủy đơn, hoàn tiền khách, đổi cài đặt, quản lý tài khoản, đổi mật khẩu/email của chủ, nhập dữ liệu. Việc của nhân viên thì cả hai chủ cùng nhận. Mỗi email kèm **mã neo** của nhật ký: giữ lại email để đối chiếu nếu sau này ngờ nhật ký bị viết lại |
| **Ngang quyền** | Không chủ nào khóa được tài khoản chủ kia (mỗi người tự quản mình) |
| **Cần cả hai đồng ý** | **Đổi tỷ lệ chia lợi nhuận** và **đổi cài đặt chung**: một người gửi đề nghị, người kia duyệt thì mới áp dụng. Không ai tự duyệt đề nghị của mình. Đề nghị hết hạn sau 7 ngày, người gửi rút lại được, người kia từ chối được kèm lý do |
| **Rút quỹ cần duyệt (tùy chọn)** | Hai chủ thỏa thuận trong tab Minh bạch: *tắt* (mặc định) / *chỉ lần rút lớn hơn một mức* / *mọi lần rút*. Lần rút vượt mức thành đề nghị; chủ kia duyệt xong tiền mới được rút, và mọi ràng buộc được **kiểm tra lại lúc duyệt**. Chính việc bật tính năng này cũng cần cả hai đồng ý |
| **Thao tác trên máy chủ** | Lệnh dòng lệnh `create-user`, `reset-password`, `set-email` cũng ghi vào nhật ký chung và email cho các chủ, nên người có quyền trên máy chủ cũng không đổi mật khẩu của ai trong im lặng |

**Bật cơ chế này:** cần **hai tài khoản chủ shop** đang hoạt động (mỗi người một tài khoản, gắn với chủ số 1 và số 2): `npm run create-user -- <tên> owner 1 <email>` và `... owner 2 <email>`. Khi mới có **một** chủ thì mọi thứ áp dụng ngay (không có ai để duyệt); ngay khi có chủ thứ hai, quy tắc duyệt và thông báo chéo bắt đầu. Hai chủ nên điền email thật (và bật xác minh 2 bước cho Gmail), vì email là nơi nhận thông báo và mã neo.

Giới hạn trung thực của chuỗi băm: nó phát hiện sửa/xóa **giữa chừng**. Nếu ai có quyền vào file database viết lại **toàn bộ** nhật ký (hoặc cắt bớt các dòng cuối), chuỗi tự nó không phát hiện được. Đó là lý do mỗi email thông báo mang **mã neo** gửi tới hộp thư của chính hai chủ: `npm run verify-audit <mã-neo>` đối chiếu mã trong email với database; mã không còn nằm trong nhật ký nghĩa là nhật ký đã bị viết lại. Việc mất máy/đánh cắp file database thì dùng BitLocker như đã nói ở trên.

### Bàn giao: đổi Gmail / đổi người quản lý (khi đã public)

"Gmail admin" có thể là bốn thứ khác nhau; mỗi thứ có đường riêng, và **cả hai chủ luôn được báo + mọi bước ghi vào nhật ký**:

| Tình huống | Cách làm trên giao diện | Ai phải đồng ý |
|---|---|---|
| **Chủ đổi Gmail của chính mình** (vẫn vào được Gmail cũ) | Bấm tên mình → **Đổi email** → nhập mật khẩu → nhập mã gửi tới Gmail **cũ** và mã gửi tới Gmail **mới** | Không cần ai duyệt (đã chứng minh cả hai hộp thư); chủ kia nhận thông báo |
| **Chủ mất quyền vào Gmail cũ** | Bấm tên mình → **Đổi email** → **"Mất quyền vào email cũ?"** → nhập Gmail mới + mật khẩu → nhập mã gửi tới Gmail mới → gửi đề nghị | **Chủ còn lại duyệt** (tab Minh bạch; họ nên gọi điện hỏi trực tiếp trước khi bấm Duyệt). Mọi thiết bị của người đó bị đăng xuất, Gmail cũ nhận email báo |
| **Người mới thay một chủ** (chủ cũ rút, người mới vào) | (1) Người mới bấm **Đăng ký ngay** bằng Gmail của họ → (2) một chủ duyệt ở tab **Tài khoản** → (3) một chủ bấm **Bàn giao ghế chủ** ở dòng người đó: chọn ghế được thay, tài khoản cũ *khóa* hay *giữ làm nhân viên*, tên hiển thị | **Chủ còn lại duyệt** (tab Minh bạch). Người rời ghế bị đăng xuất; người nhận ghế đăng nhập lại là thấy đủ quyền chủ. **Tỷ lệ chia lợi nhuận của ghế giữ nguyên**; muốn đổi tỷ lệ thì gửi đề nghị riêng. Nhật ký cũ giữ nguyên tên người cũ (lịch sử không bị viết lại) |
| **Đổi Gmail dùng để GỬI thư** của hệ thống | Trên máy chủ: `npm run setup-mail` (Gmail mới + mật khẩu ứng dụng mới) → khởi động lại → `npm run test-mail -- ten@gmail.com`. Rồi **thu hồi mật khẩu ứng dụng cũ** ở https://myaccount.google.com/apppasswords | Người quản trị máy chủ (việc trên máy chủ cũng được ghi nhật ký) |

Nên dùng **một Gmail riêng của shop** để gửi thư, không dùng Gmail cá nhân của một chủ: ai nắm tài khoản đó gửi được thư thay cho cả hệ thống, nên khi bàn giao chỉ cần đổi mật khẩu/thu hồi mật khẩu ứng dụng chứ không phải làm lại gì.

Trường hợp chỉ còn **một** chủ đang hoạt động (không còn ai để duyệt): bàn giao ghế áp dụng ngay (vẫn ghi nhật ký); còn mất Gmail thì người quản trị máy chủ chạy `npm run set-email -- <tên> <email>` (có ghi nhật ký và báo cho các chủ). Hai chủ **không ai** khóa được tài khoản người kia; nếu một bên không hợp tác, việc cưỡng chế phải nhờ người quản trị máy chủ (và nằm ngoài những gì phần mềm tự quyết được).

**Danh sách việc khi bàn giao trọn bộ** (đổi người quản lý máy chủ hoặc chủ): sao lưu `data/himo.db` + `.env` + file khóa (xem phần dưới); đổi mật khẩu tài khoản máy chủ/hosting và tên miền; đổi/thu hồi mật khẩu ứng dụng Gmail; chạy `npm run security-check` và `npm run verify-audit` rồi lưu lại "mã neo" mới nhất; cả hai chủ xác nhận bằng email thông báo.

### Đưa lên mạng (public)

1. **Chạy sau một reverse proxy HTTPS**, đừng mở cổng 3000 ra Internet. Ví dụ Caddy (tự lấy chứng chỉ HTTPS), file `Caddyfile`:
   ```
   shop.ten-mien-cua-ban.com {
       reverse_proxy 127.0.0.1:3000
   }
   ```
2. Trong `.env` của HIMO đặt **`TRUST_PROXY=1`** để hệ thống lấy **IP thật** của người dùng từ proxy. Không đặt thì mọi người đều hiện là `127.0.0.1`: hạn mức theo IP (đăng ký, quên mật khẩu) bị dùng chung cho cả thế giới và IP trong email cảnh báo vô nghĩa. Chỉ bật khi thật sự có đúng **một** proxy phía trước. Khi đó server cũng gửi `Strict-Transport-Security` cho kết nối HTTPS.
3. Giữ `HOST=127.0.0.1` (mặc định), tường lửa chỉ mở cổng 80/443. Chạy nền bằng `pm2` hoặc `systemd` để tự khởi động lại.
4. **Sao lưu định kỳ** bằng lệnh sao lưu nhất quán (an toàn khi server đang chạy), rồi chép file ra nơi khác: `VACUUM INTO 'đường-dẫn.db'` (có sẵn mẫu trong hướng dẫn trước). Giữ file `.env` (đã mã hóa) và khóa **ở hai nơi khác nhau**.
5. Trên máy chủ Linux khóa giải mã nằm ở `~/.himo/secret.key`; có thể đưa khóa qua biến môi trường `HIMO_MASTER_KEY` (32 byte, mã hóa base64) thay vì file.
6. Bật xác minh 2 bước cho **mọi** Gmail liên quan (hai chủ và Gmail gửi thư), vì email là gốc tin cậy của các mã xác nhận.

## Giao diện web

| Tab | Ai dùng | Nội dung |
|---|---|---|
| Tổng quan, Quỹ & rút cọc, Lợi nhuận, Thuế, Tài khoản, Minh bạch | chỉ chủ shop | số liệu từ `/api/reports/*` và `/api/fund*` |
| Đơn hàng | cả hai | tạo đơn, đánh dấu đã order / đang giao / đã giao, thêm vận đơn, ghi nhận thu COD / hoàn tiền, xem chi tiết; chủ shop thêm nút rút quỹ |
| Khách hàng | cả hai | tìm không dấu, lọc "lâu không quay lại", sắp xếp; chủ shop sửa và gộp khách |
| Sản phẩm, Bảng chi | cả hai | thêm sản phẩm, thêm chi phí; chủ shop thêm khoản mục và xóa chi phí |

Đăng nhập lưu token trong trình duyệt (30 ngày); nhân viên không thấy và cũng không gọi được các tab của chủ (API trả 403).
Mọi chuỗi người dùng nhập đều được escape trước khi hiển thị.

## Đối chiếu với bản demo HTML

| Bản demo | Backend |
|---|---|
| "Chưa đủ tiền" | `is_fully_paid = false` |
| "Chờ rút cọc" | `todo` chứa `withdraw_fund` |
| "Chờ tạo vận đơn" | `todo` chứa `create_shipment` (`ordered` và chưa có vận đơn) |
| "Đã gửi" | `status` = `shipping` / `delivered` |
| Giá vốn nhập tay trên từng đơn | **có, nhưng lưu khác**: giá vốn nhập ở form đơn (hoặc thêm sau ở chi tiết đơn) là một khoản chi trong Bảng chi **gắn với đơn** (`expenses.order_id`), không phải cột riêng — nên không bao giờ tính trùng vào lãi tháng. Đơn nhập từ bảng gốc chưa gắn giá vốn thì hiện "Chưa nhập giá vốn" |
| Rút = đúng số cọc, không nhập tay | rút nhiều lần được (cọc + COD), có kiểm tra trần |
| Khách định danh bằng SĐT | định danh bằng IG; SĐT có thể trống |
| Cọc < 80% bị chặn cứng | theo cài đặt `deposit_rule_mode` (mặc định chỉ cảnh báo); giao diện báo màu đỏ và hiện cảnh báo của server |
| Lợi nhuận theo ngày/tuần/tháng/năm | chỉ **tháng/năm** theo kỳ kế toán (bảng chi thì có cả ngày/tuần theo ngày chi) |
| Bảng "Chi tiết lợi nhuận từng đơn" | bỏ (xem dòng giá vốn ở trên) |
| Sản phẩm có Size/Màu | size/màu nhập khi tạo đơn, ghép vào mô tả sản phẩm của đơn |
| Chia lợi nhuận cố định 50/50 | theo `owners.share_bp` |
| Thuế: ngành nghề + chi phí trừ thêm tính trên trình duyệt | tính ở server: `/api/reports/tax?...&vat_rate=&pit_rate=&extra_deduction=` |

## Điểm bất thường trong bảng gốc (đã xử lý khi nhập)

- Ngày gõ nhầm: `26/08/2028` (chi T8), `25/01/2025` (đơn T1), `07/02/2026` trong tờ tháng 3, `12/312026`. Importer nhận ngày đã sửa; cột `period` giữ đúng tờ tháng.
- Có khoản chi ngày 02–03/07 nằm ở **tờ tháng 6** → vì vậy `period` tách khỏi ngày.
- SĐT thiếu số 0 đầu (vd `901234567`) → tự thêm `0`. Nhiều đơn không có SĐT/địa chỉ.
- Cùng một khách dùng nhiều tài khoản IG → có API gộp khách.
- Đơn gửi hộ người khác dưới cùng một IG (ghi "ship") → lưu ở `recipient_name`.
- Sheet "KHÁCH VIP" nhập tay, thiếu tổng → hệ thống tự tính từ đơn.
- Bảng chi không ghi chi phí thuộc đơn nào → với dữ liệu nhập từ bảng gốc `expenses.order_id` để trống; từ nay các đơn tạo mới có thể gắn giá vốn (xem mục "Giá vốn và lãi từng đơn").

## Triển khai & bảo mật

- Chạy sau reverse proxy HTTPS (Caddy/Nginx). Vì web và API cùng một server nên không cần `CORS_ORIGIN` (chỉ đặt khi đặt giao diện ở domain khác).
- Mật khẩu băm scrypt; token phiên chỉ lưu dạng sha256; đăng nhập sai quá 8 lần/1 phút bị khóa tạm. Mã quên mật khẩu chỉ lưu bản băm có salt.
- Database nâng cấp tự động (hiện tại schema v7: email/SĐT, OTP, audit hash chain, đồng duyệt chủ shop, ảnh sản phẩm WebP): chạy bản mới trên `data/himo.db` cũ vẫn giữ nguyên dữ liệu. Nên sao lưu file DB trước khi nâng cấp.
- Khi chạy thật nên dùng HTTPS (Caddy/Nginx), vì mật khẩu và mã đi qua mạng.
- Sao lưu: copy `data/himo.db` (bật WAL nên dùng `sqlite3 himo.db ".backup out.db"` khi server đang chạy).
- Thuế: logic lấy từ bản demo, **cần kế toán xác nhận** trước khi dùng thật.
- Bản đồ sang PostgreSQL: `INTEGER PRIMARY KEY` → `BIGINT GENERATED ALWAYS AS IDENTITY`, cột ngày → `DATE`, `COLLATE NOCASE` → `citext`, `strftime` → `now()`, trigger viết lại bằng PL/pgSQL; phần `services.js` giữ nguyên logic, chỉ đổi lớp `db.js`.
