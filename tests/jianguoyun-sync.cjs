"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "jianguoyun-sync.js"), "utf8");

const sandbox = {
  console,
  Buffer,
  URL,
  Intl,
  Date,
  Math,
  JSON,
  Set,
  Map,
  Array,
  Object,
  String,
  Number,
  Boolean,
  setTimeout,
  clearTimeout,
  require,
  process,
  obsidian: {
    Notice: function () {},
    Setting: function () {},
  },
};
vm.createContext(sandbox);
vm.runInContext(
  `${src}\nthis.__exports = { lrpJgyNormalizeBaseUrl, lrpJgyComputeDiffOps, lrpJgyApplyOpsToSnapshot, LrpJianguoyunSync };`,
  sandbox,
);

const { lrpJgyNormalizeBaseUrl, lrpJgyComputeDiffOps, lrpJgyApplyOpsToSnapshot, LrpJianguoyunSync } = sandbox.__exports;

// 1. URL normalization
assert.strictEqual(
  lrpJgyNormalizeBaseUrl("https://dav.jianguoyun.com/dav", "/lrp_planner_sync/"),
  "https://dav.jianguoyun.com/dav/lrp_planner_sync/",
);

// 2. Field-level diff for task, subtask & event
const base = {
  tasks: [
    {
      id: "t1",
      title: "旧标题",
      completed: false,
      dueDate: "2026-12-08",
      subtasks: [{ id: "s1", title: "子项一", completed: false }],
    },
  ],
  events: [{ id: "e1", title: "自习", start: "2026-12-08T08:00" }],
  categories: [],
};
const local = {
  tasks: [
    {
      id: "t1",
      title: "新标题",
      completed: false,
      dueDate: "2026-12-08",
      subtasks: [{ id: "s1", title: "子项一", completed: true }],
    },
  ],
  events: [{ id: "e1", title: "自习", start: "2026-12-08T08:00" }],
  categories: [{ id: "c1", title: "学习", color: "#007AFF" }],
};

const ops = lrpJgyComputeDiffOps(base, local, 1000);
assert.strictEqual(ops.length, 3);
assert.strictEqual(JSON.stringify(ops.find(o => o.entityType === "task").changedFields), JSON.stringify({ title: "新标题" }));
assert.strictEqual(JSON.stringify(ops.find(o => o.entityType === "subtask").changedFields), JSON.stringify({ completed: true }));
assert.strictEqual(ops.find(o => o.entityType === "category").entityId, "c1");

