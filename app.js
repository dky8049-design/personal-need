const defaultActivities = [
  { id: "full-mp", name: "Full MP", detail: "Check each item completed · 3 points each", unit: "done", goal: 6, type: "mp-checkbox", points: 3, items: ["MA", "NA", "TA", "GP", "SK", "SB"], icon: "◉" },
  { id: "bhajans", name: "Bhajans / śloka recitation", detail: "At least 10 minutes", unit: "minutes", goal: 10, type: "completion", points: 5, icon: "♫" },
  { id: "japa", name: "Japa before 10 am", detail: "Mark complete to earn 15 points", unit: "done", goal: 1, type: "completion", points: 15, icon: "◌" },
  { id: "class", name: "Brahmacārī class", detail: "4 hours per week · 10 points per hour", unit: "hours", goal: 4, type: "weekly-hours", frequency: "weekly", points: 10, icon: "▤" },
  { id: "pathan", name: "Pāṭhan · BV purports", detail: "6 hours per week · 20 points per hour", unit: "hours", goal: 6, type: "weekly-hours", frequency: "weekly", points: 20, icon: "▧" },
  { id: "shravana-sm", name: "Śravaṇam · SM", detail: "90-minute weekly target · 30 points", unit: "minutes", goal: 90, type: "weekly-minutes", frequency: "weekly", points: 30, icon: "◖" },
  { id: "shravana-sp", name: "Śravaṇam · SP", detail: "90-minute weekly target · 30 points", unit: "minutes", goal: 90, type: "weekly-minutes", frequency: "weekly", points: 30, icon: "◗" },
  { id: "sankirtan", name: "Saṅkīrtan / book distribution", detail: "50 points for going any day this week", unit: "done", goal: 1, type: "completion", frequency: "weekly", points: 50, icon: "✧" },
  { id: "bedtime", name: "To bed by 9:30 pm", detail: "Daily commitment", unit: "done", goal: 1, type: "completion", points: 15, icon: "☾" },
  { id: "wakeup", name: "Wake up by 4:00 am", detail: "Daily commitment", unit: "done", goal: 1, type: "completion", points: 15, icon: "☼" },
  { id: "rest", name: "Day rest", detail: "Less than 30 minutes", unit: "minutes", goal: 30, type: "under", points: 15, icon: "⌁" },
  { id: "seva", name: "Physical sevā", detail: "Prasādam, cleaning, chapati, sabji, yoga, etc.", unit: "done", goal: 1, type: "completion", points: 10, icon: "❋" },
  { id: "filling", name: "Daily filling", detail: "5 points for same-day saving · past entries stay editable", unit: "done", goal: 1, type: "daily-save", points: 5, icon: "✓" }
];
const dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const storageKeyPrefix = "sadhana-daily-log-v1";
let storageKey = storageKeyPrefix;
let authenticatedUser = null;
let state = { days: {}, submitted: {}, settings: normalizeSettings() };
let settings = normalizeSettings(state.settings);
let activities = settings.activities;
let selectedDate = dateKey(new Date());
let analysisPeriod = "week";
let analysisDate = new Date();
let remoteReady = false;
let storageMode = "mongodb";
let emailAuthMode = "password_login";
let saveTimer;
let saveQueue = Promise.resolve();
let replaceRemoteState = false;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeActivity(activity, index) {
  const defaultColors = {
    "full-mp": "#b7833d", bhajans: "#bc7250", japa: "#327c83", filling: "#8572a0",
    class: "#d17a58", pathan: "#6e8ec3", "shravana-sm": "#9277b4", "shravana-sp": "#4c9a8b",
    sankirtan: "#c3934e", bedtime: "#7385b1", wakeup: "#bd9146", rest: "#6c9592", seva: "#6b8c63"
  };
  const allowedTypes = ["mp-checkbox", "completion", "daily-save", "weekly-hours", "weekly-minutes", "under", "hourly", "checkbox", "number", "text", "textarea", "select", "multi-checkbox", "multi-select", "date", "time"];
  const value = activity && typeof activity === "object" ? activity : {};
  const fallback = defaultActivities[index] || {};
  const type = allowedTypes.includes(value.type) ? value.type : (fallback.type || "checkbox");
  const rawId = String(value.id || fallback.id || `field-${index + 1}`).toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 60);
  const items = Array.isArray(value.items) ? value.items : Array.isArray(value.options) ? value.options : fallback.items || [];
  const numeric = ["number", "weekly-hours", "weekly-minutes", "hourly", "under"].includes(type);
  const multi = ["mp-checkbox", "multi-checkbox", "multi-select"].includes(type);
  const rawRule = ["complete", "per-unit", "target", "below"].includes(value.scoreRule) ? value.scoreRule : null;
  return {
    id: rawId || `field-${index + 1}`,
    name: String(value.name || fallback.name || "New field").slice(0, 100),
    detail: String(value.detail || "").slice(0, 240),
    unit: String(typeof value.unit === "string" ? value.unit : fallback.unit || "").slice(0, 30),
    goal: Math.max(0, Number.isFinite(Number(value.goal)) ? Number(value.goal) : Number(fallback.goal) || 1),
    type,
    frequency: value.frequency === "weekly" || fallback.frequency === "weekly" ? value.frequency || fallback.frequency : "daily",
    points: Math.max(0, Number.isFinite(Number(value.points)) ? Number(value.points) : Number(fallback.points) || 0),
    icon: String(value.icon || fallback.icon || "✦").slice(0, 8),
    color: /^#[0-9a-f]{6}$/i.test(value.color || "") && !(value.color === "#58765b" && defaultActivities.some(item => item.id === rawId))
      ? value.color
      : defaultColors[rawId] || "#b35f30",
    scoreRule: numeric
      ? rawRule || (type === "under" ? "below" : type === "weekly-minutes" ? "target" : ["weekly-hours", "hourly"].includes(type) ? "per-unit" : "complete")
      : multi ? "per-unit" : "complete",
    step: Math.max(0.01, Number(value.step) || (["weekly-hours", "hourly"].includes(type) ? 0.25 : 1)),
    items: items.map(item => String(item).slice(0, 80)).filter(Boolean).slice(0, 30)
  };
}

function normalizeSettings(raw) {
  const defaults = {
    brandName: "bhakti.",
    practiceHeading: "Daily sādhana",
    dailyHeading: "Chant. Hear. Serve.|Grow in bhakti.",
    dailyCopy: "A peaceful space to nurture Kṛṣṇa consciousness through daily sādhana.",
    analysisHeading: "Notice your practice.|Grow in bhakti.",
    analysisCopy: "Explore your consistency, weekly commitments, and points across the periods that matter to you.",
    sidebarQuote: "Chant Hare Kṛṣṇa.|Remember Kṛṣṇa.",
    goalTrendsHeading: "Class, reading & śravaṇam",
    goalTrendsCopy: "Each chart shows progress toward your weekly targets for the selected period.",
    footerMessage: "Hare Kṛṣṇa, Hare Rāma",
    accentColor: "#b35f30",
    theme: "temple",
    density: "comfortable",
    chartColumns: "auto",
    submissionPoints: 44,
    activities: clone(defaultActivities)
  };
  const value = raw && typeof raw === "object" ? raw : {};
  const legacyDefaults = {
    brandName: "sādhana.",
    practiceHeading: "Daily practice",
    dailyHeading: "Your sādhana,|gently tracked.",
    dailyCopy: "A quiet space to keep your commitments, notice your rhythm, and begin again each day.",
    analysisHeading: "Notice your rhythm.|Grow with intention.",
    sidebarQuote: "Small, sincere steps|make a steady practice.",
    footerMessage: "Made for a mindful day"
  };
  const text = (key, maxLength) => {
    const saved = typeof value[key] === "string" ? value[key] : defaults[key];
    return (saved === legacyDefaults[key] ? defaults[key] : saved).slice(0, maxLength);
  };
  const source = Array.isArray(value.activities) ? value.activities : defaults.activities;
  const seen = new Set();
  const normalizedActivities = source.slice(0, 100).map((activity, index) => {
    const normalized = normalizeActivity(activity, index);
    if (seen.has(normalized.id)) normalized.id = `${normalized.id}-${index + 1}`;
    seen.add(normalized.id);
    return normalized;
  });
  return {
    brandName: text("brandName", 60),
    practiceHeading: text("practiceHeading", 80),
    dailyHeading: text("dailyHeading", 120),
    dailyCopy: text("dailyCopy", 240),
    analysisHeading: text("analysisHeading", 120),
    analysisCopy: text("analysisCopy", 240),
    sidebarQuote: text("sidebarQuote", 120),
    goalTrendsHeading: text("goalTrendsHeading", 80),
    goalTrendsCopy: text("goalTrendsCopy", 180),
    footerMessage: text("footerMessage", 80),
    accentColor: /^#[0-9a-f]{6}$/i.test(value.accentColor || "") && value.accentColor !== "#58765b" ? value.accentColor : defaults.accentColor,
    theme: ["black", "sadhu"].includes(value.theme) ? value.theme : defaults.theme,
    density: value.density === "compact" ? "compact" : "comfortable",
    chartColumns: ["one", "two"].includes(value.chartColumns) ? value.chartColumns : "auto",
    submissionPoints: Math.max(0, Math.min(10000, Number.isFinite(Number(value.submissionPoints)) ? Number(value.submissionPoints) : defaults.submissionPoints)),
    activities: normalizedActivities
  };
}

