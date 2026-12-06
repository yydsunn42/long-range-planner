// The dispatch store is independent of TaskStore and project calculations.
const VIEW_TYPE_DISPATCH = "lrp-program-dispatch-view";
const LRP_ASSIGNEES = {unassigned:"总任务池", codex:"Codex", antigravity:"Antigravity"};
const LRP_AI_STATES = {queued:["○","排队中"], running:["◐","执行中"], review:["◉","待验收"], done:["✓","已完成"]};
const LRP_EFFORT = {low:"轻", medium:"中", high:"重"};

function lrpValidDispatchDate(date) {
    return typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        toDateStr(new Date(date + "T12:00:00")) === date;
}

function lrpValidDispatchTime(time) {
    return typeof time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
}

class LrpDispatchStore {
    constructor(plugin) {
        this.plugin = plugin;
        this.fs = require("fs/promises");
        this.path = require("path");
        this.directory = this.path.join(plugin.app.vault.adapter.getBasePath(), plugin.manifest.id);
        this.listeners = new Set();
        this.rows = {quick:[], ai:[]};
        this.errors = {};
        this.tail = Promise.resolve();
    }
    file(kind) {
        return this.path.join(this.directory, kind === "ai" ? "ai-tasks.json" : "quick-todos.json");
    }
    subscribe(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }
    publish() {
        for (const listener of this.listeners) {
            try { listener(); }
            catch (error) { console.error("无法刷新任务调度界面", error); }
        }
    }
    enqueue(operation) {
        const pending = this.tail.then(operation);
        this.tail = pending.catch(() => {});
        return pending;
    }
    async read(kind) {
        let raw;
        try { raw = await this.fs.readFile(this.file(kind), "utf8"); }
        catch (error) {
            if (error.code === "ENOENT") return {raw:null, rows:[]};
            throw error;
        }
        const rows = JSON.parse(raw);
        if (!Array.isArray(rows) || new Set(rows.map(row => row?.id)).size !== rows.length ||
            rows.some(row => !row || typeof row.id !== "string" || typeof row.title !== "string" || !row.id.trim() || !row.title.trim())) {
            throw new Error("文件须为具有唯一任务 ID 的 JSON 数组");
        }
        if (rows.some(row => row.scheduledDate != null && !lrpValidDispatchDate(row.scheduledDate))) {
            throw new Error("计划日期须为有效的 YYYY-MM-DD 或 null");
        }
        if (kind === "ai" && rows.some(row => !Object.hasOwn(LRP_ASSIGNEES,row.assignee) ||
            !Object.hasOwn(LRP_AI_STATES,row.status) || !Object.hasOwn(LRP_EFFORT,row.effort))) {
            throw new Error("AI 任务的指派、状态或预估消耗无效");
        }
        return {raw, rows};
    }
    async reload() {
        let changed = false;
        for (const kind of ["quick", "ai"]) {
            try {
                const {rows} = await this.read(kind);
                changed ||= Boolean(this.errors[kind]) || JSON.stringify(this.rows[kind]) !== JSON.stringify(rows);
                this.rows[kind] = rows;
                delete this.errors[kind];
            } catch (error) {
                const message = this.path.basename(this.file(kind)) + " 无法读取：" + error.message;
                changed ||= this.errors[kind] !== message;
                this.errors[kind] = message;
            }
        }
        if (changed) this.publish();
    }
    refresh() {
        return this.enqueue(() => this.reload());
    }
    async write(kind, previous, rows) {
        const file = this.file(kind);
        const temporary = file + "." + crypto.randomUUID() + ".tmp";
        try {
            await this.fs.writeFile(temporary, JSON.stringify(rows, null, 2) + "\n", {mode:0o600, flag:"wx"});
            if ((await this.read(kind)).raw !== previous) throw new Error("文件刚被修改，请刷新后重试");
            await this.fs.rename(temporary, file);
        } finally {
            await this.fs.unlink(temporary).catch(error => {
                if (error.code !== "ENOENT") console.warn("任务临时文件清理失败", error);
            });
        }
    }
    transaction(operation) {
        return this.enqueue(async () => {
            await this.fs.mkdir(this.directory, {recursive:true});
            const lock = this.path.join(this.directory, ".dispatch-write.lock");
            try { await this.fs.mkdir(lock); }
            catch (error) {
                if (error.code === "EEXIST") throw new Error("另一个工具正在保存，请稍后重试");
                throw error;
            }
            try {
                await operation();
            } finally {
                await this.fs.rmdir(lock);
                await this.reload();
                this.plugin.lrpAppleSync?.schedule();
            }
        });
    }
    add(kind, title, options = {}) {
        const now = new Date().toISOString();
        const row = {id:crypto.randomUUID(), title, createdAt:now, updatedAt:now};
        if (kind === "ai") Object.assign(row, {prompt:"", targetPath:"", assignee:"unassigned",
            scheduledDate:null, effort:"medium", status:"queued", resultSummary:""});
        else Object.assign(row, {scheduledDate:null, reminderTime:null, completed:false});
        Object.assign(row, options);
        return this.transaction(async () => {
            const snapshot = await this.read(kind);
            await this.write(kind, snapshot.raw, [...snapshot.rows, row]);
        });
    }
    patch(kind, baseline, changes, guard = []) {
        return this.transaction(async () => {
            const snapshot = await this.read(kind);
            const current = snapshot.rows.find(row => row.id === baseline.id);
            if (!current) throw new Error("这条任务已被移除");
            for (const key of new Set([...Object.keys(changes), ...guard])) {
                const latest = JSON.stringify(current[key]);
                if (latest !== JSON.stringify(baseline[key]) && (guard.includes(key) || latest !== JSON.stringify(changes[key]))) {
                    throw new Error("这条任务已有外部更新，请关闭详情后重新打开");
                }
            }
            const updated = {...current, ...changes, updatedAt:new Date().toISOString()};
            await this.write(kind, snapshot.raw, snapshot.rows.map(row => row.id === current.id ? updated : row));
        });
    }
    remove(kind, baseline) {
        return this.transaction(async () => {
            const snapshot = await this.read(kind);
            const current = snapshot.rows.find(row=>row.id===baseline.id);
            if (!current) return;
            if (JSON.stringify(current)!==JSON.stringify(baseline)) {
                throw new Error("任务已变化，请重新确认后再删除");
            }
            await this.write(kind,snapshot.raw,snapshot.rows.filter(row=>row.id!==baseline.id));
        });
    }
    promote(baseline, assignee, details = {}) {
        return this.transaction(async () => {
            const [quick, ai] = await Promise.all([this.read("quick"), this.read("ai")]);
            const current = quick.rows.find(row => row.id === baseline.id);
            if (!current || JSON.stringify(current) !== JSON.stringify(baseline)) {
                throw new Error("待办已有更新，请刷新后重试");
            }
            if (current.scheduledDate) throw new Error("请先取消排期，再分派给 AI");
            if (ai.rows.some(row => row.id === current.id)) throw new Error("任务已在 AI 池中，请刷新后检查");
            const {id,title,createdAt,completed,description,ideas,subtasks} = current;
            const candidate = {id,title,createdAt,updatedAt:new Date().toISOString(),prompt:"",targetPath:"",
                assignee,scheduledDate:null,effort:"medium",status:completed ? "done" : "queued",resultSummary:"",
                description,ideas,subtasks,...details};
            await this.write("ai", ai.raw, [...ai.rows, candidate]);
            try {
                await this.write("quick", quick.raw, quick.rows.filter(row => row.id !== id));
            } catch (error) {
                const latest = await this.read("ai");
                const staged = latest.rows.find(row => row.id === id);
                if (staged && JSON.stringify(staged) === JSON.stringify(candidate)) {
                    await this.write("ai", latest.raw, latest.rows.filter(row => row.id !== id));
                }
                throw error;
            }
        });
    }
}

