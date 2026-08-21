<div align="center">

# VoxAI Recognizer

**Xếp khối bằng vật lý thật · AI đọc ra bạn đang xây gì · Tự điền chỗ trống · Xuất thành nền động cho mọi trang web**

[Chơi thử](#-chạy-dự-án) · [Vật lý](#-vật-lý-trong-game) · [AI](#-ai-nhận-diện-hoạt-động-thế-nào) · [Nhúng nền](#-xuất-link-làm-nền-cho-trang-bất-kỳ) · [Kiến trúc](#-kiến-trúc-mã-nguồn)

</div>

---

## Dự án này là gì

Một **game xây dựng khối hộp 3D** chạy hoàn toàn trong trình duyệt, gồm ba phần khoá vào nhau:

1. **Sân chơi vật lý.** Mỗi khối có khối lượng riêng, sức chịu nén, ma sát, độ đàn hồi và góc nghỉ riêng. Công trình của bạn được phân tích kết cấu thật: đường truyền tải trọng, trọng tâm, đa giác chân đế. Xây sai thì nó **sập thật**, và sập theo đúng lý do vật lý mà bạn phạm phải.
2. **Bộ nhận diện hình.** Bạn xếp khối, AI đọc ra bạn đang xây cái gì (nhà, tháp, tên lửa, lâu đài, con thuyền…), kèm bảng xếp hạng độ khớp và **giải thích vì sao** nó đoán vậy.
3. **Tự điền chỗ trống.** Từ hình đã nhận diện, AI biết công trình còn thiếu khối nào và điền nốt. Kể cả khi không khớp mẫu nào, nó vẫn tự bịt khoang rỗng, vá khe hở, đối xứng hoá và dựng trụ đỡ cho phần lơ lửng.

Xong xuôi, bạn bấm một nút để lấy **đường link nền động** — dán vào bất cứ trang web nào để công trình của bạn trở thành background 3D chuyển động.

> **Không cần máy chủ.** Toàn bộ công trình được nén vào chính đường link. Một lâu đài ~700 khối gói gọn trong vài trăm ký tự.

---

## 🚀 Chạy dự án

```bash
git clone https://github.com/VoxelConstruct/-VoxAI-Recognizer.git
cd -VoxAI-Recognizer
npm install
npm run dev          # mở http://localhost:5173
```

| Lệnh | Việc |
| --- | --- |
| `npm run dev` | Chạy bản phát triển, tự nạp lại khi sửa mã |
| `npm run build` | Đóng gói tĩnh vào `dist/` |
| `npm run preview` | Xem thử bản đã đóng gói |
| `npm test` | 29 kiểm thử cho vật lý, AI, tự điền và codec |

**Triển khai:** `dist/` là thư mục tĩnh thuần, thả lên GitHub Pages / Netlify / Vercel / bất kỳ hosting nào đều chạy. Repo đã kèm sẵn workflow tự deploy lên GitHub Pages mỗi khi push vào `main` (bật ở *Settings → Pages → Source: GitHub Actions*).

### Điều khiển

| Thao tác | Tác dụng |
| --- | --- |
| **Chuột trái** | Dùng công cụ đang chọn (giữ và kéo để vẽ liên tục) |
| **Chuột phải kéo** | Xoay góc nhìn |
| **Chuột giữa kéo** | Dịch chuyển góc nhìn |
| **Lăn chuột** | Phóng to / thu nhỏ |
| **Chạm (điện thoại)** | Chạm nhanh để đặt khối, kéo để xoay |

| Phím | Tác dụng |
| --- | --- |
| `B` `E` `P` `I` `C` `A` | Đặt khối · Xoá · Đổi chất · Hút mẫu · Dựng cột · Tô vùng |
| `1`–`9` | Chọn nhanh vật liệu |
| `Space` | Bật/tắt mô phỏng vật lý |
| `R` | Chạy nhận diện |
| `H` | Bật/tắt bản đồ ứng suất |
| `G` | Ẩn/hiện lưới nền |
| `F` | Canh khung camera vào công trình |
| `Ctrl+Z` / `Ctrl+Shift+Z` | Hoàn tác / Làm lại |
| `Ctrl+S` | Lưu vào trình duyệt |

---

## 🧱 Vật lý trong game

Đây không phải hiệu ứng trang trí. Bốn cơ chế phá huỷ **độc lập** cùng chạy trên công trình, mỗi cơ chế đều có thể làm nó sập vì một lý do khác nhau.

### 1. Chống đỡ — khối lơ lửng thì rơi
Một phép loang từ mặt đất tìm mọi khối có chuỗi tiếp xúc liên tục xuống `y = 0`. Khối nào không nằm trong chuỗi đó là đang lơ lửng giữa không trung, và nó rơi.

### 2. Đường truyền tải trọng — vì sao vòm đứng được
Trọng lượng được đẩy từ tầng trên xuống dưới. Khối nằm ngay bên dưới nhận phần lớn tải; các tiếp xúc chéo nhận mỗi bên một phần tư — **nhưng chỉ khi khối thật sự tựa vào chúng**: hoặc bên dưới trống hoàn toàn (viên khoá đỉnh vòm), hoặc cột bên cạnh để hở (khối đua ra). Nằm giữa một bức tường đặc thì không điều kiện nào đúng, nên tải không bị đếm hai lần.

Kết quả: xây một **cổng vòm** đúng kỹ thuật thì viên khoá đỉnh đứng vững dù bên dưới nó là khoảng không, vì lực đã đi vòng theo đường cong xuống hai chân vòm. Đây là hành vi được kiểm chứng bằng test, không phải nói suông.

### 3. Nén vỡ — vật liệu có giới hạn
Khi tải tích luỹ vượt `strength` của vật liệu, khối đó vỡ. Các con số được cân theo tỉ lệ *"khoảng bao nhiêu khối cùng loại có thể đứng trên tôi"*, nên bảng vật liệu đọc ra là hiểu ngay.

### 4. Lật đổ — trọng tâm và chân đế
Mỗi cụm khối liên thông được tính **đa giác chân đế** (bao lồi của phần tiếp đất). Nếu trọng tâm chiếu xuống rơi ra ngoài đa giác đó, không còn gì cân lại mô-men lật, và cả cụm đổ nhào — văng ra theo đúng hướng nó nghiêng.

Bật **bản đồ ứng suất** (`H`) để thấy trực tiếp: khối chuyển từ xanh sang đỏ theo mức tải, quả cầu vàng là trọng tâm, đường đứt nét là dây dọi, viền xanh lá dưới đất là đa giác chân đế. Trọng tâm ra ngoài viền → mọi thứ chuyển đỏ.

### Bảng vật liệu

| Vật liệu | Khối lượng riêng | Sức chịu tải | Nét riêng |
| --- | ---: | ---: | --- |
| Gỗ | 620 kg/m³ | 36.000 kg | Cân bằng, dễ dùng |
| Đá | 2.600 kg/m³ | 120.000 kg | Nặng và rất khoẻ |
| Kim loại | 7.850 kg/m³ | 700.000 kg | Gần như không thể nén vỡ, nhưng đè nát thứ bên dưới |
| Kính | 2.500 kg/m³ | 24.000 kg | Giòn — rơi mạnh là **vỡ tan**, không xếp chồng |
| Băng | 917 kg/m³ | 13.000 kg | Ma sát 0,05 — khối **trượt tuột** khỏi mặt dốc |
| Cát | 1.600 kg/m³ | 7.500 kg | Không giữ được vách đứng, **tự sụt** về góc nghỉ 1:1 |
| Xốp | 90 kg/m³ | 2.600 kg | Siêu nhẹ, nảy tưng, sập sớm |
| Neon | 400 kg/m³ | 20.000 kg | Phát sáng, hợp làm điểm nhấn cho nền |
| Neo cố định | — | ∞ | Bất động tuyệt đối — dùng làm điểm treo cho kết cấu bất khả thi |

Hai thanh trượt trong bảng **Mô phỏng** đổi luật chơi: kéo trọng lực về 1,62 m/s² để xây trên Mặt Trăng, hoặc tăng **độ khắt khe kết cấu** lên 3× cho chế độ kỹ sư khó tính.

---

## 🧠 AI nhận diện hoạt động thế nào

Bài toán: cùng một "ngôi nhà" có thể được xây to gấp đôi, xoay 90°, lệch sang góc khác của bản đồ, và thiếu một phần ba số khối. Toạ độ thô hoàn toàn vô dụng.

**Tầng 1 — Phân loại (nhanh).** Công trình được chuẩn hoá về lưới **14³** lấp đầy hộp bao của nó, rồi rút ra:
- **ba bóng chiếu trực giao** (trước / cạnh / trên), mỗi điểm ảnh là tỉ lệ chiều sâu đặc — không phải ảnh nhị phân, nên vẫn giữ thông tin dày mỏng;
- **biểu đồ diện tích theo chiều cao** — phân biệt tháp nhọn với tháp phình;
- **chín đại lượng tổng thể**: tỉ lệ khung (theo log₂, để "cao gấp đôi" và "thấp một nửa" lệch đều nhau), mật độ đặc, độ cao trọng tâm, độ lệch tâm, đối xứng qua hai mặt phẳng đứng, thể tích khoang rỗng kín, tỉ số bề mặt trên thể tích.

Bộ mô tả này bất biến với vị trí và tỉ lệ. Bất biến xoay thì xử lý bằng cách mô tả công trình dưới **cả 8 tư thế** (4 hướng xoay × ảnh gương) và lấy điểm cao nhất.

**Tầng 2 — Căn khớp (chính xác).** Chỉ ba ứng viên dẫn đầu mới đi tiếp, qua một phép tìm kiếm trên *tư thế × tỉ lệ × vị trí*. Hàm mục tiêu là **độ bao phủ** — bao nhiêu phần trăm số khối bạn thật sự đặt được mẫu giải thích — chứ không phải IoU thuần, vì một công trình đang xây dở **đương nhiên** thiếu phần lớn mẫu.

Bản căn khớp thắng cuộc chính là **bản thiết kế** mà tính năng tự điền dùng ngay sau đó.

Thư viện có **20 mẫu** sinh bằng mã (nhà, tháp canh, kim tự tháp, cổng vòm, cây cầu, cây, tên lửa, lâu đài, người máy, xe hơi, trái tim, bậc thang, ghế, cối xay gió, thuyền, nấm, hải đăng, chữ thập, tường, bàn). Sinh bằng mã thay vì nạp từ file dữ liệu có nghĩa mỗi mẫu tự mang theo phân bổ vật liệu của nó, nên nó vừa làm chuẩn đối chiếu vừa làm bản vẽ hoàn thiện.

**Ba ô vuông nhỏ trong panel AI** vẽ đúng ba mảng số mà bộ so khớp đang đối chiếu — bạn đang nhìn qua chính con mắt của nó.

### Độ chính xác đo được

Kiểm thử trong `tests/run.test.js` xác nhận:

| Bài kiểm tra | Kết quả |
| --- | --- |
| Nhận diện mẫu từ hình gốc chính xác | **20/20** |
| Vẫn đúng khi xoay 90° / 180° / 270° | **24/24** phép thử |
| Lọt top-3 khi bị xoá ngẫu nhiên **25%** số khối | **9/9** |
| Từ chối đoán khi dữ liệu quá ít | ✅ |
| Chấm điểm mẫu đúng cao hơn mẫu sai ≥ 25 điểm | ✅ |

---

## ✨ Tự điền chỗ trống

Năm chế độ, dùng riêng hoặc chạy tổng hợp:

| Chế độ | Cách làm |
| --- | --- |
| **Theo mẫu AI** | Lấy phần còn thiếu của mẫu đã căn khớp — chính là phần hoàn thiện |
| **Bịt lỗ rỗng** | Loang không khí từ ngoài vào; ô trống nào không loang tới được là khoang kín → lấp |
| **Vá khe hở** | Phép đóng hình thái học (giãn rồi co) — nối khe rộng 1 khối mà không phình bóng ngoài |
| **Đối xứng hoá** | Chọn mặt phẳng đứng nào đang đối xứng sẵn hơn rồi soi gương nốt nửa còn thiếu |
| **Chống đỡ** | Thả trụ thẳng đứng từ mọi khối lơ lửng xuống tới chỗ chạm đất |

Chế độ **Tự động** chạy tuần tự — thứ tự có chủ ý: bịt và vá trước để bước đối xứng nhìn thấy hình sạch hơn, dựng trụ đỡ cuối cùng để trụ không bị soi gương theo.

Mọi đề xuất **kế thừa vật liệu từ vùng xung quanh**, nên lỗ thủng trên tường đá được vá lại bằng đá, không phải bằng thứ đang chọn trên bảng màu. Ô nằm sâu trong lòng vỏ rỗng không có hàng xóm nào thì lấy vật liệu chủ đạo của cả công trình.

Bấm **Xem trước** để thấy khối bóng mờ trước khi quyết định.

> Kiểm thử: xoá ngẫu nhiên 30% một ngôi nhà rồi chạy chế độ Theo mẫu → khôi phục lại **hơn 85%** hình gốc.

---

## 🎯 Chế độ thử thách

Tab **Mẫu & Thử thách**: chọn một mẫu, bấm **Nhận thử thách** → cảnh được dọn sạch, bạn chỉ biết *tên* thứ cần xây. Xây bằng mắt rồi bấm **Chấm điểm**.

Điểm cuối = **75% độ khớp hình** + **25% độ vững kết cấu**. Nghĩa là một ngôi nhà giống y hệt nhưng sắp đổ vẫn bị trừ điểm — đúng tinh thần của game.

Bí quá thì bấm **Gợi ý** để hiện bóng mẫu.

---

## 🖼 Xuất link làm nền cho trang bất kỳ

Đây là đầu ra chính của dự án. Tab **Xuất nền** cho bạn tinh chỉnh:

- **5 chủ đề** — Aurora, Hoàng hôn, Trắng đen, Rừng sâu, Cyber (đổi cả sương mù, ba nguồn sáng, lưới nền và nền chuyển sắc)
- **5 kiểu chuyển động** — Xoay quanh, Trôi nhẹ, Thở, Đứng yên, Trưng bày
- Tốc độ, khoảng cách camera, độ cao góc nhìn
- Hiệu ứng lắp ráp lúc mở trang, bụi sáng bay, lưới nền, nghiêng theo chuột
- **Nền trong suốt** — để nền trang gốc của bạn ăn xuyên qua

Khung xem trước cập nhật ngay tại chỗ.

### Cách nhúng

Bốn đoạn mã có sẵn, chép một cái là xong:

**HTML thuần**
```html
<iframe
  src="https://your-site.com/embed.html#s=VgE..."
  title="VoxAI background"
  loading="lazy"
  style="position:fixed;inset:0;width:100%;height:100%;border:0;z-index:-1;pointer-events:none"
></iframe>
```

**React**
```jsx
export function VoxAIBackground() {
  return (
    <iframe
      src="https://your-site.com/embed.html#s=VgE..."
      title="VoxAI background"
      loading="lazy"
      style={{
        position: 'fixed', inset: 0, width: '100%', height: '100%',
        border: 0, zIndex: -1, pointerEvents: 'none'
      }}
    />
  );
}
```

Hai điểm mấu chốt: `z-index: -1` đẩy nền xuống dưới nội dung, `pointer-events: none` cho chuột đi xuyên qua như thể nền không tồn tại.

Ngoài ra còn đoạn mã **iframe + CSS tách riêng**, và **link trần** để dán vào khối Embed của WordPress / Notion / Framer / Webflow.

### Trang nền cư xử tử tế trong nhà người khác

`embed.html` chạy trong trang của người khác nên nó được viết để không gây phiền:

- **Ngừng vẽ khi không nhìn thấy** — cả khi đổi tab (Page Visibility) lẫn khi iframe cuộn ra ngoài màn hình (IntersectionObserver). Không đốt pin trong im lặng.
- **Tự hạ chất lượng** trên màn hình nhỏ và khi người dùng bật `prefers-reduced-motion` (kèm giảm tốc độ còn 25%).
- **Không đụng vào bàn phím, cuộn trang hay focus.** Trang chủ giữ trọn quyền điều khiển.
- **Không gọi mạng.** Không máy chủ, không tài nguyên ngoài, không theo dõi. Cảnh nằm trong link.

Vì nền thường có `pointer-events: none` nên nó chẳng bao giờ thấy con chuột. Muốn có hiệu ứng nghiêng theo chuột thật, trang chủ chuyển tiếp toạ độ vào:

```js
const frame = document.querySelector('iframe.voxai-bg');
addEventListener('pointermove', (e) => {
  frame.contentWindow.postMessage({
    type: 'voxai:pointer',
    x: e.clientX / innerWidth,
    y: e.clientY / innerHeight
  }, '*');
});
```

Trang nền cũng để lộ `window.VoxAI` với `pause()`, `resume()`, `stop()` và cả đối tượng renderer, phòng khi bạn muốn nghịch sâu hơn.

### Cảnh được nhét vào link kiểu gì

Không có máy chủ, nên link phải tự mang dữ liệu:

1. Cắt công trình về đúng hộp bao của nó
2. Duyệt hộp đó theo thứ tự cố định, **mã hoá độ dài loạt** chỉ số vật liệu mỗi ô (`0` = trống)
3. Mỗi số là một **varint LEB128**
4. Chuỗi byte đi qua **base64url**, sống sót khi dán vào thanh địa chỉ

Lâu đài ~700 khối ra vài trăm ký tự. Panel xuất hiện luôn kích thước mã cho bạn thấy.

Ngoài link còn có: **lưu vào trình duyệt**, **tải xuống `.vox.json`** (nạp lại được), và **xuất ảnh PNG**.

---

## 🏗 Kiến trúc mã nguồn

```
src/
├── core/                    # Không phụ thuộc Three.js, không đụng DOM
│   ├── VoxelWorld.js        #   Lưới voxel thưa, khoá đóng gói thành số nguyên
│   ├── Materials.js         #   Bảng vật liệu — mọi con số đều vào thẳng bộ giải vật lý
│   ├── Physics.js           #   Phân tích kết cấu + mô phỏng sập đổ
│   └── History.js           #   Hoàn tác/làm lại, gộp nét vẽ thành một bước
├── ai/
│   ├── Features.js          #   Bộ mô tả hình bất biến vị trí & tỉ lệ
│   ├── Templates.js         #   20 mẫu sinh bằng mã
│   ├── Recognizer.js        #   Phân loại 2 tầng + căn khớp mẫu
│   └── AutoFill.js          #   Năm chiến lược điền chỗ trống
├── render/
│   ├── VoxelRenderer.js     #   Three.js — một InstancedMesh mỗi vật liệu
│   └── Themes.js            #   Chủ đề & kiểu chuyển động dùng chung
├── share/
│   └── Codec.js             #   RLE + varint + base64url → fragment URL
├── ui/                      #   Trợ giúp DOM, thông báo, vẽ bóng chiếu
├── main.js                  #   Trình soạn thảo
└── embed.js                 #   Trang nền
```

**Nguyên tắc:** `core/` và `ai/` hoàn toàn không biết đến trình duyệt. Nhờ vậy 29 kiểm thử chạy thẳng trong Node, không cần trình duyệt giả lập — và cũng nhờ vậy bộ nhận diện có thể tái dùng ở nơi khác.

`VoxelRenderer` phục vụ **cả** trình soạn thảo lẫn trang nền. Truyền `interactive: false` là nó bỏ điều khiển camera, bỏ ray-cast, bỏ đổ bóng — cùng một lớp, hai mức chi phí.

### Ghi chú hiệu năng

- Một `InstancedMesh` cho mỗi vật liệu → cảnh nghìn khối chỉ tốn vài lệnh vẽ
- Lưới thưa dạng `Map` với khoá số nguyên đóng gói — bản đồ trống tốn 0 bộ nhớ
- Dựng lại lưới chỉ khi số phiên bản của thế giới đổi
- Phân tích kết cấu là O(số khối), được giới hạn tần suất khi mô phỏng đang chạy
- Nhận diện tự động chạy trễ 420 ms để không cản trở lúc bạn đang vẽ

---

## 🧪 Kiểm thử

```bash
npm test
```

29 bài, tất cả chạy trong Node thuần:

- **Lưu trữ voxel** — đóng gói khoá, hộp bao, khối lượng, hoàn tác/làm lại
- **Vật lý** — tháp đặc vững, khối lơ lửng bị phát hiện, công-xôn dài lật còn ngắn thì không, cột thép nghiền nát xốp, **vòm corbel truyền lực sang hai bên**, mô phỏng rơi bảo toàn số khối, đổi trọng lực đổi thời gian rơi
- **Bộ mô tả** — bất biến với dịch chuyển và tỉ lệ, phạt đúng khi lệch hướng
- **Nhận diện** — 20/20 chính xác, bền với xoay, chịu được mất 25% khối, biết từ chối khi thiếu dữ liệu
- **Tự điền** — khôi phục >85% công trình hỏng, bịt đúng khoang kín và bỏ qua khoang hở, soi gương đúng nửa thiếu, không bao giờ đề xuất trùng khối đã có
- **Codec** — không mất mát trên cả 20 mẫu, chịu được toạ độ âm, an toàn URL, đủ nén, báo lỗi rõ ràng khi dữ liệu hỏng

---

## 📄 Giấy phép

MIT — xem [LICENSE](LICENSE).