function normalizeState(value) {
  const source = value && typeof value === "object" ? value : {};
  return {
    days: source.days && typeof source.days === "object" && !Array.isArray(source.days) ? source.days : {},
    submitted: source.submitted && typeof source.submitted === "object" && !Array.isArray(source.submitted) ? source.submitted : {},
    settings: normalizeSettings(source.settings)
  };
}

function setSaveStatus(text, failed = false) {
  const status = document.getElementById("saveStatus");
  if (!status) return;
  status.textContent = text;
  status.classList.toggle("error", failed);
}

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status}).`);
  return result;
}

function persist(options = {}) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch (error) {
    console.error("Could not save the sādhana log.", error);
    alert("Your changes could not be saved in this browser. Check available storage and try again.");
  }
  if (!remoteReady) return;
  replaceRemoteState = replaceRemoteState || options.replaceAll === true;
  setSaveStatus("Saving…");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const replaceAll = replaceRemoteState;
    replaceRemoteState = false;
    const payload = JSON.stringify({ ...state, replaceAll });
    saveQueue = saveQueue.then(async () => {
      await apiRequest("/api/state", { method: "PUT", body: payload });
      setSaveStatus(storageMode === "local" ? "Saved on this computer" : "Saved to MongoDB");
    }).catch(error => {
      console.error("Could not save the sādhana tracker.", error);
      setSaveStatus("Save failed — retry your change", true);
    });
  }, 300);
}

function dateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function fromKey(key) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function mondayOf(date) {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return monday;
}

function weekDates(date) {
  const monday = mondayOf(date);
  return dayNames.map((_, index) => {
    const day = new Date(monday);
    day.setDate(monday.getDate() + index);
    return day;
  });
}

function dayData(key) {
  if (!state.days[key]) state.days[key] = {};
  return state.days[key];
}

function activityValue(activity, data) {
  const raw = data[activity.id];
  if (activity.type === "mp-checkbox") {
    if (typeof raw === "number" && Number.isFinite(raw)) return Math.min(activity.items.length, Math.floor(raw / activity.points));
    return activity.items.reduce((total, item, index) => {
      const saved = data[`${activity.id}-${item}`];
      const legacy = typeof raw === "number" ? index < Math.floor(raw / activity.points) : false;
      return total + (saved === undefined ? Number(legacy) : Number(saved === true || Number(saved) >= 3));
    }, 0);
  }
  if (activity.type === "completion" || activity.type === "checkbox") return raw === true || (activity.id === "japa" && Number(raw) > 0) ? 1 : 0;
  if (activity.type === "daily-save") return data.filledSameDay === true || data.filling === true ? 1 : 0;
  if (activity.type === "weekly-minutes" && raw === true) return 90;
  if ((activity.type === "under" || activity.type === "number" || activity.type === "weekly-hours" || activity.type === "weekly-minutes" || activity.type === "hourly") && raw === undefined && activity.scoreRule === "below") return undefined;
  if (["number", "weekly-hours", "weekly-minutes", "hourly", "under"].includes(activity.type)) {
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : 0;
  }
  if (activity.type === "multi-select" || activity.type === "multi-checkbox") {
    if (activity.type === "multi-checkbox" && !Array.isArray(raw)) return [];
    return Array.isArray(raw) ? raw : [];
  }
  return raw === undefined ? "" : String(raw);
}

function activityPoints(activity, value) {
  if (activity.type === "daily-save") return value > 0 ? activity.points : 0;
  if (activity.type === "mp-checkbox") return Math.min(value, activity.goal) * activity.points;
  if (["number", "weekly-hours", "weekly-minutes", "hourly", "under"].includes(activity.type)) {
    if (activity.scoreRule === "below") return value !== undefined && value < activity.goal ? activity.points : 0;
    if (activity.scoreRule === "target") return value >= activity.goal ? activity.points : 0;
    if (activity.scoreRule === "per-unit") return Math.round(Math.min(value, activity.goal) * activity.points * 100) / 100;
    return value > 0 ? activity.points : 0;
  }
  if (activity.type === "multi-checkbox" || activity.type === "multi-select") {
    const count = typeof value === "number" ? value : value.length;
    return Math.min(count, activity.goal) * activity.points;
  }
  return value && String(value).trim() ? activity.points : 0;
}

function activityMaxPoints(activity) {
  return activity.type === "mp-checkbox" || activity.type === "multi-checkbox" || activity.type === "multi-select" || activity.scoreRule === "per-unit"
    ? activity.goal * activity.points
    : activity.points;
}

function activityGoalMet(activity, value) {
  const maximum = activityMaxPoints(activity);
  return maximum > 0 && activityPoints(activity, value) >= maximum;
}

function dailyScore(key) {
  const data = state.days[key] || {};
  return activities.reduce((total, activity) => {
    if (activity.frequency === "weekly") return total;
    return total + activityPoints(activity, activityValue(activity, data));
  }, 0);
}

function weeklyValue(activity, keys) {
  if (["weekly-minutes", "weekly-hours", "number", "hourly", "under"].includes(activity.type) && activity.frequency === "weekly") {
    const values = keys.map(key => activityValue(activity, state.days[key] || {}));
    if (activity.scoreRule === "below" && values.every(value => value === undefined)) return undefined;
    return values.reduce((total, value) => total + (value || 0), 0);
  }
  if (activity.frequency === "weekly") {
    if (activity.type === "mp-checkbox") {
      return keys.reduce((total, key) => total + activityValue(activity, state.days[key] || {}), 0);
    }
    if (activity.type === "multi-checkbox" || activity.type === "multi-select") {
      return keys.reduce((total, key) => total + activityValue(activity, state.days[key] || {}).length, 0);
    }
    return keys.some(key => {
      const value = activityValue(activity, state.days[key] || {});
      return typeof value === "number" ? value > 0 : Boolean(value);
    }) ? 1 : 0;
  }
  return undefined;
}

function weeklyPoints(keys) {
  return activities.reduce((total, activity) => {
    if (activity.frequency !== "weekly") return total;
    return total + activityPoints(activity, weeklyValue(activity, keys));
  }, 0);
}

function activityInput(activity, data, value) {
  if (activity.type === "mp-checkbox") {
    return `<div class="mp-checkboxes">${activity.items.map((item, index) => {
      const saved = data[`${activity.id}-${item}`];
      const legacy = typeof data[activity.id] === "number" && index < Math.floor(data[activity.id] / activity.points);
      const checked = saved === undefined ? legacy : saved === true || Number(saved) >= 3;
      return `<label class="mp-checkbox"><input type="checkbox" data-activity="${escapeHtml(activity.id)}" data-mp-item="${escapeHtml(item)}" aria-label="${escapeHtml(item)} complete" ${checked ? "checked" : ""} /><span>${escapeHtml(item)}</span></label>`;
    }).join("")}</div>`;
  }
  if (activity.type === "daily-save") {
    const status = value ? "Saved same day" : selectedDate === dateKey(new Date()) ? "Auto on save" : "Past date · editable";
    return `<span class="auto-entry">${status}</span>`;
  }
  if (activity.type === "completion" || activity.type === "checkbox") {
    return `<input class="activity-input" type="checkbox" data-activity="${escapeHtml(activity.id)}" aria-label="${escapeHtml(activity.name)} complete" ${value ? "checked" : ""} />`;
  }
  if (activity.type === "multi-checkbox" || activity.type === "multi-select") {
    const options = activity.items.length ? activity.items : ["Option 1", "Option 2"];
    return `<div class="mp-checkboxes custom-checkboxes">${options.map(item => `<label class="mp-checkbox"><input type="checkbox" data-activity="${escapeHtml(activity.id)}" data-option="${escapeHtml(item)}" ${value.includes(item) ? "checked" : ""} /><span>${escapeHtml(item)}</span></label>`).join("")}</div>`;
  }
  const safeId = escapeHtml(activity.id);
  const safeName = escapeHtml(activity.name);
  const safeUnit = escapeHtml(activity.unit);
  if (activity.type === "select") {
    return `<select class="activity-input" data-activity="${safeId}" aria-label="${safeName}"><option value="">Choose…</option>${activity.items.map(item => `<option value="${escapeHtml(item)}" ${value === item ? "selected" : ""}>${escapeHtml(item)}</option>`).join("")}</select>`;
  }
  if (activity.type === "textarea") return `<textarea class="activity-input activity-textarea" data-activity="${safeId}" aria-label="${safeName}" placeholder="${safeUnit}">${escapeHtml(value)}</textarea>`;
  if (["text", "date", "time"].includes(activity.type)) {
    return `<input class="activity-input" type="${activity.type}" data-activity="${safeId}" value="${escapeHtml(value)}" placeholder="${safeUnit}" aria-label="${safeName}" />`;
  }
  const numeric = ["number", "hourly", "weekly-hours", "weekly-minutes", "under"].includes(activity.type);
  const max = numeric && activity.scoreRule === "per-unit" ? `max="${activity.goal}"` : "";
  const type = numeric ? "number" : "text";
  return `<input class="activity-input" type="${type}" min="0" ${max} step="${activity.step}" data-activity="${safeId}" value="${escapeHtml(value || "")}" placeholder="${safeUnit}" aria-label="${safeName} ${safeUnit}" />`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function colorShift(hex, amount) {
  const parts = hex.match(/[0-9a-f]{2}/gi).map(part => parseInt(part, 16));
  return `#${parts.map(part => Math.max(0, Math.min(255, part + amount)).toString(16).padStart(2, "0")).join("")}`;
}

