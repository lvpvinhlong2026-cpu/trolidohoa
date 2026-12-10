# QUY TẮC PHÁT TRIỂN DỰ ÁN (AGENTS.MD)

Tài liệu này là bộ quy chuẩn bắt buộc. Mọi tính năng, giao diện và logic xử lý AI được tạo ra hoặc chỉnh sửa bởi AI Agent trong dự án này **BẮT BUỘC** phải tuân thủ nghiêm ngặt các quy tắc dưới đây.

---

## 1. QUY TRÌNH LÀM VIỆC CỦA AI AGENT (BẮT BUỘC)
- **Lập kế hoạch trước khi sửa code:** Trước khi tạo mới hoặc chỉnh sửa bất kỳ file nào, luôn trình bày ngắn gọn kế hoạch thực hiện và liệt kê danh sách các file sẽ bị ảnh hưởng. Chỉ tiến hành viết code sau khi đã xác nhận.
- **Bảo toàn mã nguồn hiện có:** Chỉ thay đổi đúng phạm vi được yêu cầu. Tuyệt đối không tự ý xóa, đổi tên biến hoặc làm hỏng các tính năng đang hoạt động ổn định.
- **Tập trung, chia nhỏ nhiệm vụ:** Xử lý dứt điểm từng module một, tránh thay đổi dàn trải quá nhiều file cùng lúc.

---

## 2. CHUẨN HỌC THUẬT & KIỂM SOÁT NỘI DUNG AI (ZERO HALLUCINATION)
Mọi tính năng AI (`Trợ lý AI`, `Phiếu học tập`, giải toán, tạo đề kiểm tra...) phải tuân thủ tuyệt đối các nguyên tắc sau:
- **Bám sát SGK "Kết nối tri thức với cuộc sống":** Sử dụng 100% hệ thống định nghĩa, thuật ngữ, ký hiệu toán học và phương pháp giải theo bộ sách **Kết nối tri thức với cuộc sống** (NXB Giáo dục Việt Nam) và Chương trình GDPT 2018. Không dùng kiến thức đã giảm tải của chương trình cũ (2006) hoặc thuật ngữ của bộ sách khác.
- **Cập nhật văn bản giáo dục mới nhất:** Tuân thủ cấu trúc định dạng đề thi mới nhất của Bộ GD&ĐT (Trắc nghiệm nhiều lựa chọn, Trắc nghiệm Đúng/Sai 4 ý, Trắc nghiệm trả lời ngắn). Ưu tiên trích xuất dữ liệu trực tiếp từ tài liệu/công văn gốc do giáo viên tải lên (Grounding).
- **Cấm tự ý sáng tác (Zero Hallucination):**
  - Thiết lập tham số gọi API AI ở mức nhiệt độ thấp (`temperature = 0.1` đến `0.2`) để đảm bảo tính chính xác logic.
  - Khi gặp đề bài thiếu giả thiết, hình ảnh mờ không đọc rõ số liệu, hoặc quy định chưa được xác thực chắc chắn: **TUYỆT ĐỐI KHÔNG ĐOÁN MÒ HAY TỰ BỊA SỐ LIỆU**.
  - Bắt buộc dừng lại và trả về thông báo cảnh báo tiếng Việt rõ ràng:
    > *"⚠️ Thông tin chưa đủ cơ sở xác thực: [Nêu rõ phần đề mờ / thiếu dữ kiện / chưa có văn bản]. Vui lòng bổ sung hoặc tải lên tài liệu gốc để hệ thống xử lý chính xác."*

---

## 3. XUẤT FILE WORD (.DOCX) & CÔNG THỨC TOÁN HỌC
- **Hai tùy chọn định dạng công thức bắt buộc:** Người dùng phải được chọn giữa:
  1. **Word Equation chuẩn (OMML):** Chuyển đổi toàn bộ công thức toán từ LaTeX sang định dạng **OMML (Office Math Markup Language)** (`<m:oMath>`). Khi mở bằng Microsoft Word, công thức phải chỉnh sửa được trực tiếp như công thức gốc của Word (tuyệt đối không xuất công thức thành hình ảnh mờ hoặc ký tự LaTeX thô).
  2. **Mã LaTeX thô:** Giữ nguyên mã LaTeX trong cặp dấu `$ ... $` hoặc `$$ ... $$` để phục vụ copy hoặc dùng với MathType.
- **Thư viện kỹ thuật:** Sử dụng thư viện chuẩn (`python-docx` + `latex2mathml` + `mathml2omml` hoặc `pypandoc` cho Python; `docx` + `mathml2omml` / `pandoc` cho Node.js). Không tự viết Regex thủ công để chuyển đổi công thức phức tạp.
- **Định dạng văn bản Word:** Mặc định dùng font **Times New Roman**, cỡ chữ `12pt` hoặc `13pt`, hỗ trợ đầy đủ tiếng Việt chuẩn Unicode, không lỗi font.