function lrpDispatchButton(parent, text, title, action, cls = "") {
    const attrs = {type:"button"};
    if (title && !cls.includes("lrp-dispatch-title")) attrs.title = title;
    const button = parent.createEl("button", {text, cls, attr: attrs});
    button.onclick = action;
    return button;
}

function confirmLrpDispatchRemoval(plugin, kind, row, onRemoved) {
    const modal = new obsidian.Modal(plugin.app);
    applyLrpModalExperience(modal, "small");
    modal.modalEl.addClass("lrp-dispatch-delete-modal");
    modal.setTitle("删除任务");
    modal.contentEl.createEl("p", {text:row.title, cls:"lrp-dispatch-delete-name"});
    const error = modal.contentEl.createDiv({cls:"lrp-dispatch-delete-error",attr:{role:"alert"}});
    const actions = modal.contentEl.createDiv("lrp-dispatch-delete-actions");
    const cancel = lrpDispatchButton(actions,"取消","取消删除",()=>modal.close());
    const confirm = lrpDispatchButton(actions,"删除","确认删除 " + row.title,async ()=>{
        confirm.disabled = true;
        error.textContent = "";
        try {
            await plugin.lrpDispatch.remove(kind,row);
            onRemoved?.();
            modal.close();
        } catch (cause) {
            error.textContent = cause.message;
            confirm.disabled = false;
        }
    },"mod-warning");
    modal.open();
    cancel.focus({preventScroll:true});
}

function lrpDispatchInput(parent, placeholder, save, focus = false) {
    const form = parent.createEl("form", {cls:"lrp-dispatch-input"});
    const input = form.createEl("input", {attr:{type:"text",placeholder,"aria-label":placeholder,required:""}});
    form.onsubmit = async event => {
        event.preventDefault();
        const title = input.value.trim();
        if (!title || input.readOnly) return;
        input.readOnly = true;
        try { await save(title); input.value = ""; }
        catch (error) { new obsidian.Notice(error.message); }
        finally { input.readOnly = false; }
    };
    if (focus) input.focus();
    return input;
}

