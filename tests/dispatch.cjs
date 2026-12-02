const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");

(async () => {
    const source = await fs.readFile(path.join(__dirname,"../main.js"),"utf8");
    const context = {
        console, module:{exports:{}}, crypto:require("node:crypto").webcrypto,
        require:name=>name==="obsidian" ? new Proxy({}, {get:()=>class {}}) : require(name),
    };
    vm.runInNewContext(source + `
        this.api={LrpDispatchStore,splitLrpCalendarCode,getLrpCalendarLabel,getLrpAppleReminderRows,
            getLrpAppleRowFingerprint,LrpAppleRemindersSync,lrpValidDispatchDate,getLrpDispatchDates,toDateStr,getLrpDispatchPrompt};
    `,context);
    const api = context.api;
    const vault = await fs.mkdtemp(path.join(os.tmpdir(),"lrp-dispatch-test-"));
    try {
        const plugin = {
            app:{vault:{adapter:{getBasePath:()=>vault}}},
            manifest:{id:"long-range-planner"},
            settings:{projects:[]},
        };
        const store = plugin.lrpDispatch = new api.LrpDispatchStore(plugin);
        const readDisk = async kind => JSON.parse(await fs.readFile(store.file(kind),"utf8"));
        const writeDisk = async (kind,rows) => fs.writeFile(store.file(kind),JSON.stringify(rows));
        assert.ok(store.file("ai").endsWith("/long-range-planner/ai-tasks.json"));
        await store.refresh();
        assert.equal(store.rows.quick.length,0);
        await Promise.all([store.add("quick","还书"),store.add("quick","预约体检"),
            store.add("ai","测试周历",{assignee:"antigravity"})]);
        assert.equal((await readDisk("quick")).length,2);
        const originalBook = store.rows.quick[0];
        const subtasks = [{id:"borrow",title:"找到借阅证",completed:false}];
        await store.patch("quick",originalBook,{subtasks,description:"去图书馆",ideas:"周五顺路"});
        const book = store.rows.quick[0];
        await store.promote(book,"codex");
        assert.equal(store.rows.quick.length,1);
        const promoted = store.rows.ai.find(row=>row.id===book.id);
        assert.equal(promoted.assignee,"codex");
        assert.deepEqual(JSON.parse(JSON.stringify(promoted.subtasks)),subtasks);
        assert.equal(promoted.description,"去图书馆");
        assert.equal(promoted.ideas,"周五顺路");
        await store.patch("ai",promoted,{subtasks:[{...subtasks[0],completed:true}]});
        await assert.rejects(store.patch("ai",promoted,{subtasks:[]}),/外部更新/);
        const ai = store.rows.ai[0];
        for (const key of ["id","title","prompt","targetPath","assignee","scheduledDate","effort","status","resultSummary","createdAt","updatedAt"]) assert.ok(key in ai);
        console.log("PASS: separate formatted files, serialized adds, stable ID on reassignment");
        let disk = await readDisk("ai");
        disk[0].resultSummary = "外部已写回";
        disk[0].status = "review";
        await writeDisk("ai",disk);
        await store.patch("ai",ai,{scheduledDate:"2026-12-04"});
        assert.equal(store.rows.ai[0].resultSummary,"外部已写回");
        assert.equal(store.rows.ai[0].status,"review");
        await assert.rejects(store.patch("ai",ai,{resultSummary:"覆盖"}),/外部更新/);
        await fs.mkdir(path.join(store.directory,".dispatch-write.lock"));
        await assert.rejects(store.patch("ai",ai,{title:"被锁定"}),/正在保存/);
        await fs.rmdir(path.join(store.directory,".dispatch-write.lock"));
        await fs.writeFile(store.file("ai"),"{");
        await store.refresh();
        assert.equal(store.rows.ai.length,2);
        assert.ok(store.errors.ai);
        await assert.rejects(store.patch("ai",ai,{scheduledDate:null}));
        assert.equal(await fs.readFile(store.file("ai"),"utf8"),"{");
        await writeDisk("ai",disk);
        await store.refresh();
        assert.equal(store.errors.ai,undefined);
        console.log("PASS: external status and result survive replan, same-field conflicts and broken JSON preserve disk");
        const checkup = store.rows.quick[0];
        await store.patch("quick",checkup,{scheduledDate:"2026-12-05",reminderTime:"16:30"});
        const state = {links:{}};
        let [row] = api.getLrpAppleReminderRows(plugin,state);
        assert.equal(row.quickId,checkup.id);
        assert.equal(row.date,"2026-12-05");
        assert.equal(row.time,"16:30");
        assert.deepEqual(JSON.parse(row.key),["quick-todo",checkup.id]);
        const sync = new api.LrpAppleRemindersSync(plugin);
        sync.state = state;
        const updateCompletion = (entry,completed) => sync.applyRemoteUpdate(entry,
            {completed,title:entry.title,date:entry.date,time:entry.time});
        await updateCompletion(row,true);
        assert.equal((await readDisk("quick"))[0].completed,true);
        assert.equal(api.getLrpAppleReminderRows(plugin,state).length,0);
        state.links[row.key] = {completed:true,reminderId:"example"};
        [row] = api.getLrpAppleReminderRows(plugin,state);
        assert.equal(row.completed,true);
        await updateCompletion(row,false);
        assert.equal((await readDisk("quick"))[0].completed,false);
        const [stale] = api.getLrpAppleReminderRows(plugin,state);
        await store.patch("quick",store.rows.quick[0],{reminderTime:"18:30"});
        await assert.rejects(updateCompletion(stale,true),/变化/);
        console.log("PASS: timed quick to-do exports, completion and reversal round-trip, stale response rejected");
        assert.equal(api.splitLrpCalendarCode("L06 函数").category,"lesson");
        assert.equal(api.splitLrpCalendarCode("RL16：复习").category,"review");
        assert.equal(api.splitLrpCalendarCode("R1").category,"review");
        assert.equal(api.splitLrpCalendarCode("2A考验").category,"exam");
        assert.equal(api.splitLrpCalendarCode("E1 — 考验").title,"考验");
        assert.equal(api.splitLrpCalendarCode("R1detail").code,"");
        const label = api.getLrpCalendarLabel({taskStore:{getAllForProject:()=>[{id:"p",title:"L07 模块"}]}},
            {projectId:"course",task:{title:"完成练习",_lrpOwnerId:"p"}});
        assert.equal(label.code,"L07");
        assert.equal(label.title,"完成练习");
        assert.equal(api.lrpValidDispatchDate("2026-02-30"),false);
        console.log("PASS: code classifications, inherited badge, title preservation and date validation");
        const days=api.getLrpDispatchDates(new Date(2027,0,1,12));
        assert.deepEqual(Array.from(days,api.toDateStr),["2026-12-31","2027-01-01","2027-01-02","2027-01-03","2027-01-04"]);
        assert.equal(api.getLrpDispatchPrompt({prompt:"需求",description:"说明",ideas:"想法"}),"需求\n\n说明\n\n想法");
        const pending = store.rows.ai.find(task=>task.id===book.id);
        const queued = store.rows.ai.find(task=>task.id===ai.id);
        await store.patch("ai",queued,{scheduledDate:"2026-12-04"});
        await assert.rejects(store.remove("ai",queued),/任务已变化/);
        await store.remove("ai",pending);
        assert.ok(!(await readDisk("ai")).some(task=>task.id===book.id));
        const scheduledAi = store.rows.ai.find(task=>task.id===ai.id);
        assert.equal(scheduledAi.scheduledDate,"2026-12-04");
        await store.remove("ai",scheduledAi);
        await store.remove("ai",scheduledAi);
        const scheduledQuick = store.rows.quick[0];
        await store.add("quick","保留其他待办");
        await store.remove("quick",scheduledQuick);
        assert.equal((await readDisk("ai")).length,0);
        assert.deepEqual((await readDisk("quick")).map(task=>task.title),["保留其他待办"]);
        console.log("PASS: pending and scheduled deletes use stable IDs, reject stale confirmations and preserve other tasks");
    } finally {
        await fs.rm(vault,{recursive:true,force:true});
    }
})().catch(error=>{console.error(error);process.exitCode=1;});
