/* Jianguoyun WebDAV two-way sync module for long-range-planner <-> Android lrp_planner (schema 2.1.0). */
const LRP_JGY_DEFAULT_URL = "https://dav.jianguoyun.com/dav/";
const LRP_JGY_DEFAULT_FOLDER = "lrp_planner_sync";
const LRP_JGY_KEYCHAIN_SERVICE = "lrp-planner-jianguoyun-webdav";
const LRP_JGY_INDEX_PATH = "sync-index.json";
const LRP_JGY_SNAPSHOT_PATH = "snapshot.json";

function lrpJgyNormalizeBaseUrl(serverUrl, remoteFolder) {
  const base = String(serverUrl || LRP_JGY_DEFAULT_URL).trim().replace(/\/+$/, "");
  const folder = String(remoteFolder || "").trim().replace(/^\/+|\/+$/g, "");
  return folder ? `${base}/${folder}/` : `${base}/`;
}

function lrpJgyRandomId(prefix) {
  const rand = Math.random().toString(16).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

function lrpJgyCanonicalJson(value) {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(lrpJgyCanonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${lrpJgyCanonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function lrpJgyDiffFields(baseObj, currentObj, excludeKeys = new Set()) {
  const keys = new Set([
    ...Object.keys(baseObj || {}),
    ...Object.keys(currentObj || {}),
  ]);
  const diff = {};
  for (const key of keys) {
    if (excludeKeys.has(key)) continue;
    const bv = baseObj && baseObj[key] !== undefined ? baseObj[key] : null;
    const cv = currentObj && currentObj[key] !== undefined ? currentObj[key] : null;
    if ((key === "start" || key === "end") && typeof bv === "string" && typeof cv === "string") {
      const tb = Date.parse(bv);
      const tc = Date.parse(cv);
      if (Number.isFinite(tb) && Number.isFinite(tc) && tb === tc) {
        continue;
      }
    }
    if (lrpJgyCanonicalJson(bv) !== lrpJgyCanonicalJson(cv)) {
      diff[key] = cv;
    }
  }
  return diff;
}

function lrpJgyExtractFields(obj, excludeKeys = new Set()) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (excludeKeys.has(k)) continue;
    out[k] = v === undefined ? null : v;
  }
  return out;
}

function lrpJgyComputeDiffOps(baseData, localData, nowMs = Date.now()) {
  const ops = [];
  const indexById = arr => {
    const map = new Map();
    for (const item of Array.isArray(arr) ? arr : []) {
      if (item && item.id) map.set(String(item.id), item);
    }
    return map;
  };

  // 1. Tasks & embedded subtasks
  const baseTasks = indexById(baseData?.tasks);
  const localTasks = indexById(localData?.tasks);
  const taskExcl = new Set(["subtasks"]);

  for (const [taskId, localTask] of localTasks.entries()) {
    const baseTask = baseTasks.get(taskId);
    if (!baseTask) {
      ops.push({
        opId: lrpJgyRandomId("op"),
        entityType: "task",
        entityId: taskId,
        subtaskId: null,
        kind: "upsert",
        changedFields: lrpJgyExtractFields(localTask, taskExcl),
        fullSnapshotJson: JSON.stringify(localTask),
        timestampMs: nowMs,
      });
    } else {
      const changed = lrpJgyDiffFields(baseTask, localTask, taskExcl);
      if (Object.keys(changed).length > 0) {
        ops.push({
          opId: lrpJgyRandomId("op"),
          entityType: "task",
          entityId: taskId,
          subtaskId: null,
          kind: "upsert",
          changedFields: changed,
          fullSnapshotJson: JSON.stringify(localTask),
          timestampMs: nowMs,
        });
      }
      const baseSubs = indexById(baseTask.subtasks);
      const localSubs = indexById(localTask.subtasks);
      for (const [subId, localSub] of localSubs.entries()) {
        const baseSub = baseSubs.get(subId);
        if (!baseSub) {
          ops.push({
            opId: lrpJgyRandomId("op"),
            entityType: "subtask",
            entityId: taskId,
            subtaskId: subId,
            kind: "upsert",
            changedFields: lrpJgyExtractFields(localSub),
            fullSnapshotJson: JSON.stringify(localSub),
            timestampMs: nowMs,
          });
        } else {
          const subChanged = lrpJgyDiffFields(baseSub, localSub);
          if (Object.keys(subChanged).length > 0) {
            ops.push({
              opId: lrpJgyRandomId("op"),
              entityType: "subtask",
              entityId: taskId,
              subtaskId: subId,
              kind: "upsert",
              changedFields: subChanged,
              fullSnapshotJson: JSON.stringify(localSub),
              timestampMs: nowMs,
            });
          }
        }
      }
      for (const subId of baseSubs.keys()) {
        if (!localSubs.has(subId)) {
          ops.push({
            opId: lrpJgyRandomId("op"),
            entityType: "subtask",
            entityId: taskId,
            subtaskId: subId,
            kind: "delete",
            changedFields: {},
            fullSnapshotJson: null,
            timestampMs: nowMs,
          });
        }
      }
    }
  }
  for (const taskId of baseTasks.keys()) {
    if (!localTasks.has(taskId)) {
      ops.push({
        opId: lrpJgyRandomId("op"),
        entityType: "task",
        entityId: taskId,
        subtaskId: null,
        kind: "delete",
        changedFields: {},
        fullSnapshotJson: null,
        timestampMs: nowMs,
      });
    }
  }

  // 2. Events & categories (preserved from mobile side)
  for (const [key, entityType] of [["events", "event"], ["categories", "category"]]) {
    const baseMap = indexById(baseData?.[key]);
    const localMap = indexById(localData?.[key]);
    for (const [id, localItem] of localMap.entries()) {
      const baseItem = baseMap.get(id);
      if (!baseItem) {
        ops.push({
          opId: lrpJgyRandomId("op"),
          entityType,
          entityId: id,
          subtaskId: null,
          kind: "upsert",
          changedFields: lrpJgyExtractFields(localItem),
          fullSnapshotJson: JSON.stringify(localItem),
          timestampMs: nowMs,
        });
      } else {
        const eventExcl = entityType === "event" ? new Set(["appleEventId", "appleCalendarId", "allDay"]) : new Set();
        const changed = lrpJgyDiffFields(baseItem, localItem, eventExcl);
        if (Object.keys(changed).length > 0) {
          ops.push({
            opId: lrpJgyRandomId("op"),
            entityType,
            entityId: id,
            subtaskId: null,
            kind: "upsert",
            changedFields: changed,
            fullSnapshotJson: JSON.stringify(localItem),
            timestampMs: nowMs,
          });
        }
      }
    }
    for (const id of baseMap.keys()) {
      if (!localMap.has(id)) {
        ops.push({
          opId: lrpJgyRandomId("op"),
          entityType,
          entityId: id,
          subtaskId: null,
          kind: "delete",
          changedFields: {},
          fullSnapshotJson: null,
          timestampMs: nowMs,
        });
      }
    }
  }

  return ops;
}

function lrpJgyApplyOpsToSnapshot(baseSnapshot, ops) {
  const next = JSON.parse(JSON.stringify(baseSnapshot || {}));
  if (!Array.isArray(next.tasks)) next.tasks = [];
  if (!Array.isArray(next.events)) next.events = [];
  if (!Array.isArray(next.categories)) next.categories = [];

  for (const op of Array.isArray(ops) ? ops : []) {
    if (!op) continue;
    if (op.entityType === "task" || op.entityType === "event" || op.entityType === "category") {
      const key = op.entityType === "task" ? "tasks" : (op.entityType === "event" ? "events" : "categories");
      const arr = next[key];
      const idx = arr.findIndex(item => item && String(item.id) === String(op.entityId));
      if (op.kind === "delete") {
        if (idx >= 0) arr.splice(idx, 1);
      } else if (idx >= 0) {
        arr[idx] = { ...arr[idx], ...(op.changedFields || {}) };
      } else {
        const created = op.fullSnapshotJson
          ? JSON.parse(op.fullSnapshotJson)
          : { id: op.entityId, ...(op.changedFields || {}) };
        arr.push(created);
      }
    } else if (op.entityType === "subtask" && op.subtaskId) {
      const owner = next.tasks.find(t => t && String(t.id) === String(op.entityId));
      if (!owner) continue;
      if (!Array.isArray(owner.subtasks)) owner.subtasks = [];
      const subIdx = owner.subtasks.findIndex(s => s && String(s.id) === String(op.subtaskId));
      if (op.kind === "delete") {
        if (subIdx >= 0) owner.subtasks.splice(subIdx, 1);
      } else if (subIdx >= 0) {
        owner.subtasks[subIdx] = { ...owner.subtasks[subIdx], ...(op.changedFields || {}) };
      } else {
        const newSub = op.fullSnapshotJson
          ? JSON.parse(op.fullSnapshotJson)
          : { id: op.subtaskId, ...(op.changedFields || {}) };
        owner.subtasks.push(newSub);
      }
    }
  }
  return next;
}

class LrpJianguoyunKeychain {
  static getPassword(username) {
    if (!username || typeof require === "undefined" || typeof process === "undefined" || process.platform !== "darwin") {
      return "";
    }
    try {
      const { execFileSync } = require("child_process");
      const out = execFileSync(
        "security",
        ["find-generic-password", "-s", LRP_JGY_KEYCHAIN_SERVICE, "-a", String(username).trim(), "-w"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      );
      return String(out || "").trim();
    } catch (_err) {
      return "";
    }
  }

  static savePassword(username, password) {
    if (!username || !password || typeof require === "undefined" || typeof process === "undefined" || process.platform !== "darwin") {
      return false;
    }
    const { execFileSync } = require("child_process");
    execFileSync(
      "security",
      ["add-generic-password", "-U", "-s", LRP_JGY_KEYCHAIN_SERVICE, "-a", String(username).trim(), "-w", String(password).trim()],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    return true;
  }

  static deletePassword(username) {
    if (!username || typeof require === "undefined" || typeof process === "undefined" || process.platform !== "darwin") {
      return;
    }
    try {
      const { execFileSync } = require("child_process");
      execFileSync(
        "security",
        ["delete-generic-password", "-s", LRP_JGY_KEYCHAIN_SERVICE, "-a", String(username).trim()],
        { stdio: ["ignore", "ignore", "ignore"] },
      );
    } catch (_err) {
      // Ignore missing keychain entry
    }
  }
}

class LrpJianguoyunWebDavClient {
  constructor(config, onTraffic = () => {}) {
    this.config = config;
    this.onTraffic = onTraffic;
    const rawAuth = `${String(config.username || "").trim()}:${String(config.appPassword || "").trim()}`;
    const encoded = typeof Buffer !== "undefined"
      ? Buffer.from(rawAuth, "utf8").toString("base64")
      : btoa(unescape(encodeURIComponent(rawAuth)));
    this.authHeader = `Basic ${encoded}`;
  }

  buildUrl(relativePath) {
    const base = lrpJgyNormalizeBaseUrl(this.config.serverUrl, this.config.remoteFolder);
    return base + String(relativePath || "").replace(/^\/+/, "");
  }

  async request(method, url, { headers = {}, body = null } = {}) {
    if (!String(url).toLowerCase().startsWith("https://")) {
      return { ok: false, kind: "error", code: 0, message: "WebDAV 地址必须使用 https://" };
    }
    const reqHeaders = {
      Authorization: this.authHeader,
      "User-Agent": "RishuPlanner-Obsidian/1.0",
      ...headers,
    };
    const payloadStr = body === null || body === undefined ? null : String(body);
    const upBytes = payloadStr ? Buffer.byteLength(payloadStr, "utf8") : 0;

    let status = 0;
    let respText = "";
    let respHeaders = {};

    if (typeof obsidian !== "undefined" && typeof obsidian.requestUrl === "function") {
      try {
        const res = await obsidian.requestUrl({
          url,
          method,
          headers: reqHeaders,
          body: payloadStr || undefined,
          throw: false,
        });
        status = res.status;
        respText = res.text || "";
        respHeaders = res.headers || {};
      } catch (err) {
        return { ok: false, kind: "error", code: 0, message: `网络请求失败：${err.message || err}` };
      }
    } else if (typeof fetch === "function") {
      try {
        const res = await fetch(url, {
          method,
          headers: reqHeaders,
          body: payloadStr || undefined,
        });
        status = res.status;
        respText = await res.text();
        res.headers.forEach((v, k) => { respHeaders[k.toLowerCase()] = v; });
      } catch (err) {
        return { ok: false, kind: "error", code: 0, message: `网络请求失败：${err.message || err}` };
      }
    } else {
      return { ok: false, kind: "error", code: 0, message: "当前运行环境不支持 HTTPS 请求" };
    }

    const downBytes = respText ? Buffer.byteLength(respText, "utf8") : 0;
    this.onTraffic(upBytes, downBytes);

    const getHeader = name => {
      const target = name.toLowerCase();
      for (const [k, v] of Object.entries(respHeaders)) {
        if (k.toLowerCase() === target) return v;
      }
      return null;
    };

    const etag = getHeader("etag");
    const retryAfter = Number.parseInt(String(getHeader("retry-after") || ""), 10);

    if (status === 401 || status === 403) {
      return {
        ok: false,
        kind: "auth",
        code: status,
        message: `鉴权失败（HTTP ${status}）：请使用坚果云网页端「安全选项 → 第三方应用管理」生成的 16 位应用密码（不支持登录主密码）`,
      };
    }
    if (status === 429 || status === 503) {
      return {
        ok: false,
        kind: "ratelimit",
        code: status,
        retryAfterSeconds: Number.isFinite(retryAfter) ? retryAfter : null,
        message: `触发坚果云请求频率限制（HTTP ${status}），已暂停并退避重试`,
      };
    }
    if (status === 402 || status === 507) {
      return {
        ok: false,
        kind: "quota",
        code: status,
        message: `坚果云免费额度已用尽（HTTP ${status}），已暂停上传并保留本地数据`,
      };
    }
    if (status === 412) {
      return { ok: false, kind: "precondition", code: 412, message: "云端索引已被其他设备更新，将自动重读重算" };
    }
    if (status === 304) return { ok: true, kind: "not_modified", code: 304, etag, text: "" };
    if (status === 404) return { ok: true, kind: "not_found", code: 404, etag, text: "" };
    if (status >= 200 && status < 300) return { ok: true, kind: "ok", code: status, etag, text: respText };
    if (method === "MKCOL" && status === 405) return { ok: true, kind: "ok", code: 405, etag, text: "" };
    return { ok: false, kind: "error", code: status, message: `坚果云返回异常（HTTP ${status}）` };
  }

  async testConnection() {
    return this.request("MKCOL", lrpJgyNormalizeBaseUrl(this.config.serverUrl, this.config.remoteFolder));
  }

  async ensureDirectory(relativeDir) {
    const clean = String(relativeDir || "").trim().replace(/^\/+|\/+$/g, "");
    const segments = clean ? clean.split("/").filter(Boolean) : [""];
    let acc = "";
    for (const seg of segments) {
      if (seg) acc = acc ? `${acc}/${seg}` : seg;
      const res = await this.request("MKCOL", this.buildUrl(acc ? `${acc}/` : ""));
      if (!res.ok) return res;
    }
    return { ok: true, kind: "ok", code: 200 };
  }

  async getText(relativePath, ifNoneMatch = null) {
    const headers = {};
    if (ifNoneMatch) headers["If-None-Match"] = ifNoneMatch;
    return this.request("GET", this.buildUrl(relativePath), { headers });
  }

  async putText(relativePath, text, ifMatch = null) {
    const headers = { "Content-Type": "application/json; charset=utf-8" };
    if (ifMatch) headers["If-Match"] = ifMatch;
    return this.request("PUT", this.buildUrl(relativePath), { headers, body: text });
  }
}

class LrpJianguoyunSync {
  constructor(plugin) {
    this.plugin = plugin;
    this.status = "未配置坚果云 WebDAV";
    this.statusElement = null;
    this.running = false;
    this.stopped = false;
    this.timer = null;
    this.pollTimer = null;
    this.state = null;
    this.mobileSidecar = { events: [], categories: [] };
  }

  statePaths() {
    const baseDir = `${this.plugin.app.vault.configDir}/plugins/${this.plugin.manifest.id}`;
    return {
      stateFile: `${baseDir}/.lrp-jianguoyun-sync-state.json`,
      mobileFile: `${baseDir}/.lrp-planner-mobile-events.json`,
    };
  }

  async readJsonAdapter(filePath, fallback) {
    try {
      const adapter = this.plugin.app.vault.adapter;
      if (await adapter.exists(filePath)) {
        const raw = await adapter.read(filePath);
        return JSON.parse(raw);
      }
    } catch (_err) {
      // Fallback to default state
    }
    return fallback;
  }

  async writeJsonAdapter(filePath, obj) {
    const adapter = this.plugin.app.vault.adapter;
    await adapter.write(filePath, JSON.stringify(obj, null, 2));
  }

  async initialize() {
    const { stateFile, mobileFile } = this.statePaths();
    const loaded = await this.readJsonAdapter(stateFile, null);
    this.state = {
      enabled: false,
      autoSync: true,
      serverUrl: LRP_JGY_DEFAULT_URL,
      remoteFolder: LRP_JGY_DEFAULT_FOLDER,
      username: "",
      deviceId: lrpJgyRandomId("mac"),
      baseSnapshot: null,
      appliedBatchIds: [],
      lastIndexEtag: null,
      lastSyncAtMs: null,
      backoffUntilMs: null,
      consecutiveRateLimits: 0,
      quotaExceeded: false,
      usage: { monthKey: "", uploadedBytes: 0, downloadedBytes: 0, recentRequests: [] },
      ...(loaded || {}),
    };
    this.mobileSidecar = await this.readJsonAdapter(mobileFile, { events: [], categories: [] });
    if (this.state.enabled && this.state.username) {
      this.setStatus(this.state.lastSyncAtMs ? `已连接坚果云 · 上次同步 ${new Date(this.state.lastSyncAtMs).toLocaleTimeString()}` : "已连接坚果云 · 等待首次同步");
      if (this.state.autoSync) {
        this.schedule(8000);
        this.startAutoPolling();
      }
    } else {
      this.setStatus("未配置坚果云 WebDAV（可在下方填写账号与 16 位应用密码）");
    }
  }

  startAutoPolling() {
    clearInterval(this.pollTimer);
    if (this.stopped || !this.state?.enabled || !this.state?.autoSync) return;
    // 每 60 秒使用 ETag 零流量检查一次云端，自动拉取手机端新建的日程/任务并写入苹果日历
    this.pollTimer = setInterval(() => {
      if (!this.stopped && !this.running && this.state?.enabled && this.state?.autoSync) {
        this.run(false);
      }
    }, 60_000);
  }

  setStatus(text) {
    this.status = text;
    if (this.statusElement) this.statusElement.setText(text);
  }

  async saveState() {
    const { stateFile, mobileFile } = this.statePaths();
    await this.writeJsonAdapter(stateFile, this.state);
    await this.writeJsonAdapter(mobileFile, this.mobileSidecar);
  }

  schedule(delayMs = 5000) {
    if (this.stopped || !this.state?.enabled || !this.state?.autoSync) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.stopped) this.run(false);
    }, delayMs);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    clearInterval(this.pollTimer);
  }

  recordTraffic(up, down) {
    const now = Date.now();
    const d = new Date(now);
    const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const cutoff = now - 30 * 60 * 1000;
    const cur = this.state.usage || { monthKey: "", uploadedBytes: 0, downloadedBytes: 0, recentRequests: [] };
    if (cur.monthKey === monthKey) {
      this.state.usage = {
        monthKey,
        uploadedBytes: (cur.uploadedBytes || 0) + up,
        downloadedBytes: (cur.downloadedBytes || 0) + down,
        recentRequests: (cur.recentRequests || []).filter(t => t >= cutoff).concat(now),
      };
    } else {
      this.state.usage = {
        monthKey,
        uploadedBytes: up,
        downloadedBytes: down,
        recentRequests: [now],
      };
    }
  }

  async runMacCalendarBridge(payload) {
    if (typeof process === "undefined" || process.platform !== "darwin") return null;
    return this.plugin.lrpAppleSync.invoke(payload);
  }

  async writeCalendarEvent(event) {
    const category = event.categoryId || "";
    const targetCalId = event.appleCalendarId ||
      (category.startsWith("apple-cal-") ? category.slice(10) : null);

    if (!event.appleEventId) {
      const evStart = Date.parse(event.start);
      const evEnd = Date.parse(event.end);
      const dupCandidates = (this.mobileSidecar.events || []).filter(e =>
        e && e !== event && e.appleEventId &&
        e.title === (event.title || "未命名事件") &&
        Date.parse(e.start) === evStart &&
        Date.parse(e.end) === evEnd
      );
      if (dupCandidates.length === 1) {
        event.appleEventId = dupCandidates[0].appleEventId;
        event.appleCalendarId = dupCandidates[0].appleCalendarId || targetCalId;
        return;
      }
    }

    const result = await this.runMacCalendarBridge({
      action: "calendarUpsert",
      eventPayload: {
        appleEventId: event.appleEventId || null,
        appleCalendarId: targetCalId,
        title: event.title || "未命名事件",
        start: new Date(event.start).toISOString(),
        end: new Date(event.end).toISOString(),
        notes: event.notes || "",
      },
    });
    if (result && !result.appleEventId) throw new Error("苹果日历写入未返回事件标识");
    if (result) {
      event.appleEventId = result.appleEventId;
      event.appleCalendarId = result.appleCalendarId || targetCalId || event.appleCalendarId || null;
    }
  }

  async refreshAppleCalendarIntoSidecar() {
    const previous = this.mobileSidecar.events || [];
    const linkedEventIds = previous.filter(e => e?.appleEventId && !String(e.id).startsWith("apple-ev-"))
      .map(e => e.appleEventId);
    const res = await this.runMacCalendarBridge({ action: "calendarExport", daysBack: 60, daysForward: 30, linkedEventIds });
    if (!res || !res.ok) return false;
    const appleCats = Array.isArray(res.categories) ? res.categories : [];
    const appleEvents = Array.isArray(res.events) ? res.events : [];

    // 保留非苹果来源的自定义分类，合并最新苹果彩色日历分类
    const customCats = (this.mobileSidecar.categories || []).filter(c => c && !String(c.id).startsWith("apple-cal-"));
    this.mobileSidecar.categories = [...appleCats, ...customCats];

    // 保留非苹果来源的纯本地事件，若在苹果日历侧确认已删除（missingLinkedEventIds），无论是否记录了 appleCalendarId 均同步移除
    const missing = new Set(res.missingLinkedEventIds || []);
    const calendars = new Set(appleCats.map(c => c.appleCalendarId));
    const hasCalendars = appleCats.length > 0;
    const customEvents = previous.filter(e => e && !String(e.id).startsWith("apple-ev-") &&
      !(hasCalendars && e.appleEventId && missing.has(e.appleEventId) && (!e.appleCalendarId || calendars.has(e.appleCalendarId))));
    // 旧版本可能已接收手机批次但未取得日历事件 ID。仅补回本次可核对日期窗口内的事件。
    const now = Date.now();
    for (const event of customEvents.filter(e => !e.appleEventId)) {
      const start = Date.parse(event.start);
      if (!(start >= now - 59 * 86400000 && start <= now + 29 * 86400000)) continue;
      const matches = appleEvents.filter(e => e.title === event.title &&
        Date.parse(e.start) === start && Date.parse(e.end) === Date.parse(event.end));
      if (matches.length > 1) throw new Error("旧日程对应多个苹果日历事件，暂缓补写");
      if (matches.length) {
        event.appleEventId = matches[0].appleEventId;
        event.appleCalendarId = matches[0].appleCalendarId || event.appleCalendarId || null;
      } else {
        await this.writeCalendarEvent(event);
      }
      await this.writeJsonAdapter(this.statePaths().mobileFile, this.mobileSidecar);
    }
    const byAppleId = new Map(appleEvents.map(e => [e.appleEventId, e]));
    for (const event of customEvents) {
      const apple = byAppleId.get(event.appleEventId);
      if (apple) Object.assign(event, apple, { id: event.id });
    }
    const linked = new Set(customEvents.map(e => e.appleEventId).filter(Boolean));
    const seenEventIds = new Set();
    const dedupedAppleEvents = [];
    for (const ev of appleEvents) {
      if (!ev || !ev.id || seenEventIds.has(ev.id)) continue;
      if (ev.appleEventId && linked.has(ev.appleEventId)) continue;
      seenEventIds.add(ev.id);
      dedupedAppleEvents.push(ev);
    }
    this.mobileSidecar.events = [...dedupedAppleEvents, ...customEvents];
    return true;
  }

  buildLocalSnapshot() {
    const plugin = this.plugin;
    const store = plugin.taskStore;
    const projects = (plugin.settings?.projects || []).map(p => ({
      id: String(p.id),
      title: String(p.name || p.title || p.id),
      color: String(p.calendarColor || p.color || "#4770C1"),
      scoring: p.scoring || null,
    }));

    const tasks = [];
    for (const proj of projects) {
      const list = store?.getAllForProject ? (store.getAllForProject(proj.id) || []) : [];
      for (const t of list) {
        if (!t || !t.id) continue;
        tasks.push({
          ...JSON.parse(JSON.stringify(t)),
          projectId: proj.id,
        });
      }
    }

    // 纳入调度台的独立轻待办（映射为 projectId=null, parentId=null 的任务）
    const quickRows = plugin.lrpDispatch?.rows?.quick || [];
    for (const q of quickRows) {
      if (!q || !q.id) continue;
      tasks.push({
        id: String(q.id),
        projectId: null,
        parentId: null,
        title: String(q.title || ""),
        dueDate: q.scheduledDate || null,
        startDate: q.startDate || null,
        reminderTime: q.reminderTime || null,
        completed: Boolean(q.completed),
        status: q.completed ? "Completed" : "Not Started",
        ai: false,
        tags: Array.isArray(q.tags) ? q.tags : [],
        description: q.description || "",
        subtasks: [],
      });
    }

    const today = new Date();
    const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    return {
      schemaVersion: "2.1.0",
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai",
      now: today.toISOString(),
      selectedDate: todayIso,
      overdueDays: Number(plugin.settings?.overdueDays ?? 7),
      snapMinutes: 5,
      projects,
      tasks,
      events: Array.isArray(this.mobileSidecar.events) ? this.mobileSidecar.events : [],
      categories: Array.isArray(this.mobileSidecar.categories) ? this.mobileSidecar.categories : [],
    };
  }

  async saveAndTestConfig({ serverUrl, remoteFolder, username, appPassword, autoSync }) {
    const cleanUrl = String(serverUrl || LRP_JGY_DEFAULT_URL).trim();
    const cleanFolder = String(remoteFolder || LRP_JGY_DEFAULT_FOLDER).trim();
    const cleanUser = String(username || "").trim();
    const cleanPass = String(appPassword || "").trim() || LrpJianguoyunKeychain.getPassword(cleanUser);

    if (!cleanUrl || !cleanUser || !cleanPass) {
      const msg = "请填写坚果云账号与 16 位第三方应用密码";
      this.setStatus(msg);
      return { ok: false, message: msg };
    }

    const client = new LrpJianguoyunWebDavClient(
      { serverUrl: cleanUrl, remoteFolder: cleanFolder, username: cleanUser, appPassword: cleanPass },
      (u, d) => this.recordTraffic(u, d),
    );
    const res = await client.testConnection();
    if (!res.ok) {
      this.setStatus(res.message);
      return { ok: false, message: res.message };
    }

    try {
      LrpJianguoyunKeychain.savePassword(cleanUser, cleanPass);
    } catch (err) {
      const msg = `连接成功，但写入 macOS 钥匙串失败：${err.message || err}`;
      this.setStatus(msg);
      return { ok: false, message: msg };
    }

    this.state.serverUrl = cleanUrl;
    this.state.remoteFolder = cleanFolder;
    this.state.username = cleanUser;
    this.state.autoSync = Boolean(autoSync);
    this.state.enabled = true;
    this.state.quotaExceeded = false;
    this.state.backoffUntilMs = null;
    this.state.consecutiveRateLimits = 0;
    if (!this.state.baseSnapshot) {
      this.state.baseSnapshot = this.buildLocalSnapshot();
    }
    await this.saveState();
    this.startAutoPolling();
    const msg = "坚果云连接测试成功，应用密码已加密存入 macOS 钥匙串";
    this.setStatus(msg);
    return { ok: true, message: msg };
  }

  async clearCredentials() {
    if (this.state?.username) {
      LrpJianguoyunKeychain.deletePassword(this.state.username);
    }
    this.state.enabled = false;
    this.state.lastIndexEtag = null;
    this.state.backoffUntilMs = null;
    this.state.quotaExceeded = false;
    await this.saveState();
    this.setStatus("已清除 macOS 钥匙串凭据并暂停坚果云同步");
  }

  async applyRemoteOpToObsidian(op) {
    const plugin = this.plugin;
    const store = plugin.taskStore;

    // 1. Mobile events / categories -> sidecar JSON & bidirectional sync to Mac Apple Calendar
    if (op.entityType === "event" || op.entityType === "category") {
      const key = op.entityType === "event" ? "events" : "categories";
      const arr = Array.isArray(this.mobileSidecar[key]) ? [...this.mobileSidecar[key]] : [];
      const idx = arr.findIndex(item => String(item.id) === String(op.entityId));
      const prevItem = idx >= 0 ? arr[idx] : null;
      let nextItem = null;
      if (op.kind === "delete") {
        if (idx >= 0) arr.splice(idx, 1);
        if (op.entityType === "event" && prevItem?.appleEventId) {
          await this.runMacCalendarBridge({
            action: "calendarDelete",
            eventPayload: { appleEventId: prevItem.appleEventId },
          });
        }
      } else if (idx >= 0) {
        nextItem = { ...arr[idx], ...(op.changedFields || {}) };
        arr[idx] = nextItem;
      } else {
        nextItem = op.fullSnapshotJson ? JSON.parse(op.fullSnapshotJson) : { id: op.entityId, ...(op.changedFields || {}) };
        arr.push(nextItem);
      }
      if (op.entityType === "event" && op.kind === "upsert" && nextItem) {
        await this.writeCalendarEvent(nextItem);
      }
      this.mobileSidecar[key] = arr;
      await this.writeJsonAdapter(this.statePaths().mobileFile, this.mobileSidecar);
      return true;
    }

    // 2. Tasks / subtasks -> locate project or quick todo by stable id
    const projects = plugin.settings?.projects || [];
    let targetProjectId = null;
    for (const proj of projects) {
      const list = store?.getAllForProject ? (store.getAllForProject(proj.id) || []) : [];
      if (list.some(t => String(t.id) === String(op.entityId))) {
        targetProjectId = proj.id;
        break;
      }
    }

    if (targetProjectId) {
      const disk = await store.readProjectFile(targetProjectId);
      if (!disk) return false;
      const staged = JSON.parse(JSON.stringify(disk));
      const owner = staged.find(t => String(t.id) === String(op.entityId));
      if (!owner) return false;

      if (op.entityType === "subtask" && op.subtaskId) {
        const subs = Array.isArray(owner.subtasks) ? owner.subtasks : (owner.subtasks = []);
        const subIdx = subs.findIndex(s => String(s.id) === String(op.subtaskId));
        if (op.kind === "delete") {
          if (subIdx >= 0) subs.splice(subIdx, 1);
        } else if (subIdx >= 0) {
          subs[subIdx] = { ...subs[subIdx], ...(op.changedFields || {}) };
        } else {
          const newSub = op.fullSnapshotJson ? JSON.parse(op.fullSnapshotJson) : { id: op.subtaskId, ...(op.changedFields || {}) };
          subs.push(newSub);
        }
      } else if (op.entityType === "task") {
        if (op.kind === "upsert") {
          const allowed = ["title", "completed", "status", "percentComplete", "dueDate", "startDate", "reminderTime", "description", "tags", "reviewScore"];
          for (const field of allowed) {
            if (Object.prototype.hasOwnProperty.call(op.changedFields || {}, field)) {
              owner[field] = op.changedFields[field];
            }
          }
        }
      }

      if (typeof applyLrpProgress === "function") applyLrpProgress(staged);
      await store.writeProjectFile(targetProjectId, staged);
      store.tasksByProject[targetProjectId] = staged;
      if (store.activeProjectId === targetProjectId) {
        store.tasks = staged;
      }
      store.rebuildIndex?.();
      store.refresh?.();
      return true;
    }

    // 3. Standalone quick todo (projectId == null)
    const dispatch = plugin.lrpDispatch;
    if (dispatch && op.entityType === "task") {
      const existing = (dispatch.rows?.quick || []).find(q => String(q.id) === String(op.entityId));
      if (existing && op.kind === "upsert") {
        const f = op.changedFields || {};
        const patch = {};
        const fields = [];
        if (Object.prototype.hasOwnProperty.call(f, "title")) { patch.title = f.title; fields.push("title"); }
        if (Object.prototype.hasOwnProperty.call(f, "dueDate")) { patch.scheduledDate = f.dueDate; fields.push("scheduledDate"); }
        if (Object.prototype.hasOwnProperty.call(f, "reminderTime")) { patch.reminderTime = f.reminderTime; fields.push("reminderTime"); }
        if (Object.prototype.hasOwnProperty.call(f, "completed")) { patch.completed = Boolean(f.completed); fields.push("completed"); }
        if (fields.length > 0 && typeof dispatch.patch === "function") {
          await dispatch.patch("quick", existing, patch, fields);
          return true;
        }
      }
    }
    return false;
  }

  async run(manual = true) {
    if (this.running || this.stopped) return { ok: false, message: "同步正在进行中" };
    if (!this.state?.enabled || !this.state?.username) {
      const msg = "尚未配置坚果云 WebDAV";
      this.setStatus(msg);
      return { ok: false, message: msg };
    }
    const now = Date.now();
    if (!manual && this.state.quotaExceeded) return { ok: false, message: "坚果云免费额度已满" };
    if (!manual && this.state.backoffUntilMs && this.state.backoffUntilMs > now) return { ok: false, message: "限流冷却中" };

    const appPassword = LrpJianguoyunKeychain.getPassword(this.state.username);
    if (!appPassword) {
      const msg = "未在 macOS 钥匙串找到应用密码，请重新填写并保存";
      this.setStatus(msg);
      return { ok: false, message: msg };
    }

    this.running = true;
    this.setStatus("正在与坚果云双向同步…");
    try {
      const client = new LrpJianguoyunWebDavClient(
        {
          serverUrl: this.state.serverUrl,
          remoteFolder: this.state.remoteFolder,
          username: this.state.username,
          appPassword,
        },
        (u, d) => this.recordTraffic(u, d),
      );

      // 1. Pull sync-index.json
      const idxRes = await client.getText(LRP_JGY_INDEX_PATH);
      if (!idxRes.ok) {
        this.handleErrorResult(idxRes);
        await this.saveState();
        return { ok: false, message: idxRes.message };
      }

      let remoteIndex = null;
      let remoteEtag = this.state.lastIndexEtag;
      let pulledBatches = 0;
      let appliedOps = 0;
      const pulledOps = [];
      const appliedSet = new Set(this.state.appliedBatchIds || []);

      if (idxRes.kind === "not_found") {
        const mk = await client.ensureDirectory(`changes/${this.state.deviceId}`);
        if (!mk.ok) {
          this.handleErrorResult(mk);
          await this.saveState();
          return { ok: false, message: mk.message };
        }
        remoteIndex = { schemaVersion: "2.1.0", updatedAtMs: now, batches: [] };
        remoteEtag = null;
      } else if (idxRes.kind === "ok") {
        remoteIndex = JSON.parse(idxRes.text);
        remoteEtag = idxRes.etag || null;
        for (const entry of Array.isArray(remoteIndex.batches) ? remoteIndex.batches : []) {
          if (!entry || !entry.batchId || !entry.deviceId) continue;
          if (entry.deviceId === this.state.deviceId || appliedSet.has(entry.batchId)) continue;
          const bRes = await client.getText(`changes/${entry.deviceId}/${entry.batchId}.json`);
          if (bRes.ok && bRes.kind === "ok") {
            const batch = JSON.parse(bRes.text);
            for (const op of Array.isArray(batch.ops) ? batch.ops : []) {
              const changed = await this.applyRemoteOpToObsidian(op);
              if (changed) appliedOps++;
              pulledOps.push(op);
            }
            appliedSet.add(entry.batchId);
            pulledBatches++;
          } else if (!bRes.ok) {
            this.handleErrorResult(bRes);
            await this.saveState();
            return { ok: false, message: bRes.message };
          }
        }
      }

      // If remote updated tasks, also nudge Apple Reminders bridge if active
      if (appliedOps > 0) {
        this.plugin.lrpAppleSync?.schedule?.();
      }

      // 2. Refresh Mac Apple Calendar events & color categories, then compute local diff excluding pulled remote ops
      const baseSnapshotBeforeApple = this.state.baseSnapshot
        ? (pulledOps.length > 0 ? lrpJgyApplyOpsToSnapshot(this.state.baseSnapshot, pulledOps) : this.state.baseSnapshot)
        : null;
      await this.refreshAppleCalendarIntoSidecar();
      const currentSnapshot = this.buildLocalSnapshot();
      const effectiveBase = baseSnapshotBeforeApple || currentSnapshot;
      const localOps = lrpJgyComputeDiffOps(effectiveBase, currentSnapshot);
      const needsBootstrap = idxRes.kind === "not_found";
      let pushedOps = 0;

      if (localOps.length > 0 || needsBootstrap) {
        const mk = await client.ensureDirectory(`changes/${this.state.deviceId}`);
        if (!mk.ok) {
          this.handleErrorResult(mk);
          await this.saveState();
          return { ok: false, message: mk.message };
        }
        const batchId = lrpJgyRandomId("batch");
        if (localOps.length > 0) {
          const batchObj = {
            batchId,
            deviceId: this.state.deviceId,
            schemaVersion: "2.1.0",
            createdAtMs: Date.now(),
            ops: localOps,
          };
          const putBatch = await client.putText(`changes/${this.state.deviceId}/${batchId}.json`, JSON.stringify(batchObj));
          if (!putBatch.ok) {
            this.handleErrorResult(putBatch);
            await this.saveState();
            return { ok: false, message: putBatch.message };
          }
          appliedSet.add(batchId);
          pushedOps = localOps.length;
        }

        const putSnap = await client.putText(LRP_JGY_SNAPSHOT_PATH, JSON.stringify(currentSnapshot));
        if (!putSnap.ok) {
          this.handleErrorResult(putSnap);
          await this.saveState();
          return { ok: false, message: putSnap.message };
        }

        const nextIndex = remoteIndex
          ? JSON.parse(JSON.stringify(remoteIndex))
          : { schemaVersion: "2.1.0", batches: [] };
        if (!Array.isArray(nextIndex.batches)) nextIndex.batches = [];
        if (localOps.length > 0) {
          nextIndex.batches.push({
            batchId,
            deviceId: this.state.deviceId,
            createdAtMs: Date.now(),
            opCount: localOps.length,
          });
        }
        nextIndex.updatedAtMs = Date.now();
        nextIndex.lastDeviceId = this.state.deviceId;

        const putIdx = await client.putText(LRP_JGY_INDEX_PATH, JSON.stringify(nextIndex), remoteEtag);
        if (!putIdx.ok) {
          this.handleErrorResult(putIdx);
          await this.saveState();
          return { ok: false, message: putIdx.message };
        }
        remoteEtag = putIdx.etag || remoteEtag;
      }

      this.state.baseSnapshot = currentSnapshot;
      this.state.appliedBatchIds = Array.from(appliedSet);
      this.state.lastIndexEtag = remoteEtag;
      this.state.lastSyncAtMs = Date.now();
      this.state.backoffUntilMs = null;
      this.state.consecutiveRateLimits = 0;
      this.state.quotaExceeded = false;
      await this.saveState();

      const summary = needsBootstrap
        ? `云端初始化完成，已上传 ${currentSnapshot.projects.length} 个项目与 ${currentSnapshot.tasks.length} 条任务`
        : (pulledBatches > 0 || pushedOps > 0)
          ? `已同步：拉取 ${pulledBatches} 批（应用 ${appliedOps} 项），上传 ${pushedOps} 项`
          : `已是最新（${new Date(this.state.lastSyncAtMs).toLocaleTimeString()}）`;
      this.setStatus(summary);
      return { ok: true, message: summary };
    } catch (err) {
      const msg = `同步异常：${err.message || err}`;
      this.setStatus(msg);
      return { ok: false, message: msg };
    } finally {
      this.running = false;
    }
  }

  async pushFullSnapshot() {
    if (this.running || this.stopped) return { ok: false, message: "同步正在进行中" };
    if (!this.state?.enabled || !this.state?.username) {
      const msg = "尚未配置坚果云 WebDAV，请先保存并测试连接";
      this.setStatus(msg);
      return { ok: false, message: msg };
    }
    const appPassword = LrpJianguoyunKeychain.getPassword(this.state.username);
    if (!appPassword) {
      const msg = "未在 macOS 钥匙串找到应用密码，请重新填写并保存";
      this.setStatus(msg);
      return { ok: false, message: msg };
    }

    this.running = true;
    this.setStatus("正在推送全部项目与任务到云端…");
    try {
      const client = new LrpJianguoyunWebDavClient(
        {
          serverUrl: this.state.serverUrl,
          remoteFolder: this.state.remoteFolder,
          username: this.state.username,
          appPassword,
        },
        (u, d) => this.recordTraffic(u, d),
      );
      const mk = await client.ensureDirectory(`changes/${this.state.deviceId}`);
      if (!mk.ok) {
        this.handleErrorResult(mk);
        await this.saveState();
        return { ok: false, message: mk.message };
      }

      await this.refreshAppleCalendarIntoSidecar();
      const currentSnapshot = this.buildLocalSnapshot();
      const putSnap = await client.putText(LRP_JGY_SNAPSHOT_PATH, JSON.stringify(currentSnapshot));
      if (!putSnap.ok) {
        this.handleErrorResult(putSnap);
        await this.saveState();
        return { ok: false, message: putSnap.message };
      }

      const now = Date.now();
      const freshIndex = {
        schemaVersion: "2.1.0",
        updatedAtMs: now,
        snapshotRevision: String(now),
        snapshotDeviceId: this.state.deviceId,
        lastDeviceId: this.state.deviceId,
        batches: [],
      };
      const putIdx = await client.putText(LRP_JGY_INDEX_PATH, JSON.stringify(freshIndex));
      if (!putIdx.ok) {
        this.handleErrorResult(putIdx);
        await this.saveState();
        return { ok: false, message: putIdx.message };
      }

      this.state.baseSnapshot = currentSnapshot;
      this.state.appliedBatchIds = [];
      this.state.lastIndexEtag = putIdx.etag || null;
      this.state.lastSyncAtMs = now;
      this.state.backoffUntilMs = null;
      this.state.consecutiveRateLimits = 0;
      this.state.quotaExceeded = false;
      await this.saveState();

      const msg = `全量推送成功：${currentSnapshot.projects.length} 项目、${currentSnapshot.tasks.length} 任务、${currentSnapshot.categories.length} 分类、${currentSnapshot.events.length} 日程（请在手机点「拉取云端全量」）`;
      this.setStatus(msg);
      return { ok: true, message: msg };
    } catch (err) {
      const msg = `全量推送异常：${err.message || err}`;
      this.setStatus(msg);
      return { ok: false, message: msg };
    } finally {
      this.running = false;
    }
  }

  handleErrorResult(res) {
    if (res.kind === "ratelimit") {
      this.state.consecutiveRateLimits = (this.state.consecutiveRateLimits || 0) + 1;
      const delaySec = res.retryAfterSeconds || Math.min(300, 15 * (1 << Math.min(this.state.consecutiveRateLimits - 1, 4)));
      this.state.backoffUntilMs = Date.now() + delaySec * 1000;
    } else if (res.kind === "quota") {
      this.state.quotaExceeded = true;
    }
    this.setStatus(res.message);
  }
}

function renderLrpJianguoyunSettings(container, plugin) {
  const sync = plugin.lrpJianguoyunSync;
  if (!sync || !sync.state) return;

  let draftUrl = sync.state.serverUrl || LRP_JGY_DEFAULT_URL;
  let draftFolder = sync.state.remoteFolder || LRP_JGY_DEFAULT_FOLDER;
  let draftUser = sync.state.username || "";
  let draftPass = "";
  let draftAuto = Boolean(sync.state.autoSync);

  const header = new obsidian.Setting(container)
    .setName("坚果云 WebDAV 双端同步（安卓日序联动）")
    .setDesc("仅同步计划 JSON 至专用目录，应用密码加密存入 macOS 钥匙串（勿填登录主密码）。")
    .addButton(btn => btn.setButtonText("立即同步").onClick(async () => {
      const res = await sync.run(true);
      new obsidian.Notice(res.message);
    }))
    .addButton(btn => btn.setButtonText("推送全量到云端").onClick(async () => {
      const res = await sync.pushFullSnapshot();
      new obsidian.Notice(res.message);
    }))
    .addButton(btn => btn.setButtonText("清除凭据").onClick(async () => {
      await sync.clearCredentials();
      new obsidian.Notice("已清除坚果云钥匙串凭据");
      plugin.settingTab?.display();
    }));

  const statusEl = header.infoEl.createDiv({ cls: "lrp-jgy-sync-status", text: sync.status, attr: { role: "status" } });
  statusEl.style.color = "var(--text-muted)";
  statusEl.style.fontSize = "var(--font-ui-smaller)";
  sync.statusElement = statusEl;

  new obsidian.Setting(container)
    .setName("WebDAV 服务器地址")
    .addText(t => t.setValue(draftUrl).setPlaceholder(LRP_JGY_DEFAULT_URL).onChange(v => { draftUrl = v; }));

  new obsidian.Setting(container)
    .setName("专用同步目录名")
    .addText(t => t.setValue(draftFolder).setPlaceholder(LRP_JGY_DEFAULT_FOLDER).onChange(v => { draftFolder = v; }));

  new obsidian.Setting(container)
    .setName("坚果云账号（邮箱）")
    .addText(t => t.setValue(draftUser).setPlaceholder("example@domain.com").onChange(v => { draftUser = v; }));

  new obsidian.Setting(container)
    .setName("16 位第三方应用密码")
    .setDesc("坚果云网页端「安全选项 → 第三方应用管理」生成；留空则沿用钥匙串中已保存的密码。")
    .addText(t => {
      t.inputEl.type = "password";
      t.setPlaceholder("粘贴 16 位应用密码").onChange(v => { draftPass = v; });
    });

  new obsidian.Setting(container)
    .setName("变更后自动增量同步")
    .addToggle(tg => tg.setValue(draftAuto).onChange(v => { draftAuto = v; }))
    .addButton(btn => btn.setCta().setButtonText("保存并测试连接").onClick(async () => {
      const res = await sync.saveAndTestConfig({
        serverUrl: draftUrl,
        remoteFolder: draftFolder,
        username: draftUser,
        appPassword: draftPass,
        autoSync: draftAuto,
      });
      new obsidian.Notice(res.message);
      plugin.settingTab?.display();
    }));
}