function renderLrpDispatchItem(parent, plugin, kind, row, dragView, openDetail, inlineExpand = null) {
    const done = kind === "ai" ? row.status === "done" : row.completed;
    const host = inlineExpand ? parent.createDiv("lrp-dispatch-item-wrap") : parent;
    const assigneeCls = kind === "ai" ? (" is-assignee-" + (row.assignee || "unassigned")) : "";
    const line = host.createDiv("lrp-dispatch-item" + (kind==="ai" ? " is-ai" : "") + assigneeCls + (done ? " is-done" : "") +
        (row.status === "review" ? " is-review" : ""));
    if (dragView) {
        line.draggable = true;
        line.ondragstart = event => {
            dragView.dragged = {kind,row,line};
            dragView.containerEl.addClass("is-dispatch-dragging");
            line.addClass("is-drag-source");
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", row.title);
        };
        line.ondragend = () => {
            dragView.finishDrag();
            if (dragView.renderAfterDrag) dragView.render();
        };
    }
    if (kind === "quick") {
        const check = line.createEl("input", {cls:"lrp-quick-check lrp-task-check",attr:{type:"checkbox","aria-label":"完成 " + row.title}});
        check.checked = Boolean(done);
        check.onchange = async () => {
            try { await plugin.lrpDispatch.patch("quick", row, {completed:check.checked}); }
            catch (error) { check.checked = Boolean(done); new obsidian.Notice(error.message); }
        };
    } else {
        const [icon,label] = Object.hasOwn(LRP_AI_STATES,row.status) ? LRP_AI_STATES[row.status] : LRP_AI_STATES.queued;
        line.createSpan({text:done ? "" : icon,cls:"lrp-dispatch-state" + (done ? " lrp-check-mark" : ""),attr:{title:label,"aria-label":label}});
        const code = {codex:"C",antigravity:"A"}[row.assignee] || "AI";
        line.createSpan({text:code,cls:"lrp-assignee is-" + (code==="AI" ? "unassigned" : row.assignee),attr:{title:code==="AI" ? "未分配 AI 任务" : LRP_ASSIGNEES[row.assignee]}});
    }
    lrpDispatchButton(line,row.title,row.title,()=>openDetail ? openDetail(line) : openLrpDispatchPopover(plugin,kind,row,line),"lrp-dispatch-title");
    if (kind === "quick" && row.reminderTime && row.scheduledDate) line.createEl("time",{text:row.reminderTime});
    if (inlineExpand) {
        const metaRight = line.createDiv("lrp-dispatch-item-meta");
        if (kind === "ai") {
            const effortOrder = ["low", "medium", "high"];
            const effKey = LRP_EFFORT[row.effort] ? row.effort : "medium";
            lrpDispatchButton(metaRight, LRP_EFFORT[effKey], "点击切换预估消耗", async (e) => {
                e.stopPropagation();
                const next = effortOrder[(effortOrder.indexOf(effKey) + 1) % effortOrder.length];
                try { await plugin.lrpDispatch.patch("ai", row, {effort: next}); }
                catch (err) { new obsidian.Notice(err.message); }
            }, "lrp-inline-pill is-effort-" + effKey);
            const stateOrder = ["queued", "running", "review", "done"];
            const stKey = Object.hasOwn(LRP_AI_STATES, row.status) ? row.status : "queued";
            lrpDispatchButton(metaRight, LRP_AI_STATES[stKey][1], "点击切换执行状态", async (e) => {
                e.stopPropagation();
                const next = stateOrder[(stateOrder.indexOf(stKey) + 1) % stateOrder.length];
                try { await plugin.lrpDispatch.patch("ai", row, {status: next}); }
                catch (err) { new obsidian.Notice(err.message); }
            }, "lrp-inline-pill is-state-" + stKey);
        }
        const subtasks = Array.isArray(row.subtasks) ? row.subtasks : [];
        const subDone = subtasks.filter(s => s.completed).length;
        const expanded = inlineExpand.set.has(inlineExpand.key);
        const toggleLabel = subtasks.length ? `${subDone}/${subtasks.length} ${expanded ? "▾" : "▸"}` : (expanded ? "▾" : "▸");
        const toggle = lrpDispatchButton(metaRight, toggleLabel, expanded ? "收起子任务" : "展开子任务", (event) => {
            event.stopPropagation();
            if (inlineExpand.set.has(inlineExpand.key)) inlineExpand.set.delete(inlineExpand.key);
            else inlineExpand.set.add(inlineExpand.key);
            inlineExpand.rerender();
        }, "lrp-inline-subtask-toggle" + (subtasks.length ? " has-subtasks" : "") + (expanded ? " is-expanded" : ""));
        toggle.setAttribute("aria-expanded", String(expanded));
        if (expanded) {
            const box = host.createDiv("lrp-inline-subtasks");
            const subGrid = box.createDiv("lrp-inline-subtasks-grid");
            for (const sub of subtasks) {
                const subRow = subGrid.createDiv("lrp-inline-subtask-row" + (sub.completed ? " is-done" : ""));
                const subCheck = subRow.createEl("input", {cls:"lrp-task-check", attr:{type:"checkbox","aria-label":"完成子任务 " + sub.title}});
                subCheck.checked = Boolean(sub.completed);
                subCheck.onchange = async () => {
                    const next = subtasks.map(item => item.id === sub.id ? {...item, completed: subCheck.checked} : item);
                    try { await plugin.lrpDispatch.patch(kind, row, {subtasks: next}); }
                    catch (error) { subCheck.checked = Boolean(sub.completed); new obsidian.Notice(error.message); }
                };
                subRow.createSpan({text: sub.title, cls:"lrp-inline-subtask-title"});
            }
            lrpDispatchInput(box, "+ 添加子任务，按回车", async (title) => {
                const next = [...subtasks, {id: crypto.randomUUID(), title, completed: false}];
                await plugin.lrpDispatch.patch(kind, row, {subtasks: next});
            });
        }
    }
    const removeButton = lrpDispatchButton(line,"","删除 " + row.title,event=>{
        event.stopPropagation();
        confirmLrpDispatchRemoval(plugin,kind,row,()=>inlineExpand?.set.delete(inlineExpand.key));
    },"lrp-dispatch-remove");
    obsidian.setIcon(removeButton,"trash-2");
    removeButton.draggable = false;
    return line;
}