function colorContrast(hex) {
  const parts = hex.match(/[0-9a-f]{2}/gi).map(part => parseInt(part, 16) / 255).map(channel =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  );
  const luminance = 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2];
  return luminance > 0.42 ? "#26382e" : "#ffffff";
}

function headlineMarkup(value) {
  const parts = String(value).split("|").map(part => part.trim());
  if (parts.length < 2) return escapeHtml(parts[0]);
  return `${escapeHtml(parts[0])}<br /><em>${escapeHtml(parts.slice(1).join(" "))}</em>`;
}

function applySettings() {
  document.getElementById("dailyHeading").innerHTML = headlineMarkup(settings.dailyHeading);
  document.getElementById("dailyCopy").textContent = settings.dailyCopy;
  document.getElementById("analysisHeading").innerHTML = headlineMarkup(settings.analysisHeading);
  document.getElementById("analysisCopy").textContent = settings.analysisCopy;
  document.getElementById("practiceHeading").textContent = settings.practiceHeading;
  document.getElementById("sidebarQuote").innerHTML = settings.sidebarQuote.split("|").map(escapeHtml).join("<br />");
  document.getElementById("goalTrendsTitle").textContent = settings.goalTrendsHeading;
  document.getElementById("goalTrendsCopy").textContent = settings.goalTrendsCopy;
  document.getElementById("footerMessage").innerHTML = `${escapeHtml(settings.footerMessage)} <i>✳</i>`;
  document.title = `${settings.brandName.replace(/\.$/, "")} — Daily practice`;
  const themeAccents = { temple: "#b35f30", black: "#d1a350", sadhu: "#98512d" };
  const accentColor = settings.accentColor === themeAccents.temple ? themeAccents[settings.theme] : settings.accentColor;
  document.documentElement.style.setProperty("--green", accentColor);
  document.documentElement.style.setProperty("--green-dark", colorShift(accentColor, -70));
  document.documentElement.style.setProperty("--green-pale", colorShift(accentColor, 170));
  document.documentElement.style.setProperty("--accent-ink", colorContrast(accentColor));
  document.body.dataset.density = settings.density;
  document.body.dataset.chartColumns = settings.chartColumns;
  document.body.dataset.theme = settings.theme;
}

function editorActivityMarkup(activity, index) {
  const types = [
    ["checkbox", "Checkbox"],
    ["number", "Number"],
    ["text", "Short text"],
    ["textarea", "Long text"],
    ["select", "Dropdown"],
    ["multi-checkbox", "Multiple checkboxes"],
    ["multi-select", "Multiple selections"],
    ["date", "Date"],
    ["time", "Time"],
    ["mp-checkbox", "Full MP checklist"],
    ["daily-save", "Automatic same-day save credit"]
  ];
  const rules = [["complete", "Points when filled or checked"], ["per-unit", "Points per unit"], ["target", "Points at target"], ["below", "Points below limit"]];
  const displayedType = activity.type === "completion" ? "checkbox" : ["hourly", "weekly-hours", "weekly-minutes", "under"].includes(activity.type) ? "number" : activity.type;
  const typeOptions = types.map(([value, label]) => `<option value="${value}" ${displayedType === value ? "selected" : ""}>${label}</option>`).join("");
  const numeric = ["number", "hourly", "weekly-hours", "weekly-minutes", "under"].includes(activity.type);
  const multi = ["multi-checkbox", "multi-select", "mp-checkbox"].includes(activity.type);
  const allowedRules = numeric ? rules : multi ? rules.filter(([value]) => value === "per-unit") : rules.filter(([value]) => value === "complete");
  const ruleOptions = allowedRules.map(([value, label]) => `<option value="${value}" ${activity.scoreRule === value ? "selected" : ""}>${label}</option>`).join("");
  return `<article class="activity-editor-card" data-editor-id="${escapeHtml(activity.id)}">
    <header class="activity-editor-header"><strong>${index + 1}. ${escapeHtml(activity.name)}</strong><div><button type="button" class="icon-button" data-move="-1" aria-label="Move ${escapeHtml(activity.name)} up">↑</button><button type="button" class="icon-button" data-move="1" aria-label="Move ${escapeHtml(activity.name)} down">↓</button><button type="button" class="delete-field" data-delete-field>Delete</button></div></header>
    <div class="editor-form-grid">
      <label>Field name<input data-field="name" type="text" maxlength="100" value="${escapeHtml(activity.name)}" /></label>
      <label>Input type<select data-field="type">${typeOptions}</select></label>
      <label class="editor-span">Help text<input data-field="detail" type="text" maxlength="240" value="${escapeHtml(activity.detail)}" /></label>
      <label>How often?<select data-field="frequency"><option value="daily" ${activity.frequency === "daily" ? "selected" : ""}>Daily</option><option value="weekly" ${activity.frequency === "weekly" ? "selected" : ""}>Weekly goal</option></select></label>
      <label>Unit<input data-field="unit" type="text" maxlength="30" value="${escapeHtml(activity.unit)}" placeholder="minutes, pages..." /></label>
      <label>Points<input data-field="points" type="number" min="0" max="10000" step="0.25" value="${activity.points}" /></label>
      <label>Target / maximum<input data-field="goal" type="number" min="0" max="1000000" step="0.25" value="${activity.goal}" /></label>
      <label>Scoring rule<select data-field="scoreRule">${ruleOptions}</select></label>
      <label>Input step<input data-field="step" type="number" min="0.01" max="100000" step="0.01" value="${activity.step}" /></label>
      <label>Icon<input data-field="icon" type="text" maxlength="8" value="${escapeHtml(activity.icon)}" /></label>
      <label>Activity color<input data-field="color" type="color" value="${activity.color}" /></label>
      <label class="editor-span">Choices / checklist items (one per line)<textarea data-field="items" rows="3" maxlength="2400">${escapeHtml(activity.items.join("\n"))}</textarea></label>
    </div>
  </article>`;
}

function renderEditor() {
  document.querySelectorAll("[data-setting]").forEach(input => {
    input.value = settings[input.dataset.setting] ?? "";
  });
  document.getElementById("activityEditorList").innerHTML = activities.map(editorActivityMarkup).join("");
  document.getElementById("addField").disabled = activities.length >= 100;
}

function updateScoreRuleOptions(card, activity) {
  const rules = [["complete", "Points when filled or checked"], ["per-unit", "Points per unit"], ["target", "Points at target"], ["below", "Points below limit"]];
  const numeric = ["number", "hourly", "weekly-hours", "weekly-minutes", "under"].includes(activity.type);
  const multi = ["multi-checkbox", "multi-select", "mp-checkbox"].includes(activity.type);
  const allowedRules = numeric ? rules : multi ? rules.filter(([value]) => value === "per-unit") : rules.filter(([value]) => value === "complete");
  const select = card.querySelector('[data-field="scoreRule"]');
  select.innerHTML = allowedRules.map(([value, label]) => `<option value="${value}">${label}</option>`).join("");
  select.value = activity.scoreRule;
}

function persistSettings(refreshEditor = true) {
  settings = normalizeSettings({ ...settings, activities });
  activities = settings.activities;
  state.settings = settings;
  applySettings();
  render();
  persist();
  if (refreshEditor) renderEditor();
}

function commitEditorFields() {
  const siteValues = {};
  document.querySelectorAll("[data-setting]").forEach(input => {
    siteValues[input.dataset.setting] = input.dataset.setting === "submissionPoints" ? Number(input.value) : input.value;
  });
  const editorCards = Array.from(document.querySelectorAll("[data-editor-id]"));
  const updatedActivities = activities.map(activity => {
    const card = editorCards.find(item => item.dataset.editorId === activity.id);
    if (!card) return activity;
    const updated = { ...activity };
    card.querySelectorAll("[data-field]").forEach(input => {
      const field = input.dataset.field;
      if (field === "type" && (
        (input.value === "number" && ["hourly", "weekly-hours", "weekly-minutes", "under"].includes(updated.type)) ||
        (input.value === "checkbox" && updated.type === "completion")
      )) return;
      if (field === "items") updated.items = input.value.split(/\r?\n/).map(item => item.trim()).filter(Boolean).slice(0, 30);
      else if (["points", "goal", "step"].includes(field)) updated[field] = Number(input.value);
      else updated[field] = input.value;
    });
    if (["multi-checkbox", "multi-select", "mp-checkbox"].includes(updated.type)) updated.scoreRule = "per-unit";
    return updated;
  });
  activities = updatedActivities;
  settings = normalizeSettings({ ...settings, ...siteValues, activities });
  activities = settings.activities;
  state.settings = settings;
  applySettings();
  render();
  persist();
  renderEditor();
}

