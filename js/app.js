/* ============================================================================
   Ôn Thi Cuối Kỳ — Main Application Controller
   100% client-side, IndexedDB-backed, file:// compatible
   ============================================================================ */
(function () {
  "use strict";

  const THEME_KEY = "onthi_theme";
  const SEEDED_KEY = "onthi_seeded_v1";
  const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];

  /* --------------------------------------------------------------------------
     Application State
     -------------------------------------------------------------------------- */
  const app = {
    exams: [],
    states: [],
    stateMap: new Map(),
    history: [],
    smartReview: { items: [], counts: { total: 0, wrongMcq: 0, weakEssay: 0, bookmarked: 0 } },
    selectedSubject: "__ALL__",
    searchQuery: "",

    // Setup modal state
    setupContext: null, // { kind: 'exam', exam } | { kind: 'smart' }
    setupMode: "practice", // 'practice' | 'mock'
    setupTypeFilter: "all", // 'all' | 'mcq' | 'essay'

    // Active Study Room session
    session: null,
    timerInterval: null,
    draftSaveTimeout: null,

    // Restore DB parsed payload
    pendingRestorePayload: null,

    // Custom confirm resolver
    confirmResolver: null
  };

  /* --------------------------------------------------------------------------
     DOM Helpers
     -------------------------------------------------------------------------- */
  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return window.AcademicRenderer.escapeHtml(str);
  }

  function showToast(message, type) {
    const container = $("toast-container");
    const el = document.createElement("div");
    el.className = "toast" + (type ? " toast-" + type : "");
    el.textContent = message;
    container.appendChild(el);
    setTimeout(function () {
      el.style.opacity = "0";
      el.style.transform = "translateY(8px)";
      el.style.transition = "opacity 200ms ease, transform 200ms ease";
      setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 220);
    }, 3000);
  }

  function openModal(id) {
    const el = $(id);
    if (el) el.classList.remove("hidden");
  }

  function closeModal(id) {
    const el = $(id);
    if (el) el.classList.add("hidden");
  }

  function isAnyModalOpen() {
    const modals = document.querySelectorAll(".modal-backdrop");
    for (let i = 0; i < modals.length; i++) {
      if (!modals[i].classList.contains("hidden")) return true;
    }
    return false;
  }

  function confirmDialog(title, message, okLabel, okClass) {
    return new Promise(function (resolve) {
      $("modal-confirm-title").textContent = title || "Xác nhận";
      $("modal-confirm-message").textContent = message || "";
      const okBtn = $("btn-confirm-ok");
      okBtn.textContent = okLabel || "Đồng ý";
      okBtn.className = "btn " + (okClass || "btn-danger");
      app.confirmResolver = resolve;
      openModal("modal-confirm");
    });
  }

  function resolveConfirm(result) {
    closeModal("modal-confirm");
    if (app.confirmResolver) {
      const fn = app.confirmResolver;
      app.confirmResolver = null;
      fn(Boolean(result));
    }
  }

  function downloadJson(obj, filename) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], {
      type: "application/json;charset=utf-8"
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function slugify(str) {
    return String(str || "de-thi")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase()
      .slice(0, 48) || "de-thi";
  }

  function formatDuration(totalSeconds) {
    const sec = Math.max(0, Math.floor(totalSeconds));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const mm = String(m).padStart(2, "0");
    const ss = String(s).padStart(2, "0");
    return h > 0 ? String(h).padStart(2, "0") + ":" + mm + ":" + ss : mm + ":" + ss;
  }

  function formatDateTime(ts) {
    if (!ts) return "—";
    try {
      const d = new Date(ts);
      return d.toLocaleString("vi-VN", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch (_) {
      return "—";
    }
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text).catch(function () {
        fallbackCopy(text);
      });
    }
    fallbackCopy(text);
    return Promise.resolve();
  }

  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      document.execCommand("copy");
    } catch (_) {}
    document.body.removeChild(ta);
  }

  /* --------------------------------------------------------------------------
     Theme Manager
     -------------------------------------------------------------------------- */
  function applyTheme(theme) {
    const next = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch (_) {}
    const icon = next === "dark" ? "☀️" : "🌙";
    $("theme-icon-dash").textContent = icon;
    $("theme-icon-study").textContent = icon;
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute("data-theme");
    applyTheme(cur === "dark" ? "light" : "dark");
  }

  /* --------------------------------------------------------------------------
     Data Loading & Seeding
     -------------------------------------------------------------------------- */
  async function loadAllData() {
    const results = await Promise.all([
      window.ExamDB.getAllExams(),
      window.ExamDB.getAllQuestionStates(),
      window.ExamDB.getAllHistory(),
      window.ExamDB.getSmartReviewData()
    ]);

    app.exams = results[0];
    app.states = results[1];
    app.history = results[2];
    app.smartReview = results[3];

    app.stateMap = new Map();
    app.states.forEach(function (st) {
      app.stateMap.set(st.uid, st);
    });
  }

  async function seedStarterExamIfNeeded() {
    let seeded = false;
    try {
      seeded = localStorage.getItem(SEEDED_KEY) === "1";
    } catch (_) {
      seeded = false;
    }

    if (!seeded) {
      const existing = await window.ExamDB.getAllExams();
      if (existing.length === 0 && window.SampleData && window.SampleData.STARTER_EXAM) {
        await window.ExamDB.saveExam(window.SampleData.STARTER_EXAM, true);
      }
      try {
        localStorage.setItem(SEEDED_KEY, "1");
      } catch (_) {}
    }
  }

  /* --------------------------------------------------------------------------
     Dashboard Rendering
     -------------------------------------------------------------------------- */
  function renderDashboard() {
    // DB Status badge
    $("db-status-label").textContent = window.ExamDB.isUsingFallback()
      ? "Lưu cục bộ (Fallback)"
      : "IndexedDB Offline";

    // Top Stats
    let totalQuestions = 0;
    app.exams.forEach(function (e) {
      totalQuestions += (e.questions || []).length;
    });

    $("stat-exams").textContent = String(app.exams.length);
    $("stat-questions").textContent = String(totalQuestions);
    $("stat-attempts").textContent = String(app.history.length);
    $("stat-review").textContent = String(app.smartReview.counts.total);

    // Smart Review Banner
    const c = app.smartReview.counts;
    $("chip-wrong-mcq").textContent = "✕ Trắc nghiệm sai: " + c.wrongMcq;
    $("chip-weak-essay").textContent = "↻ Tự luận cần ôn: " + c.weakEssay;
    $("chip-bookmarked").textContent = "★ Đánh dấu sao: " + c.bookmarked;
    $("btn-start-smart-review").disabled = c.total === 0;
    $("btn-view-review-list").disabled = c.total === 0;

    // Subject Filter Pills
    const subjectCountMap = new Map();
    app.exams.forEach(function (e) {
      subjectCountMap.set(e.subject, (subjectCountMap.get(e.subject) || 0) + 1);
    });
    const subjects = Array.from(subjectCountMap.keys()).sort(function (a, b) {
      return a.localeCompare(b, "vi");
    });

    if (app.selectedSubject !== "__ALL__" && !subjectCountMap.has(app.selectedSubject)) {
      app.selectedSubject = "__ALL__";
    }

    const pillsContainer = $("subject-pills");
    pillsContainer.innerHTML = "";
    if (subjects.length > 0) {
      const allBtn = document.createElement("button");
      allBtn.type = "button";
      allBtn.className = "pill" + (app.selectedSubject === "__ALL__" ? " active" : "");
      allBtn.textContent = "Tất cả môn (" + app.exams.length + ")";
      allBtn.addEventListener("click", function () {
        app.selectedSubject = "__ALL__";
        renderDashboard();
      });
      pillsContainer.appendChild(allBtn);

      subjects.forEach(function (subj) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "pill" + (app.selectedSubject === subj ? " active" : "");
        btn.textContent = subj + " (" + subjectCountMap.get(subj) + ")";
        btn.addEventListener("click", function () {
          app.selectedSubject = subj;
          renderDashboard();
        });
        pillsContainer.appendChild(btn);
      });
    }

    // Filter Exams
    const qLower = app.searchQuery.trim().toLowerCase();
    const filteredExams = app.exams.filter(function (exam) {
      if (app.selectedSubject !== "__ALL__" && exam.subject !== app.selectedSubject) {
        return false;
      }
      if (!qLower) return true;
      if (exam.title.toLowerCase().includes(qLower)) return true;
      if (exam.subject.toLowerCase().includes(qLower)) return true;
      return (exam.questions || []).some(function (q) {
        return String(q.question || "").toLowerCase().includes(qLower);
      });
    });

    // Latest attempt map by examId
    const latestAttemptMap = new Map();
    app.history.forEach(function (att) {
      if (att.examId && !latestAttemptMap.has(att.examId)) {
        latestAttemptMap.set(att.examId, att);
      }
    });

    const container = $("exam-groups-container");
    container.innerHTML = "";

    if (app.exams.length === 0) {
      container.innerHTML =
        '<div class="empty-state">' +
          '<div class="empty-state-icon">📭</div>' +
          '<h3>Chưa có bộ đề thi nào</h3>' +
          '<p>Hãy nhấn <strong>Nhập đề thi (Import JSON)</strong> để tải lên file <code>.json</code> hoặc dán đề thi đầu tiên của bạn.</p>' +
          '<button type="button" class="btn btn-primary" id="empty-btn-import">＋ Nhập đề thi ngay</button>' +
        '</div>';
      const emptyBtn = $("empty-btn-import");
      if (emptyBtn) {
        emptyBtn.addEventListener("click", openImportExamModal);
      }
      return;
    }

    if (filteredExams.length === 0) {
      container.innerHTML =
        '<div class="empty-state">' +
          '<div class="empty-state-icon">🔍</div>' +
          '<h3>Không tìm thấy đề thi phù hợp</h3>' +
          '<p>Thử xóa bộ lọc tìm kiếm hoặc chọn môn học khác.</p>' +
        '</div>';
      return;
    }

    // Group by subject
    const groups = new Map();
    filteredExams.forEach(function (exam) {
      if (!groups.has(exam.subject)) groups.set(exam.subject, []);
      groups.get(exam.subject).push(exam);
    });

    Array.from(groups.keys())
      .sort(function (a, b) {
        return a.localeCompare(b, "vi");
      })
      .forEach(function (subj) {
        const list = groups.get(subj);
        const section = document.createElement("div");
        section.className = "subject-section";

        const heading = document.createElement("h2");
        heading.className = "subject-heading";
        heading.innerHTML =
          '<span class="subject-dot"></span>' +
          '<span>' + escapeHtml(subj) + '</span>' +
          '<span class="badge badge-neutral">' + list.length + ' đề</span>';
        section.appendChild(heading);

        const grid = document.createElement("div");
        grid.className = "exam-grid";

        list.forEach(function (exam) {
          const qs = exam.questions || [];
          const mcqCount = qs.filter(function (q) { return q.type === "mcq"; }).length;
          const essayCount = qs.filter(function (q) { return q.type === "essay"; }).length;

          let masteredCount = 0;
          let bookmarkCount = 0;
          qs.forEach(function (q) {
            const st = app.stateMap.get(window.ExamDB.makeQuestionUid(exam.examId, q.id));
            if (!st) return;
            if (st.bookmarked) bookmarkCount++;
            if (q.type === "mcq" && st.lastMcqCorrect === true) masteredCount++;
            if (q.type === "essay" && st.essayRating === "mastered") masteredCount++;
          });
          const pct = qs.length > 0 ? Math.round((masteredCount / qs.length) * 100) : 0;
          const lastAtt = latestAttemptMap.get(exam.examId);

          const card = document.createElement("article");
          card.className = "exam-card";

          let lastScoreBadge = "";
          if (lastAtt) {
            if (lastAtt.mcqCount > 0) {
              const scorePct = Math.round((lastAtt.mcqCorrect / lastAtt.mcqCount) * 100);
              lastScoreBadge =
                '<span class="badge ' +
                (scorePct >= 70 ? "badge-success" : "badge-warning") +
                '">Lần gần nhất: ' + lastAtt.mcqCorrect + "/" + lastAtt.mcqCount + "</span>";
            } else {
              lastScoreBadge = '<span class="badge badge-neutral">Đã ôn gần đây</span>';
            }
          }

          card.innerHTML =
            '<div class="exam-card-head">' +
              '<div class="exam-card-title" data-action="open">' + escapeHtml(exam.title) + '</div>' +
            '</div>' +
            '<div class="exam-card-meta">' +
              '<span class="badge badge-primary">' + mcqCount + ' trắc nghiệm</span>' +
              '<span class="badge badge-purple">' + essayCount + ' tự luận</span>' +
              (bookmarkCount > 0 ? '<span class="badge badge-warning">★ ' + bookmarkCount + '</span>' : "") +
              lastScoreBadge +
            '</div>' +
            '<div class="exam-card-progress">' +
              '<div class="exam-card-progress-label">' +
                '<span>Tiến độ nắm vững</span>' +
                '<span><strong>' + masteredCount + '/' + qs.length + '</strong> (' + pct + '%)</span>' +
              '</div>' +
              '<div class="mini-progress"><div class="mini-progress-fill" style="width:' + pct + '%;"></div></div>' +
            '</div>' +
            '<div class="exam-card-footer">' +
              '<button type="button" class="btn btn-primary btn-sm" data-action="open">Ôn tập / Thi thử</button>' +
              '<div class="exam-card-footer-icons">' +
                '<button type="button" class="btn btn-sm" data-action="export" title="Xuất bộ đề này ra file JSON">⬇ JSON</button>' +
                '<button type="button" class="btn btn-sm btn-outline-danger" data-action="delete" title="Xóa đề thi">🗑</button>' +
              '</div>' +
            '</div>';

          card.querySelectorAll('[data-action="open"]').forEach(function (el) {
            el.addEventListener("click", function () {
              openStudySetupForExam(exam);
            });
          });

          card.querySelector('[data-action="export"]').addEventListener("click", function () {
            const payload = {
              subject: exam.subject,
              title: exam.title,
              questions: exam.questions
            };
            downloadJson(payload, slugify(exam.subject + "-" + exam.title) + ".json");
            showToast("Đã xuất đề thi ra file JSON!", "success");
          });

          card.querySelector('[data-action="delete"]').addEventListener("click", async function () {
            const ok = await confirmDialog(
              "Xóa bộ đề thi",
              'Bạn có chắc muốn xóa "' + exam.title + '"? Toàn bộ lịch sử và trạng thái đánh dấu của đề này cũng sẽ bị xóa.',
              "Xóa đề thi",
              "btn-danger"
            );
            if (!ok) return;
            await window.ExamDB.deleteExam(exam.examId);
            await loadAllData();
            renderDashboard();
            showToast("Đã xóa bộ đề thi.", "success");
          });

          grid.appendChild(card);
        });

        section.appendChild(grid);
        container.appendChild(section);
      });
  }

  /* --------------------------------------------------------------------------
     Import Exam Modal
     -------------------------------------------------------------------------- */
  function openImportExamModal() {
    $("import-validation-feedback").innerHTML = "";
    openModal("modal-import-exam");
  }

  function previewImportValidation(rawText) {
    const fb = $("import-validation-feedback");
    const trimmed = String(rawText || "").trim();
    if (!trimmed) {
      fb.innerHTML = "";
      return null;
    }
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      fb.innerHTML =
        '<div class="alert alert-danger"><strong>Lỗi cú pháp JSON:</strong> ' +
        escapeHtml(err.message) + "</div>";
      return null;
    }

    // Check if user pasted a full DB backup here
    if (parsed && parsed.app === window.ExamDB.BACKUP_APP_TAG && Array.isArray(parsed.exams)) {
      fb.innerHTML =
        '<div class="alert alert-warning">Đây là tệp <strong>sao lưu toàn bộ CSDL</strong>. Bạn có thể dùng nút <strong>Khôi phục (Import DB)</strong> trên thanh công cụ để giữ nguyên cả lịch sử &amp; dấu sao.</div>';
      return null;
    }

    const res = window.ExamDB.validateExamPayload(parsed);
    if (!res.valid) {
      fb.innerHTML =
        '<div class="alert alert-danger"><strong>Dữ liệu chưa đúng cấu trúc chuẩn:</strong><ul style="margin: 0.4rem 0 0 1.2rem;">' +
        res.errors.map(function (e) { return "<li>" + escapeHtml(e) + "</li>"; }).join("") +
        "</ul></div>";
      return null;
    }

    const totalQ = res.exams.reduce(function (sum, ex) { return sum + ex.questions.length; }, 0);
    const totalMcq = res.exams.reduce(function (sum, ex) {
      return sum + ex.questions.filter(function (q) { return q.type === "mcq"; }).length;
    }, 0);
    const totalEssay = totalQ - totalMcq;

    fb.innerHTML =
      '<div class="alert alert-success">✓ JSON hợp lệ: <strong>' + res.exams.length +
      " đề</strong> (" + totalQ + " câu: " + totalMcq + " trắc nghiệm, " + totalEssay + " tự luận).</div>";
    return res.exams;
  }

  function readJsonFile(file, onSuccess, onError) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
      onSuccess(String(reader.result || ""));
    };
    reader.onerror = function () {
      if (onError) onError("Không thể đọc tệp tin.");
    };
    reader.readAsText(file, "utf-8");
  }

  async function handleConfirmImportExam() {
    const raw = $("exam-json-textarea").value;
    const validExams = previewImportValidation(raw);
    if (!validExams) {
      if (!raw.trim()) {
        $("import-validation-feedback").innerHTML =
          '<div class="alert alert-danger">Vui lòng tải lên tệp .json hoặc dán chuỗi JSON trước khi lưu.</div>';
      }
      return;
    }

    try {
      await window.ExamDB.saveExams(validExams, true);
      $("exam-json-textarea").value = "";
      $("exam-file-input").value = "";
      closeModal("modal-import-exam");
      await loadAllData();
      renderDashboard();
      showToast("Đã nhập thành công " + validExams.length + " bộ đề thi!", "success");
    } catch (err) {
      $("import-validation-feedback").innerHTML =
        '<div class="alert alert-danger">' + escapeHtml(err.message || err) + "</div>";
    }
  }

  /* --------------------------------------------------------------------------
     Export / Restore Full IndexedDB
     -------------------------------------------------------------------------- */
  async function handleExportDB() {
    try {
      const backup = await window.ExamDB.exportDatabase();
      const dateStr = new Date().toISOString().slice(0, 10);
      downloadJson(backup, "onthi-backup-" + dateStr + ".json");
      showToast(
        "Đã sao lưu " + backup.exams.length + " đề thi & " + backup.history.length + " lượt làm bài!",
        "success"
      );
    } catch (err) {
      showToast("Lỗi sao lưu: " + (err.message || err), "danger");
    }
  }

  function openImportDBModal() {
    app.pendingRestorePayload = null;
    $("db-file-input").value = "";
    $("db-file-selected-name").textContent = "Chưa chọn tệp nào";
    $("import-db-feedback").innerHTML = "";
    $("btn-confirm-import-db").disabled = true;
    openModal("modal-import-db");
  }

  function handleDbFileSelected(file) {
    if (!file) return;
    $("db-file-selected-name").textContent = "Đã chọn: " + file.name;
    readJsonFile(
      file,
      function (text) {
        try {
          const parsed = JSON.parse(text);
          if (!Array.isArray(parsed.exams) && Array.isArray(parsed.questions) && parsed.subject) {
            app.pendingRestorePayload = null;
            $("btn-confirm-import-db").disabled = true;
            $("import-db-feedback").innerHTML =
              '<div class="alert alert-warning">Đây là tệp <strong>đề thi đơn lẻ</strong>, không phải tệp sao lưu toàn bộ CSDL. ' +
              '<button type="button" class="btn btn-sm btn-primary" id="btn-switch-to-exam-import" style="margin-top:0.5rem;">Chuyển sang Nhập đề thi</button></div>';
            const sw = $("btn-switch-to-exam-import");
            if (sw) {
              sw.addEventListener("click", function () {
                closeModal("modal-import-db");
                $("exam-json-textarea").value = text;
                openImportExamModal();
                previewImportValidation(text);
              });
            }
            return;
          }
          if (!Array.isArray(parsed.exams)) {
            throw new Error('Tệp sao lưu thiếu mảng "exams".');
          }
          app.pendingRestorePayload = parsed;
          $("btn-confirm-import-db").disabled = false;
          const stCount = Array.isArray(parsed.questionStates) ? parsed.questionStates.length : 0;
          const hCount = Array.isArray(parsed.history) ? parsed.history.length : 0;
          $("import-db-feedback").innerHTML =
            '<div class="alert alert-success">✓ Đã đọc tệp sao lưu: <strong>' + parsed.exams.length +
            " đề thi</strong>, " + stCount + " trạng thái câu hỏi, " + hCount + " lịch sử làm bài.</div>";
        } catch (err) {
          app.pendingRestorePayload = null;
          $("btn-confirm-import-db").disabled = true;
          $("import-db-feedback").innerHTML =
            '<div class="alert alert-danger">Tệp không hợp lệ: ' + escapeHtml(err.message || err) + "</div>";
        }
      },
      function (errMsg) {
        $("import-db-feedback").innerHTML = '<div class="alert alert-danger">' + escapeHtml(errMsg) + "</div>";
      }
    );
  }

  async function handleConfirmImportDB() {
    if (!app.pendingRestorePayload) return;
    const modeRadio = document.querySelector('input[name="restore-mode"]:checked');
    const replaceAll = modeRadio && modeRadio.value === "replace";

    if (replaceAll) {
      const ok = await confirmDialog(
        "Xác nhận ghi đè toàn bộ CSDL",
        "Toàn bộ đề thi, dấu sao và lịch sử hiện tại sẽ bị thay thế hoàn toàn bởi tệp sao lưu. Tiếp tục?",
        "Ghi đè dữ liệu",
        "btn-danger"
      );
      if (!ok) return;
    }

    try {
      const stats = await window.ExamDB.importDatabase(app.pendingRestorePayload, replaceAll);
      closeModal("modal-import-db");
      await loadAllData();
      renderDashboard();
      showToast(
        "Đã khôi phục " + stats.examsCount + " đề thi & " + stats.historyCount + " lượt làm bài!",
        "success"
      );
    } catch (err) {
      $("import-db-feedback").innerHTML =
        '<div class="alert alert-danger">' + escapeHtml(err.message || err) + "</div>";
    }
  }

  /* --------------------------------------------------------------------------
     History & Smart Review List Modals
     -------------------------------------------------------------------------- */
  function openHistoryModal() {
    const body = $("history-modal-body");
    if (app.history.length === 0) {
      body.innerHTML =
        '<div class="empty-state" style="padding:2rem 1rem;">' +
          '<div class="empty-state-icon">📊</div>' +
          '<h3>Chưa có lịch sử làm bài</h3>' +
          '<p>Hoàn thành một phiên Luyện tập hoặc Thi thử để lưu lại kết quả tại đây.</p>' +
        '</div>';
    } else {
      let rows = "";
      app.history.forEach(function (h) {
        const modeBadge = h.mode === "mock"
          ? '<span class="badge badge-warning">Thi thử</span>'
          : '<span class="badge badge-primary">Luyện tập</span>';
        const mcqText = h.mcqCount > 0 ? h.mcqCorrect + "/" + h.mcqCount : "—";
        const r = h.essayRatings || {};
        const essayText = h.essayCount > 0
          ? "✓" + (r.mastered || 0) + " / ↻" + (r.review || 0) + " / ✕" + (r.forgot || 0)
          : "—";
        rows +=
          "<tr>" +
            "<td>" + escapeHtml(formatDateTime(h.completedAt)) + "</td>" +
            "<td><strong>" + escapeHtml(h.examTitle || "—") + '</strong><div style="font-size:0.75rem;color:var(--text-muted);">' + escapeHtml(h.subject || "") + "</div></td>" +
            "<td>" + modeBadge + "</td>" +
            "<td><strong>" + mcqText + "</strong></td>" +
            "<td>" + essayText + "</td>" +
            "<td>" + formatDuration(h.durationSeconds || 0) + "</td>" +
          "</tr>";
      });
      body.innerHTML =
        '<div class="history-table-wrap"><table class="history-table">' +
          "<thead><tr><th>Thời gian</th><th>Đề thi</th><th>Chế độ</th><th>Trắc nghiệm</th><th>Tự luận</th><th>Thời lượng</th></tr></thead>" +
          "<tbody>" + rows + "</tbody>" +
        "</table></div>";
    }
    openModal("modal-history");
  }

  function openReviewListModal() {
    renderReviewListModal();
    openModal("modal-review-list");
  }

  function renderReviewListModal() {
    const body = $("review-list-body");
    const items = app.smartReview.items;
    $("btn-review-list-start").disabled = items.length === 0;

    if (items.length === 0) {
      body.innerHTML =
        '<div class="empty-state" style="padding:2rem 1rem;">' +
          '<div class="empty-state-icon">🎉</div>' +
          '<h3>Tuyệt vời! Không còn câu nào cần ôn lại</h3>' +
          '<p>Bạn đã nắm vững toàn bộ câu hỏi hoặc chưa đánh dấu câu nào.</p>' +
        '</div>';
      return;
    }

    const wrap = document.createElement("div");
    wrap.className = "review-list";

    items.forEach(function (it) {
      const div = document.createElement("div");
      div.className = "review-item";

      const badges = [];
      badges.push(
        it.question.type === "mcq"
          ? '<span class="badge badge-primary">Trắc nghiệm</span>'
          : '<span class="badge badge-purple">Tự luận</span>'
      );
      if (it.reasons.wrongMcq) {
        badges.push('<span class="badge badge-danger">✕ Chọn sai</span>');
      }
      if (it.reasons.weakEssay) {
        badges.push(
          it.state.essayRating === "forgot"
            ? '<span class="badge badge-danger">✕ Chưa nhớ</span>'
            : '<span class="badge badge-warning">↻ Cần ôn lại</span>'
        );
      }
      if (it.reasons.bookmarked) {
        badges.push('<span class="badge badge-warning">★ Đánh dấu sao</span>');
      }

      const plainPreview = String(it.question.question || "").slice(0, 180) +
        (String(it.question.question || "").length > 180 ? "..." : "");

      div.innerHTML =
        '<div class="review-item-head">' +
          '<div style="display:flex;gap:0.35rem;flex-wrap:wrap;align-items:center;">' + badges.join("") + "</div>" +
          '<div style="display:flex;gap:0.35rem;">' +
            '<span style="font-size:0.75rem;color:var(--text-muted);align-self:center;">' + escapeHtml(it.subject) + "</span>" +
            '<button type="button" class="btn btn-sm" data-action="clear-flag" title="Đánh dấu đã nắm vững và gỡ khỏi danh sách ôn">✓ Đã ổn</button>' +
          "</div>" +
        "</div>" +
        '<div class="review-item-q academic-content">' + window.AcademicRenderer.renderInline(plainPreview) + "</div>";

      div.querySelector('[data-action="clear-flag"]').addEventListener("click", async function () {
        const patch = { bookmarked: false };
        if (it.question.type === "mcq") patch.lastMcqCorrect = true;
        else patch.essayRating = "mastered";
        await window.ExamDB.upsertQuestionState(it.examId, it.question.id, it.question.type, patch);
        await loadAllData();
        renderDashboard();
        renderReviewListModal();
        showToast("Đã gỡ câu hỏi khỏi danh sách cần ôn.", "success");
      });

      wrap.appendChild(div);
    });

    body.innerHTML = "";
    body.appendChild(wrap);
  }

  /* --------------------------------------------------------------------------
     Pre-Study Setup Modal (Normal Exam & Smart Review)
     -------------------------------------------------------------------------- */
  function openStudySetupForExam(exam) {
    app.setupContext = { kind: "exam", exam: exam };
    app.setupMode = "practice";
    app.setupTypeFilter = "all";

    $("modal-setup-title").textContent = "Tùy chọn làm bài";
    $("setup-subtitle").innerHTML =
      "<strong>" + escapeHtml(exam.subject) + "</strong> — " + escapeHtml(exam.title);
    $("setup-smart-filters").classList.add("hidden");
    $("opt-shuffle-questions").checked = false;
    $("opt-shuffle-options").checked = false;
    $("setup-duration-input").value = Math.max(10, Math.min(90, (exam.questions || []).length * 2));

    syncSetupModalUI();
    openModal("modal-study-setup");
  }

  function openStudySetupForSmartReview() {
    app.setupContext = { kind: "smart" };
    app.setupMode = "practice";
    app.setupTypeFilter = "all";

    $("modal-setup-title").textContent = "Ôn tập thông minh: Câu làm sai & Cần ôn lại";
    $("setup-subtitle").textContent =
      "Luyện tập lại các câu hỏi bạn từng chọn sai, chưa nhớ hoặc đánh dấu sao.";
    $("setup-smart-filters").classList.remove("hidden");

    // Populate subject filter
    const sel = $("setup-smart-subject");
    sel.innerHTML = '<option value="__ALL__">Tất cả các môn</option>';
    const subjSet = new Set();
    app.smartReview.items.forEach(function (it) { subjSet.add(it.subject); });
    Array.from(subjSet).sort(function (a, b) { return a.localeCompare(b, "vi"); }).forEach(function (s) {
      const opt = document.createElement("option");
      opt.value = s;
      opt.textContent = s;
      sel.appendChild(opt);
    });

    $("opt-smart-wrong").checked = true;
    $("opt-smart-weak").checked = true;
    $("opt-smart-bookmark").checked = true;
    $("opt-shuffle-questions").checked = true;
    $("opt-shuffle-options").checked = false;
    $("setup-duration-input").value = 20;

    syncSetupModalUI();
    openModal("modal-study-setup");
  }

  function getSetupCandidateItems() {
    if (!app.setupContext) return [];
    if (app.setupContext.kind === "exam") {
      const ex = app.setupContext.exam;
      return (ex.questions || []).map(function (q) {
        return { examId: ex.examId, examTitle: ex.title, subject: ex.subject, question: q };
      });
    }

    const subj = $("setup-smart-subject").value;
    const incWrong = $("opt-smart-wrong").checked;
    const incWeak = $("opt-smart-weak").checked;
    const incBm = $("opt-smart-bookmark").checked;

    return app.smartReview.items
      .filter(function (it) {
        if (subj !== "__ALL__" && it.subject !== subj) return false;
        return (
          (incWrong && it.reasons.wrongMcq) ||
          (incWeak && it.reasons.weakEssay) ||
          (incBm && it.reasons.bookmarked)
        );
      })
      .map(function (it) {
        return {
          examId: it.examId,
          examTitle: it.examTitle,
          subject: it.subject,
          question: it.question
        };
      });
  }

  function syncSetupModalUI() {
    $("mode-card-practice").classList.toggle("active", app.setupMode === "practice");
    $("mode-card-mock").classList.toggle("active", app.setupMode === "mock");
    $("setup-duration-group").classList.toggle("hidden", app.setupMode !== "mock");

    const candidates = getSetupCandidateItems();
    const mcqCount = candidates.filter(function (c) { return c.question.type === "mcq"; }).length;
    const essayCount = candidates.filter(function (c) { return c.question.type === "essay"; }).length;

    $("qfilter-count-all").textContent = candidates.length + " câu";
    $("qfilter-count-mcq").textContent = mcqCount + " câu";
    $("qfilter-count-essay").textContent = essayCount + " câu";

    ["all", "mcq", "essay"].forEach(function (f) {
      $("qfilter-" + f).classList.toggle("active", app.setupTypeFilter === f);
    });

    const finalCount = app.setupTypeFilter === "all"
      ? candidates.length
      : app.setupTypeFilter === "mcq"
        ? mcqCount
        : essayCount;

    const warn = $("setup-warning");
    if (finalCount === 0) {
      warn.textContent = "Không có câu hỏi nào khớp với bộ lọc hiện tại. Hãy đổi loại câu hỏi hoặc nguồn câu.";
      warn.classList.remove("hidden");
      $("btn-launch-study").disabled = true;
    } else {
      warn.classList.add("hidden");
      $("btn-launch-study").disabled = false;
    }
  }

  function launchStudySessionFromSetup() {
    const candidates = getSetupCandidateItems();
    const filtered = candidates.filter(function (c) {
      if (app.setupTypeFilter === "all") return true;
      return c.question.type === app.setupTypeFilter;
    });

    if (filtered.length === 0) {
      syncSetupModalUI();
      return;
    }

    const shuffleQ = $("opt-shuffle-questions").checked;
    const shuffleOpts = $("opt-shuffle-options").checked;
    const durationMins = Math.max(1, Math.min(300, parseInt($("setup-duration-input").value, 10) || 30));

    const isSmart = app.setupContext.kind === "smart";
    const title = isSmart
      ? "Ôn tập thông minh: Câu làm sai & Cần ôn lại"
      : app.setupContext.exam.title;
    const subject = isSmart
      ? ($("setup-smart-subject").value === "__ALL__" ? "Nhiều môn học" : $("setup-smart-subject").value)
      : app.setupContext.exam.subject;
    const examId = isSmart ? "__SMART__" : app.setupContext.exam.examId;

    closeModal("modal-study-setup");
    startStudySession({
      examId: examId,
      title: title,
      subject: subject,
      mode: app.setupMode,
      durationSeconds: durationMins * 60,
      shuffleQuestions: shuffleQ,
      shuffleOptions: shuffleOpts,
      items: filtered
    });
  }

  /* --------------------------------------------------------------------------
     Study Room Engine
     -------------------------------------------------------------------------- */
  function startStudySession(config) {
    stopTimer();

    let ordered = config.items.slice();
    if (config.shuffleQuestions) {
      ordered = shuffleArray(ordered);
    }

    const sessionItems = ordered.map(function (it) {
      const q = it.question;
      const st = app.stateMap.get(window.ExamDB.makeQuestionUid(it.examId, q.id));

      let options = null;
      if (q.type === "mcq") {
        const mapped = (q.options || []).map(function (text, origIdx) {
          return { origIdx: origIdx, text: text };
        });
        options = config.shuffleOptions ? shuffleArray(mapped) : mapped;
      }

      return {
        uid: window.ExamDB.makeQuestionUid(it.examId, q.id),
        examId: it.examId,
        examTitle: it.examTitle,
        subject: it.subject,
        question: q,
        displayOptions: options, // [{ origIdx, text }] for MCQ
        selectedOrigIndices: [],
        practiceChecked: false,
        essayDraft: st && st.lastEssayDraft ? st.lastEssayDraft : "",
        showSample: false,
        essayRating: null, // rating assigned during this session
        bookmarked: Boolean(st && st.bookmarked)
      };
    });

    app.session = {
      examId: config.examId,
      title: config.title,
      subject: config.subject,
      mode: config.mode, // 'practice' | 'mock'
      items: sessionItems,
      currentIndex: 0,
      submitted: false,
      startedAt: Date.now(),
      durationLimitSeconds: config.mode === "mock" ? config.durationSeconds : 0,
      elapsedSeconds: 0,
      remainingSeconds: config.mode === "mock" ? config.durationSeconds : 0
    };

    $("dashboard-view").classList.add("hidden");
    $("study-view").classList.remove("hidden");
    $("study-results-panel").classList.add("hidden");

    $("study-exam-title").textContent = app.session.title;
    const modeBadge = $("study-mode-badge");
    modeBadge.textContent = app.session.mode === "mock" ? "Thi thử" : "Luyện tập";
    modeBadge.className = "badge " + (app.session.mode === "mock" ? "badge-warning" : "badge-primary");
    $("btn-study-submit").textContent = app.session.mode === "mock" ? "Nộp bài" : "Kết thúc & Lưu";
    $("btn-study-submit").classList.remove("hidden");

    startTimer();
    renderStudyRoom();
    window.scrollTo(0, 0);
  }

  function startTimer() {
    stopTimer();
    updateTimerDisplay();
    app.timerInterval = setInterval(function () {
      if (!app.session || app.session.submitted) {
        stopTimer();
        return;
      }
      app.session.elapsedSeconds++;
      if (app.session.mode === "mock") {
        app.session.remainingSeconds = Math.max(
          0,
          app.session.durationLimitSeconds - app.session.elapsedSeconds
        );
        updateTimerDisplay();
        if (app.session.remainingSeconds <= 0) {
          showToast("Hết giờ làm bài! Hệ thống đang tự động nộp bài.", "warning");
          submitStudySession(true);
        }
      } else {
        updateTimerDisplay();
      }
    }, 1000);
  }

  function stopTimer() {
    if (app.timerInterval) {
      clearInterval(app.timerInterval);
      app.timerInterval = null;
    }
  }

  function updateTimerDisplay() {
    if (!app.session) return;
    const pill = $("study-timer");
    const txt = $("study-timer-text");
    if (app.session.mode === "mock") {
      txt.textContent = formatDuration(app.session.remainingSeconds);
      pill.classList.toggle("urgent", !app.session.submitted && app.session.remainingSeconds <= 60);
    } else {
      txt.textContent = formatDuration(app.session.elapsedSeconds);
      pill.classList.remove("urgent");
    }
  }

  function getCorrectOrigIndices(q) {
    if (Array.isArray(q.answer)) {
      return Array.from(new Set(q.answer)).sort(function (a, b) {
        return a - b;
      });
    }
    return [q.answer];
  }

  function isMultiAnswerMcq(q) {
    return Boolean(q && q.type === "mcq" && (q.multiple || (Array.isArray(q.answer) && q.answer.length > 1)));
  }

  function isMcqItemCorrect(item) {
    const expected = getCorrectOrigIndices(item.question);
    const chosen = Array.from(new Set(item.selectedOrigIndices || [])).sort(function (a, b) {
      return a - b;
    });
    if (chosen.length !== expected.length) return false;
    return expected.every(function (v, idx) {
      return chosen[idx] === v;
    });
  }

  function optionLetter(dispIdx) {
    return LETTERS[dispIdx] || String.fromCharCode(65 + dispIdx);
  }

  function getSessionItemCompletion(item) {
    if (item.question.type === "mcq") {
      return item.selectedOrigIndices.length > 0;
    }
    return Boolean((item.essayDraft && item.essayDraft.trim()) || item.essayRating);
  }

  function renderStudyRoom() {
    if (!app.session) return;
    const s = app.session;
    const item = s.items[s.currentIndex];
    const q = item.question;
    const total = s.items.length;

    // Progress bar
    const doneCount = s.items.filter(getSessionItemCompletion).length;
    const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;
    $("study-progress-text").textContent = "Đã làm " + doneCount + "/" + total + " câu";
    $("study-progress-bar").style.width = pct + "%";
    $("palette-summary-badge").textContent = doneCount + "/" + total;

    // Question meta
    const isMulti = isMultiAnswerMcq(q);
    $("q-number-label").textContent = "Câu " + (s.currentIndex + 1) + " / " + total;
    const typeBadge = $("q-type-badge");
    typeBadge.textContent = q.type === "mcq"
      ? (isMulti ? "Trắc nghiệm (Chọn nhiều)" : "Trắc nghiệm")
      : "Tự luận";
    typeBadge.className = "badge " + (q.type === "mcq" ? "badge-primary" : "badge-purple");
    $("q-origin-badge").textContent = item.subject;

    // Bookmark button
    const bmBtn = $("btn-bookmark-toggle");
    bmBtn.classList.toggle("active", item.bookmarked);
    $("bookmark-icon").textContent = item.bookmarked ? "★" : "☆";
    $("bookmark-text").textContent = item.bookmarked ? "Đã đánh dấu" : "Đánh dấu sao";

    // Question prompt
    $("q-prompt-area").innerHTML = window.AcademicRenderer.render(q.question);

    const explainPanel = $("explanation-panel");
    const explainContent = $("explanation-content");
    const hasExplanation = Boolean(q.explanation && q.explanation.trim());
    let showExplanationNow = false;

    if (q.type === "mcq") {
      $("mcq-area").classList.remove("hidden");
      $("essay-area").classList.add("hidden");

      const revealAnswer = (s.mode === "practice" && item.practiceChecked) || s.submitted;
      const correctIndices = getCorrectOrigIndices(q);
      const multiHint = $("mcq-multi-hint");
      if (isMulti) {
        multiHint.classList.remove("hidden");
        multiHint.textContent =
          s.mode === "practice" && !revealAnswer
            ? "☑ Chọn tất cả các đáp án đúng rồi bấm \"Kiểm tra đáp án\" (hoặc Enter)"
            : "☑ Câu hỏi có thể có nhiều đáp án đúng (" + correctIndices.length + " đáp án)";
      } else {
        multiHint.classList.add("hidden");
      }

      const listEl = $("mcq-options-list");
      listEl.innerHTML = "";

      item.displayOptions.forEach(function (opt, dispIdx) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "option-item" + (isMulti ? " multi-option" : "");

        const isSelected = item.selectedOrigIndices.indexOf(opt.origIdx) !== -1;
        const isCorrectOpt = correctIndices.indexOf(opt.origIdx) !== -1;
        let extraBadge = "";

        if (revealAnswer) {
          if (isCorrectOpt && isSelected) {
            btn.classList.add("correct");
          } else if (isCorrectOpt && !isSelected) {
            btn.classList.add("correct");
            btn.classList.add("correct-missed");
            if (isMulti && item.selectedOrigIndices.length > 0) {
              extraBadge = '<span class="badge badge-success">Thiếu</span>';
            }
          } else if (isSelected && !isCorrectOpt) {
            btn.classList.add("wrong");
          }
          btn.disabled = true;
        } else if (isSelected) {
          btn.classList.add("selected");
        }

        const letter = optionLetter(dispIdx);
        btn.innerHTML =
          '<span class="option-key">' + letter + "</span>" +
          '<span class="option-content academic-content">' + window.AcademicRenderer.renderInline(opt.text) + "</span>" +
          extraBadge +
          (dispIdx < 9 ? '<span class="option-hint-num">' + (dispIdx + 1) + "</span>" : "");

        btn.addEventListener("click", function () {
          selectMcqOption(dispIdx);
        });

        listEl.appendChild(btn);
      });

      const showCheckRow = isMulti && s.mode === "practice" && !item.practiceChecked && !s.submitted;
      $("mcq-check-row").classList.toggle("hidden", !showCheckRow);
      $("btn-mcq-check").disabled = item.selectedOrigIndices.length === 0;

      const fbRow = $("mcq-feedback-row");
      const fbBadge = $("mcq-feedback-badge");
      if (revealAnswer) {
        fbRow.classList.remove("hidden");
        const isRight = isMcqItemCorrect(item);
        if (item.selectedOrigIndices.length === 0) {
          fbBadge.innerHTML = '<span class="badge badge-warning">Chưa chọn đáp án</span>';
        } else if (isRight) {
          fbBadge.innerHTML = '<span class="badge badge-success">✓ Chính xác!</span>';
        } else {
          const correctLetters = item.displayOptions
            .map(function (o, di) {
              return correctIndices.indexOf(o.origIdx) !== -1 ? optionLetter(di) : null;
            })
            .filter(Boolean)
            .join(", ");
          fbBadge.innerHTML =
            '<span class="badge badge-danger">✕ Chưa đúng — Đáp án đúng là ' + correctLetters + "</span>";
        }
        $("btn-mcq-retry").classList.toggle("hidden", !(s.mode === "practice" && !s.submitted));
        showExplanationNow = hasExplanation;
      } else {
        fbRow.classList.add("hidden");
      }
    } else {
      // Essay question
      $("mcq-area").classList.add("hidden");
      $("essay-area").classList.remove("hidden");

      const ta = $("essay-textarea");
      if (document.activeElement !== ta || ta.value !== item.essayDraft) {
        ta.value = item.essayDraft;
      }
      ta.readOnly = false;

      const sampleBtn = $("btn-toggle-sample-answer");
      const samplePanel = $("essay-sample-panel");
      const ratingSec = $("essay-rating-section");
      const mockHint = $("essay-mock-hint");

      const canRevealSample = s.mode === "practice" || s.submitted;
      if (!canRevealSample) {
        sampleBtn.classList.add("hidden");
        samplePanel.classList.add("hidden");
        ratingSec.classList.add("hidden");
        mockHint.textContent = "Đáp án mẫu & tự đánh giá sẽ mở sau khi bạn nộp bài thi thử.";
      } else {
        sampleBtn.classList.remove("hidden");
        mockHint.textContent = "";
        const isShown = s.submitted || item.showSample;
        sampleBtn.textContent = isShown ? "🙈 Ẩn đáp án mẫu" : "👁 Hiện đáp án mẫu";
        sampleBtn.classList.toggle("hidden", s.submitted);

        if (isShown) {
          samplePanel.classList.remove("hidden");
          $("essay-sample-content").innerHTML = window.AcademicRenderer.render(q.sample_answer || "");
          ratingSec.classList.remove("hidden");
          showExplanationNow = hasExplanation;
        } else {
          samplePanel.classList.add("hidden");
          ratingSec.classList.remove("hidden");
        }

        // Highlight active rating button
        document.querySelectorAll("#essay-rating-section .rate-btn").forEach(function (btn) {
          const r = btn.getAttribute("data-rating");
          btn.classList.toggle("active", item.essayRating === r);
        });
      }
    }

    if (showExplanationNow) {
      explainPanel.classList.remove("hidden");
      explainContent.innerHTML = window.AcademicRenderer.render(q.explanation);
    } else {
      explainPanel.classList.add("hidden");
    }

    // Navigation buttons
    $("btn-q-prev").disabled = s.currentIndex === 0;
    if (s.currentIndex === total - 1) {
      $("btn-q-next").textContent = s.submitted ? "Về đầu bài ↺" : "Hoàn tất →";
    } else {
      $("btn-q-next").textContent = "Câu tiếp theo →";
    }

    renderQuestionPalette();
  }

  function renderQuestionPalette() {
    if (!app.session) return;
    const s = app.session;
    const grid = $("palette-grid");
    grid.innerHTML = "";

    s.items.forEach(function (it, idx) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "palette-btn";
      if (idx === s.currentIndex) btn.classList.add("current");

      if (it.question.type === "mcq") {
        const revealed = (s.mode === "practice" && it.practiceChecked) || s.submitted;
        if (revealed && it.selectedOrigIndices.length > 0) {
          btn.classList.add(isMcqItemCorrect(it) ? "correct" : "wrong");
        } else if (revealed && it.selectedOrigIndices.length === 0) {
          btn.classList.add("wrong");
        } else if (it.selectedOrigIndices.length > 0) {
          btn.classList.add("answered");
        }
      } else {
        if (it.essayRating === "mastered") btn.classList.add("correct");
        else if (it.essayRating === "forgot") btn.classList.add("wrong");
        else if (it.essayRating === "review") btn.classList.add("review");
        else if (it.essayDraft && it.essayDraft.trim()) btn.classList.add("answered");
      }

      btn.textContent = String(idx + 1);
      if (it.bookmarked) {
        const star = document.createElement("span");
        star.className = "palette-star";
        star.textContent = "★";
        btn.appendChild(star);
      }

      btn.title = "Câu " + (idx + 1) + (it.bookmarked ? " (Đã đánh dấu sao)" : "");
      btn.addEventListener("click", function () {
        flushEssayDraftSave();
        s.currentIndex = idx;
        renderStudyRoom();
      });

      grid.appendChild(btn);
    });
  }

  async function selectMcqOption(dispIdx) {
    if (!app.session) return;
    const s = app.session;
    const item = s.items[s.currentIndex];
    if (item.question.type !== "mcq") return;
    if (s.submitted) return;
    if (s.mode === "practice" && item.practiceChecked) return;
    const opt = item.displayOptions[dispIdx];
    if (!opt) return;

    if (isMultiAnswerMcq(item.question)) {
      const pos = item.selectedOrigIndices.indexOf(opt.origIdx);
      if (pos >= 0) item.selectedOrigIndices.splice(pos, 1);
      else item.selectedOrigIndices.push(opt.origIdx);
      renderStudyRoom();
      return;
    }

    item.selectedOrigIndices = [opt.origIdx];

    if (s.mode === "practice") {
      item.practiceChecked = true;
      const isCorrect = isMcqItemCorrect(item);
      const updated = await window.ExamDB.recordMcqOutcome(
        item.examId,
        item.question.id,
        isCorrect
      );
      app.stateMap.set(updated.uid, updated);
    }

    renderStudyRoom();
  }

  async function checkCurrentMultiMcq() {
    if (!app.session) return;
    const s = app.session;
    const item = s.items[s.currentIndex];
    if (item.question.type !== "mcq" || !isMultiAnswerMcq(item.question)) return;
    if (s.submitted || s.mode !== "practice" || item.practiceChecked) return;
    if (item.selectedOrigIndices.length === 0) return;

    item.practiceChecked = true;
    const isCorrect = isMcqItemCorrect(item);
    const updated = await window.ExamDB.recordMcqOutcome(
      item.examId,
      item.question.id,
      isCorrect
    );
    app.stateMap.set(updated.uid, updated);
    renderStudyRoom();
  }

  function retryCurrentMcq() {
    if (!app.session || app.session.submitted) return;
    const item = app.session.items[app.session.currentIndex];
    if (item.question.type !== "mcq") return;
    item.selectedOrigIndices = [];
    item.practiceChecked = false;
    renderStudyRoom();
  }

  async function toggleBookmarkCurrent() {
    if (!app.session) return;
    const item = app.session.items[app.session.currentIndex];
    item.bookmarked = !item.bookmarked;
    const updated = await window.ExamDB.upsertQuestionState(
      item.examId,
      item.question.id,
      item.question.type,
      { bookmarked: item.bookmarked }
    );
    app.stateMap.set(updated.uid, updated);
    renderStudyRoom();
    showToast(
      item.bookmarked ? "★ Đã đánh dấu sao câu hỏi này." : "Đã bỏ đánh dấu sao.",
      item.bookmarked ? "warning" : ""
    );
  }

  function scheduleEssayDraftSave(text) {
    if (!app.session) return;
    const item = app.session.items[app.session.currentIndex];
    item.essayDraft = text;
    $("essay-save-indicator").textContent = "Đang lưu...";
    if (app.draftSaveTimeout) clearTimeout(app.draftSaveTimeout);
    app.draftSaveTimeout = setTimeout(function () {
      flushEssayDraftSave();
    }, 350);
  }

  async function flushEssayDraftSave() {
    if (app.draftSaveTimeout) {
      clearTimeout(app.draftSaveTimeout);
      app.draftSaveTimeout = null;
    }
    if (!app.session) return;
    const item = app.session.items[app.session.currentIndex];
    if (!item || item.question.type !== "essay") return;
    const updated = await window.ExamDB.upsertQuestionState(
      item.examId,
      item.question.id,
      "essay",
      { lastEssayDraft: item.essayDraft }
    );
    app.stateMap.set(updated.uid, updated);
    const ind = $("essay-save-indicator");
    if (ind) ind.textContent = "✓ Đã lưu nháp";
    renderQuestionPalette();
  }

  async function rateCurrentEssay(rating) {
    if (!app.session) return;
    const item = app.session.items[app.session.currentIndex];
    if (item.question.type !== "essay") return;
    item.essayRating = rating;
    const updated = await window.ExamDB.upsertQuestionState(
      item.examId,
      item.question.id,
      "essay",
      { essayRating: rating, lastEssayDraft: item.essayDraft }
    );
    app.stateMap.set(updated.uid, updated);
    renderStudyRoom();

    if (app.session.submitted) {
      renderResultsPanel();
    }

    const labels = {
      mastered: "Đã đánh dấu: Đã thuộc ✓",
      review: "Đã thêm vào mục Cần ôn lại ↻",
      forgot: "Đã thêm vào mục Chưa nhớ / Cần ôn lại ✕"
    };
    showToast(labels[rating] || "Đã lưu đánh giá.", rating === "mastered" ? "success" : "warning");
  }

  async function submitStudySession(skipConfirm) {
    if (!app.session || app.session.submitted) return;
    await flushEssayDraftSave();

    if (!skipConfirm) {
      const unanswered = app.session.items.filter(function (it) {
        return !getSessionItemCompletion(it);
      }).length;
      const msg =
        app.session.mode === "mock"
          ? (unanswered > 0
              ? "Bạn còn " + unanswered + " câu chưa hoàn thành. Bạn có chắc muốn nộp bài thi thử ngay?"
              : "Bạn có chắc muốn nộp bài thi thử để chấm điểm và xem đáp án?")
          : "Kết thúc buổi luyện tập và lưu kết quả vào lịch sử?";
      const ok = await confirmDialog("Hoàn thành bài làm", msg, "Nộp bài / Lưu", "btn-primary");
      if (!ok) return;
    }

    app.session.submitted = true;
    stopTimer();

    // Persist MCQ outcomes for mock exam (practice mode already persisted per question)
    let mcqCount = 0;
    let mcqCorrect = 0;
    let essayCount = 0;
    const essayRatings = { mastered: 0, review: 0, forgot: 0, unrated: 0 };

    for (let i = 0; i < app.session.items.length; i++) {
      const it = app.session.items[i];
      if (it.question.type === "mcq") {
        mcqCount++;
        const isCorrect = isMcqItemCorrect(it);
        if (isCorrect) mcqCorrect++;
        if (app.session.mode === "mock") {
          const updated = await window.ExamDB.recordMcqOutcome(it.examId, it.question.id, isCorrect);
          app.stateMap.set(updated.uid, updated);
        }
      } else {
        essayCount++;
        it.showSample = true;
        if (it.essayRating && essayRatings[it.essayRating] !== undefined) {
          essayRatings[it.essayRating]++;
        } else {
          essayRatings.unrated++;
        }
      }
    }

    // Save attempt to history
    await window.ExamDB.recordAttempt({
      examId: app.session.examId,
      examTitle: app.session.title,
      subject: app.session.subject,
      mode: app.session.mode,
      totalQuestions: app.session.items.length,
      mcqCount: mcqCount,
      mcqCorrect: mcqCorrect,
      essayCount: essayCount,
      essayRatings: essayRatings,
      durationSeconds: app.session.elapsedSeconds
    });

    await loadAllData();
    $("btn-study-submit").classList.add("hidden");
    renderResultsPanel();
    renderStudyRoom();
    window.scrollTo({ top: 0, behavior: "smooth" });
    showToast("Đã chấm điểm & lưu kết quả vào IndexedDB!", "success");
  }

  function renderResultsPanel() {
    if (!app.session || !app.session.submitted) return;
    const panel = $("study-results-panel");
    panel.classList.remove("hidden");

    let mcqCount = 0;
    let mcqCorrect = 0;
    let essayCount = 0;
    const er = { mastered: 0, review: 0, forgot: 0, unrated: 0 };
    const weakItems = [];

    app.session.items.forEach(function (it) {
      if (it.question.type === "mcq") {
        mcqCount++;
        if (isMcqItemCorrect(it)) mcqCorrect++;
        else weakItems.push(it);
      } else {
        essayCount++;
        if (it.essayRating === "mastered") er.mastered++;
        else if (it.essayRating === "review") { er.review++; weakItems.push(it); }
        else if (it.essayRating === "forgot") { er.forgot++; weakItems.push(it); }
        else er.unrated++;
      }
    });

    const pct = mcqCount > 0 ? Math.round((mcqCorrect / mcqCount) * 100) : null;
    const score10 = mcqCount > 0 ? ((mcqCorrect / mcqCount) * 10).toFixed(2) : null;

    panel.innerHTML =
      '<div class="results-header">' +
        '<div>' +
          '<h2 style="font-size:1.18rem;">' + (app.session.mode === "mock" ? "🎉 Kết quả Thi thử" : "✅ Tổng kết Luyện tập") + "</h2>" +
          '<div style="font-size:0.84rem;color:var(--text-secondary);">Thời gian làm: ' + formatDuration(app.session.elapsedSeconds) +
          (essayCount > 0 ? " • Bạn có thể tự đánh giá các câu tự luận bên dưới để cập nhật mục Cần ôn lại." : "") +
          "</div>" +
        "</div>" +
      "</div>" +
      '<div class="results-score-grid">' +
        (mcqCount > 0
          ? '<div class="result-metric"><div class="result-metric-val" style="color:' + (pct >= 70 ? "var(--success)" : "var(--danger)") + ';">' + mcqCorrect + "/" + mcqCount + '</div><div class="result-metric-lbl">Trắc nghiệm đúng (' + pct + "% — " + score10 + "/10)</div></div>"
          : "") +
        (essayCount > 0
          ? '<div class="result-metric"><div class="result-metric-val" style="color:var(--purple);">' + essayCount + ' câu</div><div class="result-metric-lbl">Tự luận: ✓' + er.mastered + " • ↻" + er.review + " • ✕" + er.forgot + (er.unrated ? " • Chưa đánh giá: " + er.unrated : "") + "</div></div>"
          : "") +
        '<div class="result-metric"><div class="result-metric-val">' + formatDuration(app.session.elapsedSeconds) + '</div><div class="result-metric-lbl">Thời gian hoàn thành</div></div>' +
      "</div>" +
      '<div class="results-actions">' +
        (weakItems.length > 0
          ? '<button type="button" class="btn btn-primary btn-sm" id="btn-retry-weak-session">↻ Làm lại ' + weakItems.length + " câu sai / cần ôn</button>"
          : "") +
        '<button type="button" class="btn btn-sm" id="btn-results-home">← Quay về Trang chủ</button>' +
      "</div>";

    const retryBtn = $("btn-retry-weak-session");
    if (retryBtn) {
      retryBtn.addEventListener("click", function () {
        startStudySession({
          examId: app.session.examId,
          title: "Làm lại câu chưa đúng: " + app.session.title,
          subject: app.session.subject,
          mode: "practice",
          durationSeconds: 0,
          shuffleQuestions: true,
          shuffleOptions: false,
          items: weakItems.map(function (it) {
            return {
              examId: it.examId,
              examTitle: it.examTitle,
              subject: it.subject,
              question: it.question
            };
          })
        });
      });
    }

    $("btn-results-home").addEventListener("click", function () {
      exitStudyRoom(true);
    });
  }

  function navigateQuestion(delta) {
    if (!app.session) return;
    flushEssayDraftSave();
    const total = app.session.items.length;
    let next = app.session.currentIndex + delta;
    if (delta > 0 && next >= total) {
      if (!app.session.submitted) {
        submitStudySession(false);
        return;
      }
      next = 0;
    }
    if (next < 0) next = 0;
    app.session.currentIndex = next;
    renderStudyRoom();
  }

  async function exitStudyRoom(force) {
    if (app.session && !app.session.submitted && !force) {
      await flushEssayDraftSave();
      const ok = await confirmDialog(
        "Thoát phòng làm bài?",
        "Kết quả bài đang làm chưa được nộp vào lịch sử (các dấu sao, nháp tự luận và câu luyện tập đã chấm vẫn được lưu). Bạn muốn quay về Trang chủ?",
        "Thoát về Trang chủ",
        "btn-primary"
      );
      if (!ok) return;
    }
    stopTimer();
    await flushEssayDraftSave();
    app.session = null;
    $("study-view").classList.add("hidden");
    $("dashboard-view").classList.remove("hidden");
    await loadAllData();
    renderDashboard();
    window.scrollTo(0, 0);
  }

  /* --------------------------------------------------------------------------
     Global Keyboard Shortcuts (Study Room)
     -------------------------------------------------------------------------- */
  function handleKeyDown(e) {
    // Allow Escape to close modals or blur essay textarea
    if (e.key === "Escape") {
      if (isAnyModalOpen()) {
        if (!$("modal-confirm").classList.contains("hidden")) {
          resolveConfirm(false);
          return;
        }
        document.querySelectorAll(".modal-backdrop:not(.hidden)").forEach(function (m) {
          m.classList.add("hidden");
        });
        return;
      }
      const active = document.activeElement;
      if (active && (active.tagName === "TEXTAREA" || active.tagName === "INPUT")) {
        active.blur();
      }
      return;
    }

    if (!app.session || isAnyModalOpen()) return;
    if ($("study-view").classList.contains("hidden")) return;

    const target = e.target;
    const tag = target ? target.tagName : "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (target && target.isContentEditable)) {
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const key = e.key;

    // 1..9 select MCQ option
    if (/^[1-9]$/.test(key)) {
      const idx = parseInt(key, 10) - 1;
      const curItem = app.session.items[app.session.currentIndex];
      if (curItem && curItem.question.type === "mcq" && curItem.displayOptions && idx < curItem.displayOptions.length) {
        e.preventDefault();
        selectMcqOption(idx);
      }
      return;
    }

    // Enter or Space -> check multi-answer MCQ first (in practice mode), else next question
    if (key === "Enter" || key === " ") {
      // Avoid double-triggering when focus is specifically on a button with Enter/Space
      if (tag === "BUTTON" && target.id !== "btn-q-next" && target.classList.contains("option-item") === false) {
        return;
      }
      e.preventDefault();
      const curItem = app.session.items[app.session.currentIndex];
      if (
        curItem &&
        curItem.question.type === "mcq" &&
        isMultiAnswerMcq(curItem.question) &&
        app.session.mode === "practice" &&
        !app.session.submitted &&
        !curItem.practiceChecked &&
        curItem.selectedOrigIndices.length > 0
      ) {
        checkCurrentMultiMcq();
        return;
      }
      navigateQuestion(1);
      return;
    }

    if (key === "ArrowRight") {
      e.preventDefault();
      navigateQuestion(1);
      return;
    }

    if (key === "ArrowLeft") {
      e.preventDefault();
      navigateQuestion(-1);
      return;
    }

    if (key === "s" || key === "S" || key === "b" || key === "B") {
      e.preventDefault();
      toggleBookmarkCurrent();
    }
  }

  /* --------------------------------------------------------------------------
     Wire Event Listeners
     -------------------------------------------------------------------------- */
  function bindEvents() {
    // Theme toggles
    $("btn-theme-toggle-dash").addEventListener("click", toggleTheme);
    $("btn-theme-toggle-study").addEventListener("click", toggleTheme);

    // Brand click
    $("brand-home-btn").addEventListener("click", function () {
      app.selectedSubject = "__ALL__";
      app.searchQuery = "";
      $("search-input").value = "";
      renderDashboard();
    });

    // Search
    $("search-input").addEventListener("input", function (e) {
      app.searchQuery = e.target.value;
      renderDashboard();
    });

    // Topbar actions
    $("btn-open-history").addEventListener("click", openHistoryModal);
    $("btn-export-db").addEventListener("click", handleExportDB);
    $("btn-import-db").addEventListener("click", openImportDBModal);
    $("btn-open-import").addEventListener("click", openImportExamModal);

    // Template modal
    $("template-json-pre").textContent = window.SampleData.JSON_TEMPLATE_STRING;
    $("btn-open-template").addEventListener("click", function () {
      openModal("modal-template");
    });
    $("btn-import-show-template").addEventListener("click", function () {
      closeModal("modal-import-exam");
      openModal("modal-template");
    });
    $("btn-copy-template").addEventListener("click", function () {
      copyText(window.SampleData.JSON_TEMPLATE_STRING).then(function () {
        showToast("Đã sao chép mẫu JSON chuẩn!", "success");
      });
    });
    $("btn-template-to-import").addEventListener("click", function () {
      closeModal("modal-template");
      $("exam-json-textarea").value = window.SampleData.JSON_TEMPLATE_STRING;
      openImportExamModal();
      previewImportValidation(window.SampleData.JSON_TEMPLATE_STRING);
    });

    // Smart Review banner buttons
    $("btn-start-smart-review").addEventListener("click", openStudySetupForSmartReview);
    $("btn-view-review-list").addEventListener("click", openReviewListModal);
    $("btn-review-list-start").addEventListener("click", function () {
      closeModal("modal-review-list");
      openStudySetupForSmartReview();
    });

    // Import Exam Modal: dropzone & textarea
    const examDropzone = $("exam-file-dropzone");
    const examFileInput = $("exam-file-input");
    examDropzone.addEventListener("click", function () { examFileInput.click(); });
    examFileInput.addEventListener("change", function (e) {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      readJsonFile(f, function (text) {
        $("exam-json-textarea").value = text;
        previewImportValidation(text);
      });
    });
    ["dragover", "dragenter"].forEach(function (ev) {
      examDropzone.addEventListener(ev, function (e) {
        e.preventDefault();
        examDropzone.classList.add("dragover");
      });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      examDropzone.addEventListener(ev, function (e) {
        e.preventDefault();
        examDropzone.classList.remove("dragover");
      });
    });
    examDropzone.addEventListener("drop", function (e) {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!f) return;
      readJsonFile(f, function (text) {
        $("exam-json-textarea").value = text;
        previewImportValidation(text);
      });
    });
    $("exam-json-textarea").addEventListener("input", function (e) {
      previewImportValidation(e.target.value);
    });
    $("btn-confirm-import-exam").addEventListener("click", handleConfirmImportExam);

    // Import DB Modal: dropzone
    const dbDropzone = $("db-file-dropzone");
    const dbFileInput = $("db-file-input");
    dbDropzone.addEventListener("click", function () { dbFileInput.click(); });
    dbFileInput.addEventListener("change", function (e) {
      handleDbFileSelected(e.target.files && e.target.files[0]);
    });
    ["dragover", "dragenter"].forEach(function (ev) {
      dbDropzone.addEventListener(ev, function (e) {
        e.preventDefault();
        dbDropzone.classList.add("dragover");
      });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      dbDropzone.addEventListener(ev, function (e) {
        e.preventDefault();
        dbDropzone.classList.remove("dragover");
      });
    });
    dbDropzone.addEventListener("drop", function (e) {
      handleDbFileSelected(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]);
    });
    $("btn-confirm-import-db").addEventListener("click", handleConfirmImportDB);

    // Pre-Study Setup Modal
    $("mode-card-practice").addEventListener("click", function () {
      app.setupMode = "practice";
      syncSetupModalUI();
    });
    $("mode-card-mock").addEventListener("click", function () {
      app.setupMode = "mock";
      syncSetupModalUI();
    });
    document.querySelectorAll("[data-duration]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        $("setup-duration-input").value = btn.getAttribute("data-duration");
      });
    });
    ["all", "mcq", "essay"].forEach(function (f) {
      $("qfilter-" + f).addEventListener("click", function () {
        app.setupTypeFilter = f;
        syncSetupModalUI();
      });
    });
    ["setup-smart-subject", "opt-smart-wrong", "opt-smart-weak", "opt-smart-bookmark"].forEach(function (id) {
      $(id).addEventListener("change", syncSetupModalUI);
    });
    $("btn-launch-study").addEventListener("click", launchStudySessionFromSetup);

    // Study Room controls
    $("btn-study-exit").addEventListener("click", function () { exitStudyRoom(false); });
    $("btn-study-submit").addEventListener("click", function () { submitStudySession(false); });
    $("btn-bookmark-toggle").addEventListener("click", toggleBookmarkCurrent);
    $("btn-mcq-check").addEventListener("click", checkCurrentMultiMcq);
    $("btn-mcq-retry").addEventListener("click", retryCurrentMcq);
    $("btn-q-prev").addEventListener("click", function () { navigateQuestion(-1); });
    $("btn-q-next").addEventListener("click", function () { navigateQuestion(1); });

    $("essay-textarea").addEventListener("input", function (e) {
      scheduleEssayDraftSave(e.target.value);
    });
    $("essay-textarea").addEventListener("blur", function () {
      flushEssayDraftSave();
    });
    $("btn-toggle-sample-answer").addEventListener("click", function () {
      if (!app.session) return;
      const item = app.session.items[app.session.currentIndex];
      item.showSample = !item.showSample;
      renderStudyRoom();
    });
    document.querySelectorAll("#essay-rating-section .rate-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        rateCurrentEssay(btn.getAttribute("data-rating"));
      });
    });

    // Generic modal close buttons & backdrop click
    document.querySelectorAll("[data-close-modal]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        closeModal(btn.getAttribute("data-close-modal"));
      });
    });
    document.querySelectorAll(".modal-backdrop").forEach(function (backdrop) {
      backdrop.addEventListener("click", function (e) {
        if (e.target !== backdrop) return;
        if (backdrop.id === "modal-confirm") resolveConfirm(false);
        else backdrop.classList.add("hidden");
      });
    });

    // Confirm modal buttons
    $("btn-confirm-ok").addEventListener("click", function () { resolveConfirm(true); });
    $("btn-confirm-cancel").addEventListener("click", function () { resolveConfirm(false); });
    $("btn-confirm-close-x").addEventListener("click", function () { resolveConfirm(false); });

    // Global keyboard shortcuts
    document.addEventListener("keydown", handleKeyDown);
  }

  /* --------------------------------------------------------------------------
     Bootstrap
     -------------------------------------------------------------------------- */
  async function bootstrap() {
    applyTheme(document.documentElement.getAttribute("data-theme") || "light");
    bindEvents();

    try {
      await window.ExamDB.init();
      await seedStarterExamIfNeeded();
      await loadAllData();
      renderDashboard();
    } catch (err) {
      showToast("Không thể khởi tạo cơ sở dữ liệu: " + (err.message || err), "danger");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap);
  } else {
    bootstrap();
  }
})();