function getLrpDispatchPrompt(row) {
    const parts = ["prompt","description","ideas"].map(key=>String(row[key] || "").trim()).filter(Boolean);
    return [...new Set(parts)].join("\n\n");
}

function renderLrpDispatchSubtasks(parent,row,changed) {
    const tasks = (row.subtasks || []).map(task=>({...task}));
    const section = parent.createDiv("lrp-dispatch-subtasks");
    const head = section.createDiv("lrp-subtask-heading");
    head.createEl("strong",{text:"子任务"});
    const count = head.createSpan({cls:"lrp-subtask-count"});
    const list = section.createDiv("lrp-dispatch-subtask-list");
    const barRow = section.createDiv("lrp-subtask-progress-row");
    const barTrack = barRow.createDiv("lrp-subtask-progress-track");
    const barFill = barTrack.createDiv("lrp-subtask-progress-fill");
    const barPct = barRow.createSpan({cls:"lrp-subtask-progress-pct",text:"0%"});
    const collect = () => tasks.filter(task=>task.title.trim()).map(task=>({...task,title:task.title.trim()}));
    const update = () => {
        const rows = collect();
        const done = rows.filter(task=>task.completed).length;
        const pct = rows.length ? Math.round((100 * done) / rows.length) : 0;
        count.textContent = done + "/" + rows.length;
        barFill.style.width = pct + "%";
        barPct.textContent = pct + "%";
        barRow.hidden = rows.length === 0;
    };
    const add = () => {
        const task = {id:crypto.randomUUID(),title:"",completed:false};
        tasks.push(task);
        renderTask(task).focus();
    };
    const renderTask = task => {
        const line = list.createDiv("lrp-dispatch-subtask" + (task.completed ? " is-done" : ""));
        const check = line.createEl("input",{cls:"lrp-task-check",attr:{type:"checkbox","aria-label":"标记子任务完成"}});
        check.checked = Boolean(task.completed);
        check.onchange = () => {
            task.completed = check.checked;
            line.classList.toggle("is-done",check.checked);
            update();
            changed();
        };
        const name = line.createEl("input",{attr:{type:"text","aria-label":"子任务名称",placeholder:"子任务名称"}});
        name.value = task.title;
        name.oninput = () => {task.title=name.value;update();changed();};
        name.onblur = () => changed(true);
        name.onkeydown = event => {
            if (event.key!=="Enter" || event.isComposing) return;
            event.preventDefault();
            if (task.title.trim()) add();
        };
        lrpDispatchButton(line,"×","移除这条子任务",()=>{
            tasks.splice(tasks.indexOf(task),1);
            line.remove();
            update();
            changed();
        });
        return name;
    };
    tasks.forEach(renderTask);
    update();
    lrpDispatchButton(head,"+","添加子任务",add,"lrp-card-subtask-add");
    return collect;
}

