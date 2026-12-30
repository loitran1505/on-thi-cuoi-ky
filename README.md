# Ôn Thi Cuối Kỳ — Ứng dụng Web Ôn Tập Cá Nhân Hóa (100% Offline)

Ứng dụng web hỗ trợ ôn thi cuối kỳ chạy **hoàn toàn offline trên trình duyệt**, không cần cài đặt môi trường hay chạy server/backend. Toàn bộ đề thi, lịch sử làm bài, nháp tự luận, dấu sao và danh sách câu sai được lưu trữ bền vững trong **IndexedDB** ngay trên máy tính.

## Cách sử dụng nhanh

1. Tải repository về máy (**Code → Download ZIP** rồi giải nén, hoặc `git clone`).
2. Mở trực tiếp file **`index.html`** bằng trình duyệt (Chrome, Edge, Firefox...).
3. Bấm **Nhập đề thi (Import JSON)** và chọn thử file mẫu `sample-exam.json` đi kèm để trải nghiệm ngay.

> **Lưu ý khi chia sẻ đề thi cho bạn bè:** Dữ liệu IndexedDB nằm riêng trên trình duyệt mỗi máy. Để gửi kèm bộ đề của bạn cho bạn bè, hãy bấm **Sao lưu (Export DB)** (hoặc nút **⬇ JSON** trên từng thẻ đề) để xuất file `.json`, gửi kèm cho bạn bè bấm **Khôi phục (Import DB)** / **Nhập đề thi**.

## Tính năng chính

- **Trang chủ (Dashboard):**
  - Quản lý danh sách đề thi phân loại theo môn học (`subject`), tìm kiếm theo tên đề / môn / nội dung câu hỏi.
  - **Sao lưu (Export DB)** & **Khôi phục (Import DB)** toàn bộ dữ liệu IndexedDB (hỗ trợ *Gộp dữ liệu* hoặc *Ghi đè*).
  - Nút **Xem mẫu JSON** để sao chép nhanh khung JSON chuẩn khi soạn đề mới.
- **Phòng làm bài (Study Room):**
  - **2 chế độ:** **Luyện tập** (chấm và xem giải thích ngay từng câu) & **Thi thử** (đếm ngược thời gian, tự nộp khi hết giờ, nộp bài mới chấm).
  - Tùy chọn đảo thứ tự câu hỏi, đảo thứ tự đáp án, lọc *Chỉ trắc nghiệm* / *Chỉ tự luận* / *Làm cả hai*.
  - Hỗ trợ cả **trắc nghiệm 1 đáp án** (`"answer": 0`) và **trắc nghiệm nhiều đáp án** (`"answer": [0, 2]`).
  - **Tự luận:** Ô nhập bài làm tự động lưu nháp, xem đáp án mẫu và 3 mức tự đánh giá (*Đã thuộc*, *Cần ôn lại*, *Chưa nhớ*).
  - Phím tắt tiện lợi: `1`–`9` chọn đáp án, `Enter` / `Space` kiểm tra hoặc qua câu, `←` / `→` chuyển câu, `S` gắn dấu sao (`★`).
- **Ôn tập thông minh:** Tự động gom các câu trắc nghiệm làm sai, tự luận *Chưa nhớ / Cần ôn lại* và câu gắn dấu sao (`★`) thành bài ôn tập riêng.
- **Hiển thị học thuật & Giao diện:** Hỗ trợ công thức toán **LaTeX** (KaTeX), tô màu cú pháp **Code** (Highlight.js), **Markdown** (có bộ hiển thị dự phòng khi mất mạng hoàn toàn) cùng chế độ **Dark Mode / Light Mode**.

## Cấu trúc JSON đề thi chuẩn

```json
{
  "subject": "Cơ sở dữ liệu",
  "title": "Đề ôn tập chương 1-3",
  "questions": [
    {
      "id": "q1",
      "type": "mcq",
      "question": "Câu trắc nghiệm 1 đáp án đúng (hỗ trợ LaTeX như $O(n \\log n)$)...",
      "options": ["Đáp án A", "Đáp án B", "Đáp án C", "Đáp án D"],
      "answer": 0,
      "explanation": "Giải thích chi tiết tại sao chọn đáp án A"
    },
    {
      "id": "q2",
      "type": "mcq",
      "question": "Câu trắc nghiệm NHIỀU đáp án đúng...",
      "options": ["Đáp án A", "Đáp án B", "Đáp án C", "Đáp án D"],
      "answer": [0, 2],
      "explanation": "Giải thích tại sao A và C cùng đúng"
    },
    {
      "id": "q3",
      "type": "essay",
      "question": "Nội dung câu hỏi tự luận...",
      "sample_answer": "Đáp án mẫu / Các ý chính cần đạt...",
      "explanation": "Ghi chú thêm hoặc mẹo nhớ"
    }
  ]
}
```

## Cấu trúc thư mục

```text
├── index.html          # Giao diện chính (mở trực tiếp bằng trình duyệt)
├── sample-exam.json    # Đề thi mẫu môn Cơ sở dữ liệu (6 MCQ + 3 Tự luận)
├── css/
│   └── styles.css      # Giao diện Light / Dark Mode & responsive
└── js/
    ├── sample-data.js  # Mẫu JSON chuẩn & đề khởi động
    ├── db.js           # Lớp lưu trữ IndexedDB & kiểm tra hợp lệ JSON
    ├── renderer.js     # Bộ hiển thị Markdown + LaTeX + Code
    └── app.js          # Điều khiển Dashboard, Phòng làm bài & Ôn tập thông minh
```
