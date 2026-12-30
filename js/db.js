/* ============================================================================
   IndexedDB Storage Layer (with localStorage fallback if IndexedDB blocked)
   Database: ExamPrepDB v1
   Stores:
     - exams (keyPath: 'examId')
     - questionStates (keyPath: 'uid', index: 'by_examId')
     - history (keyPath: 'attemptId', index: 'by_examId')
   ============================================================================ */
(function (global) {
  "use strict";

  const DB_NAME = "ExamPrepDB";
  const DB_VERSION = 1;
  const BACKUP_APP_TAG = "OnThiCuoiKy_IndexedDB_Backup";
  const FALLBACK_KEY = "onthi_fallback_db_v1";

  let dbInstance = null;
  let usingFallback = false;

  function genId(prefix) {
    return (
      prefix +
      "_" +
      Date.now().toString(36) +
      "_" +
      Math.random().toString(36).slice(2, 8)
    );
  }

  function makeQuestionUid(examId, questionId) {
    return String(examId) + "::" + String(questionId);
  }

  function computeNeedsReview(state) {
    if (!state) return false;
    const wrongMcq = state.type === "mcq" && state.lastMcqCorrect === false;
    const weakEssay =
      state.type === "essay" &&
      (state.essayRating === "review" || state.essayRating === "forgot");
    return Boolean(wrongMcq || weakEssay || state.bookmarked);
  }

  /* --------------------------------------------------------------------------
     LocalStorage Fallback Adapter (used ONLY if IndexedDB fails to open)
     -------------------------------------------------------------------------- */
  function readFallback() {
    try {
      const raw = global.localStorage.getItem(FALLBACK_KEY);
      if (!raw) return { exams: [], questionStates: [], history: [] };
      const parsed = JSON.parse(raw);
      return {
        exams: Array.isArray(parsed.exams) ? parsed.exams : [],
        questionStates: Array.isArray(parsed.questionStates) ? parsed.questionStates : [],
        history: Array.isArray(parsed.history) ? parsed.history : []
      };
    } catch (_) {
      return { exams: [], questionStates: [], history: [] };
    }
  }

  function writeFallback(data) {
    try {
      global.localStorage.setItem(FALLBACK_KEY, JSON.stringify(data));
    } catch (err) {
      throw new Error("Không thể lưu vào bộ nhớ cục bộ: " + (err.message || err));
    }
  }

  /* --------------------------------------------------------------------------
     IndexedDB Initialization
     -------------------------------------------------------------------------- */
  function init() {
    if (dbInstance || usingFallback) {
      return Promise.resolve({ usingFallback });
    }
    return new Promise(function (resolve) {
      if (!global.indexedDB) {
        usingFallback = true;
        resolve({ usingFallback: true });
        return;
      }
      let settled = false;
      function finish(fallback) {
        if (settled) return;
        settled = true;
        usingFallback = fallback;
        resolve({ usingFallback: fallback });
      }
      try {
        const req = global.indexedDB.open(DB_NAME, DB_VERSION);

        req.onupgradeneeded = function (event) {
          const db = event.target.result;
          if (!db.objectStoreNames.contains("exams")) {
            db.createObjectStore("exams", { keyPath: "examId" });
          }
          if (!db.objectStoreNames.contains("questionStates")) {
            const stateStore = db.createObjectStore("questionStates", {
              keyPath: "uid"
            });
            stateStore.createIndex("by_examId", "examId", { unique: false });
          }
          if (!db.objectStoreNames.contains("history")) {
            const histStore = db.createObjectStore("history", {
              keyPath: "attemptId"
            });
            histStore.createIndex("by_examId", "examId", { unique: false });
          }
        };

        req.onsuccess = function (event) {
          dbInstance = event.target.result;
          dbInstance.onversionchange = function () {
            dbInstance.close();
            dbInstance = null;
          };
          finish(false);
        };

        req.onerror = function () {
          finish(true);
        };

        req.onblocked = function () {
          finish(true);
        };
      } catch (_) {
        finish(true);
      }
    });
  }

  function reqToPromise(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () {
        resolve(req.result);
      };
      req.onerror = function () {
        reject(req.error || new Error("Lỗi IndexedDB"));
      };
    });
  }

  function txDone(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () {
        resolve();
      };
      tx.onerror = function () {
        reject(tx.error || new Error("Giao dịch IndexedDB thất bại"));
      };
      tx.onabort = function () {
        reject(tx.error || new Error("Giao dịch IndexedDB bị hủy"));
      };
    });
  }

  /* --------------------------------------------------------------------------
     Strict Validator & Normalizer for Exam JSON
     -------------------------------------------------------------------------- */
  function validateSingleExam(obj, labelPrefix) {
    const errors = [];
    const prefix = labelPrefix ? labelPrefix + ": " : "";

    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      return { valid: false, errors: [prefix + "Đề thi phải là một đối tượng JSON {...}."] };
    }

    const subject = typeof obj.subject === "string" ? obj.subject.trim() : "";
    const title = typeof obj.title === "string" ? obj.title.trim() : "";

    if (!subject) {
      errors.push(prefix + 'Thiếu hoặc rỗng trường "subject" (tên môn học).');
    }
    if (!title) {
      errors.push(prefix + 'Thiếu hoặc rỗng trường "title" (tên đề thi).');
    }
    if (!Array.isArray(obj.questions) || obj.questions.length === 0) {
      errors.push(prefix + 'Trường "questions" phải là mảng có ít nhất 1 câu hỏi.');
      return { valid: false, errors };
    }

    const usedIds = new Set();
    const normalizedQuestions = [];

    obj.questions.forEach(function (q, idx) {
      const qLabel = prefix + "Câu #" + (idx + 1);
      if (!q || typeof q !== "object") {
        errors.push(qLabel + " không phải là đối tượng JSON hợp lệ.");
        return;
      }

      const rawType = typeof q.type === "string" ? q.type.trim().toLowerCase() : "";
      const isMultiAlias = rawType === "msq" || rawType === "multi" || rawType === "multiple";
      const isMcqType = rawType === "mcq" || isMultiAlias;
      if (!isMcqType && rawType !== "essay") {
        errors.push(
          qLabel + ': trường "type" phải là "mcq" hoặc "essay" (hiện tại: "' + String(q.type) + '").'
        );
        return;
      }

      const questionText = typeof q.question === "string" ? q.question.trim() : "";
      if (!questionText) {
        errors.push(qLabel + ': thiếu nội dung trường "question".');
        return;
      }

      let qId = typeof q.id === "string" && q.id.trim()
        ? q.id.trim()
        : typeof q.id === "number"
          ? String(q.id)
          : "q" + (idx + 1);

      if (usedIds.has(qId)) {
        let suffix = 2;
        while (usedIds.has(qId + "_" + suffix)) suffix++;
        qId = qId + "_" + suffix;
      }
      usedIds.add(qId);

      const explanation = typeof q.explanation === "string" ? q.explanation : "";

      if (isMcqType) {
        if (!Array.isArray(q.options) || q.options.length < 2) {
          errors.push(qLabel + ': câu trắc nghiệm cần mảng "options" có ít nhất 2 lựa chọn.');
          return;
        }
        const options = q.options.map(function (opt) {
          return opt === null || opt === undefined ? "" : String(opt);
        });
        const ans = q.answer;
        let normalizedAns;
        let isMultiple = false;

        if (
          typeof ans === "number" &&
          Number.isInteger(ans) &&
          ans >= 0 &&
          ans < options.length
        ) {
          normalizedAns = ans;
          isMultiple = Boolean(q.multiple || isMultiAlias);
        } else if (
          Array.isArray(ans) &&
          ans.length > 0 &&
          ans.every(function (x) {
            return typeof x === "number" && Number.isInteger(x) && x >= 0 && x < options.length;
          })
        ) {
          const uniqueAns = Array.from(new Set(ans)).sort(function (a, b) {
            return a - b;
          });
          if (uniqueAns.length > 1 || q.multiple === true || isMultiAlias) {
            normalizedAns = uniqueAns;
            isMultiple = true;
          } else {
            normalizedAns = uniqueAns[0];
            isMultiple = false;
          }
        } else {
          errors.push(
            qLabel +
              ': trường "answer" phải là số nguyên hoặc mảng số nguyên từ 0 đến ' +
              (options.length - 1) +
              " (hiện tại: " +
              JSON.stringify(ans) +
              ")."
          );
          return;
        }
        normalizedQuestions.push({
          id: qId,
          type: "mcq",
          question: questionText,
          options: options,
          answer: normalizedAns,
          multiple: isMultiple,
          explanation: explanation
        });
      } else {
        const sampleAnswer =
          typeof q.sample_answer === "string" ? q.sample_answer : "";
        if (!sampleAnswer.trim()) {
          errors.push(
            qLabel + ': câu tự luận thiếu hoặc rỗng trường "sample_answer".'
          );
          return;
        }
        normalizedQuestions.push({
          id: qId,
          type: "essay",
          question: questionText,
          sample_answer: sampleAnswer,
          explanation: explanation
        });
      }
    });

    if (errors.length > 0) {
      return { valid: false, errors };
    }

    const now = Date.now();
    return {
      valid: true,
      exam: {
        examId:
          typeof obj.examId === "string" && obj.examId.trim()
            ? obj.examId.trim()
            : genId("exam"),
        subject: subject,
        title: title,
        questions: normalizedQuestions,
        createdAt: typeof obj.createdAt === "number" ? obj.createdAt : now,
        updatedAt: now
      }
    };
  }

  function validateExamPayload(raw) {
    if (Array.isArray(raw)) {
      if (raw.length === 0) {
        return { valid: false, errors: ["Mảng đề thi đang rỗng."] };
      }
      const exams = [];
      const errors = [];
      raw.forEach(function (item, idx) {
        const res = validateSingleExam(item, "Đề #" + (idx + 1));
        if (res.valid) exams.push(res.exam);
        else errors.push.apply(errors, res.errors);
      });
      return errors.length > 0
        ? { valid: false, errors }
        : { valid: true, exams };
    }

    const res = validateSingleExam(raw, "");
    return res.valid
      ? { valid: true, exams: [res.exam] }
      : { valid: false, errors: res.errors };
  }

  /* --------------------------------------------------------------------------
     CRUD Operations
     -------------------------------------------------------------------------- */
  async function getAllExams() {
    await init();
    let list;
    if (usingFallback) {
      list = readFallback().exams.slice();
    } else {
      const tx = dbInstance.transaction("exams", "readonly");
      list = await reqToPromise(tx.objectStore("exams").getAll());
    }
    return list.sort(function (a, b) {
      return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
    });
  }

  async function saveExam(examObj, forceNewId) {
    await init();
    const res = validateSingleExam(examObj, "");
    if (!res.valid) {
      throw new Error(res.errors.join("\n"));
    }
    const record = res.exam;
    if (forceNewId) {
      record.examId = genId("exam");
    }
    if (usingFallback) {
      const data = readFallback();
      const idx = data.exams.findIndex(function (e) { return e.examId === record.examId; });
      if (idx >= 0) data.exams[idx] = record;
      else data.exams.push(record);
      writeFallback(data);
      return record;
    }
    const tx = dbInstance.transaction("exams", "readwrite");
    tx.objectStore("exams").put(record);
    await txDone(tx);
    return record;
  }

  async function saveExams(examList, forceNewIds) {
    await init();
    const saved = [];
    const now = Date.now();
    if (usingFallback) {
      const data = readFallback();
      examList.forEach(function (exam, i) {
        const copy = Object.assign({}, exam, {
          examId: forceNewIds ? genId("exam") : exam.examId || genId("exam"),
          createdAt: exam.createdAt || now + i,
          updatedAt: now + i
        });
        const idx = data.exams.findIndex(function (e) { return e.examId === copy.examId; });
        if (idx >= 0) data.exams[idx] = copy;
        else data.exams.push(copy);
        saved.push(copy);
      });
      writeFallback(data);
      return saved;
    }
    const tx = dbInstance.transaction("exams", "readwrite");
    const store = tx.objectStore("exams");
    examList.forEach(function (exam, i) {
      const copy = Object.assign({}, exam, {
        examId: forceNewIds ? genId("exam") : exam.examId || genId("exam"),
        createdAt: exam.createdAt || now + i,
        updatedAt: now + i
      });
      store.put(copy);
      saved.push(copy);
    });
    await txDone(tx);
    return saved;
  }

  async function deleteExam(examId) {
    await init();
    if (usingFallback) {
      const data = readFallback();
      data.exams = data.exams.filter(function (e) { return e.examId !== examId; });
      data.questionStates = data.questionStates.filter(function (s) { return s.examId !== examId; });
      data.history = data.history.filter(function (h) { return h.examId !== examId; });
      writeFallback(data);
      return;
    }
    const tx = dbInstance.transaction(["exams", "questionStates", "history"], "readwrite");
    tx.objectStore("exams").delete(examId);

    const stateIdx = tx.objectStore("questionStates").index("by_examId");
    const stateKeysReq = stateIdx.getAllKeys(examId);
    stateKeysReq.onsuccess = function () {
      const store = tx.objectStore("questionStates");
      (stateKeysReq.result || []).forEach(function (k) {
        store.delete(k);
      });
    };

    const histIdx = tx.objectStore("history").index("by_examId");
    const histKeysReq = histIdx.getAllKeys(examId);
    histKeysReq.onsuccess = function () {
      const store = tx.objectStore("history");
      (histKeysReq.result || []).forEach(function (k) {
        store.delete(k);
      });
    };

    await txDone(tx);
  }

  /* --------------------------------------------------------------------------
     Question States (Bookmark, Wrong/Correct, Essay Self-Rating, Draft)
     -------------------------------------------------------------------------- */
  async function getAllQuestionStates() {
    await init();
    if (usingFallback) {
      return readFallback().questionStates.slice();
    }
    const tx = dbInstance.transaction("questionStates", "readonly");
    return reqToPromise(tx.objectStore("questionStates").getAll());
  }

  async function getQuestionState(examId, questionId) {
    await init();
    const uid = makeQuestionUid(examId, questionId);
    if (usingFallback) {
      const found = readFallback().questionStates.find(function (s) { return s.uid === uid; });
      return found || null;
    }
    const tx = dbInstance.transaction("questionStates", "readonly");
    const res = await reqToPromise(tx.objectStore("questionStates").get(uid));
    return res || null;
  }

  async function upsertQuestionState(examId, questionId, type, patch) {
    await init();
    const uid = makeQuestionUid(examId, questionId);
    const existing = await getQuestionState(examId, questionId);
    const base = existing || {
      uid: uid,
      examId: examId,
      questionId: questionId,
      type: type,
      bookmarked: false,
      wrongCount: 0,
      correctCount: 0,
      lastMcqCorrect: null,
      essayRating: null, // 'mastered' | 'review' | 'forgot' | null
      lastEssayDraft: "",
      needsReview: false,
      updatedAt: Date.now()
    };

    const next = Object.assign({}, base, patch, {
      uid: uid,
      examId: examId,
      questionId: questionId,
      type: type || base.type,
      updatedAt: Date.now()
    });
    next.needsReview = computeNeedsReview(next);

    if (usingFallback) {
      const data = readFallback();
      const idx = data.questionStates.findIndex(function (s) { return s.uid === uid; });
      if (idx >= 0) data.questionStates[idx] = next;
      else data.questionStates.push(next);
      writeFallback(data);
      return next;
    }
    const tx = dbInstance.transaction("questionStates", "readwrite");
    tx.objectStore("questionStates").put(next);
    await txDone(tx);
    return next;
  }

  async function recordMcqOutcome(examId, questionId, isCorrect) {
    const existing = await getQuestionState(examId, questionId);
    const wrongCount = (existing ? existing.wrongCount || 0 : 0) + (isCorrect ? 0 : 1);
    const correctCount = (existing ? existing.correctCount || 0 : 0) + (isCorrect ? 1 : 0);
    return upsertQuestionState(examId, questionId, "mcq", {
      wrongCount: wrongCount,
      correctCount: correctCount,
      lastMcqCorrect: Boolean(isCorrect)
    });
  }

  /* --------------------------------------------------------------------------
     History
     -------------------------------------------------------------------------- */
  async function getAllHistory() {
    await init();
    let list;
    if (usingFallback) {
      list = readFallback().history.slice();
    } else {
      const tx = dbInstance.transaction("history", "readonly");
      list = await reqToPromise(tx.objectStore("history").getAll());
    }
    return list.sort(function (a, b) {
      return (b.completedAt || 0) - (a.completedAt || 0);
    });
  }

  async function recordAttempt(attempt) {
    await init();
    const record = Object.assign(
      {
        attemptId: genId("att"),
        completedAt: Date.now()
      },
      attempt
    );
    if (usingFallback) {
      const data = readFallback();
      data.history.push(record);
      writeFallback(data);
      return record;
    }
    const tx = dbInstance.transaction("history", "readwrite");
    tx.objectStore("history").put(record);
    await txDone(tx);
    return record;
  }

  /* --------------------------------------------------------------------------
     Smart Review Aggregation
     -------------------------------------------------------------------------- */
  async function getSmartReviewData() {
    const results = await Promise.all([getAllExams(), getAllQuestionStates()]);
    const exams = results[0];
    const states = results[1];

    const stateMap = new Map();
    states.forEach(function (s) {
      stateMap.set(s.uid, s);
    });

    const items = [];
    let wrongMcqCount = 0;
    let weakEssayCount = 0;
    let bookmarkedCount = 0;

    exams.forEach(function (exam) {
      (exam.questions || []).forEach(function (q) {
        const uid = makeQuestionUid(exam.examId, q.id);
        const st = stateMap.get(uid);
        if (!st) return;

        const isWrongMcq = q.type === "mcq" && st.lastMcqCorrect === false;
        const isWeakEssay =
          q.type === "essay" &&
          (st.essayRating === "review" || st.essayRating === "forgot");
        const isBookmarked = Boolean(st.bookmarked);

        if (isWrongMcq) wrongMcqCount++;
        if (isWeakEssay) weakEssayCount++;
        if (isBookmarked) bookmarkedCount++;

        if (isWrongMcq || isWeakEssay || isBookmarked) {
          items.push({
            uid: uid,
            examId: exam.examId,
            examTitle: exam.title,
            subject: exam.subject,
            question: q,
            state: st,
            reasons: {
              wrongMcq: isWrongMcq,
              weakEssay: isWeakEssay,
              bookmarked: isBookmarked
            }
          });
        }
      });
    });

    return {
      items: items,
      counts: {
        total: items.length,
        wrongMcq: wrongMcqCount,
        weakEssay: weakEssayCount,
        bookmarked: bookmarkedCount
      }
    };
  }

  /* --------------------------------------------------------------------------
     Full Database Export / Import (Backup & Restore)
     -------------------------------------------------------------------------- */
  async function exportDatabase() {
    const all = await Promise.all([
      getAllExams(),
      getAllQuestionStates(),
      getAllHistory()
    ]);
    return {
      app: BACKUP_APP_TAG,
      version: 1,
      exportedAt: new Date().toISOString(),
      exams: all[0],
      questionStates: all[1],
      history: all[2]
    };
  }

  async function importDatabase(payload, replaceAll) {
    await init();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Tệp sao lưu không hợp lệ (không phải đối tượng JSON).");
    }

    // Detect if user mistakenly selected a single exam JSON inside Restore DB
    if (!Array.isArray(payload.exams) && Array.isArray(payload.questions) && payload.subject) {
      const err = new Error(
        "Đây là tệp đề thi đơn lẻ, không phải tệp sao lưu toàn bộ CSDL. Hãy dùng nút \"Nhập đề thi (Import JSON)\"!"
      );
      err.code = "IS_SINGLE_EXAM";
      throw err;
    }

    if (!Array.isArray(payload.exams)) {
      throw new Error('Tệp sao lưu thiếu mảng dữ liệu "exams".');
    }

    const validatedExams = [];
    for (let i = 0; i < payload.exams.length; i++) {
      const res = validateSingleExam(payload.exams[i], "Đề #" + (i + 1));
      if (!res.valid) {
        throw new Error(res.errors.join("\n"));
      }
      validatedExams.push(res.exam);
    }

    const states = Array.isArray(payload.questionStates)
      ? payload.questionStates.filter(function (s) {
          return s && typeof s.uid === "string" && typeof s.examId === "string";
        })
      : [];

    const history = Array.isArray(payload.history)
      ? payload.history.filter(function (h) {
          return h && typeof h.attemptId === "string";
        })
      : [];

    if (usingFallback) {
      const data = replaceAll
        ? { exams: [], questionStates: [], history: [] }
        : readFallback();

      validatedExams.forEach(function (ex) {
        const idx = data.exams.findIndex(function (e) { return e.examId === ex.examId; });
        if (idx >= 0) data.exams[idx] = ex;
        else data.exams.push(ex);
      });
      states.forEach(function (st) {
        st.needsReview = computeNeedsReview(st);
        const idx = data.questionStates.findIndex(function (s) { return s.uid === st.uid; });
        if (idx >= 0) data.questionStates[idx] = st;
        else data.questionStates.push(st);
      });
      history.forEach(function (h) {
        const idx = data.history.findIndex(function (x) { return x.attemptId === h.attemptId; });
        if (idx >= 0) data.history[idx] = h;
        else data.history.push(h);
      });
      writeFallback(data);
    } else {
      const tx = dbInstance.transaction(["exams", "questionStates", "history"], "readwrite");
      const examStore = tx.objectStore("exams");
      const stateStore = tx.objectStore("questionStates");
      const histStore = tx.objectStore("history");

      if (replaceAll) {
        examStore.clear();
        stateStore.clear();
        histStore.clear();
      }

      validatedExams.forEach(function (ex) { examStore.put(ex); });
      states.forEach(function (st) {
        stateStore.put(Object.assign({}, st, { needsReview: computeNeedsReview(st) }));
      });
      history.forEach(function (h) { histStore.put(h); });

      await txDone(tx);
    }

    return {
      examsCount: validatedExams.length,
      statesCount: states.length,
      historyCount: history.length
    };
  }

  function isUsingFallback() {
    return usingFallback;
  }

  global.ExamDB = {
    init,
    isUsingFallback,
    makeQuestionUid,
    computeNeedsReview,
    validateExamPayload,
    getAllExams,
    saveExam,
    saveExams,
    deleteExam,
    getAllQuestionStates,
    getQuestionState,
    upsertQuestionState,
    recordMcqOutcome,
    getAllHistory,
    recordAttempt,
    getSmartReviewData,
    exportDatabase,
    importDatabase,
    BACKUP_APP_TAG
  };
})(window);
