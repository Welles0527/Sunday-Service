(() => {
  "use strict";

  const APP_VERSION = "0.1.1";
  const MAIN_EVENT_TYPE = "主日聚会";
  const REMINDER_WARNING = 2;
  const REMINDER_CRITICAL = 3;

  const elements = {
    loginScreen: document.querySelector("#login-screen"),
    loginForm: document.querySelector("#login-form"),
    loginError: document.querySelector("#login-error"),
    accessCode: document.querySelector("#access-code"),
    toggleCode: document.querySelector("#toggle-code"),
    appShell: document.querySelector("#app-shell"),
    main: document.querySelector("#main-content"),
    pageTitle: document.querySelector("#page-title"),
    pageKicker: document.querySelector("#page-kicker"),
    serverLabel: document.querySelector("#server-label"),
    logoutButton: document.querySelector("#logout-button"),
    quickAddEvent: document.querySelector("#quick-add-event"),
    installAppButton: document.querySelector("#install-app-button"),
    exportAllButton: document.querySelector("#export-all-button"),
    dataToolsButton: document.querySelector("#data-tools-button"),
    modalBackdrop: document.querySelector("#modal-backdrop"),
    modal: document.querySelector("#modal"),
    modalKicker: document.querySelector("#modal-kicker"),
    modalTitle: document.querySelector("#modal-title"),
    modalBody: document.querySelector("#modal-body"),
    modalClose: document.querySelector("#modal-close"),
    toastRegion: document.querySelector("#toast-region"),
    excelInput: document.querySelector("#excel-file-input"),
    jsonInput: document.querySelector("#json-file-input"),
  };

  const app = {
    revision: 0,
    data: null,
    serverInfo: null,
    view: "analysis",
    editingEventId: null,
    eventSearch: "",
    eventFilter: "all",
    checkinMonth: todayIso().slice(0, 7),
    attendanceSearch: "",
    attendanceFilter: "all",
    attendanceSort: "name",
    attendanceSortDirection: "desc",
    attendanceDraftSelection: new Set(),
    peopleSearch: "",
    peopleFilter: "all",
    peopleYear: new Date().getFullYear(),
    analysisSearch: "",
    analysisYear: new Date().getFullYear(),
    analysisSort: { key: "yearTotal", direction: "desc" },
    analysisMonths: new Set(Array.from({ length: 12 }, (_, index) => index)),
    homeMonth: todayIso().slice(0, 7),
    pendingImport: null,
    saveChain: Promise.resolve(),
  };
  let deferredInstallPrompt = null;

  function uid(prefix) {
    if (window.crypto?.randomUUID) {
      return `${prefix}-${window.crypto.randomUUID()}`;
    }
    return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function todayIso() {
    const now = new Date();
    return [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
    ].join("-");
  }

  function toIsoDate(value) {
    if (!value) return "";
    const date = value instanceof Date ? value : new Date(`${value}T12:00:00`);
    if (Number.isNaN(date.getTime())) return "";
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-");
  }

  function addDays(isoDate, numberOfDays) {
    const date = new Date(`${isoDate}T12:00:00`);
    date.setDate(date.getDate() + numberOfDays);
    return toIsoDate(date);
  }

  function mostRecentSunday(offsetWeeks = 0) {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() - date.getDay() - offsetWeeks * 7);
    return toIsoDate(date);
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function normalizeText(value) {
    return String(value ?? "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "");
  }

  function fuzzyTextMatch(source, query) {
    const haystack = normalizeText(source);
    const needle = normalizeText(query);
    if (!needle) return true;
    if (haystack.includes(needle)) return true;
    let cursor = 0;
    for (const character of haystack) {
      if (character === needle[cursor]) cursor += 1;
      if (cursor === needle.length) return true;
    }
    return false;
  }

  function memberMatchesSearch(member, query) {
    return fuzzyTextMatch(
      [
        member.primaryName,
        member.romanizedName,
        member.secondaryName,
        member.personalNote,
      ].join(" "),
      query,
    );
  }

  function bindLiveSearch(selector, stateKey, renderView) {
    const input = elements.main.querySelector(selector);
    if (!input) return;
    let composing = false;
    const applySearch = () => {
      app[stateKey] = input.value;
      const caret = input.selectionStart ?? input.value.length;
      renderView();
      const nextInput = elements.main.querySelector(selector);
      nextInput?.focus();
      nextInput?.setSelectionRange(caret, caret);
    };
    input.addEventListener("compositionstart", () => {
      composing = true;
    });
    input.addEventListener("compositionend", () => {
      composing = false;
      applySearch();
    });
    input.addEventListener("input", (event) => {
      if (!composing && !event.isComposing) applySearch();
    });
  }

  function formatDate(isoDate, options = {}) {
    if (!isoDate) return "—";
    const date = new Date(`${isoDate}T12:00:00`);
    if (Number.isNaN(date.getTime())) return "—";
    return new Intl.DateTimeFormat("zh-CN", {
      year: options.short ? undefined : "numeric",
      month: options.monthOnly ? "short" : "long",
      day: options.monthOnly ? undefined : "numeric",
      weekday: options.weekday ? "short" : undefined,
    }).format(date);
  }

  function monthIndex(isoDate) {
    return Number(String(isoDate).slice(5, 7)) - 1;
  }

  function yearOf(isoDate) {
    return Number(String(isoDate).slice(0, 4));
  }

  function addMonths(monthValue, amount) {
    const [year, month] = String(monthValue).split("-").map(Number);
    const date = new Date(year, month - 1 + amount, 1, 12);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  }

  function formatMonth(monthValue) {
    const [year, month] = String(monthValue).split("-").map(Number);
    return `${year} 年 ${month} 月`;
  }

  function initials(name) {
    const cleaned = String(name || "?").trim();
    return cleaned.slice(0, 1).toUpperCase();
  }

  function createSampleData() {
    const memberIds = Array.from({ length: 7 }, () => uid("member"));
    const memberNames = ["林安", "陈恩", "许晨", "周诚", "宋禾", "江宁", "方恬"];
    const members = memberNames.map((name, index) => ({
      id: memberIds[index],
      primaryName: name,
      romanizedName: ["Lin An", "Chen En", "Xu Chen", "Zhou Cheng", "Song He", "Jiang Ning", "Fang Tian"][
        index
      ],
      secondaryName: "",
      personalNote: index === 5 ? "示例新朋友" : "",
      memberType: index >= 5 ? "new" : "regular",
      status: "active",
      firstAttendanceDate: mostRecentSunday(4),
      regularSince: index >= 5 ? "" : mostRecentSunday(4),
      createdAt: nowIso(),
    }));

    const eventDates = [3, 2, 1, 0].map((offset) => mostRecentSunday(offset));
    const attendancePatterns = [
      [0, 1, 2, 3, 4],
      [0, 1, 2, 4, 5],
      [0, 2, 4, 5, 6],
      [0, 4, 5, 6],
    ];
    const events = eventDates.map((date, index) => ({
      id: uid("event"),
      type: MAIN_EVENT_TYPE,
      name: MAIN_EVENT_TYPE,
      date,
      status: "completed",
      sermonSpeaker: index % 2 ? "陈恩" : "周诚",
      worshipLeader: index % 2 ? "宋禾" : "林安",
      host: "许晨",
      eventNote: index === 3 ? "示例数据：可从“数据工具”导入现有 Excel。" : "",
      attendees: attendancePatterns[index].map((personIndex) => memberIds[personIndex]),
      createdAt: nowIso(),
      completedAt: nowIso(),
    }));

    return {
      version: 1,
      meta: {
        isSample: true,
        createdAt: nowIso(),
        appVersion: APP_VERSION,
      },
      settings: {
        organizationName: "聚会出席看板",
        reminderWarning: REMINDER_WARNING,
        reminderCritical: REMINDER_CRITICAL,
      },
      members,
      events,
      followUps: [],
    };
  }

  function ensureDataShape(data) {
    const shaped = data && typeof data === "object" ? data : createSampleData();
    shaped.version = shaped.version || 1;
    shaped.meta = shaped.meta || {};
    shaped.settings = {
      organizationName: "聚会出席看板",
      reminderWarning: REMINDER_WARNING,
      reminderCritical: REMINDER_CRITICAL,
      ...(shaped.settings || {}),
    };
    shaped.members = Array.isArray(shaped.members) ? shaped.members : [];
    shaped.events = Array.isArray(shaped.events) ? shaped.events : [];
    shaped.followUps = Array.isArray(shaped.followUps) ? shaped.followUps : [];
    for (const event of shaped.events) {
      event.attendees = Array.isArray(event.attendees) ? event.attendees : [];
    }
    return shaped;
  }

  async function api(path, options = {}) {
    const requestOptions = {
      credentials: "same-origin",
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
      ...options,
    };
    const response = await fetch(path, requestOptions);
    const contentType = response.headers.get("content-type") || "";
    const body = contentType.includes("application/json") ? await response.json() : await response.text();
    if (!response.ok) {
      const error = new Error(body?.message || `请求失败（${response.status}）`);
      error.status = response.status;
      error.body = body;
      throw error;
    }
    return body;
  }

  async function initialize() {
    bindGlobalEvents();
    setupPwaInstall();
    registerServiceWorker();
    try {
      const session = await api("/api/session");
      if (session.authenticated) {
        await bootApp();
      } else {
        showLogin();
      }
    } catch (error) {
      elements.loginError.textContent = "无法连接本地主机，请重新运行“启动聚会看板”。";
      showLogin();
    }
  }

  function isStandaloneApp() {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true
    );
  }

  function setupPwaInstall() {
    if (!elements.installAppButton || isStandaloneApp()) return;
    const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);

    window.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      deferredInstallPrompt = event;
      elements.installAppButton.hidden = false;
      elements.installAppButton.dataset.installMode = "prompt";
      elements.installAppButton.querySelector("span:last-child").textContent = "安装应用";
    });

    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      elements.installAppButton.hidden = true;
      showToast("同行簿已安装到这台设备。");
    });

    if (isIos || !window.isSecureContext) {
      elements.installAppButton.hidden = false;
      elements.installAppButton.dataset.installMode = "help";
      elements.installAppButton.querySelector("span:last-child").textContent = "安装说明";
    }

    elements.installAppButton.addEventListener("click", async () => {
      if (!deferredInstallPrompt) {
        openPwaInstallHelp();
        return;
      }
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      elements.installAppButton.hidden = true;
      if (choice.outcome !== "accepted") {
        showToast("已取消安装，可稍后从浏览器菜单重新安装。");
      }
    });
  }

  function openPwaInstallHelp() {
    const isSecure = window.isSecureContext;
    openModal({
      kicker: "INSTALL PWA",
      title: "把同行簿安装到设备",
      html: `
        <div class="install-guide">
          <div>
            <strong>iPhone / iPad</strong>
            <p>使用 Safari 打开看板，点击“分享”，再选择“添加到主屏幕”。</p>
          </div>
          <div>
            <strong>Android / 电脑</strong>
            <p>在 Chrome 或 Edge 菜单中选择“安装应用”或“添加到主屏幕”。</p>
          </div>
          ${
            isSecure
              ? ""
              : `<p class="notice">当前是局域网 HTTP 地址，可以添加普通桌面快捷方式；要获得完整 PWA 安装和离线界面，需要为主机配置 HTTPS。共享数据仍保存在主机，不会上传到云端。</p>`
          }
        </div>
        <div class="form-actions">
          <button class="primary-button" type="button" data-close-modal>知道了</button>
        </div>`,
      onOpen: () => {
        document.querySelector("[data-close-modal]").addEventListener("click", closeModal);
      },
    });
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/service-worker.js", { scope: "/" }).catch(() => {
        // Service workers require localhost or HTTPS. Plain LAN HTTP continues to work as a normal shared site.
      });
    });
  }

  function showLogin() {
    elements.appShell.hidden = true;
    elements.loginScreen.hidden = false;
    window.setTimeout(() => elements.accessCode.focus(), 50);
  }

  async function bootApp() {
    elements.loginScreen.hidden = true;
    elements.appShell.hidden = false;

    const [state, info] = await Promise.all([api("/api/state"), api("/api/info")]);
    app.revision = Number(state.revision || 0);
    app.data = state.data ? ensureDataShape(state.data) : createSampleData();
    app.serverInfo = info;
    elements.serverLabel.textContent = info.lanAddresses?.length
      ? `${info.lanAddresses[0]}:${info.port}`
      : `端口 ${info.port}`;

    if (!state.data) {
      await saveState({ silent: true });
    }

    const requestedView = window.location.hash.replace("#", "");
    if (["home", "checkin", "people", "analysis", "followup"].includes(requestedView)) {
      app.view = requestedView;
    }
    render();
  }

  function bindGlobalEvents() {
    elements.loginForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      elements.loginError.textContent = "";
      const submit = elements.loginForm.querySelector('button[type="submit"]');
      submit.disabled = true;
      try {
        await api("/api/login", {
          method: "POST",
          body: JSON.stringify({ code: elements.accessCode.value }),
        });
        elements.accessCode.value = "";
        await bootApp();
      } catch (error) {
        elements.loginError.textContent =
          error.status === 401 ? "访问码不正确，请重新输入。" : error.message;
        elements.accessCode.select();
      } finally {
        submit.disabled = false;
      }
    });

    elements.toggleCode.addEventListener("click", () => {
      const show = elements.accessCode.type === "password";
      elements.accessCode.type = show ? "text" : "password";
      elements.toggleCode.setAttribute("aria-label", show ? "隐藏访问码" : "显示访问码");
    });

    document.addEventListener("click", (event) => {
      const viewLink = event.target.closest("[data-view-link]");
      if (viewLink) {
        navigate(viewLink.dataset.viewLink);
      }
    });

    elements.logoutButton.addEventListener("click", async () => {
      await api("/api/logout", { method: "POST" });
      showLogin();
    });

    elements.quickAddEvent.addEventListener("click", () => openEventForm());
    elements.exportAllButton.addEventListener("click", exportJsonBackup);
    elements.dataToolsButton.addEventListener("click", openDataTools);
    elements.modalClose.addEventListener("click", closeModal);
    elements.modalBackdrop.addEventListener("click", (event) => {
      if (event.target === elements.modalBackdrop) closeModal();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !elements.modalBackdrop.hidden) closeModal();
    });

    elements.excelInput.addEventListener("change", handleExcelSelection);
    elements.jsonInput.addEventListener("change", handleJsonSelection);
  }

  function navigate(view) {
    if (!["home", "checkin", "people", "analysis", "followup"].includes(view)) return;
    app.view = view;
    if (view !== "checkin") {
      app.editingEventId = null;
      app.attendanceDraftSelection = new Set();
    }
    window.location.hash = view;
    render();
    elements.main.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function setPageHeading(kicker, title) {
    elements.pageKicker.textContent = kicker;
    elements.pageTitle.textContent = title;
  }

  function updateNavigation() {
    document.querySelectorAll("[data-view-link]").forEach((button) => {
      button.classList.toggle("active", button.dataset.viewLink === app.view);
    });
  }

  function render() {
    updateNavigation();
    if (!app.data) return;
    elements.main.classList.toggle("analysis-compact", app.view === "analysis");
    elements.main.classList.toggle("matrix-view", app.view === "people");
    if (app.view === "checkin") renderCheckin();
    else if (app.view === "people") renderPeople();
    else if (app.view === "analysis") renderAnalysis();
    else if (app.view === "followup") renderFollowUps();
    else renderHome();
  }

  function completedEvents() {
    return app.data.events
      .filter((event) => event.status === "completed")
      .sort((left, right) => right.date.localeCompare(left.date));
  }

  function getMember(memberId) {
    return app.data.members.find((member) => member.id === memberId);
  }

  function memberDisplayName(member) {
    return member?.primaryName || member?.romanizedName || member?.secondaryName || "未命名";
  }

  function attendanceForMember(memberId, year = null) {
    return completedEvents().filter(
      (event) => (!year || yearOf(event.date) === year) && event.attendees.includes(memberId),
    );
  }

  function memberStats(member, year = app.analysisYear, selectedMonths = null) {
    const allAttendance = attendanceForMember(member.id);
    const yearAttendance = allAttendance.filter((event) => yearOf(event.date) === year);
    const months = Array.from({ length: 12 }, () => 0);
    for (const event of yearAttendance) {
      const index = monthIndex(event.date);
      if (index >= 0 && index < 12) months[index] += 1;
    }
    return {
      allTotal: allAttendance.length,
      yearTotal: selectedMonths
        ? yearAttendance.filter((event) => selectedMonths.has(monthIndex(event.date))).length
        : yearAttendance.length,
      months,
      lastAttendance: allAttendance[0]?.date || "",
      consecutiveAbsence: computeConsecutiveAbsence(member),
    };
  }

  function eligibleMainEvents(member) {
    const regularSince = member.regularSince || todayIso();
    return completedEvents().filter(
      (event) => event.type === MAIN_EVENT_TYPE && event.date >= regularSince,
    );
  }

  function computeConsecutiveAbsence(member) {
    if (member.memberType !== "regular" || member.status !== "active") return 0;
    let count = 0;
    for (const event of eligibleMainEvents(member)) {
      if (event.attendees.includes(member.id)) break;
      count += 1;
    }
    return count;
  }

  function latestFollowUp(memberId) {
    return app.data.followUps
      .filter((item) => item.memberId === memberId)
      .sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)))[0];
  }

  function computeReminders({ includeSnoozed = true } = {}) {
    return app.data.members
      .filter((member) => member.memberType === "regular" && member.status === "active")
      .map((member) => {
        const count = computeConsecutiveAbsence(member);
        const followUp = latestFollowUp(member.id);
        const snoozed =
          followUp?.status === "snoozed" &&
          followUp.snoozeUntil &&
          followUp.snoozeUntil >= todayIso();
        return {
          member,
          count,
          level: count >= REMINDER_CRITICAL ? "critical" : "warning",
          lastAttendance: memberStats(member).lastAttendance,
          followUp,
          snoozed,
        };
      })
      .filter((item) => item.count >= REMINDER_WARNING && (includeSnoozed || !item.snoozed))
      .sort((left, right) => {
        if (right.count !== left.count) return right.count - left.count;
        return memberDisplayName(left.member).localeCompare(memberDisplayName(right.member), "zh-CN");
      });
  }

  function currentMonthEvents(monthPrefix = todayIso().slice(0, 7)) {
    return completedEvents().filter((event) => event.date.startsWith(monthPrefix));
  }

  function renderHome() {
    setPageHeading("MONTHLY ACTIVITY", "每月活动");

    const currentMonth = currentMonthEvents(app.homeMonth);
    const latest = currentMonth[0];
    const newFriends = app.data.members.filter(
      (member) =>
        member.memberType === "new" &&
        member.status !== "left" &&
        member.firstAttendanceDate?.startsWith(app.homeMonth),
    ).length;

    elements.main.innerHTML = `
      <div class="monthly-activity-view view-enter">
        <div class="month-context-bar">
          <button class="icon-button" type="button" data-home-month="-1" aria-label="上一个月">←</button>
          <div>
            <small>正在查看</small>
            <strong>${formatMonth(app.homeMonth)}</strong>
          </div>
          <button class="icon-button" type="button" data-home-month="1" aria-label="下一个月">→</button>
        </div>
        <section class="monthly-hero" aria-label="最近一次聚会">
          <article class="hero-card">
            <div class="hero-copy">
              <p class="section-kicker">${latest ? "当月最近一次已完成登记" : "这个月还没有完成登记"}</p>
              <h2>${latest ? escapeHtml(latest.name || latest.type) : "安排本月活动"}</h2>
              <p>${
                latest
                  ? `${formatDate(latest.date, { weekday: true })} · ${escapeHtml(
                      latest.type,
                    )}${latest.host ? ` · 主持 ${escapeHtml(latest.host)}` : ""}`
                  : "新建活动、勾选出席人员并完成登记，本月图表会自动更新。"
              }</p>
              <div class="hero-actions">
                <button class="primary-button" type="button" data-home-action="new-event">
                  ${latest ? "登记下一场" : "新建活动"}
                  <span aria-hidden="true">＋</span>
                </button>
                ${
                  latest
                    ? `<button class="ghost-button" type="button" data-home-action="open-latest">查看记录</button>`
                    : `<button class="ghost-button" type="button" data-home-action="data-tools">导入现有 Excel</button>`
                }
              </div>
            </div>
            <div class="hero-number">
              <strong>${latest?.attendees.length || 0}</strong>
              <span>本次出席人数</span>
            </div>
          </article>
        </section>

        <section class="metric-grid monthly-metric-grid" aria-label="本月核心统计">
          ${metricCard("本月活动", currentMonth.length, "场")}
          ${metricCard("本月新人", newFriends, "人")}
        </section>

        <section class="monthly-detail-section">
          <article class="surface-card monthly-chart-card">
            <div class="panel-heading">
              <div>
                <p class="section-kicker">${escapeHtml(app.homeMonth)} ACTIVITY DATES</p>
                <h3>本月每次活动出席</h3>
                <p>横轴按本月实际活动日期排列，每一柱代表一次已完成活动</p>
              </div>
              <button class="ghost-button" type="button" data-home-action="analysis">查看年度总览</button>
            </div>
            ${renderActivityDateChart(currentMonth, app.homeMonth)}
            ${renderMonthlyActivityDetails(currentMonth)}
          </article>
        </section>
      </div>
    `;

    elements.main.querySelectorAll("[data-home-action]").forEach((button) => {
      button.addEventListener("click", () => {
        const action = button.dataset.homeAction;
        if (action === "new-event") openEventForm();
        if (action === "open-latest" && latest) openAttendanceEditor(latest.id);
        if (action === "data-tools") openDataTools();
        if (action === "analysis") navigate("analysis");
      });
    });
    elements.main.querySelectorAll("[data-home-month]").forEach((button) => {
      button.addEventListener("click", () => {
        app.homeMonth = addMonths(app.homeMonth, Number(button.dataset.homeMonth));
        renderHome();
      });
    });
    bindActivityNoteEditors(elements.main);
  }

  function renderMonthlyActivityDetails(events) {
    const ordered = [...events].sort((left, right) => left.date.localeCompare(right.date));
    if (!ordered.length) {
      return `<div class="monthly-details-empty">${renderEmpty(
        "这个月还没有活动明细",
        "完成每周登记后，日期、服事人员和聚会情况会显示在这里。",
      )}</div>`;
    }

    const rows = ordered
      .map(
        (event) => `
          <tr>
            <td><strong>${formatDate(event.date, { short: true })}</strong></td>
            <td>${escapeHtml(event.name || event.type)}</td>
            <td>${escapeHtml(event.sermonSpeaker || "—")}</td>
            <td>${escapeHtml(event.worshipLeader || "—")}</td>
            <td>${escapeHtml(event.host || "—")}</td>
            <td class="activity-note-cell">${renderActivityNoteEditor(event)}</td>
          </tr>`,
      )
      .join("");

    const cards = ordered
      .map(
        (event) => `
          <article class="activity-detail-card">
            <div class="activity-detail-head">
              <strong>${formatDate(event.date, { weekday: true })}</strong>
              <span class="type-badge">${escapeHtml(event.name || event.type)}</span>
            </div>
            <dl>
              <div><dt>讲道 / 分享</dt><dd>${escapeHtml(event.sermonSpeaker || "—")}</dd></div>
              <div><dt>敬拜</dt><dd>${escapeHtml(event.worshipLeader || "—")}</dd></div>
              <div><dt>主持</dt><dd>${escapeHtml(event.host || "—")}</dd></div>
              <div class="activity-detail-note"><dt>聚会情况</dt><dd>${renderActivityNoteEditor(event)}</dd></div>
            </dl>
          </article>`,
      )
      .join("");

    return `
      <section class="monthly-activity-details" aria-label="本月活动详情">
        <div class="monthly-details-heading">
          <div>
            <p class="section-kicker">ACTIVITY NOTES</p>
            <h3>本月活动详情</h3>
          </div>
          <span>${ordered.length} 场</span>
        </div>
        <div class="activity-detail-table-wrap">
          <table class="activity-detail-table">
            <thead><tr><th>日期</th><th>活动</th><th>讲道 / 分享</th><th>敬拜</th><th>主持</th><th>聚会情况</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <div class="activity-detail-cards">${cards}</div>
      </section>`;
  }

  function renderActivityNoteEditor(event) {
    return `
      <div class="activity-note-editor" data-activity-note-editor="${escapeHtml(event.id)}">
        <textarea rows="2" maxlength="500" aria-label="${escapeHtml(
          `${formatDate(event.date, { short: true })}聚会情况`,
        )}" placeholder="填写聚会情况">${escapeHtml(event.eventNote || "")}</textarea>
        <button class="ghost-button activity-note-save" type="button" data-activity-note-save="${escapeHtml(
          event.id,
        )}">保存</button>
      </div>`;
  }

  function bindActivityNoteEditors(container) {
    container.querySelectorAll("[data-activity-note-save]").forEach((button) => {
      button.addEventListener("click", async () => {
        const editor = button.closest("[data-activity-note-editor]");
        const input = editor?.querySelector("textarea");
        const eventId = button.dataset.activityNoteSave;
        const activity = app.data.events.find((event) => event.id === eventId);
        if (!activity || !input) return;

        const nextNote = input.value.trim();
        const previousNote = activity.eventNote || "";
        if (nextNote === previousNote) {
          showToast("聚会情况没有变化。");
          return;
        }

        button.disabled = true;
        button.textContent = "保存中";
        activity.eventNote = nextNote;
        activity.updatedAt = nowIso();
        try {
          const saved = await saveState({ silent: true });
          if (!saved) {
            button.textContent = "保存";
            return;
          }
          button.textContent = "已保存";
          showToast("聚会情况已保存。");
          window.setTimeout(() => {
            if (button.isConnected) button.textContent = "保存";
          }, 1400);
        } catch {
          const latestActivity = app.data.events.find((event) => event.id === eventId);
          if (latestActivity) latestActivity.eventNote = previousNote;
          input.value = previousNote;
          button.textContent = "重试";
        } finally {
          button.disabled = false;
        }
      });
    });
  }

  function metricCard(label, value, unit) {
    return `<article class="metric-card"><small>${escapeHtml(label)}</small><strong>${value}<span>${escapeHtml(
      unit,
    )}</span></strong></article>`;
  }

  function renderMonthChart(year, selectedMonths) {
    const monthIndices = [...selectedMonths].sort((left, right) => left - right);
    const values = Array.from({ length: 12 }, () => 0);
    const eventCounts = Array.from({ length: 12 }, () => 0);
    const chartEvents = completedEvents().filter(
      (item) => yearOf(item.date) === year && selectedMonths.has(monthIndex(item.date)),
    );
    for (const event of chartEvents) {
      const index = monthIndex(event.date);
      if (index >= 0 && index < 12) {
        values[index] += event.attendees.length;
        eventCounts[index] += 1;
      }
    }
    const maximum = Math.max(1, ...monthIndices.map((index) => values[index]));
    const heights = values.map((value) => (value ? Math.max(14, (value / maximum) * 96) : 0));
    const trendPoints = monthIndices
      .map((month, position) =>
        eventCounts[month] ? { x: 50 + position * 100, y: 100 - heights[month] } : null,
      )
      .filter(Boolean);
    const trendPath = createSmoothTrendPath(trendPoints);
    const viewWidth = Math.max(100, monthIndices.length * 100);
    const monthLabel = monthIndices.map((index) => `${index + 1}月`).join("、");
    return `<div class="month-chart" aria-label="${year} 年${monthLabel}出席人次">
      <div class="month-chart-scale">峰值 ${maximum} 人次</div>
      <svg class="month-trend" viewBox="0 0 ${viewWidth} 100" preserveAspectRatio="none" aria-hidden="true">
        ${
          trendPath
            ? `<path d="${trendPath}" vector-effect="non-scaling-stroke"></path>`
            : ""
        }
      </svg>
      <div class="month-chart-bars month-count-${monthIndices.length}">
        ${monthIndices
        .map(
          (index) => `
        <div class="month-bar">
          <div class="month-bar-track">
            <span class="month-bar-fill bar-height-${
              values[index] ? Math.max(10, Math.round(heights[index] / 5) * 5) : 0
            }"></span>
          </div>
          <span class="month-bar-caption"><strong>${values[index]}</strong><small>${index + 1}月</small></span>
        </div>`,
        )
        .join("")}
      </div>
    </div>`;
  }

  function renderActivityDateChart(events, monthValue) {
    const orderedEvents = [...events].sort((left, right) => left.date.localeCompare(right.date));
    if (!orderedEvents.length) {
      return renderEmpty("这个月还没有已完成活动", "完成一次登记后，这里会按活动日期生成图表。");
    }
    const maximum = Math.max(1, ...orderedEvents.map((event) => event.attendees.length));
    const heights = orderedEvents.map((event) =>
      event.attendees.length ? Math.max(14, (event.attendees.length / maximum) * 96) : 0,
    );
    const points = heights.map((height, index) => ({ x: 50 + index * 100, y: 100 - height }));
    const viewWidth = Math.max(100, orderedEvents.length * 100);
    return `<div class="activity-date-chart" aria-label="${formatMonth(monthValue)}每次活动出席">
      <div class="month-chart-scale">峰值 ${maximum} 人</div>
      <svg class="activity-date-trend" viewBox="0 0 ${viewWidth} 100" preserveAspectRatio="none" aria-hidden="true">
        <path d="${createSmoothTrendPath(points)}" vector-effect="non-scaling-stroke"></path>
      </svg>
      <div class="activity-date-bars">
        ${orderedEvents
          .map((event, index) => {
            const date = new Date(`${event.date}T12:00:00`);
            const bucket = event.attendees.length
              ? Math.max(10, Math.round(heights[index] / 5) * 5)
              : 0;
            return `<div class="activity-date-bar">
              <div class="month-bar-track">
                <span class="month-bar-fill bar-height-${bucket}"></span>
              </div>
              <span class="activity-date-caption">
                <strong>${event.attendees.length}</strong>
                <small>${date.getMonth() + 1}/${date.getDate()}</small>
                <em>${escapeHtml(event.name || event.type)}</em>
              </span>
            </div>`;
          })
          .join("")}
      </div>
    </div>`;
  }

  function createSmoothTrendPath(points) {
    if (!points.length) return "";
    if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
    let path = `M ${points[0].x} ${points[0].y}`;
    for (let index = 1; index < points.length; index += 1) {
      const previous = points[index - 1];
      const current = points[index];
      const middleX = (previous.x + current.x) / 2;
      const middleY = (previous.y + current.y) / 2;
      path += ` Q ${previous.x} ${previous.y} ${middleX} ${middleY}`;
    }
    const last = points.at(-1);
    path += ` T ${last.x} ${last.y}`;
    return path;
  }

  function renderEmpty(title, copy) {
    return `<div class="empty-state">
      <span class="empty-state-mark">◇</span>
      <strong>${escapeHtml(title)}</strong>
      <p>${escapeHtml(copy)}</p>
    </div>`;
  }

  function renderCheckin() {
    setPageHeading("WEEKLY REGISTER", app.editingEventId ? "登记出席" : "每周登记");
    if (app.editingEventId) {
      renderAttendanceEditor();
      return;
    }

    const query = normalizeText(app.eventSearch);
    const monthEvents = app.data.events.filter((event) => event.date.startsWith(app.checkinMonth));
    const events = [...monthEvents]
      .filter((event) => {
        if (app.eventFilter !== "all" && event.status !== app.eventFilter) return false;
        if (!query) return true;
        return normalizeText(`${event.name}${event.type}${event.date}`).includes(query);
      })
      .sort((left, right) => right.date.localeCompare(left.date));

    elements.main.innerHTML = `
      <div class="view-enter">
        <section class="month-register-heading">
          <div class="month-context-bar">
            <button class="icon-button" type="button" data-checkin-month="-1" aria-label="上一个月">←</button>
            <div>
              <small>按月查看登记</small>
              <strong>${formatMonth(app.checkinMonth)}</strong>
            </div>
            <button class="icon-button" type="button" data-checkin-month="1" aria-label="下一个月">→</button>
          </div>
          <div class="month-register-summary">
            <strong>${monthEvents.filter((event) => event.status === "completed").length}</strong>
            <small>已完成登记</small>
          </div>
          <button class="primary-button compact weekly-new-event" type="button" data-event-action="new">
            <span aria-hidden="true">＋</span> 新建活动
          </button>
        </section>
        <div class="view-toolbar">
          <div class="toolbar-group">
            <label class="search-field">
              <span class="sr-only"></span>
              <input id="event-search" type="search" placeholder="搜索活动或日期" value="${escapeHtml(
                app.eventSearch,
              )}" />
            </label>
          </div>
        </div>
        <div class="filter-pills" aria-label="活动状态筛选">
          ${[
            ["all", "全部"],
            ["draft", "待完成"],
            ["completed", "已完成"],
            ["archived", "已归档"],
          ]
            .map(
              ([value, label]) =>
                `<button class="filter-pill ${
                  app.eventFilter === value ? "active" : ""
                }" type="button" data-event-filter="${value}">${label}</button>`,
            )
            .join("")}
        </div>
        <div class="card-list monthly-event-list">
          ${
            events.length
              ? events.map(renderEventCard).join("")
              : renderEmpty("没有符合条件的活动", "可以清除筛选或新建一场活动。")
          }
        </div>
      </div>
    `;

    bindLiveSearch("#event-search", "eventSearch", renderCheckin);
    elements.main.querySelectorAll("[data-checkin-month]").forEach((button) => {
      button.addEventListener("click", () => {
        app.checkinMonth = addMonths(app.checkinMonth, Number(button.dataset.checkinMonth));
        renderCheckin();
      });
    });
    elements.main.querySelectorAll("[data-event-filter]").forEach((button) => {
      button.addEventListener("click", () => {
        app.eventFilter = button.dataset.eventFilter;
        renderCheckin();
      });
    });
    bindEventActions(elements.main);
  }

  function renderEventCard(event) {
    const date = new Date(`${event.date}T12:00:00`);
    const statusLabel = { draft: "待完成", completed: "已完成", archived: "已归档" }[
      event.status
    ];
    return `
      <article class="event-card">
        <div class="event-date">
          <strong>${date.getDate()}</strong>
          <small>${date.getMonth() + 1}月 · 周${"日一二三四五六"[date.getDay()]}</small>
        </div>
        <div class="event-main">
          <h3>${escapeHtml(event.name || event.type)}</h3>
          <div class="event-meta">
            <span class="type-badge">${escapeHtml(event.type)}</span>
            <span class="status-badge ${event.status}">${statusLabel}</span>
            <span>${event.attendees.length} 人出席</span>
            ${event.host ? `<span>主持：${escapeHtml(event.host)}</span>` : ""}
          </div>
        </div>
        <div class="event-actions">
          ${
            event.status === "archived"
              ? `<button class="ghost-button" type="button" data-event-action="restore" data-event-id="${event.id}">恢复</button>`
              : `<button class="quiet-button" type="button" data-event-action="edit" data-event-id="${event.id}">编辑信息</button>
                 <button class="primary-button compact" type="button" data-event-action="attendance" data-event-id="${
                   event.id
                 }">${event.status === "completed" ? "查看 / 修正" : "登记出席"}</button>`
          }
        </div>
      </article>
    `;
  }

  function bindEventActions(container) {
    container.querySelectorAll("[data-event-action]").forEach((button) => {
      button.addEventListener("click", () => {
        const action = button.dataset.eventAction;
        const id = button.dataset.eventId;
        if (action === "new") openEventForm();
        if (action === "edit") openEventForm(id);
        if (action === "attendance") openAttendanceEditor(id);
        if (action === "restore") restoreEvent(id);
      });
    });
  }

  function openEventForm(eventId = null) {
    const event = eventId ? app.data.events.find((item) => item.id === eventId) : null;
    const defaultDate = event?.date || nextSunday();
    openModal({
      kicker: event ? "编辑活动" : "新增活动",
      title: event ? "活动信息" : "建立一场活动",
      html: `
        <form id="event-form" class="form-grid">
          <div class="field">
            <label for="event-date">日期</label>
            <input id="event-date" name="date" type="date" value="${escapeHtml(defaultDate)}" required />
          </div>
          <div class="field">
            <label for="event-time">时间（选填）</label>
            <input id="event-time" name="eventTime" type="time" value="${escapeHtml(event?.eventTime || "")}" />
          </div>
          <div class="field">
            <label for="event-type">活动类型</label>
            <input id="event-type" name="type" list="event-types" value="${escapeHtml(
              event?.type || MAIN_EVENT_TYPE,
            )}" required />
            <datalist id="event-types">
              <option value="主日聚会"></option>
              <option value="团契"></option>
              <option value="培训"></option>
              <option value="节庆活动"></option>
              <option value="其他活动"></option>
            </datalist>
          </div>
          <div class="field">
            <label for="event-name">活动名称</label>
            <input id="event-name" name="name" value="${escapeHtml(event?.name || MAIN_EVENT_TYPE)}" required />
          </div>
          <div class="field">
            <label for="sermon-speaker">讲道 / 分享</label>
            <input id="sermon-speaker" name="sermonSpeaker" value="${escapeHtml(
              event?.sermonSpeaker || "",
            )}" />
          </div>
          <div class="field">
            <label for="worship-leader">敬拜</label>
            <input id="worship-leader" name="worshipLeader" value="${escapeHtml(
              event?.worshipLeader || "",
            )}" />
          </div>
          <div class="field">
            <label for="event-host">主持</label>
            <input id="event-host" name="host" value="${escapeHtml(event?.host || "")}" />
          </div>
          <div class="field full">
            <label for="event-note">聚会情况 / 活动备注</label>
            <textarea id="event-note" name="eventNote" placeholder="可留空">${escapeHtml(
              event?.eventNote || "",
            )}</textarea>
          </div>
          <div class="form-actions ${event ? "split" : ""}">
            ${
              event && event.status !== "archived"
                ? `<button class="danger-button" type="button" id="archive-event">归档活动</button>`
                : ""
            }
            <div class="form-actions-group">
              <button class="quiet-button" type="button" data-close-modal>取消</button>
            <button class="primary-button" type="submit">${event ? "保存修改" : "建立并登记"}</button>
            </div>
          </div>
        </form>
      `,
      onOpen: () => {
        const form = document.querySelector("#event-form");
        form.addEventListener("submit", async (submitEvent) => {
          submitEvent.preventDefault();
          const values = Object.fromEntries(new FormData(form));
          const duplicate = app.data.events.find(
            (item) =>
              item.id !== eventId &&
              item.status !== "archived" &&
              item.date === values.date &&
              normalizeText(item.type) === normalizeText(values.type),
          );
          if (duplicate) {
            showToast("同一天已有相同类型的活动，请先检查。", "error");
            return;
          }
          if (event) {
            Object.assign(event, values, { updatedAt: nowIso() });
          } else {
            const created = {
              id: uid("event"),
              ...values,
              status: "draft",
              attendees: [],
              createdAt: nowIso(),
            };
            app.data.events.push(created);
            app.editingEventId = created.id;
            app.attendanceDraftSelection = new Set();
            app.view = "checkin";
          }
          app.checkinMonth = values.date.slice(0, 7);
          app.data.meta.isSample = false;
          closeModal();
          await saveState();
          render();
        });

        document.querySelectorAll("[data-close-modal]").forEach((button) => {
          button.addEventListener("click", closeModal);
        });
        document.querySelector("#archive-event")?.addEventListener("click", () => {
          closeModal();
          confirmArchiveEvent(event.id);
        });
      },
    });
  }

  function nextSunday() {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    const days = (7 - date.getDay()) % 7;
    date.setDate(date.getDate() + days);
    return toIsoDate(date);
  }

  function openAttendanceEditor(eventId) {
    app.view = "checkin";
    app.editingEventId = eventId;
    const event = app.data.events.find((item) => item.id === eventId);
    app.attendanceDraftSelection = new Set(event?.attendees || []);
    app.attendanceSearch = "";
    app.attendanceFilter = "all";
    window.location.hash = "checkin";
    render();
  }

  function renderAttendanceEditor() {
    const event = app.data.events.find((item) => item.id === app.editingEventId);
    if (!event) {
      app.editingEventId = null;
      renderCheckin();
      return;
    }
    const currentYear = new Date().getFullYear();
    const members = app.data.members
      .filter((member) => {
        if (member.status === "left") return false;
        if (app.attendanceFilter === "regular" && member.memberType !== "regular") return false;
        if (app.attendanceFilter === "new" && member.memberType !== "new") return false;
        if (app.attendanceFilter === "paused" && member.status !== "paused") return false;
        return true;
      })
      .map((member) => ({ member, yearTotal: memberStats(member, currentYear).yearTotal }))
      .sort((left, right) => {
        if (app.attendanceSort === "count" && right.yearTotal !== left.yearTotal) {
          const difference = right.yearTotal - left.yearTotal;
          return app.attendanceSortDirection === "desc" ? difference : -difference;
        }
        return memberDisplayName(left.member).localeCompare(memberDisplayName(right.member), "zh-CN");
      });
    if (!(app.attendanceDraftSelection instanceof Set)) {
      app.attendanceDraftSelection = new Set(event.attendees);
    }

    elements.main.innerHTML = `
      <div class="attendance-editor view-enter">
        <header class="attendance-head">
          <div>
            <button class="text-button" type="button" id="back-to-events">← 返回活动列表</button>
            <h2>${escapeHtml(event.name || event.type)}</h2>
            <p>${formatDate(event.date, { weekday: true })} · ${
              event.status === "completed" ? "已完成，可修正后重新保存" : "草稿尚未计入分析"
            }</p>
          </div>
          <div class="attendance-count">
            <strong id="selected-count">${app.attendanceDraftSelection.size}</strong>
            <small>已勾选</small>
          </div>
        </header>
        <div class="attendance-controls">
          <label class="search-field">
            <input id="attendance-search" type="search" placeholder="中文、英文或拼音模糊搜索" value="${escapeHtml(
              app.attendanceSearch,
            )}" />
          </label>
          <div class="toolbar-group">
            <button class="ghost-button" type="button" id="select-none">清空</button>
            <button class="quiet-button" type="button" id="select-all">全选</button>
          </div>
        </div>
        <div class="attendance-filter-row">
          <div class="filter-pills" aria-label="按人员属性筛选">
            ${[
              ["all", "全部人员"],
              ["regular", "固定成员"],
              ["new", "新朋友"],
              ["paused", "暂停提醒"],
            ]
              .map(
                ([value, label]) =>
                  `<button class="filter-pill ${
                    app.attendanceFilter === value ? "active" : ""
                  }" type="button" data-attendance-filter="${value}">${label}</button>`,
              )
              .join("")}
          </div>
          <div class="sort-pills" aria-label="人员排序">
            <button class="sort-pill ${app.attendanceSort === "name" ? "active" : ""}" type="button"
              data-attendance-sort="name">姓名排序</button>
            <button class="sort-pill ${app.attendanceSort === "count" ? "active" : ""}" type="button"
              data-attendance-sort="count">今年出席 ${
                app.attendanceSort === "count" && app.attendanceSortDirection === "asc" ? "↑" : "↓"
              }</button>
          </div>
        </div>
        <div id="attendance-grid" class="attendance-grid">
          ${members
            .map(
              ({ member, yearTotal }) => `
            <label class="attendance-person ${
              app.attendanceDraftSelection.has(member.id) ? "checked" : ""
            }"
              data-search-text="${escapeHtml(
                `${member.primaryName} ${member.romanizedName} ${member.secondaryName} ${member.personalNote}`,
              )}">
              <input type="checkbox" value="${member.id}" ${
                 app.attendanceDraftSelection.has(member.id) ? "checked" : ""
               } />
              <span class="check-mark" aria-hidden="true">✓</span>
              <span class="attendance-person-copy">
                <strong>${escapeHtml(memberDisplayName(member))}</strong>
                <small>${escapeHtml(
                  member.romanizedName || member.secondaryName || (member.memberType === "regular" ? "固定成员" : "新朋友"),
                )}</small>
              </span>
              <span class="attendance-year-count"><strong>${yearTotal}</strong><small>今年</small></span>
            </label>`,
            )
            .join("")}
        </div>
        <footer class="attendance-savebar">
          <p>只有“完成登记”后，本场活动才进入分析和提醒。</p>
          <div class="attendance-savebar-actions">
            <button class="quiet-button" type="button" id="save-draft">保存草稿</button>
            <button class="primary-button" type="button" id="complete-event">
              ${event.status === "completed" ? "保存修正" : "完成登记"}
            </button>
          </div>
        </footer>
      </div>
    `;

    const grid = elements.main.querySelector("#attendance-grid");
    const count = elements.main.querySelector("#selected-count");
    const updateSelectedCount = () => {
      count.textContent = String(app.attendanceDraftSelection.size);
    };
    const applySearch = () => {
      const query = app.attendanceSearch;
      grid.querySelectorAll(".attendance-person").forEach((row) => {
        row.hidden = Boolean(query) && !fuzzyTextMatch(row.dataset.searchText, query);
      });
    };
    grid.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) app.attendanceDraftSelection.add(checkbox.value);
        else app.attendanceDraftSelection.delete(checkbox.value);
        checkbox.closest(".attendance-person").classList.toggle("checked", checkbox.checked);
        updateSelectedCount();
      });
    });

    elements.main.querySelector("#attendance-search").addEventListener("input", (inputEvent) => {
      app.attendanceSearch = inputEvent.target.value;
      applySearch();
    });
    applySearch();
    elements.main.querySelectorAll("[data-attendance-filter]").forEach((button) => {
      button.addEventListener("click", () => {
        app.attendanceFilter = button.dataset.attendanceFilter;
        renderAttendanceEditor();
      });
    });
    elements.main.querySelectorAll("[data-attendance-sort]").forEach((button) => {
      button.addEventListener("click", () => {
        if (button.dataset.attendanceSort === "count" && app.attendanceSort === "count") {
          app.attendanceSortDirection =
            app.attendanceSortDirection === "desc" ? "asc" : "desc";
        } else {
          app.attendanceSort = button.dataset.attendanceSort;
          app.attendanceSortDirection = "desc";
        }
        renderAttendanceEditor();
      });
    });
    elements.main.querySelector("#select-all").addEventListener("click", () => {
      grid.querySelectorAll(".attendance-person:not([hidden]) input").forEach((checkbox) => {
        checkbox.checked = true;
        app.attendanceDraftSelection.add(checkbox.value);
        checkbox.closest(".attendance-person").classList.add("checked");
      });
      updateSelectedCount();
    });
    elements.main.querySelector("#select-none").addEventListener("click", () => {
      grid.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
        checkbox.checked = false;
        app.attendanceDraftSelection.delete(checkbox.value);
        checkbox.closest(".attendance-person").classList.remove("checked");
      });
      updateSelectedCount();
    });
    elements.main.querySelector("#back-to-events").addEventListener("click", () => {
      app.editingEventId = null;
      app.attendanceDraftSelection = new Set();
      renderCheckin();
    });
    elements.main.querySelector("#save-draft").addEventListener("click", async () => {
      await persistAttendanceFromEditor(event, "draft");
    });
    elements.main.querySelector("#complete-event").addEventListener("click", () => {
      const selectedCount = app.attendanceDraftSelection.size;
      openModal({
        kicker: event.status === "completed" ? "保存修正" : "完成登记",
        title: `确认 ${selectedCount} 人出席？`,
        html: `
          <p class="notice">完成后，本场未勾选人员会按“未出席”参与连续缺席计算。之后仍可重新打开修正。</p>
          <div class="form-actions">
            <button class="quiet-button" type="button" data-close-modal>返回检查</button>
            <button class="primary-button" type="button" id="confirm-complete">确认完成</button>
          </div>`,
        onOpen: () => {
          document.querySelector("[data-close-modal]").addEventListener("click", closeModal);
          document.querySelector("#confirm-complete").addEventListener("click", async () => {
            closeModal();
            await persistAttendanceFromEditor(event, "completed");
          });
        },
      });
    });
  }

  async function persistAttendanceFromEditor(event, status) {
    const selected = Array.from(app.attendanceDraftSelection);
    const previousAttendees = new Set(event.attendees);
    event.attendees = selected;
    event.status = status;
    event.updatedAt = nowIso();
    if (status === "completed") {
      event.completedAt = nowIso();
      resolveRecoveredFollowUps(selected.filter((id) => !previousAttendees.has(id)));
    }
    app.data.meta.isSample = false;
    await saveState();
    showToast(status === "completed" ? "登记已完成，分析与提醒已更新。" : "草稿已保存。");
    app.editingEventId = null;
    app.attendanceDraftSelection = new Set();
    app.checkinMonth = event.date.slice(0, 7);
    renderCheckin();
  }

  function resolveRecoveredFollowUps(memberIds) {
    for (const memberId of memberIds) {
      const latest = latestFollowUp(memberId);
      if (latest && latest.status !== "resolved") {
        app.data.followUps.push({
          id: uid("followup"),
          memberId,
          status: "resolved",
          note: "再次出席，系统自动解除当前提醒。",
          createdAt: nowIso(),
        });
      }
    }
  }

  function confirmArchiveEvent(eventId) {
    const event = app.data.events.find((item) => item.id === eventId);
    if (!event) return;
    openModal({
      kicker: "保留历史",
      title: "归档这场活动？",
      html: `
        <p class="notice">归档后，该活动不会进入统计和提醒，但出席记录仍保留，可随时恢复。</p>
        <div class="form-actions">
          <button class="quiet-button" type="button" data-close-modal>取消</button>
          <button class="danger-button" type="button" id="confirm-archive-event">确认归档</button>
        </div>`,
      onOpen: () => {
        document.querySelector("[data-close-modal]").addEventListener("click", closeModal);
        document.querySelector("#confirm-archive-event").addEventListener("click", async () => {
          event.previousStatus = event.status;
          event.status = "archived";
          event.archivedAt = nowIso();
          closeModal();
          await saveState();
          render();
        });
      },
    });
  }

  async function restoreEvent(eventId) {
    const event = app.data.events.find((item) => item.id === eventId);
    if (!event) return;
    event.status = event.previousStatus || "draft";
    delete event.archivedAt;
    await saveState();
    render();
  }

  function renderPeople() {
    setPageHeading("PEOPLE MATRIX", "人员列表");
    const years = Array.from(
      new Set([new Date().getFullYear(), ...completedEvents().map((event) => yearOf(event.date))]),
    )
      .filter(Number.isFinite)
      .sort((left, right) => left - right);
    if (!years.includes(app.peopleYear)) app.peopleYear = years.at(-1);
    const events = completedEvents()
      .filter((event) => yearOf(event.date) === app.peopleYear)
      .sort((left, right) => left.date.localeCompare(right.date));
    const query = app.peopleSearch;
    const members = app.data.members
      .filter((member) => {
        if (app.peopleFilter === "regular" && member.memberType !== "regular") return false;
        if (app.peopleFilter === "new" && member.memberType !== "new") return false;
        if (app.peopleFilter === "paused" && member.status !== "paused") return false;
        if (app.peopleFilter === "left" && member.status !== "left") return false;
        return memberMatchesSearch(member, query);
      })
      .sort((left, right) => {
        if (left.status === "left" && right.status !== "left") return 1;
        if (right.status === "left" && left.status !== "left") return -1;
        return memberDisplayName(left).localeCompare(memberDisplayName(right), "zh-CN");
      });
    const monthGroups = [];
    for (const event of events) {
      const month = Number(event.date.slice(5, 7));
      const current = monthGroups.at(-1);
      if (current?.month === month) current.count += 1;
      else monthGroups.push({ month, count: 1 });
    }

    elements.main.innerHTML = `
      <div class="people-matrix-layout view-enter">
        <div class="analysis-toolbar">
          <div class="year-tabs" aria-label="人员列表年份">
            ${years
              .map(
                (year) =>
                  `<button class="year-tab ${year === app.peopleYear ? "active" : ""}" type="button"
                    data-people-year="${year}">${year} 年</button>`,
              )
              .join("")}
          </div>
          <label class="search-field analysis-search">
            <input id="people-search" type="search" placeholder="中文、英文或拼音模糊搜索" value="${escapeHtml(
              app.peopleSearch,
            )}" />
          </label>
          <button class="primary-button compact" type="button" id="add-person">
            <span aria-hidden="true">＋</span> 添加人员
          </button>
        </div>
        <div class="filter-pills" aria-label="人员筛选">
          ${[
            ["all", "全部"],
            ["regular", "固定成员"],
            ["new", "新朋友"],
            ["paused", "暂停提醒"],
            ["left", "已离开"],
          ]
            .map(
              ([value, label]) =>
                `<button class="filter-pill ${
                  app.peopleFilter === value ? "active" : ""
                }" type="button" data-people-filter="${value}">${label}</button>`,
            )
            .join("")}
        </div>
        <div class="matrix-legend">
          <span><i class="attendance-square present"></i> 已出席</span>
          <span><i class="attendance-square absent"></i> 未出席</span>
          <small>${members.length} 人 · ${events.length} 场已完成活动</small>
        </div>
        ${
          members.length && events.length
            ? `<div class="attendance-matrix-wrap">
                <table class="attendance-matrix">
                  <thead>
                    <tr>
                      <th class="matrix-name-column" rowspan="2">人员</th>
                      ${monthGroups
                        .map(
                          (group) =>
                            `<th class="matrix-month-heading" colspan="${group.count}">${group.month} 月</th>`,
                        )
                        .join("")}
                      <th class="matrix-total-column" rowspan="2">合计</th>
                    </tr>
                    <tr>
                      ${events
                        .map((event) => {
                          const date = new Date(`${event.date}T12:00:00`);
                          return `<th class="matrix-event-column" title="${escapeHtml(
                            event.name || event.type,
                          )}">
                            <strong>${date.getDate()}</strong>
                            <small>周${"日一二三四五六"[date.getDay()]}</small>
                          </th>`;
                        })
                        .join("")}
                    </tr>
                  </thead>
                  <tbody>
                    ${members
                      .map((member) => {
                        const total = events.filter((event) => event.attendees.includes(member.id)).length;
                        return `<tr>
                          <th class="matrix-name-column">
                            <button type="button" data-person-edit="${member.id}">
                              <strong>${escapeHtml(memberDisplayName(member))}</strong>
                              <small>${member.memberType === "regular" ? "固定成员" : "新朋友"}</small>
                            </button>
                          </th>
                          ${events
                            .map((event) => {
                              const present = event.attendees.includes(member.id);
                              return `<td><span class="attendance-square ${
                                present ? "present" : "absent"
                              }" title="${escapeHtml(memberDisplayName(member))} · ${formatDate(
                                event.date,
                                { short: true },
                              )} · ${present ? "已出席" : "未出席"}"></span></td>`;
                            })
                            .join("")}
                          <td class="matrix-total-column"><strong>${total}</strong></td>
                        </tr>`;
                      })
                      .join("")}
                  </tbody>
                </table>
              </div>`
            : renderEmpty(
                events.length ? "没有符合条件的人员" : `${app.peopleYear} 年还没有已完成活动`,
                events.length ? "可以清除筛选或添加一位人员。" : "完成活动登记后会生成出席矩阵。",
              )
        }
      </div>
    `;

    bindLiveSearch("#people-search", "peopleSearch", renderPeople);
    elements.main.querySelector("#add-person").addEventListener("click", () => openPersonForm());
    elements.main.querySelectorAll("[data-people-year]").forEach((button) => {
      button.addEventListener("click", () => {
        app.peopleYear = Number(button.dataset.peopleYear);
        renderPeople();
      });
    });
    elements.main.querySelectorAll("[data-people-filter]").forEach((button) => {
      button.addEventListener("click", () => {
        app.peopleFilter = button.dataset.peopleFilter;
        renderPeople();
      });
    });
    elements.main.querySelectorAll("[data-person-edit]").forEach((button) => {
      button.addEventListener("click", () => openPersonForm(button.dataset.personEdit));
    });
  }

  function openPersonForm(memberId = null) {
    const member = memberId ? getMember(memberId) : null;
    openModal({
      kicker: member ? "人员资料" : "新增人员",
      title: member ? memberDisplayName(member) : "添加一位同行者",
      html: `
        <form id="person-form" class="form-grid">
          <div class="field">
            <label for="primary-name">姓名（主）</label>
            <input id="primary-name" name="primaryName" value="${escapeHtml(
              member?.primaryName || "",
            )}" required />
          </div>
          <div class="field">
            <label for="romanized-name">拼音 / 英文名 / 昵称</label>
            <input id="romanized-name" name="romanizedName" value="${escapeHtml(
              member?.romanizedName || "",
            )}" />
          </div>
          <div class="field">
            <label for="secondary-name">姓名（次）</label>
            <input id="secondary-name" name="secondaryName" value="${escapeHtml(
              member?.secondaryName || "",
            )}" />
          </div>
          <div class="field">
            <label for="member-type">人员类别</label>
            <select id="member-type" name="memberType">
              <option value="regular" ${member?.memberType !== "new" ? "selected" : ""}>固定成员</option>
              <option value="new" ${member?.memberType === "new" ? "selected" : ""}>新朋友</option>
            </select>
          </div>
          <div class="field">
            <label for="member-status">状态</label>
            <select id="member-status" name="status">
              <option value="active" ${member?.status !== "paused" && member?.status !== "left" ? "selected" : ""}>活跃</option>
              <option value="paused" ${member?.status === "paused" ? "selected" : ""}>暂停提醒</option>
              <option value="left" ${member?.status === "left" ? "selected" : ""}>已离开</option>
            </select>
          </div>
          <div class="field">
            <label for="first-attendance">首次参加日期</label>
            <input id="first-attendance" name="firstAttendanceDate" type="date" value="${escapeHtml(
              member?.firstAttendanceDate || "",
            )}" />
          </div>
          <div class="field">
            <label for="regular-since">成为固定成员日期</label>
            <input id="regular-since" name="regularSince" type="date" value="${escapeHtml(
              member?.regularSince || "",
            )}" />
            <small>连续缺席只从这个日期以后计算。</small>
          </div>
          <div class="field full">
            <label for="personal-note">个人备注</label>
            <textarea id="personal-note" name="personalNote" placeholder="关系、信仰状况或其他必要信息">${escapeHtml(
              member?.personalNote || "",
            )}</textarea>
          </div>
          <div class="form-actions ${member ? "split" : ""}">
            ${member ? `<button class="danger-button" type="button" id="delete-person">删除成员</button>` : ""}
            <div class="form-actions-group">
              <button class="quiet-button" type="button" data-close-modal>取消</button>
              <button class="primary-button" type="submit">${member ? "保存资料" : "添加人员"}</button>
            </div>
          </div>
        </form>
      `,
      onOpen: () => {
        const form = document.querySelector("#person-form");
        const typeSelect = form.querySelector("#member-type");
        const regularSince = form.querySelector("#regular-since");
        typeSelect.addEventListener("change", () => {
          if (typeSelect.value === "regular" && !regularSince.value) regularSince.value = todayIso();
        });
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          const values = Object.fromEntries(new FormData(form));
          if (values.memberType === "regular" && !values.regularSince) {
            values.regularSince = todayIso();
          }
          if (member) {
            Object.assign(member, values, { updatedAt: nowIso() });
          } else {
            app.data.members.push({
              id: uid("member"),
              ...values,
              createdAt: nowIso(),
            });
          }
          app.data.meta.isSample = false;
          closeModal();
          await saveState();
          renderPeople();
        });
        document.querySelector("[data-close-modal]").addEventListener("click", closeModal);
        document
          .querySelector("#delete-person")
          ?.addEventListener("click", () => openDeletePersonConfirm(member.id));
      },
    });
  }

  function openDeletePersonConfirm(memberId) {
    const member = getMember(memberId);
    if (!member) return;
    const attendanceCount = app.data.events.reduce(
      (sum, event) => sum + (event.attendees.includes(memberId) ? 1 : 0),
      0,
    );
    const followUpCount = app.data.followUps.filter((item) => item.memberId === memberId).length;
    openModal({
      kicker: "删除成员",
      title: `确认删除 ${memberDisplayName(member)}？`,
      html: `
        <div class="notice danger-notice">
          删除后将同时从 ${attendanceCount} 场活动的出席名单中移除，并删除 ${followUpCount} 条跟进记录。
          这项操作会立即写入团队数据，无法在页面中撤销。
        </div>
        <div class="form-actions">
          <button class="quiet-button" type="button" data-close-modal>取消</button>
          <button class="danger-button" type="button" id="confirm-delete-person">确认删除</button>
        </div>
      `,
      onOpen: () => {
        document.querySelector("[data-close-modal]").addEventListener("click", closeModal);
        document.querySelector("#confirm-delete-person").addEventListener("click", async () => {
          app.data.members = app.data.members.filter((item) => item.id !== memberId);
          app.data.events.forEach((event) => {
            event.attendees = event.attendees.filter((id) => id !== memberId);
          });
          app.data.followUps = app.data.followUps.filter((item) => item.memberId !== memberId);
          closeModal();
          await saveState();
          showToast(`已删除 ${memberDisplayName(member)} 及其关联记录。`);
          renderPeople();
        });
      },
    });
  }

  function renderAnalysis() {
    setPageHeading("ANNUAL OVERVIEW", "年度总览");
    const years = Array.from(
      new Set([new Date().getFullYear(), ...app.data.events.map((event) => yearOf(event.date))]),
    )
      .filter(Number.isFinite)
      .sort((left, right) => left - right);
    if (!years.includes(Number(app.analysisYear))) {
      app.analysisYear = years.at(-1);
    }
    const selectedMonths = new Set(
      [...app.analysisMonths].filter((month) => Number.isInteger(month) && month >= 0 && month < 12),
    );
    if (!selectedMonths.size) selectedMonths.add(new Date().getMonth());
    app.analysisMonths = selectedMonths;
    const orderedMonths = [...selectedMonths].sort((left, right) => left - right);
    const memberRows = sortAnalysisRows(
      app.data.members
      .filter((member) => member.status !== "left")
      .map((member) => ({ member, stats: memberStats(member, app.analysisYear, selectedMonths) }))
      .filter(({ member }) => memberMatchesSearch(member, app.analysisSearch)),
    );
    const events = completedEvents().filter(
      (event) =>
        yearOf(event.date) === app.analysisYear && selectedMonths.has(monthIndex(event.date)),
    );
    const totalAttendance = events.reduce((sum, event) => sum + event.attendees.length, 0);
    const average = events.length ? Math.round((totalAttendance / events.length) * 10) / 10 : 0;
    const periodLabel =
      orderedMonths.length === 12
        ? `${app.analysisYear} 年`
        : orderedMonths.length === 1
          ? `${app.analysisYear} 年 ${orderedMonths[0] + 1} 月`
          : `所选 ${orderedMonths.length} 个月`;

    elements.main.innerHTML = `
      <div class="analysis-layout view-enter">
        <div class="analysis-toolbar">
          <div class="year-tabs" aria-label="按年份筛选">
            ${years
              .map(
                (year) =>
                  `<button class="year-tab ${year === app.analysisYear ? "active" : ""}" type="button"
                    data-analysis-year="${year}">${year} 年</button>`,
              )
              .join("")}
          </div>
          <label class="search-field analysis-search">
            <input id="analysis-search" type="search" placeholder="中文、英文或拼音模糊搜索" value="${escapeHtml(
              app.analysisSearch,
            )}" />
          </label>
        </div>
        <section class="analysis-month-filter" aria-label="月份多选筛选">
          <div class="analysis-month-filter-heading">
            <span>
              <small>月份筛选 · 可多选</small>
              <strong>已选择 ${orderedMonths.length} 个月</strong>
            </span>
            <button class="quiet-button month-select-all" type="button" id="select-all-analysis-months"
              ${orderedMonths.length === 12 ? "disabled" : ""}>全选月份</button>
          </div>
          <div class="analysis-month-options">
            ${Array.from({ length: 12 }, (_, index) => {
              const checked = selectedMonths.has(index);
              return `<label class="analysis-month-option ${checked ? "selected" : ""}">
                <input type="checkbox" data-analysis-month="${index}" ${checked ? "checked" : ""} />
                <span class="analysis-month-check" aria-hidden="true">${checked ? "✓" : ""}</span>
                <strong>${index + 1}月</strong>
              </label>`;
            }).join("")}
          </div>
        </section>
        <section class="analysis-summary">
          ${metricCard("已完成活动", events.length, "场")}
          ${metricCard(`${periodLabel}累计出席`, totalAttendance, "人次")}
          ${metricCard("场均出席", average, "人")}
        </section>
        <article class="surface-card">
          <div class="panel-heading">
            <div>
              <p class="section-kicker">${app.analysisYear} MONTHLY</p>
              <h3>年度月度趋势</h3>
              <p>仅显示已勾选月份，纵轴跟随实际峰值，柔和曲线显示月度走向</p>
            </div>
          </div>
          ${renderMonthChart(app.analysisYear, selectedMonths)}
        </article>
        <section>
          <div class="panel-heading">
            <div>
              <p class="section-kicker">PEOPLE DETAIL</p>
              <h3>个人出席明细</h3>
              <p>点击任意列标题排序；表格只显示当前勾选的月份</p>
            </div>
          </div>
          ${
            memberRows.length
              ? `${renderAnalysisTable(memberRows, orderedMonths)}${renderAnalysisMobile(
                  memberRows,
                  orderedMonths,
                )}`
              : renderEmpty("没有符合条件的人员", "可以清除搜索条件后查看。")
          }
        </section>
      </div>
    `;

    elements.main.querySelectorAll("[data-analysis-year]").forEach((button) => {
      button.addEventListener("click", () => {
        app.analysisYear = Number(button.dataset.analysisYear);
        renderAnalysis();
      });
    });
    elements.main.querySelector("#select-all-analysis-months").addEventListener("click", () => {
      app.analysisMonths = new Set(Array.from({ length: 12 }, (_, index) => index));
      renderAnalysis();
    });
    elements.main.querySelectorAll("[data-analysis-month]").forEach((input) => {
      input.addEventListener("change", () => {
        const month = Number(input.dataset.analysisMonth);
        if (input.checked) {
          app.analysisMonths.add(month);
        } else if (app.analysisMonths.size > 1) {
          app.analysisMonths.delete(month);
          if (app.analysisSort.key === `month-${month}`) {
            app.analysisSort = { key: "yearTotal", direction: "desc" };
          }
        } else {
          input.checked = true;
          showToast("请至少保留一个月份。", "error");
          return;
        }
        renderAnalysis();
      });
    });
    elements.main.querySelectorAll("[data-analysis-sort]").forEach((button) => {
      button.addEventListener("click", () => {
        const key = button.dataset.analysisSort;
        if (app.analysisSort.key === key) {
          app.analysisSort.direction = app.analysisSort.direction === "asc" ? "desc" : "asc";
        } else {
          app.analysisSort = {
            key,
            direction: key === "name" ? "asc" : "desc",
          };
        }
        renderAnalysis();
      });
    });
    bindLiveSearch("#analysis-search", "analysisSearch", renderAnalysis);
  }

  function sortAnalysisRows(rows) {
    const { key, direction } = app.analysisSort;
    const multiplier = direction === "asc" ? 1 : -1;
    return [...rows].sort((left, right) => {
      const leftValue = analysisSortValue(left, key);
      const rightValue = analysisSortValue(right, key);
      let comparison;
      if (typeof leftValue === "number" && typeof rightValue === "number") {
        comparison = leftValue - rightValue;
      } else {
        comparison = String(leftValue).localeCompare(String(rightValue), "zh-CN", {
          numeric: true,
          sensitivity: "base",
        });
      }
      if (comparison) return comparison * multiplier;
      return memberDisplayName(left.member).localeCompare(memberDisplayName(right.member), "zh-CN");
    });
  }

  function analysisSortValue(row, key) {
    if (key === "name") return memberDisplayName(row.member);
    if (key === "lastAttendance") return row.stats.lastAttendance || "";
    if (key === "allTotal") return row.stats.allTotal;
    if (key === "yearTotal") return row.stats.yearTotal;
    if (key === "consecutiveAbsence") return row.stats.consecutiveAbsence;
    if (key.startsWith("month-")) return row.stats.months[Number(key.slice(6))] || 0;
    return 0;
  }

  function renderAnalysisSortHeader(label, key) {
    const active = app.analysisSort.key === key;
    const direction = active ? app.analysisSort.direction : "none";
    return `<th aria-sort="${
      direction === "asc" ? "ascending" : direction === "desc" ? "descending" : "none"
    }"><button class="table-sort-button ${active ? "active" : ""}" type="button"
      data-analysis-sort="${key}">${escapeHtml(label)}<span aria-hidden="true">${
        active ? (direction === "asc" ? "↑" : "↓") : "↕"
      }</span></button></th>`;
  }

  function renderAnalysisTable(rows, selectedMonths) {
    const periodTotalLabel =
      selectedMonths.length === 12
        ? `${app.analysisYear} 合计`
        : selectedMonths.length === 1
          ? `${selectedMonths[0] + 1}月合计`
          : "所选月合计";
    return `
      <div class="table-wrap">
        <table class="analysis-table selected-months-${selectedMonths.length}">
          <thead>
            <tr>
              ${renderAnalysisSortHeader("姓名", "name")}
              ${renderAnalysisSortHeader("近期出席", "lastAttendance")}
              ${renderAnalysisSortHeader("历史累计", "allTotal")}
              ${renderAnalysisSortHeader(periodTotalLabel, "yearTotal")}
              ${selectedMonths
                .map((index) => renderAnalysisSortHeader(`${index + 1}月`, `month-${index}`))
                .join("")}
              ${renderAnalysisSortHeader("连续缺席", "consecutiveAbsence")}
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                ({ member, stats }) => `
              <tr>
                <td>${escapeHtml(memberDisplayName(member))}</td>
                <td>${stats.lastAttendance || "—"}</td>
                <td>${stats.allTotal}</td>
                <td><strong>${stats.yearTotal}</strong></td>
                ${selectedMonths.map((index) => `<td>${stats.months[index]}</td>`).join("")}
                <td>${stats.consecutiveAbsence}</td>
              </tr>`,
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderAnalysisMobile(rows, selectedMonths) {
    return `
      <div class="analysis-mobile-list">
        ${rows
          .map(
            ({ member, stats }) => `
          <article class="analysis-person-card">
            <div class="analysis-person-head">
              <span>
                <h3>${escapeHtml(memberDisplayName(member))}</h3>
                <small>${stats.lastAttendance ? `近期 ${stats.lastAttendance}` : "暂无出席记录"} · 历史 ${
                  stats.allTotal
                } 次</small>
              </span>
              <strong>${stats.yearTotal}</strong>
            </div>
            <div class="mini-months month-count-${Math.min(selectedMonths.length, 6)}">
              ${selectedMonths
                .map(
                  (index) =>
                    `<span class="mini-month"><small>${index + 1}月</small><strong>${stats.months[index]}</strong></span>`,
                )
                .join("")}
            </div>
          </article>`,
          )
          .join("")}
      </div>
    `;
  }

  function renderFollowUps() {
    setPageHeading("CARE & FOLLOW UP", "需要关心");
    const reminders = computeReminders({ includeSnoozed: true });
    const critical = reminders.filter((item) => item.level === "critical").length;
    const warning = reminders.filter((item) => item.level === "warning").length;

    elements.main.innerHTML = `
      <div class="followup-page view-enter">
        <section class="followup-intro">
          <div>
            <p class="section-kicker">PEOPLE FIRST</p>
            <h2>及时看见，也留下关心的过程</h2>
            <p>连续 2 次未出席标黄，连续 3 次及以上标红。可为名单中的每个人自由添加备注、记录联系或暂缓提醒。</p>
          </div>
          <span class="followup-mark" aria-hidden="true">＋</span>
        </section>

        <section class="metric-grid followup-metrics" aria-label="关心提醒统计">
          ${metricCard("需要关心", reminders.length, "人")}
          ${metricCard("重点提醒", critical, "人")}
          ${metricCard("一般提醒", warning, "人")}
        </section>

        <section class="surface-card followup-list-panel">
          <div class="panel-heading">
            <div>
              <p class="section-kicker">FOLLOW UP LIST</p>
              <h3>关心名单与备注</h3>
              <p>备注会保存在本机数据中，并显示在对应人员的卡片内。</p>
            </div>
            <span class="count-badge">${reminders.length}</span>
          </div>
          ${
            reminders.length
              ? `<div class="reminder-list followup-page-list">${reminders.map(renderReminderCard).join("")}</div>`
              : renderEmpty("目前没有需要关心的人员", "完成主日聚会登记后，系统会按连续缺席次数自动更新。")
          }
        </section>
      </div>`;

    bindReminderActions(elements.main);
  }

  function bindReminderActions(container) {
    container.querySelectorAll("[data-reminder-action]").forEach((button) => {
      button.addEventListener("click", () => {
        const { reminderAction, memberId } = button.dataset;
        openFollowUpForm(memberId, reminderAction);
      });
    });
  }

  function renderReminderCard(item) {
    const latest = item.followUp;
    return `
      <article class="reminder-card ${item.level}">
        <span class="reminder-line" aria-hidden="true"></span>
        <div>
          <h3>${escapeHtml(memberDisplayName(item.member))}
            <span class="level-badge ${item.level}">连续 ${item.count} 次</span>
            ${item.snoozed ? `<span class="status-badge paused">暂缓至 ${item.followUp.snoozeUntil}</span>` : ""}
          </h3>
          <p>最近出席：${item.lastAttendance ? formatDate(item.lastAttendance) : "暂无记录"}</p>
          ${
            latest?.note
              ? `<div class="followup-note">${escapeHtml(latest.note)}<br><small>${escapeHtml(
                  latest.status === "contacted"
                    ? "已联系"
                    : latest.status === "snoozed"
                      ? "已暂缓"
                      : latest.status === "resolved"
                        ? "已解除"
                        : "跟进备注",
                )} · ${new Date(latest.createdAt).toLocaleString("zh-CN")}</small></div>`
              : ""
          }
        </div>
        <div class="reminder-actions">
          <button class="ghost-button" type="button" data-reminder-action="note" data-member-id="${
            item.member.id
          }">添加备注</button>
          <button class="quiet-button" type="button" data-reminder-action="contacted" data-member-id="${
            item.member.id
          }">已联系</button>
          <button class="warning-button" type="button" data-reminder-action="snoozed" data-member-id="${
            item.member.id
          }">暂缓</button>
        </div>
      </article>
    `;
  }

  function openFollowUpForm(memberId, action) {
    const member = getMember(memberId);
    if (!member) return;
    const isSnooze = action === "snoozed";
    const title = action === "contacted" ? "记录已联系" : isSnooze ? "暂缓提醒" : "添加跟进备注";
    openModal({
      kicker: "关心与跟进",
      title: `${memberDisplayName(member)} · ${title}`,
      html: `
        <form id="followup-form" class="form-grid">
          ${
            isSnooze
              ? `<div class="field full">
                  <label for="snooze-until">暂缓到</label>
                  <input id="snooze-until" name="snoozeUntil" type="date" value="${addDays(
                    todayIso(),
                    14,
                  )}" min="${todayIso()}" required />
                </div>`
              : ""
          }
          <div class="field full">
            <label for="followup-note">跟进备注</label>
            <textarea id="followup-note" name="note" placeholder="记录联系情况、需要或下一步">${escapeHtml(
              action === "contacted" ? "已联系。" : "",
            )}</textarea>
          </div>
          <div class="form-actions">
            <button class="quiet-button" type="button" data-close-modal>取消</button>
            <button class="primary-button" type="submit">保存跟进</button>
          </div>
        </form>
      `,
      onOpen: () => {
        const form = document.querySelector("#followup-form");
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          const values = Object.fromEntries(new FormData(form));
          app.data.followUps.push({
            id: uid("followup"),
            memberId,
            status: action === "note" ? "open" : action,
            note: values.note || "",
            snoozeUntil: values.snoozeUntil || "",
            absenceCount: computeConsecutiveAbsence(member),
            createdAt: nowIso(),
          });
          closeModal();
          await saveState();
          showToast("跟进记录已保存。");
          render();
        });
        document.querySelector("[data-close-modal]").addEventListener("click", closeModal);
      },
    });
  }

  function openDataTools() {
    const lanLinks = (app.serverInfo?.lanAddresses || [])
      .map((address) => `http://${address}:${app.serverInfo.port}/`)
      .join("<br>");
    openModal({
      kicker: "LOCAL DATA",
      title: "数据工具",
      wide: true,
      html: `
        <div class="tool-grid">
          <button class="tool-card" type="button" data-tool="import-excel">
            <span class="tool-icon">↥</span>
            <strong>导入现有 Excel</strong>
            <small>识别“基本成员”和“新成员”工作表，合并人员、活动与出席记录。</small>
          </button>
          <button class="tool-card" type="button" data-tool="export-excel">
            <span class="tool-icon">X</span>
            <strong>导出分析 Excel</strong>
            <small>导出个人汇总、活动明细、提醒清单、人员和出席数据。</small>
          </button>
          <button class="tool-card" type="button" data-tool="backup-json">
            <span class="tool-icon">↓</span>
            <strong>下载完整备份</strong>
            <small>保存包含所有资料与跟进记录的 JSON 文件，便于完整恢复。</small>
          </button>
          <button class="tool-card" type="button" data-tool="restore-json">
            <span class="tool-icon">↺</span>
            <strong>恢复完整备份</strong>
            <small>从本应用导出的 JSON 文件恢复；确认前不会覆盖当前数据。</small>
          </button>
        </div>
        <div class="notice" style="margin-top:16px">
          数据主机：${escapeHtml(app.serverInfo?.host || "本机")}。同一网络可访问：${
            lanLinks || "当前未检测到局域网地址"
          }<br>关闭主机上的服务窗口后，其他设备将无法访问。
        </div>
      `,
      onOpen: () => {
        document.querySelectorAll("[data-tool]").forEach((button) => {
          button.addEventListener("click", () => {
            const action = button.dataset.tool;
            closeModal();
            if (action === "import-excel") {
              elements.excelInput.value = "";
              elements.excelInput.click();
            }
            if (action === "export-excel") exportExcel();
            if (action === "backup-json") exportJsonBackup();
            if (action === "restore-json") {
              elements.jsonInput.value = "";
              elements.jsonInput.click();
            }
          });
        });
      },
    });
  }

  async function handleExcelSelection(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    showToast("正在读取 Excel，请稍候…");
    try {
      const imported = await parseAttendanceWorkbook(file);
      app.pendingImport = imported;
      openImportPreview(imported, file.name);
    } catch (error) {
      showToast(`导入失败：${error.message}`, "error");
    }
  }

  async function parseAttendanceWorkbook(file) {
    if (!window.XLSX) throw new Error("离线 Excel 组件未加载");
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: "array", cellDates: true });
    const basicName =
      workbook.SheetNames.find((name) => name === "基本成员") ||
      workbook.SheetNames.find((name) => name.includes("基本"));
    if (!basicName) throw new Error("找不到“基本成员”工作表");

    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[basicName], {
      header: 1,
      raw: true,
      defval: null,
    });
    const headerIndex = rows.findIndex(
      (row) =>
        row.some((value) => String(value ?? "").trim() === "姓名（主）") &&
        row.some((value) => String(value ?? "").trim() === "日期"),
    );
    if (headerIndex < 0) throw new Error("无法识别“基本成员”表头");

    const header = rows[headerIndex];
    const primaryNameColumn = header.findIndex((value) => String(value ?? "").trim() === "姓名（主）");
    const romanizedColumn = header.findIndex((value) =>
      /拼音|英文名|昵称/.test(String(value ?? "")),
    );
    const secondaryColumn = header.findIndex((value) => String(value ?? "").trim() === "姓名（次）");
    const dateLabelColumn = header.findIndex((value) => String(value ?? "").trim() === "日期");

    const eventColumns = [];
    for (let column = Math.max(dateLabelColumn + 1, secondaryColumn + 1); column < header.length; column++) {
      const date = excelDateToIso(header[column]);
      if (date) eventColumns.push({ column, date });
    }

    const importedMembers = [];
    const rowByMemberId = new Map();
    const ignoredNames = new Set(["汇总人次", "新成员数", "姓名（主）", "以下开始填写："]);
    for (let rowIndex = headerIndex + 1; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex] || [];
      const primaryName = String(row[primaryNameColumn] ?? "").trim();
      if (!primaryName || ignoredNames.has(primaryName)) continue;
      const sequenceLooksValid = /^\d+$/.test(String(row[0] ?? "").trim());
      const hasAttendance = eventColumns.some(({ column }) => isPresentValue(row[column]));
      const romanizedName = romanizedColumn >= 0 ? String(row[romanizedColumn] ?? "").trim() : "";
      const secondaryName = secondaryColumn >= 0 ? String(row[secondaryColumn] ?? "").trim() : "";
      if (!sequenceLooksValid && !hasAttendance && !romanizedName && !secondaryName) continue;

      const member = {
        id: uid("member"),
        primaryName,
        romanizedName,
        secondaryName,
        personalNote: "",
        memberType: row.some((value) => String(value ?? "").trim() === "新成员")
          ? "new"
          : "regular",
        status: "active",
        firstAttendanceDate: "",
        regularSince: "",
        createdAt: nowIso(),
        importedFrom: basicName,
      };
      importedMembers.push(member);
      rowByMemberId.set(member.id, row);
    }

    const roleRow = (label) =>
      rows.find((row) => row.some((value) => String(value ?? "").trim() === label)) || [];
    const sermonRow = roleRow("讲道");
    const worshipRow = roleRow("敬拜");
    const hostRow = roleRow("主持");
    const noteRow = roleRow("聚会情况");
    const eventNameRow = rows[Math.max(0, headerIndex - 1)] || [];

    const importedEvents = [];
    for (const { column, date } of eventColumns) {
      const attendeeIds = importedMembers
        .filter((member) => isPresentValue(rowByMemberId.get(member.id)?.[column]))
        .map((member) => member.id);
      const sermonSpeaker = String(sermonRow[column] ?? "").trim();
      const worshipLeader = String(worshipRow[column] ?? "").trim();
      const host = String(hostRow[column] ?? "").trim();
      const eventNote = String(noteRow[column] ?? "").trim();
      const specialName = String(eventNameRow[column] ?? "").trim();
      if (!attendeeIds.length && !sermonSpeaker && !worshipLeader && !host && !eventNote && !specialName) {
        continue;
      }
      importedEvents.push({
        id: uid("event"),
        type: MAIN_EVENT_TYPE,
        name: specialName || MAIN_EVENT_TYPE,
        date,
        status: "completed",
        sermonSpeaker,
        worshipLeader,
        host,
        eventNote,
        attendees: attendeeIds,
        createdAt: nowIso(),
        completedAt: nowIso(),
        importedFrom: basicName,
      });
    }

    for (const member of importedMembers) {
      const attendedDates = importedEvents
        .filter((event) => event.attendees.includes(member.id))
        .map((event) => event.date)
        .sort();
      member.firstAttendanceDate = attendedDates[0] || "";
      member.regularSince =
        member.memberType === "regular" ? attendedDates.at(-1) || todayIso() : "";
    }

    const newMemberSheetName =
      workbook.SheetNames.find((name) => name === "新成员") ||
      workbook.SheetNames.find((name) => name.includes("新成员"));
    if (newMemberSheetName) {
      mergeNewMemberSheet(workbook.Sheets[newMemberSheetName], importedMembers, newMemberSheetName);
    }

    return {
      members: importedMembers,
      events: importedEvents,
      followUps: [],
      summary: {
        members: importedMembers.length,
        events: importedEvents.length,
        attendances: importedEvents.reduce((sum, event) => sum + event.attendees.length, 0),
      },
    };
  }

  function mergeNewMemberSheet(sheet, members, sheetName) {
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null });
    const headerIndex = rows.findIndex((row) =>
      row.some((value) => String(value ?? "").trim() === "姓名（主）"),
    );
    if (headerIndex < 0) return;
    const header = rows[headerIndex];
    const primaryColumn = header.findIndex((value) => String(value ?? "").trim() === "姓名（主）");
    const romanColumn = header.findIndex((value) => /拼音/.test(String(value ?? "")));
    const secondaryColumn = header.findIndex((value) => String(value ?? "").trim() === "姓名（次）");
    const noteColumn = header.findIndex((value) => /个人备注/.test(String(value ?? "")));
    const firstDateColumn = header.findIndex((value) => /首次参加日期/.test(String(value ?? "")));

    for (let rowIndex = headerIndex + 1; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex] || [];
      const primaryName = String(row[primaryColumn] ?? "").trim();
      if (!primaryName || /模板|以下开始填写/.test(primaryName)) continue;
      const romanizedName = romanColumn >= 0 ? String(row[romanColumn] ?? "").trim() : "";
      const secondaryName = secondaryColumn >= 0 ? String(row[secondaryColumn] ?? "").trim() : "";
      const match = members.find(
        (member) =>
          normalizeText(member.primaryName) === normalizeText(primaryName) ||
          (romanizedName && normalizeText(member.romanizedName) === normalizeText(romanizedName)),
      );
      const values = {
        primaryName,
        romanizedName,
        secondaryName,
        personalNote: noteColumn >= 0 ? String(row[noteColumn] ?? "").trim() : "",
        memberType: "new",
        status: "active",
        firstAttendanceDate: firstDateColumn >= 0 ? excelDateToIso(row[firstDateColumn]) : "",
        regularSince: "",
        importedFrom: sheetName,
      };
      if (match) {
        if (!match.romanizedName) match.romanizedName = values.romanizedName;
        if (!match.secondaryName) match.secondaryName = values.secondaryName;
        if (!match.personalNote) match.personalNote = values.personalNote;
        if (!match.firstAttendanceDate) match.firstAttendanceDate = values.firstAttendanceDate;
        if (match.memberType !== "regular") match.memberType = "new";
      } else {
        members.push({ id: uid("member"), ...values, createdAt: nowIso() });
      }
    }
  }

  function excelDateToIso(value) {
    if (!value) return "";
    if (value instanceof Date && !Number.isNaN(value.getTime())) return toIsoDate(value);
    if (typeof value === "number" && window.XLSX?.SSF) {
      const parts = XLSX.SSF.parse_date_code(value);
      if (parts) {
        return `${parts.y}-${String(parts.m).padStart(2, "0")}-${String(parts.d).padStart(2, "0")}`;
      }
    }
    const text = String(value).trim();
    if (!text) return "";
    const parsed = new Date(text);
    if (!Number.isNaN(parsed.getTime())) return toIsoDate(parsed);
    return "";
  }

  function isPresentValue(value) {
    return value === 1 || String(value ?? "").trim() === "1";
  }

  function openImportPreview(imported, filename) {
    openModal({
      kicker: "EXCEL IMPORT",
      title: "核对导入结果",
      html: `
        <p style="margin-top:0;color:var(--ink-soft);font-size:.78rem;line-height:1.7">
          已读取 <strong>${escapeHtml(filename)}</strong>。导入会按姓名合并人员、按日期合并活动，不会直接删除现有记录。
        </p>
        <div class="import-summary">
          <div class="import-stat"><strong>${imported.summary.members}</strong><small>人员</small></div>
          <div class="import-stat"><strong>${imported.summary.events}</strong><small>有记录的活动</small></div>
          <div class="import-stat"><strong>${imported.summary.attendances}</strong><small>出席人次</small></div>
        </div>
        <div class="notice">${
          app.data.meta.isSample
            ? "当前为示例数据。确认后会清除示例并换成导入数据。"
            : "当前已有真实数据。确认后将合并，不会覆盖已有人员备注和跟进记录。"
        }</div>
        <div class="form-actions">
          <button class="quiet-button" type="button" data-close-modal>暂不导入</button>
          <button class="primary-button" type="button" id="confirm-import">确认导入</button>
        </div>
      `,
      onOpen: () => {
        document.querySelector("[data-close-modal]").addEventListener("click", closeModal);
        document.querySelector("#confirm-import").addEventListener("click", async () => {
          closeModal();
          applyImportedData(imported);
          await saveState();
          showToast(
            `已导入 ${imported.summary.members} 人、${imported.summary.events} 场活动和 ${imported.summary.attendances} 条出席记录。`,
          );
          navigate("analysis");
        });
      },
    });
  }

  function applyImportedData(imported) {
    if (app.data.meta.isSample) {
      app.data.members = imported.members;
      app.data.events = imported.events;
      app.data.followUps = [];
    } else {
      const idMap = new Map();
      for (const incoming of imported.members) {
        const existing = app.data.members.find(
          (member) =>
            normalizeText(member.primaryName) === normalizeText(incoming.primaryName) &&
            normalizeText(member.secondaryName) === normalizeText(incoming.secondaryName),
        );
        if (existing) {
          idMap.set(incoming.id, existing.id);
          for (const key of [
            "romanizedName",
            "secondaryName",
            "personalNote",
            "firstAttendanceDate",
            "regularSince",
          ]) {
            if (!existing[key] && incoming[key]) existing[key] = incoming[key];
          }
        } else {
          app.data.members.push(incoming);
          idMap.set(incoming.id, incoming.id);
        }
      }

      for (const incomingEvent of imported.events) {
        const remappedAttendees = incomingEvent.attendees
          .map((id) => idMap.get(id))
          .filter(Boolean);
        const existingEvent = app.data.events.find(
          (event) => event.date === incomingEvent.date && event.type === incomingEvent.type,
        );
        if (existingEvent) {
          existingEvent.attendees = Array.from(
            new Set([...existingEvent.attendees, ...remappedAttendees]),
          );
          for (const key of ["name", "eventTime", "sermonSpeaker", "worshipLeader", "host", "eventNote"]) {
            if (!existingEvent[key] && incomingEvent[key]) existingEvent[key] = incomingEvent[key];
          }
          if (existingEvent.status === "draft") existingEvent.status = "completed";
        } else {
          incomingEvent.attendees = remappedAttendees;
          app.data.events.push(incomingEvent);
        }
      }
    }
    app.data.meta = {
      ...app.data.meta,
      isSample: false,
      importedAt: nowIso(),
      appVersion: APP_VERSION,
    };
  }

  function exportExcel() {
    try {
      const workbook = buildExportWorkbook(app.analysisYear);
      XLSX.writeFile(workbook, `聚会出席分析-${todayIso()}.xlsx`, { compression: true });
      showToast("分析 Excel 已导出。");
    } catch (error) {
      showToast(`导出失败：${error.message}`, "error");
    }
  }

  function buildExportWorkbook(year) {
    if (!window.XLSX) throw new Error("离线 Excel 组件未加载");
    const workbook = XLSX.utils.book_new();
    const periodLabel = `${year}年合计`;
    const peopleRows = [
      [
        "姓名（主）",
        "拼音/英文名/昵称",
        "姓名（次）",
        "类别",
        "状态",
        periodLabel,
        ...Array.from({ length: 12 }, (_, index) => `${index + 1}月`),
        "连续缺席",
        "最近出席",
        "历史累计",
        "首次参加日期",
        "成为固定成员日期",
        "个人备注",
      ],
      ...app.data.members.map((member) => {
        const stats = memberStats(member, year);
        return [
          member.primaryName,
          member.romanizedName,
          member.secondaryName,
          member.memberType === "regular" ? "固定成员" : "新朋友",
          { active: "活跃", paused: "暂停提醒", left: "已离开" }[member.status],
          stats.yearTotal,
          ...stats.months,
          stats.consecutiveAbsence,
          stats.lastAttendance,
          stats.allTotal,
          member.firstAttendanceDate,
          member.regularSince,
          member.personalNote,
        ];
      }),
    ];
    appendSheet(workbook, "个人汇总", peopleRows, [16, 22, 16, 12, 12, 12, ...Array(12).fill(8), 12, 14, 12, 14, 18, 34]);

    const eventRows = [
      ["日期", "时间", "活动类型", "活动名称", "状态", "出席人数", "讲道/分享", "敬拜", "主持", "聚会情况"],
      ...[...app.data.events]
        .sort((left, right) => right.date.localeCompare(left.date))
        .map((event) => [
          event.date,
          event.eventTime || "",
          event.type,
          event.name,
          { draft: "草稿", completed: "已完成", archived: "已归档" }[event.status],
          event.attendees.length,
          event.sermonSpeaker,
          event.worshipLeader,
          event.host,
          event.eventNote,
        ]),
    ];
    appendSheet(workbook, "活动明细", eventRows, [14, 10, 16, 22, 12, 12, 18, 18, 18, 40]);

    const reminderRows = [
      ["姓名", "连续缺席次数", "提醒级别", "最近出席", "跟进状态", "跟进备注", "暂缓至"],
      ...computeReminders({ includeSnoozed: true }).map((item) => [
        memberDisplayName(item.member),
        item.count,
        item.level === "critical" ? "红色提醒" : "黄色提醒",
        item.lastAttendance,
        item.followUp?.status || "",
        item.followUp?.note || "",
        item.followUp?.snoozeUntil || "",
      ]),
    ];
    appendSheet(workbook, "提醒清单", reminderRows, [18, 14, 14, 14, 14, 42, 14]);

    const memberRows = [
      [
        "人员ID",
        "姓名（主）",
        "拼音/英文名/昵称",
        "姓名（次）",
        "个人备注",
        "人员类别",
        "状态",
        "首次参加日期",
        "成为固定成员日期",
      ],
      ...app.data.members.map((member) => [
        member.id,
        member.primaryName,
        member.romanizedName,
        member.secondaryName,
        member.personalNote,
        member.memberType === "regular" ? "固定成员" : "新朋友",
        { active: "活跃", paused: "暂停提醒", left: "已离开" }[member.status],
        member.firstAttendanceDate,
        member.regularSince,
      ]),
    ];
    appendSheet(workbook, "人员数据", memberRows, [42, 16, 22, 16, 40, 14, 14, 16, 18]);

    const attendanceRows = [["活动ID", "日期", "活动类型", "人员ID", "姓名", "出席"]];
    for (const event of app.data.events.filter((item) => item.status !== "archived")) {
      for (const memberId of event.attendees) {
        attendanceRows.push([
          event.id,
          event.date,
          event.type,
          memberId,
          memberDisplayName(getMember(memberId)),
          1,
        ]);
      }
    }
    appendSheet(workbook, "出席数据", attendanceRows, [42, 14, 16, 42, 18, 10]);

    return workbook;
  }

  function appendSheet(workbook, name, rows, widths) {
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet["!cols"] = widths.map((width) => ({ wch: width }));
    if (rows.length > 1) {
      sheet["!autofilter"] = { ref: XLSX.utils.encode_range({ r: 0, c: 0 }, { r: rows.length - 1, c: rows[0].length - 1 }) };
    }
    XLSX.utils.book_append_sheet(workbook, sheet, name);
  }

  function exportJsonBackup() {
    const payload = {
      format: "attendance-dashboard-backup",
      version: 1,
      appVersion: APP_VERSION,
      exportedAt: nowIso(),
      summary: {
        members: app.data.members.length,
        events: app.data.events.length,
        attendances: app.data.events.reduce(
          (total, event) => total + (event.attendees?.length || 0),
          0,
        ),
        followUps: app.data.followUps.length,
      },
      data: app.data,
    };
    downloadBlob(
      new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" }),
      `聚会出席完整备份-${todayIso()}.json`,
    );
    showToast("完整备份已下载。");
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handleJsonSelection(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const data = parsed?.format === "attendance-dashboard-backup" ? parsed.data : parsed;
      if (!Array.isArray(data?.members) || !Array.isArray(data?.events)) {
        throw new Error("这不是有效的看板备份文件");
      }
      openModal({
        kicker: "RESTORE BACKUP",
        title: "确认恢复完整备份？",
        html: `
          <div class="import-summary">
            <div class="import-stat"><strong>${data.members.length}</strong><small>人员</small></div>
            <div class="import-stat"><strong>${data.events.length}</strong><small>活动</small></div>
            <div class="import-stat"><strong>${data.followUps?.length || 0}</strong><small>跟进记录</small></div>
          </div>
          <div class="notice">恢复会用备份内容替换当前数据。主机仍会自动保留最近的数据版本。</div>
          <div class="form-actions">
            <button class="quiet-button" type="button" data-close-modal>取消</button>
            <button class="danger-button" type="button" id="confirm-restore">确认恢复</button>
          </div>`,
        onOpen: () => {
          document.querySelector("[data-close-modal]").addEventListener("click", closeModal);
          document.querySelector("#confirm-restore").addEventListener("click", async () => {
            app.data = ensureDataShape(data);
            closeModal();
            await saveState();
            showToast("完整备份已恢复。");
            navigate("analysis");
          });
        },
      });
    } catch (error) {
      showToast(`恢复失败：${error.message}`, "error");
    }
  }

  function openModal({ kicker = "编辑", title, html, wide = false, onOpen }) {
    elements.modalKicker.textContent = kicker;
    elements.modalTitle.textContent = title;
    elements.modalBody.innerHTML = html;
    elements.modal.classList.toggle("wide", wide);
    elements.modalBackdrop.hidden = false;
    document.body.style.overflow = "hidden";
    window.setTimeout(() => {
      const focusTarget = elements.modalBody.querySelector("input, select, textarea, button");
      focusTarget?.focus();
    }, 30);
    onOpen?.();
  }

  function closeModal() {
    elements.modalBackdrop.hidden = true;
    elements.modalBody.innerHTML = "";
    elements.modal.classList.remove("wide");
    document.body.style.overflow = "";
  }

  function showToast(message, type = "success") {
    const toast = document.createElement("div");
    toast.className = `toast ${type === "error" ? "error" : ""}`;
    toast.textContent = message;
    elements.toastRegion.append(toast);
    window.setTimeout(() => toast.remove(), 3600);
  }

  function saveState({ silent = false } = {}) {
    app.saveChain = app.saveChain.catch(() => null).then(async () => {
      try {
        const state = await api("/api/state", {
          method: "PUT",
          body: JSON.stringify({
            baseRevision: app.revision,
            data: app.data,
          }),
        });
        app.revision = Number(state.revision);
        app.data = ensureDataShape(state.data);
        if (!silent) {
          elements.serverLabel.textContent = app.serverInfo?.lanAddresses?.length
            ? `${app.serverInfo.lanAddresses[0]}:${app.serverInfo.port}`
            : `已保存 · r${app.revision}`;
        }
        return state;
      } catch (error) {
        if (error.status === 409 && error.body?.current) {
          app.revision = Number(error.body.current.revision);
          app.data = ensureDataShape(error.body.current.data);
          openModal({
            kicker: "同步冲突",
            title: "另一台设备刚刚更新了数据",
            html: `
              <p class="notice">为避免覆盖他人的修改，当前页面已加载主机上的最新版本。请重新执行刚才的操作。</p>
              <div class="form-actions">
                <button class="primary-button" type="button" id="conflict-reload">查看最新数据</button>
              </div>`,
            onOpen: () => {
              document.querySelector("#conflict-reload").addEventListener("click", () => {
                closeModal();
                render();
              });
            },
          });
          return null;
        }
        if (error.status === 401) showLogin();
        showToast(`保存失败：${error.message}`, "error");
        throw error;
      }
    });
    return app.saveChain;
  }

  window.__attendanceTest = {
    getState: () => structuredClone(app.data),
    getRevision: () => app.revision,
    computeReminders: () =>
      computeReminders({ includeSnoozed: true }).map((item) => ({
        member: memberDisplayName(item.member),
        count: item.count,
        level: item.level,
        snoozed: item.snoozed,
      })),
    parseAttendanceWorkbook,
    buildExportWorkbook,
    setView: navigate,
  };

  initialize();
})();