function renderLrpDispatchDetail(parent,plugin,kind,row,onDone,saveProject) {
    const ai = kind==="ai";
    const project = kind==="project";
    const card = parent.createDiv("lrp-dispatch-detail lrp-task-editor");
    const titleRow = card.createDiv("lrp-editor-title-row");
    const title = titleRow.createEl("input",{cls:"lrp-task-editor-title",attr:{type:"text","aria-label":"任务名称"}});
    title.value = row.title;
    const properties = card.createDiv("lrp-editor-properties");
    const values = {...row,prompt:getLrpDispatchPrompt(row)};
    const initial = {...values,subtasks:row.subtasks || []};
    let baseline = {...row};
    let timer, queued = Promise.resolve(true);
    const glyphs = {calendar:"calendar-days",time:"clock",assignee:"bot",effort:"zap",status:"circle-dot"};
    const property = (key,label,icon,type,options,display,host = properties) => {
        const details = host.createEl("details",{cls:"lrp-prop"});
        const toggle = details.createEl("summary",{attr:{"aria-label":label}});
        const image = toggle.createSpan({cls:"lrp-prop-icon"});
        obsidian.setIcon(image,glyphs[icon]);
        const value = toggle.createSpan();
        const popup = details.createDiv("lrp-prop-picker");
        const control = popup.createEl(options ? "select" : "input",{attr:options ? {"aria-label":label} : {type,"aria-label":label}});
        for (const [id,text] of Object.entries(options || {})) control.createEl("option",{value:id,text});
        control.value = values[key] ?? "";
        const refresh = () => {
            value.textContent = display(values[key]) || label;
            details.dataset.propKey = key;
            details.dataset.propVal = String(values[key] ?? "");
            if (key==="assignee") card.dataset.assignee = values[key] || "unassigned";
        };
        refresh();
        const setValue = () => {
            values[key] = control.value || null;
            refresh();
            details.open = false;
            changed(true);
        };
        control.onchange = setValue;
        if (!options) lrpDispatchButton(popup,"清除","清除" + label,()=>{
            control.value="";
            setValue();
        });
        details.ontoggle = () => {
            if (!details.open) return;
            for (const sibling of card.querySelectorAll("details.lrp-prop[open]")) if (sibling!==details) sibling.open=false;
            control.focus({preventScroll:true});
        };
        return {details,control,refresh};
    };
    if (project) {
        property("scheduledDate","截止日期","calendar","date",null,date=>date?.slice(5).replace("-","/"),titleRow);
    } else if (!ai) {
        property("reminderTime","提醒时间","time","time",null,value=>value,titleRow);
    }
    if (ai) {
        const assignees = {...LRP_ASSIGNEES,unassigned:"未分配"};
        property("assignee","指派给","assignee",null,assignees,id=>assignees[id]);
        property("effort","预估消耗","effort",null,LRP_EFFORT,id=>LRP_EFFORT[id]);
        const states = Object.fromEntries(Object.entries(LRP_AI_STATES).map(([key,[,label]])=>[key,label]));
        property("status","状态","status",null,states,id=>states[id]);
        const path = card.createEl("input",{cls:"lrp-editor-path",attr:{type:"text",placeholder:"目标项目或路径","aria-label":"目标项目或路径"}});
        path.value = row.targetPath || "";
        path.oninput = () => {values.targetPath=path.value;changed();};
        path.onblur = () => changed(true);
    }
    const gather = project ? ()=>[] : renderLrpDispatchSubtasks(card,row,changed);
    const notes = card.createDiv("lrp-editor-notes");
    const noteHead = notes.createDiv("lrp-editor-note-head");
    const tabs = noteHead.createDiv("lrp-editor-note-tabs");
    const keys = ai ? [["prompt","需求与想法 / Prompt"],["resultSummary","交接摘要"]]
        : project ? [["description","说明"]] : [["description","说明"],["ideas","想法"]];
    let editingNote = false;
    const editNoteBtn = lrpDispatchButton(noteHead,"编辑","编辑说明",()=>{
        editingNote = !editingNote;
        showNote();
        if (editingNote) message.focus();
    },"lrp-note-edit-btn");
    const displayBox = notes.createDiv("lrp-note-display");
    displayBox.onclick = () => { editingNote = true; showNote(); message.focus(); };
    const message = notes.createEl("textarea",{cls:"lrp-editor-note",attr:{rows:"3"}});
    let active = keys[0][0];
    const buttons = new Map();
    for (const [key,label] of keys) {
        buttons.set(key,lrpDispatchButton(tabs,label,label,()=>{
            active=key;
            showNote();
        }));
    }
    function showNote() {
        for (const [key,button] of buttons) button.setAttribute("aria-pressed",String(active===key));
        const text = values[active] || "";
        message.value = text;
        message.setAttribute("aria-label",keys.find(([key])=>key===active)[1]);
        message.placeholder = active==="resultSummary" ? "记录执行结果…" : "写下要点…";
        displayBox.textContent = text || "无";
        displayBox.classList.toggle("is-empty", !text);
        displayBox.hidden = editingNote;
        message.hidden = !editingNote;
        editNoteBtn.textContent = editingNote ? "完成" : "编辑";
    }
    showNote();
    message.oninput = () => {values[active]=message.value;changed();};
    message.onblur = () => {
        editingNote = false;
        showNote();
        changed(true);
    };
    title.oninput = () => changed();
    title.onblur = () => {
        if (!title.value.trim()) title.value=baseline.title;
        changed(true);
    };
    title.onkeydown = event => {if (event.key==="Enter" && !event.isComposing) title.blur();};
    const foot = card.createDiv("lrp-editor-foot");
    const feedback = foot.createSpan({cls:"lrp-editor-feedback",attr:{role:"status"}});
    function changed(immediate = false) {
        clearTimeout(timer);
        if (immediate) void flush();
        else timer=setTimeout(()=>void flush(),450);
    }
    function flush() {
        clearTimeout(timer);
        const save = async () => {
            const draft = {...values,title:title.value.trim() || baseline.title,subtasks:gather()};
            const keys = ["title","scheduledDate",...(project ? ["description"] : ai ?
                ["subtasks","assignee","effort","status","targetPath","prompt","resultSummary"] : ["subtasks","reminderTime","description","ideas"])];
            const changes = {};
            for (const key of keys) {
                if (JSON.stringify(draft[key])!==JSON.stringify(initial[key])) changes[key]=draft[key];
            }
            if (!Object.keys(changes).length) return true;
            const merged = Object.hasOwn(changes,"prompt");
            if (merged) {
                if (baseline.description) changes.description="";
                if (baseline.ideas) changes.ideas="";
            }
            feedback.textContent="保存中…";
            try {
                if (project) await saveProject(baseline,changes);
                else await plugin.lrpDispatch.patch(kind,baseline,changes,merged ? ["description","ideas"] : []);
                baseline={...baseline,...changes};
                Object.assign(initial,changes);
                feedback.textContent="已保存";
                return true;
            } catch (error) {
                feedback.textContent=error.message;
                new obsidian.Notice(error.message);
                return false;
            }
        };
        queued=queued.then(save);
        return queued;
    }
    if (!ai && !project && !row.scheduledDate) {
        const dispatchers = foot.createDiv("lrp-editor-dispatchers");
        const buttons = [];
        for (const assignee of ["codex","antigravity"]) {
            const button = lrpDispatchButton(dispatchers,"分派给 " + LRP_ASSIGNEES[assignee],"分派给 " + LRP_ASSIGNEES[assignee],async ()=>{
                buttons.forEach(item=>{item.disabled=true;});
                try {
                    if (values.scheduledDate) throw new Error("请先清除计划日期");
                    if (!await flush()) return;
                    const current = plugin.lrpDispatch.rows.quick.find(item=>item.id===row.id);
                    if (!current) throw new Error("待办已不存在");
                    await plugin.lrpDispatch.promote(current,assignee);
                    onDone();
                } catch (error) {new obsidian.Notice(error.message);}
                finally {buttons.forEach(item=>{item.disabled=false;});}
            });
            buttons.push(button);
        }
    }
    return {element:card,flush};
}