// 3. Apply remote Android op onto simulated Obsidian TaskStore without losing unknown fields
(async () => {
  const projectFile = [
    {
      id: "t1",
      title: "旧标题",
      completed: false,
      dueDate: "2026-12-08",
      customPluginMeta: { keepMe: 42 },
      subtasks: [{ id: "s1", title: "子项一", completed: false, reviewScore: { score: 95 } }],
    },
  ];
  let written = null;
  let refreshed = false;
  const fakePlugin = {
    manifest: { id: "lrp-program" },
    settings: { projects: [{ id: "p1", name: "结构化学", color: "#4770C1" }] },
    app: { vault: { configDir: ".obsidian", adapter: { exists: async () => false, write: async () => {} } } },
    taskStore: {
      activeProjectId: "p1",
      tasksByProject: { p1: projectFile },
      tasks: projectFile,
      getAllForProject: id => (id === "p1" ? projectFile : []),
      readProjectFile: async () => JSON.parse(JSON.stringify(projectFile)),
      writeProjectFile: async (_id, data) => { written = data; },
      rebuildIndex: () => {},
      refresh: () => { refreshed = true; },
    },
  };

  const sync = new LrpJianguoyunSync(fakePlugin);
  const okSub = await sync.applyRemoteOpToObsidian({
    entityType: "subtask",
    entityId: "t1",
    subtaskId: "s1",
    kind: "upsert",
    changedFields: { completed: true },
  });
  assert.strictEqual(okSub, true);
  assert.strictEqual(refreshed, true);
  assert.strictEqual(written[0].subtasks[0].completed, true);
  assert.strictEqual(written[0].subtasks[0].reviewScore.score, 95);
  assert.strictEqual(JSON.stringify(written[0].customPluginMeta), JSON.stringify({ keepMe: 42 }));

  // Mobile event stays in sidecar, never alters projectFile
  sync.runMacCalendarBridge = async () => ({ok: true, appleEventId: "eventkit-test"});
  const okEv = await sync.applyRemoteOpToObsidian({
    entityType: "event",
    entityId: "ev-mobile-1",
    kind: "upsert",
    changedFields: { title: "手机补录", start: "2026-12-09T09:00", end: "2026-12-09T10:00" },
    fullSnapshotJson: JSON.stringify({ id: "ev-mobile-1", title: "手机补录", start: "2026-12-09T09:00", end: "2026-12-09T10:00" }),
  });
  assert.strictEqual(okEv, true);
  assert.strictEqual(sync.mobileSidecar.events.length, 1);
  assert.strictEqual(sync.mobileSidecar.events[0].title, "手机补录");

  assert.strictEqual(sync.mobileSidecar.events[0].appleEventId, "eventkit-test");
  const linked = { id: "phone", appleEventId: "apple", appleCalendarId: "cal" };
  const linkedNoCal = { id: "phone-no-cal", appleEventId: "apple-missing-cal" };
  const moved = { ...linked, id: "moved", appleEventId: "outside-window" };
  const hidden = { ...linked, id: "hidden", appleCalendarId: "unavailable" };
  sync.mobileSidecar.events = [linked, linkedNoCal, moved, hidden];
  sync.runMacCalendarBridge = async req => {
    assert.ok(req.linkedEventIds.includes("apple"));
    assert.ok(req.linkedEventIds.includes("apple-missing-cal"));
    return {
      ok: true,
      categories: [{ appleCalendarId: "cal" }],
      events: [],
      missingLinkedEventIds: ["apple", "apple-missing-cal"],
    };
  };
  await sync.refreshAppleCalendarIntoSidecar();
  const diff = lrpJgyComputeDiffOps({ events: [linked, linkedNoCal, moved, hidden] }, sync.mobileSidecar);
  assert.deepStrictEqual(
    Array.from(diff.filter(o => o.entityType === "event"), o => [o.entityId, o.kind]),
    [["phone", "delete"], ["phone-no-cal", "delete"]],
  );

  // 4. Echo-loop elimination & timestamp equivalence
  const baseSnap = {
    tasks: [{ id: "t1", title: "任务", completed: false, subtasks: [] }],
    events: [{ id: "e1", title: "会议", start: "2026-12-09T10:00:00+08:00", end: "2026-12-09T11:00:00+08:00" }],
    categories: [],
  };
  const remoteOps = [
    { entityType: "event", entityId: "e2", kind: "upsert", fullSnapshotJson: JSON.stringify({ id: "e2", title: "新日程", start: "2026-12-09T12:00+08:00", end: "2026-12-09T13:00+08:00" }) },
    { entityType: "event", entityId: "e1", kind: "delete" },
  ];
  const effectiveBase = lrpJgyApplyOpsToSnapshot(baseSnap, remoteOps);
  const currentAfterMerge = {
    tasks: [{ id: "t1", title: "任务", completed: false, subtasks: [] }],
    events: [{ id: "e2", title: "新日程", start: "2026-12-09T12:00:00+08:00", end: "2026-12-09T13:00:00+08:00", appleEventId: "ek-2", appleCalendarId: "cal" }],
    categories: [],
  };
  const echoOps = lrpJgyComputeDiffOps(effectiveBase, currentAfterMerge);
  assert.strictEqual(echoOps.length, 0);

  console.log("PASS jianguoyun-sync.cjs");
})().catch(err => {
  console.error(err);
  process.exit(1);
});
