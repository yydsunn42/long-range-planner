function splitLrpCalendarCode(title) {
    const text = String(title || "");
    const match = text.match(/^(RL\d+|[LRE]\d+|\d+[AB])(?=$|[\s：:、.．—–-]|[\u3400-\u9FFF（(])/i);
    if (!match) return {code:"",title:text};
    const code = match[0].toUpperCase();
    const rest = text.slice(match[0].length).replace(/^[\s：:、.．—–-]+/u,"");
    return {code,title:rest,category:/^R/.test(code) ? "review" : /^E|^\d/.test(code) ? "exam" : "lesson"};
}

function getLrpCalendarLabel(view, item) {
    const {task,projectId} = item;
    const direct = splitLrpCalendarCode(task.title);
    if (direct.code) return direct;
    const tasks = view.taskStore.getAllForProject(projectId) || [];
    const parent = tasks.find(row=>row.id===(task._lrpOwnerId || task.parentId));
    const inherited = splitLrpCalendarCode(parent?.title);
    return {...inherited,title:direct.title};
}

function renderLrpCalendarLabel(view, parent, item, titleClass) {
    const label = getLrpCalendarLabel(view,item);
    const title = parent.createSpan({cls:titleClass});
    if (label.code) {
        title.createSpan({text:label.code,cls:"lrp-calendar-code is-" + label.category});
        if (label.title) title.appendText(" ");
    }
    title.appendText(label.title || (label.code ? "" : "未命名任务"));
    return title;
}

function indexLrpCalendarDispatchEntries(view, dates) {
    const byDate = new Map();
    const store = view.plugin.lrpDispatch;
    if (!store) return byDate;
    const allowedDates = new Set(dates);
    const search = view.currentFilters.search.trim().toLowerCase();
    for (const kind of ["quick", "ai"]) {
        for (const row of store.rows[kind]) {
            const date = row.scheduledDate;
            if (!allowedDates.has(date) || (search && !row.title.toLowerCase().includes(search))) continue;
            if (!byDate.has(date)) byDate.set(date, []);
            const done = kind === "quick" ? Boolean(row.completed) : row.status === "done";
            byDate.get(date).push({kind,row,done});
        }
    }
    for (const rows of byDate.values()) rows.sort((a,b)=>Number(a.done)-Number(b.done));
    return byDate;
}

function getVisibleLrpCalendarDispatchEntries(view, entries) {
    return view.currentFilters.showCompleted ? entries : entries.filter(entry=>!entry.done);
}

function renderLrpCalendarDispatch(view,parent,date,addHost,openDetail,flowDrag = false,completedSink = null,entries = []) {
    const store = view.plugin.lrpDispatch;
    if (!store) return;
    const drafts = view.calendarQuickDrafts ||= new Map();
    let section;
    const getSection = () => {
        if (section) return section;
        const slot = parent.createDiv("lrp-calendar-dispatch");
        if (addHost?.parentElement===parent) addHost.after(slot);
        else parent.prepend(slot);
        return section = slot;
    };
    const openInput = (focus) => {
        const slot = getSection();
        const existing = slot.querySelector("input[type=text]");
        if (existing) {if (focus) existing.focus();return;}
        const input = lrpDispatchInput(slot,"新增轻待办",async title=>{
            drafts.delete(date);
            try { await store.add("quick",title,{scheduledDate:date}); }
            catch (error) { drafts.set(date,title);throw error; }
        });
        slot.prepend(input.parentElement);
        if (focus) input.focus();
        input.value = drafts.get(date) || "";
        input.oninput = () => {
            if (input.value) drafts.set(date,input.value);
            else drafts.delete(date);
        };
    };
    if (addHost) lrpDispatchButton(addHost,"+","为 " + date + " 新增轻待办",()=>openInput(true),"lrp-dispatch-add lrp-calendar-add");
    if (drafts.has(date)) openInput(false);
    for (const {kind,row,done} of getVisibleLrpCalendarDispatchEntries(view,entries)) {
        const host = (done && completedSink) ? completedSink : getSection();
        const line = renderLrpDispatchItem(host,view.plugin,kind,row,null,
            openDetail ? anchor=>openDetail(kind,row,anchor) : null);
        if (flowDrag) bindLrpFlowDrag(view,line,kind,row);
    }
}

function bindLrpFlowDrag(view,line,kind,row) {
    line.dataset.flowItem = kind + ":" + row.id;
    line.draggable = true;
    line.ondragstart = event => {
        view.flowDragged = {kind,row,line};
        line.addClass("is-drag-source");
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain",row.title);
    };
    line.ondragend = ()=>clearLrpFlowDrag(view);
}

function clearLrpFlowDrag(view) {
    view.flowDragged?.line.removeClass("is-drag-source");
    view.flowDragged = null;
    view.flowDropHighlight?.removeClass("is-flow-drop");
    view.flowDropHighlight = null;
    if (view.flowDeferredRender) view.render();
}

function bindLrpFlowDrop(view,target,date) {
    const nativeOver = target.ondragover;
    const nativeLeave = target.ondragleave;
    const nativeDrop = target.ondrop;
    target.ondragover = event => {
        if (!view.flowDragged) return nativeOver?.(event);
        if ((view.flowDragged.row.scheduledDate || null)===date) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        if (view.flowDropHighlight!==target) {
            view.flowDropHighlight?.removeClass("is-flow-drop");
            view.flowDropHighlight = target;
            target.addClass("is-flow-drop");
        }
    };
    target.ondragleave = event => {
        if (!view.flowDragged) return nativeLeave?.(event);
        if (event.relatedTarget && !target.contains(event.relatedTarget) && view.flowDropHighlight===target) {
            target.removeClass("is-flow-drop");
            view.flowDropHighlight=null;
        }
    };
    target.ondrop = async event => {
        const entry = view.flowDragged;
        if (!entry) return nativeDrop?.(event);
        if ((entry.row.scheduledDate || null)===date) return;
        event.preventDefault();
        const {kind,row} = entry;
        clearLrpFlowDrag(view);
        try {
            if (await view.flowEditor?.flush()===false) return;
            const latest = view.plugin.lrpDispatch.rows[kind].find(item=>item.id===row.id);
            if (!latest || latest.scheduledDate!==row.scheduledDate) throw new Error("排期已变化，请重新拖动");
            await view.plugin.lrpDispatch.patch(kind,row,{scheduledDate:date});
            if (view.flowSelection?.id===row.id && view.flowSelection.kind===kind) {
                renderLrpFlowDetail(view,view.flowPanel);
            }
        } catch (error) {new obsidian.Notice(error.message);}
    };
}

function renderLrpFlowPending(view,sidebar,openDetail) {
    const store = view.plugin.lrpDispatch;
    if (!store) return;
    const pending = sidebar.createDiv("lrp-flow-pending");
    pending.createEl("h3",{text:"待安排"});
    bindLrpFlowDrop(view,pending,null);
    const work = pending.createDiv("lrp-flow-pending-entry");
    const type = work.createEl("select",{attr:{"aria-label":"新增待安排任务的类型"}});
    for (const [value,text] of [["quick","轻待办"],["codex","Codex"],["antigravity","Antigravity"]]) {
        type.createEl("option",{value,text});
    }
    type.value = view.flowPendingType || "quick";
    type.onchange = () => {view.flowPendingType=type.value;};
    const input = lrpDispatchInput(work,"新增任务，按回车",async title=>{
        view.flowPendingDraft = "";
        try {
            if (type.value==="quick") await store.add("quick",title);
            else await store.add("ai",title,{assignee:type.value});
        } catch (error) {view.flowPendingDraft=title;throw error;}
    });
    input.value = view.flowPendingDraft || "";
    input.oninput = () => {view.flowPendingDraft=input.value;};
    const wasFocused = view.flowPendingFocus;
    if (wasFocused) input.focus({preventScroll:true});
    const list = pending.createDiv("lrp-flow-pending-list");
    for (const kind of ["quick","ai"]) {
        for (const row of store.rows[kind]) {
            if (row.scheduledDate || row.completed || row.status==="done") continue;
            const line = renderLrpDispatchItem(list,view.plugin,kind,row,null,anchor=>openDetail(kind,row,anchor));
            if (kind === "quick") {
                const removeButton = line.lastElementChild;
                removeButton.before(line.createSpan({text:"待办",cls:"lrp-quick-badge"}));
            }
            bindLrpFlowDrag(view,line,kind,row);
        }
    }
    list.scrollTop = view.flowPendingScroll || 0;
}

function renderLrpFlowDetail(view,panel) {
    panel.empty();
    panel.style.removeProperty("--lrp-project-color");
    view.flowEditor = null;
    const selection = view.flowSelection;
    if (!selection) {
        const date = toDateStr(view.weekAnchor);
        panel.createEl("h3",{text:date + " · 当日概况"});
        const count = view.getTasksForDate(date).length;
        const dispatch = view.plugin.lrpDispatch?.rows;
        const quick = dispatch?.quick.filter(row=>row.scheduledDate===date).length || 0;
        const ai = dispatch?.ai.filter(row=>row.scheduledDate===date).length || 0;
        panel.createDiv({text:"项目 " + count + " · 待办 " + quick + " · AI " + ai,cls:"lrp-flow-overview"});
        panel.createDiv({text:"选中条目查看详情",cls:"lrp-flow-detail-hint"});
        return;
    }
    const close = async () => {
        if (await view.flowEditor?.flush()===false) return;
        view.flowSelection = null;
        renderLrpFlowDetail(view,panel);
    };
    const heading = panel.createDiv("lrp-flow-detail-head");
    if (selection.kind!=="project") {
        const row = view.plugin.lrpDispatch.rows[selection.kind].find(row=>row.id===selection.id);
        if (!row) return close();
        heading.createEl("h3",{text:selection.kind==="ai" ? "AI 任务" : "轻待办"});
        view.flowEditor = renderLrpDispatchDetail(panel,view.plugin,selection.kind,row,()=>{
            const promoted = view.plugin.lrpDispatch.rows.ai.find(item=>item.id===row.id);
            if (promoted) view.flowSelection = {kind:"ai",id:row.id};
            renderLrpFlowDetail(view,panel);
        });
        return;
    }
    const target = getLrpTaskTarget(view.plugin,selection.task);
    if (!target) return close();
    const projectColor = target.project.calendarColor || "#7B5BC4";
    panel.style.setProperty("--lrp-project-color", projectColor);
    heading.createSpan({text:target.project.name,cls:"lrp-preview-project"});
    const reference = selection.task;
    const editable = task=>({title:task.title,description:task.description || "",scheduledDate:task.dueDate || null});
    const saveProject = async (baseline,changes)=>{
        const latest = getLrpTaskTarget(view.plugin,reference);
        if (!latest) throw new Error("任务已不存在");
        const values = editable(latest.task);
        const partial = {};
        for (const [key,value] of Object.entries(changes)) {
            if (values[key]!==baseline[key] && values[key]!==value) throw new Error("任务已变化，请重新打开详情");
            partial[key==="scheduledDate" ? "dueDate" : key] = value ?? "";
        }
        await updateLrpCalendarTask(view.taskStore,reference,partial);
    };
    view.flowEditor = renderLrpDispatchDetail(panel,view.plugin,"project",editable(target.task),null,saveProject);
    const editorEl = view.flowEditor.element;
    const titleRowEl = editorEl.querySelector(".lrp-editor-title-row");
    const notesEl = editorEl.querySelector(".lrp-editor-notes");
    const metaSection = editorEl.createDiv("lrp-flow-project-rich");
    const chips = metaSection.createDiv("lrp-preview-chips");
    renderLrpTaskStatus(chips,view.plugin,reference,target.tasks);
    if (target.task.priority) chips.createSpan({text:`优先级：${lrpText(target.task.priority)}`,cls:"lrp-preview-meta-text"});
    const bucket = (target.project.buckets || []).find(b=>b.id===(target.owner?.bucketId || target.task.bucketId));
    if (bucket?.name) chips.createSpan({text:bucket.name,cls:"lrp-preview-meta-text"});
    const projectTags = getLrpProjectTags(view.plugin.settings, target.project.id);
    for (const tag of projectTags) {
        const t = chips.createSpan({text:tag.name,cls:"lrp-project-summary-tag"});
        t.style.backgroundColor = tag.color;
        t.style.color = "#000";
    }
    const sched = getLrpTaskSchedule(target.task, target.project);
    if (sched.start || sched.end) {
        const rangeText = `${sched.start || "—"} → ${sched.end || "—"}${sched.week && sched.week!=="—" ? " · " + sched.week : ""}`;
        metaSection.createDiv({text:rangeText,cls:"lrp-preview-date-line"});
    }
    renderLrpPreviewTaskContext(metaSection,view.plugin,target);
    if (titleRowEl && notesEl) titleRowEl.after(metaSection);
}

function renderLrpFlow(view, wrapper, renderVersion) {
    const today = getTodayDate$1();
    const selected = toDateStr(view.weekAnchor);
    const week = getWeekDates(view.weekAnchor);
    const firstShown = lrpShiftDate(week[0],-2);
    const days = Array.from({length:9},(_,index)=>lrpShiftDate(firstShown,index));
    const dispatchByDate = indexLrpCalendarDispatchEntries(view, days.map(toDateStr));
    const records = wrapper.createDiv("lrp-calendar-flow");
    const panel = view.flowPanel || records.createEl("aside",{cls:"lrp-flow-detail"});
    const markSelected = () => {
        const selection = view.flowSelection;
        const key = selection && selection.kind + ":" + selection.id;
        for (const row of records.querySelectorAll("[data-flow-item]")) {
            row.classList.toggle("is-flow-selected", row.dataset.flowItem===key);
        }
    };
    const openDetail = async (kind,row,anchor) => {
        const available = panel.ownerDocument.defaultView.getComputedStyle(panel).display!=="none";
        if (!available) {
            if (kind==="project") view.plugin.openTaskDetail(row,{anchor});
            else new LrpDispatchDetail(view.plugin,kind,row).open();
            return;
        }
        if (view.flowSelection?.kind===kind && view.flowSelection.id===row.id) return;
        if (await view.flowEditor?.flush()===false || !panel.isConnected) return;
        view.flowSelection = {kind,id:row.id,task:kind==="project" ? row : null};
        renderLrpFlowDetail(view,panel);
        markSelected();
    };
    view.flowMonth ||= new Date(view.weekAnchor);
    const year = view.flowMonth.getFullYear();
    const month = view.flowMonth.getMonth();
    const first = getWeekDates(new Date(year,month,1))[0];
    const last = getWeekDates(new Date(year,month+1,0))[6];
    const sidebar = records.createDiv("lrp-flow-sidebar");
    const mini = sidebar.createDiv("lrp-flow-month");
    const nav = mini.createDiv("lrp-flow-month-nav");
    function changeMonth(offset) {
        view.flowMonth = new Date(year,month+offset,1);
        view.render();
    }
    lrpDispatchButton(nav,"‹","上个月",()=>changeMonth(-1));
    nav.createEl("strong",{text:year + " 年 " + (month+1) + " 月"});
    lrpDispatchButton(nav,"›","下个月",()=>changeMonth(1));
    const grid = mini.createDiv("lrp-flow-month-grid");
    for (const name of ["一","二","三","四","五","六","日"]) grid.createSpan({text:name});
    const monthMap = view.getMonthTaskMap(view.flowMonth);
    const store = view.plugin.lrpDispatch;
    for (let date = first; date <= last; date = lrpShiftDate(date,1)) {
        const key = toDateStr(date);
        const hasTasks = monthMap.get(key)?.length || store?.rows.quick.some(row=>row.scheduledDate===key)
            || store?.rows.ai.some(row=>row.scheduledDate===key);
        const button = lrpDispatchButton(grid,String(date.getDate()),key,async ()=>{
            if (await view.flowEditor?.flush()===false) return;
            view.weekAnchor = new Date(date);
            view.flowMonth = new Date(date);
            view.flowJump = key;
            view.flowSelection = null;
            view.savedScrollTop = view.savedScrollLeft = null;
            view.render();
        }, (date.getMonth()!==month ? "is-outside " : "") + (hasTasks ? "has-tasks " : "") +
            (key===today ? "is-today " : "") + (key===selected ? "is-selected" : ""));
        button.setAttribute("aria-pressed",String(key===selected));
    }
    renderLrpFlowPending(view,sidebar,openDetail);
    const list = records.createDiv("myday-content lrp-flow-list");
    view.restoreScroll(list,renderVersion);
    const map = view.getWeekTaskMap();
    const tomorrow = toDateStr(lrpShiftDate(new Date(),1));
    const yesterday = toDateStr(lrpShiftDate(new Date(),-1));
    const beforeYesterday = toDateStr(lrpShiftDate(new Date(),-2));
    const openedCompletedDays = view.flowCompletedDays ||= new Set();
    let jumpTarget;
    for (const date of days) {
        const key = toDateStr(date);
        const section = list.createDiv("lrp-flow-day");
        section.dataset.date = key;
        const label = key===today ? "今天" : key===tomorrow ? "明天" : key===yesterday ? "昨天" : key===beforeYesterday ? "前天" : "星期" + ["日","一","二","三","四","五","六"][date.getDay()];
        const heading = section.createDiv("lrp-flow-day-head");
        heading.createEl("h3",{text:label + " · " + lrpShortDate(date)});
        view.attachLrpCalendarDropTarget(section,key);
        bindLrpFlowDrop(view,section,key);
        const doneSink = section.createDiv("lrp-completed-sink");
        renderLrpCalendarDispatch(view,section,key,heading,openDetail,true,doneSink,dispatchByDate.get(key));
        const items = map.get(key) || view.getTasksForDate(key);
        const tasks = section.createDiv("lrp-flow-project-items");
        const flowSorted = sortTasks(view.applyFilters(items));
        for (const item of flowSorted) {
            const isDone = getLrpTaskState(view.plugin,item.task).done;
            const card = view.renderWeekCard(isDone ? doneSink : tasks,item,anchor=>openDetail("project",item.task,anchor),true);
            card.dataset.flowItem = "project:" + item.task.id;
        }
        const completedCount = doneSink.children.length;
        if (completedCount >= 4) {
            const group = section.createEl("details",{cls:"lrp-flow-completed"});
            group.open = openedCompletedDays.has(key);
            group.createEl("summary",{text:`已完成 ${completedCount} 项`});
            group.appendChild(doneSink);
            group.ontoggle = () => {
                if (group.open) openedCompletedDays.add(key);
                else openedCompletedDays.delete(key);
            };
        } else {
            section.appendChild(doneSink);
            doneSink.hidden = completedCount === 0;
        }
        if (key===view.flowJump) jumpTarget=section;
    }
    if (jumpTarget) requestAnimationFrame(()=>{
        if (view.renderVersion!==renderVersion || !list.isConnected) return;
        list.scrollTop += jumpTarget.getBoundingClientRect().top - list.getBoundingClientRect().top - 6;
        view.flowJump=null;
    });
    records.appendChild(panel);
    const selection = view.flowSelection;
    if (selection && selection.kind!=="project" &&
        !store?.rows[selection.kind]?.some(row=>row.id===selection.id)) {
        view.flowSelection = null;
    }
    if (!view.flowPanel || !view.flowSelection) renderLrpFlowDetail(view,panel);
    view.flowPanel = panel;
    markSelected();
}

const LRP_DAY_MOODS = [
    ["great", "✨ 很顺"],
    ["good", "👌 还行"],
    ["push", "💪 加油"],
    ["tired", "😮‍💨 偏累"],
];

function getLrpDayMoods(plugin) {
    return (plugin.settings.lrpDayMoods && typeof plugin.settings.lrpDayMoods === "object")
        ? plugin.settings.lrpDayMoods : {};
}

async function setLrpDayMood(plugin, date, mood) {
    plugin.settings.lrpDayMoods = { ...getLrpDayMoods(plugin) };
    if (mood) plugin.settings.lrpDayMoods[date] = mood;
    else delete plugin.settings.lrpDayMoods[date];
    await plugin.saveSettings();
}

class LrpMonthProjectModal extends obsidian.Modal {
    constructor(view, stat, monthLabel) {
        super(view.plugin.app);
        this.view = view;
        this.stat = stat;
        this.monthLabel = monthLabel;
    }
    onOpen() {
        applyLrpModalExperience(this, "medium");
        this.modalEl.addClass("lrp-month-project-modal");
        const content = this.contentEl;
        content.empty();
        content.style.setProperty("--lrp-project-color", this.stat.color);
        const head = content.createDiv("lrp-month-project-modal-head");
        const titleWrap = head.createDiv("lrp-month-project-modal-title");
        const dot = titleWrap.createSpan({ cls: "lrp-month-rhythm-dot" });
        dot.style.background = this.stat.color;
        titleWrap.createEl("h3", { text: `${this.stat.name} · ${this.monthLabel}` });
        const pct = this.stat.total ? Math.round((100 * this.stat.done) / this.stat.total) : 0;
        head.createSpan({ text: `已完成 ${this.stat.done} / ${this.stat.total}（${pct}%）`, cls: "lrp-month-project-modal-stat" });
        const track = content.createDiv("lrp-month-rhythm-track lrp-month-project-modal-bar");
        const fill = track.createDiv("lrp-month-rhythm-fill");
        fill.style.width = `${pct}%`;
        fill.style.background = this.stat.color;
        const list = content.createDiv("lrp-month-project-modal-list");
        const sorted = [...this.stat.items].sort((a, b) => a.date.localeCompare(b.date));
        for (const entry of sorted) {
            const row = list.createDiv("lrp-month-project-modal-row" + (entry.done ? " is-done" : ""));
            const check = row.createEl("input", { cls: "lrp-task-check", attr: { type: "checkbox", "aria-label": "完成 " + entry.item.task.title } });
            check.checked = Boolean(entry.done);
            check.onchange = async () => {
                await updateLrpCalendarTask(this.view.taskStore, entry.item.task, {
                    completed: check.checked,
                    status: check.checked ? "Completed" : "Not Started",
                });
                entry.done = check.checked;
                row.classList.toggle("is-done", check.checked);
            };
            row.createSpan({ text: entry.short, cls: "lrp-month-milestone-date" });
            renderLrpCalendarLabel(this.view, row, entry.item, "lrp-month-project-modal-name");
            row.onclick = (e) => {
                if (e.target === check) return;
                this.view.plugin.openTaskDetail(entry.item.task, { anchor: row });
            };
        }
    }
    onClose() { this.contentEl.empty(); }
}

function renderLrpMonthStarMap(view,wrapper,renderVersion) {
    const year = view.monthAnchor.getFullYear();
    const month = view.monthAnchor.getMonth();
    const today = getTodayDate$1();
    const map = view.getMonthTaskMap();
    const dispatchByDate = indexLrpCalendarDispatchEntries(view, map.keys());
    const first = getWeekDates(new Date(year,month,1))[0];
    const last = getWeekDates(new Date(year,month+1,0))[6];
    const selected = view.monthSelection && map.has(view.monthSelection) ? view.monthSelection :
        view.monthAnchor.getMonth()===new Date().getMonth() && year===new Date().getFullYear() ? today : toDateStr(new Date(year,month,1));
    const layout = wrapper.createDiv("lrp-month-star-layout");
    const calCard = layout.createDiv("lrp-month-cal-card");
    const scroll = calCard.createDiv("myday-month-scroll");
    view.restoreScroll(scroll,renderVersion);
    const grid = scroll.createDiv("lrp-month-star-grid");
    grid.createDiv({cls:"lrp-month-week-heading",text:"周"});
    for (const name of [...DAY_NAMES_SHORT.slice(1), DAY_NAMES_SHORT[0]]) grid.createDiv({text:name,cls:"myday-month-day-name"});
    const dayPanel = layout.createDiv("lrp-month-day-panel");
    const moods = getLrpDayMoods(view.plugin);
    const dayButtons = new Map();
    const renderDay = date => {
        const previousScroll = dayPanel.querySelector?.(".lrp-month-day-items")?.scrollTop || 0;
        dayPanel.empty();
        const heading = dayPanel.createDiv("lrp-month-day-header");
        const dateValue = new Date(date + "T12:00:00");
        const dispatchEntries = dispatchByDate.get(date) || [];
        const allProjects = view.applyFilters(map.get(date) || [], true);
        const totalCount = dispatchEntries.length + allProjects.length;
        const doneCount = dispatchEntries.filter(e=>e.done).length + allProjects.filter(item=>getLrpTaskState(view.plugin,item.task).done).length;
        const titleGroup = heading.createDiv("lrp-month-day-title-group");
        titleGroup.createEl("h3",{text:DAY_NAMES_SHORT[dateValue.getDay()] + " · " + lrpShortDate(dateValue)});
        titleGroup.createSpan({text:`${doneCount}/${totalCount} 项`,cls:"lrp-month-day-badge"});
        const currentMood = getLrpDayMoods(view.plugin)[date] || "";
        const moodControl = heading.createEl("details",{cls:"lrp-day-mood-control"});
        moodControl.createEl("summary",{text:LRP_DAY_MOODS.find(([id])=>id===currentMood)?.[1] || "记录状态"});
        const moodWrap = moodControl.createDiv("lrp-day-mood-bar");
        for (const [id, label] of LRP_DAY_MOODS) {
            const btn = moodWrap.createEl("button", {
                text: label,
                cls: "lrp-day-mood-btn" + (currentMood === id ? " is-active" : ""),
                attr: { type: "button", "aria-pressed": String(currentMood === id) },
            });
            btn.onclick = async () => {
                const next = currentMood === id ? "" : id;
                await setLrpDayMood(view.plugin, date, next);
                const cell = dayButtons.get(date);
                const badge = cell?.querySelector(".lrp-month-star-mood");
                if (badge) {
                    const mood = LRP_DAY_MOODS.find(([k]) => k === next)?.[1] || "";
                    badge.textContent = mood.split(" ")[0];
                    badge.className = "lrp-month-star-mood" + (mood ? " has-mood is-mood-" + next : "");
                    if (mood) badge.setAttribute("title",mood);
                    else badge.removeAttribute("title");
                }
                renderDay(date);
            };
        }
        const items = dayPanel.createDiv("lrp-month-day-items");
        const visibleDispatch = getVisibleLrpCalendarDispatchEntries(view,dispatchEntries);
        const visibleProject = view.applyFilters(map.get(date) || []);
        const dispatchSlot = items.createDiv("lrp-month-dispatch-group");
        if (visibleDispatch.length) dispatchSlot.createDiv({text:"轻待办 · AI",cls:"lrp-month-section-label"});
        const dispatchListHost = dispatchSlot.createDiv("lrp-month-dispatch-list");
        renderLrpCalendarDispatch(view,dispatchListHost,date,heading,null,false,null,dispatchEntries);
        if (visibleProject.length) {
            const projectWrap = items.createDiv("lrp-month-project-wrap");
            if (visibleDispatch.length) projectWrap.createDiv({text:"长期项目",cls:"lrp-month-section-label"});
            const projectBox = projectWrap.createDiv("lrp-month-project-group");
            const monthSorted = sortTasks(visibleProject).sort((a,b)=>
                Number(getLrpTaskState(view.plugin,a.task).done)-Number(getLrpTaskState(view.plugin,b.task).done)
            );
            for (const item of monthSorted) view.renderWeekCard(projectBox,item,null,true);
        }
        if (!visibleProject.length && !visibleDispatch.length) {
            items.createDiv({text:"这天暂无安排",cls:"lrp-flow-detail-hint"});
        }
        items.scrollTop = previousScroll;
    };
    let active;
    const projectStats = new Map();
    const milestones = [];
    for (let date=first;date<=last;date=lrpShiftDate(date,1)) {
        const key = toDateStr(date);
        const inMonth = date.getMonth()===month;
        if (date.getDay()===1) {
            lrpDispatchButton(grid,lrpWeekCode(date),"打开 " + formatLrpWeek(date),()=>{
                view.viewMode="week";
                view.weekAnchor=new Date(date);
                view.weekRecenter=true;
                view.savedScrollTop=0;
                view.savedScrollLeft=0;
                view.render();
            },"lrp-month-week-link");
        }
        const rawProject = view.applyFilters(map.get(key) || [],true);
        const project = rawProject.map(item=>{
            const isDone = getLrpTaskState(view.plugin,item.task).done;
            const color = getProjectCalendarColor(view.plugin.settings.projects || [],item.projectId);
            const label = getLrpCalendarLabel(view,item);
            const important = isUrgentPriority(item.task.priority) || label.category==="exam";
            if (inMonth) {
                const stat = projectStats.get(item.projectId) || {id:item.projectId,name:item.projectName,color,total:0,done:0,items:[]};
                stat.total++;
                if (isDone) stat.done++;
                stat.items.push({date:key,short:lrpShortDate(date),item,done:isDone});
                projectStats.set(item.projectId,stat);
                if (important && !isDone) milestones.push({date:key,short:lrpShortDate(date),title:item.task.title,color,category:label.category});
            }
            return {done:isDone,color,important};
        });
        const other = (dispatchByDate.get(key) || []).map(({kind,row,done})=>({
            done,color:{codex:"#2e66c2",antigravity:"#d4941a"}[kind==="ai" ? row.assignee : ""] || "#b4a3bf",
        }));
        const markers = [...project,...other];
        const done = markers.filter(item=>item.done).length;
        const button = grid.createEl("button",{cls:"lrp-month-star-day" +
            (!inMonth ? " is-outside" : "") + (key===today ? " is-today" : "") +
            (markers.length>0 && done===markers.length ? " is-complete" : ""),
            attr:{type:"button",title:lrpShortDate(date) + " · 共 " + markers.length + " 项，已完成 " + done + " 项",
                "aria-label":key + "，" + markers.length + "项任务，已完成" + done + "个","aria-pressed":String(key===selected)}});
        dayButtons.set(key,button);
        if (key===selected) active=button;
        view.attachLrpCalendarDropTarget(button,key);
        const numRow = button.createSpan({cls:"lrp-month-star-top"});
        numRow.createSpan({text:String(date.getDate()),cls:"lrp-month-star-number"});
        const moodId = moods[key];
        const moodIcon = moodId ? (LRP_DAY_MOODS.find(([k]) => k === moodId)?.[1].split(" ")[0] || "") : "";
        const moodSpan = numRow.createSpan({text:moodIcon,cls:"lrp-month-star-mood" + (moodIcon ? " has-mood is-mood-" + moodId : "")});
        if (moodId) moodSpan.setAttribute("title", LRP_DAY_MOODS.find(([k]) => k === moodId)?.[1] || "");
        const field = button.createSpan({cls:"lrp-month-star-dots","attr":{"aria-hidden":"true"}});
        for (const marker of markers) {
            const dot = field.createSpan({cls:"lrp-month-star-dot" + (marker.done ? " is-done" : "") +
                (marker.important ? " is-important" : "")});
            dot.style.setProperty("--lrp-dot-color",marker.color);
        }
        if (markers.length) {
            const pct = (100 * done) / markers.length;
            const tier = pct >= 100 ? " is-full" : pct >= 40 ? " is-mid" : " is-low";
            const line = button.createSpan({cls:"lrp-month-star-progress" + tier,attr:{"aria-hidden":"true"}});
            line.style.setProperty("--lrp-day-progress",pct + "%");
        }
        button.onclick = () => {
            view.monthSelection=key;
            active?.setAttribute("aria-pressed","false");
            button.setAttribute("aria-pressed","true");
            active=button;
            renderDay(key);
        };
    }
    const monthLabel = `${month+1}月`;
    const focusCard = layout.createDiv("lrp-month-summary-card lrp-month-focus-card");
    const focusHead = focusCard.createEl("button",{cls:"lrp-month-summary-head lrp-month-focus-toggle",attr:{type:"button",title:"点击在上方日历上高亮所有考验与重点日期","aria-pressed":"false"}});
    focusHead.createSpan({text:`${monthLabel}考验与重点节点`});
    const focusHint = focusHead.createSpan({text:`共 ${milestones.length} 项 · 点此高亮日历`,cls:"lrp-month-summary-count"});
    let highlighted = false;
    const milestoneDates = new Set(milestones.map(m=>m.date));
    focusHead.onclick = () => {
        highlighted = !highlighted;
        focusHead.setAttribute("aria-pressed", String(highlighted));
        focusCard.classList.toggle("is-highlighting", highlighted);
        focusHint.textContent = highlighted ? `已高亮 ${milestoneDates.size} 天 · 再点取消` : `共 ${milestones.length} 项 · 点此高亮日历`;
        for (const [k, btn] of dayButtons) {
            btn.classList.toggle("is-milestone-highlight", highlighted && milestoneDates.has(k));
        }
    };
    const focusBody = focusCard.createDiv("lrp-month-summary-body lrp-month-focus-grid");
    if (!milestones.length) {
        focusBody.createDiv({text:"本月暂无未完成的考验或高优节点",cls:"lrp-flow-detail-hint"});
    } else {
        for (const item of milestones) {
            const btn = focusBody.createEl("button",{cls:"lrp-month-milestone-row",attr:{type:"button"}});
            btn.createSpan({text:item.short,cls:"lrp-month-milestone-date"});
            btn.createSpan({text:item.category==="exam" ? "考验" : "重点",cls:"lrp-month-milestone-tag" + (item.category==="exam" ? " is-exam" : "")});
            btn.createSpan({text:item.title,cls:"lrp-month-milestone-title"});
            btn.onclick = () => dayButtons.get(item.date)?.click();
        }
    }
    const rhythmCard = layout.createDiv("lrp-month-summary-card lrp-month-rhythm-card");
    rhythmCard.createEl("h3",{text:`${monthLabel}项目节奏`,cls:"lrp-month-summary-head"});
    const rhythmBody = rhythmCard.createDiv("lrp-month-summary-body");
    const sortedProjects = [...projectStats.values()].sort((a,b)=>b.total-a.total);
    if (!sortedProjects.length) {
        rhythmBody.createDiv({text:"本月暂无长期项目安排",cls:"lrp-flow-detail-hint"});
    } else {
        for (const stat of sortedProjects) {
            const row = rhythmBody.createEl("button",{cls:"lrp-month-rhythm-row",attr:{type:"button",title:`查看 ${stat.name} 本月任务详情`}});
            const dot = row.createSpan({cls:"lrp-month-rhythm-dot"});
            dot.style.background = stat.color;
            row.createSpan({text:stat.name,cls:"lrp-month-rhythm-name"});
            const track = row.createDiv("lrp-month-rhythm-track");
            const fill = track.createDiv("lrp-month-rhythm-fill");
            fill.style.width = `${Math.round(100*stat.done/stat.total)}%`;
            fill.style.background = stat.color;
            row.createSpan({text:`${stat.done}/${stat.total}`,cls:"lrp-month-rhythm-num"});
            row.onclick = () => new LrpMonthProjectModal(view, stat, monthLabel).open();
        }
    }
    renderDay(selected);
}