---

## 4. HẬU XỬ LÝ & LÀM NÉT HÌNH ẢNH (300 DPI)
Khi cắt hoặc trích xuất hình vẽ, đồ thị từ file tải lên (PDF, Word, Ảnh):
- **Độ phân giải chuẩn:** Render và xuất hình ảnh ở mức tối thiểu **300 DPI**.
- **Quy trình làm nét tự động:** Áp dụng thuật toán xử lý ảnh (`OpenCV`/`Pillow` hoặc `Sharp`/`Canvas`) để:
  - Phóng to (upscale) nếu ảnh gốc có kích thước nhỏ.
  - Tăng độ tương phản (Contrast) và độ sắc nét (Sharpen) để nét vẽ, chữ cái và số liệu rõ nét trên nền trắng sạch.
  - Tự động căn chỉnh lề trắng (padding) đều đặn (mặc định `24px`) xung quanh hình.
- **Bảo toàn nguyên bản:** Tuyệt đối không dùng AI sinh ảnh (Generative AI) để vẽ lại hình cắt từ đề bài, tránh làm sai lệch ký hiệu, đỉnh hình học hoặc số liệu gốc.

---

## 5. GIAO DIỆN NGƯỜI DÙNG (UI/UX) CHUẨN SƯ PHẠM
- **Phong cách thẩm mỹ:** Giao diện sáng (Light Mode), sạch sẽ, thân thiện và quen thuộc như Microsoft Word.
  - Nền không gian làm việc: `#F8FAFC` / `#F3F4F6`. Nền trang giấy / thanh công cụ: `#FFFFFF`.
  - Màu chủ đạo (Primary): Xanh dương sư phạm `#0066CC`.
  - Màu trạng thái dịu mắt: Xanh lá `#16A34A` (thành công), Cam `#D97706` (cảnh báo), Đỏ `#DC2626` (lỗi).
- **Bố cục Thanh điều hướng & Ribbon Toolbar:**
  - **Hàng Tab trên cùng:** Gồm 8 tab chuyên môn (`Đồ thị 2D`, `Bảng biến thiên`, `Hình học phẳng`, `Góc lượng giác`, `Thống kê & Xác suất`, `Không Gian 3D & Oxyz`, `Trợ lý AI`, `Phiếu học tập`). Tab đang chọn có nền trắng, chữ đậm, gạch chân dưới màu `#0066CC` dày `3px`, kèm nút thu gọn (`^`) bên phải.
  - **Thanh công cụ Ribbon bên dưới:** Chia làm 3 cụm rõ ràng bởi đường kẻ dọc `#E5E7EB`:
    1. *Cụm 1 (Chế độ làm việc):* Các thẻ nút dọc có icon, tiêu đề đậm và mô tả phụ (thay đổi linh hoạt theo từng Tab).
    2. *Cụm 2 (Định dạng):* Chọn font (`Times New Roman`), chuyển đổi chế độ công thức (`Word Equation OMML` / `LaTeX` / `KaTeX`), cỡ chữ (`12`, `13`, `14`...), nút `B`, `I`, và bật/tắt `Lưới Oxy`.
    3. *Cụm 3 (Xuất sang Word):* Nút nổi bật màu xanh `#0066CC` `Copy vào Word (300 DPI • Lề 24px)` và nút dropdown tải file (`Tải PNG`, `Xuất file Word (.docx)`).
- **Ngôn ngữ giao diện (Micro-copy):** Sử dụng 100% tiếng Việt tự nhiên, gần gũi với giáo viên. Tuyệt đối không hiển thị thuật ngữ kỹ thuật lập trình (như `JSON`, `Token`, `Parse`, `Render`) ra màn hình người dùng.

---

## 6. TỐI ƯU HÓA HIỆU NĂNG & CHỐNG LỖI HỆ THỐNG
- **Tự động thử lại (Retry Mechanism):** Mọi hàm gọi API AI phải có cơ chế tự động thử lại tối đa 3 lần (Exponential Backoff) khi gặp lỗi nghẽn mạng hoặc quá tải (429/503).
- **Kiểm soát cấu trúc dữ liệu (Validation):** Luôn ép AI trả về đúng cấu trúc định dạng chuẩn (Structured Output / JSON Schema) và kiểm tra tính hợp lệ của dữ liệu trước khi hiển thị lên giao diện.
- **Xử lý ngoại lệ an toàn (Graceful Error Handling):** Bọc toàn bộ tác vụ đọc file, cắt ảnh và gọi AI trong `try-catch`. Nếu có sự cố, hiển thị thông báo tiếng Việt thân thiện hướng dẫn cách khắc phục, tuyệt đối không làm treo hoặc trắng trang web.
- **Chia nhỏ dữ liệu lớn (Chunking):** Tự động chia nhỏ nội dung nếu file tải lên quá dài để tránh lỗi vượt giới hạn xử lý của AI.