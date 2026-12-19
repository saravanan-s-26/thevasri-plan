(function () {
  const STORAGE_KEY = "cbse12_cloud_command_v1";
  const CLOUD_CFG_KEY = "cbse12_cloud_sync_cfg_v1";
  const GIST_FILENAME = "cbse12-cloud-command.json";
  const D = window.PLANNER_DATA;

  function getTodayLocalIso() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function daysBetween(isoA, isoB) {
    const a = new Date(isoA + "T00:00:00");
    const b = new Date(isoB + "T00:00:00");
    return Math.ceil((b - a) / 86400000);
  }

  function escHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function buildDefaultState() {
    const chapterStatus = {};
    const chapterConfidence = {};
    Object.keys(D.chapters).forEach((subj) => {
      D.chapters[subj].forEach((ch) => {
        chapterStatus[ch.id] = 0;
        chapterConfidence[ch.id] = "R";
      });
    });

    const todayIso = getTodayLocalIso();
    const todayRow = D.dayWisePlan.find((r) => r.date === todayIso) || D.dayWisePlan[0];

    return {
      scheduleVersion: "2026-12-19-v9",
      updatedAt: new Date().toISOString(),
      theme: "light",
      activeTab: "dashboard",
      activeSubjectFilter: "all",
      activeStatusFilter: "all",
      activePreset: "phase1",
      weekMode: "live",
      weekStartOffset: 0,
      leftCollapsed: false,
      rightDrawerOpen: false,
      goalOfDay: {
        text: todayRow ? `${todayRow.heavy} | ${todayRow.light}` : "Complete today's primary block",
        done: false
      },
      todaySlots: {
        morning: todayRow ? todayRow.heavy : "",
        examClock: "Optional / Paper Block (10:30–1:30)",
        night: todayRow ? todayRow.light : "",
        morningDone: false,
        examClockDone: false,
        nightDone: false
      },
      quests: JSON.parse(JSON.stringify(D.defaultQuests)),
      todos: [
        { id: "td-1", text: "Complete today's primary PCM block + PYQs", done: false },
        { id: "td-2", text: "Log any concept/silly leaks in Mistake Ledger", done: false }
      ],
      timetable: JSON.parse(JSON.stringify(D.presets.phase1.days)),
      chapterStatus,
      chapterConfidence,
      papers: [],
      mistakes: [],
      mistakeFilterSubject: "all",
      mistakeFilterType: "all",
      dayFilter: "all",
      dayPlan: D.dayWisePlan.map((d) => ({ ...d, done: false, shiftedNote: "" }))
    };
  }

  function migrateState(parsed) {
    const def = buildDefaultState();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return def;

    const needsScheduleMigration =
      parsed.scheduleVersion !== def.scheduleVersion ||
      !Array.isArray(parsed.dayPlan) ||
      parsed.dayPlan.length !== def.dayPlan.length;

    const nextDayPlan = needsScheduleMigration
      ? def.dayPlan.map((newRow) => {
          const old = Array.isArray(parsed.dayPlan)
            ? parsed.dayPlan.find((r) => r && r.date === newRow.date)
            : null;
          const matches = Boolean(old && old.date === newRow.date && old.heavy === newRow.heavy);
          return {
            ...newRow,
            done: Boolean(old && (matches || old.done) && old.done),
            shiftedNote: matches && typeof old.shiftedNote === "string" ? old.shiftedNote : ""
          };
        })
      : parsed.dayPlan;

    let theme = parsed.theme === "dark" || parsed.theme === "dusk" ? "dark" : "light";

    return {
      ...def,
      ...parsed,
      theme,
      scheduleVersion: def.scheduleVersion,
      todaySlots: { ...def.todaySlots, ...(parsed.todaySlots || {}) },
      goalOfDay: { ...def.goalOfDay, ...(parsed.goalOfDay || {}) },
      chapterStatus: { ...def.chapterStatus, ...(parsed.chapterStatus || {}) },
      chapterConfidence: { ...def.chapterConfidence, ...(parsed.chapterConfidence || {}) },
      quests: Array.isArray(parsed.quests) && parsed.quests.length ? parsed.quests : def.quests,
      todos: Array.isArray(parsed.todos) ? parsed.todos : def.todos,
      timetable: Array.isArray(parsed.timetable) && parsed.timetable.length ? parsed.timetable : def.timetable,
      dayPlan: nextDayPlan,
      papers: Array.isArray(parsed.papers) ? parsed.papers : [],
      mistakes: Array.isArray(parsed.mistakes) ? parsed.mistakes : []
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return buildDefaultState();
      return migrateState(JSON.parse(raw));
    } catch {
      return buildDefaultState();
    }
  }

  function loadCloudCfg() {
    try {
      const raw = localStorage.getItem(CLOUD_CFG_KEY);
      return raw ? JSON.parse(raw) : { token: "", gistId: "", autoSync: false, lastSyncedAt: "" };
    } catch {
      return { token: "", gistId: "", autoSync: false, lastSyncedAt: "" };
    }
  }

  function saveCloudCfg(cfg) {
    cloudCfg = { ...cloudCfg, ...cfg };
    try {
      localStorage.setItem(CLOUD_CFG_KEY, JSON.stringify(cloudCfg));
    } catch {}
    updateCloudStatusUI();
  }

  let state = loadState();
  let cloudCfg = loadCloudCfg();
  let syncTimer = null;

  function saveState(skipCloud) {
    state.updatedAt = new Date().toISOString();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn("Local save failed:", e);
    }
    if (!skipCloud && cloudCfg.autoSync && cloudCfg.token && cloudCfg.gistId) {
      setCloudStatus("pending", "Syncing...");
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        pushToCloud(true);
      }, 1800);
    }
  }

  function setCloudStatus(mode, text) {
    const dot = document.getElementById("cloud-dot");
    const label = document.getElementById("cloud-status-text");
    if (dot) {
      dot.className = "cloud-dot " + (mode || "");
    }
    if (label) label.textContent = text;
  }

  function updateCloudStatusUI() {
    if (!cloudCfg.token) {
      setCloudStatus("", "Local Only · Setup Cloud");
    } else if (!cloudCfg.gistId) {
      setCloudStatus("pending", "Token Set · Push to Create Vault");
    } else if (cloudCfg.lastSyncedAt) {
      const t = new Date(cloudCfg.lastSyncedAt);
      const hhmm = t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      setCloudStatus("synced", `Cloud Synced · ${hhmm}`);
    } else {
      setCloudStatus("pending", "Cloud Ready");
    }
  }

  async function pushToCloud(silent) {
    const logEl = document.getElementById("cloud-log");
    if (!cloudCfg.token) {
      if (logEl) logEl.textContent = "Please enter your GitHub Personal Access Token (gist scope).";
      return;
    }
    setCloudStatus("pending", "Pushing...");
    if (logEl && !silent) logEl.textContent = "Uploading state to private GitHub Gist...";

    const body = {
      description: "CBSE Class 12 Board Command Center Sync Vault",
      public: false,
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(state, null, 2)
        }
      }
    };

    try {
      const isCreate = !cloudCfg.gistId;
      const url = isCreate
        ? "https://api.github.com/gists"
        : `https://api.github.com/gists/${encodeURIComponent(cloudCfg.gistId)}`;
      const res = await fetch(url, {
        method: isCreate ? "POST" : "PATCH",
        headers: {
          Authorization: `Bearer ${cloudCfg.token}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json"
        },
        body: JSON.stringify(body)
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`HTTP ${res.status}: ${errText.slice(0, 120)}`);
      }
      const data = await res.json();
      const gistInput = document.getElementById("cloud-gist-input");
      if (gistInput) gistInput.value = data.id;
      saveCloudCfg({ gistId: data.id, lastSyncedAt: new Date().toISOString() });
      if (logEl) logEl.textContent = `Synced to Cloud Vault (${data.id}) at ${new Date().toLocaleTimeString()}.`;
    } catch (err) {
      setCloudStatus("error", "Sync Failed");
      if (logEl) logEl.textContent = `Error: ${err.message}`;
    }
  }

  async function pullFromCloud() {
    const logEl = document.getElementById("cloud-log");
    if (!cloudCfg.token || !cloudCfg.gistId) {
      if (logEl) logEl.textContent = "Both Token and Gist ID are required to pull from Cloud.";
      return;
    }
    setCloudStatus("pending", "Pulling...");
    if (logEl) logEl.textContent = "Downloading latest state from Cloud Vault...";

    try {
      const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(cloudCfg.gistId)}`, {
        headers: {
          Authorization: `Bearer ${cloudCfg.token}`,
          Accept: "application/vnd.github+json"
        }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const file = data.files && data.files[GIST_FILENAME];
      if (!file || !file.content) throw new Error(`File ${GIST_FILENAME} not found in Gist.`);

      state = migrateState(JSON.parse(file.content));
      saveState(true);
      saveCloudCfg({ lastSyncedAt: new Date().toISOString() });
      renderAll();
      if (logEl) logEl.textContent = `Pulled & merged Cloud Vault at ${new Date().toLocaleTimeString()}.`;
    } catch (err) {
      setCloudStatus("error", "Pull Failed");
      if (logEl) logEl.textContent = `Error: ${err.message}`;
    }
  }

  function applyTheme() {
    document.documentElement.setAttribute("data-theme", state.theme);
    const btn = document.getElementById("theme-toggle-btn");
    if (btn) btn.textContent = state.theme === "dark" ? "☀️ Light Editorial" : "🌙 Midnight Pro";
  }

  function applyShellLayout() {
    const shell = document.getElementById("workspace-shell");
    const drawer = document.getElementById("right-drawer");
    const backdrop = document.getElementById("drawer-backdrop");
    shell.classList.toggle("left-collapsed", Boolean(state.leftCollapsed));
    drawer.classList.toggle("open", Boolean(state.rightDrawerOpen));
    backdrop.classList.toggle("open", Boolean(state.rightDrawerOpen));
  }

  function switchTab(tabId) {
    state.activeTab = tabId;
    saveState();
    document.querySelectorAll(".tab-btn, .m-nav-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tabId);
    });
    document.querySelectorAll(".tab-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `panel-${tabId}`);
    });
    document.getElementById("workspace-shell").classList.remove("mobile-nav-open");
  }

  function calcGlobalStats() {
    const ids = Object.keys(state.chapterStatus);
    const maxPts = ids.length * 3;
    const pts = ids.reduce((acc, id) => acc + (Number(state.chapterStatus[id]) || 0), 0);
    const pct = maxPts ? Math.round((pts / maxPts) * 100) : 0;
    const openMistakes = state.mistakes.filter((m) => !m.resolved).length;
    return { pct, papersCount: state.papers.length, openMistakes };
  }

  function renderTopAndHero() {
    const todayIso = getTodayLocalIso();
    const row = state.dayPlan.find((d) => d.date === todayIso) || state.dayPlan[0];
    const dJan4 = Math.max(0, daysBetween(todayIso, "2027-01-04"));
    const dFeb9 = Math.max(0, daysBetween(todayIso, "2027-02-09"));
    const dFeb16 = Math.max(0, daysBetween(todayIso, "2027-02-16"));

    document.getElementById("countdown-jan4").textContent = `${dJan4}d`;
    document.getElementById("countdown-63").textContent = `${dFeb9}d`;
    document.getElementById("countdown-69").textContent = `${dFeb16}d`;

    const label = row ? `${row.label} · D${String(row.dayNum).padStart(3, "0")}` : todayIso;
    document.getElementById("top-today-summary").textContent = label;
    document.getElementById("dash-today-badge").textContent = label;
    document.getElementById("today-date-pill").textContent = label;

    const { pct, papersCount, openMistakes } = calcGlobalStats();
    document.getElementById("global-xp-pct").textContent = `${pct}%`;
    document.getElementById("global-xp-fill").style.width = `${pct}%`;
    document.getElementById("sidebar-xp-pct").textContent = `${pct}%`;
    document.getElementById("sidebar-xp-fill").style.width = `${pct}%`;
    document.getElementById("global-papers-pill").textContent = `${papersCount}/47 Papers`;
    document.getElementById("global-mistakes-pill").textContent = `${openMistakes} Open Leaks`;

    document.getElementById("goal-of-day-done").checked = Boolean(state.goalOfDay.done);
    document.getElementById("goal-of-day-input").value = state.goalOfDay.text || "";

    const syncSlotInputs = (prefix) => {
      document.getElementById(`${prefix}morning-done`).checked = Boolean(state.todaySlots.morningDone);
      document.getElementById(`${prefix}morning-input`).value = state.todaySlots.morning || "";
      document.getElementById(`${prefix}exam-done`).checked = Boolean(state.todaySlots.examClockDone);
      document.getElementById(`${prefix}exam-input`).value = state.todaySlots.examClock || "";
      document.getElementById(`${prefix}night-done`).checked = Boolean(state.todaySlots.nightDone);
      document.getElementById(`${prefix}night-input`).value = state.todaySlots.night || "";
    };
    syncSlotInputs("dash-slot-");
    syncSlotInputs("slot-");
  }

  function renderTodosAndQuests() {
    const doneCount = state.todos.filter((t) => t.done).length;
    const total = state.todos.length;
    document.getElementById("todo-count-badge").textContent = `${doneCount}/${total}`;
    document.getElementById("dash-todo-pill").textContent = `${doneCount}/${total} done`;

    const html = state.todos.length
      ? state.todos
          .map(
            (t, idx) => `
        <div class="todo-item ${t.done ? "done" : ""}">
          <input type="checkbox" data-todo-idx="${idx}" ${t.done ? "checked" : ""} />
          <span>${escHtml(t.text)}</span>
          <button type="button" class="todo-del" data-del-todo="${idx}" title="Remove">✕</button>
        </div>`
          )
          .join("")
      : `<div class="muted-hint">No tasks yet. Add one below.</div>`;

    document.getElementById("dash-todo-list").innerHTML = html;
    document.getElementById("todo-list").innerHTML = html;

    document.getElementById("quests-list").innerHTML = state.quests
      .map(
        (q) => `
      <div class="quest-card">
        <span class="quest-type">${escHtml(q.type)}</span>
        <div>${escHtml(q.text)}</div>
      </div>`
      )
      .join("");
  }

  function renderSubjectCards() {
    const todayIso = getTodayLocalIso();
    const grid = document.getElementById("subject-bento-grid");
    grid.innerHTML = D.exams
      .map((ex) => {
        const chs = D.chapters[ex.id] || [];
        const pts = chs.reduce((s, c) => s + (Number(state.chapterStatus[c.id]) || 0), 0);
        const pct = chs.length ? Math.round((pts / (chs.length * 3)) * 100) : 0;
        const donePapers = state.papers.filter((p) => p.subject === ex.id).length;
        const dLeft = Math.max(0, daysBetween(todayIso, ex.date));
        return `
        <article class="subj-card accent-${escHtml(ex.accent || "lavender")}">
          <div class="subj-top">
            <div>
              <div class="subj-title">${escHtml(ex.badge || "")} ${escHtml(ex.name)}</div>
              <div class="subj-code">Code ${escHtml(ex.code)} · ${escHtml(ex.tier)}</div>
            </div>
            <span class="subj-date-pill">${escHtml(ex.displayDate)} (${dLeft}d)</span>
          </div>
          <p class="subj-strategy">${escHtml(ex.strategy)}</p>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
          <div class="subj-foot">
            <span class="mono">${pct}% Mastery (${chs.length} modules)</span>
            <span class="mono">${donePapers}/${ex.paperTarget} Papers</span>
          </div>
        </article>`;
      })
      .join("");
  }

  function renderDayPlan() {
    const todayIso = getTodayLocalIso();
    const doneDays = state.dayPlan.filter((d) => d.done).length;
    const openBuffers = state.dayPlan.filter((d) => d.isBuffer && !d.done).length;
    document.getElementById("dayplan-stats-pill").textContent = `${doneDays}/${state.dayPlan.length} Done · ${openBuffers} Open Buffers`;

    const filtered = state.dayPlan.filter((d) => {
      if (state.dayFilter === "buffers") return d.isBuffer;
      if (state.dayFilter === "pending") return !d.done;
      if (state.dayFilter === "all") return true;
      return d.phase === state.dayFilter;
    });

    const phaseLabels = {
      phase1: "Phase 1 · School/M2",
      phase2: "Phase 2 · Holiday/Prac",
      phase3: "Phase 3 · Phy Sprint",
      gaps: "Board Exam Gap"
    };

    document.getElementById("dayplan-table-body").innerHTML = filtered
      .map((d) => {
        const idx = state.dayPlan.indexOf(d);
        const cls = [
          d.done ? "row-done" : "",
          d.date === todayIso ? "row-today" : "",
          d.isBuffer ? "row-buffer" : ""
        ]
          .filter(Boolean)
          .join(" ");
        return `
        <tr class="${cls}">
          <td><strong class="mono">D${String(d.dayNum).padStart(3, "0")}</strong><div class="muted-hint">${escHtml(d.label)}</div></td>
          <td>
            <span class="phase-badge ${escHtml(d.phase)}">${phaseLabels[d.phase] || d.phase}</span>
            ${d.shiftedNote ? `<div class="muted-hint">${escHtml(d.shiftedNote)}</div>` : ""}
          </td>
          <td><input type="text" class="table-input" data-dp-idx="${idx}" data-dp-field="heavy" value="${escHtml(d.heavy)}" /></td>
          <td><input type="text" class="table-input" data-dp-idx="${idx}" data-dp-field="light" value="${escHtml(d.light)}" /></td>
          <td><input type="checkbox" data-dp-done="${idx}" ${d.done ? "checked" : ""} /></td>
          <td class="no-print"><button type="button" class="btn-outline" data-push-day="${idx}" title="Shift to next Buffer Day">Shift</button></td>
        </tr>`;
      })
      .join("");
  }

  function renderSyllabus() {
    const subjKeys = Object.keys(D.chapters);
    const pills = [
      `<button type="button" class="filter-pill ${state.activeSubjectFilter === "all" ? "active" : ""}" data-subj-filter="all">All Subjects</button>`,
      ...D.exams.map(
        (ex) =>
          `<button type="button" class="filter-pill ${state.activeSubjectFilter === ex.id ? "active" : ""}" data-subj-filter="${ex.id}">${escHtml(ex.name)}</button>`
      )
    ];
    document.getElementById("syllabus-subject-pills").innerHTML = pills.join("");
    document.getElementById("syllabus-status-filter").value = state.activeStatusFilter;

    const list = [];
    subjKeys.forEach((subj) => {
      if (state.activeSubjectFilter !== "all" && state.activeSubjectFilter !== subj) return;
      const ex = D.exams.find((e) => e.id === subj);
      D.chapters[subj].forEach((ch) => {
        const st = Number(state.chapterStatus[ch.id]) || 0;
        if (state.activeStatusFilter === "needs-work" && st === 3) return;
        if (state.activeStatusFilter === "mastered" && st !== 3) return;
        const conf = state.chapterConfidence[ch.id] || "R";
        list.push(`
        <div class="ch-card">
          <div class="ch-main">
            <div class="ch-title">[${escHtml(ex ? ex.name : subj)}] ${escHtml(ch.title)} <span class="meta-badge mono">${escHtml(ch.marks)}</span></div>
            <div class="ch-meta">${escHtml(ch.topics)}</div>
            ${ch.deleted ? `<div class="ch-del">Excluded (2026–27): ${escHtml(ch.deleted)}</div>` : ""}
          </div>
          <div class="ch-controls no-print">
            <button type="button" class="conf-btn ${conf}" data-conf-id="${ch.id}" title="Toggle Confidence (R/Y/G)">${conf}</button>
            <select class="field-select" data-ch-status="${ch.id}">
              <option value="0" ${st === 0 ? "selected" : ""}>0 · Not Started</option>
              <option value="1" ${st === 1 ? "selected" : ""}>1 · Concept + NCERT</option>
              <option value="2" ${st === 2 ? "selected" : ""}>2 · PYQs Done</option>
              <option value="3" ${st === 3 ? "selected" : ""}>3 · Exam Ready</option>
            </select>
          </div>
        </div>`);
      });
    });

    document.getElementById("syllabus-list").innerHTML = list.length
      ? list.join("")
      : `<div class="panel-card muted-hint">No modules match this filter.</div>`;
  }

  function renderWeekBuilder() {
    document.querySelectorAll("[data-week-mode]").forEach((b) => {
      b.classList.toggle("active", b.dataset.weekMode === state.weekMode);
    });
    document.getElementById("live-week-controls").style.display = state.weekMode === "live" ? "flex" : "none";
    document.getElementById("template-week-controls").style.display = state.weekMode === "template" ? "flex" : "none";

    const tbody = document.getElementById("timetable-body");
    if (state.weekMode === "live") {
      const todayIso = getTodayLocalIso();
      let baseIdx = state.dayPlan.findIndex((d) => d.date === todayIso);
      if (baseIdx === -1) baseIdx = 0;
      const start = Math.max(0, Math.min(state.dayPlan.length - 7, baseIdx + state.weekStartOffset * 7));
      const slice = state.dayPlan.slice(start, start + 7);
      document.getElementById("week-range-label").textContent =
        slice.length ? `Showing ${slice[0].label} → ${slice[slice.length - 1].label}` : "";

      tbody.innerHTML = slice
        .map((d) => {
          const idx = state.dayPlan.indexOf(d);
          return `
          <tr class="${d.date === todayIso ? "row-today" : ""}">
            <td><strong class="mono">${escHtml(d.label)}</strong><div class="muted-hint">D${String(d.dayNum).padStart(3, "0")}</div></td>
            <td><input type="text" class="table-input" data-dp-idx="${idx}" data-dp-field="heavy" value="${escHtml(d.heavy)}" /></td>
            <td><input type="text" class="table-input" data-dp-idx="${idx}" data-dp-field="light" value="${escHtml(d.light)}" /></td>
            <td class="no-print"><input type="checkbox" data-dp-done="${idx}" ${d.done ? "checked" : ""} /></td>
          </tr>`;
        })
        .join("");
    } else {
      document.getElementById("week-range-label").textContent = D.presets[state.activePreset]?.label || "Phase Template";
      document.querySelectorAll("[data-preset]").forEach((b) => {
        b.classList.toggle("active", b.dataset.preset === state.activePreset);
      });
      tbody.innerHTML = state.timetable
        .map(
          (r, i) => `
        <tr>
          <td><input type="text" class="table-input" data-tt-idx="${i}" data-tt-field="day" value="${escHtml(r.day)}" /></td>
          <td><input type="text" class="table-input" data-tt-idx="${i}" data-tt-field="morning" value="${escHtml(r.morning)}" /></td>
          <td><input type="text" class="table-input" data-tt-idx="${i}" data-tt-field="night" value="${escHtml(r.night)}" /></td>
          <td class="no-print"><button type="button" class="text-btn" data-del-tt="${i}">Delete</button></td>
        </tr>`
        )
        .join("");
    }
  }

  function renderPapersAndMistakes() {
    document.getElementById("paper-targets-summary").innerHTML = D.exams
      .map((ex) => {
        const count = state.papers.filter((p) => p.subject === ex.id).length;
        return `
        <div class="paper-stat-box">
          <div class="kpi-label">${escHtml(ex.name)}</div>
          <strong class="mono">${count} / ${ex.paperTarget}</strong>
        </div>`;
      })
      .join("");

    document.getElementById("papers-table-body").innerHTML = state.papers.length
      ? state.papers
          .map(
            (p, idx) => `
        <tr>
          <td>${escHtml(p.subject.toUpperCase())}</td>
          <td>${escHtml(p.label)}</td>
          <td class="mono"><strong>${escHtml(p.score)}</strong></td>
          <td class="mono">${escHtml(p.date || "-")}</td>
          <td>${escHtml(p.leak || "-")}</td>
          <td class="no-print"><button type="button" class="text-btn" data-del-paper="${idx}">✕</button></td>
        </tr>`
          )
          .join("")
      : `<tr><td colspan="6" class="muted-hint">No timed papers logged yet.</td></tr>`;

    const filteredM = state.mistakes.filter((m) => {
      if (state.mistakeFilterSubject !== "all" && m.subject !== state.mistakeFilterSubject) return false;
      if (state.mistakeFilterType === "open" && m.resolved) return false;
      if (state.mistakeFilterType !== "all" && state.mistakeFilterType !== "open" && m.errType !== state.mistakeFilterType) return false;
      return true;
    });

    document.getElementById("mistakes-table-body").innerHTML = filteredM.length
      ? filteredM
          .map((m) => {
            const idx = state.mistakes.indexOf(m);
            return `
          <tr class="${m.resolved ? "row-done" : ""}">
            <td>${escHtml(m.subject.toUpperCase())}</td>
            <td>${escHtml(m.chapter)}</td>
            <td><span class="meta-badge">${escHtml(m.errType)}</span></td>
            <td>${escHtml(m.note)}</td>
            <td><input type="checkbox" data-resolve-mistake="${idx}" ${m.resolved ? "checked" : ""} /></td>
            <td class="no-print"><button type="button" class="text-btn" data-del-mistake="${idx}">✕</button></td>
          </tr>`;
          })
          .join("")
      : `<tr><td colspan="6" class="muted-hint">No leaks matching this filter.</td></tr>`;
  }

  function renderAll() {
    applyTheme();
    applyShellLayout();
    updateCloudStatusUI();
    renderTopAndHero();
    renderTodosAndQuests();
    renderSubjectCards();
    renderDayPlan();
    renderSyllabus();
    renderWeekBuilder();
    renderPapersAndMistakes();
    switchTab(state.activeTab || "dashboard");
  }

  function wireEvents() {
    document.querySelectorAll(".tab-btn, .m-nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    document.getElementById("collapse-left-btn").addEventListener("click", () => {
      state.leftCollapsed = true;
      saveState();
      applyShellLayout();
    });

    document.getElementById("open-left-btn").addEventListener("click", () => {
      const shell = document.getElementById("workspace-shell");
      if (window.innerWidth <= 768) {
        shell.classList.toggle("mobile-nav-open");
      } else {
        state.leftCollapsed = !state.leftCollapsed;
        saveState();
        applyShellLayout();
      }
    });

    const toggleRight = (open) => {
      state.rightDrawerOpen = open;
      saveState();
      applyShellLayout();
    };
    document.getElementById("toggle-right-btn").addEventListener("click", () => toggleRight(!state.rightDrawerOpen));
    document.getElementById("close-right-btn").addEventListener("click", () => toggleRight(false));
    document.getElementById("drawer-backdrop").addEventListener("click", () => toggleRight(false));

    document.getElementById("theme-toggle-btn").addEventListener("click", () => {
      state.theme = state.theme === "dark" ? "light" : "dark";
      saveState();
      applyTheme();
    });

    document.getElementById("print-a4-btn").addEventListener("click", () => window.print());

    document.getElementById("export-json-btn").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `cbse12-cloud-backup-${getTodayLocalIso()}.json`;
      a.click();
    });

    document.getElementById("import-json-input").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          state = migrateState(JSON.parse(reader.result));
          saveState();
          renderAll();
        } catch {
          alert("Invalid backup JSON file.");
        }
      };
      reader.readAsText(file);
    });

    // Cloud Modal
    const openCloud = () => {
      document.getElementById("cloud-token-input").value = cloudCfg.token || "";
      document.getElementById("cloud-gist-input").value = cloudCfg.gistId || "";
      document.getElementById("cloud-autosync-chk").checked = Boolean(cloudCfg.autoSync);
      document.getElementById("cloud-modal-backdrop").hidden = false;
    };
    const closeCloud = () => {
      document.getElementById("cloud-modal-backdrop").hidden = true;
    };
    document.getElementById("open-cloud-btn").addEventListener("click", openCloud);
    document.getElementById("cloud-status-pill").addEventListener("click", openCloud);
    document.getElementById("close-cloud-modal-btn").addEventListener("click", closeCloud);
    document.getElementById("cloud-modal-backdrop").addEventListener("click", (e) => {
      if (e.target.id === "cloud-modal-backdrop") closeCloud();
    });

    document.getElementById("cloud-push-btn").addEventListener("click", () => {
      saveCloudCfg({
        token: document.getElementById("cloud-token-input").value.trim(),
        gistId: document.getElementById("cloud-gist-input").value.trim(),
        autoSync: document.getElementById("cloud-autosync-chk").checked
      });
      pushToCloud(false);
    });

    document.getElementById("cloud-pull-btn").addEventListener("click", () => {
      saveCloudCfg({
        token: document.getElementById("cloud-token-input").value.trim(),
        gistId: document.getElementById("cloud-gist-input").value.trim(),
        autoSync: document.getElementById("cloud-autosync-chk").checked
      });
      pullFromCloud();
    });

    document.getElementById("copy-gist-btn").addEventListener("click", () => {
      const val = document.getElementById("cloud-gist-input").value.trim();
      if (val && navigator.clipboard) navigator.clipboard.writeText(val);
    });

    // Goal & Today Slots
    document.getElementById("goal-of-day-done").addEventListener("change", (e) => {
      state.goalOfDay.done = e.target.checked;
      saveState();
    });
    document.getElementById("goal-of-day-input").addEventListener("input", (e) => {
      state.goalOfDay.text = e.target.value;
      saveState();
    });

    const wireSlot = (idPrefix, key, doneKey) => {
      document.getElementById(`${idPrefix}-done`).addEventListener("change", (e) => {
        state.todaySlots[doneKey] = e.target.checked;
        saveState();
        renderTopAndHero();
      });
      document.getElementById(`${idPrefix}-input`).addEventListener("input", (e) => {
        state.todaySlots[key] = e.target.value;
        saveState();
        renderTopAndHero();
      });
    };
    ["dash-slot-", "slot-"].forEach((p) => {
      wireSlot(`${p}morning`, "morning", "morningDone");
      wireSlot(`${p}exam`, "examClock", "examClockDone");
      wireSlot(`${p}night`, "night", "nightDone");
    });

    const syncFromMap = () => {
      const todayIso = getTodayLocalIso();
      const row = state.dayPlan.find((d) => d.date === todayIso) || state.dayPlan[0];
      if (!row) return;
      state.todaySlots.morning = row.heavy;
      state.todaySlots.night = row.light;
      state.goalOfDay.text = `${row.heavy} | ${row.light}`;
      saveState();
      renderTopAndHero();
    };
    document.getElementById("dash-sync-btn").addEventListener("click", syncFromMap);
    document.getElementById("sync-today-btn").addEventListener("click", syncFromMap);

    // Todos
    const wireTodos = (listId, formId, inputId, clearId) => {
      document.getElementById(formId).addEventListener("submit", (e) => {
        e.preventDefault();
        const inp = document.getElementById(inputId);
        const text = inp.value.trim();
        if (!text) return;
        state.todos.push({ id: "td-" + Date.now(), text, done: false });
        inp.value = "";
        saveState();
        renderTodosAndQuests();
      });
      document.getElementById(listId).addEventListener("change", (e) => {
        if (e.target.matches("[data-todo-idx]")) {
          state.todos[Number(e.target.dataset.todoIdx)].done = e.target.checked;
          saveState();
          renderTodosAndQuests();
        }
      });
      document.getElementById(listId).addEventListener("click", (e) => {
        const del = e.target.closest("[data-del-todo]");
        if (!del) return;
        state.todos.splice(Number(del.dataset.delTodo), 1);
        saveState();
        renderTodosAndQuests();
      });
      document.getElementById(clearId).addEventListener("click", () => {
        state.todos = state.todos.filter((t) => !t.done);
        saveState();
        renderTodosAndQuests();
      });
    };
    wireTodos("dash-todo-list", "dash-add-todo-form", "dash-todo-input", "dash-clear-todos-btn");
    wireTodos("todo-list", "add-todo-form", "todo-text-input", "clear-done-todos-btn");

    document.getElementById("add-quest-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const inp = document.getElementById("quest-text-input");
      const type = document.getElementById("quest-type-select").value;
      if (!inp.value.trim()) return;
      state.quests.push({ id: "q-" + Date.now(), type, text: inp.value.trim(), done: false });
      inp.value = "";
      saveState();
      renderTodosAndQuests();
    });

    // Day Plan
    document.querySelectorAll("[data-day-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.dayFilter = btn.dataset.dayFilter;
        document.querySelectorAll("[data-day-filter]").forEach((b) => b.classList.toggle("active", b === btn));
        saveState();
        renderDayPlan();
      });
    });

    document.getElementById("reset-dayplan-btn").addEventListener("click", () => {
      if (!confirm("Reset the 103-Day Roadmap back to default?")) return;
      state.dayPlan = D.dayWisePlan.map((d) => ({ ...d, done: false, shiftedNote: "" }));
      saveState();
      renderDayPlan();
    });

    const handleDayTableEvents = (containerId, rerenderFn) => {
      const el = document.getElementById(containerId);
      el.addEventListener("input", (e) => {
        const inp = e.target.closest("[data-dp-idx]");
        if (inp) {
          state.dayPlan[Number(inp.dataset.dpIdx)][inp.dataset.dpField] = inp.value;
          saveState();
          return;
        }
        const tt = e.target.closest("[data-tt-idx]");
        if (tt) {
          state.timetable[Number(tt.dataset.ttIdx)][tt.dataset.ttField] = tt.value;
          saveState();
        }
      });
      el.addEventListener("change", (e) => {
        const chk = e.target.closest("[data-dp-done]");
        if (chk) {
          state.dayPlan[Number(chk.dataset.dpDone)].done = chk.checked;
          saveState();
          rerenderFn();
        }
      });
      el.addEventListener("click", (e) => {
        const push = e.target.closest("[data-push-day]");
        if (push) {
          const idx = Number(push.dataset.pushDay);
          const src = state.dayPlan[idx];
          const targetIdx = state.dayPlan.findIndex((d, i) => i > idx && d.isBuffer && !d.done);
          if (targetIdx === -1) {
            alert("No upcoming open Buffer Day left!");
            return;
          }
          const target = state.dayPlan[targetIdx];
          target.heavy = `${target.heavy} | [Catch-Up D${String(src.dayNum).padStart(3, "0")}] ${src.heavy}`;
          src.shiftedNote = `Shifted → D${String(target.dayNum).padStart(3, "0")}`;
          src.done = true;
          saveState();
          rerenderFn();
          return;
        }
        const delTt = e.target.closest("[data-del-tt]");
        if (delTt) {
          state.timetable.splice(Number(delTt.dataset.delTt), 1);
          saveState();
          renderWeekBuilder();
        }
      });
    };
    handleDayTableEvents("dayplan-table-body", renderDayPlan);
    handleDayTableEvents("timetable-body", renderWeekBuilder);

    // Syllabus
    document.getElementById("syllabus-subject-pills").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-subj-filter]");
      if (!btn) return;
      state.activeSubjectFilter = btn.dataset.subjFilter;
      saveState();
      renderSyllabus();
    });
    document.getElementById("syllabus-status-filter").addEventListener("change", (e) => {
      state.activeStatusFilter = e.target.value;
      saveState();
      renderSyllabus();
    });
    document.getElementById("syllabus-list").addEventListener("change", (e) => {
      const sel = e.target.closest("[data-ch-status]");
      if (!sel) return;
      state.chapterStatus[sel.dataset.chStatus] = Number(sel.value);
      saveState();
      renderTopAndHero();
      renderSubjectCards();
    });
    document.getElementById("syllabus-list").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-conf-id]");
      if (!btn) return;
      const order = ["R", "Y", "G"];
      const cur = state.chapterConfidence[btn.dataset.confId] || "R";
      state.chapterConfidence[btn.dataset.confId] = order[(order.indexOf(cur) + 1) % 3];
      saveState();
      renderSyllabus();
    });

    // Week Builder
    document.querySelectorAll("[data-week-mode]").forEach((b) => {
      b.addEventListener("click", () => {
        state.weekMode = b.dataset.weekMode;
        saveState();
        renderWeekBuilder();
      });
    });
    document.getElementById("week-prev-btn").addEventListener("click", () => {
      state.weekStartOffset -= 1;
      saveState();
      renderWeekBuilder();
    });
    document.getElementById("week-today-btn").addEventListener("click", () => {
      state.weekStartOffset = 0;
      saveState();
      renderWeekBuilder();
    });
    document.getElementById("week-next-btn").addEventListener("click", () => {
      state.weekStartOffset += 1;
      saveState();
      renderWeekBuilder();
    });
    document.querySelectorAll("[data-preset]").forEach((b) => {
      b.addEventListener("click", () => {
        state.activePreset = b.dataset.preset;
        state.timetable = JSON.parse(JSON.stringify(D.presets[state.activePreset].days));
        saveState();
        renderWeekBuilder();
      });
    });
    document.getElementById("add-tt-row-btn").addEventListener("click", () => {
      state.timetable.push({ day: "Custom", morning: "", night: "" });
      saveState();
      renderWeekBuilder();
    });

    // Papers & Mistakes
    document.getElementById("add-paper-form").addEventListener("submit", (e) => {
      e.preventDefault();
      state.papers.unshift({
        subject: document.getElementById("paper-subj").value,
        label: document.getElementById("paper-label").value.trim(),
        score: document.getElementById("paper-score").value.trim(),
        date: document.getElementById("paper-date").value || getTodayLocalIso(),
        leak: document.getElementById("paper-leak").value.trim()
      });
      e.target.reset();
      saveState();
      renderTopAndHero();
      renderSubjectCards();
      renderPapersAndMistakes();
    });

    document.getElementById("papers-table-body").addEventListener("click", (e) => {
      const del = e.target.closest("[data-del-paper]");
      if (!del) return;
      state.papers.splice(Number(del.dataset.delPaper), 1);
      saveState();
      renderTopAndHero();
      renderSubjectCards();
      renderPapersAndMistakes();
    });

    document.getElementById("add-mistake-form").addEventListener("submit", (e) => {
      e.preventDefault();
      state.mistakes.unshift({
        subject: document.getElementById("mistake-subj").value,
        chapter: document.getElementById("mistake-chapter").value.trim(),
        errType: document.getElementById("mistake-type").value,
        note: document.getElementById("mistake-note").value.trim(),
        resolved: false
      });
      e.target.reset();
      saveState();
      renderTopAndHero();
      renderPapersAndMistakes();
    });

    document.getElementById("mistake-filter-subj").addEventListener("change", (e) => {
      state.mistakeFilterSubject = e.target.value;
      saveState();
      renderPapersAndMistakes();
    });
    document.getElementById("mistake-filter-type").addEventListener("change", (e) => {
      state.mistakeFilterType = e.target.value;
      saveState();
      renderPapersAndMistakes();
    });
    document.getElementById("mistakes-table-body").addEventListener("change", (e) => {
      const chk = e.target.closest("[data-resolve-mistake]");
      if (!chk) return;
      state.mistakes[Number(chk.dataset.resolveMistake)].resolved = chk.checked;
      saveState();
      renderTopAndHero();
      renderPapersAndMistakes();
    });
    document.getElementById("mistakes-table-body").addEventListener("click", (e) => {
      const del = e.target.closest("[data-del-mistake]");
      if (!del) return;
      state.mistakes.splice(Number(del.dataset.delMistake), 1);
      saveState();
      renderTopAndHero();
      renderPapersAndMistakes();
    });

    // Asta-Core AI Command Bot
    const astaQuotes = [
      "\"My magic is NEVER GIVING UP!\"",
      "\"Surpass your limits. Right here, right now.\"",
      "\"Not done yet — one more block!\"",
      "\"Even without talent, grit beats everything.\"",
      "\"Stop overthinking and attack the next question!\"",
      "\"Fall seven times, log the leak, crush the eighth.\""
    ];
    const astaSubEl = document.querySelector(".asta-sub");
    const rotateAstaQuote = () => {
      if (astaSubEl) {
        astaSubEl.textContent = astaQuotes[Math.floor(Math.random() * astaQuotes.length)];
      }
    };
    const astaPanel = document.getElementById("asta-panel");
    const astaMsgs = document.getElementById("asta-messages");
    const addAstaMsg = (who, html) => {
      const div = document.createElement("div");
      div.className = `asta-msg ${who}`;
      div.innerHTML = html;
      astaMsgs.appendChild(div);
      astaMsgs.scrollTop = astaMsgs.scrollHeight;
    };

    const runAstaCommand = (raw) => {
      rotateAstaQuote();
      const cmd = raw.trim();
      if (!cmd) return;
      addAstaMsg("user", escHtml(cmd));
      const low = cmd.toLowerCase();

      if (/^(hi|hello|yo|asta)\b/.test(low)) {
        addAstaMsg("bot", "YO!! Asta-Core reporting! My magic is NEVER GIVING UP! Hit me with a command (`add task ...`, `what's today`, `stats`, `dark mode`)!");
        return;
      }

      if (low.includes("hype")) {
        const lines = [
          "SURPASS YOUR LIMITS RIGHT HERE, RIGHT NOW!! Even 25 focused minutes beats 3 hours of stressing!",
          "Yami says: Stop overthinking and attack the next 1 block! You've got this!",
          "Not done yet!! Lock in one chapter, log every leak, and watch your Board score jump!"
        ];
        addAstaMsg("bot", lines[Math.floor(Math.random() * lines.length)]);
        return;
      }

      if (low.includes("help")) {
        addAstaMsg(
          "bot",
          "Commands:<br>• <code>add task &lt;text&gt;</code><br>• <code>what's today</code> / <code>sync</code><br>• <code>mark morning/pm/night/goal done</code><br>• <code>log leak maths: &lt;rule&gt;</code><br>• <code>open roadmap/syllabus/papers/cloud</code><br>• <code>dark mode</code> / <code>light mode</code><br>• <code>stats</code>"
        );
        return;
      }

      if (low.includes("dark") || low.includes("midnight")) {
        state.theme = "dark";
        saveState();
        applyTheme();
        addAstaMsg("bot", "Switched to <strong>Midnight Asta</strong> mode! ⚔️🌙");
        return;
      }
      if (low.includes("light") || low.includes("pastel")) {
        state.theme = "light";
        saveState();
        applyTheme();
        addAstaMsg("bot", "Switched to <strong>Light Aesthetic</strong> mode! ✨");
        return;
      }

      if (low.includes("today") || low === "sync") {
        syncFromMap();
        const todayIso = getTodayLocalIso();
        const row = state.dayPlan.find((d) => d.date === todayIso) || state.dayPlan[0];
        addAstaMsg(
          "bot",
          row
            ? `Synced <strong>${escHtml(row.label)}</strong>:<br>🌅 <strong>AM:</strong> ${escHtml(row.heavy)}<br>🌙 <strong>Night:</strong> ${escHtml(row.light)}`
            : "Synced today's blocks!"
        );
        return;
      }

      if (low.includes("stats") || low.includes("progress") || low.includes("countdown")) {
        const todayIso = getTodayLocalIso();
        const { pct, papersCount, openMistakes } = calcGlobalStats();
        const dJan4 = Math.max(0, daysBetween(todayIso, "2027-01-04"));
        const dFeb16 = Math.max(0, daysBetween(todayIso, "2027-02-16"));
        addAstaMsg(
          "bot",
          `📊 <strong>Mastery:</strong> ${pct}%<br>📝 <strong>Papers:</strong> ${papersCount}/47<br>🎯 <strong>Open Leaks:</strong> ${openMistakes}<br>⏳ <strong>Jan 4 Holiday Cutoff:</strong> ${dJan4}d · <strong>Physics Exam:</strong> ${dFeb16}d`
        );
        return;
      }

      const addMatch = cmd.match(/^(?:add\s+task|add\s+todo|todo|add)\s+(.+)$/i);
      if (addMatch) {
        const text = addMatch[1].trim();
        state.todos.push({ id: "td-" + Date.now(), text, done: false });
        saveState();
        renderTodosAndQuests();
        addAstaMsg("bot", `Added to Today's Checklist: <strong>${escHtml(text)}</strong> ✅`);
        return;
      }

      if (low.includes("mark") && low.includes("done")) {
        if (low.includes("morning") || low.includes("am")) state.todaySlots.morningDone = true;
        else if (low.includes("pm") || low.includes("exam")) state.todaySlots.examClockDone = true;
        else if (low.includes("night") || low.includes("eve")) state.todaySlots.nightDone = true;
        else if (low.includes("goal")) state.goalOfDay.done = true;
        else if (state.todos.length) {
          const next = state.todos.find((t) => !t.done);
          if (next) next.done = true;
        }
        saveState();
        renderTopAndHero();
        renderTodosAndQuests();
        addAstaMsg("bot", "Checked off! Keep pushing! 🔥");
        return;
      }

      const leakMatch = cmd.match(/^(?:log\s+leak|leak|mistake)\s+(maths|physics|chemistry|english|pe|cs)\s*[:\-]\s*(.+)$/i);
      if (leakMatch) {
        const subj = leakMatch[1].toLowerCase();
        const note = leakMatch[2].trim();
        state.mistakes.unshift({
          subject: subj,
          chapter: "Quick Log",
          errType: "Concept Not Applied",
          note,
          resolved: false
        });
        saveState();
        renderTopAndHero();
        renderPapersAndMistakes();
        addAstaMsg("bot", `Logged <strong>${escHtml(subj.toUpperCase())}</strong> leak: "${escHtml(note)}" 🎯`);
        return;
      }

      if (low.startsWith("open ") || low.startsWith("go to ")) {
        if (low.includes("cloud")) { openCloud(); addAstaMsg("bot", "Opened Cloud Sync! ☁️"); return; }
        if (low.includes("roadmap") || low.includes("map")) { switchTab("dayplan"); addAstaMsg("bot", "Switched to 110-Day Roadmap! ▦"); return; }
        if (low.includes("syllabus") || low.includes("pyq")) { switchTab("syllabus"); addAstaMsg("bot", "Switched to Syllabus & PYQs! ▤"); return; }
        if (low.includes("week")) { switchTab("timetable"); addAstaMsg("bot", "Switched to Week Builder! ◫"); return; }
        if (low.includes("paper") || low.includes("leak")) { switchTab("papers"); addAstaMsg("bot", "Switched to Papers & Leaks! ◎"); return; }
        if (low.includes("overview") || low.includes("dash") || low.includes("home")) { switchTab("dashboard"); addAstaMsg("bot", "Back on Overview! ◈"); return; }
      }

      addAstaMsg("bot", `Didn't catch that command! Try <code>add task ...</code>, <code>what's today</code>, <code>mark morning done</code>, <code>log leak maths: ...</code>, or <code>help</code>.`);
    };

    document.getElementById("asta-launcher").addEventListener("click", () => {
      astaPanel.hidden = !astaPanel.hidden;
      if (!astaPanel.hidden) {
        rotateAstaQuote();
        document.getElementById("asta-input").focus();
      }
    });
    document.getElementById("asta-close-btn").addEventListener("click", () => {
      astaPanel.hidden = true;
    });
    document.getElementById("asta-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const inp = document.getElementById("asta-input");
      runAstaCommand(inp.value);
      inp.value = "";
    });
    document.querySelectorAll(".asta-chip").forEach((chip) => {
      chip.addEventListener("click", () => runAstaCommand(chip.dataset.astaCmd));
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    wireEvents();
    renderAll();
  });
})();
