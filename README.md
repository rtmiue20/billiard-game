# Billiard 8-Ball Pool — Online & ELO

Game bida 8 bi trên web (Vite + TypeScript + HTML5 Canvas + WebSocket Multiplayer).

## Tính năng chính
- **3 chế độ chơi**: 2 Người (Offline), Đấu Máy AI (Dễ / Vừa / Khó), Đấu Online PvP (Ghép trận nhanh, phòng riêng 4 ký tự, tính điểm ELO, chat nhanh, đồng hồ lượt 30s).
- **Bộ 3 cây cơ & vật lý thực tế**: Cơ Đánh, Cơ Phá, Cơ Nhảy (3D quỹ đạo parabol qua bi chắn), áp phê Cule/Trô/Trái/Phải và độ bạt/trừ phê theo từng loại cơ.
- **5 mẫu bàn thi đấu**: Diamond (`4.0"`), Rasson (`4.15"`), APlus (`4.4"`), Brunswick (`4.55"`), Alexx (`4.8"`) với kích cỡ lỗ, má cắt, độ nảy băng và tốc độ nỉ khác nhau.
- **Thanh trượt chỉnh góc mịn**, cửa hàng Gậy & Màu nỉ (Xu thưởng), bảng xếp hạng ELO có lọc & sắp xếp.

## Chạy local
```bash
npm install
npm run dev      # Dev server + WebSocket tại http://localhost:5173
npm run build    # Kiểm tra TypeScript & build dist/
npm start        # Chạy production server từ dist/ + WebSocket /ws
npm test         # Chạy bộ test Vitest (26 bài test)
```

## Deploy miễn phí lên Render.com (Full-stack + WebSocket)
1. Tạo 1 repository trống trên [GitHub](https://github.com/new) và push project này lên nhánh `main`:
   ```bash
   git remote add origin https://github.com/<USER>/<REPO>.git
   git push -u origin main
   ```
2. Mở [Render Blueprints](https://dashboard.render.com/blueprints) → chọn **New Blueprint Instance** → chọn repo GitHub vừa push.
3. Render sẽ tự đọc `render.yaml` (`plan: free`, `region: singapore`, `healthCheckPath: /api/health`) → bấm **Apply** để hoàn tất deploy.