function openLrpDispatchPopover(plugin, kind, row, anchor) {
    const doc = anchor?.ownerDocument || document;
    doc.querySelectorAll(".lrp-dispatch-popover").forEach(el => el.remove());
    if (!anchor?.getBoundingClientRect) {
        new LrpDispatchDetail(plugin, kind, row).open();
        return;
    }
    const pop = doc.body.createDiv("lrp-dispatch-popover");
    const head = pop.createDiv("lrp-dispatch-popover-head");
    head.createSpan({ text: kind === "ai" ? "AI 任务" : "轻待办", cls: "lrp-preview-project" });
    let editor = null;
    let closing = false;
    const close = async () => {
        if (closing) return;
        closing = true;
        try {
            if (await editor?.flush() !== false) {
                doc.removeEventListener("pointerdown", onOutside, true);
                doc.removeEventListener("keydown", onKey, true);
                pop.remove();
            }
        } finally { closing = false; }
    };
    const closeBtn = lrpDispatchButton(head, "×", "关闭", close, "lrp-preview-close");
    closeBtn.setAttribute("aria-label", "关闭");
    editor = renderLrpDispatchDetail(pop, plugin, kind, row, () => close());
    const win = doc.defaultView || window;
    const rect = anchor.getBoundingClientRect();
    const width = pop.getBoundingClientRect().width;
    const h = Math.min(pop.scrollHeight || 380, win.innerHeight - 36);
    const pos = typeof getLrpPreviewPosition === "function"
        ? getLrpPreviewPosition(rect, width, h, win.innerWidth, win.innerHeight)
        : { left: Math.min(rect.right + 12, win.innerWidth - width - 14), top: Math.max(14, Math.min(rect.top, win.innerHeight - h - 14)), width, maxHeight: win.innerHeight - 36 };
    pop.style.left = `${Math.round(pos.left)}px`;
    pop.style.top = `${Math.round(pos.top)}px`;
    pop.style.maxHeight = `${Math.round(pos.maxHeight)}px`;
    const onOutside = (e) => {
        if (!pop.contains(e.target) && !anchor.contains(e.target)) void close();
    };
    const onKey = (e) => { if (e.key === "Escape") void close(); };
    setTimeout(() => {
        doc.addEventListener("pointerdown", onOutside, true);
        doc.addEventListener("keydown", onKey, true);
    }, 0);
}

class LrpDispatchDetail extends obsidian.Modal {
    constructor(plugin,kind,row) {
        super(plugin.app);
        this.plugin = plugin;
        this.kind = kind;
        this.row = row;
    }
    onOpen() {
        this.setTitle(this.kind==="ai" ? "AI 任务" : "轻待办");
        applyLrpModalExperience(this,"medium");
        this.modalEl.addClass("lrp-task-editor-modal");
        this.editor=renderLrpDispatchDetail(this.contentEl,this.plugin,this.kind,this.row,()=>this.close());
    }
    async close() {
        if (this.closing) return;
        this.closing = true;
        try {
            if (await this.editor?.flush()!==false) super.close();
        } finally { this.closing=false; }
    }
}

function lrpShiftDate(date, days) {
    const shifted = new Date(date);
    shifted.setDate(shifted.getDate() + days);
    return shifted;
}

function getLrpDispatchDates(anchor, buffer = 0) {
    return Array.from({length:5 + buffer*2},(_,index)=>lrpShiftDate(anchor,index-1-buffer));
}

function lrpWeekCode(date) {
    return "W" + getLrpWeekInfo(date).week;
}

function lrpShortDate(date) {
    return (date.getMonth()+1) + "/" + date.getDate();
}

