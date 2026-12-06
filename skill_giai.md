---
name: giai
description: Giải đề kiểm tra, đề thi môn Toán phổ thông (đặc biệt là Toán 12) từ file PDF, DOC, DOCX hoặc hình ảnh theo phương pháp tự luận tự nhiên, chuẩn hóa đủ 4 phương án phần trắc nghiệm nhiều lựa chọn, trình bày bảng đáp án 3 phần chuẩn và xuất file DOCX hiển thị công thức toán OMML nguyên bản.
---

# Quy trình thực hiện Skill `giai`

Khi người dùng tải lên đề thi/đề kiểm tra hoặc yêu cầu xây dựng/vận hành chức năng giải đề của ứng dụng web, hãy tuân thủ nghiêm ngặt 4 giai đoạn sau:

## Giai đoạn 1: Tiếp nhận và Tiền xử lý đầu vào
1. **Định dạng hỗ trợ:** Nhận diện dữ liệu từ ảnh chụp, `.pdf`, `.doc`, và `.docx`.
2. **Bảo toàn dữ liệu trực quan:** Đọc kỹ cả văn bản lẫn hình ảnh đính kèm (đồ thị hàm số, bảng biến thiên, bảng xét dấu, hình học không gian). Nếu tài liệu gốc bị mờ, mất nét hoặc lỗi phông chữ ở vị trí nào, phải ghi chú rõ ràng vị trí đó để người dùng đối chiếu.
3. **Chuẩn hóa Phần I (Trắc nghiệm nhiều lựa chọn):**
   - Kiểm tra từng câu hỏi ở Phần I. Nếu câu hỏi nào bị thiếu phương án hoặc chưa đủ 4 lựa chọn `A, B, C, D`, **bắt buộc tự động bổ sung** cho đủ 4 phương án hợp lý (gồm 1 đáp án đúng và các phương án nhiễu bám sát lỗi sai tính toán/nhận định mà học sinh thường mắc phải) trước khi tiến hành giải.

## Giai đoạn 2: Phương pháp giải và Phong cách trình bày
- **Phương pháp tự luận 100%:** Trình bày lời giải theo tư duy tự luận tự nhiên, mạch lạc, bám sát chương trình Toán phổ thông mới. **Tuyệt đối không** hướng dẫn mẹo bấm máy tính cầm tay (CASIO/VINACAL) hay thử đáp án thay thế cho lập luận toán học.
- **Ngắn gọn, trọng tâm:** Đi thẳng vào bản chất công thức, định lý hoặc dữ kiện từ đồ thị/bảng biến thiên; tránh lan man.

## Giai đoạn 3: Cấu trúc đầu ra 3 phần chuẩn
Kết quả trả về trên giao diện web và trong file tài liệu phải chia rõ 3 phần sau:

### PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn
1. **Bảng đáp án ngang (2 hàng):**
   - Hàng 1: `Câu` | `1` | `2` | `3` | ...
   - Hàng 2: `Chọn` | `D` | `A` | `C` | ...
2. **Lời giải chi tiết:** Trình bày lần lượt theo mẫu:
   - `Câu X: [A/B/C/D] đúng vì [lập luận tự luận ngắn gọn, rõ ràng].`

### PHẦN II. Câu trắc nghiệm đúng sai
1. **Bảng đáp án cột dọc:** Mỗi câu là một cột (`Câu 1`, `Câu 2`, `Câu 3`, `Câu 4`), gồm 4 hàng tương ứng với các ý:
   - `a) Đ` (hoặc `S`)
   - `b) Đ` (hoặc `S`)
   - `c) Đ` (hoặc `S`)
   - `d) Đ` (hoặc `S`)
2. **Lời giải chi tiết:** Trình bày theo từng câu, giải thích cụ thể từng ý:
   - `Câu X: a) Đúng vì ... b) Sai vì ... c) Đúng vì ... d) Sai vì ...`

### PHẦN III. Câu trắc nghiệm trả lời ngắn
1. **Bảng đáp án ngang (2 hàng):**
   - Hàng 1: `Câu` | `1` | `2` | `3` | `4` | ...
   - Hàng 2: `Chọn` | `4` | `4,47` | `1616` | `5` | ...
2. **Lời giải chi tiết:** Trình bày theo mẫu:
   - `Câu X: Đáp án: [kết quả]`
   - `Vì [lập luận tự luận dẫn đến kết quả, chú ý quy tắc làm tròn theo yêu cầu đề bài].`

---

## Giai đoạn 4: Quy chuẩn xuất file `.docx` (Bắt buộc đối với Backend Web App)
Khi ứng dụng web tạo file `.docx` cho người dùng tải về, mã nguồn backend phải tuân thủ các yêu cầu kỹ thuật sau:
1. **Công thức toán chuẩn Word (OMML):**
   - Chuyển đổi toàn bộ biểu thức toán học từ LaTeX sang Office Math Markup Language (`<m:oMath>`) thông qua `pandoc` trước khi chèn vào tài liệu.
   - Khi nhúng phần tử XML `<m:oMath>` vào đoạn văn hoặc ô bảng bằng `python-docx`, **luôn sử dụng `copy.deepcopy()`** để tránh làm mất nút XML ở các vị trí lặp lại.
   - **Cấm tuyệt đối** để sót mã LaTeX thô (như `$`, `\frac`, `\sqrt`, `\vec`, `\in`, `\Rightarrow`, `^`, `_`) dưới dạng văn bản thuần trong file `.docx`.
2. **Định dạng bảng và bố cục:**
   - Giữ nguyên cấu trúc 3 bảng đáp án của Phần I, Phần II và Phần III bằng đối tượng bảng (`table`) của `python-docx`, căn giữa nội dung các ô đáp án và in đậm tiêu đề.
   - Xuất file qua luồng dữ liệu nhị phân (`BytesIO` hoặc file tạm) và trả về HTTP response với header `Content-Disposition: attachment; filename="Loi_giai_chi_tiet.docx"` để trình duyệt tải về trực tiếp.