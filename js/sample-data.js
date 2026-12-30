/* ============================================================================
   Sample Data & JSON Schema Template
   Exposed globally on window.SampleData (no ES modules for file:// support)
   ============================================================================ */
(function (global) {
  "use strict";

  const JSON_TEMPLATE_OBJECT = {
    subject: "Tên môn học (VD: Cơ sở dữ liệu)",
    title: "Tên đề thi (VD: Đề ôn tập chương 1-3)",
    questions: [
      {
        id: "q1",
        type: "mcq",
        question: "Nội dung câu hỏi trắc nghiệm 1 đáp án... (hỗ trợ LaTeX như $O(n \\log n)$ và khối code Markdown)",
        options: ["Đáp án A", "Đáp án B", "Đáp án C", "Đáp án D"],
        answer: 0,
        explanation: "Giải thích chi tiết tại sao chọn đáp án này"
      },
      {
        id: "q2",
        type: "mcq",
        question: "Nội dung câu hỏi trắc nghiệm NHIỀU đáp án đúng (dùng mảng index trong \"answer\")...",
        options: ["Đáp án A", "Đáp án B", "Đáp án C", "Đáp án D"],
        answer: [0, 2],
        explanation: "Giải thích tại sao A và C cùng đúng"
      },
      {
        id: "q3",
        type: "essay",
        question: "Nội dung câu hỏi tự luận...",
        sample_answer: "Đáp án mẫu / Các ý chính cần đạt...",
        explanation: "Ghi chú thêm hoặc mẹo nhớ"
      }
    ]
  };

  const JSON_TEMPLATE_STRING = JSON.stringify(JSON_TEMPLATE_OBJECT, null, 2);

  const STARTER_EXAM = {
    subject: "Cấu trúc dữ liệu & Giải thuật",
    title: "Đề khởi động: Độ phức tạp, Cây & Đồ thị",
    questions: [
      {
        id: "dsa-q1",
        type: "mcq",
        question: "Theo **Định lý thợ (Master Theorem)**, hệ thức truy hồi sau có độ phức tạp thời gian là bao nhiêu?\n\n$$T(n) = 2T\\left(\\frac{n}{2}\\right) + n$$",
        options: [
          "$O(n)$",
          "$O(n \\log n)$",
          "$O(n^2)$",
          "$O(\\log n)$"
        ],
        answer: 1,
        explanation: "Ta có $a = 2, b = 2, f(n) = n$. Suy ra $n^{\\log_b a} = n^{\\log_2 2} = n^1 = n$. Vì $f(n) = \\Theta(n^{\\log_b a})$, theo **trường hợp 2** của Định lý thợ: $T(n) = \\Theta(n \\log n)$."
      },
      {
        id: "dsa-q2",
        type: "mcq",
        question: "Đoạn code C++ dưới đây cài đặt thuật toán tìm kiếm nhị phân (`binarySearch`). Trong trường hợp xấu nhất trên mảng `vector<int>` gồm $n$ phần tử đã sắp xếp, hàm thực hiện tối đa khoảng bao nhiêu lần lặp?\n\n```cpp\nint binarySearch(const vector<int>& a, int x) {\n    int l = 0, r = (int)a.size() - 1;\n    while (l <= r) {\n        int mid = l + (r - l) / 2;\n        if (a[mid] == x) return mid;\n        if (a[mid] < x) l = mid + 1;\n        else r = mid - 1;\n    }\n    return -1;\n}\n```",
        options: [
          "$O(1)$",
          "$O(\\log n)$",
          "$O(n)$",
          "$O(n \\log n)$"
        ],
        answer: 1,
        explanation: "Mỗi vòng lặp loại bỏ một nửa không gian tìm kiếm $[l, r]$. Do đó số lần lặp tối đa tỉ lệ với $\\lfloor \\log_2 n \\rfloor + 1 = O(\\log n)$."
      },
      {
        id: "dsa-q3",
        type: "mcq",
        question: "Trong một **Cây tìm kiếm nhị phân (BST)**, phép duyệt nào luôn in ra các khóa theo thứ tự **tăng dần**?",
        options: [
          "Duyệt tiền thứ tự (Pre-order: Gốc - Trái - Phải)",
          "Duyệt trung thứ tự (In-order: Trái - Gốc - Phải)",
          "Duyệt hậu thứ tự (Post-order: Trái - Phải - Gốc)",
          "Duyệt theo chiều rộng (BFS / Level-order)"
        ],
        answer: 1,
        explanation: "Với BST, mọi nút bên cây con trái đều nhỏ hơn gốc và mọi nút bên cây con phải đều lớn hơn gốc. Duyệt **In-order** (Trái → Gốc → Phải) do đó luôn tạo dãy tăng dần."
      },
      {
        id: "dsa-q4",
        type: "mcq",
        question: "Thuật toán **Dijkstra** tìm đường đi ngắn nhất từ một đỉnh nguồn KHÔNG đảm bảo kết quả đúng trong trường hợp nào?",
        options: [
          "Đồ thị có hướng",
          "Đồ thị có chu trình dương",
          "Đồ thị có cạnh trọng số âm",
          "Đồ thị thưa"
        ],
        answer: 2,
        explanation: "Dijkstra dựa trên giả thiết tham lam rằng khi lấy đỉnh $u$ có $d[u]$ nhỏ nhất ra khỏi hàng đợi ưu tiên, khoảng cách tới $u$ đã tối ưu. Nếu có cạnh trọng số âm, một đường đi khác đi qua cạnh âm có thể làm giảm $d[u]$ sau này. Khi có trọng số âm, hãy dùng **Bellman-Ford**."
      },
      {
        id: "dsa-q5",
        type: "essay",
        question: "Trình bày sự khác nhau cơ bản giữa **DFS (Tìm kiếm theo chiều sâu)** và **BFS (Tìm kiếm theo chiều rộng)** về cấu trúc dữ liệu sử dụng, độ phức tạp thời gian và ứng dụng tiêu biểu.",
        sample_answer: "1. **Cấu trúc dữ liệu:**\n   - **DFS**: Ngăn xếp (`Stack`) hoặc đệ quy.\n   - **BFS**: Hàng đợi (`Queue`).\n2. **Độ phức tạp (với danh sách kề):**\n   - Cả hai đều là $O(|V| + |E|)$ thời gian và $O(|V|)$ bộ nhớ.\n3. **Ứng dụng tiêu biểu:**\n   - **DFS**: Kiểm tra chu trình, sắp xếp topo (Topological Sort), tìm thành phần liên thông mạnh (Tarjan/Kosaraju), quay lui.\n   - **BFS**: Tìm đường đi ngắn nhất trên đồ thị **không trọng số**, kiểm tra đồ thị hai phía (Bipartite).",
        explanation: "Mẹo nhớ: **B**FS dùng Queue (**B**readth → đi theo lớp từng bước nên tìm đường ngắn nhất không trọng số). **D**FS dùng Stack (**D**eep → đi sâu tới đáy rồi quay lui)."
      }
    ]
  };

  global.SampleData = {
    JSON_TEMPLATE_OBJECT,
    JSON_TEMPLATE_STRING,
    STARTER_EXAM
  };
})(window);