function newFieldId(name) {
  const base = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "new-field";
  let id = base;
  let suffix = 2;
  while (activities.some(activity => activity.id === id)) id = `${base}-${suffix++}`;
  return id.slice(0, 60);
}

function selectEditorTab(name) {
  document.querySelectorAll(".editor-tab").forEach(button => {
    const active = button.dataset.editorTab === name;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".editor-section").forEach(section => {
    section.hidden = section.id !== `${name}Editor`;
  });
}

function openEditor() {
  renderEditor();
  selectEditorTab("site");
  document.getElementById("settingsDialog").showModal();
}

document.getElementById("openEditor").addEventListener("click", openEditor);
document.getElementById("closeEditor").addEventListener("click", () => {
  commitEditorFields();
  document.getElementById("settingsDialog").close();
});
document.getElementById("doneEditing").addEventListener("click", () => {
  commitEditorFields();
  document.getElementById("settingsDialog").close();
});
document.getElementById("settingsDialog").addEventListener("cancel", event => {
  event.preventDefault();
  commitEditorFields();
  document.getElementById("settingsDialog").close();
});
document.querySelectorAll(".editor-tab").forEach(button => {
  button.setAttribute("aria-selected", String(button.classList.contains("active")));
  button.addEventListener("click", () => {
    commitEditorFields();
    selectEditorTab(button.dataset.editorTab);
  });
});

document.querySelectorAll("[data-setting]").forEach(input => {
  input.addEventListener("change", () => {
    const key = input.dataset.setting;
    const value = key === "submissionPoints" ? Number(input.value) : input.value;
    settings = normalizeSettings({ ...settings, [key]: value });
    state.settings = settings;
    activities = settings.activities;
    applySettings();
    persist();
    render();
  });
});

document.getElementById("addField").addEventListener("click", () => {
  commitEditorFields();
  if (activities.length >= 100) return;
  const field = normalizeActivity({
    id: newFieldId("new-field"),
    name: "New field",
    detail: "",
    unit: "",
    goal: 1,
    type: "checkbox",
    frequency: "daily",
    points: 0,
    icon: "✦",
    color: settings.accentColor,
    scoreRule: "complete",
    step: 1,
    items: []
  }, activities.length);
  activities.push(field);
  persistSettings();
  selectEditorTab("fields");
});

document.getElementById("activityEditorList").addEventListener("input", event => {
  const input = event.target.closest("[data-field]");
  const card = event.target.closest("[data-editor-id]");
  if (!input || !card) return;
  const activity = activities.find(item => item.id === card.dataset.editorId);
  if (!activity) return;
  const field = input.dataset.field;
  if (field === "items") activity.items = input.value.split(/\r?\n/).map(item => item.trim()).filter(Boolean).slice(0, 30);
  else if (["points", "goal", "step"].includes(field)) activity[field] = Number(input.value);
  else activity[field] = input.value;
  if (field === "type") {
    activity.scoreRule = ["number"].includes(activity.type) ? "per-unit" : ["multi-checkbox", "multi-select"].includes(activity.type) ? "per-unit" : "complete";
  }
  if (field === "type" && ["select", "multi-select", "multi-checkbox", "mp-checkbox"].includes(activity.type) && !activity.items.length) {
    activity.items = ["Option 1", "Option 2"];
    activity.goal = 2;
  }
  if (field === "type") {
    card.querySelector('[data-field="items"]').value = activity.items.join("\n");
    card.querySelector('[data-field="goal"]').value = activity.goal;
    updateScoreRuleOptions(card, activity);
  }
  persistSettings(false);
  selectEditorTab("fields");
});

document.getElementById("activityEditorList").addEventListener("click", event => {
  const action = event.target.closest("[data-delete-field], [data-move]");
  if (!action) return;
  const card = action.closest("[data-editor-id]");
  if (!card) return;
  const id = card.dataset.editorId;
  const isDelete = action.hasAttribute("data-delete-field");
  const direction = Number(action.dataset.move || 0);
  commitEditorFields();
  const index = activities.findIndex(item => item.id === id);
  if (isDelete) {
    const activity = activities[index];
    if (!window.confirm(`Remove "${activity.name}" from the tracker? Its historical values will remain stored but will no longer appear in the log or reports.`)) return;
    activities.splice(index, 1);
  } else {
    const destination = index + direction;
    if (!direction || destination < 0 || destination >= activities.length) return;
    [activities[index], activities[destination]] = [activities[destination], activities[index]];
  }
  persistSettings();
  selectEditorTab("fields");
});

document.getElementById("exportBackup").addEventListener("click", () => {
  const file = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  const url = URL.createObjectURL(file);
  link.href = url;
  link.download = `sadhana-backup-${dateKey(new Date())}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  document.getElementById("editorMessage").textContent = "Backup downloaded.";
});

document.getElementById("importBackup").addEventListener("change", async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 3_900_000) throw new Error("Backup files must be smaller than 3.9 MB.");
    const parsed = JSON.parse(await file.text());
    if (!parsed || typeof parsed !== "object" || !parsed.days || typeof parsed.days !== "object" || Array.isArray(parsed.days)) {
      throw new Error("This file is not a sādhana backup.");
    }
    if (Object.entries(parsed.days).some(([date, data]) => !/^\d{4}-\d{2}-\d{2}$/.test(date) || !data || typeof data !== "object" || Array.isArray(data))) {
      throw new Error("The backup contains an invalid date entry.");
    }
    if (parsed.settings && !Array.isArray(parsed.settings.activities)) throw new Error("The backup's field settings are invalid.");
    const backup = normalizeState(parsed);
    if (!window.confirm("Restore this backup? It will replace your current settings and entries.")) return;
    state = backup;
    settings = state.settings;
    activities = settings.activities;
    applySettings();
    persist({ replaceAll: true });
    render();
    renderEditor();
    document.getElementById("editorMessage").textContent = "Backup restored and queued for MongoDB.";
  } catch (error) {
    document.getElementById("editorMessage").textContent = error.message || "That backup could not be read.";
  } finally {
    event.target.value = "";
  }
});

function formatShort(date) {
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatFull(date) {
  return date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

function renderDays() {
  const date = fromKey(selectedDate);
  const days = weekDates(date);
  const monday = days[0];
  const sunday = days[6];
  document.getElementById("weekRange").textContent = `${formatShort(monday)} – ${formatShort(sunday)}, ${sunday.getFullYear()}`;
  document.getElementById("selectedDateLabel").textContent = formatFull(date);
  document.getElementById("dayPicker").innerHTML = days.map((day, index) => {
    const key = dateKey(day);
    const classes = ["day-button", key === selectedDate ? "selected" : "", state.days[key] && Object.keys(state.days[key]).length ? "has-entry" : ""].filter(Boolean).join(" ");
    return `<button class="${classes}" type="button" data-date="${key}" aria-pressed="${key === selectedDate}"><span>${dayNames[index]}</span><strong>${day.getDate()}</strong></button>`;
  }).join("");
  document.getElementById("dayPicker").querySelectorAll(".day-button").forEach(button => {
    button.addEventListener("click", () => { selectedDate = button.dataset.date; render(); });
  });
}

function renderActivities() {
  const data = state.days[selectedDate] || {};
  document.getElementById("practiceList").innerHTML = activities.map(activity => {
    const value = activityValue(activity, data);
    const points = activityPoints(activity, value);
    const input = activityInput(activity, data, value);
    const pointCaption = activityMaxPoints(activity) === activity.points
      ? `${activity.points} pts`
      : `up to ${activityMaxPoints(activity)} pts`;
    let pointsDisplay = `<strong>${points}</strong> / ${pointCaption}`;
    if (activity.frequency === "weekly" && ["number", "hourly", "weekly-hours", "weekly-minutes", "under"].includes(activity.type)) {
      const rawProgress = weeklyValue(activity, weekDates(fromKey(selectedDate)).map(dateKey));
      const progress = rawProgress ?? 0;
      const maxPoints = activityMaxPoints(activity);
      pointsDisplay = `<strong>${formatAmount(progress)}</strong> / ${activity.goal} ${escapeHtml(activity.unit)}<span class="points-sub">${activityPoints(activity, rawProgress)} / ${maxPoints} pts this week</span>`;
    } else if (activity.frequency === "weekly") {
      const went = weeklyValue(activity, weekDates(fromKey(selectedDate)).map(dateKey));
      pointsDisplay = `<strong>${went || 0}</strong> / goal<span class="points-sub">${activityPoints(activity, went)} / ${activityMaxPoints(activity)} pts this week</span>`;
    }
    const classes = ["practice-item", `activity-${activity.id}`, ["mp-checkbox", "multi-checkbox", "multi-select"].includes(activity.type) ? "mp-item" : "", activity.type === "textarea" ? "text-item" : "", activity.frequency === "weekly" ? "weekly-item" : ""].filter(Boolean).join(" ");
    const inputUnit = ["completion", "checkbox", "mp-checkbox", "multi-checkbox", "multi-select", "daily-save"].includes(activity.type) ? "" : activity.unit;
    return `<div class="${classes}"><div class="activity-icon" style="color:${activity.color}" aria-hidden="true">${escapeHtml(activity.icon)}</div><div><div class="activity-name">${escapeHtml(activity.name)}</div><div class="activity-detail">${escapeHtml(activity.detail)}</div></div><div class="activity-input-wrap">${input}<span class="input-unit">${escapeHtml(inputUnit)}</span></div><div class="activity-points">${pointsDisplay}</div></div>`;
  }).join("");
  document.getElementById("practiceList").querySelectorAll("[data-activity]").forEach(input => {
    input.addEventListener("change", () => {
      const activity = activities.find(item => item.id === input.dataset.activity);
      if (!activity) return;
      const data = dayData(selectedDate);
      if (selectedDate === dateKey(new Date())) data.filledSameDay = true;
      if (input.dataset.mpItem) {
        if (typeof data[activity.id] === "number") {
          activity.items.forEach((item, index) => {
            const itemKey = `${activity.id}-${item}`;
            if (data[itemKey] === undefined) data[itemKey] = index < Math.floor(data[activity.id] / activity.points);
          });
        } else {
          activity.items.forEach(item => {
            const itemKey = `${activity.id}-${item}`;
            if (typeof data[itemKey] === "number") data[itemKey] = data[itemKey] >= 3;
          });
        }
        data[`${activity.id}-${input.dataset.mpItem}`] = input.checked;
        delete data[activity.id];
      } else if (input.dataset.option) {
        const selected = Array.isArray(data[activity.id]) ? data[activity.id].slice() : [];
        data[activity.id] = input.checked
          ? Array.from(new Set([...selected, input.dataset.option]))
          : selected.filter(item => item !== input.dataset.option);
      } else if (activity.type === "completion" || activity.type === "checkbox") data[activity.id] = input.checked;
      else if (["text", "textarea", "select", "date", "time"].includes(activity.type)) data[activity.id] = input.value;
      else {
        if (input.value === "" && activity.scoreRule === "below") delete data[activity.id];
        else {
          const value = input.value === "" ? 0 : Number(input.value);
          if (!Number.isFinite(value) || value < 0) return;
          data[activity.id] = activity.scoreRule === "per-unit" ? Math.min(value, activity.goal) : value;
        }
      }
      persist();
      render();
    });
  });
}

function getWeekSubmissionKey(date) {
  return dateKey(mondayOf(date));
}

function getPeriodRange(period, anchor, startValue, endValue) {
  let start;
  let end;
  if (period === "week") {
    start = mondayOf(anchor);
    end = new Date(start);
    end.setDate(start.getDate() + 6);
  } else if (period === "month") {
    start = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    end = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  } else if (period === "year") {
    start = new Date(anchor.getFullYear(), 0, 1);
    end = new Date(anchor.getFullYear(), 11, 31);
  } else {
    if (!startValue || !endValue || startValue > endValue) return null;
    start = fromKey(startValue);
    end = fromKey(endValue);
  }
  const dates = [];
  for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
    dates.push(new Date(cursor));
  }
  return dates;
}

function weekGroups(dates) {
  const groups = new Map();
  dates.forEach(date => {
    const monday = dateKey(mondayOf(date));
    if (!groups.has(monday)) groups.set(monday, []);
    groups.get(monday).push(dateKey(date));
  });
  return Array.from(groups.entries()).map(([monday, keys]) => ({ monday, keys }));
}

function periodReport(dates) {
  const keys = dates.map(dateKey);
  const groups = weekGroups(dates);
  const dailyPoints = keys.reduce((total, key) => total + dailyScore(key), 0);
  const weeklyPointsEarned = groups.reduce((total, group) => {
    return total + weeklyPoints(group.keys) + (state.submitted[group.monday] ? settings.submissionPoints : 0);
  }, 0);
  const loggedDays = keys.filter(key => state.days[key] && Object.keys(state.days[key]).length > 0).length;
  const dailyActivities = activities.filter(activity => activity.frequency !== "weekly");
  let goalsMet = dailyActivities.reduce((total, activity) => {
    return total + keys.filter(key => activityGoalMet(activity, activityValue(activity, state.days[key] || {}))).length;
  }, 0);
  goalsMet += groups.reduce((total, group) => {
    return total + activities.filter(activity => activity.frequency === "weekly").filter(activity => {
      return activityGoalMet(activity, weeklyValue(activity, group.keys));
    }).length + Number(settings.submissionPoints > 0 && Boolean(state.submitted[group.monday]));
  }, 0);
  const dailyMaximum = dailyActivities.reduce((total, activity) => total + activityMaxPoints(activity), 0);
  const weeklyActivities = activities.filter(activity => activity.frequency === "weekly");
  const weeklyMaximum = weeklyActivities.reduce((total, activity) => total + activityMaxPoints(activity), 0);
  const possiblePoints = dates.length * dailyMaximum + groups.length * (weeklyMaximum + settings.submissionPoints);
  const goalsPossible = dailyActivities.length * dates.length + (weeklyActivities.length + Number(settings.submissionPoints > 0)) * groups.length;
  return { dates, keys, groups, dailyPoints, weeklyPoints: weeklyPointsEarned, total: dailyPoints + weeklyPointsEarned, possiblePoints, loggedDays, goalsMet, goalsPossible };
}

function formatAmount(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function periodDescription(period, dates) {
  if (!dates || dates.length === 0) return "Choose a valid date range";
  if (period === "week") return `${formatShort(dates[0])} – ${formatShort(dates[6])}, ${dates[6].getFullYear()}`;
  if (period === "month") return dates[0].toLocaleDateString(undefined, { month: "long", year: "numeric" });
  if (period === "year") return String(dates[0].getFullYear());
  return `${formatShort(dates[0])}, ${dates[0].getFullYear()} – ${formatShort(dates[dates.length - 1])}, ${dates[dates.length - 1].getFullYear()}`;
}

function getPreviousPeriodDates(dates) {
  if (!dates.length) return [];
  if (analysisPeriod === "week") {
    const previousAnchor = new Date(analysisDate);
    previousAnchor.setDate(previousAnchor.getDate() - 7);
    return getPeriodRange("week", previousAnchor);
  }
  if (analysisPeriod === "month") {
    return getPeriodRange("month", new Date(analysisDate.getFullYear(), analysisDate.getMonth() - 1, 1));
  }
  if (analysisPeriod === "year") {
    return getPeriodRange("year", new Date(analysisDate.getFullYear() - 1, 0, 1));
  }
  const end = new Date(dates[0]);
  end.setDate(end.getDate() - 1);
  const start = new Date(end);
  start.setDate(start.getDate() - dates.length + 1);
  const previous = [];
  for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) previous.push(new Date(cursor));
  return previous;
}

function chartGroups(period, dates) {
  if (period === "week") return dates.map(date => ({ label: date.toLocaleDateString(undefined, { weekday: "short" }), dates: [date] }));
  const grouped = new Map();
  dates.forEach(date => {
    let key;
    let label;
    if (period === "year" || (period === "custom" && dates.length > 45)) {
      key = `${date.getFullYear()}-${date.getMonth()}`;
      label = date.toLocaleDateString(undefined, { month: "short" });
    } else {
      key = dateKey(mondayOf(date));
      label = `Week ${grouped.size + 1}`;
    }
    if (!grouped.has(key)) grouped.set(key, { label, dates: [] });
    grouped.get(key).dates.push(date);
  });
  return Array.from(grouped.values());
}

function breakdownRows(report) {
  const rows = [];
  const dailyActivities = activities.filter(activity => activity.frequency !== "weekly");
  dailyActivities.forEach(activity => {
    const earned = report.keys.reduce((total, key) => total + activityPoints(activity, activityValue(activity, state.days[key] || {})), 0);
    const dailyMaximum = activityMaxPoints(activity);
    const possible = dailyMaximum * report.keys.length;
    const met = report.keys.filter(key => activityGoalMet(activity, activityValue(activity, state.days[key] || {}))).length;
    const ratio = possible ? earned / possible : 0;
    rows.push({
      name: activity.name,
      detail: activity.type === "mp-checkbox" ? `${met} complete days · ${activity.points} points per checked item` : `${met} of ${report.keys.length} days at goal`,
      metric: `${earned} / ${possible} pts`,
      ratio
    });
  });
  report.groups.forEach(group => {
    activities.filter(activity => activity.frequency === "weekly").forEach(activity => {
      const progress = weeklyValue(activity, group.keys) ?? 0;
      const earned = activityPoints(activity, progress);
      const possible = activityMaxPoints(activity);
      const goalMet = activityGoalMet(activity, progress);
      const ratio = ["number", "hourly", "weekly-hours", "weekly-minutes", "under"].includes(activity.type)
        ? activity.goal > 0 ? Math.min(1, progress / activity.goal) : 0
        : progress > 0 ? 1 : 0;
      const unit = activity.unit || "times";
      rows.push({
        name: activity.name,
        detail: `${formatAmount(progress)} / ${activity.goal} ${unit} · ${goalMet ? "goal met" : "goal in progress"}`,
        metric: `${earned} / ${possible} pts`,
        ratio
      });
    });
  });
  const submissions = report.groups.filter(group => state.submitted[group.monday]).length;
  if (settings.submissionPoints > 0) rows.push({
    name: "Weekly card submitted",
    detail: `${submissions} of ${report.groups.length} weeks submitted by Tuesday`,
    metric: `${submissions * settings.submissionPoints} / ${report.groups.length * settings.submissionPoints} pts`,
    ratio: report.groups.length ? submissions / report.groups.length : 0
  });
  return rows;
}

function renderGoalCharts(report) {
  const goalActivities = activities.filter(activity => activity.frequency === "weekly" && ["number", "hourly", "weekly-hours", "weekly-minutes", "under"].includes(activity.type));
  document.querySelector(".goal-trends").hidden = goalActivities.length === 0;
  document.getElementById("goalCharts").innerHTML = goalActivities.map(activity => {
    const color = activity.color;
    const tint = "#f3f1eb";
    const unit = activity.unit || "units";
    const targetTotal = activity.goal * report.groups.length;
    const totalLogged = report.groups.reduce((total, group) => total + (weeklyValue(activity, group.keys) || 0), 0);
    const earned = report.groups.reduce((total, group) => total + activityPoints(activity, weeklyValue(activity, group.keys)), 0);
    const possible = activityMaxPoints(activity) * report.groups.length;
    const weeksMet = report.groups.filter(group => activityGoalMet(activity, weeklyValue(activity, group.keys))).length;
    const isBelowGoal = activity.scoreRule === "below";
    const progressRatio = isBelowGoal
      ? report.groups.length ? weeksMet / report.groups.length : 0
      : targetTotal > 0 ? totalLogged / targetTotal : 0;
    const progressPercent = Math.round(Math.min(1, Math.max(0, progressRatio)) * 100);
    const progressSummary = isBelowGoal
      ? `${weeksMet} of ${report.groups.length} weeks at goal`
      : `${formatAmount(totalLogged)} of ${formatAmount(targetTotal)} ${unit} logged`;
    const chartDescription = `${activity.name}: ${progressSummary} (${progressPercent}% progress)`;
    const ruleDescription = activity.scoreRule === "per-unit" ? `${activity.points} points per ${unit}` : `${activity.points} points at goal`;
    const detail = `${activity.goal} ${unit} weekly · ${ruleDescription}`;
    return `<article class="goal-chart-card" style="--goal-color:${color};--goal-tint:${tint}"><header class="goal-chart-header"><div class="goal-chart-identity"><span class="goal-chart-icon">${escapeHtml(activity.icon)}</span><div><h3>${escapeHtml(activity.name)}</h3><p>${escapeHtml(detail)}</p></div></div><div class="goal-chart-score"><strong>${earned}</strong><span> / ${possible} pts</span></div></header><div class="goal-chart-plot" role="img" aria-label="${escapeHtml(chartDescription)}"><div class="goal-chart-donut" style="--goal-progress:${progressPercent}%"><div class="goal-chart-donut-center"><strong>${progressPercent}%</strong><span>${isBelowGoal ? "weeks at goal" : "of target"}</span></div></div></div><footer class="goal-chart-footer"><span>${formatAmount(totalLogged)} / ${formatAmount(targetTotal)} ${escapeHtml(unit)} logged</span><strong>${weeksMet} / ${report.groups.length} weeks at goal</strong></footer></article>`;
  }).join("");
}

function renderDaily() {
  renderDays();
  renderActivities();
  const dates = weekDates(fromKey(selectedDate));
  const keys = dates.map(dateKey);
  const logged = keys.filter(key => state.days[key] && Object.keys(state.days[key]).length > 0).length;
  const score = dailyScore(selectedDate);
  document.getElementById("daysLogged").textContent = logged;
  document.getElementById("daysLoggedBar").style.width = `${logged / 7 * 100}%`;
  document.getElementById("dayScore").textContent = score;
  document.getElementById("dayProgressText").textContent = score === 0 ? "A fresh start is a good start." : score >= 88 ? "A beautiful day of steady practice." : "Every sincere effort matters.";
}

function renderAnalysis() {
  document.querySelectorAll(".period-tab").forEach(button => {
    const selected = button.dataset.period === analysisPeriod;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-selected", String(selected));
  });
  const isCustom = analysisPeriod === "custom";
  document.getElementById("customPeriod").hidden = !isCustom;
  document.getElementById("periodNavigation").hidden = isCustom;
  const startValue = document.getElementById("analysisStart").value;
  const endValue = document.getElementById("analysisEnd").value;
  const dates = getPeriodRange(analysisPeriod, analysisDate, startValue, endValue);
  document.getElementById("periodLabel").textContent = periodDescription(analysisPeriod, dates);
  document.getElementById("periodError").textContent = isCustom && !dates ? "Choose a start and end date; the end must not be earlier than the start." : "";
  if (!dates) {
    document.getElementById("analysisPoints").innerHTML = "0 <small>/ 0</small>";
    document.getElementById("analysisDays").textContent = "0 / 0";
    document.getElementById("analysisGoals").textContent = "0 / 0";
    document.getElementById("analysisBestDay").textContent = "—";
    document.getElementById("analysisChart").innerHTML = "";
    document.getElementById("analysisBreakdown").innerHTML = "";
    document.getElementById("goalCharts").innerHTML = "";
    document.querySelector(".goal-trends").hidden = true;
    return;
  }

  const report = periodReport(dates);
  const previousDates = getPreviousPeriodDates(dates);
  const previous = periodReport(previousDates);
  const percent = report.possiblePoints ? Math.round(report.total / report.possiblePoints * 100) : 0;
  const previousPercent = previous.possiblePoints ? Math.round(previous.total / previous.possiblePoints * 100) : 0;
  const dayScores = report.keys.map(key => ({ key, score: dailyScore(key) }));
  const bestDay = dayScores.reduce((best, item) => item.score > best.score ? item : best, { key: "", score: 0 });
  const rateDifference = percent - previousPercent;

  document.getElementById("analysisPoints").innerHTML = `${report.total.toLocaleString()} <small>/ ${report.possiblePoints.toLocaleString()} pts</small>`;
  document.getElementById("analysisPointsBar").style.width = `${Math.min(100, percent)}%`;
  document.getElementById("analysisPointsNote").textContent = `${percent}% of available points`;
  document.getElementById("analysisDays").textContent = `${report.loggedDays} / ${dates.length}`;
  document.getElementById("analysisDaysNote").textContent = `${dates.length ? Math.round(report.loggedDays / dates.length * 100) : 0}% of dates have entries`;
  document.getElementById("analysisGoals").textContent = `${report.goalsMet} / ${report.goalsPossible}`;
  document.getElementById("analysisGoalsNote").textContent = `${report.goalsPossible - report.goalsMet} daily and weekly goals still open`;
  document.getElementById("analysisBestDay").textContent = bestDay.score ? `${bestDay.score} pts` : "—";
  document.getElementById("analysisBestDayNote").textContent = bestDay.key ? formatFull(fromKey(bestDay.key)) : "Log practice to find your high point";
  document.getElementById("comparisonLabel").textContent = `Compared with previous ${analysisPeriod === "custom" ? "range" : analysisPeriod}`;
  document.getElementById("comparisonValue").textContent = rateDifference === 0
    ? "Same completion rate"
    : `${rateDifference > 0 ? "↑" : "↓"} ${Math.abs(rateDifference)} percentage points`;

  const dailyActivities = activities.filter(activity => activity.frequency !== "weekly");
  const consistency = dailyActivities.map(activity => ({
    activity,
    count: report.keys.filter(key => activityGoalMet(activity, activityValue(activity, state.days[key] || {}))).length
  })).sort((first, second) => second.count / dates.length - first.count / dates.length);
  if (!report.loggedDays) {
    document.getElementById("insightTitle").textContent = "Your practice story starts here.";
    document.getElementById("insightText").textContent = "Log a little each day to see patterns and gentle suggestions for your next period.";
  } else {
    const strongest = consistency[0];
    document.getElementById("insightTitle").textContent = strongest && strongest.count
      ? `${strongest.activity.name} is your steadiest habit.`
      : "Every period is a chance to begin again.";
    const direction = rateDifference > 0
      ? `Your completion rate improved by ${rateDifference} percentage points.`
      : rateDifference < 0
        ? `Your completion rate is down ${Math.abs(rateDifference)} percentage points.`
        : "Your completion rate matches the previous period.";
    document.getElementById("insightText").textContent = `${report.loggedDays} of ${dates.length} dates have entries. ${direction} Use the commitment breakdown to choose one gentle focus for next period.`;
  }

  const buckets = chartGroups(analysisPeriod, dates);
  const bucketScores = buckets.map(bucket => bucket.dates.reduce((total, date) => total + dailyScore(dateKey(date)), 0));
  const maxScore = Math.max(1, ...bucketScores);
  const maxBucket = Math.max(...bucketScores);
  const chart = document.getElementById("analysisChart");
  chart.style.gridTemplateColumns = `repeat(${buckets.length}, minmax(28px, 1fr))`;
  chart.innerHTML = buckets.map((bucket, index) => {
    const score = bucketScores[index];
    const height = score ? Math.max(3, score / maxScore * 100) : 2;
    return `<div class="bar-column"><div class="bar-space"><span class="bar-value">${score || ""}</span><div class="bar-fill ${score === maxBucket && score > 0 ? "best" : ""}" style="height:${height}%"></div></div><span class="bar-day">${bucket.label}</span></div>`;
  }).join("");
  document.getElementById("chartDescription").textContent = analysisPeriod === "week"
    ? "Daily points in this week"
    : analysisPeriod === "year" ? "Daily points grouped by month" : "Daily points grouped by week";
  chart.setAttribute("aria-label", `Daily practice points: ${buckets.map((bucket, index) => `${bucket.label} ${bucketScores[index]}`).join(", ")}`);

  document.getElementById("analysisBreakdown").innerHTML = breakdownRows(report).map(row => {
    return `<div class="analysis-row"><span class="analysis-row-name">${escapeHtml(row.name)}</span><span class="analysis-row-detail">${escapeHtml(row.detail)}</span><div class="analysis-row-track"><span style="width:${Math.min(100, row.ratio * 100)}%"></span></div><span class="analysis-row-metric"><strong>${escapeHtml(row.metric)}</strong></span></div>`;
  }).join("");
  document.getElementById("analysisBreakdownNote").textContent = `${report.groups.length} weekly goal ${report.groups.length === 1 ? "period" : "periods"} · ${dates.length} ${dates.length === 1 ? "day" : "days"} included`;
  renderGoalCharts(report);

  const anchorKey = getWeekSubmissionKey(analysisDate);
  const submissionCheck = document.getElementById("analysisSubmitted");
  const selectedWeek = weekDates(analysisDate);
  submissionCheck.checked = Boolean(state.submitted[anchorKey]);
  submissionCheck.disabled = analysisPeriod !== "week";
  document.getElementById("submissionWeek").textContent = analysisPeriod === "week"
    ? `Week of ${formatShort(selectedWeek[0])} · due Tuesday · +${settings.submissionPoints} pts`
    : `Select Week to update a submission · +${settings.submissionPoints} pts`;
  submissionCheck.disabled = analysisPeriod !== "week" || settings.submissionPoints === 0;
  submissionCheck.onchange = () => {
    state.submitted[anchorKey] = submissionCheck.checked;
    persist();
    renderAnalysis();
  };
}

function render() {
  renderDaily();
  renderAnalysis();
}

document.getElementById("previousWeek").addEventListener("click", () => {
  const date = fromKey(selectedDate);
  date.setDate(date.getDate() - 7);
  selectedDate = dateKey(date);
  render();
});
document.getElementById("nextWeek").addEventListener("click", () => {
  const date = fromKey(selectedDate);
  date.setDate(date.getDate() + 7);
  selectedDate = dateKey(date);
  render();
});

document.querySelectorAll(".period-tab").forEach(button => {
  button.addEventListener("click", () => {
    analysisPeriod = button.dataset.period;
    renderAnalysis();
  });
});

document.getElementById("previousPeriod").addEventListener("click", () => {
  if (analysisPeriod === "week") analysisDate.setDate(analysisDate.getDate() - 7);
  else if (analysisPeriod === "month") analysisDate = new Date(analysisDate.getFullYear(), analysisDate.getMonth() - 1, 1);
  else analysisDate = new Date(analysisDate.getFullYear() - 1, analysisDate.getMonth(), 1);
  renderAnalysis();
});

document.getElementById("nextPeriod").addEventListener("click", () => {
  if (analysisPeriod === "week") analysisDate.setDate(analysisDate.getDate() + 7);
  else if (analysisPeriod === "month") analysisDate = new Date(analysisDate.getFullYear(), analysisDate.getMonth() + 1, 1);
  else analysisDate = new Date(analysisDate.getFullYear() + 1, analysisDate.getMonth(), 1);
  renderAnalysis();
});

document.getElementById("analysisStart").value = dateKey(mondayOf(analysisDate));
document.getElementById("analysisEnd").value = dateKey(analysisDate);
document.getElementById("analysisStart").addEventListener("change", renderAnalysis);
document.getElementById("analysisEnd").addEventListener("change", renderAnalysis);

function setView(view) {
  document.getElementById("dailyView").hidden = view !== "daily";
  document.getElementById("analysisView").hidden = view !== "analysis";
  document.getElementById("viewBreadcrumb").textContent = view === "daily" ? "DAILY LOG" : "ANALYSIS";
  document.querySelectorAll(".nav-link[data-view]").forEach(link => {
    const active = link.dataset.view === view;
    link.classList.toggle("active", active);
    const dot = link.querySelector(".nav-dot");
    if (dot) dot.hidden = !active;
  });
  if (view === "analysis") renderAnalysis();
}

document.querySelectorAll(".nav-link[data-view]").forEach(link => {
  link.addEventListener("click", () => setView(link.dataset.view));
});
window.addEventListener("hashchange", () => setView(window.location.hash === "#analysis" ? "analysis" : "daily"));
document.getElementById("topDate").textContent = new Date().toLocaleDateString(undefined, { weekday: "short", month: "long", day: "numeric" });

function renderAccountProfile(user) {
  const email = user && typeof user.email === "string" ? user.email : "";
  const name = user && typeof user.name === "string" && user.name.trim()
    ? user.name.trim()
    : email.split("@")[0] || "Sādhaka";
  const nameParts = name.trim().split(/\s+/).filter(Boolean);
  const initials = nameParts.length > 1
    ? `${[...nameParts[0]][0]}${[...nameParts[nameParts.length - 1]][0]}`
    : [...nameParts[0]].slice(0, 2).join("");
  const profileName = document.getElementById("profileName");
  const profileEmail = document.getElementById("profileEmail");
  const avatar = document.getElementById("profileAvatar");
  const fallback = document.getElementById("profileInitials");
  const picture = user && typeof user.picture === "string" ? user.picture : "";

  profileName.textContent = name;
  profileName.title = name;
  profileEmail.textContent = email;
  profileEmail.title = email;
  fallback.textContent = initials.toLocaleUpperCase();
  avatar.hidden = true;
  fallback.hidden = false;
  avatar.removeAttribute("src");

  if (!picture) return;
  let url;
  try {
    url = new URL(picture);
  } catch {
    return;
  }
  if (url.protocol !== "https:" || !/(^|\.)googleusercontent\.com$/i.test(url.hostname)) return;

  avatar.onload = () => {
    if (avatar.src !== url.href) return;
    avatar.hidden = false;
    fallback.hidden = true;
  };
  avatar.onerror = () => {
    if (avatar.src !== url.href) return;
    avatar.hidden = true;
    fallback.hidden = false;
    avatar.removeAttribute("src");
  };
  avatar.src = url.href;
}

async function openAuthenticatedApp() {
  const remote = await apiRequest("/api/state");
  const firstUse = remote.state === null;
  state = firstUse ? normalizeState({}) : normalizeState(remote.state);
  settings = state.settings;
  activities = settings.activities;
  const todayData = state.days[dateKey(new Date())];
  let migratedSameDay = false;
  if (todayData && todayData.filledSameDay === undefined && Object.keys(todayData).length > 0) {
    todayData.filledSameDay = true;
    migratedSameDay = true;
  }
  applySettings();
  renderAccountProfile(authenticatedUser);
  document.getElementById("managePassword").hidden = false;
  document.getElementById("logoutButton").hidden = false;
  document.getElementById("authGate").hidden = true;
  document.getElementById("appShell").hidden = false;
  remoteReady = true;
  render();
  if (firstUse || migratedSameDay) persist();
  else {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch (error) {
      console.error("Could not update the local sādhana cache.", error);
    }
  }
  setView(window.location.hash === "#analysis" ? "analysis" : "daily");
}

async function handleGoogleCredential(response) {
  const message = document.getElementById("authMessage");
  message.textContent = "Signing in…";
  try {
    const result = await apiRequest("/api/session", {
      method: "POST",
      body: JSON.stringify({ credential: response.credential })
    });
    if (result.verificationSent) {
      message.textContent = "Check your email for a verification link to activate your planner.";
      return;
    }
    authenticatedUser = result.user;
    storageKey = `${storageKeyPrefix}:${encodeURIComponent(authenticatedUser.id)}`;
    await openAuthenticatedApp();
    message.textContent = "";
  } catch (error) {
    message.textContent = error.message || "Google sign-in failed. Try again.";
  }
}

function updateEmailAuthMode(mode) {
  emailAuthMode = mode;
  const registering = mode === "password_register";
  document.getElementById("emailAuthSubmit").textContent = registering ? "Create account" : "Sign in";
  document.getElementById("emailPassword").autocomplete = registering ? "new-password" : "current-password";
  document.getElementById("emailPasswordConfirm").hidden = !registering;
  document.getElementById("confirmPasswordLabel").hidden = !registering;
  document.getElementById("emailPasswordConfirm").required = registering;
  document.getElementById("toggleEmailMode").textContent = registering
    ? "Already have an account? Sign in"
    : "Create an account";
  document.getElementById("authMessage").textContent = "";
}

document.getElementById("toggleEmailSignIn").addEventListener("click", event => {
  const form = document.getElementById("emailAuthForm");
  form.hidden = !form.hidden;
  event.currentTarget.textContent = form.hidden ? "Continue with email" : "Hide email sign in";
  document.getElementById("authHint").textContent = form.hidden
    ? "Each Google account gets its own sādhana planner."
    : "New password accounts require email verification. Choose a password with at least 8 characters.";
});

document.getElementById("toggleEmailMode").addEventListener("click", () => {
  updateEmailAuthMode(emailAuthMode === "password_login" ? "password_register" : "password_login");
});

document.getElementById("emailAuthForm").addEventListener("submit", async event => {
  event.preventDefault();
  const email = document.getElementById("emailAddress").value.trim();
  const password = document.getElementById("emailPassword").value;
  const message = document.getElementById("authMessage");
  if (emailAuthMode === "password_register" &&
      password !== document.getElementById("emailPasswordConfirm").value) {
    message.textContent = "The passwords do not match.";
    return;
  }
  const submit = document.getElementById("emailAuthSubmit");
  submit.disabled = true;
  message.textContent = emailAuthMode === "password_register" ? "Creating your account…" : "Signing in…";
  try {
    const result = await apiRequest("/api/session", {
      method: "POST",
      body: JSON.stringify({ action: emailAuthMode, email, password })
    });
    if (result.verificationSent) {
      document.getElementById("verificationEmail").textContent = email;
      document.getElementById("authMethods").hidden = true;
      document.getElementById("emailVerificationNotice").hidden = false;
      document.getElementById("emailPassword").value = "";
      document.getElementById("emailPasswordConfirm").value = "";
      message.textContent = "";
      return;
    }
    authenticatedUser = result.user;
    storageKey = `${storageKeyPrefix}:${encodeURIComponent(authenticatedUser.id)}`;
    await openAuthenticatedApp();
    message.textContent = "";
  } catch (error) {
    message.textContent = error.message || "Email sign-in failed. Try again.";
  } finally {
    submit.disabled = false;
  }
});

document.getElementById("backToSignIn").addEventListener("click", () => {
  document.getElementById("emailVerificationNotice").hidden = true;
  document.getElementById("authMethods").hidden = false;
  document.getElementById("toggleEmailSignIn").hidden = true;
  document.getElementById("emailAuthForm").hidden = false;
  document.getElementById("emailPassword").value = "";
  document.getElementById("emailPasswordConfirm").value = "";
  updateEmailAuthMode("password_login");
  document.getElementById("emailAddress").focus();
});

function loadGoogleIdentity() {
  if (window.google && window.google.accounts && window.google.accounts.id) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = resolve;
    script.onerror = () => reject(new Error("Could not load Google sign-in. Check your internet connection."));
    document.head.append(script);
  });
}

async function showGoogleSignIn(session) {
  const message = document.getElementById("authMessage");
  try {
    await loadGoogleIdentity();
    window.google.accounts.id.initialize({
      client_id: session.clientId,
      nonce: session.nonce,
      callback: handleGoogleCredential,
      auto_select: false
    });
    window.google.accounts.id.renderButton(document.getElementById("googleSignInButton"), {
      type: "standard",
      theme: "outline",
      size: "large",
      shape: "pill",
      text: "signin_with",
      width: 260
    });
  } catch (error) {
    message.textContent = error.message || "Google sign-in could not be loaded.";
  }
}

document.getElementById("logoutButton").addEventListener("click", async () => {
  try {
    await apiRequest("/api/session", { method: "DELETE" });
    remoteReady = false;
    authenticatedUser = null;
    storageKey = storageKeyPrefix;
    if (window.google && window.google.accounts && window.google.accounts.id) {
      window.google.accounts.id.disableAutoSelect();
    }
    document.getElementById("appShell").hidden = true;
    document.getElementById("authGate").hidden = false;
    renderAccountProfile({});
    document.getElementById("managePassword").hidden = true;
    document.getElementById("googleSignInButton").replaceChildren();
    document.getElementById("emailAuthForm").reset();
    document.getElementById("emailAuthForm").hidden = true;
    document.getElementById("authMethods").hidden = false;
    document.getElementById("emailVerificationNotice").hidden = true;
    document.getElementById("toggleEmailSignIn").textContent = "Continue with email";
    document.getElementById("toggleEmailSignIn").hidden = false;
    updateEmailAuthMode("password_login");
    document.getElementById("authMessage").textContent = "You are signed out.";
    initialize();
  } catch (error) {
    setSaveStatus(error.message || "Could not sign out.", true);
  }
});

document.getElementById("managePassword").addEventListener("click", () => {
  document.getElementById("accountEmailLabel").textContent = authenticatedUser ? authenticatedUser.email : "";
  document.getElementById("accountPasswordForm").reset();
  document.getElementById("accountPasswordMessage").textContent = "";
  document.getElementById("accountDialog").showModal();
});
document.getElementById("closeAccountDialog").addEventListener("click", () => {
  document.getElementById("accountDialog").close();
});
document.getElementById("accountDialog").addEventListener("click", event => {
  if (event.target === event.currentTarget) event.currentTarget.close();
});
document.getElementById("accountPasswordForm").addEventListener("submit", async event => {
  event.preventDefault();
  const message = document.getElementById("accountPasswordMessage");
  const newPassword = document.getElementById("newPassword").value;
  if (newPassword !== document.getElementById("newPasswordConfirm").value) {
    message.textContent = "The new passwords do not match.";
    return;
  }
  const submit = document.getElementById("saveAccountPassword");
  submit.disabled = true;
  message.textContent = "Saving…";
  try {
    await apiRequest("/api/password", {
      method: "PUT",
      body: JSON.stringify({
        currentPassword: document.getElementById("currentPassword").value,
        newPassword
      })
    });
    document.getElementById("accountPasswordForm").reset();
    message.textContent = "Password saved. You can sign in with Google or this email and password.";
  } catch (error) {
    message.textContent = error.message || "Could not save your password.";
  } finally {
    submit.disabled = false;
  }
});

async function initialize() {
  try {
    const verificationToken = new URLSearchParams(window.location.search).get("verify");
    if (verificationToken) {
      const verified = await apiRequest("/api/verify-email", {
        method: "POST",
        body: JSON.stringify({ token: verificationToken })
      });
      authenticatedUser = verified.user;
      storageKey = `${storageKeyPrefix}:${encodeURIComponent(authenticatedUser.id)}`;
      history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`);
      await openAuthenticatedApp();
      return;
    }
    const session = await apiRequest("/api/session");
    if (!session.configured) {
      const local = ["localhost", "127.0.0.1"].includes(window.location.hostname);
      document.getElementById("authHint").textContent = local
        ? "Add GOOGLE_CLIENT_ID and SESSION_SECRET to .env to enable Google sign-in."
        : "Google sign-in is not configured for this website yet.";
      document.getElementById("authMessage").textContent = "Google sign-in is not configured.";
      return;
    }
    storageMode = session.storage === "mongodb-local" || ["localhost", "127.0.0.1"].includes(window.location.hostname)
      ? "mongodb-local"
      : session.storage === "local" ? "local" : "mongodb";
    document.getElementById("syncStatus").textContent = storageMode === "mongodb-local" ? "Synced with local MongoDB" : storageMode === "local" ? "Stored on this computer" : "Synced with MongoDB";
    document.getElementById("saveStatus").textContent = storageMode === "local" ? "Saved on this computer" : "Saved to MongoDB";
    document.getElementById("logoutButton").hidden = storageMode !== "mongodb";
    if (session.authenticated) {
      authenticatedUser = session.user;
      storageKey = `${storageKeyPrefix}:${encodeURIComponent(authenticatedUser.id)}`;
      await openAuthenticatedApp();
    } else {
      await showGoogleSignIn(session);
    }
    document.getElementById("toggleEmailSignIn").hidden = !session.emailConfigured;
    if (!session.emailConfigured) {
      document.getElementById("authHint").textContent = "Google sign-in is ready. Email/password sign-up is unavailable until SMTP is configured.";
    }
  } catch (error) {
    const local = ["localhost", "127.0.0.1"].includes(window.location.hostname);
    document.getElementById("authMessage").textContent = local
      ? "The local server is not running. In the project folder, run npm start and open http://127.0.0.1:8767."
      : "The secure MongoDB API is unavailable. Check the Vercel deployment and its function logs.";
    console.error("Could not initialize the sādhana app.", error);
  }
}

initialize();
