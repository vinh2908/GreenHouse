# GreenHouse

**GreenHouse** là nền tảng kết nối khách hàng có nhu cầu dịch vụ gia đình (giúp việc theo giờ, vệ sinh, chăm sóc nhà cửa và các dịch vụ bảo trì) với cộng tác viên/thợ thực hiện, bao gồm ứng dụng di động & PWA cho khách hàng/thợ (`apps/mobile`), cổng quản trị vận hành (`apps/admin`) và hệ thống máy chủ API thời gian thực (`apps/api`).

> **Lưu ý phạm vi đồ án:** Các luồng thanh toán, nạp/rút ví và mã xác thực OTP trong dự án đang vận hành ở chế độ giả lập phục vụ bảo vệ đồ án; tích hợp cổng thanh toán ngân hàng thật và dịch vụ SMS OTP thương mại nằm ngoài phạm vi hệ thống hiện tại. Dữ liệu seed phục vụ demo/kiểm thử tải (`demo-seed-2026-12`) chỉ là dữ liệu mô phỏng, không đại diện cho người dùng thật ngoài thực tế.

---

## Luồng đặt đơn hiện tại (R44)

1. **Khách hàng tạo đơn & chọn hạng thợ:** Khách chọn dịch vụ, thời gian, địa chỉ (GPS/Goong Maps) và chọn hạng thợ mong muốn trước khi đăng:
   - **Thường (`standard`, ×1,00):** mọi thợ đủ điều kiện đều thấy đơn.
   - **Plus (`plus`, ×1,15):** chỉ thợ từ 60 điểm trở lên thấy đơn.
   - **Premium (`premium`, ×1,30):** chỉ thợ từ 80 điểm trở lên thấy đơn.
2. **Thợ đăng ký nhận việc:** Chỉ thợ đang online, đã duyệt eKYC, đúng dịch vụ, trong bán kính và đạt hạng yêu cầu mới thấy đơn và bấm **"Nhận việc"** để đăng ký vào hàng đợi của đơn.
3. **Ghép đơn tự động theo đợt 30 giây (Hungarian Batch Matching):** Scheduler chạy mỗi 30 giây trên `apps/api`, thu thập các đơn `OPEN` có thợ đăng ký và giải bài toán gán tối ưu toàn cục (mỗi đơn tối đa 1 thợ, mỗi thợ tối đa 1 đơn theo hàm chi phí khoảng cách, đánh giá, kinh nghiệm và phạt hủy). Khi ghép thành công, đơn chuyển sang `CONFIRMED` và chốt giá: `giá gốc × hệ số hạng khách chọn + phụ thu km`.
4. **Thực hiện & nghiệm thu thanh toán:** Thợ di chuyển, bắt đầu làm, chụp ảnh hoàn thành bắt buộc và khách hàng xác nhận nghiệm thu — hệ thống ghi nhận giao dịch thanh toán (ví hoặc tiền mặt/khấu trừ phí nền tảng 15%) và cập nhật thu nhập/điểm uy tín cho thợ.
5. **SOS Backup:** Khi thợ gặp sự cố không thể tiếp tục đơn, xem đặc tả chi tiết tại [docs/sos-backup.md](docs/sos-backup.md).

---

## Kiến trúc & Công nghệ

- **Monorepo:** `pnpm` workspace (`pnpm@10.29.3`) + `turbo`
- **Backend (`apps/api`):** NestJS 11, TypeScript, MongoDB (Mongoose), Redis (`ioredis`), Socket.IO, `@nestjs/schedule`
- **Mobile & Customer Web (`apps/mobile`):** React Native / Expo (xuất bản Android APK và PWA web)
- **Admin Portal (`apps/admin`):** Next.js App Router (quản trị người dùng, duyệt eKYC, giám sát đơn/SOS, báo cáo & xuất Excel/Google Sheets)
- **Shared Packages:**
  - `packages/constants`: hằng số dùng chung
  - `packages/types`: định nghĩa kiểu TypeScript dùng chung
  - `packages/utils`: hàm tiện ích dùng chung

```text
GREENHOUSE/
├── apps/
│   ├── api/          # NestJS Backend API & Scheduler ghép đơn / SOS Backup
│   ├── mobile/       # Ứng dụng khách hàng & thợ (Expo React Native + Web)
│   └── admin/        # Cổng quản trị Next.js
├── packages/
│   ├── constants/
│   ├── types/
│   └── utils/
├── docs/             # Tài liệu kỹ thuật (bao gồm sos-backup.md)
└── scripts/          # Công cụ khởi chạy dev & kiểm tra vận hành
```

---

## Môi trường triển khai (Live)

- **Customer Web:** https://greenhouse-customer.vercel.app
- **Admin Portal:** https://greenhouse-admin-portal.vercel.app
- **Backend API:** https://greenhouse-api-chb9.onrender.com/api/v1

---

## Hướng dẫn chạy Local

### Yêu cầu môi trường

- Node.js `>= 20.0.0`
- `pnpm >= 9.0.0` (khuyến nghị `pnpm@10.29.3`)
- MongoDB & Redis (có thể khởi chạy nhanh qua Docker với `pnpm docker:up`)

### Cài đặt & Cấu hình

```bash
pnpm install
```

Sao chép file `.env.example` thành `.env` ở các thư mục ứng dụng tương ứng (`apps/api/.env`, `apps/admin/.env`, `apps/mobile/.env`) và điền các biến môi trường cần thiết của bạn.

### Chạy từng phần

- **Chạy toàn bộ stack (hoặc qua Turborepo):**
  ```bash
  pnpm dev
  ```
- **Backend API (`@homemate/api`):**
  ```bash
  pnpm dev:api
  ```
- **Admin Portal (`@homemate/admin`, cổng 3001):**
  ```bash
  pnpm dev:admin
  ```
- **Mobile / Expo Web (`@homemate/mobile`):**
  ```bash
  pnpm dev:mobile
  ```

### Build & Kiểm thử

```bash
# Build toàn bộ workspace hoặc từng app
pnpm build:api
pnpm build:admin
pnpm build:mobile:web

# Unit test & E2E cho API
pnpm --filter @homemate/api test
pnpm --filter @homemate/api test:e2e
```