class LrpDispatchView extends obsidian.ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.plugin = plugin;
        this.anchor = new Date();
        this.hideDone = false;
    }
    getViewType() { return VIEW_TYPE_DISPATCH; }
    getDisplayText() { return "任务调度台"; }
    getIcon() { return "list-todo"; }
    async onOpen() {
        this.containerEl.empty();
        this.containerEl.addClass("lrp-dispatch-view");
        this.unsubscribe = this.plugin.lrpDispatch.subscribe(() => this.render());
        this.render();
        await this.plugin.lrpDispatch.refresh();
    }
    onClose() {
        clearTimeout(this.windowTimer);
        clearTimeout(this.wheelTimer);
        this.unsubscribe?.();
        this.finishDrag();
        this.containerEl.empty();
    }
    focusDate(date) {
        this.anchor = new Date(date + "T12:00:00");
        this.focusedDate = date;
        this.recenter = true;
        this.render();
    }
    highlight(target) {
        if (target===this.dropHighlight) return;
        this.dropHighlight?.removeClass("is-dispatch-drop");
        this.dropHighlight = target;
        target?.addClass("is-dispatch-drop");
    }
    finishDrag() {
        this.highlight(null);
        this.dragged?.line.removeClass("is-drag-source");
        this.dragged = null;
        this.containerEl.removeClass("is-dispatch-dragging");
    }
    dropTarget(element, accepts, move) {
        element.ondragover = event => {
            if (!this.dragged || !accepts(this.dragged)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            this.highlight(element);
        };
        element.ondragleave = event => {
            if (event.relatedTarget && !element.contains(event.relatedTarget) && this.dropHighlight===element) this.highlight(null);
        };
        element.ondrop = async event => {
            const entry = this.dragged;
            if (!entry || !accepts(entry)) return;
            event.preventDefault();
            this.finishDrag();
            element.addClass("is-dispatch-saving");
            try { await move(entry); }
            catch (error) { new obsidian.Notice(error.message); }
            finally {
                element.removeClass("is-dispatch-saving");
                if (this.renderAfterDrag) this.render();
            }
        };
    }
    render() {
        if (this.dragged) {
            this.renderAfterDrag = true;
            return;
        }
        this.renderAfterDrag = false;
        const area = this.containerEl;
        const draft = new Map(Array.from(area.querySelectorAll("[data-draft-key]"))
            .filter(input => !input.readOnly).map(input=>[input.dataset.draftKey, input.value]));
        const focusKey = area.contains(area.ownerDocument.activeElement) ? area.ownerDocument.activeElement?.dataset?.draftKey : null;
        const scrolls = Array.from(area.querySelectorAll(".lrp-dispatch-scroll"), node=>node.scrollLeft);
        const previousTop = area.querySelector(".lrp-dispatch-main")?.scrollTop || 0;
        const dayScrolls = new Map(Array.from(area.querySelectorAll(".lrp-dispatch-day-list"),
            node=>[node.dataset.date,node.scrollTop]));
        const store = this.plugin.lrpDispatch;
        const buffer = 21;
        const dates = getLrpDispatchDates(this.anchor,buffer);
        const today = getTodayDate$1();
        const currentWeek = formatLrpWeek(today);
        const reposition = this.recenter || !area.querySelector(".lrp-dispatch-days-scroll");
        this.recenter = false;
        area.empty();
        let daysScroll, week;
        const shift = offset => {
            const step = week.children[1].offsetLeft - week.children[0].offsetLeft;
            daysScroll.scrollBy({left:offset*step,behavior:"auto"});
        };
        renderPlannerHeader(area,this.plugin,{
            active:"dispatch",
            buildContext:context=>{
                const tools = context.createDiv("lrp-dispatch-top-tools");
                lrpDispatchButton(tools,"‹","前五天",()=>shift(-5),"lrp-dispatch-arrow");
                lrpDispatchButton(tools,"›","后五天",()=>shift(5),"lrp-dispatch-arrow");
                lrpDispatchButton(tools,"回到今天","回到今天",()=>{
                    this.anchor = new Date();
                    this.focusedDate = null;
                    this.recenter = true;
                    this.render();
                });
            },
            buildExtraActions:actions=>{
                const hide = actions.createEl("label",{cls:"lrp-dispatch-hide"});
                const check = hide.createEl("input",{attr:{type:"checkbox"}});
                check.checked = this.hideDone;
                hide.appendText("隐藏已完成");
                check.onchange = () => {this.hideDone=check.checked;this.render();};
                lrpDispatchButton(actions,"刷新","重新读取轻待办与 AI 任务文件",async ()=>{
                    await store.refresh();
                    if (!Object.keys(store.errors).length) new obsidian.Notice("已读取任务文件");
                });
            },
        });
        const main = area.createDiv("lrp-dispatch-main");
        for (const message of Object.values(store.errors)) main.createEl("p",{text:message,cls:"lrp-dispatch-error"});
        const visible = (row, kind) => !this.hideDone || !(kind === "quick" ? row.completed : row.status === "done");
        const renderInput = (parent, key, placeholder, save) => {
            const input = lrpDispatchInput(parent,placeholder,save);
            input.dataset.draftKey = key;
            input.value = draft.get(key) || "";
            if (key === focusKey) input.focus({preventScroll:true});
            return input;
        };
        daysScroll = main.createDiv({cls:"lrp-dispatch-scroll lrp-dispatch-days-scroll",
            attr:{tabindex:"0"}});
        week = daysScroll.createDiv("lrp-dispatch-week");
        daysScroll.addEventListener("wheel",event=>{
            if (event.ctrlKey) return;
            const multiplier = event.deltaMode===1 ? 16 : event.deltaMode===2 ? 120 : 1;
            const horizontalTrackpad = Math.abs(event.deltaX) > Math.abs(event.deltaY) && Math.abs(event.deltaX) > 0;
            const shiftWheel = event.shiftKey && Math.abs(event.deltaY) > 0;
            if (!horizontalTrackpad && !shiftWheel) return;
            event.preventDefault();
            const delta = horizontalTrackpad ? event.deltaX : event.deltaY;
            daysScroll.scrollLeft += delta * multiplier;
        },{passive:false});
        daysScroll.onscroll=()=>{
            clearTimeout(this.windowTimer);
            this.windowTimer=setTimeout(()=>{
                if (this.dragged || !daysScroll.isConnected || !daysScroll.clientWidth) return;
                const first = week.children[0].offsetLeft;
                const step = week.children[1].offsetLeft-first;
                if (!step) return;
                const index = Math.round(daysScroll.scrollLeft/step);
                if (index>4 && index<dates.length-9) return;
                this.anchor = lrpShiftDate(dates[Math.min(dates.length-1,Math.max(index,0))],1);
                this.recenter = true;
                this.render();
            },220);
        };
        for (const date of dates) {
            const key = toDateStr(date);
            const dayWeek = formatLrpWeek(date);
            const startsWeek = date.getDay()===1;
            const day = week.createDiv("lrp-dispatch-day" + (key===this.focusedDate ? " is-selected" : "") +
                (key===today ? " is-today" : "") + (dayWeek!==currentWeek ? " is-other-week" : "") +
                (startsWeek && date!==dates[0] ? " is-week-boundary" : ""));
            const heading = day.createDiv("lrp-dispatch-day-head");
            const dateLabel = heading.createDiv("lrp-dispatch-date-label");
            dateLabel.createEl("strong",{text:DAY_NAMES_SHORT[date.getDay()] + " " + lrpShortDate(date)});
            dateLabel.createSpan({text:lrpWeekCode(date),cls:"lrp-dispatch-week-badge"});
            const ai = store.rows.ai.filter(row=>row.scheduledDate===key);
            renderLrpAiDateHint(heading,ai);
            const add = () => {
                const existing = day.querySelector("form input");
                if (existing) {existing.focus();return;}
                const input = renderInput(day,key,"新增轻待办",title=>store.add("quick",title,{scheduledDate:key}));
                day.insertBefore(input.form,day.querySelector(".lrp-dispatch-day-list"));
                input.focus();
            };
            lrpDispatchButton(heading,"+","为 " + key + " 新增轻待办",add,"lrp-dispatch-add");
            if (draft.get(key) || focusKey===key) renderInput(day,key,"新增轻待办",title=>store.add("quick",title,{scheduledDate:key}));
            const list = day.createDiv("lrp-dispatch-day-list");
            list.dataset.date = key;
            const dayQuick = store.rows.quick.filter(row=>row.scheduledDate===key && visible(row,"quick"))
                .sort((a,b)=>Number(Boolean(a.completed))-Number(Boolean(b.completed)));
            const dayAi = ai.filter(row=>visible(row,"ai"))
                .sort((a,b)=>Number(a.status==="done")-Number(b.status==="done"));
            const dayAll = [
                ...dayQuick.map(row=>({kind:"quick",row,done:Boolean(row.completed)})),
                ...dayAi.map(row=>({kind:"ai",row,done:row.status==="done"})),
            ].sort((a,b)=>Number(a.done)-Number(b.done));
            for (const entry of dayAll) renderLrpDispatchItem(list,this.plugin,entry.kind,entry.row,this);
            list.scrollTop = dayScrolls.get(key) || 0;
            this.dropTarget(day,({row})=>row.scheduledDate!==key,({kind,row})=>store.patch(kind,row,{scheduledDate:key}));
        }
        const pools = main.createDiv("lrp-dispatch-scroll lrp-dispatch-pools-scroll").createDiv("lrp-dispatch-pools");
        this.expandedPoolItems ||= new Set();
        for (const [assignee,label] of Object.entries(LRP_ASSIGNEES)) {
            const pool = pools.createDiv("lrp-dispatch-pool is-pool-" + assignee);
            pool.createEl("h3",{text:assignee==="unassigned" ? label : label + "池"});
            const poolBody = pool.createDiv("lrp-dispatch-pool-body");
            renderInput(poolBody,assignee,assignee==="unassigned" ? "输入待办，按回车" : "新增 " + label + " 任务",
                title=>assignee==="unassigned" ? store.add("quick",title) : store.add("ai",title,{assignee}));
            if (assignee==="unassigned") {
                for (const row of store.rows.quick.filter(row=>!row.scheduledDate && visible(row,"quick"))) {
                    renderLrpDispatchItem(poolBody,this.plugin,"quick",row,this,null,{set:this.expandedPoolItems,key:"quick:" + row.id,rerender:()=>this.render()});
                }
            }
            for (const row of store.rows.ai.filter(row=>!row.scheduledDate && row.assignee===assignee && visible(row,"ai"))) {
                renderLrpDispatchItem(poolBody,this.plugin,"ai",row,this,null,{set:this.expandedPoolItems,key:"ai:" + row.id,rerender:()=>this.render()});
            }
            this.dropTarget(pool,({kind,row})=>kind==="ai" ? row.assignee!==assignee || Boolean(row.scheduledDate)
                : assignee==="unassigned" ? Boolean(row.scheduledDate) : !row.scheduledDate,
                ({kind,row})=>{
                    if (kind==="ai") return store.patch("ai",row,{assignee,scheduledDate:null});
                    if (assignee==="unassigned") return store.patch("quick",row,{scheduledDate:null});
                    return store.promote(row,assignee);
                });
        }
        daysScroll.scrollTo({left:reposition ? week.children[buffer].offsetLeft-week.children[0].offsetLeft : scrolls[0] || 0,behavior:"instant"});
        pools.parentElement.scrollLeft = scrolls[1] || 0;
        main.scrollTop = previousTop;
    }
}

function renderLrpAiDateHint(parent,rows) {
    const labels = {codex:"C",antigravity:"A",unassigned:"AI"};
    for (const [assignee,short] of Object.entries(labels)) {
        const count = rows.filter(row=>row.assignee===assignee).length;
        if (count) parent.createSpan({text:short + count,cls:"lrp-dispatch-ai-count lrp-assignee is-" + assignee,
            attr:{title:(assignee==="unassigned" ? "未分配" : LRP_ASSIGNEES[assignee]) + " " + count}});
    }
}
