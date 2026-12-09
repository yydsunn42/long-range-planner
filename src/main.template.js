const LRP_ZH = /* @include zh-cn.json */;
function lrpText(value) { return typeof value === "string" ? (LRP_ZH[value] || value) : value; }

'use strict';

var obsidian = require('obsidian');

const DEFAULT_SETTINGS = {
    projects: [],
    activeProjectId: "",
    defaultView: "grid",
    showAllProjects: false,
    showCompleted: true,
    defaultTaskStatus: "",
    openLinksInNewTab: false,
    openViewsInNewTab: false,
    availableTags: [],
    availableStatuses: [
        { id: "not-started", name: "Not Started", color: "#6c757d" },
        { id: "in-progress", name: "In Progress", color: "#0a84ff" },
        { id: "blocked", name: "Blocked", color: "#d70022" },
        { id: "completed", name: "Completed", color: "#2f9e44" }
    ],
    availablePriorities: [
        { id: "low", name: "Low", color: "#6c757d" },
        { id: "medium", name: "Medium", color: "#0a84ff" },
        { id: "high", name: "High", color: "#ff8c00" },
        { id: "critical", name: "Critical", color: "#d70022" }
    ],
    enableMarkdownSync: false,
    autoCreateTaskNotes: false,
    syncOnStartup: false,
    projectsBasePath: "long-range-planner",
    enableDailyNoteSync: false,
    dailyNoteTagPattern: "#planner",
    dailyNoteScanFolders: [],
    dailyNoteDefaultProject: "",
    enableDependencyScheduling: true,
    enableParentRollUp: true,
    dateFormat: "iso",
    ganttLeftColumnWidth: 300,
    ganttApproachingDueThresholdHours: 48,
    showRibbonIconGrid: true,
    showRibbonIconDashboard: false,
    showRibbonIconBoard: false,
    showRibbonIconGraph: false,
    showRibbonIconDailyNoteScan: false,
    showRibbonIconMyTasks: false,
    myDayDefaultView: "week",
    dashboardProjectOrder: [],
    dashboardHiddenProjects: [],
    dashboardHiddenKPIs: ["due-today"],
};
class ProjectPlannerSettingTab extends obsidian.PluginSettingTab {
    constructor(app, plugin) {
        super(app, plugin);
        this.plugin = plugin;
    }
    display() {
        const { containerEl } = this;
        containerEl.empty();
        // Plugin header with version
        const headerEl = containerEl.createDiv({ cls: "planner-settings-header" });
        headerEl.createEl("h2", { text: lrpText("long-range-planner Settings") });
        const versionEl = headerEl.createDiv({ cls: "planner-settings-version" });
        versionEl.createEl("span", {
            text: `v${this.plugin.manifest.version} · 个人版`,
            cls: "planner-version-badge"
        });
        renderLrpAppleRemindersSettings(containerEl,this.plugin);
        renderLrpJianguoyunSettings(containerEl,this.plugin);
        // Add link to releases/changelog
        const changelogLink = versionEl.createEl("a", {
            text: lrpText("Changelog"),
            cls: "planner-changelog-link",
            href: "https://github.com/ArctykDev/obsidian-project-planner"
        });
        changelogLink.setAttribute("target", "_blank");
        changelogLink.setAttribute("rel", "noopener noreferrer");
        new obsidian.Setting(containerEl)
            .setName(lrpText("Projects"))
            .setDesc(lrpText("Manage planner projects"))
            .addButton((btn) => {
            btn.setButtonText(lrpText("Add project")).onClick(async () => {
                const id = crypto.randomUUID();
                const now = new Date().toISOString();
                this.plugin.settings.projects.push({
                    id,
                    name: "New Project",
                    storageKey: "New Project",
                    createdDate: now,
                    lastUpdatedDate: now,
                });
                this.plugin.settings.activeProjectId = id;
                await this.plugin.saveSettings();
                if (this.plugin.settings.enableMarkdownSync) {
                    await this.plugin.initializeTaskSync();
                }
                this.display(); // rebuild settings UI
            });
        });
        // For each project
        this.plugin.settings.projects.forEach((project) => {
            new obsidian.Setting(containerEl)
                .setName(project.name)
                .addText((text) => {
                text
                    .setValue(project.name)
                    .onChange(async (value) => {
                    project.name = value.trim() || "Untitled Project";
                    await this.plugin.saveSettings();
                });
            })
                .addExtraButton((btn) => {
                btn
                    .setIcon("copy")
                    .setTooltip("Duplicate project")
                    .onClick(async () => {
                    const newId = crypto.randomUUID();
                    const now = new Date().toISOString();
                    // Copy buckets with fresh IDs so board columns are independent
                    const bucketIdMap = new Map();
                    const newBuckets = (project.buckets ?? []).map((b) => {
                        const newBucketId = crypto.randomUUID();
                        bucketIdMap.set(b.id, newBucketId);
                        return { ...b, id: newBucketId };
                    });
                    const newProject = {
                        ...project,
                        id: newId,
                        name: `${project.name} (Copy)`,
                        storageKey: `${project.name} (Copy)`,
                        createdDate: now,
                        lastUpdatedDate: now,
                        buckets: newBuckets,
                    };
                    this.plugin.settings.projects.push(newProject);
                    await this.plugin.saveSettings();
                    // Copy tasks into the new project's vault file
                    await this.plugin.taskStore.copyProjectTasks(project.id, newId, bucketIdMap);
                    // Load the new project into the store
                    await this.plugin.taskStore.load();
                    if (this.plugin.settings.enableMarkdownSync) {
                        await this.plugin.initializeTaskSync();
                    }
                    this.plugin.settings.activeProjectId = newId;
                    await this.plugin.saveSettings();
                    this.display();
                });
            })
                .addExtraButton((btn) => {
                btn
                    .setIcon("trash")
                    .setTooltip("Delete project")
                    .onClick(async () => {
                    if (this.plugin.settings.projects.length <= 1) {
                        // avoid deleting last project
                        return;
                    }
                    this.plugin.settings.projects =
                        this.plugin.settings.projects.filter((p) => p.id !== project.id);
                    if (this.plugin.settings.activeProjectId === project.id) {
                        this.plugin.settings.activeProjectId =
                            this.plugin.settings.projects[0].id;
                    }
                    await this.plugin.saveSettings();
                    this.display();
                });
            });
        });
        // -----------------------------------------------------------------
        // Cost Tracking — per-project budget, rate, and currency settings
        // -----------------------------------------------------------------
        const activeProject = this.plugin.settings.projects.find(p => p.id === this.plugin.settings.activeProjectId);
        if (activeProject) {
            containerEl.createEl("h3", { text: `费用设置 — ${activeProject.name}` });
            new obsidian.Setting(containerEl)
                .setName(lrpText("Total Budget"))
                .setDesc(lrpText("Total budget for this project. Shown on the Dashboard cost card."))
                .addText((text) => {
                text
                    .setPlaceholder("0")
                    .setValue(activeProject.budgetTotal != null ? String(activeProject.budgetTotal) : "")
                    .onChange(async (value) => {
                    const parsed = parseFloat(value);
                    activeProject.budgetTotal = value === "" ? undefined : (Number.isFinite(parsed) && parsed >= 0 ? parsed : activeProject.budgetTotal);
                    await this.plugin.saveSettings();
                });
            });
            new obsidian.Setting(containerEl)
                .setName(lrpText("Default Hourly Rate"))
                .setDesc(lrpText("Applied to tasks with cost type 'Hourly' when no per-task rate is set."))
                .addText((text) => {
                text
                    .setPlaceholder("0")
                    .setValue(activeProject.defaultHourlyRate != null ? String(activeProject.defaultHourlyRate) : "")
                    .onChange(async (value) => {
                    const parsed = parseFloat(value);
                    activeProject.defaultHourlyRate = value === "" ? undefined : (Number.isFinite(parsed) && parsed >= 0 ? parsed : activeProject.defaultHourlyRate);
                    await this.plugin.saveSettings();
                });
            });
            new obsidian.Setting(containerEl)
                .setName(lrpText("Currency Symbol"))
                .setDesc(lrpText("Display symbol for currency (e.g. $, €, £)."))
                .addText((text) => {
                text
                    .setPlaceholder("$")
                    .setValue(activeProject.currencySymbol || "")
                    .onChange(async (value) => {
                    activeProject.currencySymbol = value.trim() || undefined;
                    await this.plugin.saveSettings();
                });
            });
        }
        new obsidian.Setting(containerEl)
            .setName(lrpText("Default view"))
            .setDesc(lrpText("Choose which view opens first."))
            .addDropdown((dropdown) => dropdown
            .addOption("grid", lrpText("Grid view"))
            .addOption("board", lrpText("Board view"))
            .addOption("gantt", lrpText("Timeline (Gantt) view"))
            .addOption("dashboard", lrpText("Dashboard view"))
            .setValue(this.plugin.settings.defaultView)
            .onChange(async (value) => {
            this.plugin.settings.defaultView = value;
            await this.plugin.saveSettings();
        }));
        new obsidian.Setting(containerEl)
            .setName(lrpText("Default status for new tasks"))
            .setDesc(lrpText("Status applied when a task is created. Leave empty to use the first available status."))
            .addDropdown((dropdown) => {
            dropdown.addOption("", lrpText("First available status"));
            this.plugin.settings.availableStatuses.forEach((s) => {
                dropdown.addOption(s.name, lrpText(s.name));
            });
            dropdown
                .setValue(this.plugin.settings.defaultTaskStatus)
                .onChange(async (value) => {
                this.plugin.settings.defaultTaskStatus = value;
                await this.plugin.saveSettings();
            });
        });
        new obsidian.Setting(containerEl)
            .setName(lrpText("Show completed tasks in Grid View"))
            .setDesc(lrpText("When disabled, completed tasks will be hidden in Grid View only. Other views (Board, Timeline, Dashboard) will continue to show completed tasks."))
            .addToggle((toggle) => toggle
            .setValue(this.plugin.settings.showCompleted)
            .onChange(async (value) => {
            this.plugin.settings.showCompleted = value;
            await this.plugin.saveSettings();
        }));
        new obsidian.Setting(containerEl)
            .setName(lrpText("Open views in new tab"))
            .setDesc(lrpText("When switching between views (Grid, Board, Timeline, Dashboard, Graph), open them in a new tab instead of replacing the current view."))
            .addToggle((toggle) => toggle
            .setValue(this.plugin.settings.openViewsInNewTab)
            .onChange(async (value) => {
            this.plugin.settings.openViewsInNewTab = value;
            await this.plugin.saveSettings();
        }));
        // -----------------------------------------------------------------------
        // Gantt / Timeline Section
        // -----------------------------------------------------------------------
        new obsidian.Setting(containerEl).setName(lrpText("Timeline (Gantt)")).setHeading();
        new obsidian.Setting(containerEl)
            .setName(lrpText("Approaching-due colour threshold (hours)"))
            .setDesc(lrpText("Gantt bars turn amber when a task's due date is within this many hours. Set to 0 to disable."))
            .addText((text) => text
            .setPlaceholder("48")
            .setValue(String(this.plugin.settings.ganttApproachingDueThresholdHours))
            .onChange(async (value) => {
            const parsed = parseInt(value, 10);
            this.plugin.settings.ganttApproachingDueThresholdHours =
                Number.isFinite(parsed) && parsed >= 0 ? parsed : 48;
            await this.plugin.saveSettings();
        }));
        // -----------------------------------------------------------------------
        // Date Format Section
        // -----------------------------------------------------------------------
        new obsidian.Setting(containerEl).setName(lrpText("Date format")).setHeading();
        new obsidian.Setting(containerEl)
            .setName(lrpText("Date display format"))
            .setDesc(lrpText("Choose how dates are displayed throughout the app. Dates are always stored internally as YYYY-MM-DD."))
            .addDropdown((dropdown) => dropdown
            .addOption("iso", lrpText("ISO (YYYY-MM-DD)"))
            .addOption("us", lrpText("US (MM/DD/YYYY)"))
            .addOption("uk", lrpText("UK (DD/MM/YYYY)"))
            .setValue(this.plugin.settings.dateFormat)
            .onChange(async (value) => {
            this.plugin.settings.dateFormat = value;
            await this.plugin.saveSettings();
            // Trigger re-render of all views
            this.plugin.taskStore.refresh();
        }));
        // -----------------------------------------------------------------------
        // Ribbon Icons Section
        // -----------------------------------------------------------------------
        new obsidian.Setting(containerEl).setName(lrpText("Ribbon icons")).setHeading();
        new obsidian.Setting(containerEl)
            .setName(lrpText("Ribbon icons visibility"))
            .setDesc(lrpText("Choose which ribbon icons to display in the left sidebar. Changes require reloading Obsidian to take effect."));
        new obsidian.Setting(containerEl)
            .setName(lrpText("Grid view icon"))
            .setDesc(lrpText("Show ribbon icon for opening Grid view"))
            .addToggle((toggle) => toggle
            .setValue(this.plugin.settings.showRibbonIconGrid)
            .onChange(async (value) => {
            this.plugin.settings.showRibbonIconGrid = value;
            await this.plugin.saveSettings();
        }));
        new obsidian.Setting(containerEl)
            .setName(lrpText("Dashboard view icon"))
            .setDesc(lrpText("Show ribbon icon for opening Dashboard view"))
            .addToggle((toggle) => toggle
            .setValue(this.plugin.settings.showRibbonIconDashboard)
            .onChange(async (value) => {
            this.plugin.settings.showRibbonIconDashboard = value;
            await this.plugin.saveSettings();
        }));
        new obsidian.Setting(containerEl)
            .setName(lrpText("Board view icon"))
            .setDesc(lrpText("Show ribbon icon for opening Board view"))
            .addToggle((toggle) => toggle
            .setValue(this.plugin.settings.showRibbonIconBoard)
            .onChange(async (value) => {
            this.plugin.settings.showRibbonIconBoard = value;
            await this.plugin.saveSettings();
        }));
        new obsidian.Setting(containerEl)
            .setName(lrpText("Dependency Graph icon"))
            .setDesc(lrpText("Show ribbon icon for opening Dependency Graph view"))
            .addToggle((toggle) => toggle
            .setValue(this.plugin.settings.showRibbonIconGraph)
            .onChange(async (value) => {
            this.plugin.settings.showRibbonIconGraph = value;
            await this.plugin.saveSettings();
        }));
        new obsidian.Setting(containerEl)
            .setName(lrpText("Daily Note scan icon"))
            .setDesc(lrpText("Show ribbon icon for scanning daily notes (only visible when daily note sync is enabled)"))
            .addToggle((toggle) => toggle
            .setValue(this.plugin.settings.showRibbonIconDailyNoteScan)
            .onChange(async (value) => {
            this.plugin.settings.showRibbonIconDailyNoteScan = value;
            await this.plugin.saveSettings();
        }));
        new obsidian.Setting(containerEl)
            .setName(lrpText("My Tasks icon"))
            .setDesc(lrpText("Show ribbon icon for opening My Tasks view"))
            .addToggle((toggle) => toggle
            .setValue(this.plugin.settings.showRibbonIconMyTasks)
            .onChange(async (value) => {
            this.plugin.settings.showRibbonIconMyTasks = value;
            await this.plugin.saveSettings();
        }));
        // -----------------------------------------------------------------------
        // My Tasks Section
        // -----------------------------------------------------------------------
        new obsidian.Setting(containerEl).setName(lrpText("My Tasks")).setHeading();
        new obsidian.Setting(containerEl)
            .setName(lrpText("Default view"))
            .setDesc(lrpText("Which tab opens when you open My Tasks."))
            .addDropdown((dropdown) => dropdown
            .addOption("week", lrpText("Week"))
            .addOption("month", lrpText("Month"))
            .setValue(this.plugin.settings.myDayDefaultView)
            .onChange(async (value) => {
            this.plugin.settings.myDayDefaultView = value;
            await this.plugin.saveSettings();
        }));
        // -----------------------------------------------------------------------
        // Markdown Sync Section
        // -----------------------------------------------------------------------
        // Markdown Sync Section
        // -----------------------------------------------------------------------
        new obsidian.Setting(containerEl).setName(lrpText("Markdown sync")).setHeading();
        new obsidian.Setting(containerEl)
            .setName(lrpText("Enable markdown sync"))
            .setDesc(lrpText("Sync tasks between plugin data and markdown notes with YAML frontmatter"))
            .addToggle((toggle) => toggle
            .setValue(this.plugin.settings.enableMarkdownSync)
            .onChange(async (value) => {
            this.plugin.settings.enableMarkdownSync = value;
            await this.plugin.saveSettings();
            // Initialize or stop watchers
            if (value) {
                this.plugin.initializeTaskSync();
            }
        }));
        new obsidian.Setting(containerEl)
            .setName(lrpText("Projects base folder"))
            .setDesc(lrpText("Base folder path where project folders will be created (e.g., 'Projects', 'Work/Planning'). Folder will be created if it doesn't exist."))
            .addText((text) => text
            .setPlaceholder("long-range-planner")
            .setValue(this.plugin.settings.projectsBasePath)
            .onChange(async (value) => {
            // Sanitize against path traversal
            let sanitized = value.trim() || "long-range-planner";
            sanitized = sanitized.replace(/\.\./g, "").replace(/^\/+/, "");
            this.plugin.settings.projectsBasePath = sanitized;
            await this.plugin.saveSettings();
            if (this.plugin.settings.enableMarkdownSync) {
                this.plugin.taskSync.clearWatchedProjects();
                await this.plugin.initializeTaskSync();
            }
        }));
        new obsidian.Setting(containerEl)
            .setName(lrpText("Auto-create task notes"))
            .setDesc(lrpText("Automatically create/update markdown notes when tasks are added or modified"))
            .addToggle((toggle) => toggle
            .setValue(this.plugin.settings.autoCreateTaskNotes)
            .onChange(async (value) => {
            this.plugin.settings.autoCreateTaskNotes = value;
            await this.plugin.saveSettings();
        }));
        new obsidian.Setting(containerEl)
            .setName(lrpText("Sync on startup"))
            .setDesc(lrpText("Scan project folders and sync markdown notes when plugin loads. ⚠️ WARNING: If using Obsidian Sync, disable this to prevent duplicate tasks across devices. The plugin will still watch for file changes."))
            .addToggle((toggle) => toggle
            .setValue(this.plugin.settings.syncOnStartup)
            .onChange(async (value) => {
            this.plugin.settings.syncOnStartup = value;
            await this.plugin.saveSettings();
        }));
        new obsidian.Setting(containerEl)
            .setName(lrpText("Sync all tasks now"))
            .setDesc(lrpText("Manually sync all tasks in the current project to markdown notes"))
            .addButton((btn) => {
            btn
                .setButtonText(lrpText("Sync Now"))
                .setCta()
                .onClick(async () => {
                await this.plugin.syncAllTasksToMarkdown();
                new obsidian.Notice('Tasks synced to markdown!');
            });
        });
        // -----------------------------------------------------------------------
        // Dependency Scheduling Section
        // -----------------------------------------------------------------------
        new obsidian.Setting(containerEl).setName(lrpText("Dependency scheduling")).setHeading();
        new obsidian.Setting(containerEl)
            .setName(lrpText("Auto-schedule dependent tasks"))
            .setDesc("When a predecessor task's dates change, automatically shift dependent tasks accordingly (like MS Project / GanttProject). " +
            "Supports all dependency types: Finish-to-Start, Start-to-Start, Finish-to-Finish, Start-to-Finish.")
            .addToggle((toggle) => toggle
            .setValue(this.plugin.settings.enableDependencyScheduling)
            .onChange(async (value) => {
            this.plugin.settings.enableDependencyScheduling = value;
            await this.plugin.saveSettings();
        }));
        // -----------------------------------------------------------------------
        // Parent Task Roll-Up Section
        // -----------------------------------------------------------------------
        new obsidian.Setting(containerEl).setName(lrpText("Parent task roll-up")).setHeading();
        new obsidian.Setting(containerEl)
            .setName(lrpText("Auto-calculate parent task fields from subtasks"))
            .setDesc("Parent tasks automatically derive dates (earliest start, latest due), effort (sum of children), " +
            "and % complete (duration-weighted average) from their subtasks — like MS Project.")
            .addToggle((toggle) => toggle
            .setValue(this.plugin.settings.enableParentRollUp)
            .onChange(async (value) => {
            this.plugin.settings.enableParentRollUp = value;
            await this.plugin.saveSettings();
        }));
        // -----------------------------------------------------------------------
        // Daily Note Task Tagging Section
        // -----------------------------------------------------------------------
        new obsidian.Setting(containerEl).setName(lrpText("Daily note task tagging")).setHeading();
        new obsidian.Setting(containerEl)
            .setName(lrpText("Enable daily note sync"))
            .setDesc(lrpText("Automatically detect and import tasks tagged in daily notes and other markdown files"))
            .addToggle((toggle) => toggle
            .setValue(this.plugin.settings.enableDailyNoteSync)
            .onChange(async (value) => {
            this.plugin.settings.enableDailyNoteSync = value;
            await this.plugin.saveSettings();
            // Initialize or stop daily note scanner
            if (value) {
                this.plugin.initializeDailyNoteScanner();
            }
        }));
        new obsidian.Setting(containerEl)
            .setName(lrpText("Tag pattern"))
            .setDesc(lrpText("Tag pattern to identify tasks (e.g., #planner or #task). Tasks with #planner/ProjectName will be added to the specific project."))
            .addText((text) => text
            .setPlaceholder("#planner")
            .setValue(this.plugin.settings.dailyNoteTagPattern)
            .onChange(async (value) => {
            this.plugin.settings.dailyNoteTagPattern = value.trim() || "#planner";
            await this.plugin.saveSettings();
        }));
        new obsidian.Setting(containerEl)
            .setName(lrpText("Scan folders"))
            .setDesc(lrpText("Comma-separated list of folders to scan (leave empty to scan all notes). Example: Daily Notes, Journal"))
            .addText((text) => text
            .setPlaceholder("Daily Notes, Journal")
            .setValue(this.plugin.settings.dailyNoteScanFolders.join(", "))
            .onChange(async (value) => {
            this.plugin.settings.dailyNoteScanFolders = value
                .split(",")
                .map(f => f.trim())
                .filter(f => f.length > 0);
            await this.plugin.saveSettings();
        }));
        new obsidian.Setting(containerEl)
            .setName(lrpText("Default project"))
            .setDesc(lrpText("Project to add tasks to when no specific project tag is found (e.g., #planner without /ProjectName)"))
            .addDropdown((dropdown) => {
            dropdown.addOption("", lrpText("Select a project..."));
            this.plugin.settings.projects.forEach((project) => {
                dropdown.addOption(project.id, project.name);
            });
            dropdown
                .setValue(this.plugin.settings.dailyNoteDefaultProject)
                .onChange(async (value) => {
                this.plugin.settings.dailyNoteDefaultProject = value;
                await this.plugin.saveSettings();
            });
        });
        new obsidian.Setting(containerEl)
            .setName(lrpText("Scan now"))
            .setDesc(lrpText("Manually scan all notes for tagged tasks and import them"))
            .addButton((btn) => {
            btn
                .setButtonText(lrpText("Scan notes"))
                .setCta()
                .onClick(async () => {
                if (this.plugin.dailyNoteScanner) {
                    await this.plugin.dailyNoteScanner.scanAllNotes();
                    new obsidian.Notice('日记任务扫描完成。');
                }
            });
        });
        // -----------------------------------------------------------------------
        // Actions Section
        // -----------------------------------------------------------------------
        new obsidian.Setting(containerEl).setName(lrpText("Actions")).setHeading();
        new obsidian.Setting(containerEl)
            .setName(lrpText("Open dependency graph"))
            .setDesc(lrpText("Visualize task dependencies in an interactive graph view"))
            .addButton((btn) => {
            btn
                .setButtonText(lrpText("Open graph"))
                .setCta()
                .onClick(async () => {
                await this.plugin.openDependencyGraph();
            });
        });
        new obsidian.Setting(containerEl)
            .setName(lrpText("Create task notes"))
            .setDesc(lrpText("Generate individual markdown notes for all tasks in the current project"))
            .addButton((btn) => {
            btn
                .setButtonText(lrpText("Create notes"))
                .setCta()
                .onClick(async () => {
                await this.plugin.createTaskNotes();
            });
        });
        // -----------------------------------------------------------------------
        // Tags / Labels Section
        // -----------------------------------------------------------------------
        new obsidian.Setting(containerEl).setName(lrpText("Tags")).setHeading();
        new obsidian.Setting(containerEl)
            .setName(lrpText("Manage tags"))
            .setDesc(lrpText("Create custom tags with colors for organizing tasks"))
            .addButton((btn) => {
            btn.setButtonText(lrpText("Add tag")).onClick(async () => {
                const id = crypto.randomUUID();
                this.plugin.settings.availableTags.push({
                    id,
                    name: "New tag",
                    color: "#3b82f6" // default blue
                });
                await this.plugin.saveSettings();
                this.display();
            });
        });
        // Display each tag
        this.plugin.settings.availableTags.forEach((tag) => {
            const s = new obsidian.Setting(containerEl)
                .addText((text) => {
                text
                    .setValue(tag.name)
                    .setPlaceholder("Tag name")
                    .onChange(async (value) => {
                    tag.name = value.trim() || "Untitled tag";
                    await this.plugin.saveSettings();
                });
            })
                .addColorPicker((color) => {
                color
                    .setValue(tag.color)
                    .onChange(async (value) => {
                    tag.color = value;
                    await this.plugin.saveSettings();
                    // Update the preview badge
                    const previewBadge = s.settingEl.querySelector(".planner-tag-preview");
                    if (previewBadge instanceof HTMLElement) {
                        previewBadge.style.backgroundColor = value;
                    }
                });
            })
                .addExtraButton((btn) => {
                btn
                    .setIcon("trash")
                    .setTooltip("Delete tag")
                    .onClick(async () => {
                    this.plugin.settings.availableTags =
                        this.plugin.settings.availableTags.filter((t) => t.id !== tag.id);
                    await this.plugin.saveSettings();
                    this.display();
                });
            });
            // Add a preview badge
            const previewBadge = s.controlEl.createDiv({
                cls: "planner-tag-preview",
                text: tag.name
            });
            previewBadge.style.backgroundColor = tag.color;
        });
        // -----------------------------------------------------------------------
        // Statuses Section
        // -----------------------------------------------------------------------
        new obsidian.Setting(containerEl).setName(lrpText("Statuses")).setHeading();
        new obsidian.Setting(containerEl)
            .setName(lrpText("Manage statuses"))
            .setDesc(lrpText("Create custom statuses with colors for task workflow"))
            .addButton((btn) => {
            btn.setButtonText(lrpText("Add status")).onClick(async () => {
                const id = crypto.randomUUID();
                this.plugin.settings.availableStatuses.push({
                    id,
                    name: "New status",
                    color: "#0a84ff" // default blue
                });
                await this.plugin.saveSettings();
                this.display();
            });
        });
        // Display each status
        this.plugin.settings.availableStatuses.forEach((status) => {
            const s = new obsidian.Setting(containerEl)
                .addText((text) => {
                text
                    .setValue(status.name)
                    .setPlaceholder("Status name")
                    .onChange(async (value) => {
                    status.name = value.trim() || "Untitled status";
                    await this.plugin.saveSettings();
                });
            })
                .addColorPicker((color) => {
                color
                    .setValue(status.color)
                    .onChange(async (value) => {
                    status.color = value;
                    await this.plugin.saveSettings();
                    // Update the preview badge
                    const previewBadge = s.settingEl.querySelector(".planner-status-preview");
                    if (previewBadge instanceof HTMLElement) {
                        previewBadge.style.backgroundColor = value;
                    }
                });
            })
                .addExtraButton((btn) => {
                btn
                    .setIcon("trash")
                    .setTooltip("Delete status")
                    .onClick(async () => {
                    if (this.plugin.settings.availableStatuses.length <= 1) {
                        // Prevent deleting last status
                        return;
                    }
                    this.plugin.settings.availableStatuses =
                        this.plugin.settings.availableStatuses.filter((st) => st.id !== status.id);
                    await this.plugin.saveSettings();
                    this.display();
                });
            });
            // Add a preview badge
            const previewBadge = s.controlEl.createDiv({
                cls: "planner-status-preview",
                text: lrpText(status.name)
            });
            previewBadge.style.backgroundColor = status.color;
        });
        // -----------------------------------------------------------------------
        // Priorities Section
        // -----------------------------------------------------------------------
        new obsidian.Setting(containerEl).setName(lrpText("Priorities")).setHeading();
        new obsidian.Setting(containerEl)
            .setName(lrpText("Manage priorities"))
            .setDesc(lrpText("Create custom priorities with colors for task importance"))
            .addButton((btn) => {
            btn.setButtonText(lrpText("Add priority")).onClick(async () => {
                const id = crypto.randomUUID();
                this.plugin.settings.availablePriorities.push({
                    id,
                    name: "New priority",
                    color: "#0a84ff" // default blue
                });
                await this.plugin.saveSettings();
                this.display();
            });
        });
        // Display each priority
        this.plugin.settings.availablePriorities.forEach((priority) => {
            const s = new obsidian.Setting(containerEl)
                .addText((text) => {
                text
                    .setValue(priority.name)
                    .setPlaceholder("Priority name")
                    .onChange(async (value) => {
                    priority.name = value.trim() || "Untitled priority";
                    await this.plugin.saveSettings();
                });
            })
                .addColorPicker((color) => {
                color
                    .setValue(priority.color)
                    .onChange(async (value) => {
                    priority.color = value;
                    await this.plugin.saveSettings();
                    // Update the preview badge
                    const previewBadge = s.settingEl.querySelector(".planner-priority-preview");
                    if (previewBadge instanceof HTMLElement) {
                        previewBadge.style.backgroundColor = value;
                    }
                });
            })
                .addExtraButton((btn) => {
                btn
                    .setIcon("trash")
                    .setTooltip("Delete priority")
                    .onClick(async () => {
                    if (this.plugin.settings.availablePriorities.length <= 1) {
                        // Prevent deleting last priority
                        return;
                    }
                    this.plugin.settings.availablePriorities =
                        this.plugin.settings.availablePriorities.filter((p) => p.id !== priority.id);
                    await this.plugin.saveSettings();
                    this.display();
                });
            });
            // Add a preview badge
            const previewBadge = s.controlEl.createDiv({
                cls: "planner-priority-preview",
                text: lrpText(priority.name)
            });
            previewBadge.style.backgroundColor = priority.color;
        });
        // -----------------------------------------------------------------------
        // Support Section
        // -----------------------------------------------------------------------
        containerEl.createEl("hr", { attr: { style: "margin: 32px 0 24px 0;" } });
        new obsidian.Setting(containerEl).setName(lrpText("Support development")).setHeading();
        new obsidian.Setting(containerEl)
            .setName(lrpText("Documentation & Updates"))
            .setDesc(lrpText("Visit the official website for documentation, guides, and updates"))
            .addButton((btn) => {
            btn.setButtonText(lrpText("Visit projectplanner.md"));
            const a = btn.buttonEl.createEl("a", {
                href: "https://projectplanner.md",
                attr: { target: "_blank", rel: "noopener noreferrer" },
            });
            // Render the button text inside the link so the button acts as a link
            a.style.cssText = "position:absolute;inset:0;";
            btn.buttonEl.style.position = "relative";
            btn.buttonEl.style.overflow = "hidden";
        });
        const coffeeSetting = new obsidian.Setting(containerEl)
            .setName(lrpText("Buy me a coffee"))
            .setDesc(lrpText("If you find this plugin useful, consider supporting development!"));
        // Add Buy Me a Coffee button in the same row
        const coffeeLink = coffeeSetting.controlEl.createEl("a", {
            href: "https://www.buymeacoffee.com/arctykdev"
        });
        coffeeLink.setAttribute("target", "_blank");
        coffeeLink.setAttribute("rel", "noopener noreferrer");
        const coffeeImg = coffeeLink.createEl("img", {
            attr: {
                src: "https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png",
                alt: "Buy Me A Coffee"
            }
        });
        coffeeImg.style.height = "40px";
        coffeeImg.style.width = "145px";
        coffeeImg.style.verticalAlign = "middle";
    }
}

/* @include project-overview.js */

async function createLrpProject(plugin, name, groupId=null, scope=null) {
    const title = String(name || "").trim();
    if (!title) throw new Error("请输入项目名称。");
    const settings = plugin.settings;
    if ((settings.projects || []).some(project => project.name === title)) throw new Error("已有同名项目，请换一个名称。");
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const buckets = [];
    for (let i = 0; i < 3; i++) buckets.push(makePersonalBucket(buckets, Math.random, crypto.randomUUID()));
    const usedColors = new Set((settings.projects || []).map(project => project.calendarColor));
    const project = {id, name:title, storageKey:`project-${id}`, createdDate:now, lastUpdatedDate:now,
        calendarColor:LRP_PROJECT_COLORS.find(color => !usedColors.has(color)) || LRP_PROJECT_COLORS[0], buckets, groupId};
    const previousActive = settings.activeProjectId;
    const previousAll = settings.showAllProjects;
    settings.projects = [...(settings.projects || []), project];
    settings.activeProjectId = scope ? scope.activeProjectId : id;
    settings.showAllProjects = scope ? scope.showAllProjects : false;
    try { await plugin.saveSettings(); }
    catch (error) {
        settings.projects = settings.projects.filter(item => item.id !== id);
        settings.activeProjectId = previousActive;
        settings.showAllProjects = previousAll;
        throw error;
    }
    return project;
}

class LrpNewProjectModal extends obsidian.Modal {
    constructor(plugin, onCreated) {
        super(plugin.app);
        this.plugin = plugin;
        this.onCreated = onCreated;
    }
    onOpen() {
        const content = this.contentEl;
        content.empty();
        content.createEl("h2", {text:"新建项目"});
        const form = content.createEl("form", {cls:"lrp-new-project-form"});
        const label = form.createEl("label", {text:"项目名称"});
        const input = label.createEl("input", {attr:{type:"text",placeholder:"输入项目名称",required:"true","aria-label":"项目名称"}});
        const errorText = form.createDiv({cls:"lrp-new-project-error",attr:{role:"alert"}});
        const actions = form.createDiv({cls:"lrp-new-project-actions"});
        const cancel = actions.createEl("button", {text:"取消",attr:{type:"button"}});
        const submit = actions.createEl("button", {text:"创建项目",cls:"mod-cta",attr:{type:"submit"}});
        cancel.onclick = () => this.close();
        form.onsubmit = async event => {
            event.preventDefault();
            if (submit.disabled) return;
            submit.disabled = true;
            cancel.disabled = true;
            errorText.textContent = "";
            try { await createLrpProject(this.plugin, input.value); }
            catch (error) {
                errorText.textContent = error.message || "创建失败，请重试。";
                submit.disabled = false;
                cancel.disabled = false;
                return;
            }
            this.close();
            try {
                await this.plugin.taskStore.load();
                if (this.plugin.settings.enableMarkdownSync) await this.plugin.initializeTaskSync();
                if (this.onCreated) await this.onCreated();
            } catch (error) {
                console.error(error);
                new obsidian.Notice("项目已创建，刷新面板后即可查看。");
            }
        };
        input.focus();
    }
    onClose() { this.contentEl.empty(); }
}

function renderPlannerHeader(parent, plugin, options) {
    if (plugin.lrpEmbeddedScope) return parent.createDiv("lrp-embedded-header");
    parent.classList.add("lrp-header-host");
    const header = parent.createDiv("planner-header");
    header.setAttribute("aria-label","项目与视图导航");
    const context=header.createDiv("lrp-header-context");
    const projectContainer = context.createDiv("planner-project-switcher");
    projectContainer.hidden = options.active==="dispatch";
    const weekLabel=context.createSpan({text:formatLrpWeek(new Date()),cls:"lrp-current-week",attr:{title:"今天所在的周"}});
    registerLrpWeekLabel(plugin,weekLabel);
    options.buildContext?.(context);
    const settings=plugin.settings;
    const projects=settings.projects || [];
    const picker=projectContainer.createEl("details",{cls:"lrp-project-picker"});
    const selected=projects.find(p=>p.id===settings.activeProjectId);
    const summary=picker.createEl("summary",{text:settings.showAllProjects ? "全部项目" : selected?.name || "选择项目"});
    summary.style.setProperty("--lrp-project-color",settings.showAllProjects ? "#999999" : selected?.calendarColor || "#999999");
    const menu=picker.createDiv("lrp-project-menu");
    const projectMenu=renderLrpGroupedProjectPicker(menu,plugin,async(name,id,color)=>{
        picker.open=false;summary.textContent=name;
        summary.style.setProperty('--lrp-project-color',color || '#999999');
        settings.showAllProjects=id===null;
        if(id!==null)settings.activeProjectId=id;
        await plugin.saveSettings();await plugin.taskStore.load();
        if(typeof options.onProjectChange==='function')await options.onProjectChange();
    });
    picker.ontoggle=()=>{if(picker.open)projectMenu.showCurrentGroup();};
    // View switcher
    const viewSwitcher = header.createDiv("planner-view-switcher");
    const views = [
        ["dispatch","任务调度台","list-todo",()=>plugin.activateDispatchView()],
        ["myday","周月日历","calendar-days",()=>plugin.activateMyDayView()],
        ["board","周看板","layout-list",()=>plugin.activateBoardView()],
        ["grid","表格","table",()=>plugin.activateView()],
        ["dashboard","总览","layout-dashboard",()=>plugin.activateDashboardView()],
        ["gantt","时间轴","calendar-range",()=>plugin.activateGanttView()],
    ];
    for (const [id,label,icon,open] of views) {
        const active = id===options.active || (id==="dashboard" && options.active==="graph");
        const button = viewSwitcher.createEl("button",{
            title: id==="myday" && active && typeof options.buildMyDayMenu==="function" ? label + "（点击切换周/月/清单流）" : label,
            cls:"planner-view-btn" + (active ? " planner-view-btn-active" : ""),
            attr:{"aria-label":label,"aria-pressed":String(active)},
        });
        obsidian.setIcon(button,icon);
        if (id==="myday" && active && typeof options.buildMyDayMenu==="function") {
            if (options.myDayModeLabel) {
                button.addClass("lrp-calendar-mode-trigger");
                button.createSpan({text:options.myDayModeLabel,cls:"lrp-calendar-mode-caption"});
                button.setAttribute("aria-label", `周月日历 · ${options.myDayModeLabel}，切换视图`);
            }
            let popover = null;
            let cleanup = null;
            const closePopover = (restoreFocus = false) => {
                if (popover) { popover.remove(); popover = null; }
                if (cleanup) { cleanup(); cleanup = null; }
                button.setAttribute("aria-expanded","false");
                if (restoreFocus) button.focus();
            };
            button.setAttribute("aria-haspopup","menu");
            button.setAttribute("aria-expanded","false");
            button.onclick = (event) => {
                event.stopPropagation();
                if (popover) { closePopover(); return; }
                const doc = button.ownerDocument;
                popover = doc.body.createDiv("lrp-calendar-mode-popover");
                options.buildMyDayMenu(popover, closePopover);
                const rect = button.getBoundingClientRect();
                popover.style.left = `${Math.round(rect.left + rect.width / 2)}px`;
                popover.style.top = `${Math.round(rect.bottom + 8)}px`;
                button.setAttribute("aria-expanded","true");
                const onOutside = (e) => {
                    if (!popover?.contains(e.target) && !button.contains(e.target)) closePopover();
                };
                popover.querySelector('[aria-checked="true"]')?.focus();
                const onKey = (e) => {
                    if (e.key === "Escape") closePopover(true);
                    if (!["ArrowDown","ArrowUp"].includes(e.key) || !popover?.contains(e.target)) return;
                    const items = Array.from(popover.querySelectorAll('[role="menuitemradio"]'));
                    const next = items.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1);
                    e.preventDefault();
                    items[(next + items.length) % items.length]?.focus();
                };
                doc.addEventListener("pointerdown", onOutside, true);
                doc.addEventListener("keydown", onKey, true);
                cleanup = () => {
                    doc.removeEventListener("pointerdown", onOutside, true);
                    doc.removeEventListener("keydown", onKey, true);
                };
            };
        } else {
            button.onclick = open;
        }
    }
    // Header actions
    const headerActions = header.createDiv("planner-header-actions");
    if (options.active === "dashboard" || options.active === "graph") {
        const tabs = headerActions.createDiv({cls:"lrp-overview-tabs",attr:{role:"group","aria-label":"总览视图"}});
        for (const [id,label,open] of [
            ["dashboard","项目总览",()=>plugin.openViewByType(VIEW_TYPE_DASHBOARD,false,true)],
            ["graph","依赖图",()=>plugin.openViewByType(VIEW_TYPE_DEPENDENCY_GRAPH,false,true)],
        ]) {
            const selected = id===options.active;
            const button = tabs.createEl("button",{text:label, cls:selected ? "is-active" : "",
                attr:{type:"button","aria-pressed":String(selected)}});
            if (!selected) button.onclick = open;
        }
    }
    if (options.buildExtraActions) {
        options.buildExtraActions(headerActions);
    }
    if (selected && !settings.showAllProjects) {
        summary.title = `${selected.name} · 右键编辑项目名称与概括`;
        summary.oncontextmenu = event => {event.preventDefault();new LrpProjectOverviewModal(plugin,selected.id,options.onProjectChange).open();};
    }
    if (options.active === "board" && selected && !settings.showAllProjects) renderLrpProjectOverview(parent,plugin,selected,options.onProjectChange);
    return { headerEl: header, actionsEl: headerActions };
}

/**
 * Cost Tracking Utility Functions
 *
 * Provides derived cost calculations for tasks and projects.
 * Supports two cost modes:
 * - "fixed": user enters costEstimate / costActual directly
 * - "hourly": cost is derived from effort hours × hourly rate
 */
// ---------------------------------------------------------------------------
// Per-task calculations
// ---------------------------------------------------------------------------
/** Resolve the effective hourly rate for a task, falling back to project default. */
function getEffectiveRate(task, project) {
    return task.hourlyRate ?? project?.defaultHourlyRate ?? 0;
}
/** Get the estimated cost for a single task (not rolled up). */
function getTaskEstimatedCost(task, project) {
    if (task.costType === "hourly") {
        const rate = getEffectiveRate(task, project);
        const totalEffort = (task.effortCompleted ?? 0) + (task.effortRemaining ?? 0);
        return totalEffort * rate;
    }
    return task.costEstimate ?? 0;
}
/** Get the actual cost incurred for a single task (not rolled up). */
function getTaskActualCost(task, project) {
    if (task.costType === "hourly") {
        const rate = getEffectiveRate(task, project);
        return (task.effortCompleted ?? 0) * rate;
    }
    return task.costActual ?? 0;
}
/**
 * Compute a full cost summary for a project.
 * Only sums leaf tasks (tasks that are not parents) to avoid double-counting.
 */
function getProjectCostSummary(tasks, project) {
    const budgetTotal = project?.budgetTotal ?? 0;
    // Identify parent IDs to exclude them from summation (avoid double-counting)
    const parentIds = new Set(tasks.filter(t => t.parentId).map(t => t.parentId));
    const leafTasks = tasks.filter(t => !parentIds.has(t.id));
    let totalEstimated = 0;
    let totalActual = 0;
    const overBudgetTasks = [];
    for (const task of leafTasks) {
        const est = getTaskEstimatedCost(task, project);
        const act = getTaskActualCost(task, project);
        totalEstimated += est;
        totalActual += act;
        if (est > 0 && act > est) {
            overBudgetTasks.push(task);
        }
    }
    const budgetRemaining = budgetTotal - totalActual;
    const budgetUsedPercent = budgetTotal > 0
        ? Math.round((totalActual / budgetTotal) * 100)
        : 0;
    return {
        budgetTotal,
        totalEstimated,
        totalActual,
        budgetRemaining,
        budgetUsedPercent,
        overBudgetTasks,
    };
}
// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------
/** Format a number as currency with the project's symbol. */
function formatCurrency(amount, currencySymbol) {
    const symbol = currencySymbol || "$";
    if (amount < 0) {
        return `-${symbol}${Math.abs(amount).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
    }
    return `${symbol}${amount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}
/** Format variance with +/- prefix. */
function formatVariance(variance, currencySymbol) {
    const symbol = currencySymbol;
    const abs = Math.abs(variance);
    const formatted = abs.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    if (variance > 0)
        return `+${symbol}${formatted}`;
    if (variance < 0)
        return `-${symbol}${formatted}`;
    return `${symbol}0`;
}
/** Group tasks by a key function and compute cost breakdown per group. */
function getCostBreakdown(tasks, groupFn, project) {
    // Only leaf tasks
    const parentIds = new Set(tasks.filter(t => t.parentId).map(t => t.parentId));
    const leafTasks = tasks.filter(t => !parentIds.has(t.id));
    const groups = new Map();
    for (const task of leafTasks) {
        const key = groupFn(task);
        if (!groups.has(key))
            groups.set(key, []);
        groups.get(key).push(task);
    }
    const rows = [];
    for (const [label, groupTasks] of groups) {
        const estimated = groupTasks.reduce((s, t) => s + getTaskEstimatedCost(t, project), 0);
        const actual = groupTasks.reduce((s, t) => s + getTaskActualCost(t, project), 0);
        rows.push({
            label,
            estimated,
            actual,
            variance: estimated - actual,
            taskCount: groupTasks.length,
        });
    }
    // Sort by actual cost descending
    rows.sort((a, b) => b.actual - a.actual);
    return rows;
}

const GRID_VIEW_ICON = "layout-grid";
const NON_HIDEABLE_COLUMNS = new Set(["drag", "number", "check"]);
class GridView extends obsidian.ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.unsubscribe = null;
        this.currentFilters = {
            status: "All",
            priority: "All",
            search: "",
            sortKey: "Manual", // locked to Manual - drag/drop order only
            sortDirection: "asc",
        };
        this.visibleRows = [];
        this.currentDragId = null;
        this.numberingMap = new Map();
        this.tableElement = null;
        // manual-dnd state
        this.dragTargetTaskId = null;
        this.dragInsertAfter = false;
        this.dragDropOnto = false; // true when dropping onto task to make it a child
        this.lastTargetRow = null; // Track for cleanup
        this.isEditingInline = false; // Track active inline editing to prevent re-renders
        // Column sizing + advanced sorting
        this.columnWidths = {};
        this.secondarySortKeys = [];
        // Clipboard for Cut/Copy/Paste
        this.clipboardTask = null;
        this.columnVisibility = {};
        // Column reordering (drag and drop)
        this.columnOrder = [];
        this.draggedColumnKey = null;
        this.dropTargetColumnKey = null;
        // Scroll position preservation (vertical + horizontal)
        this.savedScrollTop = null;
        this.savedScrollLeft = null;
        this.renderVersion = 0; // Monotonic counter — only the latest render restores scroll
        // Incremental rendering state
        this.renderedRowCount = 0;
        this.scrollRenderPending = false;
        // Cleanup callbacks for mid-operation view close
        this.activeDragCleanup = null;
        this.activeResizeCleanup = null;
        this.plugin = plugin;
        this.taskStore = plugin.taskStore;
    }
    // Allow plugin / detail view to update tasks
    async updateTask(id, fields) {
        await this.taskStore.updateTask(id, fields);
        // Don't call render() - TaskStore subscription handles it
    }
    async onOpen() {
        this.loadGridViewSettings();
        await this.taskStore.ensureLoaded();
        this.unsubscribe = this.taskStore.subscribe(() => {
            // Don't re-render while user is actively editing inline
            if (this.isEditingInline) {
                return;
            }
            this.render();
        });
        this.render();
    }
    async onClose() {
        this.containerEl.empty();
        if (this.unsubscribe) {
            this.unsubscribe();
            this.unsubscribe = null;
        }
        // Clean up any in-progress drag listeners / DOM elements
        if (this.activeDragCleanup) {
            this.activeDragCleanup();
            this.activeDragCleanup = null;
        }
        // Clean up any in-progress column resize listeners
        if (this.activeResizeCleanup) {
            this.activeResizeCleanup();
            this.activeResizeCleanup = null;
        }
    }
    getViewType() {
        return "lrp-program-view";
    }
    getDisplayText() {
        return lrpText("long-range-planner");
    }
    getIcon() {
        return GRID_VIEW_ICON;
    }
    // ---------------------------------------------------------------------------
    // Rendering
    // ---------------------------------------------------------------------------
    render() {
        const container = this.containerEl;
        const thisRender = ++this.renderVersion;
        // Save scroll position before clearing (if content exists)
        const existingContent = container.querySelector('.planner-grid-content');
        if (existingContent && this.savedScrollTop === null) {
            // Only save if we haven't explicitly saved already (for operations that need it)
            this.savedScrollTop = existingContent.scrollTop;
            this.savedScrollLeft = existingContent.scrollLeft;
        }
        container.empty();
        const wrapper = container.createDiv("planner-grid-wrapper");
        wrapper.style.setProperty("--lrp-project-color",getProjectCalendarColor(this.plugin.settings.projects || [],this.plugin.settings.activeProjectId));
        // -----------------------------------------------------------------------
        // Header
        // -----------------------------------------------------------------------
        const settings = this.plugin.settings;
        settings.projects || [];
        settings.activeProjectId;
        renderPlannerHeader(wrapper, this.plugin, {
            active: "grid",
            onProjectChange: async () => {
                await this.taskStore.load();
                this.render();
            },
            onAddTask: async () => {
                const all = this.taskStore.getAll();
                const overrides = {};
                if ((this.currentFilters.status!=="All" && !["Overdue","Abandoned"].includes(this.currentFilters.status)))
                    overrides.status = this.currentFilters.status;
                if (this.currentFilters.priority !== "All")
                    overrides.priority = this.currentFilters.priority;
                // Clear search so the renamed task isn't filtered out by the old term
                this.currentFilters.search = "";
                const newTask = await this.taskStore.addTaskAtIndex("New Task", all.length, Object.keys(overrides).length > 0 ? overrides : undefined);
                this.focusNewTaskTitleImmediate(newTask.id);
            },
            buildExtraActions: (actionsEl) => {
                const statusFilterGroup = actionsEl.createDiv("planner-filter-group lrp-header-status-filter");
                statusFilterGroup.createSpan({ cls: "planner-filter-label", text: lrpText("Status:") });
                const statusFilter = statusFilterGroup.createEl("select", {
                    cls: "planner-filter",
                    attr: { "aria-label": "按状态筛选" },
                });
                const statusOptions = settings.availableStatuses || [];
                const statusNames = statusOptions.map((s) => s.name);
                [...new Set(["All", ...statusNames, "Overdue", "Abandoned"])].forEach((s) =>
                    statusFilter.createEl("option", { text: s==="Overdue"?"逾期":s==="Abandoned"?"已放弃":lrpText(s), value: s })
                );
                statusFilter.value = this.currentFilters.status;
                statusFilter.onchange = () => {
                    this.currentFilters = {
                        status: statusFilter.value,
                        priority: "All",
                        search: "",
                        sortKey: "Manual",
                        sortDirection: this.currentFilters.sortDirection,
                    };
                    this.secondarySortKeys = [];
                    this.saveGridViewSettings();
                    this.render();
                };
                const columnsBtn = actionsEl.createEl("button", {
                    cls: "planner-columns-btn",
                    title: lrpText("Show / hide columns"),
                    text: lrpText("Columns"),
                });
                columnsBtn.onclick = (evt) => {
                    const menu = new obsidian.Menu();
                    this.getColumnDefinitions()
                        .filter((c) => c.hideable)
                        .forEach((col) => {
                        const visible = this.isColumnVisible(col.key);
                        menu.addItem((item) => {
                            item.setTitle(col.label);
                            item.setChecked(visible);
                            item.onClick(() => this.toggleColumnVisibility(col.key));
                        });
                    });
                    menu.showAtMouseEvent(evt);
                };
            }
        });
        this.currentFilters.priority = "All";
        this.currentFilters.search = "";
        // -----------------------------------------------------------------------
        // Build visible hierarchy (with filters + sort)
        // -----------------------------------------------------------------------
        let all = [...this.taskStore.getAll()].sort(compareLrpScheduledTasks);
        // Filter out completed tasks if setting is disabled (Grid View only)
        const showCompleted = this.plugin.settings?.showCompleted ?? true;
        if (!showCompleted) {
            all = all.filter((t) => !getLrpTaskState(this.plugin,t,this.taskStore.getAll()).done);
        }
        const matchesFilter = new Map();
        const f = this.currentFilters;
        for (const t of all) {
            let match = true;
            if (!matchesLrpTaskStatus(this.plugin,t,this.taskStore.getAll(),f.status))
                match = false;
            const defaultPriority = settings.availablePriorities?.[0]?.name || "Medium";
            if (f.priority !== "All" && (t.priority || defaultPriority) !== f.priority)
                match = false;
            if (f.search.trim() !== "" && !t.title.toLowerCase().includes(f.search))
                match = false;
            matchesFilter.set(t.id, match);
        }
        // Roots: keep manual order only (no sorting)
        const roots = all.filter((t) => !t.parentId);
        const visibleRows = [];
        // Recursive function to build hierarchy
        const addTaskAndChildren = (task, depth) => {
            const children = all.filter((t) => t.parentId === task.id);
            const taskMatches = matchesFilter.get(task.id) ?? true;
            const matchingChildren = children.filter((c) => matchesFilter.get(c.id) ?? true);
            const hasChildren = children.length > 0;
            if (!taskMatches && matchingChildren.length === 0)
                return;
            visibleRows.push({
                task,
                isChild: depth > 0,
                hasChildren,
                depth,
            });
            if (!task.collapsed) {
                const toRender = taskMatches ? children : matchingChildren;
                for (const child of toRender) {
                    addTaskAndChildren(child, depth + 1);
                }
            }
        };
        for (const root of roots) {
            addTaskAndChildren(root, 0);
        }
        this.visibleRows = visibleRows;
        // -----------------------------------------------------------------------
        // Grid table (wrapped in scrollable content area)
        // -----------------------------------------------------------------------
        const content = wrapper.createDiv("planner-grid-content");
        // Restore scroll position (vertical + horizontal) after content is created.
        // Only the LATEST render's callback fires — earlier (stale) renders are skipped
        // via the version check, preventing them from clearing savedScrollTop to null.
        if (this.savedScrollTop !== null || this.savedScrollLeft !== null) {
            const restoreTop = this.savedScrollTop;
            const restoreLeft = this.savedScrollLeft;
            requestAnimationFrame(() => {
                if (this.renderVersion !== thisRender)
                    return; // stale render — skip
                if (restoreTop !== null)
                    content.scrollTop = restoreTop;
                if (restoreLeft !== null)
                    content.scrollLeft = restoreLeft;
                this.savedScrollTop = null;
                this.savedScrollLeft = null;
            });
        }
        const table = content.createEl("table", {
            cls: "planner-grid-table",
        });
        this.tableElement = table;
        // Create thead for sticky header
        const thead = table.createEl("thead");
        const headerRow = thead.createEl("tr");
        const columns = this.getColumnDefinitions();
        const visibleColumns = columns.filter((c) => this.isColumnVisible(c.key));
        let visibleIndex = 0;
        visibleColumns.forEach((col) => {
            const th = headerRow.createEl("th");
            th.style.position = "relative";
            th.setAttribute("data-column-key", col.key);
            // Apply saved width if any
            if (this.columnWidths[col.key] != null) {
                th.style.width = `${this.columnWidths[col.key]}px`;
            }
            // Make header draggable if reorderable
            if (col.reorderable) {
                th.draggable = true;
                th.classList.add("planner-column-draggable");
                this.setupColumnDrag(th, col.key, headerRow);
            }
            // Label
            th.createSpan({ text: col.label });
            // Column resizing + double-click auto-fit
            this.attachColumnResizer(th, col.key, table, visibleIndex);
            visibleIndex++;
        });
        // Create tbody for table rows
        const tbody = table.createEl("tbody");
        // -------------------------------------------------------
        // Generate Planner-style numbering (1, 2, 3, ...)
        // -------------------------------------------------------
        const numberingMap = new Map();
        let counter = 1;
        for (const row of visibleRows) {
            numberingMap.set(row.task.id, counter++);
        }
        this.numberingMap = numberingMap;
        // Incremental rendering: render first batch immediately, rest on scroll
        this.renderedRowCount = 0;
        this.renderRowBatch(tbody, visibleRows);
        if (visibleRows.length > GridView.ROW_BATCH_SIZE) {
            const onScroll = () => {
                if (this.scrollRenderPending)
                    return;
                if (this.renderedRowCount >= this.visibleRows.length)
                    return;
                const el = content;
                if (el.scrollTop + el.clientHeight >= el.scrollHeight - 200) {
                    this.scrollRenderPending = true;
                    requestAnimationFrame(() => {
                        this.renderRowBatch(tbody, this.visibleRows);
                        this.scrollRenderPending = false;
                    });
                }
            };
            content.addEventListener("scroll", onScroll, { passive: true });
        }
    }
    /** Render the next batch of rows into the tbody. */
    renderRowBatch(tbody, rows) {
        const start = this.renderedRowCount;
        const end = Math.min(start + GridView.ROW_BATCH_SIZE, rows.length);
        for (let i = start; i < end; i++) {
            const r = rows[i];
            this.renderTaskRow(tbody, r.task, r.isChild, r.hasChildren, i, r.depth);
        }
        this.renderedRowCount = end;
    }
    // ---------------------------------------------------------------------------
    // Re-render only table body (for search filtering)
    // ---------------------------------------------------------------------------
    renderTableBody() {
        if (!this.tableElement) {
            // Fallback to full render if table doesn't exist
            this.render();
            return;
        }
        const settings = this.plugin.settings;
        // -----------------------------------------------------------------------
        // Build visible hierarchy (with filters)
        // -----------------------------------------------------------------------
        let all = [...this.taskStore.getAll()].sort(compareLrpScheduledTasks);
        // Filter out completed tasks if setting is disabled
        const showCompleted = settings?.showCompleted ?? true;
        if (!showCompleted) {
            all = all.filter((t) => !getLrpTaskState(this.plugin,t,this.taskStore.getAll()).done);
        }
        const matchesFilter = new Map();
        const f = this.currentFilters;
        for (const t of all) {
            let match = true;
            if (!matchesLrpTaskStatus(this.plugin,t,this.taskStore.getAll(),f.status))
                match = false;
            const defaultPriority = settings.availablePriorities?.[0]?.name || "Medium";
            if (f.priority !== "All" && (t.priority || defaultPriority) !== f.priority)
                match = false;
            if (f.search.trim() !== "" && !t.title.toLowerCase().includes(f.search))
                match = false;
            matchesFilter.set(t.id, match);
        }
        // Roots: keep manual order only
        const roots = all.filter((t) => !t.parentId);
        const visibleRows = [];
        // Recursive function to build hierarchy
        const addTaskAndChildren = (task, depth) => {
            const children = all.filter((t) => t.parentId === task.id);
            const taskMatches = matchesFilter.get(task.id) ?? true;
            const matchingChildren = children.filter((c) => matchesFilter.get(c.id) ?? true);
            const hasChildren = children.length > 0;
            if (!taskMatches && matchingChildren.length === 0)
                return;
            visibleRows.push({
                task,
                isChild: depth > 0,
                hasChildren,
                depth,
            });
            if (!task.collapsed) {
                const toRender = taskMatches ? children : matchingChildren;
                for (const child of toRender) {
                    addTaskAndChildren(child, depth + 1);
                }
            }
        };
        for (const root of roots) {
            addTaskAndChildren(root, 0);
        }
        this.visibleRows = visibleRows;
        // -------------------------------------------------------
        // Generate Planner-style numbering
        // -------------------------------------------------------
        const numberingMap = new Map();
        let counter = 1;
        for (const row of visibleRows) {
            numberingMap.set(row.task.id, counter++);
        }
        this.numberingMap = numberingMap;
        // Get or create tbody
        let tbody = this.tableElement.querySelector('tbody');
        if (!tbody) {
            tbody = this.tableElement.createEl('tbody');
        }
        else {
            // Clear existing rows in tbody
            tbody.empty();
        }
        // Add new rows
        visibleRows.forEach((r, i) => this.renderTaskRow(tbody, r.task, r.isChild, r.hasChildren, i, r.depth));
    }
    // ---------------------------------------------------------------------------
    // Render individual row
    // ---------------------------------------------------------------------------
    renderTaskRow(parent, task, isChild, hasChildren, index, depth) {
        const row = parent.createEl("tr", {
            cls: isChild
                ? "planner-row planner-row-child"
                : "planner-row planner-row-parent",
        });
        if(getLrpTaskState(this.plugin,task,this.taskStore.getAll()).done)row.classList.add('lrp-completed-row');
        row.dataset.taskId = task.id;
        row.dataset.rowIndex = String(index);
        // Right–click context menu
        row.oncontextmenu = (evt) => {
            evt.preventDefault();
            this.showTaskMenu(task, index, evt);
        };
        // Build a map of column key → cell render function
        // Then iterate in getColumnDefinitions() order so reordering works
        const cellRenderers = {
            drag: () => {
                const dragCell = row.createEl("td", { cls: "planner-drag-cell" });
                const dragHandle = dragCell.createSpan({
                    cls: "planner-drag-handle",
                    text: lrpText("⋮⋮"),
                });
                dragHandle.onpointerdown = (evt) => {
                    this.handleRowDragStart(evt, row, task);
                };
            },
            number: () => {
                const numberCell = row.createEl("td", { cls: "planner-num-cell" });
                numberCell.setText(String(this.numberingMap.get(task.id) || ""));
            },
            check: () => {
                const completeCell = row.createEl("td", { cls: "planner-complete-cell" });
                const checkbox = completeCell.createEl("input", { attr: { type: "checkbox" } });
                checkbox.checked = !!task.completed;
                checkbox.onchange = async (ev) => {
                    ev.stopPropagation();
                    this.saveScrollPosition();
                    const isDone = checkbox.checked;
                    await this.taskStore.updateTask(task.id, {
                        completed: isDone,
                        status: isDone ? "Completed" : "Not Started",
                    });
                };
            },
            title: () => {
                const titleCell = row.createEl("td", {
                    cls: isChild ? "planner-title-cell subtask" : "planner-title-cell",
                });
                if (depth > 0) {
                    titleCell.style.paddingLeft = `${8 + (depth * 20)}px`;
                }
                if (hasChildren) {
                    const caret = titleCell.createSpan({
                        cls: "planner-expand-toggle",
                        text: task.collapsed ? "▸" : "▾",
                    });
                    caret.onclick = async (evt) => {
                        evt.stopPropagation();
                        this.saveScrollPosition();
                        await this.taskStore.toggleCollapsed(task.id);
                    };
                }
                else {
                    titleCell.createSpan({ cls: "planner-expand-spacer", text: lrpText("") });
                }
                const titleInner = titleCell.createDiv({ cls: "planner-title-inner" });
                const titleSpan = this.createEditableTextSpan(titleInner, task.title, async (value) => {
                    this.saveScrollPosition();
                    await this.taskStore.updateTask(task.id, { title: value });
                });
                titleSpan.onclick=()=>this.plugin.openTaskDetail(task,{anchor:titleCell});
                if (hasChildren)
                    titleSpan.classList.add("planner-parent-bold");
                if (getLrpTaskState(this.plugin,task,this.taskStore.getAll()).done)
                    titleSpan.classList.add("planner-task-completed");
                const titleMenuBtn = titleCell.createEl("button", {
                    cls: "planner-task-menu",
                    text: lrpText("⋯"),
                });
                titleMenuBtn.onclick = (evt) => {
                    evt.stopPropagation();
                    this.buildInlineMenu(task, evt);
                };
            },
            status: () => {
                const statusCell = row.createEl("td");
                const settings = this.plugin.settings;
                const availableStatuses = settings.availableStatuses || [];
                const statusNames = availableStatuses.map((s) => s.name);
                this.createEditableSelectCell(statusCell, task.status, statusNames, async (value) => {
                    this.saveScrollPosition();
                    await this.taskStore.updateTask(task.id, { status: value });
                }, (val, target) => renderLrpTaskStatus(target,this.plugin,{...task,status:val}));
            },
            priority: () => {
                const priorityCell = row.createEl("td");
                const settings = this.plugin.settings;
                const availablePriorities = settings.availablePriorities || [];
                const priorityNames = availablePriorities.map((p) => p.name);
                const defaultPriority = availablePriorities[0]?.name || "Medium";
                this.createEditableSelectCell(priorityCell, task.priority || defaultPriority, priorityNames, async (value) => {
                    await this.taskStore.updateTask(task.id, { priority: value });
                }, (val, target) => this.createPriorityPill(val, target));
            },
            bucket: () => {
                const bucketCell = row.createEl("td");
                if (hasChildren) {
                    bucketCell.createSpan({ cls: "planner-disabled-cell", text: lrpText("—") });
                }
                else {
                    const settings = this.plugin.settings;
                    const activeProject = settings.projects?.find((p) => p.id === settings.activeProjectId);
                    const buckets = activeProject?.buckets || [];
                    const bucketNames = ["Unassigned", ...buckets.map((b) => b.name)];
                    const currentBucketId = task.bucketId;
                    const currentBucketName = currentBucketId
                        ? buckets.find((b) => b.id === currentBucketId)?.name || "Unassigned"
                        : "Unassigned";
                    this.createEditableSelectCell(bucketCell, currentBucketName, bucketNames, async (value) => {
                        this.saveScrollPosition();
                        if (value === "Unassigned") {
                            await this.taskStore.updateTask(task.id, { bucketId: undefined });
                        }
                        else {
                            const selectedBucket = buckets.find((b) => b.name === value);
                            if (selectedBucket) {
                                await this.taskStore.updateTask(task.id, { bucketId: selectedBucket.id });
                            }
                        }
                    });
                }
            },
            tags: () => {
                const tagsCell = row.createEl("td", { cls: "planner-tags-cell" });
                this.renderTaskTags(tagsCell, task);
            },
            dependencies: () => {
                const depsCell = row.createEl("td", { cls: "planner-deps-cell" });
                const dependencies = task.dependencies || [];
                if (dependencies.length > 0) {
                    const violations = this.checkDependencyViolations(task);
                    const hasViolations = violations.length > 0;
                    const autoScheduleEnabled = this.plugin.settings?.enableDependencyScheduling;
                    let titleText;
                    if (hasViolations) {
                        titleText = `${violations.length} violation(s):\n${violations.join("\n")}`;
                    }
                    else {
                        titleText = `${dependencies.length} dependency/ies`;
                        if (autoScheduleEnabled)
                            titleText += " (auto-scheduled)";
                    }
                    const indicator = depsCell.createEl("span", {
                        cls: hasViolations
                            ? "planner-dependency-indicator planner-dependency-warning"
                            : autoScheduleEnabled
                                ? "planner-dependency-indicator planner-dependency-auto"
                                : "planner-dependency-indicator",
                        text: hasViolations ? "⚠️" : autoScheduleEnabled ? "📐" : "🔗",
                        attr: { title: titleText }
                    });
                    renderLrpPredecessorLinks(depsCell,this.plugin,task,this.taskStore.getAll());
                }
            },
            start: () => {
                const isRolledUp = hasChildren && this.plugin.settings.enableParentRollUp;
                if (isRolledUp) {
                    const cell = row.createEl("td", {
                        cls: "planner-date-cell-readonly planner-rolled-up",
                        text: task.startDate || "-"
                    });
                    cell.setAttribute("title", "Rolled up from subtasks");
                    return;
                }
                const startCell = row.createEl("td");
                this.createEditableDateOnlyCell(startCell, task.startDate || "", async (value) => {
                    await this.taskStore.updateTask(task.id, { startDate: value });
                });
            },
            due: () => {
                const isRolledUp = hasChildren && this.plugin.settings.enableParentRollUp;
                if (isRolledUp) {
                    const cell = row.createEl("td", {
                        cls: "planner-date-cell-readonly planner-rolled-up",
                        text: task.dueDate || "-"
                    });
                    cell.setAttribute("title", "Rolled up from subtasks");
                    return;
                }
                const dueCell = row.createEl("td");
                this.createEditableDateOnlyCell(dueCell, task.dueDate || "", async (value) => {
                    await this.taskStore.updateTask(task.id, { dueDate: value });
                }, true);
            },
            created: () => {
                row.createEl("td", {
                    cls: "planner-date-cell-readonly",
                    text: task.createdDate || "-"
                });
            },
            modified: () => {
                row.createEl("td", {
                    cls: "planner-date-cell-readonly",
                    text: task.lastModifiedDate || "-"
                });
            },
            completionWeek: () => {
                renderLrpCompletionWeek(row.createEl("td"),task,partial=>this.taskStore.updateTask(task.id,partial));
            },
            percentComplete: () => {
                const cell=row.createEl("td",{cls:"planner-percent-cell"});
                renderLrpProgressBar(cell,calculateLrpProgress(task,this.taskStore.getAll()));
            },
            effortCompleted: () => {
                const isRolledUp = hasChildren && this.plugin.settings.enableParentRollUp;
                if (isRolledUp) {
                    const val = task.effortCompleted ?? 0;
                    const cell = row.createEl("td", {
                        cls: "planner-effort-cell planner-rolled-up",
                        text: val > 0 ? `${val}h` : "-"
                    });
                    cell.setAttribute("title", "Rolled up from subtasks");
                    return;
                }
                const ecCell = row.createEl("td", { cls: "planner-effort-cell" });
                const ecInput = ecCell.createEl("input", {
                    attr: { type: "number", min: "0", step: "0.5" },
                    cls: "planner-inline-number-input"
                });
                ecInput.value = task.effortCompleted ? String(task.effortCompleted) : "";
                ecInput.placeholder = "0";
                const commitEc = async () => {
                    const val = parseFloat(ecInput.value) || 0;
                    this.isEditingInline = false;
                    await this.taskStore.updateTask(task.id, { effortCompleted: val });
                };
                ecInput.onfocus = () => { this.isEditingInline = true; };
                ecInput.onblur = commitEc;
                ecInput.onkeydown = (e) => { if (e.key === "Enter") {
                    ecInput.blur();
                } };
            },
            effortRemaining: () => {
                const isRolledUp = hasChildren && this.plugin.settings.enableParentRollUp;
                if (isRolledUp) {
                    const val = task.effortRemaining ?? 0;
                    const cell = row.createEl("td", {
                        cls: "planner-effort-cell planner-rolled-up",
                        text: val > 0 ? `${val}h` : "-"
                    });
                    cell.setAttribute("title", "Rolled up from subtasks");
                    return;
                }
                const erCell = row.createEl("td", { cls: "planner-effort-cell" });
                const erInput = erCell.createEl("input", {
                    attr: { type: "number", min: "0", step: "0.5" },
                    cls: "planner-inline-number-input"
                });
                erInput.value = task.effortRemaining ? String(task.effortRemaining) : "";
                erInput.placeholder = "0";
                const commitEr = async () => {
                    const val = parseFloat(erInput.value) || 0;
                    this.isEditingInline = false;
                    await this.taskStore.updateTask(task.id, { effortRemaining: val });
                };
                erInput.onfocus = () => { this.isEditingInline = true; };
                erInput.onblur = commitEr;
                erInput.onkeydown = (e) => { if (e.key === "Enter") {
                    erInput.blur();
                } };
            },
            effortTotal: () => {
                const total = (task.effortCompleted ?? 0) + (task.effortRemaining ?? 0);
                const isRolledUp = hasChildren && this.plugin.settings.enableParentRollUp;
                const cell = row.createEl("td", {
                    cls: `planner-effort-cell planner-effort-total-cell${isRolledUp ? " planner-rolled-up" : ""}`,
                    text: total > 0 ? `${total}h` : "-"
                });
                if (isRolledUp)
                    cell.setAttribute("title", "Rolled up from subtasks");
            },
            duration: () => {
                row.createEl("td",{cls:"planner-duration-cell",text:getLrpTaskSchedule(task).duration});
            },
            costEstimate: () => renderLrpEditableCostCell(row,this.plugin,task,'costEstimate',this.plugin.settings.projects?.find(p=>p.id===this.plugin.settings.activeProjectId),hasChildren && this.plugin.settings.enableParentRollUp),
            costActual: () => renderLrpEditableCostCell(row,this.plugin,task,'costActual',this.plugin.settings.projects?.find(p=>p.id===this.plugin.settings.activeProjectId),hasChildren && this.plugin.settings.enableParentRollUp),
        };
        // Render cells in the dynamic column order (respects drag-and-drop reordering)
        const columns = this.getColumnDefinitions();
        for (const col of columns) {
            if (!this.isColumnVisible(col.key))
                continue;
            const renderer = cellRenderers[col.key];
            if (renderer)
                renderer();
        }
    }
    // ---------------------------------------------------------------------------
    // 3-dots inline menu used by title cell
    // ---------------------------------------------------------------------------
    buildInlineMenu(task, evt) {
        const rowIndex = this.visibleRows.findIndex((r) => r.task.id === task.id);
        this.showTaskMenu(task, rowIndex, evt);
    }
    // ---------------------------------------------------------------------------
    // Context menu (right-click) mirrors 3-dots menu
    // ---------------------------------------------------------------------------
    showTaskMenu(task, rowIndex, evt) {
        const menu = new obsidian.Menu();
        menu.addItem((item) => item
            .setTitle(lrpText("Open details"))
            .setIcon("pencil")
            .onClick(() => this.plugin.openTaskDetail(task)));
        menu.addSeparator();
        // Cut
        menu.addItem((item) => item
            .setTitle(lrpText("Cut"))
            .setIcon("scissors")
            .onClick(() => {
            this.clipboardTask = { task: { ...task }, isCut: true };
        }));
        // Copy
        menu.addItem((item) => item
            .setTitle(lrpText("Copy"))
            .setIcon("copy")
            .onClick(() => {
            this.clipboardTask = { task: { ...task }, isCut: false };
        }));
        // Paste
        menu.addItem((item) => item
            .setTitle(lrpText("Paste"))
            .setIcon("clipboard")
            .setDisabled(!this.clipboardTask)
            .onClick(async () => {
            if (!this.clipboardTask)
                return;
            const { task: clipTask, isCut } = this.clipboardTask;
            if (isCut) {
                // Move the task by updating its parentId
                await this.taskStore.updateTask(clipTask.id, {
                    parentId: task.parentId,
                });
                this.clipboardTask = null;
            }
            else {
                // Copy: create a duplicate task
                const newTask = await this.taskStore.addTask(clipTask.title);
                await this.taskStore.updateTask(newTask.id, {
                    description: clipTask.description,
                    status: clipTask.status,
                    priority: clipTask.priority,
                    startDate: clipTask.startDate,
                    dueDate: clipTask.dueDate,
                    tags: clipTask.tags ? [...clipTask.tags] : [],
                    completed: clipTask.completed,
                    parentId: task.parentId,
                    bucketId: clipTask.bucketId,
                    links: clipTask.links ? [...clipTask.links] : [],
                    dependencies: [], // Don't copy dependencies
                });
            }
            // Don't call render() - TaskStore subscription handles it
        }));
        menu.addSeparator();
        // Copy link to task
        menu.addItem((item) => item
            .setTitle(lrpText("Copy link to task"))
            .setIcon("link")
            .onClick(async () => {
            const projectId = this.plugin.settings.activeProjectId;
            const uri = `obsidian://open-lrp-program-task?id=${encodeURIComponent(task.id)}&project=${encodeURIComponent(projectId)}`;
            try {
                await navigator.clipboard.writeText(uri);
                new obsidian.Notice("任务链接已复制");
            }
            catch (err) {
                console.error("Failed to copy link:", err);
                new obsidian.Notice("复制链接失败");
            }
        }));
        // Open Markdown task note
        menu.addItem((item) => item
            .setTitle(lrpText("Open Markdown task note"))
            .setIcon("file-text")
            .setDisabled(!this.plugin.settings.enableMarkdownSync)
            .onClick(async () => {
            if (!this.plugin.settings.enableMarkdownSync)
                return;
            const projectId = this.plugin.settings.activeProjectId;
            const project = this.plugin.settings.projects.find((p) => p.id === projectId);
            if (!project)
                return;
            // Use the same path as TaskSync
            const filePath = this.plugin.taskSync.getTaskFilePath(task, project.id);
            try {
                const file = this.app.vault.getAbstractFileByPath(filePath);
                if (file && file instanceof obsidian.TFile) {
                    await this.app.workspace.openLinkText(filePath, "", true);
                }
                else {
                    // Note doesn't exist - create it
                    new obsidian.Notice("正在创建任务笔记…");
                    await this.plugin.taskSync.syncTaskToMarkdown(task, projectId);
                    // Wait a moment for the file to be created, then open it
                    setTimeout(async () => {
                        await this.app.workspace.openLinkText(filePath, "", true);
                    }, 100);
                }
            }
            catch (err) {
                console.error("Failed to open task note:", err);
                new obsidian.Notice("打开任务笔记失败");
            }
        }));
        menu.addSeparator();
        menu.addItem((item) => item
            .setTitle(lrpText("Add new task above"))
            .setIcon("plus")
            .onClick(async () => {
            await this.addTaskAbove(task, rowIndex);
        }));
        menu.addItem((item) => item
            .setTitle(lrpText("Add new task below"))
            .setIcon("plus")
            .onClick(async () => {
            await this.addTaskBelow(task);
        }));
        const canMakeSubtask = rowIndex > 0;
        const canPromote = !!task.parentId;
        menu.addItem((item) => item
            .setTitle(lrpText("Make subtask"))
            .setIcon("indent")
            .setDisabled(!canMakeSubtask)
            .onClick(async () => {
            if (!canMakeSubtask)
                return;
            await this.handleMakeSubtask(task, rowIndex);
            // Don't call render() - TaskStore subscription handles it
        }));
        menu.addItem((item) => item
            .setTitle(lrpText("Promote subtask"))
            .setIcon("unindent")
            .setDisabled(!canPromote)
            .onClick(async () => {
            if (!canPromote)
                return;
            await this.taskStore.promoteSubtask(task.id);
            // Don't call render() - TaskStore subscription handles it
        }));
        menu.addSeparator();
        // Move to project (one item per target project, only shown when >1 project exists)
        const otherProjects = (this.plugin.settings.projects || []).filter((p) => p.id !== this.plugin.settings.activeProjectId);
        for (const proj of otherProjects) {
            menu.addItem((item) => item
                .setTitle(`Move to: ${proj.name}`)
                .setIcon("folder-input")
                .onClick(async () => {
                await this.taskStore.moveTaskToProject(task.id, proj.id);
            }));
        }
        menu.addItem((item) => item
            .setTitle(lrpText("Delete task"))
            .setIcon("trash")
            .onClick(async () => {
            await this.taskStore.deleteTask(task.id);
            // Don't call render() - TaskStore subscription handles it
        }));
        menu.showAtMouseEvent(evt);
    }
    // ---------------------------------------------------------------------------
    // Make subtask (indent)
    // ---------------------------------------------------------------------------
    async handleMakeSubtask(task, rowIndex) {
        if (rowIndex <= 0)
            return;
        const aboveRow = this.visibleRows[rowIndex - 1];
        if (!aboveRow)
            return;
        const all = this.taskStore.getAll();
        let parent;
        if (aboveRow.task.parentId) {
            parent =
                all.find((t) => t.id === aboveRow.task.parentId) ?? aboveRow.task;
        }
        else {
            parent = aboveRow.task;
        }
        if (!parent || parent.id === task.id)
            return;
        await this.taskStore.makeSubtask(task.id, parent.id);
    }
    // ---------------------------------------------------------------------------
    // Add new task above
    // ---------------------------------------------------------------------------
    async addTaskAbove(task, _rowIndex) {
        const all = this.taskStore.getAll();
        const allIds = all.map((t) => t.id);
        // Determine insertion index in global order
        const targetIndex = allIds.indexOf(task.id);
        const insertIndex = targetIndex >= 0 ? targetIndex : 0;
        // Single atomic insert at the correct position with the right parentId.
        // This emits exactly once — no intermediate renders that flash the task
        // at the wrong position or cause it to disappear.
        const newTask = await this.taskStore.addTaskAtIndex("New Task", insertIndex, {
            ...(task.parentId ? { parentId: task.parentId } : {}),
            ...((this.currentFilters.status!=="All" && !["Overdue","Abandoned"].includes(this.currentFilters.status)) ? { status: this.currentFilters.status } : {}),
            ...(this.currentFilters.priority !== "All" ? { priority: this.currentFilters.priority } : {}),
        });
        // Focus title editor
        this.currentFilters.search = "";
        this.focusNewTaskTitleImmediate(newTask.id);
    }
    // ---------------------------------------------------------------------------
    // Add new task below
    // ---------------------------------------------------------------------------
    async addTaskBelow(task) {
        const all = this.taskStore.getAll();
        const allIds = all.map((t) => t.id);
        const targetIndex = allIds.indexOf(task.id);
        const insertIndex = targetIndex >= 0 ? targetIndex + 1 : all.length;
        const newTask = await this.taskStore.addTaskAtIndex("New Task", insertIndex, {
            ...(task.parentId ? { parentId: task.parentId } : {}),
            ...((this.currentFilters.status!=="All" && !["Overdue","Abandoned"].includes(this.currentFilters.status)) ? { status: this.currentFilters.status } : {}),
            ...(this.currentFilters.priority !== "All" ? { priority: this.currentFilters.priority } : {}),
        });
        this.currentFilters.search = "";
        this.focusNewTaskTitleImmediate(newTask.id);
    }
    // Helper: Focus the title input of the newly created task
    focusNewTaskTitleImmediate(taskId) {
        // Wait for the render triggered by setOrder/emit to complete and DOM to update
        requestAnimationFrame(() => {
            const titleEl = this.containerEl.querySelector(`tr[data-task-id="${taskId}"] .planner-title-inner .planner-editable`);
            if (titleEl) {
                titleEl.click();
                // Ensure input field is selected after editor opens
                requestAnimationFrame(() => {
                    const inputEl = this.containerEl.querySelector(`tr[data-task-id="${taskId}"] .planner-input`);
                    if (inputEl) {
                        inputEl.select();
                    }
                });
            }
        });
    }
    // Helper: Save current scroll position for restoration after re-render.
    // Idempotent — if a position is already saved (e.g., from an earlier call in
    // the same operation), we keep it. A second call during a stale re-render
    // would read scrollTop=0 from a freshly rebuilt DOM and clobber the real value.
    saveScrollPosition() {
        if (this.savedScrollTop !== null)
            return;
        const content = this.containerEl.querySelector('.planner-grid-content');
        if (content) {
            this.savedScrollTop = content.scrollTop;
            this.savedScrollLeft = content.scrollLeft;
        }
    }
    // ---------------------------------------------------------------------------
    // Drag-and-drop reordering (Planner-style blocks, manual DnD)
    // ---------------------------------------------------------------------------
    handleRowDragStart(evt, row, task) {
        evt.preventDefault();
        evt.stopPropagation();
        const rowRect = row.getBoundingClientRect();
        // Create ghost row
        const ghost = document.createElement("div");
        ghost.className = "planner-row-ghost";
        ghost.style.position = "fixed";
        ghost.style.left = `${rowRect.left}px`;
        ghost.style.top = `${rowRect.top}px`;
        ghost.style.width = `${rowRect.width}px`;
        ghost.style.pointerEvents = "none";
        ghost.style.zIndex = "9998";
        ghost.style.opacity = "0";
        ghost.style.background =
            getComputedStyle(row).backgroundColor || "var(--background-primary)";
        ghost.style.boxShadow = "0 4px 12px rgba(0, 0, 0, 0.25)";
        ghost.style.transition = "opacity 0.1s ease-out";
        const inner = row.cloneNode(true);
        inner.classList.remove("planner-row-dragging");
        ghost.appendChild(inner);
        // Create drop indicator line
        const indicator = document.createElement("div");
        indicator.className = "planner-drop-indicator";
        indicator.style.position = "fixed";
        indicator.style.height = "2px";
        indicator.style.backgroundColor = "var(--interactive-accent)";
        indicator.style.pointerEvents = "none";
        indicator.style.zIndex = "9999";
        indicator.style.left = `${rowRect.left}px`;
        indicator.style.width = `${rowRect.width}px`;
        indicator.style.display = "none";
        indicator.style.transition = "top 0.1s ease-out, opacity 0.1s ease-out";
        document.body.appendChild(ghost);
        document.body.appendChild(indicator);
        // Fade in ghost element smoothly
        requestAnimationFrame(() => {
            ghost.style.opacity = "0.9";
        });
        this.currentDragId = task.id;
        this.dragTargetTaskId = null;
        this.dragInsertAfter = false;
        this.dragDropOnto = false;
        row.classList.add("planner-row-dragging");
        document.body.style.userSelect = "none";
        document.body.style.setProperty("-webkit-user-select", "none");
        document.body.style.cursor = "grabbing";
        const offsetY = evt.clientY - rowRect.top;
        // Throttle drop zone calculations for better performance
        let lastTargetCheck = 0;
        const TARGET_CHECK_INTERVAL = 16; // ~60fps
        // Auto-scroll when dragging near viewport edges
        let autoScrollInterval = null;
        const AUTO_SCROLL_THRESHOLD = 80; // pixels from edge
        const AUTO_SCROLL_SPEED = 10; // pixels per frame
        const updateAutoScroll = (clientY) => {
            const viewportHeight = window.innerHeight;
            const scrollContainer = this.containerEl.querySelector('.planner-grid-content');
            if (!scrollContainer) {
                if (autoScrollInterval !== null) {
                    cancelAnimationFrame(autoScrollInterval);
                    autoScrollInterval = null;
                }
                return;
            }
            if (clientY < AUTO_SCROLL_THRESHOLD) {
                if (autoScrollInterval === null) {
                    const scroll = () => {
                        scrollContainer.scrollTop -= AUTO_SCROLL_SPEED;
                        autoScrollInterval = requestAnimationFrame(scroll);
                    };
                    autoScrollInterval = requestAnimationFrame(scroll);
                }
            }
            else if (clientY > viewportHeight - AUTO_SCROLL_THRESHOLD) {
                if (autoScrollInterval === null) {
                    const scroll = () => {
                        scrollContainer.scrollTop += AUTO_SCROLL_SPEED;
                        autoScrollInterval = requestAnimationFrame(scroll);
                    };
                    autoScrollInterval = requestAnimationFrame(scroll);
                }
            }
            else {
                if (autoScrollInterval !== null) {
                    cancelAnimationFrame(autoScrollInterval);
                    autoScrollInterval = null;
                }
            }
        };
        const onMove = (moveEvt) => {
            moveEvt.preventDefault();
            const y = moveEvt.clientY - offsetY;
            ghost.style.top = `${y}px`;
            updateAutoScroll(moveEvt.clientY);
            const now = Date.now();
            if (now - lastTargetCheck < TARGET_CHECK_INTERVAL)
                return;
            lastTargetCheck = now;
            const targetEl = document.elementFromPoint(moveEvt.clientX, moveEvt.clientY);
            const targetRow = targetEl?.closest("tr.planner-row");
            if (!targetRow || !targetRow.dataset.taskId) {
                indicator.style.display = "none";
                this.dragTargetTaskId = null;
                if (this.lastTargetRow) {
                    this.lastTargetRow.classList.remove("planner-row-drop-target", "planner-row-drop-onto");
                    this.lastTargetRow = null;
                }
                return;
            }
            const targetRect = targetRow.getBoundingClientRect();
            const relativeY = moveEvt.clientY - targetRect.top;
            const height = targetRect.height;
            const topZone = height * 0.25;
            const bottomZone = height * 0.75;
            let dropOnto = false;
            let before = false;
            if (relativeY < topZone) {
                before = true;
            }
            else if (relativeY > bottomZone) {
                before = false;
            }
            else {
                dropOnto = true;
            }
            this.dragTargetTaskId = targetRow.dataset.taskId;
            this.dragInsertAfter = !before;
            this.dragDropOnto = dropOnto;
            if (this.lastTargetRow !== targetRow) {
                if (this.lastTargetRow) {
                    this.lastTargetRow.classList.remove("planner-row-drop-target", "planner-row-drop-onto");
                }
                this.lastTargetRow = targetRow;
                targetRow.classList.add("planner-row-drop-target");
                if (dropOnto)
                    targetRow.classList.add("planner-row-drop-onto");
            }
            else {
                targetRow.classList.remove("planner-row-drop-target", "planner-row-drop-onto");
                targetRow.classList.add("planner-row-drop-target");
                if (dropOnto)
                    targetRow.classList.add("planner-row-drop-onto");
            }
            if (dropOnto) {
                indicator.style.opacity = "0";
                requestAnimationFrame(() => { indicator.style.display = "none"; });
            }
            else {
                if (indicator.style.display === "none") {
                    indicator.style.display = "block";
                    indicator.style.opacity = "0";
                    requestAnimationFrame(() => { indicator.style.opacity = "1"; });
                }
                indicator.style.left = `${targetRect.left}px`;
                indicator.style.width = `${targetRect.width}px`;
                indicator.style.height = "2px";
                indicator.style.top = before
                    ? `${targetRect.top - 1}px`
                    : `${targetRect.bottom - 1}px`;
                indicator.style.backgroundColor = "var(--interactive-accent)";
                indicator.style.border = "none";
                indicator.style.borderRadius = "0";
            }
        };
        const onUp = async (upEvt) => {
            upEvt.preventDefault();
            window.removeEventListener("pointermove", onMove, true);
            window.removeEventListener("pointerup", onUp, true);
            this.activeDragCleanup = null;
            if (autoScrollInterval !== null) {
                cancelAnimationFrame(autoScrollInterval);
                autoScrollInterval = null;
            }
            ghost.style.opacity = "0";
            indicator.style.opacity = "0";
            setTimeout(() => {
                ghost.remove();
                indicator.remove();
            }, 100);
            row.classList.remove("planner-row-dragging");
            document.body.style.userSelect = "";
            document.body.style.removeProperty("-webkit-user-select");
            document.body.style.cursor = "";
            if (this.lastTargetRow) {
                this.lastTargetRow.classList.remove("planner-row-drop-target", "planner-row-drop-onto");
                this.lastTargetRow = null;
            }
            const dragId = this.currentDragId;
            const targetId = this.dragTargetTaskId;
            const insertAfter = this.dragInsertAfter;
            const dropOnto = this.dragDropOnto;
            this.currentDragId = null;
            this.dragTargetTaskId = null;
            this.dragInsertAfter = false;
            this.dragDropOnto = false;
            if (dragId && targetId && dragId !== targetId) {
                await this.handleDrop(dragId, targetId, insertAfter, dropOnto);
            }
        };
        window.addEventListener("pointermove", onMove, true);
        window.addEventListener("pointerup", onUp, true);
        // Store cleanup in case view is closed mid-drag
        this.activeDragCleanup = () => {
            window.removeEventListener("pointermove", onMove, true);
            window.removeEventListener("pointerup", onUp, true);
            if (autoScrollInterval !== null) {
                cancelAnimationFrame(autoScrollInterval);
            }
            ghost.remove();
            indicator.remove();
            row.classList.remove("planner-row-dragging");
            document.body.style.userSelect = "";
            document.body.style.removeProperty("-webkit-user-select");
            document.body.style.cursor = "";
            if (this.lastTargetRow) {
                this.lastTargetRow.classList.remove("planner-row-drop-target", "planner-row-drop-onto");
                this.lastTargetRow = null;
            }
        };
    }
    async handleDrop(dragId, targetId, insertAfter, dropOnto = false) {
        // Save scroll position before drag-drop operations that will trigger re-render
        this.saveScrollPosition();
        const tasks = this.taskStore.getAll();
        const dragTask = tasks.find((t) => t.id === dragId);
        const targetTask = tasks.find((t) => t.id === targetId);
        if (!dragTask || !targetTask)
            return;
        if (dragTask.id === targetTask.id)
            return;
        // Prevent dropping onto own child (circular reference)
        if (dropOnto && dragTask.id === targetTask.parentId)
            return;
        // Prevent dropping parent onto its own descendant
        if (dropOnto && !dragTask.parentId) {
            const isDescendant = (taskId) => {
                const children = tasks.filter(t => t.parentId === taskId);
                if (children.some(c => c.id === targetTask.id))
                    return true;
                return children.some(c => isDescendant(c.id));
            };
            if (isDescendant(dragTask.id))
                return;
        }
        const ids = tasks.map((t) => t.id);
        // Recursive helper: collect all descendants (children, grandchildren, etc.)
        const getAllDescendants = (taskId) => {
            const descendants = [];
            const children = tasks.filter((t) => t.parentId === taskId);
            for (const child of children) {
                descendants.push(child.id);
                descendants.push(...getAllDescendants(child.id));
            }
            return descendants;
        };
        // Handle dropping onto a task (make it a child)
        if (dropOnto) {
            // If dragging a parent task, move it with all its descendants
            if (!dragTask.parentId) {
                const blockIds = [dragTask.id, ...getAllDescendants(dragTask.id)];
                // Remove block from current position
                const firstIdx = ids.indexOf(blockIds[0]);
                if (firstIdx === -1)
                    return;
                ids.splice(firstIdx, blockIds.length);
                // Find position: right after target task (as first child)
                const targetIndex = ids.indexOf(targetId);
                if (targetIndex === -1)
                    return;
                ids.splice(targetIndex + 1, 0, ...blockIds);
                // Update parent relationship for the dragged task only
                await this.taskStore.updateTask(dragId, { parentId: targetId });
                await this.taskStore.setOrder(ids);
                // Don't call render() - TaskStore subscription handles it
                return;
            }
            else {
                // Dragging a child task - move just this task
                const fromIndex = ids.indexOf(dragId);
                if (fromIndex === -1)
                    return;
                ids.splice(fromIndex, 1);
                // Find position: right after target task (as first child)
                const targetIndex = ids.indexOf(targetId);
                if (targetIndex === -1)
                    return;
                ids.splice(targetIndex + 1, 0, dragId);
                // Update parent relationship
                await this.taskStore.updateTask(dragId, { parentId: targetId });
                await this.taskStore.setOrder(ids);
                // Don't call render() - TaskStore subscription handles it
                return;
            }
        }
        // Parent drag: move parent + all descendants as a contiguous block
        if (!dragTask.parentId) {
            const blockIds = [dragTask.id, ...getAllDescendants(dragTask.id)];
            // If target is inside the same block, ignore
            if (blockIds.includes(targetTask.id))
                return;
            const targetRootId = targetTask.parentId || targetTask.id;
            // If dropping onto one of own children, ignore
            if (blockIds.includes(targetRootId))
                return;
            // Remove block from ids
            const firstIdx = ids.indexOf(blockIds[0]);
            if (firstIdx === -1)
                return;
            ids.splice(firstIdx, blockIds.length);
            // Find target root index in the remaining list
            let targetRootIndex = ids.indexOf(targetRootId);
            if (targetRootIndex === -1) {
                targetRootIndex = ids.length;
            }
            // If inserting after, move index to after the entire target block (including all descendants)
            if (insertAfter && targetRootIndex < ids.length) {
                const targetDescendants = new Set(getAllDescendants(targetRootId));
                let endIndex = targetRootIndex;
                for (let i = targetRootIndex + 1; i < ids.length; i++) {
                    if (targetDescendants.has(ids[i])) {
                        endIndex = i;
                    }
                    else {
                        break;
                    }
                }
                targetRootIndex = endIndex + 1;
            }
            ids.splice(targetRootIndex, 0, ...blockIds);
            await this.taskStore.setOrder(ids);
            // Don't call render() - TaskStore subscription handles it
            return;
        }
        // Child drag: move single subtask and update hierarchy if needed
        const fromIndex = ids.indexOf(dragId);
        if (fromIndex === -1)
            return;
        ids.splice(fromIndex, 1);
        let insertIndex = ids.indexOf(targetId);
        if (insertIndex === -1) {
            insertIndex = ids.length;
        }
        else if (insertAfter) {
            insertIndex += 1;
        }
        ids.splice(insertIndex, 0, dragId);
        // Determine new parent based on drop location
        let newParentId = null;
        // If dropping on/near the target task
        if (targetTask.parentId) {
            // Target is a child - use target's parent
            newParentId = targetTask.parentId;
        }
        else {
            // Target is a root task
            if (insertAfter) {
                // Dropping after a root - check if there's a task after target
                // If next task is a child of target, adopt target as parent
                // Otherwise, become a root
                const targetIndex = ids.indexOf(targetId);
                if (targetIndex !== -1 && targetIndex + 1 < ids.length) {
                    const nextTaskId = ids[targetIndex + 1];
                    const nextTask = tasks.find(t => t.id === nextTaskId);
                    if (nextTask?.parentId === targetId) {
                        // Inserting as first child of target
                        newParentId = targetId;
                    }
                    // else: becomes root (newParentId stays null)
                }
                // else: end of list, becomes root
            }
            else {
                // Dropping before a root - becomes root
                newParentId = null;
            }
        }
        // Update the task's parent if it changed
        if (dragTask.parentId !== newParentId) {
            await this.taskStore.updateTask(dragId, { parentId: newParentId });
        }
        await this.taskStore.setOrder(ids);
        // Don't call render() - TaskStore subscription handles it
    }
    // ---------------------------------------------------------------------------
    // Microsoft Planner style pills
    // ---------------------------------------------------------------------------
    createPill(type, value, container) {
        const pill = container.createEl("span");
        const v = value.toLowerCase().replace(/\s+/g, "-");
        pill.className =
            type === "priority"
                ? `priority-pill priority-${v}`
                : `status-pill status-${v}`;
        pill.textContent = value;
        return pill;
    }
    createStatusPill(value, container) {
        const pill = container.createEl("span", {
            cls: "status-pill",
            text: lrpText(value)
        });
        // Find the status color
        const settings = this.plugin.settings;
        const availableStatuses = settings.availableStatuses || [];
        const status = availableStatuses.find((s) => s.name === value);
        if (status) {
            pill.style.backgroundColor = status.color;
        }
        return pill;
    }
    createPriorityPill(value, container) {
        const pill = container.createEl("span", {
            cls: "priority-pill",
            text: lrpText(value)
        });
        // Find the priority color
        const settings = this.plugin.settings;
        const availablePriorities = settings.availablePriorities || [];
        const priority = availablePriorities.find((p) => p.name === value);
        if (priority) {
            pill.style.backgroundColor = priority.color;
        }
        return pill;
    }
    // ---------------------------------------------------------------------------
    // Dependency validation helpers
    // ---------------------------------------------------------------------------
    checkDependencyViolations(task) {
        const violations = [];
        if (!task.dependencies || task.dependencies.length === 0)
            return violations;
        const allTasks = this.taskStore.getAll();
        for (const dep of task.dependencies) {
            const predecessor = allTasks.find(t => t.id === dep.predecessorId);
            if (!predecessor) {
                violations.push(`Predecessor task not found`);
                continue;
            }
            const taskStartDate = task.startDate ? new Date(task.startDate) : null;
            const taskDueDate = task.dueDate ? new Date(task.dueDate) : null;
            const predStartDate = predecessor.startDate ? new Date(predecessor.startDate) : null;
            const predDueDate = predecessor.dueDate ? new Date(predecessor.dueDate) : null;
            switch (dep.type) {
                case "FS": // Finish-to-Start: Task can't start until predecessor finishes
                    if (taskStartDate && predDueDate && taskStartDate < predDueDate) {
                        violations.push(`FS: Cannot start before "${predecessor.title}" finishes`);
                    }
                    if (!predecessor.completed && task.completed) {
                        violations.push(`FS: "${predecessor.title}" must be completed first`);
                    }
                    break;
                case "SS": // Start-to-Start: Task can't start until predecessor starts
                    if (taskStartDate && predStartDate && taskStartDate < predStartDate) {
                        violations.push(`SS: Cannot start before "${predecessor.title}" starts`);
                    }
                    break;
                case "FF": // Finish-to-Finish: Task can't finish until predecessor finishes
                    if (taskDueDate && predDueDate && taskDueDate < predDueDate) {
                        violations.push(`FF: Cannot finish before "${predecessor.title}" finishes`);
                    }
                    if (task.completed && !predecessor.completed) {
                        violations.push(`FF: "${predecessor.title}" must be completed first`);
                    }
                    break;
                case "SF": // Start-to-Finish: Task can't finish until predecessor starts (rare)
                    if (taskDueDate && predStartDate && taskDueDate < predStartDate) {
                        violations.push(`SF: Cannot finish before "${predecessor.title}" starts`);
                    }
                    break;
            }
        }
        return violations;
    }
    createEditableTextSpan(container, value, onSave) {
        const span = container.createEl("span", { text: value });
        span.classList.add("planner-editable");
        const openEditor = () => {
            // Mark that we're editing to prevent re-renders
            this.isEditingInline = true;
            const input = container.createEl("input", {
                attr: { type: "text" },
            });
            input.value = value;
            input.classList.add("planner-input");
            // Smooth fade-in transition for input
            input.style.opacity = "0";
            span.replaceWith(input);
            requestAnimationFrame(() => {
                input.style.opacity = "1";
                input.focus();
                input.select();
            });
            const save = async () => {
                const newValue = input.value.trim();
                // Create new span with updated value immediately (optimistic update)
                const newSpan = container.createEl("span", { text: newValue });
                newSpan.classList.add("planner-editable");
                newSpan.onclick = openEditor;
                // Smooth fade transition
                input.style.opacity = "0";
                newSpan.style.opacity = "0";
                setTimeout(() => {
                    input.replaceWith(newSpan);
                    requestAnimationFrame(() => {
                        newSpan.style.opacity = "1";
                    });
                }, 150);
                // Save in background
                await onSave(newValue);
                // Re-enable renders after a brief delay to ensure smooth transition completes
                setTimeout(() => {
                    this.isEditingInline = false;
                    // Trigger a render to sync any other changes
                    this.render();
                }, 200);
            };
            const cancel = () => {
                // Re-enable renders immediately on cancel
                this.isEditingInline = false;
                // Smooth fade transition on cancel
                input.style.opacity = "0";
                setTimeout(() => {
                    input.replaceWith(span);
                    span.style.opacity = "1";
                }, 150);
            };
            // Guard prevents onblur (fired when replaceWith removes the input) from double-saving
            let saveInProgress = false;
            input.onblur = () => { if (!saveInProgress)
                void save(); };
            input.onkeydown = (e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    saveInProgress = true;
                    void save();
                }
                if (e.key === "Escape") {
                    e.preventDefault();
                    cancel();
                }
            };
        };
        span.onclick = openEditor;
        return span;
    }
    createEditableSelectCell(container, value, options, onSave, renderDisplay) {
        let current = value;
        const setupDisplay = () => {
            container.empty();
            const el = renderDisplay
                ? renderDisplay(current, container)
                : container.createEl("span", { text: current });
            el.classList.add("planner-editable");
            el.onclick = openEditor;
        };
        const openEditor = () => {
            container.empty();
            const select = container.createEl("select");
            select.classList.add("planner-select");
            options.forEach((opt) => {
                const optionEl = select.createEl("option", { text: renderDisplay ? lrpText(opt) : opt, value: opt });
                if (opt === current)
                    optionEl.selected = true;
            });
            select.focus();
            // Guard: onchange fires first, then container.empty() during render
            // detaches the select causing a second onblur. Without the guard we
            // get a redundant updateTask + a stale-DOM scroll position read.
            let saved = false;
            const save = async () => {
                if (saved)
                    return;
                saved = true;
                const newValue = select.value;
                await onSave(newValue);
                // Don't call setupDisplay() here - let onSave (which calls this.render()) 
                // completely rebuild the grid with fresh data from the store
            };
            select.onblur = () => void save();
            select.onchange = () => void save();
        };
        setupDisplay();
    }
    // ---------------------------------------------------------------------------
    // Planner-style date-only editor with MM/DD/YYYY display
    // ---------------------------------------------------------------------------
    createEditableDateOnlyCell(container, value, onSave, applyConditionalFormatting = false) {
        // Normalize to YYYY-MM-DD if we were given an ISO datetime
        let rawValue = value || "";
        if (rawValue.includes("T")) {
            rawValue = rawValue.slice(0, 10);
        }
        const isEmpty = !rawValue;
        const formatPlanner = (dateStr) => {
            if (!dateStr)
                return "Set date";
            const parts = dateStr.split("-");
            if (parts.length !== 3)
                return "Set date";
            const [y, m, d] = parts;
            // Use the configured date format
            const dateFormat = this.plugin.settings.dateFormat || "iso";
            switch (dateFormat) {
                case "iso":
                    return `${y}-${m}-${d}`;
                case "us":
                    return `${m}/${d}/${y}`;
                case "uk":
                    return `${d}/${m}/${y}`;
                default:
                    return `${m}/${d}/${y}`;
            }
        };
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const getCompareDate = (dateStr) => {
            if (!dateStr)
                return null;
            const parts = dateStr.split("-");
            if (parts.length !== 3)
                return null;
            const [y, m, d] = parts;
            const dt = new Date(Number(y), Number(m) - 1, Number(d));
            dt.setHours(0, 0, 0, 0);
            return dt;
        };
        let pillClass = "planner-date-pill-neutral";
        if (applyConditionalFormatting && !isEmpty) {
            const d = getCompareDate(rawValue);
            if (d) {
                const cmp = d.getTime() - today.getTime();
                if (cmp < 0) {
                    pillClass = "planner-date-pill-overdue"; // red
                }
                else if (cmp === 0) {
                    pillClass = "planner-date-pill-today"; // blue
                }
            }
        }
        const span = container.createEl("span", {
            text: formatPlanner(rawValue),
        });
        span.classList.add("planner-editable", "planner-date-pill", pillClass);
        if (isEmpty) {
            span.style.opacity = "0.6";
        }
        span.onclick = () => {
            const input = container.createEl("input", {
                attr: { type: "date" },
            });
            input.classList.add("planner-date");
            if (!isEmpty) {
                input.value = rawValue; // YYYY-MM-DD
            }
            span.remove();
            input.focus();
            // Guard: container.empty() during render detaches the date input,
            // firing a second onblur after the first save already ran.
            let saved = false;
            const save = async () => {
                if (saved)
                    return;
                saved = true;
                const newRaw = input.value; // YYYY-MM-DD or ""
                await onSave(newRaw);
                rawValue = newRaw;
                const newIsEmpty = !rawValue;
                input.replaceWith(span);
                span.setText(formatPlanner(rawValue));
                // Reset classes
                span.className = "planner-editable planner-date-pill";
                span.style.opacity = newIsEmpty ? "0.6" : "1";
                if (newIsEmpty) {
                    span.classList.add("planner-date-pill-neutral");
                }
                else {
                    const d = getCompareDate(rawValue);
                    if (applyConditionalFormatting && d) {
                        if (d.getTime() < today.getTime()) {
                            span.classList.add("planner-date-pill-overdue");
                        }
                        else if (d.getTime() === today.getTime()) {
                            span.classList.add("planner-date-pill-today");
                        }
                        else {
                            span.classList.add("planner-date-pill-neutral");
                        }
                    }
                    else {
                        span.classList.add("planner-date-pill-neutral");
                    }
                }
            };
            input.onblur = () => void save();
            input.onkeydown = (e) => {
                if (e.key === "Enter") {
                    void save();
                }
            };
        };
    }
    // ---------------------------------------------------------------------------
    // Column visibility
    // ---------------------------------------------------------------------------
    getColumnDefinitions() {
        const allColumns = [
            { key: "drag", label: lrpText(""), hideable: false, reorderable: false },
            { key: "number", label: lrpText("#"), hideable: false, reorderable: false },
            { key: "check", label: lrpText(""), hideable: false, reorderable: false },
            { key: "title", label: lrpText("Title"), hideable: true, reorderable: true },
            { key: "status", label: lrpText("Status"), hideable: true, reorderable: true },
            { key: "priority", label: lrpText("Priority"), hideable: true, reorderable: true },
            { key: "bucket", label: lrpText("Bucket"), hideable: true, reorderable: true },
            { key: "tags", label: lrpText("Tags"), hideable: true, reorderable: true },
            { key: "dependencies", label: lrpText("Deps"), hideable: true, reorderable: true },
            { key: "completionWeek", label: "完成周", hideable: true, reorderable: true },
            { key: "created", label: lrpText("Created"), hideable: true, reorderable: true },
            { key: "modified", label: lrpText("Modified"), hideable: true, reorderable: true },
            { key: "percentComplete", label: lrpText("% Complete"), hideable: true, reorderable: true },
            { key: "duration", label: lrpText("Duration"), hideable: true, reorderable: true },
            { key: "costEstimate", label: lrpText("Est. Cost"), hideable: true, reorderable: true },
            { key: "costActual", label: lrpText("Actual Cost"), hideable: true, reorderable: true },
        ];
        const leadingKeys=["completionWeek","title","bucket","duration"];
        const leading=allColumns.filter(c=>leadingKeys.includes(c.key)).sort((a,b)=>leadingKeys.indexOf(a.key)-leadingKeys.indexOf(b.key));
        const arrange=columns=>[...columns.filter(c=>!c.reorderable),...leading,...columns.filter(c=>c.reorderable && !leadingKeys.includes(c.key))];
        // Apply custom column order if available
        if (this.columnOrder.length > 0) {
            // Separate non-reorderable columns (drag, number, check)
            const nonReorderable = allColumns.filter(c => !c.reorderable);
            const reorderable = allColumns.filter(c => c.reorderable);
            // Sort reorderable columns by custom order
            const orderedReorderable = this.columnOrder
                .map(key => reorderable.find(c => c.key === key))
                .filter(c => c !== undefined);
            // Add any new columns that aren't in the saved order
            const missingColumns = reorderable.filter(c => !this.columnOrder.includes(c.key));
            return arrange([...nonReorderable, ...orderedReorderable, ...missingColumns]);
        }
        return arrange(allColumns);
    }
    isColumnVisible(key) {
        if (NON_HIDEABLE_COLUMNS.has(key))
            return true;
        const stored = this.columnVisibility[key];
        return stored !== false;
    }
    toggleColumnVisibility(key) {
        if (NON_HIDEABLE_COLUMNS.has(key))
            return;
        const current = this.columnVisibility[key];
        this.columnVisibility[key] = current === false ? true : false;
        this.saveGridViewSettings();
        this.render();
    }
    // ---------------------------------------------------------------------------
    // Column resizing + auto-fit
    // ---------------------------------------------------------------------------
    attachColumnResizer(th, columnKey, table, columnIndex) {
        const handle = th.createDiv("planner-col-resizer");
        handle.style.position = "absolute";
        handle.style.top = "0";
        handle.style.right = "-3px";
        handle.style.width = "6px";
        handle.style.cursor = "col-resize";
        handle.style.userSelect = "none";
        handle.style.height = "100%";
        let startX = 0;
        let startWidth = 0;
        const onMouseMove = (e) => {
            const delta = e.clientX - startX;
            const newWidth = Math.max(60, startWidth + delta);
            th.style.width = `${newWidth}px`;
        };
        const onMouseUp = () => {
            window.removeEventListener("mousemove", onMouseMove);
            window.removeEventListener("mouseup", onMouseUp);
            this.activeResizeCleanup = null;
            document.body.style.cursor = "";
            const finalWidth = th.offsetWidth;
            this.columnWidths[columnKey] = finalWidth;
            this.saveGridViewSettings();
        };
        handle.addEventListener("mousedown", (e) => {
            e.preventDefault();
            e.stopPropagation();
            startX = e.clientX;
            startWidth = th.offsetWidth;
            document.body.style.cursor = "col-resize";
            window.addEventListener("mousemove", onMouseMove);
            window.addEventListener("mouseup", onMouseUp);
            // Store cleanup in case view is closed mid-resize
            this.activeResizeCleanup = () => {
                window.removeEventListener("mousemove", onMouseMove);
                window.removeEventListener("mouseup", onMouseUp);
                document.body.style.cursor = "";
            };
        });
        // Double-click on the handle: auto-fit
        handle.addEventListener("dblclick", (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.autoFitColumn(th, columnKey, table, columnIndex);
        });
    }
    autoFitColumn(th, columnKey, table, columnIndex) {
        let maxWidth = th.offsetWidth;
        const rows = Array.from(table.querySelectorAll("tr"));
        for (const row of rows) {
            const cell = row.children[columnIndex];
            if (!cell)
                continue;
            const cellWidth = cell.getBoundingClientRect().width;
            if (cellWidth > maxWidth)
                maxWidth = cellWidth;
        }
        th.style.width = `${maxWidth}px`;
        this.columnWidths[columnKey] = maxWidth;
        this.saveGridViewSettings();
    }
    // ---------------------------------------------------------------------------
    // Column drag and drop for reordering
    // ---------------------------------------------------------------------------
    setupColumnDrag(th, columnKey, headerRow) {
        // Drag start
        th.ondragstart = (e) => {
            this.draggedColumnKey = columnKey;
            th.classList.add("planner-column-dragging");
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", columnKey);
        };
        // Drag end
        th.ondragend = () => {
            this.draggedColumnKey = null;
            th.classList.remove("planner-column-dragging");
            // Remove all dragover states
            document.querySelectorAll(".planner-column-dragover").forEach(el => {
                el.classList.remove("planner-column-dragover");
            });
        };
        // Drag over - allow drop
        th.ondragover = (e) => {
            if (!this.draggedColumnKey)
                return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = "move";
            if (this.draggedColumnKey !== columnKey) {
                th.classList.add("planner-column-dragover");
            }
        };
        // Drag leave
        th.ondragleave = (e) => {
            if (!this.draggedColumnKey)
                return;
            // Only remove highlight if we're actually leaving the column
            const rect = th.getBoundingClientRect();
            const x = e.clientX;
            const y = e.clientY;
            if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) {
                th.classList.remove("planner-column-dragover");
            }
        };
        // Drop - reorder columns
        th.ondrop = async (e) => {
            if (!this.draggedColumnKey)
                return;
            e.preventDefault();
            e.stopPropagation();
            th.classList.remove("planner-column-dragover");
            const draggedKey = this.draggedColumnKey;
            const targetKey = columnKey;
            if (draggedKey === targetKey)
                return;
            // Get all reorderable columns
            const allColumns = this.getColumnDefinitions();
            const reorderableColumns = allColumns.filter((c) => c.reorderable);
            // Initialize columnOrder if empty, or sync missing columns
            if (this.columnOrder.length === 0) {
                this.columnOrder = reorderableColumns.map(c => c.key);
            }
            else {
                const missing = reorderableColumns
                    .map(c => c.key)
                    .filter(k => !this.columnOrder.includes(k));
                if (missing.length > 0) {
                    this.columnOrder.push(...missing);
                }
            }
            // Find indices in the order array
            const draggedIndex = this.columnOrder.indexOf(draggedKey);
            const targetIndex = this.columnOrder.indexOf(targetKey);
            if (draggedIndex === -1 || targetIndex === -1)
                return;
            // Reorder columns array
            const newOrder = [...this.columnOrder];
            const [draggedColumn] = newOrder.splice(draggedIndex, 1);
            newOrder.splice(targetIndex, 0, draggedColumn);
            this.columnOrder = newOrder;
            // Save new order and re-render
            this.saveGridViewSettings();
            this.render();
        };
    }
    // ---------------------------------------------------------------------------
    // Persist / load grid-view-specific settings (sort + column widths)
    // ---------------------------------------------------------------------------
    loadGridViewSettings() {
        const settings = this.plugin.settings;
        if (!settings)
            return;
        if (settings.gridViewColumnWidths) {
            this.columnWidths = { ...settings.gridViewColumnWidths };
        }
        if (settings.gridViewVisibleColumns) {
            this.columnVisibility = { ...settings.gridViewVisibleColumns };
        }
        if (settings.gridViewColumnOrder) {
            this.columnOrder = [...settings.gridViewColumnOrder];
        }
        // Ensure columnOrder includes ALL reorderable columns (handles newly added columns)
        const allDefs = this.getColumnDefinitions();
        if (this.columnOrder.length > 0) {
            const reorderableKeys = allDefs.filter(c => c.reorderable).map(c => c.key);
            const missing = reorderableKeys.filter(k => !this.columnOrder.includes(k));
            if (missing.length > 0) {
                this.columnOrder.push(...missing);
            }
        }
        // Ensure non-hideable columns stay visible and defaults exist for new columns
        allDefs.forEach((col) => {
            if (!col.hideable || NON_HIDEABLE_COLUMNS.has(col.key)) {
                this.columnVisibility[col.key] = true;
            }
            else if (this.columnVisibility[col.key] === undefined) {
                this.columnVisibility[col.key] = true;
            }
        });
        // Always use Manual sort for drag and drop - ignore saved sortKey
        this.currentFilters.sortKey = "Manual";
        if (settings.gridViewSortDirection) {
            this.currentFilters.sortDirection =
                settings.gridViewSortDirection === "desc" ? "desc" : "asc";
        }
    }
    saveGridViewSettings() {
        const settings = this.plugin.settings;
        settings.gridViewColumnWidths = { ...this.columnWidths };
        settings.gridViewSortKey = this.currentFilters.sortKey;
        settings.gridViewSortDirection = this.currentFilters.sortDirection;
        settings.gridViewVisibleColumns = { ...this.columnVisibility };
        settings.gridViewColumnOrder = [...this.columnOrder];
        void this.plugin.saveSettings();
    }
    // ---------------------------------------------------------------------------
    // Tags rendering
    // ---------------------------------------------------------------------------
    renderTaskTags(cell, task) {
        const settings = this.plugin.settings;
        const availableTags = settings.availableTags || [];
        const projectId = this.plugin.settings?.activeProjectId;
        const inheritedIds = new Set(getLrpProjectTags(settings,projectId).map(tag=>tag.id));
        const ownTags = task.tags || [];
        const taskTags = [...new Set([...inheritedIds,...ownTags])];
        // Make cell clickable to open tag selector
        cell.classList.add("planner-tags-cell-interactive");
        cell.style.cursor = "pointer";
        const tagsContainer = cell.createDiv("planner-tags-badges");
        // Display existing tags with remove buttons
        if (taskTags.length > 0) {
            taskTags.forEach((tagId) => {
                const tag = availableTags.find((t) => t.id === tagId);
                if (tag) {
                    const badge = tagsContainer.createDiv({
                        cls: "planner-tag-badge-small planner-tag-badge-grid",
                        text: tag.name
                    });
                    badge.style.backgroundColor = tag.color;
                    if (inheritedIds.has(tagId)) {
                        badge.classList.add('planner-tag-inherited');
                        badge.title = '来自项目标签';
                    }
                    else {
                        const removeBtn = badge.createEl("span", {
                            cls: "planner-tag-remove-grid",
                            text: lrpText("×")
                        });
                        removeBtn.onclick = async (e) => {
                            e.stopPropagation();
                            const newTags = ownTags.filter(id => id !== tagId);
                            await this.taskStore.updateTask(task.id, { tags: newTags });
                            // Don't call render() - TaskStore subscription handles it
                        };
                    }
                }
            });
        }
        else {
            tagsContainer.createEl("span", {
                text: lrpText("—"),
                cls: "planner-empty-cell"
            });
        }
        // Click on cell to add tags
        cell.onclick = (e) => {
            e.stopPropagation();
            // Find unassigned tags
            const unassignedTags = availableTags.filter((t) => !taskTags.includes(t.id));
            if (unassignedTags.length === 0) {
                return; // All tags already assigned
            }
            // Create menu
            const menu = new obsidian.Menu();
            unassignedTags.forEach((tag) => {
                menu.addItem((item) => {
                    item.setTitle(tag.name);
                    // Add color indicator via menu item DOM
                    const dom = item.dom;
                    const iconEl = dom?.querySelector(".menu-item-icon");
                    if (iconEl) {
                        iconEl.style.backgroundColor = tag.color;
                        iconEl.style.borderRadius = "3px";
                        iconEl.style.width = "12px";
                        iconEl.style.height = "12px";
                    }
                    item.onClick(async () => {
                        const newTags = [...ownTags, tag.id];
                        await this.taskStore.updateTask(task.id, { tags: newTags });
                        // Don't call render() - TaskStore subscription handles it
                    });
                });
            });
            menu.showAtMouseEvent(e);
        };
    }
}
GridView.ROW_BATCH_SIZE = 100;


const LRP_BUCKET_PALETTE = ["#d9c4e8", "#c6cdec", "#c5d9e7", "#c8ddd5", "#e6cbd9", "#dfd0eb", "#e4d7c5"];
function bucketColorHue(color) {
    if (!/^#[0-9a-f]{6}$/i.test(color || "")) return null;
    const [r,g,b] = [1,3,5].map(i => parseInt(color.slice(i,i+2),16)/255);
    const max=Math.max(r,g,b), min=Math.min(r,g,b), d=max-min;
    if (!d) return null;
    let h=max===r ? (g-b)/d : max===g ? (b-r)/d+2 : (r-g)/d+4;
    return (h*60+360)%360;
}
function bucketColorsAreSimilar(a,b) {
    if (a===b) return true;
    const ha=bucketColorHue(a), hb=bucketColorHue(b);
    if (ha===null || hb===null) return false;
    const distance=Math.abs(ha-hb);
    return Math.min(distance,360-distance)<45;
}
function chooseBucketColor(buckets,neighbors,random=Math.random) {
    const distinct=LRP_BUCKET_PALETTE.filter(color => neighbors.every(b => !b?.color || !bucketColorsAreSimilar(color,b.color)));
    const used=new Set(buckets.map(b=>b.color));
    const unused=distinct.filter(color=>!used.has(color));
    const colors=unused.length ? unused : distinct.length ? distinct : LRP_BUCKET_PALETTE;
    return colors[Math.min(colors.length-1,Math.floor(random()*colors.length))];
}
function makePersonalBucket(buckets, random = Math.random, id = crypto.randomUUID(), neighbors = [buckets.at(-1)]) {
    const weekNumbers = buckets.map(b => {
        const match = b.name.match(/第\s*(\d+)\s*周|Week\s*(\d+)/i);
        return match ? Number(match[1] || match[2]) : 0;
    });
    const next = Math.max(0, ...weekNumbers) + 1;
    return {id, name: `第${next}周`, color: chooseBucketColor(buckets,neighbors,random)};
}
function getLrpBoardWeekColors(buckets) {
    const colors = new Map();
    const used = new Set(buckets.filter(bucket=>bucket.colorMode==="manual" && bucket.color).map(bucket=>bucket.color.toLowerCase()));
    // Use each week's stable ID to vary the choice without changing colors on refresh.
    for (const [index,bucket] of buckets.entries()) {
        const manual = bucket.colorMode==="manual" && bucket.color;
        if (manual) {
            colors.set(bucket.id,manual);
            continue;
        }
        const previous = colors.get(buckets[index-1]?.id);
        const next = buckets[index+1];
        const nextManual = next?.colorMode==="manual" ? next.color : null;
        const distinct = LRP_PROJECT_COLORS.filter(color=>color!==previous?.toLowerCase() && color!==nextManual?.toLowerCase());
        const unused = distinct.filter(color=>!used.has(color));
        const available = unused.length ? unused : distinct;
        const contrast = available.filter(color=>!bucketColorsAreSimilar(color,previous) && !bucketColorsAreSimilar(color,nextManual));
        const choices = contrast.length ? contrast : available;
        let seed = 0;
        for (const char of bucket.id) seed = (Math.imul(seed,31) + char.charCodeAt(0)) >>> 0;
        const color = choices[seed % choices.length];
        colors.set(bucket.id,color);
        used.add(color);
    }
    return colors;
}
function getBoardPageSize(width) { return width >= 1000 ? 3 : 2; }
function getBoardLayout(totalWidth,visibleWeeks) {
    const visible=visibleWeeks===2 ? 2 : totalWidth>=1280 ? 3 : 2;
    return {visible, columnWidth:Math.max(0,(totalWidth-40-visible*16)/(visible+1))};
}
function createPersonalTag(settings,name,color,id=crypto.randomUUID()) {
    const clean=name.trim();
    if (!clean) return null;
    settings.availableTags ||= [];
    const existing=settings.availableTags.find(tag=>tag.name.toLocaleLowerCase()===clean.toLocaleLowerCase());
    if (existing) return existing;
    const tag={id,name:clean,color};
    settings.availableTags.push(tag);
    return tag;
}

// Project-level tags are inherited by every task in the project at render time (no task data is rewritten).
function getLrpProjectTags(settings,projectId) {
    const project=(settings.projects || []).find(item=>item.id===projectId);
    const ids=project?.tags || [];
    if(!ids.length)return [];
    const available=settings.availableTags || [];
    return ids.map(id=>available.find(tag=>tag.id===id)).filter(Boolean);
}
function getLrpTaskTagIds(settings,task,projectId) {
    const inherited=getLrpProjectTags(settings,projectId).map(tag=>tag.id);
    return [...new Set([...inherited,...(task?.tags || [])])];
}
class LrpProjectTagModal extends obsidian.Modal {
    constructor(plugin,project,tag,onSaved) {
        super(plugin.app);
        this.plugin=plugin;this.project=project;this.onSaved=onSaved;
    }
    onOpen() {
        this.renderBody();
        if(this.modalEl)this.modalEl.style.width='min(500px,92vw)';
    }
    async notifySaved() {
        try{if(this.onSaved)await this.onSaved();}
        catch(error){console.error(error);}
    }
    renderBody() {
        const content=this.contentEl;content.empty();
        content.classList?.add?.('lrp-project-tag-modal');
        content.createEl('h2',{text:'项目标签'});
        const settings=this.plugin.settings;
        const availableTags=settings.availableTags || [];
        const projectTags=getLrpProjectTags(settings,this.project.id);
        const tagContainer=content.createDiv('planner-tag-container');
        const assignedTagsDiv=tagContainer.createDiv('planner-assigned-tags');
        if(!projectTags.length){
            assignedTagsDiv.createEl('span',{text:lrpText('No tags assigned'),cls:'planner-no-tags'});
        }
        else{
            for(const tag of projectTags){
                const badge=assignedTagsDiv.createDiv({cls:'planner-tag-badge',text:tag.name});
                badge.style.backgroundColor=tag.color;
                const removeBtn=badge.createEl('span',{cls:'planner-tag-remove',text:lrpText('×')});
                removeBtn.onclick=async()=>{
                    const previousTags=[...(this.project.tags || [])];
                    this.project.tags=previousTags.filter(id=>id!==tag.id);
                    try{await this.plugin.saveSettings();this.renderBody();await this.notifySaved();}
                    catch(error){this.project.tags=previousTags;new obsidian.Notice('移除标签失败，请重试');console.error(error);}
                };
            }
        }
        const addTagDiv=tagContainer.createDiv('planner-add-tag');
        const select=addTagDiv.createEl('select',{cls:'planner-tag-select'});
        select.createEl('option',{text:lrpText('Add tag...'),value:''});
        for(const tag of availableTags){
            if(!projectTags.some(item=>item.id===tag.id))select.createEl('option',{text:tag.name,value:tag.id});
        }
        select.onchange=async()=>{
            if(!select.value)return;
            const previousTags=[...(this.project.tags || [])];
            this.project.tags=[...new Set([...previousTags,select.value])];
            try{await this.plugin.saveSettings();this.renderBody();await this.notifySaved();}
            catch(error){this.project.tags=previousTags;new obsidian.Notice('添加标签失败，请重试');console.error(error);}
        };
        const form=tagContainer.createDiv('lrp-inline-tag-create');
        const nameInput=form.createEl('input',{attr:{type:'text',placeholder:'新标签名称','aria-label':'新标签名称'}});
        const colorInput=form.createEl('input',{attr:{type:'color','aria-label':'标签颜色'}});
        const palette=LRP_BUCKET_PALETTE || ['#d9c4e8'];
        colorInput.value=palette[availableTags.length % palette.length];
        const createButton=form.createEl('button',{text:'创建并添加'});
        let pending=false;
        const create=async()=>{
            if(pending)return;
            const clean=nameInput.value.trim();
            if(!clean){nameInput.focus?.();return;}
            pending=true;createButton.disabled=true;
            const previousAvailable=(settings.availableTags || []).map(tag=>({...tag}));
            const previousProject=[...(this.project.tags || [])];
            try{
                const tag=createPersonalTag(settings,clean,colorInput.value);
                this.project.tags=[...new Set([...(this.project.tags || []),tag.id])];
                await this.plugin.saveSettings();
                this.renderBody();await this.notifySaved();
            }
            catch(error){
                settings.availableTags=previousAvailable;
                this.project.tags=previousProject;
                new obsidian.Notice('创建标签失败，请重试');
                console.error(error);
            }
            finally{pending=false;createButton.disabled=false;}
        };
        createButton.onclick=create;
        nameInput.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();void create();}};
        const actions=content.createDiv('lrp-new-project-actions');
        actions.createEl('button',{text:'完成',cls:'mod-cta',attr:{type:'button'}}).onclick=()=>this.close();
    }
    onClose(){this.contentEl.empty();}
}
function clampBoardStart(index, count, visible) { return Math.max(0, Math.min(index, Math.max(0, count - visible))); }

const VIEW_TYPE_BOARD = "lrp-program-board-view";
class BoardView extends obsidian.ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.unsubscribe = null;
        this.draggedTaskId = null;
        this.draggedBucketId = null;
        this.dropTargetCardId = null;
        this.dropPosition = null;
        this.buckets = [];
        this.completedSectionsCollapsed = {};
        // Filters
        this.currentFilters = {
            priority: "All",
            search: ""
        };
        // Scroll preservation
        this.savedBoardScrollLeft = null;
        this.savedColumnScrollTops = new Map();
        // Render guard: prevents overlapping async renders that corrupt scroll state
        this.isRendering = false;
        this.renderPending = false;
        this.renderVersion = 0; // Monotonic counter — only the latest render restores scroll
        this.lastHighlightedCard = null;
        this.clipboardTask = null;
        this.boardStartIndex = 0;
        this.boardResizeObserver = null;
        this.plugin = plugin;
        this.taskStore = plugin.taskStore;
    }
    getViewType() {
        return VIEW_TYPE_BOARD;
    }
    getDisplayText() {
        return lrpText("Board View");
    }
    getIcon() {
        return "layout-grid";
    }
    async onOpen() {
        this.lrpClosed=false;
        await this.taskStore.ensureLoaded();
        this.unsubscribe = this.taskStore.subscribe(() => this.render());
        await this.initializeBuckets();
        this.render();
    }
    async onClose() {
        this.lrpClosed=true;
        this.renderVersion++;
        this.boardResizeObserver?.disconnect();
        this.containerEl.empty();
        if (this.unsubscribe) {
            this.unsubscribe();
            this.unsubscribe = null;
        }
    }
    isParentTask(taskId, allTasks) {
        // A task is a parent if any other task has this task's ID as their parentId
        return allTasks.some(t => t.parentId === taskId);
    }
    filterLeafTasks(tasks) {
        // Only return tasks that are not parents (leaf tasks only)
        const allTasks = this.taskStore.getAll();
        return tasks.filter(t => !this.isParentTask(t.id, allTasks));
    }
    matchesFilters(task) {
        if (this.currentFilters.priority !== "All" && task.priority !== this.currentFilters.priority) {
            return false;
        }
        if (this.currentFilters.search) {
            const search = this.currentFilters.search.toLowerCase();
            if (!task.title.toLowerCase().includes(search)) {
                return false;
            }
        }
        return true;
    }
    async initializeBuckets() {
        const settings = this.plugin.settings;
        const activeProjectId = settings.activeProjectId;
        const projects = settings.projects || [];
        const activeProject = projects.find(p => p.id === activeProjectId);
        // Load buckets from project settings (each project has its own bucket layout)
        if (Array.isArray(activeProject?.buckets) && (activeProject.buckets.length > 0 || activeProject.skippedWeekNumbers?.length)) {
            this.buckets = [...activeProject.buckets];
        }
        else {
            // Create default buckets if none exist
            this.buckets = [
                { id: crypto.randomUUID(), name: "To Do" },
                { id: crypto.randomUUID(), name: "In Progress" },
                { id: crypto.randomUUID(), name: "Done" }
            ];
            // Save default buckets to project
            if (activeProject) {
                activeProject.buckets = [...this.buckets];
                await this.plugin.saveSettings();
            }
        }
        // Load collapsed state (per-project)
        if (activeProject && activeProject.completedSectionsCollapsed) {
            this.completedSectionsCollapsed = { ...activeProject.completedSectionsCollapsed };
        }
        else {
            // Reset collapsed state for new project
            this.completedSectionsCollapsed = {};
        }
    }
    async render() {
        if(this.lrpClosed)return;
        // Guard: if a render is already in progress, queue one re-render
        // and return. This prevents overlapping async renders from
        // corrupting scroll state and orphaning DOM elements.
        if (this.isRendering) {
            this.renderPending = true;
            return;
        }
        this.isRendering = true;
        this.renderPending = false;
        try {
            await this.renderImpl();
        }
        finally {
            this.isRendering = false;
            // If another render was requested while we were busy, run it now
            if (this.renderPending) {
                this.renderPending = false;
                // Use queueMicrotask so the current stack fully unwinds first
                queueMicrotask(() => this.render());
            }
        }
    }
    async renderImpl() {
        const projectId=this.plugin.settings.activeProjectId;
        const allGeneration=this.lrpAllGeneration;
        const all=Boolean(this.plugin.settings.showAllProjects);
        await this.initializeBuckets();
        if(this.lrpClosed || projectId!==this.plugin.settings.activeProjectId || all!==Boolean(this.plugin.settings.showAllProjects) || allGeneration!==this.lrpAllGeneration)return;
        if(this.lrpBoardProjectId!==projectId){
            this.lrpBoardProjectId=projectId;this.boardStartIndex=0;
            this.savedBoardScrollLeft=null;this.savedColumnScrollTops.clear();
        }
        const container = this.containerEl;
        const thisRender = ++this.renderVersion;
        const previousWrapper=container.querySelector('.planner-board-wrapper');
        const pageScroll=previousWrapper?.querySelector('.lrp-board-page')?.scrollTop || previousWrapper?.scrollTop || 0;
        const oldPinned=previousWrapper?.querySelector('.lrp-unassigned-fixed');
        const pinnedFingerprint=getLrpPinnedFingerprint(this);
        this.lrpReusePinned=Boolean(oldPinned && this.lrpPinnedFingerprint===pinnedFingerprint);
        const briefWasOpen=Boolean(previousWrapper?.querySelector('.lrp-project-overview')?.open);
        // Save scroll positions before clearing — only if we haven't already
        // captured them (a rapid re-render would read 0 from a freshly-built DOM).
        const existingBoard = container.querySelector('.planner-board-container');
        if (existingBoard && this.savedBoardScrollLeft === null) {
            this.savedBoardScrollLeft = existingBoard.scrollLeft;
            this.savedColumnScrollTops.clear();
            container.querySelectorAll('.planner-board-column-content').forEach((col) => {
                const bucketId = col.dataset.bucketId;
                if (bucketId) {
                    this.savedColumnScrollTops.set(bucketId, col.scrollTop);
                }
            });
        }
        this.boardResizeObserver?.disconnect();
        const stage=container.ownerDocument.createElement("div");
        const wrapper = stage.createDiv("planner-board-wrapper");
        // Shared header
        renderPlannerHeader(wrapper, this.plugin, {
            active: "board",
            onProjectChange: async () => {
                this.boardStartIndex = 0;
                await this.taskStore.load();
                await this.initializeBuckets();
                this.render();
            }
        });
        const page=wrapper.createDiv("lrp-board-page");
        const brief=wrapper.querySelector(".lrp-project-overview");if(brief)page.appendChild(brief);
        this.currentFilters.priority = "All";
        this.currentFilters.search = "";
        const briefSummary = brief?.querySelector("summary");
        if (briefSummary) {
            const navigation = briefSummary.createDiv("lrp-board-navigation");
            navigation.onclick = (event) => { event.preventDefault(); event.stopPropagation(); };
            const previous = navigation.createEl("button", {text: lrpText("‹"), attr: {type: "button", title: lrpText("上一周"), "aria-label": "上一周"}});
            const range = navigation.createSpan({cls: "lrp-board-range"});
            const next = navigation.createEl("button", {text: lrpText("›"), attr: {type: "button", title: lrpText("下一周"), "aria-label": "下一周"}});
            previous.onclick = (event) => { event.preventDefault(); event.stopPropagation(); this.boardStartIndex -= 1; this.updateBoardPage(); };
            next.onclick = (event) => { event.preventDefault(); event.stopPropagation(); this.boardStartIndex += 1; this.updateBoardPage(); };
            this.boardNavigation = {previous, next, range};
        } else {
            this.boardNavigation = null;
        }
        // Render board columns
        await this.renderBoard(page);
        if(this.lrpClosed || projectId!==this.plugin.settings.activeProjectId || all!==Boolean(this.plugin.settings.showAllProjects) || allGeneration!==this.lrpAllGeneration)return;
        if(this.lrpReusePinned){const placeholder=wrapper.querySelector(".lrp-unassigned-fixed");placeholder.replaceWith(oldPinned);}
        this.lrpPinnedFingerprint=pinnedFingerprint;this.lrpReusePinned=false;
        container.replaceChildren(wrapper);
        if(briefWasOpen){const brief=wrapper.querySelector('.lrp-project-overview');if(brief)brief.open=true;}
        page.scrollTop=pageScroll;
        requestAnimationFrame(()=>{if(this.renderVersion===thisRender)page.scrollTop=pageScroll;});
        this.updateBoardPage();
        this.boardResizeObserver = new ResizeObserver(() => this.updateBoardPage());
        this.boardResizeObserver.observe(wrapper);
        // Restore scroll positions after board is rendered.
        // Use double-rAF so the browser has completed layout before we set scroll.
        // Only the LATEST render's callback fires — stale renders are skipped.
        if (this.savedBoardScrollLeft !== null || this.savedColumnScrollTops.size > 0) {
            const scrollLeft = this.savedBoardScrollLeft;
            const columnScrolls = new Map(this.savedColumnScrollTops);
            // Clear saved values so a queued re-render doesn't read stale 0s
            this.savedBoardScrollLeft = null;
            this.savedColumnScrollTops.clear();
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    if (this.renderVersion !== thisRender)
                        return; // stale render — skip
                    const boardEl = container.querySelector('.planner-board-container');
                    this.updateBoardPage();
                    if (columnScrolls.size > 0) {
                        container.querySelectorAll('.planner-board-column-content').forEach((col) => {
                            const bucketId = col.dataset.bucketId;
                            if (bucketId && columnScrolls.has(bucketId)) {
                                col.scrollTop = columnScrolls.get(bucketId);
                            }
                        });
                    }
                });
            });
        }
    }
    updateBoardNavigation(board, visible, width) {
        const columns = [...board.children];
        const maxScroll = Math.max(0, board.scrollWidth - board.clientWidth);
        this.boardStartIndex = clampBoardStart(Math.round(board.scrollLeft/(width+16)), columns.length, visible);
        this.boardNavigation.previous.disabled = board.scrollLeft <= 1;
        this.boardNavigation.next.disabled = board.scrollLeft >= maxScroll-1;
        const shown=columns.slice(this.boardStartIndex,this.boardStartIndex+visible);
        const names=shown.map(col=>col.querySelector(".planner-board-column-title")?.textContent || "待分组");
        this.boardNavigation.range.textContent=names.length ? `${names[0]} — ${names.at(-1)} · 共 ${columns.length} 周` : "共 0 周";
    }
    updateBoardPage() {
        const board=this.containerEl.querySelector(".planner-board-container");
        if (!board || !this.boardNavigation) return;
        const layout=board.closest?.(".lrp-board-layout");
        const metrics=layout ? getBoardLayout(layout.clientWidth,this.plugin.lrpBoardVisibleWeeks) : null;
        const visible=metrics?.visible || getBoardPageSize(board.clientWidth);
        if (layout) layout.style.setProperty("--lrp-fixed-column-width",`${metrics.columnWidth}px`);
        this.boardVisibleCount=visible;
        this.boardStartIndex=clampBoardStart(this.boardStartIndex,board.children.length,visible);
        const width=Math.max(0,(board.clientWidth-16*(visible-1))/visible);
        board.style.setProperty("--lrp-column-width",`${width}px`);
        board.scrollLeft=this.boardStartIndex*(width+16);
        if (this.boardScrollbar) {
            this.boardScrollbar.firstElementChild.style.width=`${board.scrollWidth}px`;
            this.boardScrollbar.scrollLeft=board.scrollLeft;
        }
        this.updateBoardNavigation(board,visible,width);
    }
    // Header is now shared; previous method removed
    async renderBoard(wrapper) {
        const layout=wrapper.createDiv("lrp-board-layout");
        const pinned=layout.createDiv("lrp-unassigned-fixed");
        const pane=layout.createDiv("lrp-weeks-pane");
        const boardContainer = pane.createDiv("planner-board-container");
        const allTasks = this.taskStore.getAll();
        // Filter out parent tasks - only show leaf tasks in board view
        let tasks = this.filterLeafTasks(allTasks);
        // Apply user filters
        tasks = tasks.filter(t => this.matchesFilters(t));
        // Render "Unassigned" bucket first for tasks without bucketId
        if(!this.lrpReusePinned){
            await this.renderUnassignedBucket(pinned, tasks.filter(t=>!isLrpAssessmentTask(t,allTasks)));
            await renderLrpAssessmentColumn(pinned,this,allTasks.filter(t=>t.lrpAssessment && !t.parentId && this.matchesFilters(t)));
            setupLrpPinnedSections(pinned,this);
        }
        tasks=tasks.filter(t=>!isLrpAssessmentTask(t,allTasks));
        // Render each bucket/column
        const weekColors = getLrpBoardWeekColors(this.buckets);
        for (const bucket of this.buckets) {
            const column = boardContainer.createDiv("planner-board-column");
            column.setAttribute("data-bucket-id", bucket.id);
            column.style.setProperty("--lrp-bucket-color",weekColors.get(bucket.id));
            // Column header
            const columnHeader = column.createDiv("planner-board-column-header");
            columnHeader.draggable = true;
            columnHeader.setAttribute("data-bucket-id", bucket.id);
            // Setup bucket drag events
            this.setupBucketDrag(columnHeader, column, bucket);
            const headerTitle = columnHeader.createDiv("planner-board-column-title");
            // Create editable bucket name (same pattern as grid view task titles)
            this.createEditableBucketName(headerTitle, bucket);
            addLrpBucketScheduleHeader(columnHeader,this,bucket);
            // 3-dots menu button (hover-visible)
            const bucketMenuBtn = columnHeader.createEl("button", {
                cls: "planner-bucket-menu",
                text: lrpText("⋯"),
            });
            bucketMenuBtn.onclick = (evt) => {
                evt.stopPropagation();
                this.showBucketContextMenu(evt, bucket, columnHeader);
            };
            // Context menu for bucket actions (right-click)
            columnHeader.oncontextmenu = (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.showBucketContextMenu(e, bucket, columnHeader);
            };
            // Task count - only leaf tasks
            const bucketTasks = tasks.filter((t) => t.bucketId === bucket.id);
            const taskCount = columnHeader.createDiv("planner-board-column-count");
            taskCount.textContent = `${bucketTasks.length}`;
            // Column content (cards container)
            const columnContent = column.createDiv("planner-board-column-content");
            columnContent.setAttribute("data-bucket-id", bucket.id);
            // Enable drop zone
            this.setupDropZone(columnContent, bucket);
            // Add task button at the top (MS Planner style)
            const addTaskBtn = columnContent.createDiv("planner-board-add-card");
            addTaskBtn.textContent = lrpText("+ Add task");
            addTaskBtn.onclick = async () => {
                const defaults = getLrpBucketTaskDefaults(bucket);
                await this.taskStore.addTask("New Task", { ...(defaults || {}), bucketId: bucket.id });
                // No explicit render() — TaskStore.save() → emit() already re-renders via subscription
            };
            // Separate incomplete and completed tasks
            const incompleteTasks = bucketTasks.filter(t => !getLrpTaskState(this.plugin,t,allTasks).done);
            const completedTasks = bucketTasks.filter(t => getLrpTaskState(this.plugin,t,allTasks).done);
            // Render incomplete task cards
            for (const task of incompleteTasks) {
                await this.renderCard(columnContent, task);
            }
            // Render completed section if there are completed tasks
            if (completedTasks.length > 0) {
                await this.renderCompletedSection(columnContent, completedTasks, bucket.id);
            }
        }
        // Add "New Bucket" column at the end
        this.renderAddBucketColumn(boardContainer);
        const scrollbar=pane.createDiv("lrp-board-scrollbar");
        scrollbar.setAttribute("aria-label","横向滚动周安排");
        scrollbar.createDiv();
        this.boardScrollbar=scrollbar;
        boardContainer.onscroll=()=>{
            scrollbar.scrollLeft=boardContainer.scrollLeft;
            const visible=this.boardVisibleCount || getBoardPageSize(boardContainer.clientWidth);
            const width=Math.max(0,(boardContainer.clientWidth-16*(visible-1))/visible);
            this.updateBoardNavigation(boardContainer,visible,width);
        };
        scrollbar.onscroll=()=>{
            if (Math.abs(boardContainer.scrollLeft-scrollbar.scrollLeft)>1) boardContainer.scrollLeft=scrollbar.scrollLeft;
        };
    }
    renderAddBucketColumn(boardContainer) {
        const actions = boardContainer.closest(".planner-board-wrapper")?.querySelector(".lrp-board-navigation");
        if (!actions) return;
        const addButton = actions.createEl("button", {text: lrpText("+ 下一周"), attr: {title: lrpText("添加下一周分组")}});
        addButton.onclick = async () => {
            const newBucket = makeLrpNextBucket(this.plugin.settings.projects.find(p=>p.id===this.plugin.settings.activeProjectId),this.buckets);
            this.buckets.push(newBucket);
            await this.saveBuckets();
            this.render();
        };
    }
    async renderCard(container, task) {
        const card = container.createDiv("planner-board-card");
        card.setAttribute("data-task-id", task.id);
        card.draggable = true;
        // Drag events
        card.ondragstart = (e) => {
            this.draggedTaskId = task.id;
            card.classList.add("planner-board-card-dragging");
            e.dataTransfer.effectAllowed = "move";
        };
        card.ondragend = () => {
            this.draggedTaskId = null;
            card.classList.remove("planner-board-card-dragging");
            // Clear drop indicators
            if (this.lastHighlightedCard) {
                this.lastHighlightedCard.classList.remove("planner-board-card-drop-before", "planner-board-card-drop-after");
                this.lastHighlightedCard = null;
            }
        };
        // Drag over card - determine drop position (before/after)
        card.ondragover = (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!this.draggedTaskId || this.draggedTaskId === task.id)
                return;
            const rect = card.getBoundingClientRect();
            const midpoint = rect.top + rect.height / 2;
            const dropBefore = e.clientY < midpoint;
            // Clear previous indicators
            if (this.lastHighlightedCard && this.lastHighlightedCard !== card) {
                this.lastHighlightedCard.classList.remove("planner-board-card-drop-before", "planner-board-card-drop-after");
            }
            // Add indicator
            if (dropBefore) {
                card.classList.add("planner-board-card-drop-before");
                this.dropPosition = "before";
            }
            else {
                card.classList.add("planner-board-card-drop-after");
                this.dropPosition = "after";
            }
            this.lastHighlightedCard = card;
            this.dropTargetCardId = task.id;
        };
        // Drop on card - reorder within bucket or move between buckets
        card.ondrop = async (e) => {
            e.preventDefault();
            e.stopPropagation();
            // Clear indicators
            if (this.lastHighlightedCard) {
                this.lastHighlightedCard.classList.remove("planner-board-card-drop-before", "planner-board-card-drop-after");
                this.lastHighlightedCard = null;
            }
            if (!this.draggedTaskId || !this.dropTargetCardId || this.draggedTaskId === this.dropTargetCardId)
                return;
            const draggedTask = this.taskStore.getAll().find(t => t.id === this.draggedTaskId);
            const targetTask = this.taskStore.getAll().find(t => t.id === this.dropTargetCardId);
            if (!draggedTask || !targetTask)
                return;
            // Update bucket if moving between buckets
            const targetBucketId = targetTask.bucketId || undefined;
            if (draggedTask.bucketId !== targetBucketId) {
                await this.taskStore.updateTask(this.draggedTaskId, { bucketId: targetBucketId });
            }
            // Reorder tasks
            const allTasks = this.taskStore.getAll();
            const taskIds = allTasks.map(t => t.id);
            // Remove dragged task from its current position
            const draggedIndex = taskIds.indexOf(this.draggedTaskId);
            if (draggedIndex !== -1) {
                taskIds.splice(draggedIndex, 1);
            }
            // Find target position and insert
            const targetIndex = taskIds.indexOf(this.dropTargetCardId);
            if (targetIndex !== -1) {
                const insertIndex = this.dropPosition === "before" ? targetIndex : targetIndex + 1;
                taskIds.splice(insertIndex, 0, this.draggedTaskId);
            }
            // Update order
            await this.taskStore.setOrder(taskIds);
            this.dropTargetCardId = null;
            this.dropPosition = null;
        };
        // Click card body to open details
        card.onclick = async (e) => {
            // Only open if not clicking checkbox or menu
            if (e.target.closest('.planner-board-card-checkbox, .planner-board-card-menu')) {
                return;
            }
            await this.plugin.openTaskDetail(task,{edit:true,anchor:card});
        };
        // TAGS AT THE TOP (MS Planner style), including tags inherited from the project
        const boardTagSettings = this.plugin.settings;
        const boardTagIds = getLrpTaskTagIds(boardTagSettings,task,boardTagSettings.activeProjectId);
        if (boardTagIds.length > 0) {
            const tagsRow = card.createDiv("planner-board-card-tags-top");
            const availableTags = boardTagSettings.availableTags || [];
            boardTagIds.forEach((tagId) => {
                const tag = availableTags.find(t => t.id === tagId);
                if (tag) {
                    const tagBadge = tagsRow.createDiv("planner-board-card-tag");
                    tagBadge.textContent = tag.name;
                    tagBadge.style.backgroundColor = tag.color;
                }
            });
        }
        // Card header with checkbox, title, and menu (aligned on same row)
        const cardHeader = card.createDiv("planner-board-card-header");
        // Checkbox for complete/incomplete toggle
        const checkCell = cardHeader.createDiv("lrp-task-first-line-check");
        const checkbox = checkCell.createEl("input", {
            type: "checkbox",
            cls: "planner-board-card-checkbox",
        });
        checkbox.checked = getLrpTaskState(this.plugin,task,this.taskStore.getAll()).done;
        checkbox.onclick = async (e) => {
            e.stopPropagation(); // Prevent opening details
            const isDone = !getLrpTaskState(this.plugin,task,this.taskStore.getAll()).done;
            await this.taskStore.updateTask(task.id, {
                completed: isDone,
                status: isDone ? "Completed" : "Not Started",
            });
            // No explicit render() — TaskStore.save() → emit() already re-renders via subscription
        };
        // Title (inline with checkbox)
        if (isUrgentPriority(task.priority)) cardHeader.createSpan({text:"‼️",cls:"lrp-urgent-marker"});
        const title = cardHeader.createDiv("planner-board-card-title");
        title.textContent = task.title;
        if (getLrpTaskState(this.plugin,task,this.taskStore.getAll()).done) {
            title.classList.add("planner-task-completed");
        }
        // Three-dot menu button
        const menuBtn = cardHeader.createEl("button", {
            cls: "planner-board-card-menu",
            text: lrpText("⋯"),
            attr: { type: "button", "aria-label": "任务选项" },
        });
        menuBtn.onclick = (e) => {
            e.stopPropagation(); // Prevent opening details
            this.showCardMenu(task, e);
        };
        renderLrpTaskStatus(card.createDiv('lrp-board-task-status'),this.plugin,task);
        // Card preview content (checklist or description)
        const cardPreview = task.cardPreview === "description" ? "description" : "checklist";
        if (cardPreview === "checklist" && task.subtasks && task.subtasks.length > 0) {
            const checklistContainer = card.createDiv("planner-board-card-checklist");
            task.subtasks.forEach((subtask) => {
                const itemDiv = checklistContainer.createDiv("planner-board-checklist-item");
                const checkCell = itemDiv.createDiv("lrp-task-first-line-check");
                const checkbox = checkCell.createEl("input", {
                    type: "checkbox",
                    cls: "planner-board-checklist-checkbox"
                });
                checkbox.checked = subtask.completed;
                checkbox.onclick = async (e) => {
                    e.stopPropagation();
                    const updatedSubtasks = task.subtasks.map(s => s.id === subtask.id ? { ...s, completed: !s.completed } : s);
                    await this.taskStore.updateTask(task.id, { subtasks: updatedSubtasks });
                    // No explicit render() — TaskStore.save() → emit() already re-renders via subscription
                };
                const label = itemDiv.createSpan("planner-board-checklist-label");
                label.textContent = subtask.title;
                bindLrpBoardSubtaskPreview(label,this.plugin,task,subtask);
                renderLrpBoardScore(itemDiv.createDiv('lrp-subtask-score-slot'),this.plugin,task,subtask.id);
                if(subtask.dueDate || subtask.startDate)itemDiv.createSpan({text:`${subtask.dueDate || subtask.startDate} · ${lrpText(subtask.priority || "Medium")}`,cls:"lrp-subtask-card-date"});
                if (subtask.completed) {
                    label.classList.add("planner-board-checklist-completed");
                }
            });
        }
        else if (cardPreview === "description" && task.description) {
            const descContainer = card.createDiv("planner-board-card-description");
            // Render markdown in description
            await obsidian.MarkdownRenderer.render(this.app, task.description, descContainer, "", this.plugin);
        }
        // Footer with metadata
        const footer = card.createDiv("planner-board-card-footer");
        // Due date
        if (task.dueDate) {
            const dueDate = footer.createDiv("planner-board-card-date");
            // Parse date correctly to avoid timezone issues
            // Date is stored as "YYYY-MM-DD" string
            const parts = task.dueDate.split("-");
            const date = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
            date.setHours(0, 0, 0, 0);
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const isOverdue = getLrpTaskDisplayStatus(this.plugin,task)==='逾期';
            const isToday = date.toDateString() === today.toDateString();
            if (isOverdue) {
                dueDate.classList.add("planner-board-card-date-overdue");
            }
            else if (isToday) {
                dueDate.classList.add("planner-board-card-date-today");
            }
            // Format date based on user preference
            const dateFormat = this.plugin.settings.dateFormat || "iso";
            let formatted;
            switch (dateFormat) {
                case "iso":
                    formatted = task.dueDate; // YYYY-MM-DD
                    break;
                case "us":
                    formatted = `${parts[1]}/${parts[2]}/${parts[0]}`; // MM/DD/YYYY
                    break;
                case "uk":
                    formatted = `${parts[2]}/${parts[1]}/${parts[0]}`; // DD/MM/YYYY
                    break;
                default:
                    // Fallback to locale-based short format
                    formatted = date.toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                    });
            }
            obsidian.setIcon(dueDate.createSpan({attr:{"aria-hidden":"true"}}), "calendar-days");
            dueDate.createSpan({text:formatted});
        }
        // Subtasks progress
        if (task.subtasks && task.subtasks.length > 0) {
            const subtasksInfo = footer.createDiv("planner-board-card-subtasks");
            const completed = task.subtasks.filter((s) => s.completed).length;
            const total = task.subtasks.length;
            const allDone = completed === total;
            subtasksInfo.textContent = `✓ ${completed}/${total}`;
            if (allDone) {
                subtasksInfo.classList.add("planner-board-card-subtasks-complete");
            }
        }
        renderLrpBoardScore(footer.createDiv('lrp-task-score-slot'),this.plugin,task);
    }
    showCardMenu(task, evt) {
        const anchor = evt.currentTarget;
        const menu = new obsidian.Menu();
        menu.addItem((item) => item
            .setTitle(lrpText("Open details"))
            .setIcon("pencil")
            .onClick(() => this.plugin.openTaskDetail(task,{edit:true,anchor})));
        menu.addSeparator();
        // Cut
        menu.addItem((item) => item
            .setTitle(lrpText("Cut"))
            .setIcon("scissors")
            .onClick(() => {
            this.clipboardTask = { task: { ...task }, isCut: true };
        }));
        // Copy
        menu.addItem((item) => item
            .setTitle(lrpText("Copy"))
            .setIcon("copy")
            .onClick(() => {
            this.clipboardTask = { task: { ...task }, isCut: false };
        }));
        // Paste
        menu.addItem((item) => item
            .setTitle(lrpText("Paste"))
            .setIcon("clipboard")
            .setDisabled(!this.clipboardTask)
            .onClick(async () => {
            if (!this.clipboardTask)
                return;
            const { task: clipTask, isCut } = this.clipboardTask;
            if (isCut) {
                await this.taskStore.updateTask(clipTask.id, {
                    bucketId: task.bucketId,
                });
                this.clipboardTask = null;
        this.boardStartIndex = 0;
        this.boardResizeObserver = null;
            }
            else {
                const newTask = await this.taskStore.addTask(clipTask.title);
                await this.taskStore.updateTask(newTask.id, {
                    description: clipTask.description,
                    status: clipTask.status,
                    priority: clipTask.priority,
                    startDate: clipTask.startDate,
                    dueDate: clipTask.dueDate,
                    tags: clipTask.tags ? [...clipTask.tags] : [],
                    completed: clipTask.completed,
                    bucketId: task.bucketId,
                    links: clipTask.links ? [...clipTask.links] : [],
                    dependencies: [],
                });
            }
        }));
        menu.addSeparator();
        // Copy link to task
        menu.addItem((item) => item
            .setTitle(lrpText("Copy link to task"))
            .setIcon("link")
            .onClick(async () => {
            const projectId = this.plugin.settings.activeProjectId;
            const uri = `obsidian://open-lrp-program-task?id=${encodeURIComponent(task.id)}&project=${encodeURIComponent(projectId)}`;
            try {
                await navigator.clipboard.writeText(uri);
                new obsidian.Notice("任务链接已复制");
            }
            catch (err) {
                console.error("Failed to copy link:", err);
                new obsidian.Notice("复制链接失败");
            }
        }));
        // View Task Notes
        menu.addItem((item) => item
            .setTitle(lrpText("View Task Notes"))
            .setIcon("file-text")
            .setDisabled(!this.plugin.settings.enableMarkdownSync)
            .onClick(async () => {
            if (!this.plugin.settings.enableMarkdownSync)
                return;
            const projectId = this.plugin.settings.activeProjectId;
            const project = this.plugin.settings.projects.find((p) => p.id === projectId);
            if (!project)
                return;
            const filePath = this.plugin.taskSync.getTaskFilePath(task, project.id);
            try {
                const file = this.app.vault.getAbstractFileByPath(filePath);
                if (file && file instanceof obsidian.TFile) {
                    await this.app.workspace.openLinkText(filePath, "", true);
                }
                else {
                    new obsidian.Notice("正在创建任务笔记…");
                    await this.plugin.taskSync.syncTaskToMarkdown(task, projectId);
                    setTimeout(async () => {
                        await this.app.workspace.openLinkText(filePath, "", true);
                    }, 100);
                }
            }
            catch (err) {
                console.error("Failed to open task note:", err);
                new obsidian.Notice("打开任务笔记失败");
            }
        }));
        menu.addSeparator();
        // Move to project (one item per target project, only shown when >1 project exists)
        const otherProjects = (this.plugin.settings.projects || []).filter((p) => p.id !== this.plugin.settings.activeProjectId);
        for (const proj of otherProjects) {
            menu.addItem((item) => item
                .setTitle(`Move to: ${proj.name}`)
                .setIcon("folder-input")
                .onClick(async () => {
                await this.taskStore.moveTaskToProject(task.id, proj.id);
            }));
        }
        menu.addItem((item) => item
            .setTitle(lrpText("Delete task"))
            .setIcon("trash")
            .onClick(async () => {
            await this.taskStore.deleteTask(task.id);
        }));
        menu.showAtMouseEvent(evt);
    }
    async renderCompletedSection(columnContent, completedTasks, bucketId) {
        const isCollapsed = this.completedSectionsCollapsed[bucketId] ?? false;
        // Completed section header
        const completedHeader = columnContent.createDiv("planner-board-completed-header");
        const toggleIcon = completedHeader.createSpan("planner-board-completed-toggle");
        toggleIcon.textContent = isCollapsed ? "▶" : "▼";
        const completedLabel = completedHeader.createSpan("planner-board-completed-label");
        completedLabel.textContent = `Completed (${completedTasks.length})`;
        // Click to toggle
        completedHeader.onclick = async () => {
            this.completedSectionsCollapsed[bucketId] = !isCollapsed;
            await this.saveCompletedSectionsState();
            this.render();
        };
        // Completed tasks container
        if (!isCollapsed) {
            const completedContainer = columnContent.createDiv("planner-board-completed-tasks");
            for (const task of completedTasks) {
                await this.renderCard(completedContainer, task);
            }
        }
    }
    async saveCompletedSectionsState() {
        const settings = this.plugin.settings;
        const activeProjectId = settings.activeProjectId;
        const projects = settings.projects || [];
        const activeProject = projects.find((p) => p.id === activeProjectId);
        if (activeProject) {
            activeProject.completedSectionsCollapsed = { ...this.completedSectionsCollapsed };
            await this.plugin.saveSettings();
        }
    }
    setupDropZone(columnContent, bucket) {
        columnContent.ondragover = (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            columnContent.classList.add("planner-board-column-dragover");
        };
        columnContent.ondragleave = () => {
            columnContent.classList.remove("planner-board-column-dragover");
        };
        columnContent.ondrop = async (e) => {
            e.preventDefault();
            columnContent.classList.remove("planner-board-column-dragover");
            if (!this.draggedTaskId)
                return;
            // Update task bucket
            if (bucket.id === "unassigned") {
                // Remove bucketId to move to unassigned
                await this.taskStore.updateTask(this.draggedTaskId, {
                    bucketId: undefined,
                });
            }
            else {
                await this.taskStore.updateTask(this.draggedTaskId, {
                    bucketId: bucket.id,
                });
            }
            // No explicit render() — TaskStore.save() → emit() already re-renders via subscription
        };
    }
    async renderUnassignedBucket(boardContainer, tasks) {
        // Filter tasks without bucketId (tasks are already filtered to exclude parents)
        const unassignedTasks = tasks.filter((t) => !t.bucketId || !this.buckets.some(bucket=>bucket.id===t.bucketId));
        // Get custom name from settings
        const settings = this.plugin.settings;
        const activeProjectId = settings.activeProjectId;
        const projects = settings.projects || [];
        const activeProject = projects.find((p) => p.id === activeProjectId);
        activeProject?.unassignedBucketName || "📋 Unassigned";
        const column = boardContainer.createDiv("planner-board-column planner-board-column-unassigned");
        column.setAttribute("data-bucket-id", "unassigned");
        // Column header
        const columnHeader = column.createDiv("planner-board-column-header");
        const headerTitle = columnHeader.createDiv("planner-board-column-title");
        // Create editable bucket name (same pattern as grid view task titles)
        this.createEditableUnassignedBucketName(headerTitle);
        // Context menu for rename
        columnHeader.oncontextmenu = (e) => {
            e.preventDefault();
            e.stopPropagation();
            const menu = new obsidian.Menu();
            menu.addItem((item) => item
                .setTitle(lrpText("Rename bucket"))
                .setIcon("pencil")
                .onClick(() => {
                this.startRenameUnassignedBucket(headerTitle);
            }));
            menu.showAtMouseEvent(e);
        };
        // Task count
        const taskCount = columnHeader.createDiv("planner-board-column-count");
        taskCount.textContent = `${unassignedTasks.length}`;
        // Column content (cards container)
        const columnContent = column.createDiv("planner-board-column-content");
        columnContent.setAttribute("data-bucket-id", "unassigned");
        // Enable drop zone for unassigned bucket (allows moving tasks back)
        const unassignedBucket = { id: "unassigned", name: "Unassigned" };
        this.setupDropZone(columnContent, unassignedBucket);
        // Add task button at the top (MS Planner style)
        const addTaskBtn = columnContent.createDiv("planner-board-add-card");
        addTaskBtn.textContent = lrpText("+ Add task");
        addTaskBtn.onclick = async () => {
            await this.taskStore.addTask("New Task");
            // Don't assign bucketId - leave it unassigned
            // No explicit render() — TaskStore.save() → emit() already re-renders via subscription
        };
        // Separate incomplete and completed tasks
        const incompleteTasks = unassignedTasks.filter(t => !t.completed);
        const completedTasks = unassignedTasks.filter(t => t.completed);
        // Render incomplete task cards
        for (const task of incompleteTasks) {
            await this.renderCard(columnContent, task);
        }
        // Render completed section if there are completed tasks
        if (completedTasks.length > 0) {
            await this.renderCompletedSection(columnContent, completedTasks, "unassigned");
        }
    }
    startRenameUnassignedBucket(titleElement) {
        const settings = this.plugin.settings;
        const activeProjectId = settings.activeProjectId;
        const projects = settings.projects || [];
        const activeProject = projects.find((p) => p.id === activeProjectId);
        const originalName = activeProject?.unassignedBucketName || "📋 Unassigned";
        titleElement.contentEditable = "true";
        titleElement.focus();
        // Select all text
        const range = document.createRange();
        range.selectNodeContents(titleElement);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        const finishRename = async () => {
            titleElement.contentEditable = "false";
            const newName = titleElement.textContent?.trim() || originalName;
            if (newName !== originalName && activeProject) {
                activeProject.unassignedBucketName = newName;
                await this.plugin.saveSettings();
            }
            else {
                titleElement.textContent = originalName;
            }
        };
        titleElement.onblur = finishRename;
        titleElement.onkeydown = (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                titleElement.blur();
            }
            else if (e.key === "Escape") {
                e.preventDefault();
                titleElement.textContent = originalName;
                titleElement.blur();
            }
        };
    }
    startRenameBucket(titleElement, bucket) {
        const originalName = bucket.name;
        titleElement.textContent=originalName;
        titleElement.contentEditable = "true";
        titleElement.focus();
        // Select all text
        const range = document.createRange();
        range.selectNodeContents(titleElement);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        const finishRename = async () => {
            titleElement.contentEditable = "false";
            const newName = titleElement.textContent?.trim() || originalName;
            if (newName && newName !== originalName) {
                bucket.name = newName;
                await this.saveBuckets();
            }
            else {
                titleElement.textContent = originalName;
            }
        };
        titleElement.onblur = finishRename;
        titleElement.onkeydown = (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                titleElement.blur();
            }
            else if (e.key === "Escape") {
                e.preventDefault();
                titleElement.textContent = originalName;
                titleElement.blur();
            }
        };
    }
    createEditableBucketName(container, bucket) {
        container.empty();
        const span = container.createEl("span", { text: bucket.name });
        span.classList.add("planner-editable");
        const openEditor = (e) => {
            e.stopPropagation();
            span.contentEditable = "true";
            span.classList.add("planner-editing");
            setTimeout(() => {
                span.focus();
                // Place cursor at end of text
                const range = document.createRange();
                range.selectNodeContents(span);
                range.collapse(false); // false = collapse to end
                const sel = window.getSelection();
                sel?.removeAllRanges();
                sel?.addRange(range);
            }, 0);
            const save = async () => {
                const newValue = span.textContent?.trim() || bucket.name;
                span.contentEditable = "false";
                span.classList.remove("planner-editing");
                if (newValue !== bucket.name) {
                    bucket.name = newValue;
                    span.textContent = newValue;
                    await this.saveBuckets();
                }
                else {
                    span.textContent = bucket.name;
                }
            };
            const cancel = () => {
                span.contentEditable = "false";
                span.classList.remove("planner-editing");
                span.textContent = bucket.name;
            };
            span.onblur = () => void save();
            span.onkeydown = (e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    span.blur();
                }
                if (e.key === "Escape") {
                    e.preventDefault();
                    cancel();
                }
            };
        };
        span.onclick = openEditor;
    }
    createEditableUnassignedBucketName(container) {
        const settings = this.plugin.settings;
        const activeProjectId = settings.activeProjectId;
        const projects = settings.projects || [];
        const activeProject = projects.find((p) => p.id === activeProjectId);
        let currentName = activeProject?.unassignedBucketName || "📋 Unassigned";
        container.empty();
        const span = container.createEl("span", { text: currentName });
        span.classList.add("planner-editable");
        const openEditor = (e) => {
            e.stopPropagation();
            span.contentEditable = "true";
            span.classList.add("planner-editing");
            setTimeout(() => {
                span.focus();
                // Place cursor at end of text
                const range = document.createRange();
                range.selectNodeContents(span);
                range.collapse(false); // false = collapse to end
                const sel = window.getSelection();
                sel?.removeAllRanges();
                sel?.addRange(range);
            }, 0);
            const save = async () => {
                const newValue = span.textContent?.trim() || currentName;
                span.contentEditable = "false";
                span.classList.remove("planner-editing");
                if (newValue !== currentName && activeProject) {
                    activeProject.unassignedBucketName = newValue;
                    await this.plugin.saveSettings();
                    currentName = newValue;
                    span.textContent = newValue;
                }
                else {
                    span.textContent = currentName;
                }
            };
            const cancel = () => {
                span.contentEditable = "false";
                span.classList.remove("planner-editing");
                span.textContent = currentName;
            };
            span.onblur = () => void save();
            span.onkeydown = (e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    span.blur();
                }
                if (e.key === "Escape") {
                    e.preventDefault();
                    cancel();
                }
            };
        };
        span.onclick = openEditor;
    }
    showBucketContextMenu(e, bucket, header) {
        const menu = new obsidian.Menu();
        menu.addItem(item=>item.setTitle("设置对应周／跳周").setIcon("calendar").onClick(()=>new LrpBucketScheduleModal(this,bucket).open()));
        menu.addItem((item) => item
            .setTitle(lrpText("Rename bucket"))
            .setIcon("pencil")
            .onClick(() => {
            const titleEl = header.querySelector(".planner-board-column-title");
            if (titleEl) {
                this.startRenameBucket(titleEl, bucket);
            }
        }));
        menu.addItem((item) => item
            .setTitle(lrpText("Change color"))
            .setIcon("palette")
            .onClick(() => {
            this.showColorPicker(bucket);
        }));
        menu.addItem((item) => item
            .setTitle(lrpText("Add bucket to right"))
            .setIcon("plus")
            .onClick(async () => {
            const bucketIndex = this.buckets.indexOf(bucket);
            const newBucket = makeLrpNextBucket(this.plugin.settings.projects.find(p=>p.id===this.plugin.settings.activeProjectId),this.buckets,[bucket,this.buckets[bucketIndex+1]]);
            this.buckets.splice(bucketIndex + 1, 0, newBucket);
            await this.saveBuckets();
            this.render();
        }));
        menu.addSeparator();
        menu.addItem((item) => item
            .setTitle(lrpText("Delete bucket"))
            .setIcon("trash")
            .setWarning(true)
            .onClick(async () => {
            if (this.buckets.length <= 1) {
                return; // Don't delete the last bucket
            }
            // Move tasks to first remaining bucket
            const tasks = this.taskStore.getAll();
            const tasksInBucket = tasks.filter(t => t.bucketId === bucket.id);
            const targetBucket = this.buckets.find(b => b.id !== bucket.id);
            if (targetBucket && tasksInBucket.length > 0) {
                for (const task of tasksInBucket) {
                    await this.taskStore.updateTask(task.id, { bucketId: targetBucket.id });
                }
            }
            this.buckets = this.buckets.filter(b => b.id !== bucket.id);
            await this.saveBuckets();
            this.render();
        }));
        menu.showAtMouseEvent(e);
    }
    showColorPicker(bucket) {
        const color = getLrpBoardWeekColors(this.buckets).get(bucket.id);
        new LrpBucketColorModal(this.app, color, next => this.setBucketColor(bucket.id, next)).open();
    }
    async setBucketColor(bucketId, color) {
        const project=this.plugin.settings.projects.find(p=>p.id===this.plugin.settings.activeProjectId);
        if (!project) throw new Error('Project no longer exists');
        const canonical=project.buckets?.find(bucket=>bucket.id===bucketId);
        const displayed=this.buckets.find(bucket=>bucket.id===bucketId);
        if (!canonical && !displayed) throw new Error('Bucket no longer exists');
        for (const target of new Set([canonical,displayed].filter(Boolean))) {
            target.color=color || undefined;
            target.colorMode='manual';
        }
        await this.saveBuckets();
        await this.render();
    }
    async saveBuckets() {
        const settings = this.plugin.settings;
        const activeProjectId = settings.activeProjectId;
        const projects = settings.projects || [];
        const activeProject = projects.find((p) => p.id === activeProjectId);
        if (activeProject) {
            for (let i=1;i<this.buckets.length;i++) {
                if (this.buckets[i].colorMode !== "manual" && LRP_BUCKET_PALETTE.includes(this.buckets[i].color) && bucketColorsAreSimilar(this.buckets[i-1].color,this.buckets[i].color)) {
                    this.buckets[i].color=chooseBucketColor(this.buckets,[this.buckets[i-1],this.buckets[i+1]]);
                }
            }
            activeProject.buckets = [...this.buckets];
            if(activeProject.skippedWeekNumbers)activeProject.skippedWeekNumbers=activeProject.skippedWeekNumbers.filter(number=>number<=Math.max(0,...this.buckets.map(getLrpBucketNumber)));
            await this.plugin.saveSettings();
        }
    }
    setupBucketDrag(header, column, bucket) {
        // Drag start
        header.ondragstart = (e) => {
            this.draggedBucketId = bucket.id;
            column.classList.add("planner-board-column-dragging");
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", bucket.id);
        };
        // Drag end
        header.ondragend = () => {
            this.draggedBucketId = null;
            column.classList.remove("planner-board-column-dragging");
            // Remove all dragover states
            document.querySelectorAll(".planner-board-column-dragover-bucket").forEach(el => {
                el.classList.remove("planner-board-column-dragover-bucket");
            });
        };
        // Drag over - allow drop
        column.ondragover = (e) => {
            // Only allow bucket dragging, not task dragging
            if (!this.draggedBucketId || this.draggedTaskId)
                return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = "move";
            if (this.draggedBucketId !== bucket.id) {
                column.classList.add("planner-board-column-dragover-bucket");
            }
        };
        // Drag leave
        column.ondragleave = (e) => {
            if (!this.draggedBucketId)
                return;
            // Only remove highlight if we're actually leaving the column
            const rect = column.getBoundingClientRect();
            const x = e.clientX;
            const y = e.clientY;
            if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) {
                column.classList.remove("planner-board-column-dragover-bucket");
            }
        };
        // Drop - reorder buckets
        column.ondrop = async (e) => {
            if (!this.draggedBucketId || this.draggedTaskId)
                return;
            e.preventDefault();
            e.stopPropagation();
            column.classList.remove("planner-board-column-dragover-bucket");
            const draggedId = this.draggedBucketId;
            const targetId = bucket.id;
            if (draggedId === targetId)
                return;
            // Find indices
            const draggedIndex = this.buckets.findIndex(b => b.id === draggedId);
            const targetIndex = this.buckets.findIndex(b => b.id === targetId);
            if (draggedIndex === -1 || targetIndex === -1)
                return;
            // Reorder buckets array
            const [draggedBucket] = this.buckets.splice(draggedIndex, 1);
            const adjustedTarget = draggedIndex < targetIndex ? targetIndex - 1 : targetIndex;
            this.buckets.splice(adjustedTarget, 0, draggedBucket);
            // Save new order and re-render
            await this.saveBuckets();
            this.render();
        };
    }
    // Public API for task updates
    async updateTask(id, fields) {
        await this.taskStore.updateTask(id, fields);
        // No explicit render() — TaskStore.save() → emit() already re-renders via subscription
    }
}

const VIEW_TYPE_TASK_DETAIL = "lrp-program-task-detail";
// New subtasks inherit the owner task's dates once, so they can be edited independently afterwards.
function createLrpSubtaskDraft(owner,id,title) {
    const draft={id,title,completed:false};
    const startDate=String(owner?.startDate || '').trim();
    const dueDate=String(owner?.dueDate || '').trim();
    if(startDate)draft.startDate=startDate;
    if(dueDate)draft.dueDate=dueDate;
    return draft;
}
class TaskDetailView extends obsidian.ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.task = null;
        this.unsubscribe = null;
        this.savedScrollTop = null;
        this.activeDragCleanup = null;
        this.plugin = plugin;
    }
    getViewType() {
        return VIEW_TYPE_TASK_DETAIL;
    }
    getDisplayText() {
        return lrpText("Task Details");
    }
    getIcon() {
        return "list-check";
    }
    // ---------------------------------------------------------------------------
    // Canonical task retrieval
    // ---------------------------------------------------------------------------
    getCanonicalTask(id) {
        // Search across all loaded projects so tasks from non-active projects are found
        return this.plugin.taskStore.getTaskByIdAcrossProjects(id);
    }
    setTask(task, boardColor) {
        const canonical = this.getCanonicalTask(task.id);
        this.task = canonical ?? task;
        this.containerEl.classList.toggle("lrp-board-task-detail", Boolean(boardColor));
        if (boardColor) this.containerEl.style.setProperty("--lrp-board-column-color", boardColor);
        else this.containerEl.style.removeProperty("--lrp-board-column-color");
        this.render();
    }
    async onOpen() {
        // Subscribe to taskStore changes to update in real-time
        const taskStore = this.plugin.taskStore;
        await taskStore.ensureLoaded();
        this.unsubscribe = taskStore.subscribe(() => {
            // Re-fetch the current task to get latest data
            if (this.task && this.task.id) {
                const updated = this.getCanonicalTask(this.task.id);
                if (updated) {
                    this.task = updated;
                    this.render();
                }
            }
        });
        this.render();
    }
    async onClose() {
        this.containerEl.empty();
        if (this.unsubscribe) {
            this.unsubscribe();
            this.unsubscribe = null;
        }
        // Clean up any in-progress subtask drag listeners / DOM elements
        if (this.activeDragCleanup) {
            this.activeDragCleanup();
            this.activeDragCleanup = null;
        }
    }
    // ---------------------------------------------------------------------------
    // Rendering
    // ---------------------------------------------------------------------------
    render() {
        const container = this.containerEl;
        // Save scroll position before clearing
        if (this.savedScrollTop === null) {
            this.savedScrollTop = container.scrollTop;
        }
        container.empty();
        container.addClass("planner-detail-wrapper");
        if (!this.task) {
            container.createEl("div", { text: lrpText("No task selected.") });
            return;
        }
        // Restore scroll position after DOM is rebuilt.
        // Capture into local so a queued re-render can't clobber with stale 0.
        if (this.savedScrollTop !== null) {
            const scrollTop = this.savedScrollTop;
            this.savedScrollTop = null;
            requestAnimationFrame(() => {
                container.scrollTop = scrollTop;
            });
        }
        const task = this.task;
        // Check if this task is a rolled-up parent (has children with roll-up enabled)
        const allTasks = this.plugin.taskStore.getAll();
        const hasChildren = allTasks.some((t) => t.parentId === task.id);
        const isRolledUp = hasChildren && this.plugin.settings?.enableParentRollUp;
        //
        // COMPLETE BUTTON — top action
        //
        const headerContainer = container.createDiv("planner-detail-header");
        const completeBtn = headerContainer.createEl("button", {
            cls: "planner-complete-btn"
        });
        const checkIcon = completeBtn.createSpan({ cls: "planner-btn-icon" });
        obsidian.setIcon(checkIcon, task.status === "Completed" ? "check-circle" : "circle");
        completeBtn.createSpan({
            cls: "planner-btn-text",
            text: lrpText(task.status) === "Completed" ? "Completed" : "Mark as Complete"
        });
        completeBtn.onclick = async () => {
            const newStatus = task.status === "Completed" ? "Not Started" : "Completed";
            await this.update({ status: newStatus });
        };
        if (task.status === "Completed") {
            completeBtn.classList.add("planner-complete-btn-active");
        }
        // COPY LINK button
        const copyLinkBtn = headerContainer.createEl("button", {
            cls: "planner-copy-link-btn"
        });
        const linkIcon = copyLinkBtn.createSpan({ cls: "planner-btn-icon" });
        obsidian.setIcon(linkIcon, "link");
        copyLinkBtn.createSpan({ cls: "planner-btn-text", text: lrpText("Copy Link") });
        copyLinkBtn.onclick = async () => {
            const projectId = this.plugin.settings?.activeProjectId || "";
            const uri = `obsidian://open-lrp-program-task?id=${encodeURIComponent(task.id)}&project=${encodeURIComponent(projectId)}`;
            try {
                await navigator.clipboard.writeText(uri);
            }
            catch {
                new obsidian.Notice("复制链接失败");
                return;
            }
            // Visual feedback
            copyLinkBtn.classList.add("planner-btn-success");
            linkIcon.empty();
            obsidian.setIcon(linkIcon, "check");
            const textSpan = copyLinkBtn.querySelector(".planner-btn-text");
            if (textSpan)
                textSpan.textContent = lrpText("Copied!");
            setTimeout(() => {
                copyLinkBtn.classList.remove("planner-btn-success");
                linkIcon.empty();
                obsidian.setIcon(linkIcon, "link");
                if (textSpan)
                    textSpan.textContent = lrpText("Copy Link");
            }, 2000);
        };
        // CLOSE PANEL button
        const closeBtn = headerContainer.createEl("button", {
            cls: "planner-close-btn",
            title: lrpText("Close Task Details")
        });
        const closeIcon = closeBtn.createSpan({ cls: "planner-btn-icon" });
        obsidian.setIcon(closeIcon, "x");
        closeBtn.onclick = () => {
            try {
                this.leaf?.detach();
            }
            catch (e) {
                console.warn("Task Detail close failed", e);
            }
        };
        //
        // TITLE — editable
        //
        container.createEl("h2", { text: lrpText("Task Title") });
        this.createEditableInput(container, task.title, async (val) => {
            await this.update({ title: val });
        });
        //
        // DESCRIPTION (with Markdown support)
        //
        container.createEl("h3", { text: lrpText("Description") });
        this.createEditableMarkdown(container, task.description || "", async (val) => {
            await this.update({ description: val });
        });
        //
        // PROJECT — dropdown (move task to another project)
        //
        const allProjects = (this.plugin.settings.projects || []);
        if (allProjects.length > 1) {
            container.createEl("h3", { text: lrpText("Project") });
            // Find which project currently owns this task
            const owningProject = allProjects.find((p) => (this.plugin.taskStore.getAllForProject(p.id) || []).some((t) => t.id === task.id)) ?? allProjects.find((p) => p.id === this.plugin.settings.activeProjectId);
            const projectNames = allProjects.map((p) => p.name);
            const currentProjectName = owningProject?.name ?? allProjects[0].name;
            this.createEditableSelect(container, currentProjectName, projectNames, async (val) => {
                const target = allProjects.find((p) => p.name === val);
                if (!target || target.id === owningProject?.id)
                    return;
                await this.plugin.taskStore.moveTaskToProject(task.id, target.id);
            });
        }
        //
        // STATUS — dropdown
        //
        container.createEl("h3", { text: lrpText("Status") });
        renderLrpTaskStatus(container,this.plugin,task);
        container.createEl('p',{text:'超过截止日期7天仍未完成，默认显示逾期（天数可在汇总表分类设置调整）。下方可修改执行状态；完成或重新安排后自动更新。',cls:'setting-item-description'});
        const settings = this.plugin.settings;
        const availableStatuses = settings.availableStatuses || [];
        const statusNames = availableStatuses.map(s => s.name);
        this.createEditableSelect(container, task.status, statusNames, async (val) => {
            await this.update({ status: val });
        }, true);
        //
        // PRIORITY — dropdown
        //
        container.createEl("h3", { text: lrpText("Priority") });
        const availablePriorities = settings.availablePriorities || [];
        const priorityNames = availablePriorities.map(p => p.name);
        const defaultPriority = availablePriorities[0]?.name || "Medium";
        this.createEditableSelect(container, task.priority || defaultPriority, priorityNames, async (val) => {
            await this.update({ priority: val });
        }, true);
        //
        // TAGS — multi-select with color badges
        //
        container.createEl("h3", { text: lrpText("Tags") });
        this.renderTagSelector(container, task);
        //
        // CHECKLIST / SUBTASKS
        //
        container.createEl("h3", { text: lrpText("Checklist") });
        const checklistWrapper = container.createDiv("planner-subtask-list");
        const subtasks = task.subtasks ?? [];
        if (subtasks.length === 0) {
            checklistWrapper.createEl("div", {
                text: lrpText("No checklist items. Use the button below to add one."),
                cls: "planner-subtask-empty",
            });
        }
        else {
            for (let i = 0; i < subtasks.length; i++) {
                this.renderSubtaskRow(checklistWrapper, subtasks[i].id, i);
            }
        }
        const addBtn = container.createEl("button", {
            cls: "planner-subtask-add",
            text: lrpText("Add checklist item"),
        });
        addBtn.onclick = async () => {
            if (!this.task)
                return;
            const current = this.task.subtasks ?? [];
            const newSubtasks = [
                ...current,
                createLrpSubtaskDraft(this.task, this.createSubtaskId(), lrpText("New checklist item")),
            ];
            await this.update({ subtasks: newSubtasks });
        };
        //
        // CARD PREVIEW — what to show on board card
        //
        container.createEl("h3", { text: lrpText("Card Preview") });
        const cardPreviewOptions = ["checklist", "description"];
        const cardPreviewLabels = {
            none: lrpText("Hide checklist and description"),
            checklist: lrpText("Show checklist on card"),
            description: lrpText("Show description on card")
        };
        const cardPreviewContainer = container.createDiv();
        const cardPreviewSelect = cardPreviewContainer.createEl("select", {
            cls: "planner-detail-select"
        });
        cardPreviewOptions.forEach(option => {
            const opt = cardPreviewSelect.createEl("option", {
                value: option,
                text: cardPreviewLabels[option]
            });
            if ((task.cardPreview === "description" ? "description" : "checklist") === option) {
                opt.selected = true;
            }
        });
        cardPreviewSelect.onchange = async () => {
            await this.update({ cardPreview: cardPreviewSelect.value });
        };
        //
        // BUCKET — dropdown
        //
        container.createEl("h3", { text: lrpText("Bucket") });
        const activeProject = settings.projects?.find(p => (this.plugin.taskStore.getAllForProject(p.id) || []).some(t=>t.id===task.id)) || settings.projects?.find(p => p.id === settings.activeProjectId);
        const buckets = activeProject?.buckets || [];
        const bucketNames = ["Unassigned", ...buckets.map(b => b.name)];
        const currentBucketId = task.bucketId;
        const currentBucketName = currentBucketId
            ? buckets.find(b => b.id === currentBucketId)?.name || "Unassigned"
            : "Unassigned";
        this.createEditableSelect(container, currentBucketName, bucketNames, async (val) => {
            if (val === "Unassigned") {
                await this.update({ bucketId: undefined });
            }
            else {
                const selectedBucket = buckets.find(b => b.name === val);
                if (selectedBucket) {
                    await this.update({ bucketId: selectedBucket.id });
                }
            }
        });
        //
        // START DATE
        //
        container.createEl("h3", { text: lrpText("Start Date") });
        if (isRolledUp) {
            const startReadonly = container.createDiv("planner-date-readonly planner-rolled-up");
            startReadonly.textContent = task.startDate || "—";
            startReadonly.title = lrpText("Rolled up from subtasks");
        }
        else {
            this.createEditableDateTime(container, task.startDate, async (val) => {
                await this.update({ startDate: val });
            });
        }
        //
        // DUE DATE
        //
        container.createEl("h3", { text: lrpText("Due Date") });
        if (isRolledUp) {
            const dueReadonly = container.createDiv("planner-date-readonly planner-rolled-up");
            dueReadonly.textContent = task.dueDate || "—";
            dueReadonly.title = lrpText("Rolled up from subtasks");
        }
        else {
            this.createEditableDateTime(container, task.dueDate, async (val) => {
                await this.update({ dueDate: val });
            });
        }
        //
        // DURATION (auto-calculated from start/due dates)
        //
        this.renderDurationRow(container, task, isRolledUp);
        //
        // % COMPLETE
        //
        container.createEl("h3", { text: lrpText("% Complete") });
        this.renderPercentComplete(container, task, isRolledUp);
        //
        // EFFORT
        //
        // Personal progress replaces effort tracking in task details.
        //
        // COST
        //
        this.renderCostSection(container, task, isRolledUp);
        //
        // DEPENDENCIES
        //
        container.createEl("h3", { text: lrpText("Dependencies") });
        this.renderDependencies(container, task);
        //
        // LINKS / ATTACHMENTS
        //
        container.createEl("h3", { text: lrpText("Links & Attachments") });
        this.renderLinks(container, task);
    }
    // ---------------------------------------------------------------------------
    // Subtasks
    // ---------------------------------------------------------------------------
    renderSubtaskRow(parent, subtaskId, index) {
        if (!this.task)
            return;
        const subtasks = this.task.subtasks ?? [];
        const sub = subtasks.find((s) => s.id === subtaskId);
        if (!sub)
            return;
        const row = parent.createDiv("planner-subtask-row");
        row.dataset.subtaskId = sub.id;
        // Drag handle
        const dragHandle = row.createEl("span", {
            cls: "planner-subtask-drag-handle",
            text: lrpText("⋮⋮"),
        });
        dragHandle.onpointerdown = (evt) => {
            evt.preventDefault();
            evt.stopPropagation();
            const rowRect = row.getBoundingClientRect();
            // Create ghost element
            const ghost = document.createElement("div");
            ghost.className = "planner-subtask-ghost";
            ghost.style.position = "fixed";
            ghost.style.left = `${rowRect.left}px`;
            ghost.style.top = `${rowRect.top}px`;
            ghost.style.width = `${rowRect.width}px`;
            ghost.style.pointerEvents = "none";
            ghost.style.zIndex = "9998";
            ghost.style.opacity = "0.9";
            ghost.style.background = getComputedStyle(row).backgroundColor || "var(--background-primary)";
            ghost.style.boxShadow = "0 4px 12px rgba(0, 0, 0, 0.25)";
            ghost.style.borderRadius = "6px";
            const inner = row.cloneNode(true);
            ghost.appendChild(inner);
            // Create drop indicator
            const indicator = document.createElement("div");
            indicator.className = "planner-subtask-drop-indicator";
            indicator.style.position = "fixed";
            indicator.style.height = "2px";
            indicator.style.backgroundColor = "var(--interactive-accent)";
            indicator.style.pointerEvents = "none";
            indicator.style.zIndex = "9999";
            indicator.style.left = `${rowRect.left}px`;
            indicator.style.width = `${rowRect.width}px`;
            indicator.style.display = "none";
            document.body.appendChild(ghost);
            document.body.appendChild(indicator);
            let dragTargetId = null;
            let dragInsertAfter = false;
            row.classList.add("planner-subtask-dragging");
            document.body.style.userSelect = "none";
            document.body.style.setProperty("-webkit-user-select", "none");
            document.body.style.cursor = "grabbing";
            const offsetY = evt.clientY - rowRect.top;
            const onMove = (moveEvt) => {
                moveEvt.preventDefault();
                const y = moveEvt.clientY - offsetY;
                ghost.style.top = `${y}px`;
                const targetEl = document.elementFromPoint(moveEvt.clientX, moveEvt.clientY);
                const targetRow = targetEl?.closest(".planner-subtask-row");
                if (!targetRow || !targetRow.dataset.subtaskId) {
                    indicator.style.display = "none";
                    dragTargetId = null;
                    return;
                }
                const targetRect = targetRow.getBoundingClientRect();
                const before = moveEvt.clientY < targetRect.top + targetRect.height / 2;
                indicator.style.display = "block";
                indicator.style.left = `${targetRect.left}px`;
                indicator.style.width = `${targetRect.width}px`;
                indicator.style.top = before
                    ? `${targetRect.top}px`
                    : `${targetRect.bottom}px`;
                dragTargetId = targetRow.dataset.subtaskId || null;
                dragInsertAfter = !before;
            };
            const onUp = async (upEvt) => {
                upEvt.preventDefault();
                window.removeEventListener("pointermove", onMove, true);
                window.removeEventListener("pointerup", onUp, true);
                this.activeDragCleanup = null;
                ghost.remove();
                indicator.remove();
                row.classList.remove("planner-subtask-dragging");
                document.body.style.userSelect = "";
                document.body.style.removeProperty("-webkit-user-select");
                document.body.style.cursor = "";
                if (dragTargetId && dragTargetId !== sub.id) {
                    await this.handleSubtaskDrop(sub.id, dragTargetId, dragInsertAfter);
                }
            };
            window.addEventListener("pointermove", onMove, true);
            window.addEventListener("pointerup", onUp, true);
            // Store cleanup in case view is closed mid-drag
            this.activeDragCleanup = () => {
                window.removeEventListener("pointermove", onMove, true);
                window.removeEventListener("pointerup", onUp, true);
                ghost.remove();
                indicator.remove();
                row.classList.remove("planner-subtask-dragging");
                document.body.style.userSelect = "";
                document.body.style.removeProperty("-webkit-user-select");
                document.body.style.cursor = "";
            };
        };
        // Checkbox
        const checkCell = row.createDiv("lrp-task-first-line-check");
        const checkbox = checkCell.createEl("input", {
            attr: { type: "checkbox" },
        });
        checkbox.checked = !!sub.completed;
        checkbox.onchange = async () => {
            if (!this.task)
                return;
            const updated = (this.task.subtasks ?? []).map((s) => s.id === sub.id ? { ...s, completed: checkbox.checked } : s);
            await this.update({ subtasks: updated });
        };
        // Title (click-to-edit)
        const titleSpan = row.createEl("span", {
            text: sub.title,
            cls: "planner-subtask-title",
        });
        if (sub.completed) {
            titleSpan.classList.add("planner-subtask-completed");
        }
        titleSpan.onclick = () => {
            const input = row.createEl("input", {
                attr: { type: "text" },
                cls: "planner-subtask-input",
            });
            input.value = sub.title;
            titleSpan.replaceWith(input);
            input.focus();
            input.select();
            const commit = async () => {
                if (!this.task)
                    return;
                const newTitle = input.value.trim() || sub.title;
                const updated = (this.task.subtasks ?? []).map((s) => s.id === sub.id ? { ...s, title: newTitle } : s);
                await this.update({ subtasks: updated });
            };
            input.onblur = () => void commit();
            input.onkeydown = (e) => {
                if (e.key === "Enter")
                    void commit();
                if (e.key === "Escape")
                    this.render();
            };
        };
        const schedule=row.createDiv('lrp-subtask-schedule');
        const patchSubtask=async fields=>{
            const updated=(this.task.subtasks || []).map(item=>item.id===sub.id ? {...item,...fields} : item);
            await this.update({subtasks:updated});
        };
        for(const [field,label] of [['startDate','开始'],['dueDate','截止']]){
            const wrapper=schedule.createEl('label',{text:label});
            const input=wrapper.createEl('input',{attr:{type:'date','aria-label':`子任务${label}日期`}});input.value=sub[field] || '';
            input.onchange=()=>patchSubtask({[field]:input.value});
        }
        const priority=schedule.createEl('select',{attr:{'aria-label':'子任务优先级'}});
        for(const name of ['Low','Medium','High','Critical'])priority.createEl('option',{text:lrpText(name),value:name});
        priority.value=sub.priority || 'Medium';priority.onchange=()=>patchSubtask({priority:priority.value});
        // Delete button
        const delBtn = row.createEl("button", {
            text: lrpText("✕"),
            cls: "planner-subtask-delete",
        });
        delBtn.onclick = async () => {
            if (!this.task)
                return;
            const updated = (this.task.subtasks ?? []).filter((s) => s.id !== sub.id);
            await this.update({ subtasks: updated });
        };
    }
    // Handle subtask drag and drop reordering
    async handleSubtaskDrop(dragId, targetId, insertAfter) {
        if (!this.task)
            return;
        // Clone the array to avoid mutating the store's data in-place before
        // the async update() call completes.
        const subtasks = [...(this.task.subtasks ?? [])];
        const dragIndex = subtasks.findIndex((s) => s.id === dragId);
        const targetIndex = subtasks.findIndex((s) => s.id === targetId);
        if (dragIndex === -1 || targetIndex === -1)
            return;
        // Remove from current position
        const [dragItem] = subtasks.splice(dragIndex, 1);
        // Insert at new position
        let newIndex = subtasks.findIndex((s) => s.id === targetId);
        if (insertAfter) {
            newIndex += 1;
        }
        subtasks.splice(newIndex, 0, dragItem);
        await this.update({ subtasks });
    }
    // ---------------------------------------------------------------------------
    // Update Helper – canonical safe
    // ---------------------------------------------------------------------------
    async update(fields) {
        if (!this.task)
            return;
        // Update canonical TaskStore via plugin.updateTask().
        // The taskStore.emit() inside updateTask triggers our subscriber which
        // re-fetches the canonical task and calls render() — no need to do either
        // again here.  Doing so caused a redundant full DOM rebuild on every edit.
        await this.plugin.updateTask(this.task.id, fields);
    }
    // ---------------------------------------------------------------------------
    // Editable Controls
    // ---------------------------------------------------------------------------
    createEditableInput(container, value, onSave) {
        const input = container.createEl("input", {
            attr: { type: "text" },
        });
        input.value = value;
        input.classList.add("planner-detail-input");
        const commit = () => onSave(input.value.trim());
        input.onblur = commit;
        input.onkeydown = (e) => {
            if (e.key === "Enter")
                commit();
        };
    }
    createEditableTextarea(container, value, onSave) {
        const area = container.createEl("textarea", {
            cls: "planner-detail-textarea",
        });
        area.value = value;
        area.onblur = () => {
            void onSave(area.value.trim());
        };
    }
    createEditableMarkdown(container, value, onSave) {
        let isEditing = false;
        const wrapper = container.createDiv("planner-markdown-wrapper");
        const toolbar = wrapper.createDiv("planner-markdown-toolbar");
        const toggleBtn = toolbar.createEl("button", {
            cls: "planner-markdown-toggle",
            text: isEditing ? "Preview" : "Edit",
        });
        const previewContainer = wrapper.createDiv("planner-markdown-preview");
        const editContainer = wrapper.createDiv("planner-markdown-edit");
        // Setup preview
        const renderPreview = async () => {
            previewContainer.empty();
            if (value.trim()) {
                await obsidian.MarkdownRenderer.render(this.app, value, previewContainer, "", this.plugin);
            }
            else {
                previewContainer.createEl("p", {
                    text: lrpText("No description"),
                    cls: "planner-markdown-empty",
                });
            }
        };
        // Setup editor
        const setupEditor = () => {
            editContainer.empty();
            const textarea = editContainer.createEl("textarea", {
                cls: "planner-markdown-textarea",
            });
            textarea.value = value;
            textarea.focus();
            const saveEdit = async () => {
                const newValue = textarea.value;
                value = newValue;
                await onSave(newValue);
            };
            textarea.onblur = () => {
                void saveEdit();
            };
            textarea.onkeydown = (e) => {
                if (e.key === "Enter" && e.ctrlKey) {
                    void saveEdit();
                }
            };
        };
        // Setup toggle behavior
        toggleBtn.onclick = async () => {
            isEditing = !isEditing;
            toggleBtn.setText(isEditing ? "Preview" : "Edit");
            if (isEditing) {
                previewContainer.style.display = "none";
                editContainer.style.display = "block";
                setupEditor();
            }
            else {
                editContainer.style.display = "none";
                previewContainer.style.display = "block";
                await renderPreview();
            }
        };
        // Initial state: show preview
        editContainer.style.display = "none";
        void renderPreview();
    }
    createEditableSelect(container, value, options, onSave, translateLabels = false) {
        const select = container.createEl("select", {
            cls: "planner-detail-select",
        });
        for (const opt of options) {
            const optionEl = select.createEl("option", { text: translateLabels ? lrpText(opt) : opt, value: opt });
            if (opt === value)
                optionEl.selected = true;
        }
        select.onchange = () => {
            void onSave(select.value);
        };
    }
    createEditableDateTime(container, value, onSave) {
        const input = container.createEl("input", {
            attr: { type: "date" },
            cls: "planner-detail-date",
        });
        if (value) {
            // Handle both YYYY-MM-DD and ISO format (for backward compatibility)
            const dateStr = value.includes('T') ? value.slice(0, 10) : value;
            input.value = dateStr;
        }
        input.onchange = () => {
            // Store as YYYY-MM-DD format
            void onSave(input.value);
        };
    }
    // ---------------------------------------------------------------------------
    // Dependencies
    // ---------------------------------------------------------------------------
    renderDependencies(container, task) {
        const dependencies = task.dependencies || [];
        const allTasks = this.getAllTasks();
        const depContainer = container.createDiv("planner-dependency-container");
        // Display existing dependencies
        const assignedDepsDiv = depContainer.createDiv("planner-assigned-dependencies");
        if (dependencies.length === 0) {
            assignedDepsDiv.createEl("span", {
                text: lrpText("No dependencies"),
                cls: "planner-no-dependencies"
            });
        }
        else {
            dependencies.forEach((dep, index) => {
                const predecessor = allTasks.find(t => t.id === dep.predecessorId);
                if (predecessor) {
                    const depRow = assignedDepsDiv.createDiv({
                        cls: "planner-dependency-row"
                    });
                    // Dependency type label
                    const typeLabels = {
                        FS: "Finish-to-Start",
                        SS: "Start-to-Start",
                        FF: "Finish-to-Finish",
                        SF: "Start-to-Finish"
                    };
                    depRow.createEl("span", {
                        cls: "planner-dependency-type",
                        text: typeLabels[dep.type]
                    });
                    // Task title
                    const predecessorLink=depRow.createEl("button", {
                        cls: "planner-dependency-task lrp-predecessor-link",
                        text: predecessor.title,
                        attr:{type:'button'}
                    });
                    predecessorLink.onclick=event=>{event.stopPropagation();this.plugin.openTaskDetail(predecessor);};
                    // Remove button
                    const removeBtn = depRow.createEl("span", {
                        cls: "planner-dependency-remove",
                        text: lrpText("×")
                    });
                    removeBtn.onclick = async () => {
                        const newDeps = dependencies.filter((_, i) => i !== index);
                        await this.update({ dependencies: newDeps });
                    };
                }
            });
        }
        // Add dependency controls
        const addDepDiv = depContainer.createDiv("planner-add-dependency");
        // Filter out: this task, its children, and tasks already added as dependencies
        const availableTasks = allTasks.filter(t => {
            if (t.id === task.id)
                return false; // Can't depend on itself
            if (t.parentId === task.id)
                return false; // Can't depend on child
            if (dependencies.some(d => d.predecessorId === t.id))
                return false; // Already added
            return true;
        });
        if (availableTasks.length > 0) {
            // Task selector
            const taskSelect = addDepDiv.createEl("select", {
                cls: "planner-dependency-task-select"
            });
            taskSelect.createEl("option", { text: lrpText("Select task..."), value: "" });
            availableTasks.forEach(t => {
                const indent = t.parentId ? "  └ " : "";
                taskSelect.createEl("option", {
                    text: indent + t.title,
                    value: t.id
                });
            });
            // Dependency type selector
            const typeSelect = addDepDiv.createEl("select", {
                cls: "planner-dependency-type-select"
            });
            typeSelect.createEl("option", { text: lrpText("Finish-to-Start"), value: "FS" });
            typeSelect.createEl("option", { text: lrpText("Start-to-Start"), value: "SS" });
            typeSelect.createEl("option", { text: lrpText("Finish-to-Finish"), value: "FF" });
            typeSelect.createEl("option", { text: lrpText("Start-to-Finish"), value: "SF" });
            // Add button
            const addBtn = addDepDiv.createEl("button", {
                cls: "planner-dependency-add-btn",
                text: lrpText("Add")
            });
            addBtn.onclick = async () => {
                if (taskSelect.value) {
                    const newDep = {
                        predecessorId: taskSelect.value,
                        type: typeSelect.value
                    };
                    // Check for circular dependencies
                    if (this.wouldCreateCircularDependency(task.id, newDep.predecessorId)) {
                        new obsidian.Notice("无法添加：这会形成循环依赖关系。");
                        return;
                    }
                    const newDeps = [...dependencies, newDep];
                    await this.update({ dependencies: newDeps });
                }
            };
        }
        else {
            addDepDiv.createEl("div", {
                text: lrpText("No available tasks to add as dependencies."),
                cls: "planner-no-dependencies-hint"
            });
        }
    }
    getAllTasks() {
        // Get tasks directly from the plugin's TaskStore (single source of truth)
        // This works regardless of which view is open (Grid, Timeline, Board, etc.)
        return this.plugin.taskStore.getAll();
    }
    wouldCreateCircularDependency(taskId, predecessorId) {
        const allTasks = this.getAllTasks();
        const visited = new Set();
        // Walk the dependency chain from predecessor
        const checkChain = (currentId) => {
            if (currentId === taskId)
                return true; // Circular!
            if (visited.has(currentId))
                return false;
            visited.add(currentId);
            const current = allTasks.find(t => t.id === currentId);
            if (!current || !current.dependencies)
                return false;
            for (const dep of current.dependencies) {
                if (checkChain(dep.predecessorId))
                    return true;
            }
            return false;
        };
        return checkChain(predecessorId);
    }
    // ---------------------------------------------------------------------------
    // Links / Attachments
    // ---------------------------------------------------------------------------
    renderLinks(container, task) {
        const links = task.links || [];
        const linkContainer = container.createDiv("planner-link-container");
        // Display existing links
        const assignedLinksDiv = linkContainer.createDiv("planner-assigned-links");
        if (links.length === 0) {
            assignedLinksDiv.createEl("span", {
                text: lrpText("No links or attachments"),
                cls: "planner-no-links"
            });
        }
        else {
            links.forEach((link, index) => {
                const linkRow = assignedLinksDiv.createDiv({
                    cls: "planner-link-row"
                });
                // Link icon based on type
                linkRow.createEl("span", {
                    cls: "planner-link-icon",
                    text: link.type === "obsidian" ? "📝" : "🔗"
                });
                // Link title (clickable)
                const linkEl = linkRow.createEl("a", {
                    cls: "planner-link-title",
                    text: link.title
                });
                if (link.type === "obsidian") {
                    // Obsidian internal link
                    linkEl.onclick = (e) => {
                        e.preventDefault();
                        this.app.workspace.openLinkText(link.url, "", false);
                    };
                }
                else {
                    // External link
                    linkEl.href = link.url;
                    linkEl.setAttribute("target", "_blank");
                    linkEl.setAttribute("rel", "noopener noreferrer");
                }
                // Remove button
                const removeBtn = linkRow.createEl("span", {
                    cls: "planner-link-remove",
                    text: lrpText("×")
                });
                removeBtn.onclick = async () => {
                    const newLinks = links.filter((_, i) => i !== index);
                    await this.update({ links: newLinks });
                };
            });
        }
        // Add link controls
        const addLinkDiv = linkContainer.createDiv("planner-add-link");
        // Link title input
        const titleInput = addLinkDiv.createEl("input", {
            cls: "planner-link-title-input",
            attr: {
                type: "text",
                placeholder: lrpText("Link title")
            }
        });
        // Link URL input
        const urlInput = addLinkDiv.createEl("input", {
            cls: "planner-link-url-input",
            attr: {
                type: "text",
                placeholder: lrpText("URL or [[Obsidian Link]]")
            }
        });
        // Add button
        const addBtn = addLinkDiv.createEl("button", {
            cls: "planner-link-add-btn",
            text: lrpText("Add Link")
        });
        addBtn.onclick = async () => {
            const title = titleInput.value.trim();
            const url = urlInput.value.trim();
            if (!title || !url) {
                return;
            }
            // Determine link type
            let linkType = "external";
            let cleanUrl = url;
            // Check if it's an Obsidian internal link ([[Page]] or [[Page|Alias]])
            const obsidianLinkMatch = url.match(/^\[\[([^\]|]+)(?:\|[^\]]+)?\]\]$/);
            if (obsidianLinkMatch) {
                linkType = "obsidian";
                cleanUrl = obsidianLinkMatch[1]; // Extract the page name
            }
            const newLink = {
                id: this.createLinkId(),
                title,
                url: cleanUrl,
                type: linkType
            };
            const newLinks = [...links, newLink];
            await this.update({ links: newLinks });
            // Clear inputs
            titleInput.value = "";
            urlInput.value = "";
        };
        // Add hint text
        const hintDiv = linkContainer.createDiv("planner-link-hint");
        hintDiv.createEl("small", {
            text: lrpText("Tip: Use [[Page Name]] for Obsidian links or http(s):// for external links"),
            cls: "planner-link-hint-text"
        });
    }
    createLinkId() {
        if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
            return crypto.randomUUID();
        }
        return `link-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    }
    // Tags
    // ---------------------------------------------------------------------------
    renderTagSelector(container, task) {
        const settings = this.plugin.settings;
        const availableTags = settings.availableTags || [];
        const owningProject = getLrpTaskTarget(this.plugin,task)?.project;
        const projectId = owningProject?.id || settings.activeProjectId;
        const inheritedIds = new Set(getLrpProjectTags(settings,projectId).map(tag=>tag.id));
        const ownTags = task.tags || [];
        const taskTags = [...new Set([...inheritedIds,...ownTags])];
        const tagContainer = container.createDiv("planner-tag-container");
        const assignedTagsDiv = tagContainer.createDiv("planner-assigned-tags");
        if (taskTags.length === 0) {
            assignedTagsDiv.createEl("span", {
                text: lrpText("No tags assigned"),
                cls: "planner-no-tags"
            });
        }
        else {
            taskTags.forEach((tagId) => {
                const tag = availableTags.find((t) => t.id === tagId);
                if (tag) {
                    const badge = assignedTagsDiv.createDiv({
                        cls: "planner-tag-badge",
                        text: tag.name
                    });
                    badge.style.backgroundColor = tag.color;
                    if (inheritedIds.has(tagId)) {
                        badge.classList.add('planner-tag-inherited');
                        badge.title = '来自项目标签';
                    }
                    else {
                        const removeBtn = badge.createEl("span", {
                            cls: "planner-tag-remove",
                            text: lrpText("×")
                        });
                        removeBtn.onclick = async () => {
                            const newTags = ownTags.filter(id => id !== tagId);
                            await this.update({ tags: newTags });
                        };
                    }
                }
            });
        }
        if (availableTags.length > 0) {
            const addTagDiv = tagContainer.createDiv("planner-add-tag");
            const select = addTagDiv.createEl("select", {
                cls: "planner-tag-select"
            });
            select.createEl("option", { text: lrpText("Add tag..."), value: "" });
            availableTags.forEach((tag) => {
                if (!taskTags.includes(tag.id)) {
                    select.createEl("option", { text: tag.name, value: tag.id });
                }
            });
            select.onchange = async () => {
                if (select.value) {
                    const newTags = [...ownTags, select.value];
                    await this.update({ tags: newTags });
                }
            };
        }
        const form=tagContainer.createDiv('lrp-inline-tag-create');
        const nameInput=form.createEl('input',{attr:{type:'text',placeholder:'新标签名称','aria-label':'新标签名称'}});
        const colorInput=form.createEl('input',{attr:{type:'color','aria-label':'标签颜色'}});
        colorInput.value=LRP_BUCKET_PALETTE[availableTags.length % LRP_BUCKET_PALETTE.length];
        const createButton=form.createEl('button',{text:'创建并添加'});
        let pending=false;
        const create=async()=>{
            if (pending) return;
            if (!nameInput.value.trim()) {nameInput.focus();return;}
            pending=true;createButton.disabled=true;
            try {
                const tag=createPersonalTag(this.plugin.settings,nameInput.value,colorInput.value);
                await this.plugin.saveSettings();
                await this.update({tags:[...new Set([...(task.tags || []),tag.id])]});
            } finally {pending=false;createButton.disabled=false;}
        };
        createButton.onclick=create;
        nameInput.onkeydown=event=>{if(event.key==="Enter"){event.preventDefault();void create();}};
    }
    // Helpers
    // ---------------------------------------------------------------------------
    // ---------------------------------------------------------------------------
    // Duration (auto-calculated read-only)
    // ---------------------------------------------------------------------------
    renderDurationRow(container, task, isRolledUp) {
        const wrapper = container.createDiv("planner-duration-row");
        if (isRolledUp)
            wrapper.classList.add("planner-rolled-up");
        wrapper.createEl("h3", { text: lrpText("Duration") });
        const durationValue = wrapper.createDiv("planner-duration-value");
        if (task.startDate && task.dueDate) {
            // Parse as local midnight to match GridView (avoid UTC shift with new Date(string))
            const sp = task.startDate.split("-").map(Number);
            const ep = task.dueDate.split("-").map(Number);
            const start = new Date(sp[0], sp[1] - 1, sp[2]);
            const end = new Date(ep[0], ep[1] - 1, ep[2]);
            const diffMs = end.getTime() - start.getTime();
            const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
            if (diffDays >= 0) {
                durationValue.textContent = `${diffDays} 天`;
            }
            else {
                durationValue.textContent = lrpText("Invalid range");
                durationValue.classList.add("planner-duration-invalid");
            }
        }
        else {
            durationValue.textContent = lrpText("Set start & due dates");
            durationValue.classList.add("planner-duration-placeholder");
        }
    }
    // ---------------------------------------------------------------------------
    // % Complete
    // ---------------------------------------------------------------------------
    renderPercentComplete(container, task, isRolledUp) {
        const wrapper = container.createDiv("planner-percent-complete-wrapper");
        if (isRolledUp)
            wrapper.classList.add("planner-rolled-up");
        wrapper.createDiv({
            cls: "planner-percent-display",
            text: String(task.percentComplete ?? 0)
        });
        wrapper.createSpan({ text: lrpText("%"), cls: "planner-percent-suffix" });
        wrapper.createSpan({
            text: lrpText(isRolledUp ? "(rolled up from subtasks)" : "(calculated from effort)"),
            cls: "planner-percent-hint"
        });
        if (isRolledUp)
            wrapper.title = lrpText("Rolled up from subtasks");
    }
    // ---------------------------------------------------------------------------
    // Effort section (Completed + Remaining = Total)
    // ---------------------------------------------------------------------------
    renderEffortSection(container, task, isRolledUp) {
        const section = container.createDiv("planner-effort-section");
        const heading = section.createEl("h3", { text: lrpText("Effort") });
        if (isRolledUp) {
            heading.createSpan({ text: lrpText(" (rolled up)"), cls: "planner-rolled-up-hint" });
        }
        const grid = section.createDiv("planner-effort-grid");
        const completed = task.effortCompleted ?? 0;
        const remaining = task.effortRemaining ?? 0;
        const total = completed + remaining;
        // Completed
        const completedCol = grid.createDiv("planner-effort-col");
        completedCol.createDiv({ text: lrpText("Completed"), cls: "planner-effort-label" });
        if (isRolledUp) {
            const readonlyCompleted = completedCol.createDiv({ cls: "planner-effort-readonly planner-rolled-up" });
            readonlyCompleted.textContent = completed > 0 ? String(completed) : "0";
            readonlyCompleted.title = lrpText("Rolled up from subtasks");
        }
        else {
            const completedInput = completedCol.createEl("input", {
                attr: { type: "number", min: "0", step: "0.5", placeholder: lrpText("0") },
                cls: "planner-effort-input"
            });
            completedInput.value = completed ? String(completed) : "";
            // Event handler — Microsoft Planner style: changing completed auto-adjusts remaining from total
            const commitCompleted = async () => {
                const c = parseFloat(completedInput.value) || 0;
                const tot = (task.effortCompleted ?? 0) + (task.effortRemaining ?? 0);
                const r = Math.max(0, tot - c);
                await this.update({ effortCompleted: c, effortRemaining: r });
            };
            completedInput.onblur = commitCompleted;
            completedInput.onkeydown = (e) => { if (e.key === "Enter")
                void commitCompleted(); };
        }
        // Plus sign
        const plusCol = grid.createDiv("planner-effort-operator");
        plusCol.createSpan({ text: lrpText("+") });
        // Remaining
        const remainingCol = grid.createDiv("planner-effort-col");
        remainingCol.createDiv({ text: lrpText("Remaining"), cls: "planner-effort-label" });
        if (isRolledUp) {
            const readonlyRemaining = remainingCol.createDiv({ cls: "planner-effort-readonly planner-rolled-up" });
            readonlyRemaining.textContent = remaining > 0 ? String(remaining) : "0";
            readonlyRemaining.title = lrpText("Rolled up from subtasks");
        }
        else {
            const remainingInput = remainingCol.createEl("input", {
                attr: { type: "number", min: "0", step: "0.5", placeholder: lrpText("0") },
                cls: "planner-effort-input"
            });
            remainingInput.value = remaining ? String(remaining) : "";
            // Changing remaining adjusts the total (completed stays fixed)
            const commitRemaining = async () => {
                const r = parseFloat(remainingInput.value) || 0;
                await this.update({ effortRemaining: r });
            };
            remainingInput.onblur = commitRemaining;
            remainingInput.onkeydown = (e) => { if (e.key === "Enter")
                void commitRemaining(); };
        }
        // Equals sign
        const equalsCol = grid.createDiv("planner-effort-operator");
        equalsCol.createSpan({ text: lrpText("=") });
        // Total (always read-only)
        const totalCol = grid.createDiv("planner-effort-col");
        totalCol.createDiv({ text: lrpText("Total"), cls: "planner-effort-label" });
        if (isRolledUp) {
            const readonlyTotal = totalCol.createDiv({ cls: "planner-effort-readonly planner-rolled-up" });
            readonlyTotal.textContent = total > 0 ? String(total) : "0";
            readonlyTotal.title = lrpText("Rolled up from subtasks");
        }
        else {
            const totalInput = totalCol.createEl("input", {
                attr: { type: "number", readonly: "true" },
                cls: "planner-effort-input planner-effort-total"
            });
            totalInput.value = total > 0 ? String(total) : "";
        }
        // Unit label
        const unitLabel = grid.createDiv("planner-effort-unit");
        unitLabel.createSpan({ text: lrpText("hours") });
    }
    // ---------------------------------------------------------------------------
    // Cost section
    // ---------------------------------------------------------------------------
    renderCostSection(container, task, isRolledUp) {
        const section = container.createDiv("planner-cost-section");
        const heading = section.createEl("h3", { text: lrpText("Cost") });
        if (isRolledUp) {
            heading.createSpan({ text: lrpText(" (rolled up)"), cls: "planner-rolled-up-hint" });
        }
        // Resolve project for rate/currency
        const settings = this.plugin.settings;
        const project = settings.projects?.find(p => p.id === settings.activeProjectId);
        const currency = project?.currencySymbol || "$";
        // --- Cost Type selector (fixed vs hourly) ---
        if (!isRolledUp) {
            const typeRow = section.createDiv("planner-cost-type-row");
            typeRow.createSpan({ text: lrpText("Cost Type:"), cls: "planner-cost-type-label" });
            const typeSelect = typeRow.createEl("select", { cls: "planner-cost-type-select" });
            typeSelect.createEl("option", { text: lrpText("None"), attr: { value: "" } });
            typeSelect.createEl("option", { text: lrpText("Fixed"), attr: { value: "fixed" } });
            typeSelect.createEl("option", { text: lrpText("Hourly"), attr: { value: "hourly" } });
            typeSelect.value = task.costType || "";
            typeSelect.onchange = async () => {
                const val = typeSelect.value;
                if (val === "") {
                    await this.update({ costType: undefined, costEstimate: undefined, costActual: undefined, hourlyRate: undefined });
                }
                else {
                    await this.update({ costType: val });
                }
            };
        }
        const costType = task.costType;
        if (!costType)
            return; // No cost tracking for this task
        // --- Cost values grid ---
        const grid = section.createDiv("planner-cost-grid");
        const estimated = getTaskEstimatedCost(task, project);
        const actual = getTaskActualCost(task, project);
        const variance = estimated - actual;
        // Estimated column
        const estCol = grid.createDiv("planner-cost-col");
        estCol.createDiv({ text: lrpText("Estimated"), cls: "planner-cost-label" });
        if (isRolledUp || costType === "hourly") {
            const readonlyEst = estCol.createDiv({ cls: "planner-cost-readonly" });
            if (isRolledUp)
                readonlyEst.classList.add("planner-rolled-up");
            readonlyEst.textContent = formatCurrency(estimated, currency);
            if (costType === "hourly")
                readonlyEst.title = lrpText("Calculated from effort × rate");
            if (isRolledUp)
                readonlyEst.title = lrpText("Rolled up from subtasks");
        }
        else {
            const estInput = estCol.createEl("input", {
                attr: { type: "number", min: "0", step: "0.01", placeholder: lrpText("0") },
                cls: "planner-cost-input"
            });
            estInput.value = task.costEstimate ? String(task.costEstimate) : "";
            estInput.setAttribute("aria-label","预计金额");
            const commitEst = async () => {
                const val = parseFloat(estInput.value) || 0;
                await this.update({ costEstimate: val });
            };
            estInput.onblur = commitEst;
            estInput.onkeydown = (e) => { if (e.key === "Enter")
                void commitEst(); };
        }
        // Actual column
        const actCol = grid.createDiv("planner-cost-col");
        actCol.createDiv({ text: lrpText("Actual"), cls: "planner-cost-label" });
        if (isRolledUp || costType === "hourly") {
            const readonlyAct = actCol.createDiv({ cls: "planner-cost-readonly" });
            if (isRolledUp)
                readonlyAct.classList.add("planner-rolled-up");
            readonlyAct.textContent = formatCurrency(actual, currency);
            if (costType === "hourly")
                readonlyAct.title = lrpText("Calculated from effort completed × rate");
            if (isRolledUp)
                readonlyAct.title = lrpText("Rolled up from subtasks");
        }
        else {
            const actInput = actCol.createEl("input", {
                attr: { type: "number", min: "0", step: "0.01", placeholder: lrpText("0") },
                cls: "planner-cost-input"
            });
            actInput.value = task.costActual ? String(task.costActual) : "";
            actInput.setAttribute("aria-label","实际金额");
            const commitAct = async () => {
                const val = parseFloat(actInput.value) || 0;
                await this.update({ costActual: val });
            };
            actInput.onblur = commitAct;
            actInput.onkeydown = (e) => { if (e.key === "Enter")
                void commitAct(); };
        }
        // Variance column (always read-only)
        const varCol = grid.createDiv("planner-cost-col");
        varCol.createDiv({ text: lrpText("Variance"), cls: "planner-cost-label" });
        const varDisplay = varCol.createDiv({ cls: "planner-cost-readonly planner-cost-variance" });
        varDisplay.textContent = formatVariance(variance, currency);
        if (variance < 0)
            varDisplay.classList.add("planner-cost-over-budget");
        else if (variance > 0)
            varDisplay.classList.add("planner-cost-under-budget");
        // --- Hourly rate override (only for hourly type, non-rolled-up) ---
        if (costType === "hourly" && !isRolledUp) {
            const rateRow = section.createDiv("planner-cost-rate-row");
            const defaultRate = project?.defaultHourlyRate ?? 0;
            rateRow.createSpan({ text: lrpText("Hourly Rate:"), cls: "planner-cost-rate-label" });
            const rateInput = rateRow.createEl("input", {
                attr: { type: "number", min: "0", step: "0.01", placeholder: String(defaultRate) },
                cls: "planner-cost-rate-input"
            });
            rateInput.value = task.hourlyRate != null ? String(task.hourlyRate) : "";
            const rateHint = rateRow.createSpan({ cls: "planner-cost-rate-hint" });
            rateHint.textContent = task.hourlyRate != null
                ? `(overrides project default: ${currency}${defaultRate}/hr)`
                : `(project default: ${currency}${defaultRate}/hr)`;
            const commitRate = async () => {
                const val = rateInput.value.trim();
                if (val === "") {
                    await this.update({ hourlyRate: undefined });
                }
                else {
                    await this.update({ hourlyRate: parseFloat(val) || 0 });
                }
            };
            rateInput.onblur = commitRate;
            rateInput.onkeydown = (e) => { if (e.key === "Enter")
                void commitRate(); };
        }
    }
    createSubtaskId() {
        if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
            return crypto.randomUUID();
        }
        return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    }
}

const VIEW_TYPE_DEPENDENCY_GRAPH = "lrp-program-dependency-graph";
class DependencyGraphView extends obsidian.ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.canvas = null;
        this.nodes = [];
        this.edges = [];
        this.selectedNode = null;
        this.dragNode = null;
        this.animationFrame = null;
        this.unsubscribe = null;
        this.resizeHandler = null;
        this.needsRefresh = false;
        this.closed = false;
        this.plugin = plugin;
    }
    getViewType() {
        return VIEW_TYPE_DEPENDENCY_GRAPH;
    }
    getDisplayText() {
        return lrpText("Dependency Graph");
    }
    getIcon() {
        return "git-fork";
    }
    async onOpen() {
        const container = this.containerEl;
        container.empty();
        container.addClass("planner-graph-wrapper");
        // Render global navigation header (shared)
        renderPlannerHeader(container, this.plugin, {
            active: "graph",
            onProjectChange: async () => {
                await this.plugin.taskStore.load();
                await this.refresh();
            }
        });
        // Graph-specific controls
        const graphControls = container.createDiv("planner-graph-controls-bar");
        const refreshBtn = graphControls.createEl("button", {
            text: lrpText("Refresh"),
            cls: "planner-graph-btn"
        });
        refreshBtn.onclick = () => this.refresh();
        const resetBtn = graphControls.createEl("button", {
            text: lrpText("Reset Layout"),
            cls: "planner-graph-btn"
        });
        resetBtn.onclick = () => this.resetLayout();
        // Canvas container
        const canvasContainer = container.createDiv("planner-graph-canvas-container");
        this.canvas = canvasContainer.createEl("canvas", {
            cls: "planner-graph-canvas"
        });
        // Set canvas size
        this.resizeCanvas();
        this.resizeHandler = () => this.resizeCanvas();
        this.registerDomEvent(window, "resize", this.resizeHandler);
        // Setup mouse events
        this.setupMouseEvents();
        // Load and render
        await this.plugin.taskStore.ensureLoaded();
        this.unsubscribe = this.plugin.taskStore.subscribe(() => this.refresh());
        await this.refresh();
    }
    async onClose() {
        this.closed = true;
        if (this.animationFrame) {
            cancelAnimationFrame(this.animationFrame);
            this.animationFrame = null;
        }
        // registerDomEvent handles resize, mousemove, mouseup cleanup automatically
        this.containerEl.empty();
        if (this.unsubscribe) {
            this.unsubscribe();
            this.unsubscribe = null;
        }
    }
    // Old custom header removed in favor of shared helper
    resizeCanvas() {
        if (!this.canvas)
            return;
        const container = this.canvas.parentElement;
        if (!container)
            return;
        const rect = container.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        this.canvas.width = rect.width * dpr;
        this.canvas.height = rect.height * dpr;
        this.canvas.style.width = `${rect.width}px`;
        this.canvas.style.height = `${rect.height}px`;
        const ctx = this.canvas.getContext("2d");
        if (ctx)
            ctx.scale(dpr, dpr);
        this.render();
    }
    setupMouseEvents() {
        if (!this.canvas)
            return;
        let isDragging = false;
        let offsetX = 0;
        let offsetY = 0;
        this.registerDomEvent(this.canvas, "mousedown", (e) => {
            if (!this.canvas)
                return;
            const rect = this.canvas.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            // Find clicked node
            for (const node of this.nodes) {
                const dx = x - node.x;
                const dy = y - node.y;
                const distance = Math.sqrt(dx * dx + dy * dy);
                if (distance < 30) {
                    e.preventDefault();
                    e.stopPropagation();
                    this.dragNode = node;
                    isDragging = true;
                    offsetX = dx;
                    offsetY = dy;
                    this.selectedNode = node;
                    this.render();
                    return;
                }
            }
            this.selectedNode = null;
            this.render();
        });
        // Bind mousemove/mouseup to document so drag continues outside canvas
        this.registerDomEvent(document, "mousemove", (e) => {
            if (isDragging && this.dragNode && this.canvas) {
                e.preventDefault();
                const rect = this.canvas.getBoundingClientRect();
                this.dragNode.x = e.clientX - rect.left - offsetX;
                this.dragNode.y = e.clientY - rect.top - offsetY;
                this.dragNode.vx = 0;
                this.dragNode.vy = 0;
                this.render();
            }
        });
        this.registerDomEvent(document, "mouseup", (_e) => {
            if (isDragging && this.dragNode) {
                // Zero velocity so the node stays where dropped
                this.dragNode.vx = 0;
                this.dragNode.vy = 0;
            }
            isDragging = false;
            this.dragNode = null;
            // If a refresh was deferred during the drag, run it now
            if (this.needsRefresh) {
                this.refresh();
            }
        });
        // Double click to open task details
        this.registerDomEvent(this.canvas, "dblclick", (e) => {
            if (!this.selectedNode)
                return;
            this.plugin.openTaskDetail(this.selectedNode.task);
        });
    }
    async refresh() {
        if (this.closed)
            return;
        // Don't rebuild graph while user is dragging a node
        if (this.dragNode) {
            this.needsRefresh = true;
            return;
        }
        this.needsRefresh = false;
        const tasks = this.getAllTasks();
        this.buildGraph(tasks);
        this.startSimulation();
    }
    getAllTasks() {
        const store = this.plugin.taskStore;
        if (!store)
            return [];
        return this.plugin.settings.showAllProjects ? (this.plugin.settings.projects || []).flatMap(p=>store.getAllForProject(p.id)) : store.getAll();
    }
    buildGraph(tasks) {
        this.nodes = [];
        this.edges = [];
        // Only include tasks that have dependencies or are dependencies
        const tasksWithDeps = tasks.filter(t => {
            const hasDeps = (t.dependencies || []).length > 0;
            const isDep = tasks.some(other => (other.dependencies || []).some(d => d.predecessorId === t.id));
            return hasDeps || isDep;
        });
        if (tasksWithDeps.length === 0) {
            // Show message if no dependencies
            this.nodes = [];
            this.edges = [];
            this.render();
            return;
        }
        // Create nodes
        const width = this.canvas?.width || 800;
        const height = this.canvas?.height || 600;
        tasksWithDeps.forEach((task, index) => {
            const angle = (index / tasksWithDeps.length) * Math.PI * 2;
            const radius = Math.min(width, height) / 3;
            this.nodes.push({
                id: task.id,
                task,
                x: width / 2 + Math.cos(angle) * radius,
                y: height / 2 + Math.sin(angle) * radius,
                vx: 0,
                vy: 0
            });
        });
        // Create edges
        tasksWithDeps.forEach(task => {
            (task.dependencies || []).forEach(dep => {
                this.edges.push({
                    source: dep.predecessorId,
                    target: task.id,
                    type: dep.type
                });
            });
        });
    }
    startSimulation() {
        if (this.animationFrame) {
            cancelAnimationFrame(this.animationFrame);
        }
        let iterations = 0;
        const maxIterations = 300;
        const animate = () => {
            if (this.closed)
                return;
            if (iterations < maxIterations) {
                this.applyForces();
                this.render();
                iterations++;
                this.animationFrame = requestAnimationFrame(animate);
            }
        };
        animate();
    }
    applyForces() {
        const repulsionStrength = 5000;
        const attractionStrength = 0.01;
        const damping = 0.8;
        // Repulsion between all nodes
        for (let i = 0; i < this.nodes.length; i++) {
            for (let j = i + 1; j < this.nodes.length; j++) {
                const node1 = this.nodes[i];
                const node2 = this.nodes[j];
                const dx = node2.x - node1.x;
                const dy = node2.y - node1.y;
                const distance = Math.sqrt(dx * dx + dy * dy) || 1;
                const force = repulsionStrength / (distance * distance);
                const fx = (dx / distance) * force;
                const fy = (dy / distance) * force;
                if (node1 !== this.dragNode) {
                    node1.vx -= fx;
                    node1.vy -= fy;
                }
                if (node2 !== this.dragNode) {
                    node2.vx += fx;
                    node2.vy += fy;
                }
            }
        }
        // Attraction along edges
        this.edges.forEach(edge => {
            const source = this.nodes.find(n => n.id === edge.source);
            const target = this.nodes.find(n => n.id === edge.target);
            if (source && target) {
                const dx = target.x - source.x;
                const dy = target.y - source.y;
                const distance = Math.sqrt(dx * dx + dy * dy) || 1;
                const force = distance * attractionStrength;
                const fx = (dx / distance) * force;
                const fy = (dy / distance) * force;
                if (source !== this.dragNode) {
                    source.vx += fx;
                    source.vy += fy;
                }
                if (target !== this.dragNode) {
                    target.vx -= fx;
                    target.vy -= fy;
                }
            }
        });
        // Update positions
        this.nodes.forEach(node => {
            if (node !== this.dragNode) {
                node.x += node.vx;
                node.y += node.vy;
                node.vx *= damping;
                node.vy *= damping;
                // Keep nodes within bounds
                const margin = 50;
                if (this.canvas) {
                    const dpr = window.devicePixelRatio || 1;
                    const logicalW = this.canvas.width / dpr;
                    const logicalH = this.canvas.height / dpr;
                    node.x = Math.max(margin, Math.min(logicalW - margin, node.x));
                    node.y = Math.max(margin, Math.min(logicalH - margin, node.y));
                }
            }
        });
    }
    render() {
        if (!this.canvas)
            return;
        const ctx = this.canvas.getContext("2d");
        if (!ctx)
            return;
        // Clear (use logical dimensions since ctx is already scaled by dpr)
        const dpr = window.devicePixelRatio || 1;
        const logicalW = this.canvas.width / dpr;
        const logicalH = this.canvas.height / dpr;
        ctx.clearRect(0, 0, logicalW, logicalH);
        // Check if empty
        if (this.nodes.length === 0) {
            ctx.fillStyle = getComputedStyle(document.body).getPropertyValue("--text-muted");
            ctx.font = "14px var(--font-interface)";
            ctx.textAlign = "center";
            ctx.fillText("No task dependencies to visualize", logicalW / 2, logicalH / 2);
            ctx.fillText("Create dependencies in the Task Details panel", logicalW / 2, logicalH / 2 + 25);
            return;
        }
        // Draw edges
        this.edges.forEach(edge => {
            const source = this.nodes.find(n => n.id === edge.source);
            const target = this.nodes.find(n => n.id === edge.target);
            if (source && target) {
                this.drawEdge(ctx, source, target, edge.type);
            }
        });
        // Draw nodes
        this.nodes.forEach(node => {
            this.drawNode(ctx, node, node === this.selectedNode);
        });
    }
    drawEdge(ctx, source, target, type) {
        // Edge colors by type
        const colors = {
            FS: "#0a84ff", // Finish-to-Start (blue)
            SS: "#2f9e44", // Start-to-Start (green)
            FF: "#ff8c00", // Finish-to-Finish (orange)
            SF: "#d70022" // Start-to-Finish (red)
        };
        ctx.strokeStyle = colors[type] || "#666";
        ctx.lineWidth = 2;
        ctx.setLineDash([]);
        // Calculate arrow
        const dx = target.x - source.x;
        const dy = target.y - source.y;
        const angle = Math.atan2(dy, dx);
        // Shorten line to not overlap nodes
        const startX = source.x + Math.cos(angle) * 30;
        const startY = source.y + Math.sin(angle) * 30;
        const endX = target.x - Math.cos(angle) * 30;
        const endY = target.y - Math.sin(angle) * 30;
        // Draw line
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.lineTo(endX, endY);
        ctx.stroke();
        // Draw arrowhead
        const arrowSize = 10;
        ctx.beginPath();
        ctx.moveTo(endX, endY);
        ctx.lineTo(endX - arrowSize * Math.cos(angle - Math.PI / 6), endY - arrowSize * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(endX - arrowSize * Math.cos(angle + Math.PI / 6), endY - arrowSize * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fillStyle = colors[type] || "#666";
        ctx.fill();
        // Draw type label
        const midX = (startX + endX) / 2;
        const midY = (startY + endY) / 2;
        ctx.fillStyle = getComputedStyle(document.body).getPropertyValue("--background-primary");
        ctx.fillRect(midX - 15, midY - 8, 30, 16);
        ctx.fillStyle = colors[type] || "#666";
        ctx.font = "10px var(--font-interface)";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(type, midX, midY);
    }
    drawNode(ctx, node, isSelected) {
        const task = node.task;
        // Node circle
        ctx.beginPath();
        ctx.arc(node.x, node.y, 30, 0, Math.PI * 2);
        // Status-based colors
        const statusColors = {
            "Not Started": "#6c757d",
            "In Progress": "#0a84ff",
            "Blocked": "#d70022",
            "Completed": "#2f9e44"
        };
        ctx.fillStyle = statusColors[task.status] || "#6c757d";
        ctx.fill();
        if (isSelected) {
            ctx.strokeStyle = getComputedStyle(document.body).getPropertyValue("--interactive-accent");
            ctx.lineWidth = 3;
            ctx.stroke();
        }
        // Task title
        ctx.fillStyle = "#ffffff";
        ctx.font = "12px var(--font-interface)";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const title = task.title.length > 8 ? task.title.substring(0, 8) + "..." : task.title;
        ctx.fillText(title, node.x, node.y);
        // Full title on hover (simplified - just show below node)
        if (isSelected) {
            ctx.fillStyle = getComputedStyle(document.body).getPropertyValue("--background-primary");
            const textWidth = ctx.measureText(task.title).width + 10;
            ctx.fillRect(node.x - textWidth / 2, node.y + 40, textWidth, 20);
            ctx.fillStyle = getComputedStyle(document.body).getPropertyValue("--text-normal");
            ctx.fillText(task.title, node.x, node.y + 50);
        }
    }
    resetLayout() {
        const tasks = this.getAllTasks();
        this.buildGraph(tasks);
        this.startSimulation();
    }
}

const VIEW_TYPE_GANTT = "lrp-program-gantt-view";
class GanttView extends obsidian.ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.unsubscribe = null;
        this.dayMs = 24 * 60 * 60 * 1000;
        // Drag and drop state
        this.currentDragId = null;
        this.dragTargetTaskId = null;
        this.dragInsertAfter = false;
        this.activeDragCleanup = null;
        this.activeResizerCleanup = null;
        // Filters
        this.currentFilters = {
            status: "All",
            priority: "All",
            search: ""
        };
        // Zoom level
        this.zoomLevel = "week";
        // Clipboard for Cut/Copy/Paste
        this.clipboardTask = null;
        // Dependency arrows toggle
        this.showDependencyArrows = true;
        // Scroll preservation
        this.savedLeftScrollTop = null;
        this.savedRightScrollTop = null;
        this.savedRightScrollLeft = null;
        // Scroll-to-date target (set by scrollToDate, consumed by render)
        this.scrollTargetDate = null;
        // Render guard: prevents overlapping renders that corrupt scroll state
        this.isRendering = false;
        this.renderPending = false;
        this.plugin = plugin;
        // Load column width from settings
        this.leftColumnWidth = plugin.settings.ganttLeftColumnWidth || 300;
    }
    getViewType() {
        return VIEW_TYPE_GANTT;
    }
    getDisplayText() {
        return lrpText("Timeline (Gantt)");
    }
    getIcon() {
        return "calendar";
    }
    async onOpen() {
        await this.plugin.taskStore.ensureLoaded();
        this.unsubscribe = this.plugin.taskStore.subscribe(() => this.render());
        this.render();
    }
    async onClose() {
        this.containerEl.empty();
        if (this.unsubscribe) {
            this.unsubscribe();
            this.unsubscribe = null;
        }
        if (this.activeDragCleanup) {
            this.activeDragCleanup();
            this.activeDragCleanup = null;
        }
        if (this.activeResizerCleanup) {
            this.activeResizerCleanup();
            this.activeResizerCleanup = null;
        }
    }
    parseLocalDate(dateStr) {
        const parts = dateStr.split("-").map(Number);
        if (parts.length !== 3 || parts.some(isNaN))
            return null;
        const [y, m, d] = parts;
        const date = new Date(y, m - 1, d);
        date.setHours(0, 0, 0, 0);
        return date;
    }
    getTaskRange(task, todayMs) {
        let start = null;
        let end = null;
        if (task.startDate) {
            const startDate = this.parseLocalDate(task.startDate);
            if (startDate)
                start = startDate.getTime();
        }
        if (task.dueDate) {
            const endDate = this.parseLocalDate(task.dueDate);
            if (endDate)
                end = endDate.getTime();
        }
        if (start === null && end !== null)
            start = end;
        if (end === null && start !== null)
            end = start;
        if (start === null && end === null) {
            start = todayMs;
            end = todayMs + this.dayMs; // one-day default span
        }
        if (end < start) {
            end = start;
        }
        return { start: start, end: end };
    }
    toISODate(ms) {
        const d = new Date(ms);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, "0");
        const day = String(d.getDate()).padStart(2, "0");
        return `${y}-${m}-${day}`;
    }
    async updateTaskDates(taskId, startMs, endMs) {
        await this.plugin.taskStore.updateTask(taskId, {
            startDate: this.toISODate(startMs),
            dueDate: this.toISODate(endMs)
        });
    }
    async updateTaskTitle(taskId, title) {
        await this.plugin.taskStore.updateTask(taskId, { title });
    }
    async handleDrop(dragId, targetId, insertAfter) {
        const tasks = this.plugin.taskStore.getAll();
        const dragTask = tasks.find((t) => t.id === dragId);
        const targetTask = tasks.find((t) => t.id === targetId);
        if (!dragTask || !targetTask)
            return;
        if (dragTask.id === targetTask.id)
            return;
        const ids = tasks.map((t) => t.id);
        // Helper to get all descendants recursively
        const getAllDescendants = (taskId) => {
            const descendants = [];
            const children = tasks.filter((t) => t.parentId === taskId);
            for (const child of children) {
                descendants.push(child.id);
                descendants.push(...getAllDescendants(child.id));
            }
            return descendants;
        };
        // Parent drag: move parent + all descendants as a contiguous block
        if (!dragTask.parentId) {
            const blockIds = [dragTask.id, ...getAllDescendants(dragTask.id)];
            // If target is inside the same block, ignore
            if (blockIds.includes(targetTask.id))
                return;
            const targetRootId = targetTask.parentId || targetTask.id;
            // If dropping onto one of own descendants, ignore
            if (blockIds.includes(targetRootId))
                return;
            // Remove block from ids
            const firstIdx = ids.indexOf(blockIds[0]);
            if (firstIdx === -1)
                return;
            ids.splice(firstIdx, blockIds.length);
            // Find target root index in the remaining list
            let targetRootIndex = ids.indexOf(targetRootId);
            if (targetRootIndex === -1) {
                targetRootIndex = ids.length;
            }
            // If inserting after, move index to after the entire target block
            if (insertAfter && targetRootIndex < ids.length) {
                const targetDescendants = getAllDescendants(targetRootId);
                // Find the last descendant position
                let endIndex = targetRootIndex;
                for (const descId of targetDescendants) {
                    const descIndex = ids.indexOf(descId);
                    if (descIndex > endIndex) {
                        endIndex = descIndex;
                    }
                }
                targetRootIndex = endIndex + 1;
            }
            ids.splice(targetRootIndex, 0, ...blockIds);
            await this.plugin.taskStore.setOrder(ids);
            // No explicit render() — TaskStore.save() → emit() already re-renders via subscription
            return;
        }
        // Child drag: move subtask (and its descendants) and update hierarchy if needed
        const blockIds = [dragTask.id, ...getAllDescendants(dragTask.id)];
        // Don't allow dropping onto own descendants
        if (blockIds.includes(targetTask.id))
            return;
        const fromIndex = ids.indexOf(dragId);
        if (fromIndex === -1)
            return;
        ids.splice(fromIndex, blockIds.length);
        let insertIndex = ids.indexOf(targetId);
        if (insertIndex === -1) {
            insertIndex = ids.length;
        }
        else if (insertAfter) {
            insertIndex += 1;
        }
        ids.splice(insertIndex, 0, ...blockIds);
        // Determine new parent based on drop location
        let newParentId = null;
        if (insertIndex > 0) {
            const taskBeforeId = ids[insertIndex - 1];
            const taskBefore = tasks.find((t) => t.id === taskBeforeId);
            if (taskBefore) {
                // If the task before has a parent, use that same parent
                if (taskBefore.parentId) {
                    newParentId = taskBefore.parentId;
                }
                // Otherwise, taskBefore is a root - don't set parent (dragTask becomes root)
            }
        }
        // If insertIndex is 0, dragTask becomes a root task (newParentId stays null)
        // Update the task's parent if it changed
        if (dragTask.parentId !== newParentId) {
            await this.plugin.taskStore.updateTask(dragId, { parentId: newParentId });
        }
        await this.plugin.taskStore.setOrder(ids);
        // No explicit render() — TaskStore.save() → emit() already re-renders via subscription
    }
    matchesFilters(task) {
        if (!matchesLrpTaskStatus(this.plugin,task,this.plugin.taskStore.getAll(),this.currentFilters.status)) {
            return false;
        }
        if (this.currentFilters.priority !== "All" && task.priority !== this.currentFilters.priority) {
            return false;
        }
        if (this.currentFilters.search) {
            const search = this.currentFilters.search.toLowerCase();
            if (!task.title.toLowerCase().includes(search)) {
                return false;
            }
        }
        return true;
    }
    showTaskMenu(evt, task) {
        evt.preventDefault();
        const menu = new obsidian.Menu();
        menu.addItem((item) => {
            item.setTitle(lrpText("Open details"));
            item.setIcon("pencil");
            item.onClick(async () => await this.plugin.openTaskDetail(task));
        });
        menu.addSeparator();
        // Cut
        menu.addItem((item) => {
            item.setTitle(lrpText("Cut"));
            item.setIcon("scissors");
            item.onClick(() => {
                this.clipboardTask = { task: { ...task }, isCut: true };
            });
        });
        // Copy
        menu.addItem((item) => {
            item.setTitle(lrpText("Copy"));
            item.setIcon("copy");
            item.onClick(() => {
                this.clipboardTask = { task: { ...task }, isCut: false };
            });
        });
        // Paste
        menu.addItem((item) => {
            item.setTitle(lrpText("Paste"));
            item.setIcon("clipboard");
            item.setDisabled(!this.clipboardTask);
            item.onClick(async () => {
                if (!this.clipboardTask)
                    return;
                const { task: clipTask, isCut } = this.clipboardTask;
                const store = this.plugin.taskStore;
                if (isCut) {
                    // Move the task by updating its parentId
                    await store.updateTask(clipTask.id, {
                        parentId: task.parentId,
                    });
                    this.clipboardTask = null;
                }
                else {
                    // Copy: create a duplicate task
                    const newTask = await store.addTask(clipTask.title);
                    await store.updateTask(newTask.id, {
                        description: clipTask.description,
                        status: clipTask.status,
                        priority: clipTask.priority,
                        startDate: clipTask.startDate,
                        dueDate: clipTask.dueDate,
                        tags: clipTask.tags ? [...clipTask.tags] : [],
                        completed: clipTask.completed,
                        parentId: task.parentId,
                        bucketId: clipTask.bucketId,
                        links: clipTask.links ? [...clipTask.links] : [],
                        dependencies: [], // Don't copy dependencies
                    });
                }
                // No explicit render() — TaskStore.save() → emit() already re-renders via subscription
            });
        });
        menu.addSeparator();
        // Copy link to task
        menu.addItem((item) => {
            item.setTitle(lrpText("Copy link to task"));
            item.setIcon("link");
            item.onClick(async () => {
                const projectId = this.plugin.settings.activeProjectId;
                const uri = `obsidian://open-lrp-program-task?id=${encodeURIComponent(task.id)}&project=${encodeURIComponent(projectId)}`;
                try {
                    await navigator.clipboard.writeText(uri);
                    new obsidian.Notice("任务链接已复制");
                }
                catch (err) {
                    console.error("Failed to copy link:", err);
                    new obsidian.Notice("复制链接失败");
                }
            });
        });
        // Open Markdown task note
        menu.addItem((item) => {
            item.setTitle(lrpText("Open Markdown task note"));
            item.setIcon("file-text");
            item.setDisabled(!this.plugin.settings.enableMarkdownSync);
            item.onClick(async () => {
                if (!this.plugin.settings.enableMarkdownSync)
                    return;
                const projectId = this.plugin.settings.activeProjectId;
                const project = this.plugin.settings.projects.find((p) => p.id === projectId);
                if (!project)
                    return;
                // Use the same path as TaskSync
                const filePath = this.plugin.taskSync.getTaskFilePath(task, project.id);
                try {
                    const file = this.app.vault.getAbstractFileByPath(filePath);
                    if (file && file instanceof obsidian.TFile) {
                        await this.app.workspace.openLinkText(filePath, "", true);
                    }
                    else {
                        // Note doesn't exist - create it
                        new obsidian.Notice("正在创建任务笔记…");
                        await this.plugin.taskSync.syncTaskToMarkdown(task, projectId);
                        // Wait a moment for the file to be created, then open it
                        setTimeout(async () => {
                            await this.app.workspace.openLinkText(filePath, "", true);
                        }, 100);
                    }
                }
                catch (err) {
                    console.error("Failed to open task note:", err);
                    new obsidian.Notice("打开任务笔记失败");
                }
            });
        });
        menu.addSeparator();
        menu.addItem((item) => {
            item.setTitle(lrpText("Add new task above"));
            item.setIcon("plus");
            item.onClick(async () => {
                const store = this.plugin.taskStore;
                const newTask = await store.addTask("New Task");
                // Insert before current task in manual order
                const allTasks = store.getAll();
                const taskIndex = allTasks.findIndex((t) => t.id === task.id);
                if (taskIndex >= 0) {
                    const reordered = [...allTasks];
                    const newIndex = reordered.findIndex((t) => t.id === newTask.id);
                    if (newIndex >= 0) {
                        const [moved] = reordered.splice(newIndex, 1);
                        reordered.splice(taskIndex, 0, moved);
                        await store.setOrder(reordered.map((t) => t.id));
                    }
                }
            });
        });
        menu.addItem((item) => {
            item.setTitle(lrpText("Add new task below"));
            item.setIcon("plus");
            item.onClick(async () => {
                const store = this.plugin.taskStore;
                const newTask = await store.addTask("New Task");
                const allTasks = store.getAll();
                const taskIndex = allTasks.findIndex((t) => t.id === task.id);
                if (taskIndex >= 0) {
                    const reordered = [...allTasks];
                    const newIndex = reordered.findIndex((t) => t.id === newTask.id);
                    if (newIndex >= 0) {
                        const [moved] = reordered.splice(newIndex, 1);
                        reordered.splice(taskIndex + 1, 0, moved);
                        await store.setOrder(reordered.map((t) => t.id));
                    }
                }
            });
        });
        menu.addItem((item) => {
            item.setTitle(lrpText("Make subtask"));
            item.setIcon("arrow-right");
            item.onClick(async () => {
                const store = this.plugin.taskStore;
                const allTasks = store.getAll();
                const taskIndex = allTasks.findIndex((t) => t.id === task.id);
                if (taskIndex <= 0)
                    return;
                // Find previous task to become parent
                const prevTask = allTasks[taskIndex - 1];
                const parentId = prevTask.parentId || prevTask.id;
                await store.makeSubtask(task.id, parentId);
                // No explicit render() — TaskStore emit() already re-renders via subscription
            });
        });
        menu.addItem((item) => {
            item.setTitle(lrpText("Promote to parent"));
            item.setIcon("arrow-left");
            item.setDisabled(!task.parentId);
            item.onClick(async () => {
                if (!task.parentId)
                    return;
                const store = this.plugin.taskStore;
                await store.promoteSubtask(task.id);
                // No explicit render() — TaskStore emit() already re-renders via subscription
            });
        });
        menu.addSeparator();
        menu.addItem((item) => {
            item.setTitle(lrpText("Delete task"));
            item.setIcon("trash");
            item.onClick(async () => {
                await this.plugin.taskStore.deleteTask(task.id);
                // No explicit render() — TaskStore emit() already re-renders via subscription
            });
        });
        menu.showAtMouseEvent(evt);
    }
    attachBarInteractions(bar, task, startMs, endMs, timelineStart, dayWidth) {
        const isHandle = (el) => el.classList.contains("planner-gantt-handle");
        bar.addEventListener("pointerdown", (e) => {
            if (e.button !== 0)
                return;
            const target = e.target;
            const mode = target.classList.contains("planner-gantt-handle-left")
                ? "resize-left"
                : target.classList.contains("planner-gantt-handle-right")
                    ? "resize-right"
                    : "move";
            e.preventDefault();
            bar.setPointerCapture(e.pointerId);
            const startX = e.clientX;
            const initialStart = startMs;
            const initialEnd = endMs;
            let newStart = startMs;
            let newEnd = endMs;
            let moved = false;
            bar.classList.add("planner-gantt-bar-dragging");
            const updateVisual = () => {
                const leftPx = Math.round(((newStart - timelineStart) / this.dayMs) * dayWidth);
                const widthPx = Math.max(dayWidth, Math.round(((newEnd - newStart) / this.dayMs + 1) * dayWidth) - 4);
                bar.style.left = `${leftPx}px`;
                bar.style.width = `${widthPx}px`;
            };
            const onMove = (evt) => {
                const deltaDays = Math.round((evt.clientX - startX) / dayWidth);
                if (deltaDays === 0)
                    return;
                moved = true;
                if (mode === "move") {
                    newStart = initialStart + deltaDays * this.dayMs;
                    newEnd = initialEnd + deltaDays * this.dayMs;
                }
                else if (mode === "resize-left") {
                    newStart = initialStart + deltaDays * this.dayMs;
                    // Prevent inverting range
                    if (newStart > newEnd - this.dayMs) {
                        newStart = newEnd - this.dayMs;
                    }
                }
                else if (mode === "resize-right") {
                    newEnd = initialEnd + deltaDays * this.dayMs;
                    if (newEnd < newStart + this.dayMs) {
                        newEnd = newStart + this.dayMs;
                    }
                }
                updateVisual();
            };
            const onUp = async (_evt) => {
                bar.classList.remove("planner-gantt-bar-dragging");
                bar.releasePointerCapture(e.pointerId);
                bar.removeEventListener("pointermove", onMove);
                bar.removeEventListener("pointerup", onUp);
                bar.removeEventListener("pointercancel", onUp);
                if (!moved && mode === "move" && !isHandle(target)) {
                    await this.plugin.openTaskDetail(task,{anchor:bar});
                    return;
                }
                // Commit new dates
                await this.updateTaskDates(task.id, newStart, newEnd);
                // No explicit render() — TaskStore emit() already re-renders via subscription
            };
            bar.addEventListener("pointermove", onMove);
            bar.addEventListener("pointerup", onUp);
            bar.addEventListener("pointercancel", onUp);
        });
    }
    attachInlineTitle(container, task, hasChildren = false) {
        container.style.position = "relative";
        container.style.display = "flex";
        container.style.alignItems = "center";
        container.style.gap = "6px";
        const titleSpan = container.createSpan({ text: task.title });
        titleSpan.style.flex = "1";
        titleSpan.style.overflow = "hidden";
        titleSpan.style.textOverflow = "ellipsis";
        titleSpan.style.whiteSpace = "nowrap";
        // Bold if this task has children (matching Grid view)
        if (hasChildren) {
            titleSpan.classList.add("planner-parent-bold");
        }
        const startEdit = () => {
            const input = container.createEl("input", {
                type: "text",
                value: task.title,
            });
            input.classList.add("planner-input");
            input.style.marginLeft = "4px";
            input.style.maxWidth = "220px";
            titleSpan.replaceWith(input);
            input.focus();
            input.select();
            const commit = async () => {
                const newTitle = input.value.trim() || task.title;
                await this.updateTaskTitle(task.id, newTitle);
                // No explicit render() — TaskStore emit() already re-renders via subscription
            };
            const cancel = () => {
                this.render();
            };
            input.onkeydown = (ev) => {
                if (ev.key === "Enter") {
                    ev.preventDefault();
                    void commit();
                }
                else if (ev.key === "Escape") {
                    ev.preventDefault();
                    cancel();
                }
            };
            input.onblur = () => void commit();
        };
        // Single click opens detail (Planner-like), double-click edits
        titleSpan.onclick = () => this.plugin.openTaskDetail(task);
        titleSpan.ondblclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            startEdit();
        };
        titleSpan.oncontextmenu = (e) => this.showTaskMenu(e, task);
        const menuBtn = container.createEl("button", {
            cls: "planner-task-menu",
            text: lrpText("⋯"),
        });
        menuBtn.onclick = (e) => {
            e.stopPropagation();
            this.showTaskMenu(e, task);
        };
        menuBtn.oncontextmenu = (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.showTaskMenu(e, task);
        };
    }
    showDatePicker(evt, btn) {
        const menu = new obsidian.Menu();
        // Add today option
        menu.addItem((item) => {
            item.setTitle(lrpText("Go to today"))
                .setIcon("calendar-check")
                .onClick(() => {
                this.scrollToDate(new Date());
            });
        });
        menu.addSeparator();
        // Add custom date option
        menu.addItem((item) => {
            item.setTitle(lrpText("Choose date..."))
                .setIcon("calendar")
                .onClick(() => {
                // Create modal for date selection
                const modal = document.createElement("div");
                modal.className = "planner-date-modal";
                // Position modal below the button
                const btnRect = btn.getBoundingClientRect();
                modal.style.position = "fixed";
                modal.style.top = `${btnRect.bottom + 8}px`;
                modal.style.left = `${btnRect.left}px`;
                const input = modal.createEl("input", {
                    type: "date",
                    cls: "planner-date-picker-input"
                });
                const today = new Date();
                input.value = today.toISOString().split('T')[0];
                const btnContainer = modal.createDiv({ cls: "planner-date-modal-buttons" });
                const goBtn = btnContainer.createEl("button", {
                    text: lrpText("Go"),
                    cls: "mod-cta"
                });
                const cancelBtn = btnContainer.createEl("button", {
                    text: lrpText("Cancel")
                });
                goBtn.onclick = () => {
                    if (input.value) {
                        this.scrollToDate(new Date(input.value));
                    }
                    modal.remove();
                };
                cancelBtn.onclick = () => {
                    modal.remove();
                };
                input.onkeydown = (e) => {
                    if (e.key === "Enter") {
                        goBtn.click();
                    }
                    else if (e.key === "Escape") {
                        cancelBtn.click();
                    }
                };
                document.body.appendChild(modal);
                input.focus();
            });
        });
        menu.showAtMouseEvent(evt);
    }
    scrollToDate(targetDate) {
        // Store target date and re-render (the render will handle scrolling)
        this.scrollTargetDate = targetDate;
        this.render();
    }
    startDrag(evt, row, task) {
        const rowRect = row.getBoundingClientRect();
        // Create ghost element
        const ghost = document.createElement("div");
        ghost.className = "planner-gantt-drag-ghost";
        ghost.style.position = "fixed";
        ghost.style.left = `${rowRect.left}px`;
        ghost.style.top = `${rowRect.top}px`;
        ghost.style.width = `${rowRect.width}px`;
        ghost.style.pointerEvents = "none";
        ghost.style.zIndex = "9998";
        ghost.style.opacity = "0.9";
        ghost.style.background = getComputedStyle(row).backgroundColor || "var(--background-primary)";
        ghost.style.boxShadow = "0 4px 12px rgba(0, 0, 0, 0.25)";
        const inner = row.cloneNode(true);
        inner.classList.remove("planner-gantt-row-dragging");
        ghost.appendChild(inner);
        // Create drop indicator
        const indicator = document.createElement("div");
        indicator.className = "planner-drop-indicator";
        indicator.style.position = "fixed";
        indicator.style.height = "2px";
        indicator.style.backgroundColor = "var(--interactive-accent)";
        indicator.style.pointerEvents = "none";
        indicator.style.zIndex = "9999";
        indicator.style.left = `${rowRect.left}px`;
        indicator.style.width = `${rowRect.width}px`;
        indicator.style.display = "none";
        document.body.appendChild(ghost);
        document.body.appendChild(indicator);
        this.currentDragId = task.id;
        this.dragTargetTaskId = null;
        this.dragInsertAfter = false;
        row.classList.add("planner-gantt-row-dragging");
        document.body.style.userSelect = "none";
        document.body.style.setProperty("-webkit-user-select", "none");
        document.body.style.cursor = "grabbing";
        const offsetY = evt.clientY - rowRect.top;
        const onMove = (moveEvt) => {
            moveEvt.preventDefault();
            const y = moveEvt.clientY - offsetY;
            ghost.style.top = `${y}px`;
            const targetEl = document.elementFromPoint(moveEvt.clientX, moveEvt.clientY);
            const targetRow = targetEl?.closest(".planner-gantt-row-left");
            if (!targetRow || !targetRow.dataset.taskId) {
                indicator.style.display = "none";
                this.dragTargetTaskId = null;
                return;
            }
            const targetRect = targetRow.getBoundingClientRect();
            const before = moveEvt.clientY < targetRect.top + targetRect.height / 2;
            indicator.style.display = "block";
            indicator.style.left = `${targetRect.left}px`;
            indicator.style.width = `${targetRect.width}px`;
            indicator.style.top = before ? `${targetRect.top}px` : `${targetRect.bottom}px`;
            this.dragTargetTaskId = targetRow.dataset.taskId;
            this.dragInsertAfter = !before;
        };
        const onUp = async (upEvt) => {
            upEvt.preventDefault();
            window.removeEventListener("pointermove", onMove, true);
            window.removeEventListener("pointerup", onUp, true);
            this.activeDragCleanup = null;
            ghost.remove();
            indicator.remove();
            row.classList.remove("planner-gantt-row-dragging");
            document.body.style.userSelect = "";
            document.body.style.removeProperty("-webkit-user-select");
            document.body.style.cursor = "";
            const dragId = this.currentDragId;
            const targetId = this.dragTargetTaskId;
            const insertAfter = this.dragInsertAfter;
            this.currentDragId = null;
            this.dragTargetTaskId = null;
            this.dragInsertAfter = false;
            if (dragId && targetId && dragId !== targetId) {
                await this.handleDrop(dragId, targetId, insertAfter);
            }
        };
        window.addEventListener("pointermove", onMove, true);
        window.addEventListener("pointerup", onUp, true);
        // Store cleanup in case view is closed mid-drag
        this.activeDragCleanup = () => {
            window.removeEventListener("pointermove", onMove, true);
            window.removeEventListener("pointerup", onUp, true);
            ghost.remove();
            indicator.remove();
            document.body.style.userSelect = "";
            document.body.style.removeProperty("-webkit-user-select");
            document.body.style.cursor = "";
        };
    }
    render() {
        if (this.isRendering) {
            this.renderPending = true;
            return;
        }
        this.isRendering = true;
        const container = this.containerEl;
        // Save scroll positions before clearing
        const existingLeft = container.querySelector('.planner-gantt-left');
        const existingRightWrap = container.querySelector('.planner-gantt-right-wrap');
        if (existingLeft && this.savedLeftScrollTop === null) {
            this.savedLeftScrollTop = existingLeft.scrollTop;
        }
        if (existingRightWrap && this.savedRightScrollTop === null) {
            this.savedRightScrollTop = existingRightWrap.scrollTop;
            this.savedRightScrollLeft = existingRightWrap.scrollLeft;
        }
        container.empty();
        container.addClass("planner-gantt-wrapper");
        // Shared header
        renderPlannerHeader(container, this.plugin, {
            active: "gantt",
            onProjectChange: async () => {
                await this.plugin.taskStore.load();
                // No explicit render() — TaskStore.load() → emit() already re-renders via subscription
            }
        });
        // Filter and zoom controls
        const toolbar = container.createDiv("planner-gantt-toolbar");
        // Filters
        const filters = toolbar.createDiv("planner-gantt-filters");
        // Status filter
        const statusFilterGroup = filters.createDiv("planner-filter-group");
        statusFilterGroup.createSpan({ cls: "planner-filter-label", text: lrpText("Status:") });
        const statusFilter = statusFilterGroup.createEl("select", { cls: "planner-filter-select" });
        ["All", "Not Started", "In Progress", "Blocked", "Completed", "Overdue", "Abandoned"].forEach(status => {
            const option = statusFilter.createEl("option", { text: status==="Overdue"?"逾期":status==="Abandoned"?"已放弃":lrpText(status), value: status });
            if (status === this.currentFilters.status)
                option.selected = true;
        });
        statusFilter.onchange = () => {
            this.currentFilters.status = statusFilter.value;
            this.render();
        };
        // Priority filter
        const priorityFilterGroup = filters.createDiv("planner-filter-group");
        priorityFilterGroup.createSpan({ cls: "planner-filter-label", text: lrpText("Priority:") });
        const priorityFilter = priorityFilterGroup.createEl("select", { cls: "planner-filter-select" });
        ["All", "Low", "Medium", "High", "Critical"].forEach(priority => {
            const option = priorityFilter.createEl("option", { text: lrpText(priority), value: priority });
            if (priority === this.currentFilters.priority)
                option.selected = true;
        });
        priorityFilter.onchange = () => {
            this.currentFilters.priority = priorityFilter.value;
            this.render();
        };
        // Search filter
        const searchInput = filters.createEl("input", {
            type: "text",
            placeholder: lrpText("Search tasks..."),
            cls: "planner-filter-search"
        });
        searchInput.value = this.currentFilters.search;
        searchInput.oninput = () => {
            this.currentFilters.search = searchInput.value;
            // Don't call render() here - it would recreate the input and lose focus
            // Instead, we'll debounce or handle this differently
            // For now, just update the filter value
        };
        // Add search on Enter or blur
        searchInput.onkeydown = (e) => {
            if (e.key === "Enter") {
                this.render();
            }
        };
        searchInput.onblur = () => {
            this.render();
        };
        // Clear filter button (X)
        const clearFilterBtn = toolbar.createEl("button", {
            text: lrpText("✕"),
            cls: "planner-clear-filter"
        });
        clearFilterBtn.style.display = "none"; // Hidden by default
        const updateClearButtonVisibility = () => {
            const hasActiveFilters = this.currentFilters.status !== "All" ||
                this.currentFilters.priority !== "All" ||
                this.currentFilters.search.trim() !== "";
            clearFilterBtn.style.display = hasActiveFilters ? "inline-block" : "none";
        };
        clearFilterBtn.onclick = () => {
            this.currentFilters.status = "All";
            this.currentFilters.priority = "All";
            this.currentFilters.search = "";
            this.render();
        };
        updateClearButtonVisibility();
        // Zoom controls
        const zoomControls = toolbar.createDiv("planner-gantt-zoom");
        zoomControls.createSpan({ text: lrpText("Zoom: "), cls: "planner-zoom-label" });
        const zoomBtnGroup = zoomControls.createDiv("planner-zoom-buttons");
        ["week", "month"].forEach((level) => {
            const btn = zoomBtnGroup.createEl("button", {
                text: level.charAt(0).toUpperCase() + level.slice(1),
                cls: "planner-zoom-btn"
            });
            if (level === this.zoomLevel)
                btn.classList.add("active");
            btn.onclick = () => {
                this.zoomLevel = level;
                this.render();
            };
        });
        // Go to date button
        const goToDateBtn = toolbar.createEl("button", {
            text: lrpText("Go to date"),
            cls: "planner-goto-date-btn"
        });
        obsidian.setIcon(goToDateBtn.createSpan({ cls: "planner-goto-date-icon" }), "calendar");
        goToDateBtn.onclick = (e) => {
            this.showDatePicker(e, goToDateBtn);
        };
        // Dependency arrows toggle
        const depArrowBtn = toolbar.createEl("button", {
            cls: `planner-dep-arrow-btn${this.showDependencyArrows ? " active" : ""}`,
        });
        obsidian.setIcon(depArrowBtn, "arrow-right");
        depArrowBtn.setAttribute("title", this.showDependencyArrows ? "Hide dependency arrows" : "Show dependency arrows");
        depArrowBtn.onclick = () => {
            this.showDependencyArrows = !this.showDependencyArrows;
            this.render();
        };
        // Content area
        const content = container.createDiv("planner-gantt-content");
        const allTasks = this.plugin.taskStore.getAll();
        // Build hierarchical task list with filters
        const matchesFilter = new Map();
        for (const t of allTasks) {
            matchesFilter.set(t.id, this.matchesFilters(t));
        }
        // Build visible task hierarchy
        const visibleTasks = [];
        const roots = allTasks.filter((t) => !t.parentId);
        const addTaskAndChildren = (task, depth) => {
            const children = allTasks.filter((t) => t.parentId === task.id);
            const taskMatches = matchesFilter.get(task.id) ?? true;
            const matchingChildren = children.filter((c) => matchesFilter.get(c.id) ?? true);
            const hasChildren = children.length > 0;
            if (!taskMatches && matchingChildren.length === 0)
                return;
            visibleTasks.push({
                task,
                depth,
                hasChildren,
            });
            if (!task.collapsed) {
                const toRender = taskMatches ? children : matchingChildren;
                for (const child of toRender) {
                    addTaskAndChildren(child, depth + 1);
                }
            }
        };
        for (const root of roots) {
            addTaskAndChildren(root, 0);
        }
        if (visibleTasks.length === 0) {
            content.createEl("div", { text: lrpText("No tasks match current filters.") });
            return;
        }
        // Determine timeline range from all visible tasks
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const ranges = visibleTasks.map((vt) => this.getTaskRange(vt.task, today.getTime()));
        const dates = [];
        for (const r of ranges) {
            dates.push(r.start, r.end);
        }
        let minTime = dates.length ? Math.min(...dates) : today.getTime();
        let maxTime = dates.length ? Math.max(...dates) : today.getTime() + 30 * this.dayMs;
        // Ensure at least 30 days span
        if (maxTime - minTime < 30 * this.dayMs)
            maxTime = minTime + 30 * this.dayMs;
        // Build scale with zoom-based day width
        const dayMs = this.dayMs;
        let dayWidth = 20; // px per day (default)
        if (this.zoomLevel === "week")
            dayWidth = 8;
        else if (this.zoomLevel === "month")
            dayWidth = 3;
        // Calculate available width for timeline
        const containerWidth = this.containerEl.clientWidth;
        const minTimelineWidth = containerWidth - this.leftColumnWidth - 50;
        // Always add substantial padding for scrollable timeline
        // More padding at higher zoom levels to ensure scrollability
        const paddingMultiplier = this.zoomLevel === "month" ? 90 : this.zoomLevel === "week" ? 60 : 30;
        minTime -= paddingMultiplier * dayMs;
        maxTime += paddingMultiplier * dayMs;
        // Normalize minTime and maxTime to midnight to ensure proper date alignment
        const minDate = new Date(minTime);
        minDate.setHours(0, 0, 0, 0);
        minTime = minDate.getTime();
        const maxDate = new Date(maxTime);
        maxDate.setHours(0, 0, 0, 0);
        maxTime = maxDate.getTime();
        // Calculate total days and timeline width
        let totalDays = Math.floor((maxTime - minTime) / dayMs) + 1;
        let timelineWidth = totalDays * dayWidth;
        // If timeline is still narrower than viewport, extend the date range further
        if (timelineWidth < minTimelineWidth) {
            const additionalDays = Math.ceil((minTimelineWidth - timelineWidth) / dayWidth) + 60; // Extra 60 days for scrolling
            const daysAfter = additionalDays;
            maxTime += daysAfter * dayMs;
            // Recalculate totalDays after extending maxTime
            totalDays = Math.floor((maxTime - minTime) / dayMs) + 1;
            timelineWidth = totalDays * dayWidth;
        }
        const finalTimelineWidth = timelineWidth; // Use actual timeline width, not clamped to minimum
        // Layout containers: left list + right timeline
        const layout = content.createDiv("planner-gantt-layout");
        layout.style.gridTemplateColumns = `${this.leftColumnWidth}px 1fr`;
        const leftCol = layout.createDiv("planner-gantt-left");
        const rightColWrap = layout.createDiv("planner-gantt-right-wrap");
        const rightCol = rightColWrap.createDiv("planner-gantt-right");
        rightCol.style.width = `${finalTimelineWidth}px`;
        // Resizer handle (positioned absolutely between columns)
        const resizer = layout.createDiv("planner-gantt-resizer");
        resizer.style.left = `${this.leftColumnWidth}px`;
        this.attachResizerHandlers(resizer, layout);
        // Synchronize vertical scrolling between left and right columns
        // Use requestAnimationFrame to reset the guard flag, ensuring the
        // reciprocal scroll event fires before the flag clears.
        let isLeftScrolling = false;
        let isRightScrolling = false;
        leftCol.addEventListener('scroll', () => {
            if (!isLeftScrolling) {
                isRightScrolling = true;
                rightColWrap.scrollTop = leftCol.scrollTop;
                requestAnimationFrame(() => { isRightScrolling = false; });
            }
        });
        rightColWrap.addEventListener('scroll', () => {
            if (!isRightScrolling) {
                isLeftScrolling = true;
                leftCol.scrollTop = rightColWrap.scrollTop;
                requestAnimationFrame(() => { isLeftScrolling = false; });
            }
        });
        // Restore scroll positions after sync listeners are set up
        if (this.savedLeftScrollTop !== null || this.savedRightScrollTop !== null) {
            const savedLeft = this.savedLeftScrollTop;
            const savedRightTop = this.savedRightScrollTop;
            const savedRightLeft = this.savedRightScrollLeft;
            this.savedLeftScrollTop = null;
            this.savedRightScrollTop = null;
            this.savedRightScrollLeft = null;
            requestAnimationFrame(() => {
                // Suppress cross-sync during restore
                isLeftScrolling = true;
                isRightScrolling = true;
                if (savedLeft !== null)
                    leftCol.scrollTop = savedLeft;
                if (savedRightTop !== null)
                    rightColWrap.scrollTop = savedRightTop;
                if (savedRightLeft !== null)
                    rightColWrap.scrollLeft = savedRightLeft;
                setTimeout(() => {
                    isLeftScrolling = false;
                    isRightScrolling = false;
                }, 20);
            });
        }
        // Two-tier date scale (like MS Planner)
        const scale = rightCol.createDiv("planner-gantt-scale");
        // Top tier: Months/Years
        const monthRow = scale.createDiv("planner-gantt-scale-months");
        // Bottom tier: Days/Weeks based on zoom
        const dayRow = scale.createDiv("planner-gantt-scale-days");
        // Group days by month and create month headers
        const monthGroups = new Map();
        for (let i = 0; i < totalDays; i++) {
            const date = new Date(minTime + i * dayMs);
            const monthKey = `${date.getFullYear()}-${date.getMonth()}`;
            if (!monthGroups.has(monthKey)) {
                monthGroups.set(monthKey, { start: i, count: 1, date });
            }
            else {
                monthGroups.get(monthKey).count++;
            }
        }
        // Render month headers
        monthGroups.forEach(({ count, date }) => {
            const monthCell = monthRow.createDiv("planner-gantt-month-header");
            monthCell.style.width = `${count * dayWidth}px`;
            const monthText = date.toLocaleString(undefined, { month: 'short', year: 'numeric' });
            monthCell.setText(monthText);
        });
        // Render day/week cells based on zoom level
        for (let i = 0; i < totalDays; i++) {
            const date = new Date(minTime + i * dayMs);
            const dayCell = dayRow.createDiv("planner-gantt-day-cell");
            dayCell.style.width = `${dayWidth}px`;
            if (this.zoomLevel === "day") {
                // Show day number on Mondays or 1st of month
                if (date.getDay() === 1 || date.getDate() === 1) {
                    dayCell.setText(`${date.getDate()}`);
                }
            }
            else if (this.zoomLevel === "week") {
                // Show week start dates (Mondays)
                if (date.getDay() === 1) {
                    dayCell.setText(`${date.getDate()}`);
                    dayCell.classList.add("planner-gantt-week-marker");
                }
            }
            else if (this.zoomLevel === "month") {
                // Show day 1 and 15 for month view
                if (date.getDate() === 1 || date.getDate() === 15) {
                    dayCell.setText(`${date.getDate()}`);
                }
            }
        }
        // Today marker
        const todayTime = today.getTime();
        if (todayTime >= minTime && todayTime <= maxTime) {
            const x = Math.round((todayTime - minTime) / dayMs) * dayWidth;
            const marker = rightCol.createDiv("planner-gantt-today");
            marker.style.left = `${x}px`;
        }
        // Rows: one per visible task (hierarchical)
        const approachingMs = (this.plugin.settings.ganttApproachingDueThresholdHours ?? 48) * 60 * 60 * 1000;
        const nowMs = Date.now();
        const statusColor = (status, task) => {
            if (status !== "Completed" && task.dueDate && approachingMs > 0) {
                const [y, m, d] = task.dueDate.split("-").map(Number);
                const dueMs = new Date(y, m - 1, d).getTime();
                if (dueMs >= nowMs && dueMs - nowMs <= approachingMs) {
                    return "#f59e0b"; // amber — approaching due date
                }
            }
            switch (status) {
                case "Completed": return "#2f9e44";
                case "In Progress": return "#0a84ff";
                case "Blocked": return "#d70022";
                case "Not Started":
                default: return "#6c757d";
            }
        };
        visibleTasks.forEach((vt, idx) => {
            const t = vt.task;
            const range = ranges[idx];
            let start = range.start;
            let end = range.end;
            // Left label
            const rowLeft = leftCol.createDiv("planner-gantt-row-left");
            rowLeft.dataset.taskId = t.id;
            if (t.completed)
                rowLeft.classList.add("planner-task-completed");
            // Add indentation based on depth
            const indent = vt.depth * 20;
            rowLeft.style.paddingLeft = `${indent + 8}px`;
            // Collapse/expand toggle for parent tasks
            if (vt.hasChildren) {
                const toggle = rowLeft.createDiv({
                    cls: "planner-expand-toggle"
                });
                obsidian.setIcon(toggle, t.collapsed ? "chevron-right" : "chevron-down");
                toggle.onclick = async (e) => {
                    e.stopPropagation();
                    await this.plugin.taskStore.updateTask(t.id, {
                        collapsed: !t.collapsed
                    });
                };
            }
            else {
                // Add spacing for tasks without children to align with those that have toggle
                rowLeft.createDiv({ cls: "planner-expand-spacer" });
            }
            // Drag handle
            const dragHandle = rowLeft.createDiv({ cls: "planner-drag-handle" });
            obsidian.setIcon(dragHandle, "grip-vertical");
            // Attach drag interactions
            dragHandle.style.cursor = "grab";
            dragHandle.onpointerdown = (evt) => {
                evt.preventDefault();
                evt.stopPropagation();
                this.startDrag(evt, rowLeft, t);
            };
            // Checkbox for completed toggle
            const checkbox = rowLeft.createEl("input", {
                type: "checkbox",
            });
            checkbox.checked = t.status === "Completed";
            checkbox.style.marginRight = "8px";
            checkbox.onclick = async (e) => {
                e.stopPropagation();
                const isDone = t.status !== "Completed";
                const newStatus = isDone ? "Completed" : "Not Started";
                await this.plugin.taskStore.updateTask(t.id, { status: newStatus, completed: isDone });
            };
            this.attachInlineTitle(rowLeft, t, vt.hasChildren);
            // Right bar row
            const row = rightCol.createDiv("planner-gantt-row");
            row.style.height = `28px`;
            // Calculate bar position
            const clampedStart = Math.max(start, minTime);
            const clampedEnd = Math.min(end, maxTime);
            // Calculate exact day positions (dates are normalized to midnight)
            const startDays = Math.floor((clampedStart - minTime) / dayMs);
            const endDays = Math.floor((clampedEnd - minTime) / dayMs);
            const spanDays = Math.max(1, endDays - startDays + 1);
            const bar = row.createDiv("planner-gantt-bar");
            bar.dataset.taskId = t.id;
            bar.style.left = `${startDays * dayWidth}px`;
            bar.style.width = `${spanDays * dayWidth - 4}px`;
            bar.style.backgroundColor = getProjectCalendarColor(this.plugin.settings.projects || [], this.plugin.settings.activeProjectId);
            bar.createSpan({text:`${calculateLrpProgress(t,this.plugin.taskStore.getAll())}%`,cls:"lrp-gantt-progress-label"});
            bar.setAttribute("title", `${t.title}`);
            bar.oncontextmenu = (e) => this.showTaskMenu(e, t);
            // Resize handles
            bar.createDiv({ cls: "planner-gantt-handle planner-gantt-handle-left" });
            bar.createDiv({ cls: "planner-gantt-handle planner-gantt-handle-right" });
            this.attachBarInteractions(bar, t, start, end, minTime, dayWidth);
        });
        // Draw dependency arrows between connected task bars
        if (this.showDependencyArrows) {
            this.renderDependencyArrows(rightCol, visibleTasks, ranges, minTime, dayWidth, finalTimelineWidth);
        }
        // Handle scroll to date if requested
        const scrollTarget = this.scrollTargetDate;
        if (scrollTarget && rightColWrap) {
            this.scrollTargetDate = null;
            // Calculate scroll position
            const targetTime = scrollTarget.getTime();
            if (targetTime >= minTime && targetTime <= maxTime) {
                const daysFromStart = Math.round((targetTime - minTime) / dayMs);
                const scrollLeft = daysFromStart * dayWidth - (rightColWrap.clientWidth / 2);
                // Use setTimeout to ensure DOM is fully rendered
                setTimeout(() => {
                    rightColWrap.scrollLeft = Math.max(0, scrollLeft);
                }, 0);
            }
        }
        this.isRendering = false;
        if (this.renderPending) {
            this.renderPending = false;
            this.render();
        }
    }
    // ---------------------------------------------------------------------------
    // Dependency arrow rendering (MS Project / GanttProject style)
    // ---------------------------------------------------------------------------
    renderDependencyArrows(rightCol, visibleTasks, ranges, minTime, dayWidth, timelineWidth) {
        const dayMs = this.dayMs;
        const rowHeight = 28; // must match bar row height
        const scaleHeight = 52; // height of the two-tier date scale (month + day rows)
        const barHalfHeight = 10; // approximate vertical midpoint of bars
        const arrowSize = 5; // arrowhead size
        // Build a map: taskId → row index for quick lookup
        const taskRowMap = new Map();
        visibleTasks.forEach((vt, i) => taskRowMap.set(vt.task.id, i));
        // Build a map: taskId → bar pixel range
        const barPositions = new Map();
        visibleTasks.forEach((vt, i) => {
            const range = ranges[i];
            const startDays = Math.floor((Math.max(range.start, minTime) - minTime) / dayMs);
            const endDays = Math.floor((Math.min(range.end, minTime + (timelineWidth / dayWidth) * dayMs) - minTime) / dayMs);
            const spanDays = Math.max(1, endDays - startDays + 1);
            barPositions.set(vt.task.id, {
                left: startDays * dayWidth,
                right: startDays * dayWidth + spanDays * dayWidth - 4,
                row: i,
            });
        });
        // Create SVG overlay
        const totalHeight = visibleTasks.length * rowHeight + scaleHeight;
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("class", "planner-gantt-dependency-svg");
        svg.setAttribute("width", String(timelineWidth));
        svg.setAttribute("height", String(totalHeight));
        svg.style.position = "absolute";
        svg.style.top = "0";
        svg.style.left = "0";
        svg.style.pointerEvents = "none";
        svg.style.overflow = "visible";
        // Define arrowhead marker
        const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
        const marker = document.createElementNS("http://www.w3.org/2000/svg", "marker");
        marker.setAttribute("id", "dep-arrowhead");
        marker.setAttribute("markerWidth", String(arrowSize * 2));
        marker.setAttribute("markerHeight", String(arrowSize * 2));
        marker.setAttribute("refX", String(arrowSize));
        marker.setAttribute("refY", String(arrowSize));
        marker.setAttribute("orient", "auto");
        marker.setAttribute("markerUnits", "userSpaceOnUse");
        const arrowPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
        arrowPath.setAttribute("d", `M 0 0 L ${arrowSize * 2} ${arrowSize} L 0 ${arrowSize * 2} Z`);
        arrowPath.setAttribute("class", "planner-dep-arrow-fill");
        marker.appendChild(arrowPath);
        defs.appendChild(marker);
        svg.appendChild(defs);
        let hasArrows = false;
        // Draw arrows for each dependency
        for (const vt of visibleTasks) {
            const task = vt.task;
            if (!task.dependencies || task.dependencies.length === 0)
                continue;
            const successorPos = barPositions.get(task.id);
            if (!successorPos)
                continue;
            for (const dep of task.dependencies) {
                const predPos = barPositions.get(dep.predecessorId);
                if (!predPos)
                    continue; // predecessor not visible
                // Calculate connection points based on dependency type
                let fromX, fromY, toX, toY;
                const predCenterY = scaleHeight + predPos.row * rowHeight + barHalfHeight;
                const succCenterY = scaleHeight + successorPos.row * rowHeight + barHalfHeight;
                switch (dep.type) {
                    case "FS": // Finish-to-Start: predecessor end → successor start
                        fromX = predPos.right;
                        fromY = predCenterY;
                        toX = successorPos.left;
                        toY = succCenterY;
                        break;
                    case "SS": // Start-to-Start: predecessor start → successor start
                        fromX = predPos.left;
                        fromY = predCenterY;
                        toX = successorPos.left;
                        toY = succCenterY;
                        break;
                    case "FF": // Finish-to-Finish: predecessor end → successor end
                        fromX = predPos.right;
                        fromY = predCenterY;
                        toX = successorPos.right;
                        toY = succCenterY;
                        break;
                    case "SF": // Start-to-Finish: predecessor start → successor end
                        fromX = predPos.left;
                        fromY = predCenterY;
                        toX = successorPos.right;
                        toY = succCenterY;
                        break;
                    default:
                        continue;
                }
                // Draw right-angle connector path (professional Gantt style)
                const path = this.createConnectorPath(fromX, fromY, toX, toY, dep.type, rowHeight);
                const pathEl = document.createElementNS("http://www.w3.org/2000/svg", "path");
                pathEl.setAttribute("d", path);
                pathEl.setAttribute("class", "planner-dep-arrow-line");
                pathEl.setAttribute("marker-end", "url(#dep-arrowhead)");
                svg.appendChild(pathEl);
                hasArrows = true;
            }
        }
        if (hasArrows) {
            rightCol.style.position = "relative";
            rightCol.appendChild(svg);
        }
    }
    /**
     * Create an SVG path string for a right-angle connector between two points.
     * Uses L-shaped routing like MS Project: horizontal → vertical → horizontal.
     */
    createConnectorPath(fromX, fromY, toX, toY, depType, rowHeight) {
        const gap = 8; // horizontal gap out from bar edges
        // For FS/FF (coming from right side of bar) route right then down/up then to target
        // For SS/SF (coming from left side of bar) route left then down/up then to target
        if (depType === "FS") {
            // Connector: right from pred end → down/up → right to succ start
            const midX = fromX + gap;
            if (toX > midX) {
                // Simple case: successor is to the right
                return `M ${fromX} ${fromY} L ${midX} ${fromY} L ${midX} ${toY} L ${toX} ${toY}`;
            }
            else {
                // Successor starts before predecessor ends — route around
                const detourY = fromY < toY
                    ? Math.max(fromY, toY) + rowHeight * 0.6
                    : Math.min(fromY, toY) - rowHeight * 0.6;
                return `M ${fromX} ${fromY} L ${midX} ${fromY} L ${midX} ${detourY} L ${toX - gap} ${detourY} L ${toX - gap} ${toY} L ${toX} ${toY}`;
            }
        }
        if (depType === "SS") {
            // Connector: left from pred start → down/up → right to succ start
            const midX = Math.min(fromX, toX) - gap;
            return `M ${fromX} ${fromY} L ${midX} ${fromY} L ${midX} ${toY} L ${toX} ${toY}`;
        }
        if (depType === "FF") {
            // Connector: right from pred end → down/up → left to succ end
            const midX = Math.max(fromX, toX) + gap;
            return `M ${fromX} ${fromY} L ${midX} ${fromY} L ${midX} ${toY} L ${toX} ${toY}`;
        }
        if (depType === "SF") {
            // Connector: left from pred start → down/up → left to succ end
            const midX = fromX - gap;
            if (toX < midX) {
                return `M ${fromX} ${fromY} L ${midX} ${fromY} L ${midX} ${toY} L ${toX} ${toY}`;
            }
            else {
                const detourY = fromY < toY
                    ? Math.max(fromY, toY) + rowHeight * 0.6
                    : Math.min(fromY, toY) - rowHeight * 0.6;
                return `M ${fromX} ${fromY} L ${midX} ${fromY} L ${midX} ${detourY} L ${toX + gap} ${detourY} L ${toX + gap} ${toY} L ${toX} ${toY}`;
            }
        }
        // Fallback: straight line
        return `M ${fromX} ${fromY} L ${toX} ${toY}`;
    }
    attachResizerHandlers(resizer, layout) {
        // Clean up listeners from previous render to prevent accumulation
        if (this.activeResizerCleanup) {
            this.activeResizerCleanup();
            this.activeResizerCleanup = null;
        }
        let isResizing = false;
        let startX = 0;
        let startWidth = 0;
        const onMouseDown = (e) => {
            isResizing = true;
            startX = e.clientX;
            startWidth = this.leftColumnWidth;
            document.body.style.cursor = 'col-resize';
            document.body.style.userSelect = 'none';
            e.preventDefault();
        };
        const onMouseMove = (e) => {
            if (!isResizing)
                return;
            const delta = e.clientX - startX;
            const newWidth = Math.max(200, Math.min(600, startWidth + delta)); // Min 200px, max 600px
            this.leftColumnWidth = newWidth;
            layout.style.gridTemplateColumns = `${newWidth}px 1fr`;
            resizer.style.left = `${newWidth}px`;
        };
        const onMouseUp = async () => {
            if (!isResizing)
                return;
            isResizing = false;
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            // Save to plugin settings
            this.plugin.settings.ganttLeftColumnWidth = this.leftColumnWidth;
            await this.plugin.saveSettings();
        };
        resizer.addEventListener('mousedown', onMouseDown);
        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
        // Store cleanup so it can be called on next render or view close
        const cleanup = () => {
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
        };
        this.activeResizerCleanup = cleanup;
        this.register(() => cleanup());
    }
}

const VIEW_TYPE_DASHBOARD = "lrp-program-dashboard-view";
// ---------------------------------------------------------------------------
// Modal: task list
// ---------------------------------------------------------------------------
class TaskListModal extends obsidian.Modal {
    constructor(plugin, modalTitle, tasks) {
        super(plugin.app);
        this.plugin = plugin;
        this.modalTitle = modalTitle;
        this.tasks = tasks;
    }
    onOpen() {
        this.contentEl.addClass("dashboard-task-modal-content");
        const header = this.contentEl.createDiv("dashboard-task-modal-header");
        header.createEl("h3", { text: lrpText(this.modalTitle) });
        const closeBtn = header.createEl("button", { cls: "dashboard-task-modal-close" });
        const closeIcon = closeBtn.createSpan({ cls: "dashboard-task-modal-close-icon" });
        obsidian.setIcon(closeIcon, "x");
        closeBtn.onclick = () => this.close();
        const taskList = this.contentEl.createDiv("dashboard-task-modal-list");
        if (this.tasks.length === 0) {
            taskList.createDiv({ text: lrpText("No tasks found"), cls: "dashboard-task-modal-empty" });
            return;
        }
        this.tasks.forEach(task => {
            const taskItem = taskList.createDiv("dashboard-task-modal-item");
            const checkbox = taskItem.createEl("input", {
                type: "checkbox",
                cls: "dashboard-task-modal-checkbox"
            });
            checkbox.checked = getLrpTaskState(this.plugin,task).done;
            checkbox.onclick = async (e) => {
                e.stopPropagation();
                const isDone = checkbox.checked;
                await this.plugin.taskStore.updateTask(task.id, {
                    completed: isDone,
                    status: isDone ? "Completed" : "Not Started"
                });
                task.completed = isDone;
                task.status = isDone ? "Completed" : "Not Started";
                isDone
                    ? titleEl.addClass("dashboard-task-modal-completed")
                    : titleEl.removeClass("dashboard-task-modal-completed");
                statusBadge.textContent = getLrpTaskDisplayStatus(this.plugin,task);
                statusBadge.style.backgroundColor = statusBadge.textContent==='逾期'?'#d9485f':this.getStatusColor(task.status);
            };
            const titleEl = taskItem.createDiv({
                text: task.title,
                cls: "dashboard-task-modal-title"
            });
            if (getLrpTaskState(this.plugin,task).done)
                titleEl.addClass("dashboard-task-modal-completed");
            const meta = taskItem.createDiv("dashboard-task-modal-meta");
            const statusBadge = renderLrpTaskStatus(meta,this.plugin,task);
            statusBadge.style.backgroundColor = statusBadge.textContent==='逾期'?'#d9485f':this.getStatusColor(task.status);
            if (task.priority) {
                const priorityPill = meta.createSpan({ text: lrpText(task.priority), cls: "priority-pill" });
                priorityPill.style.backgroundColor = this.getPriorityColor(task.priority);
            }
            if (task.dueDate) {
                meta.createSpan({ text: `截止：${task.dueDate}`, cls: "dashboard-task-modal-due" });
            }
            taskItem.onclick = event => {
                event.stopPropagation();
                this.plugin.openTaskDetail(task);
            };
        });
    }
    onClose() { this.contentEl.empty(); }
    getStatusColor(status) {
        const obj = this.plugin.settings.availableStatuses?.find(s => s.name === status);
        if (obj)
            return obj.color;
        switch (status) {
            case "Completed": return "#2f9e44";
            case "In Progress": return "#0a84ff";
            case "Blocked": return "#d70022";
            default: return "#6c757d";
        }
    }
    getPriorityColor(priority) {
        const obj = this.plugin.settings.availablePriorities?.find(p => p.name === priority);
        if (obj)
            return obj.color;
        switch (priority) {
            case "Critical": return "#d70022";
            case "High": return "#f59e0b";
            case "Medium": return "#0a84ff";
            default: return "#6366f1";
        }
    }
}
// ---------------------------------------------------------------------------
// Modal: cost report
// ---------------------------------------------------------------------------
class CostReportModal extends obsidian.Modal {
    constructor(plugin, projectId, tasks) {
        super(plugin.app);
        this.plugin = plugin;
        this.projectId = projectId;
        this.tasks = tasks;
    }
    onOpen() {
        this.contentEl.addClass("dashboard-task-modal-content", "dashboard-cost-report-content");
        const project = this.plugin.settings.projects?.find(p => p.id === this.projectId);
        const currency = project?.currencySymbol || "$";
        const buckets = project?.buckets || [];
        const header = this.contentEl.createDiv("dashboard-task-modal-header");
        header.createEl("h3", { text: lrpText("Cost Report") });
        const closeBtn = header.createEl("button", { cls: "dashboard-task-modal-close" });
        const closeIcon = closeBtn.createSpan({ cls: "dashboard-task-modal-close-icon" });
        obsidian.setIcon(closeIcon, "x");
        closeBtn.onclick = () => this.close();
        const tabBar = this.contentEl.createDiv("dashboard-cost-report-tabs");
        const tabBody = this.contentEl.createDiv("dashboard-cost-report-body");
        let activeTab = "bucket";
        const renderTab = (tab) => {
            activeTab = tab;
            tabBar.querySelectorAll(".dashboard-cost-tab").forEach(el => el.removeClass("active"));
            tabBar.querySelector(`[data-tab="${tab}"]`)?.addClass("active");
            tabBody.empty();
            if (tab === "overbudget") {
                this.renderOverBudgetList(tabBody, this.tasks, project, currency);
            }
            else {
                const groupFn = tab === "bucket"
                    ? (t) => { const b = buckets.find(bk => bk.id === t.bucketId); return b ? b.name : "Unassigned"; }
                    : tab === "status"
                        ? (t) => t.status || "No Status"
                        : (t) => t.priority || "No Priority";
                const rows = getCostBreakdown(this.tasks, groupFn, project);
                this.renderCostBreakdownTable(tabBody, rows, currency);
            }
        };
        const tabs = [
            { key: "bucket", label: lrpText("By Bucket") },
            { key: "status", label: lrpText("By Status") },
            { key: "priority", label: lrpText("By Priority") },
            { key: "overbudget", label: lrpText("Over Budget") },
        ];
        tabs.forEach(t => {
            const btn = tabBar.createEl("button", { text: t.label, cls: "dashboard-cost-tab", attr: { "data-tab": t.key } });
            if (t.key === activeTab)
                btn.addClass("active");
            btn.onclick = () => renderTab(t.key);
        });
        renderTab(activeTab);
    }
    onClose() { this.contentEl.empty(); }
    renderCostBreakdownTable(container, rows, currency) {
        if (rows.length === 0) {
            container.createDiv({ text: lrpText("No cost data available."), cls: "dashboard-task-modal-empty" });
            return;
        }
        const table = container.createEl("table", { cls: "dashboard-cost-table" });
        const headerRow = table.createEl("thead").createEl("tr");
        ["Group", "Tasks", "Estimated", "Actual", "Variance"].forEach(h => headerRow.createEl("th", { text: h }));
        const tbody = table.createEl("tbody");
        let totalEst = 0, totalAct = 0, totalVar = 0, totalCount = 0;
        rows.forEach(row => {
            const tr = tbody.createEl("tr");
            tr.createEl("td", { text: row.label });
            tr.createEl("td", { text: String(row.taskCount), cls: "dashboard-cost-num" });
            tr.createEl("td", { text: formatCurrency(row.estimated, currency), cls: "dashboard-cost-num" });
            tr.createEl("td", { text: formatCurrency(row.actual, currency), cls: "dashboard-cost-num" });
            const varCell = tr.createEl("td", { cls: "dashboard-cost-num" });
            varCell.textContent = formatCurrency(row.variance, currency);
            if (row.variance < 0)
                varCell.classList.add("planner-cost-over-budget");
            else if (row.variance > 0)
                varCell.classList.add("planner-cost-under-budget");
            totalEst += row.estimated;
            totalAct += row.actual;
            totalVar += row.variance;
            totalCount += row.taskCount;
        });
        const footRow = table.createEl("tfoot").createEl("tr");
        footRow.createEl("td", { text: lrpText("Total"), cls: "dashboard-cost-total-label" });
        footRow.createEl("td", { text: String(totalCount), cls: "dashboard-cost-num" });
        footRow.createEl("td", { text: formatCurrency(totalEst, currency), cls: "dashboard-cost-num" });
        footRow.createEl("td", { text: formatCurrency(totalAct, currency), cls: "dashboard-cost-num" });
        const totalVarCell = footRow.createEl("td", { cls: "dashboard-cost-num" });
        totalVarCell.textContent = formatCurrency(totalVar, currency);
        if (totalVar < 0)
            totalVarCell.classList.add("planner-cost-over-budget");
        else if (totalVar > 0)
            totalVarCell.classList.add("planner-cost-under-budget");
    }
    renderOverBudgetList(container, tasks, project, currency) {
        const overBudget = tasks.filter(t => {
            if (!t.costType)
                return false;
            const rate = t.hourlyRate ?? project?.defaultHourlyRate ?? 0;
            const est = t.costType === "hourly"
                ? ((t.effortCompleted ?? 0) + (t.effortRemaining ?? 0)) * rate
                : (t.costEstimate ?? 0);
            const act = t.costType === "hourly"
                ? (t.effortCompleted ?? 0) * rate
                : (t.costActual ?? 0);
            return est > 0 && act > est;
        });
        if (overBudget.length === 0) {
            container.createDiv({ text: lrpText("No over-budget tasks."), cls: "dashboard-task-modal-empty" });
            return;
        }
        overBudget.forEach(t => {
            const row = container.createDiv("dashboard-task-modal-item");
            row.createDiv({ text: t.title, cls: "dashboard-task-modal-title" });
            const rate = t.hourlyRate ?? project?.defaultHourlyRate ?? 0;
            const est = t.costType === "hourly"
                ? ((t.effortCompleted ?? 0) + (t.effortRemaining ?? 0)) * rate
                : (t.costEstimate ?? 0);
            const act = t.costType === "hourly"
                ? (t.effortCompleted ?? 0) * rate
                : (t.costActual ?? 0);
            const meta = row.createDiv("dashboard-task-modal-meta");
            meta.createSpan({ text: `Est: ${formatCurrency(est, currency)}` });
            meta.createSpan({ text: `Actual: ${formatCurrency(act, currency)}`, cls: "planner-cost-over-budget" });
        });
    }
}
const KPI_DEFINITIONS = [
    { id: "total-tasks", label: lrpText("Total Tasks") },
    { id: "completed", label: lrpText("Completed") },
    { id: "in-progress", label: lrpText("In Progress") },
    { id: "blocked", label: lrpText("Blocked") },
    { id: "progress-bar", label: lrpText("Progress Bar") },
    { id: "overdue", label: lrpText("Overdue") },
    { id: "due-this-week", label: lrpText("Due This Week") },
    { id: "critical-priority", label: lrpText("Critical Priority") },
    { id: "high-priority", label: lrpText("High Priority") },
    { id: "has-dependencies", label: lrpText("Has Dependencies") },
    { id: "not-started", label: lrpText("Not Started") },
    { id: "effort-section", label: lrpText("Effort Summary") },
    { id: "cost-section", label: lrpText("Budget & Cost") },
];
class DashboardView extends obsidian.ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.unsubscribe = null;
        this.showAllProjects = false;
        this.savedScrollTop = null;
        this.renderVersion = 0;
        this.kpiConfigOpen = false;
        this.plugin = plugin;
    }
    getViewType() {
        return VIEW_TYPE_DASHBOARD;
    }
    getDisplayText() {
        return lrpText("Dashboard");
    }
    getIcon() {
        return "layout-dashboard";
    }
    async onOpen() {
        await this.plugin.taskStore.ensureLoaded();
        this.unsubscribe = this.plugin.taskStore.subscribe(() => this.render());
        this.render();
    }
    async onClose() {
        this.containerEl.empty();
        if (this.unsubscribe) {
            this.unsubscribe();
            this.unsubscribe = null;
        }
    }
    calculateProjectStats(projectId, projectName, tasks) {
        const totalTasks = tasks.length;
        const completedTasks = tasks.filter(t => matchesLrpTaskStatus(this.plugin,t,tasks,"Completed")).length;
        const inProgressTasks = tasks.filter(t => matchesLrpTaskStatus(this.plugin,t,tasks,"In Progress")).length;
        const blockedTasks = tasks.filter(t => matchesLrpTaskStatus(this.plugin,t,tasks,"Blocked")).length;
        const notStartedTasks = tasks.filter(t => matchesLrpTaskStatus(this.plugin,t,tasks,"Not Started")).length;
        const highPriorityTasks = tasks.filter(t => t.priority === "High" && getLrpTaskState(this.plugin,t,tasks).actionable).length;
        const criticalPriorityTasks = tasks.filter(t => t.priority === "Critical" && getLrpTaskState(this.plugin,t,tasks).actionable).length;
        const now = new Date();
        now.setHours(0, 0, 0, 0);
        const today = now.getTime();
        const weekStartDate = getWeekDates(now)[0];
        weekStartDate.setHours(0, 0, 0, 0);
        const weekEndDate = new Date(weekStartDate);
        weekEndDate.setDate(weekEndDate.getDate() + 7);
        const weekStart = weekStartDate.getTime();
        const weekFromNow = weekEndDate.getTime();
        const overdueTasks = tasks.filter(t => getLrpTaskCategory(t,tasks,getLrpPortfolioRules(this.plugin.settings),now).overdue).length;
        const dueTodayTasks = tasks.filter(t => {
            if (!t.dueDate || !getLrpTaskState(this.plugin,t,tasks).actionable)
                return false;
            const [y, m, d] = t.dueDate.split("-").map(Number);
            return new Date(y, m - 1, d).getTime() === today;
        }).length;
        const dueThisWeekTasks = tasks.filter(t => {
            if (!t.dueDate || !getLrpTaskState(this.plugin,t,tasks).actionable)
                return false;
            const [y, m, d] = t.dueDate.split("-").map(Number);
            const dueDate = new Date(y, m - 1, d).getTime();
            return dueDate >= weekStart && dueDate < weekFromNow;
        }).length;
        const completionPercentage=getLrpProjectState(this.plugin,tasks).progress;
        const tasksWithDependencies = tasks.filter(t => t.dependencies && t.dependencies.length > 0).length;
        // Effort metrics — exclude parent tasks to avoid double-counting rolled-up values
        const parentIds = new Set(tasks.filter(t => t.parentId).map(t => t.parentId));
        const leafTasks = tasks.filter(t => !parentIds.has(t.id));
        const totalEffortCompleted = leafTasks.reduce((sum, t) => sum + (t.effortCompleted ?? 0), 0);
        const totalEffortRemaining = leafTasks.reduce((sum, t) => sum + (t.effortRemaining ?? 0), 0);
        const totalEffort = totalEffortCompleted + totalEffortRemaining;
        const averagePercentComplete = leafTasks.length > 0
            ? Math.round(leafTasks.reduce((sum, t) => sum + (t.percentComplete ?? 0), 0) / leafTasks.length)
            : 0;
        // Cost metrics
        const project = this.plugin.settings.projects?.find(p => p.id === projectId);
        const costSummary = getProjectCostSummary(tasks, project);
        return {
            projectId,
            projectName,
            totalTasks,
            completedTasks,
            inProgressTasks,
            blockedTasks,
            notStartedTasks,
            highPriorityTasks,
            criticalPriorityTasks,
            overdueTasks,
            dueTodayTasks,
            dueThisWeekTasks,
            completionPercentage,
            tasksWithDependencies,
            totalEffortCompleted,
            totalEffortRemaining,
            totalEffort,
            averagePercentComplete,
            budgetTotal: costSummary.budgetTotal,
            totalEstimatedCost: costSummary.totalEstimated,
            totalActualCost: costSummary.totalActual,
            budgetRemaining: costSummary.budgetRemaining,
            budgetUsedPercent: costSummary.budgetUsedPercent,
            overBudgetTaskCount: costSummary.overBudgetTasks.length,
        };
    }
    renderKPICard(container, title, value, icon, color, onClick, kpiId) {
        title = lrpText(title);
        if (kpiId && (this.plugin.settings.dashboardHiddenKPIs || []).includes(kpiId))
            return;
        const card = container.createDiv("dashboard-kpi-card");
        if (color)
            card.style.borderLeftColor = color;
        // Make card clickable if onClick is provided
        if (onClick) {
            card.style.cursor = "pointer";
            card.addClass("dashboard-kpi-card-clickable");
            card.onclick = onClick;
        }
        const iconEl = card.createDiv("dashboard-kpi-icon");
        obsidian.setIcon(iconEl, icon);
        if (color)
            iconEl.style.color = color;
        const content = card.createDiv("dashboard-kpi-content");
        content.createDiv({ text: title, cls: "dashboard-kpi-title" });
        content.createDiv({ text: String(value), cls: "dashboard-kpi-value" });
    }
    renderProgressBar(container, percentage) {
        const barContainer = container.createDiv("dashboard-progress-container");
        const bar = barContainer.createDiv("dashboard-progress-bar");
        const fill = bar.createDiv("dashboard-progress-fill");
        fill.style.width = `${percentage}%`;
        if (percentage < 30)
            fill.style.backgroundColor = "#d70022";
        else if (percentage < 70)
            fill.style.backgroundColor = "#f59e0b";
        else
            fill.style.backgroundColor = "#2f9e44";
        const label = barContainer.createDiv("dashboard-progress-label");
        label.textContent = `${percentage}%`;
    }
    showTaskListModal(title, tasks) {
        new TaskListModal(this.plugin, title, tasks).open();
    }
    getPriorityColor(priority) {
        const priorityObj = this.plugin.settings.availablePriorities?.find((p) => p.name === priority);
        if (priorityObj)
            return priorityObj.color;
        switch (priority) {
            case "Critical": return "#d70022";
            case "High": return "#f59e0b";
            case "Medium": return "#0a84ff";
            case "Low": return "#6366f1";
            default: return "#6366f1";
        }
    }
    getStatusColor(status) {
        const statusObj = this.plugin.settings.availableStatuses?.find((s) => s.name === status);
        if (statusObj)
            return statusObj.color;
        switch (status) {
            case "Completed": return "#2f9e44";
            case "In Progress": return "#0a84ff";
            case "Blocked": return "#d70022";
            case "Not Started": return "#6c757d";
            default: return "#6c757d";
        }
    }
    renderProjectDashboard(container, stats, allTasks, showDragHandle = false) {
        const projectCard = container.createDiv("dashboard-project-card");
        projectCard.dataset.projectId=stats.projectId;
        // Header
        const header = projectCard.createDiv("dashboard-project-header");
        if (showDragHandle) {
            const grip = header.createDiv({ cls: "dashboard-card-drag-handle" });
            obsidian.setIcon(grip, "grip-vertical");
            projectCard.style.cursor = "grab";
        }
        const titleSection = header.createDiv("dashboard-project-title-section");
        titleSection.createEl("h2", { text: stats.projectName });
        // Project metadata (dates)
        const settings = this.plugin.settings;
        const activeProject = settings.projects?.find((p) => p.id === stats.projectId);
        projectCard.style.setProperty('--lrp-project-color',getProjectCalendarColor(settings.projects || [],stats.projectId));
        if (activeProject) {
            const metadata = titleSection.createDiv("dashboard-project-metadata");
            if (activeProject.createdDate) {
                const createdDate = new Date(activeProject.createdDate);
                metadata.createSpan({
                    text: `创建于：${createdDate.toLocaleDateString()}`,
                    cls: "dashboard-project-meta-item"
                });
            }
            if (activeProject.lastUpdatedDate) {
                const updatedDate = new Date(activeProject.lastUpdatedDate);
                metadata.createSpan({
                    text: `最近更新：${updatedDate.toLocaleDateString()}`,
                    cls: "dashboard-project-meta-item"
                });
            }
        }
        header.createSpan({text:`${allTasks.length} 个任务 · ${stats.completionPercentage}%`,cls:'lrp-dashboard-project-summary'});
        if(activeProject)titleSection.setAttribute('title',`创建于：${activeProject.createdDate ? new Date(activeProject.createdDate).toLocaleDateString() : '—'} · 最近更新：${activeProject.lastUpdatedDate ? new Date(activeProject.lastUpdatedDate).toLocaleDateString() : '—'}`);
        // Hide button (only in "show all" mode where drag handle is also shown)
        if (showDragHandle) {
            const hideBtn = header.createEl("button", { cls: "dashboard-card-hide-btn", attr: { title: lrpText("Hide this project card") } });
            const hideIcon = hideBtn.createSpan();
            obsidian.setIcon(hideIcon, "eye");
            hideBtn.onclick = async (e) => {
                e.stopPropagation();
                await this.toggleHideProject(stats.projectId);
            };
        }
        if (activeProject) {
            addLrpProjectEditButton(header,this.plugin,activeProject,() => this.render());
        }
        // KPI Grid
        const kpiGrid = projectCard.createDiv("dashboard-kpi-grid");
        const hiddenKPIs = new Set(this.plugin.settings.dashboardHiddenKPIs || []);
        this.renderKPICard(kpiGrid, "Total Tasks", stats.totalTasks, "list", "#6366f1", () => this.showTaskListModal("All Tasks", allTasks), "total-tasks");
        this.renderKPICard(kpiGrid, "Completed", stats.completedTasks, "check-circle", "#2f9e44", () => this.showTaskListModal("Completed Tasks", allTasks.filter(t => matchesLrpTaskStatus(this.plugin,t,allTasks,"Completed"))), "completed");
        this.renderKPICard(kpiGrid, "In Progress", stats.inProgressTasks, "loader", "#0a84ff", () => this.showTaskListModal("In Progress Tasks", allTasks.filter(t => matchesLrpTaskStatus(this.plugin,t,allTasks,"In Progress"))), "in-progress");
        this.renderKPICard(kpiGrid, "Blocked", stats.blockedTasks, "alert-circle", "#d70022", () => this.showTaskListModal("Blocked Tasks", allTasks.filter(t => matchesLrpTaskStatus(this.plugin,t,allTasks,"Blocked"))), "blocked");
        // Progress section
        if (!hiddenKPIs.has("progress-bar")) {
            const progressSection = projectCard.createDiv("dashboard-section");
            progressSection.createEl("h3", { text: lrpText("Completion Progress") });
            const ring=progressSection.createDiv('lrp-dashboard-ring');
            const pct=Math.max(0,Math.min(100,Math.round(stats.completionPercentage || 0)));
            ring.style.setProperty('--lrp-progress',`${pct}%`);
            ring.setAttribute('role','progressbar');ring.setAttribute('aria-valuenow',String(pct));ring.setAttribute('aria-valuemin','0');ring.setAttribute('aria-valuemax','100');ring.setAttribute('aria-label','整体进度');
            const center=ring.createDiv('lrp-dashboard-ring-center');
            center.createEl('strong',{text:`${pct}%`});center.createSpan({text:'整体进度'});
        }
        // Priority & Due dates section
        const alertsGrid = projectCard.createDiv("dashboard-kpi-grid lrp-summary-row");
        const now = new Date();
        now.setHours(0, 0, 0, 0);
        const today = now.getTime();
        const weekStartDate = getWeekDates(now)[0];
        weekStartDate.setHours(0, 0, 0, 0);
        const weekEndDate = new Date(weekStartDate);
        weekEndDate.setDate(weekEndDate.getDate() + 7);
        const weekStart = weekStartDate.getTime();
        const weekFromNow = weekEndDate.getTime();
        const overdueTasks = allTasks.filter(t => getLrpTaskCategory(t,allTasks,getLrpPortfolioRules(this.plugin.settings),now).overdue);
        const dueTodayTasks = allTasks.filter(t => {
            if (!t.dueDate || !getLrpTaskState(this.plugin,t,allTasks).actionable)
                return false;
            const [y, m, d] = t.dueDate.split("-").map(Number);
            return new Date(y, m - 1, d).getTime() === today;
        });
        const dueThisWeekTasks = allTasks.filter(t => {
            if (!t.dueDate || !getLrpTaskState(this.plugin,t,allTasks).actionable)
                return false;
            const [y, m, d] = t.dueDate.split("-").map(Number);
            const dueDate = new Date(y, m - 1, d).getTime();
            return dueDate >= weekStart && dueDate < weekFromNow;
        });
        const criticalTasks = allTasks.filter(t => t.priority === "Critical" && getLrpTaskState(this.plugin,t,allTasks).actionable);
        this.renderKPICard(alertsGrid, "Overdue", stats.overdueTasks, "alert-triangle", "#d70022", () => this.showTaskListModal("Overdue Tasks", overdueTasks), "overdue");
        this.renderKPICard(alertsGrid, "Due This Week", stats.dueThisWeekTasks, "calendar-days", "#0a84ff", () => this.showTaskListModal("Due This Week", dueThisWeekTasks), "due-this-week");
        this.renderKPICard(alertsGrid, "Critical Priority", stats.criticalPriorityTasks, "flame", "#d70022", () => this.showTaskListModal("Critical Priority Tasks", criticalTasks), "critical-priority");
        // Additional stats
        const statsGrid = alertsGrid;
        const highPriorityTasks = allTasks.filter(t => t.priority === "High" && getLrpTaskState(this.plugin,t,allTasks).actionable);
        const dependencyTasks = allTasks.filter(t => t.dependencies && t.dependencies.length > 0);
        const notStartedTasks = allTasks.filter(t => matchesLrpTaskStatus(this.plugin,t,allTasks,"Not Started"));
        this.renderKPICard(statsGrid, "High Priority", stats.highPriorityTasks, "arrow-up", "#f59e0b", () => this.showTaskListModal("High Priority Tasks", highPriorityTasks), "high-priority");
        this.renderKPICard(statsGrid, "Has Dependencies", stats.tasksWithDependencies, "git-branch", "#6366f1", () => this.showTaskListModal("Tasks with Dependencies", dependencyTasks), "has-dependencies");
        this.renderKPICard(statsGrid, "Not Started", stats.notStartedTasks, "circle", "#6c757d", () => this.showTaskListModal("Not Started Tasks", notStartedTasks), "not-started");
        alertsGrid.style.setProperty("--lrp-summary-count", String(alertsGrid.childElementCount || 1));
        if(activeProject)renderLrpScoreAnalysis(projectCard,this.plugin,activeProject,allTasks);
        // Effort section (only show if any tasks have effort data and not hidden)
        if (false) { // Effort tracking hidden in personal planning mode.
            const effortSection = projectCard.createDiv("dashboard-section");
            effortSection.createEl("h3", { text: lrpText("Effort Summary") });
            // Effort progress bar
            const effortPercent = stats.totalEffort > 0
                ? Math.round((stats.totalEffortCompleted / stats.totalEffort) * 100)
                : 0;
            this.renderProgressBar(effortSection, effortPercent);
            const effortGrid = projectCard.createDiv("dashboard-kpi-grid");
            this.renderKPICard(effortGrid, "Effort Done", `${stats.totalEffortCompleted}h`, "check-circle", "#2f9e44");
            this.renderKPICard(effortGrid, "Effort Left", `${stats.totalEffortRemaining}h`, "clock", "#f59e0b");
            this.renderKPICard(effortGrid, "Total Effort", `${stats.totalEffort}h`, "bar-chart-2", "#6366f1");
            this.renderKPICard(effortGrid, "Avg % Complete", `${stats.averagePercentComplete}%`, "percent", "#0a84ff");
        }
        // Cost / Budget section (show if any tasks have cost data or budget is set)
        const hasCostData = stats.totalEstimatedCost > 0 || stats.totalActualCost > 0 || stats.budgetTotal > 0;
        if (hasCostData && !hiddenKPIs.has("cost-section") && activeProject) renderLrpCostDashboardSection(projectCard,this.plugin,activeProject,allTasks);
        if(activeProject)renderLrpProjectReview(projectCard,this.plugin,activeProject,allTasks);
        return projectCard;
    }
    renderBudgetProgressBar(container, percentage, currency, actual, total) {
        const barContainer = container.createDiv("dashboard-progress-container dashboard-budget-bar");
        const bar = barContainer.createDiv("dashboard-progress-bar");
        const fill = bar.createDiv("dashboard-progress-fill");
        const clamped = Math.min(100, Math.max(0, percentage));
        fill.style.width = `${clamped}%`;
        // Color thresholds: green < 75%, yellow 75-90%, red > 90%
        if (percentage > 90)
            fill.style.backgroundColor = "#d70022";
        else if (percentage > 75)
            fill.style.backgroundColor = "#f59e0b";
        else
            fill.style.backgroundColor = "#2f9e44";
        const label = barContainer.createDiv("dashboard-progress-label");
        label.textContent = `${formatCurrency(actual, currency)} / ${formatCurrency(total, currency)} (${percentage}%)`;
    }
    showCostReportModal(projectId, tasks) {
        new CostReportModal(this.plugin, projectId, tasks).open();
    }
    render() {
        const container = this.containerEl;
        const thisRender = ++this.renderVersion;
        // Save scroll position before clearing
        const existingWrapper = container.querySelector('.dashboard-content');
        if (existingWrapper && this.savedScrollTop === null) {
            this.savedScrollTop = existingWrapper.scrollTop;
        }
        container.empty();
        const wrapper = container.createDiv("planner-dashboard-wrapper");
        // Header
        const header=renderPlannerHeader(wrapper, this.plugin, {
            active: "dashboard",
            hideAddTask: true,
            onProjectChange: async () => {
                await this.plugin.taskStore.load();
                // No explicit render() — TaskStore.load() → emit() already re-renders via subscription
            }
        });
        // View mode toggle
        const toolbar = wrapper.createDiv("dashboard-toolbar");
        // Configure KPIs button
        const configBtn = header.actionsEl.createEl("button", { cls: "dashboard-config-btn", attr: { title: lrpText("Configure visible KPI cards") } });
        header.actionsEl.insertBefore(configBtn,header.actionsEl.querySelector(".planner-settings-btn"));
        obsidian.setIcon(configBtn.createSpan(), "sliders-horizontal");
        if (this.kpiConfigOpen)
            configBtn.addClass("dashboard-config-btn-active");
        // Config panel — second toolbar row, toggled without re-render
        const configPanel = toolbar.createDiv("dashboard-kpi-config-panel");
        if (!this.kpiConfigOpen)
            configPanel.addClass("dashboard-kpi-config-panel-hidden");
        const hiddenKPISet = new Set(this.plugin.settings.dashboardHiddenKPIs || []);
        KPI_DEFINITIONS.forEach(kpi => {
            const chip = configPanel.createEl("button", {
                text: kpi.label,
                cls: `dashboard-kpi-chip${hiddenKPISet.has(kpi.id) ? " dashboard-kpi-chip-hidden" : ""}`,
            });
            chip.onclick = async () => {
                const hidden = [...(this.plugin.settings.dashboardHiddenKPIs || [])];
                const idx = hidden.indexOf(kpi.id);
                if (idx === -1)
                    hidden.push(kpi.id);
                else
                    hidden.splice(idx, 1);
                this.plugin.settings.dashboardHiddenKPIs = hidden;
                await this.plugin.saveSettings();
                this.render();
            };
        });
        configBtn.onclick = () => {
            this.kpiConfigOpen = !this.kpiConfigOpen;
            configBtn.toggleClass("dashboard-config-btn-active", this.kpiConfigOpen);
            configPanel.toggleClass("dashboard-kpi-config-panel-hidden", !this.kpiConfigOpen);
        };
        // Content
        const shell=wrapper.createDiv('lrp-dashboard-shell');
        const finder=this.plugin.settings.showAllProjects ? shell.createDiv('lrp-dashboard-finder') : null;
        const content = shell.createDiv("dashboard-content");
        // Restore scroll position after DOM is rebuilt
        if (this.savedScrollTop !== null) {
            const scrollPos = this.savedScrollTop;
            this.savedScrollTop = null;
            requestAnimationFrame(() => {
                if (thisRender !== this.renderVersion)
                    return;
                content.scrollTop = scrollPos;
            });
        }
        const settings = this.plugin.settings;
        const projects = settings.projects || [];
        const activeProjectId = settings.activeProjectId;
        if (this.plugin.settings.showAllProjects) {
            // Show all projects
            if (projects.length === 0) {
                content.createEl("div", { text: lrpText("No projects found."), cls: "dashboard-empty" });
                return;
            }
            const hiddenIds = new Set(settings.dashboardHiddenProjects || []);
            const orderedProjects = this.getSortedProjects(projects);
            const visibleProjects = orderedProjects.filter(p => !hiddenIds.has(p.id));
            const hiddenProjects = orderedProjects.filter(p => hiddenIds.has(p.id));
            let draggedProjectId = null;
            visibleProjects.forEach((project) => {
                const projectTasks = this.plugin.taskStore.getAllForProject?.(project.id) || [];
                const stats = this.calculateProjectStats(project.id, project.name, projectTasks);
                const card = this.renderProjectDashboard(content, stats, projectTasks, true);
                card.draggable = true;
                card.ondragstart = (e) => {
                    draggedProjectId = project.id;
                    card.classList.add("dashboard-project-card-dragging");
                    if (e.dataTransfer) {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", project.id);
                    }
                };
                card.ondragend = () => {
                    draggedProjectId = null;
                    card.classList.remove("dashboard-project-card-dragging");
                    content.querySelectorAll(".dashboard-project-card-dragover").forEach(el => el.classList.remove("dashboard-project-card-dragover"));
                };
                card.ondragover = (e) => {
                    if (!draggedProjectId || draggedProjectId === project.id)
                        return;
                    e.preventDefault();
                    if (e.dataTransfer)
                        e.dataTransfer.dropEffect = "move";
                    card.classList.add("dashboard-project-card-dragover");
                };
                card.ondragleave = (e) => {
                    const rect = card.getBoundingClientRect();
                    if (e.clientX < rect.left || e.clientX >= rect.right ||
                        e.clientY < rect.top || e.clientY >= rect.bottom) {
                        card.classList.remove("dashboard-project-card-dragover");
                    }
                };
                card.ondrop = async (e) => {
                    if (!draggedProjectId || draggedProjectId === project.id)
                        return;
                    e.preventDefault();
                    card.classList.remove("dashboard-project-card-dragover");
                    const currentOrder = this.getProjectOrder(projects);
                    const fromIdx = currentOrder.indexOf(draggedProjectId);
                    const toIdx = currentOrder.indexOf(project.id);
                    if (fromIdx === -1 || toIdx === -1)
                        return;
                    currentOrder.splice(fromIdx, 1);
                    currentOrder.splice(fromIdx < toIdx ? toIdx - 1 : toIdx, 0, draggedProjectId);
                    this.plugin.settings.dashboardProjectOrder = currentOrder;
                    await this.plugin.saveSettings();
                    this.render();
                };
            });
            // Hidden projects stub section
            if (hiddenProjects.length > 0) {
                const hiddenSection = content.createDiv("dashboard-hidden-section");
                const hiddenHeader = hiddenSection.createDiv("dashboard-hidden-header");
                const eyeOffIcon = hiddenHeader.createSpan({ cls: "dashboard-hidden-icon" });
                obsidian.setIcon(eyeOffIcon, "eye-off");
                hiddenHeader.createSpan({
                    text: `${hiddenProjects.length} hidden project${hiddenProjects.length === 1 ? "" : "s"}`,
                    cls: "dashboard-hidden-label"
                });
                const stubList = hiddenSection.createDiv("dashboard-hidden-list");
                hiddenProjects.forEach(project => {
                    const stub = stubList.createDiv("dashboard-project-stub");
                    stub.createSpan({ text: project.name, cls: "dashboard-project-stub-name" });
                    const showBtn = stub.createEl("button", { cls: "dashboard-card-hide-btn", attr: { title: lrpText("Show this project card") } });
                    const showIcon = showBtn.createSpan();
                    obsidian.setIcon(showIcon, "eye-off");
                    showBtn.onclick = async () => this.toggleHideProject(project.id);
                });
            }
        }
        else {
            // Show active project only
            const activeProject = projects.find((p) => p.id === activeProjectId);
            if (!activeProject) {
                content.createEl("div", { text: lrpText("No active project selected."), cls: "dashboard-empty" });
                return;
            }
            const tasks = this.plugin.taskStore.getAll();
            const stats = this.calculateProjectStats(activeProject.id, activeProject.name, tasks);
            this.renderProjectDashboard(content, stats, tasks);
        }
        if(finder){
            const records=[...content.querySelectorAll('.dashboard-project-card')].map(section=>({section,project:projects.find(project=>project.id===section.dataset.projectId)})).filter(record=>record.project);
            buildLrpGroupedProjectFinder(finder,this,records,'lrpDashboard');
        }

    }
    async toggleHideProject(projectId) {
        const hidden = this.plugin.settings.dashboardHiddenProjects || [];
        const idx = hidden.indexOf(projectId);
        if (idx === -1)
            hidden.push(projectId);
        else
            hidden.splice(idx, 1);
        this.plugin.settings.dashboardHiddenProjects = hidden;
        await this.plugin.saveSettings();
        this.render();
    }
    getSortedProjects(projects) {
        const order = this.plugin.settings.dashboardProjectOrder || [];
        if (order.length === 0)
            return projects;
        return [...projects].sort((a, b) => {
            const ia = order.indexOf(a.id);
            const ib = order.indexOf(b.id);
            if (ia === -1 && ib === -1)
                return 0;
            if (ia === -1)
                return 1;
            if (ib === -1)
                return -1;
            return ia - ib;
        });
    }
    getProjectOrder(projects) {
        const saved = this.plugin.settings.dashboardProjectOrder || [];
        const ids = projects.map(p => p.id);
        const result = saved.filter(id => ids.includes(id));
        for (const id of ids) {
            if (!result.includes(id))
                result.push(id);
        }
        return result;
    }
}


const LRP_PROJECT_COLORS = ["#9874b5", "#5d99a7", "#be819e", "#809b72", "#b69a65", "#788bc0", "#b7836c", "#8b82a9", "#61a18e", "#b07180", "#839faf", "#a49a65"];
function ensureProjectCalendarColors(projects) {
    const used = new Set();
    for (const project of projects) {
        if (!project.calendarColor || used.has(project.calendarColor)) {
            project.calendarColor = LRP_PROJECT_COLORS.find(color => !used.has(color)) || `hsl(${Math.round((used.size * 137.508) % 360)} 32% 55%)`;
        }
        used.add(project.calendarColor);
    }
}
function getProjectCalendarColor(projects, projectId) {
    return projects.find(project => project.id === projectId)?.calendarColor || LRP_PROJECT_COLORS[0];
}
function isUrgentPriority(priority) { return priority === "High" || priority === "Critical"; }

const VIEW_TYPE_MY_DAY = "lrp-program-my-day-view";
const DAY_NAMES_SHORT = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const MONTH_NAMES = ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"];
/** Return a date as YYYY-MM-DD (no timezone drift). */
function toDateStr(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${dd}`;
}
function getTodayDate$1() {
    return toDateStr(new Date());
}
/** Get the Monday-through-Sunday dates for the week containing `anchor`. */
function getWeekDates(anchor) {
    const d = new Date(anchor);
    const dayOfWeek = (d.getDay() + 6) % 7; // Monday=0, Sunday=6
    const sunday = new Date(d);
    sunday.setDate(d.getDate() - dayOfWeek);
    const week = [];
    for (let i = 0; i < 7; i++) {
        const day = new Date(sunday);
        day.setDate(sunday.getDate() + i);
        week.push(day);
    }
    return week;
}
const PRIORITY_WEIGHT = {
    Critical: 0,
    High: 1,
    Medium: 2,
    Low: 3,
};
function sortTasks(items) {
    return [...items].sort((a, b) => {
        if (a.task.completed !== b.task.completed)
            return a.task.completed ? 1 : -1;
        const wa = PRIORITY_WEIGHT[a.task.priority || "Medium"] ?? 2;
        const wb = PRIORITY_WEIGHT[b.task.priority || "Medium"] ?? 2;
        return wa - wb;
    });
}
class MyDayView extends obsidian.ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.unsubscribe = null;
        // View mode
        this.viewMode = "week";
        // Week navigation anchor (always the displayed week's reference date)
        this.weekAnchor = new Date();
        // Month navigation anchor
        this.monthAnchor = new Date();
        // Task picker panel
        this.pickerOpen = false;
        this.pickerSearch = "";
        // Scroll position preservation
        this.savedScrollTop = null;
        this.savedScrollLeft = null;
        this.renderVersion = 0;
        // Filters (shared across both modes)
        this.currentFilters = {
            priority: "All",
            search: "",
            showCompleted: true,
        };
        this.plugin = plugin;
        this.taskStore = plugin.taskStore;
    }
    getViewType() {
        return VIEW_TYPE_MY_DAY;
    }
    getDisplayText() {
        return lrpText("My Tasks");
    }
    getIcon() {
        return "sun";
    }
    async onOpen() {
        await this.taskStore.ensureLoaded();
        this.viewMode = this.plugin.settings.myDayDefaultView === "month" ? "month" : "week";
        this.weekAnchor = new Date();
        this.monthAnchor = new Date();
        this.monthSelection = getTodayDate$1();
        this.flowMonth = new Date();
        this.flowJump = getTodayDate$1();
        this.weekRecenter = true;
        this.savedScrollTop = 0;
        this.savedScrollLeft = null;
        this.unsubscribe = this.taskStore.subscribe(() => this.refreshCalendarData());
        this.unsubscribeDispatch = this.plugin.lrpDispatch?.subscribe(() => this.refreshCalendarData());
        this.render();
    }
    focusCurrentWeek() {
        if (this.viewMode !== "week") return;
        this.weekAnchor = new Date();
        this.weekRecenter = true;
        this.savedScrollTop = 0;
        this.savedScrollLeft = null;
        this.render();
    }
    refreshCalendarData() {
        const active = this.containerEl.ownerDocument?.activeElement;
        if (this.viewMode === "week" && this.containerEl.contains(active) &&
            active?.matches(".lrp-calendar-dispatch input[type=text]")) {
            if (this.weekEditingInput === active) return;
            this.weekEditingInput = active;
            active.addEventListener("blur", () => queueMicrotask(() => {
                if (this.weekEditingInput !== active) return;
                this.weekEditingInput = null;
                this.refreshCalendarData();
            }), { once: true });
            return;
        }
        this.render();
    }
    async onClose() {
        clearTimeout(this.weekStripTimer);
        this.weekEditingInput = null;
        this.unsubscribeDispatch?.();
        void this.flowEditor?.flush();
        this.flowEditor=null;
        this.flowPanel = null;
        this.flowSelection = null;
        this.containerEl.empty();
        if (this.unsubscribe) {
            this.unsubscribe();
            this.unsubscribe = null;
        }
    }
    // ---------------------------------------------------------------------------
    // Data helpers
    // ---------------------------------------------------------------------------
    /** Tasks due on a single specific date string (YYYY-MM-DD). */
    getTasksForDate(dateStr) {
        const settings = this.plugin.settings;
        const projects = getVisibleLrpProjects(settings);
        const result = [];
        for (const project of projects) {
            const tasks = this.taskStore.getAllForProject(project.id) || [];
            for (const task of getLrpCalendarTasks(tasks)) {
                if (task.dueDate === dateStr) {
                    result.push({ task, projectId: project.id, projectName: project.name });
                }
            }
        }
        return result;
    }
    getMyDayTasks() {
        return this.getTasksForDate(getTodayDate$1());
    }
    /** Tasks across all 7 days of the displayed week, keyed by YYYY-MM-DD. */
    getWeekTaskMap() {
        const weekDates = getWeekDates(this.weekAnchor);
        const dateStrings = weekDates.map(toDateStr);
        const dateSet = new Set(dateStrings);
        const settings = this.plugin.settings;
        const projects = getVisibleLrpProjects(settings);
        const map = new Map();
        for (const ds of dateStrings)
            map.set(ds, []);
        for (const project of projects) {
            const tasks = this.taskStore.getAllForProject(project.id) || [];
            for (const task of getLrpCalendarTasks(tasks)) {
                if (task.dueDate && dateSet.has(task.dueDate)) {
                    map.get(task.dueDate).push({
                        task,
                        projectId: project.id,
                        projectName: project.name,
                    });
                }
            }
        }
        return map;
    }
    getDateRangeTaskMap(dates) {
        const dateSet = new Set(dates.map(toDateStr));
        const map = new Map();
        for (const ds of dateSet) map.set(ds, []);
        const projects = getVisibleLrpProjects(this.plugin.settings);
        for (const project of projects) {
            const tasks = this.taskStore.getAllForProject(project.id) || [];
            for (const task of getLrpCalendarTasks(tasks)) {
                if (task.dueDate && dateSet.has(task.dueDate)) {
                    map.get(task.dueDate).push({ task, projectId: project.id, projectName: project.name });
                }
            }
        }
        return map;
    }
    /** All tasks for the calendar month grid (Sun-before-1st to Sat-after-last). */
    getMonthTaskMap(anchor = this.monthAnchor) {
        const year = anchor.getFullYear();
        const month = anchor.getMonth();
        const firstDay = new Date(year, month, 1);
        const lastDay = new Date(year, month + 1, 0);
        const startDate = new Date(firstDay);
        startDate.setDate(firstDay.getDate() - (firstDay.getDay() + 6) % 7); // back to Monday
        const endDate = new Date(lastDay);
        const endDow = (lastDay.getDay() + 6) % 7;
        endDate.setDate(lastDay.getDate() + (6 - endDow)); // forward to Sunday
        const dateSet = new Set();
        const cur = new Date(startDate);
        while (cur <= endDate) {
            dateSet.add(toDateStr(cur));
            cur.setDate(cur.getDate() + 1);
        }
        const map = new Map();
        for (const ds of dateSet)
            map.set(ds, []);
        const projects = getVisibleLrpProjects(this.plugin.settings);
        for (const project of projects) {
            const tasks = this.taskStore.getAllForProject(project.id) || [];
            for (const task of getLrpCalendarTasks(tasks)) {
                if (task.dueDate && dateSet.has(task.dueDate)) {
                    map.get(task.dueDate).push({ task, projectId: project.id, projectName: project.name });
                }
            }
        }
        return map;
    }
    applyFilters(items, includeCompleted = false) {
        return items.filter(({ task }) => {
            if (!includeCompleted && !this.currentFilters.showCompleted && getLrpTaskState(this.plugin,task).done)
                return false;
            if (this.currentFilters.priority !== "All" && task.priority !== this.currentFilters.priority) {
                return false;
            }
            if (this.currentFilters.search) {
                const q = this.currentFilters.search.toLowerCase();
                if (!task.title.toLowerCase().includes(q))
                    return false;
            }
            return true;
        });
    }
    getDayCompletionSummary(items) {
        const counted=this.applyFilters(items,true);
        const completed=counted.filter(({task})=>getLrpTaskState(this.plugin,task).done).length;
        return {completed,total:counted.length,text:`${completed}/${counted.length} 项`};
    }
    // ---------------------------------------------------------------------------
    // Date formatting
    // ---------------------------------------------------------------------------
    formatDate(dateStr) {
        if (!dateStr)
            return "—";
        const parts = dateStr.split("-");
        if (parts.length !== 3)
            return dateStr;
        const [y, m, d] = parts;
        const fmt = this.plugin.settings.dateFormat || "iso";
        switch (fmt) {
            case "us":
                return `${m}/${d}/${y}`;
            case "uk":
                return `${d}/${m}/${y}`;
            default:
                return `${y}-${m}-${d}`;
        }
    }
    // ---------------------------------------------------------------------------
    // Rendering – entry point
    // ---------------------------------------------------------------------------
    render() {
        if (this.flowDragged) {this.flowDeferredRender=true;return;}
        this.flowDeferredRender=false;
        clearTimeout(this.weekStripTimer);
        this.weekEditingInput = null;
        const container = this.containerEl;
        const thisRender = ++this.renderVersion;
        if (this.viewMode==="flow") {
            this.flowPendingScroll = container.querySelector(".lrp-flow-pending-list")?.scrollTop || 0;
            this.flowPendingFocus = container.ownerDocument?.activeElement === container.querySelector(".lrp-flow-pending-entry input");
        }
        // Save scroll position
        const scrollTarget = container.querySelector(".myday-content") ||
            container.querySelector(".myday-week-scroll");
        if (scrollTarget && this.savedScrollTop === null) {
            this.savedScrollTop = scrollTarget.scrollTop;
            this.savedScrollLeft = scrollTarget.scrollLeft;
        }
        container.empty();
        const wrapper = container.createDiv("planner-myday-wrapper");
        // Header (all calendar controls consolidated into main header)
        this.currentFilters.priority = "All";
        this.currentFilters.search = "";
        this.renderHeader(wrapper);
        // Body: main content and optional task picker
        const body = wrapper.createDiv("myday-body");
        // Content
        const mainArea = body.createDiv("myday-main");
        if (this.viewMode === "week") {
            this.renderWeekContent(mainArea, thisRender);
        } else if (this.viewMode === "flow") {
            renderLrpFlow(this,mainArea,thisRender);
        } else {
            this.renderMonthContent(mainArea, thisRender);
        }
        // Task picker panel (slide-in from the right)
        if (this.pickerOpen) {
            this.renderPickerPanel(body);
        }
    }
    // ---------------------------------------------------------------------------
    // Header
    // ---------------------------------------------------------------------------
    renderHeader(wrapper) {
        renderPlannerHeader(wrapper, this.plugin, {
            active: "myday",
            myDayModeLabel: {week:"周视图",month:"月视图",flow:"清单流"}[this.viewMode],
            hideAddTask: true,
            onProjectChange: async () => {
                await this.plugin.taskStore.load();
                this.render();
            },
            buildContext: (context) => {
                const toggleLabel = context.createEl("label", { cls: "myday-toggle-label lrp-header-toggle" });
                const toggleCheckbox = toggleLabel.createEl("input", { attr: { type: "checkbox" } });
                toggleCheckbox.checked = this.currentFilters.showCompleted;
                toggleLabel.appendText(" 显示已完成");
                toggleCheckbox.onchange = () => {
                    this.currentFilters.showCompleted = toggleCheckbox.checked;
                    this.render();
                };
            },
            buildMyDayMenu: (popover, closePopover) => {
                const modes = [
                    ["week", lrpText("Week"), () => {
                        this.viewMode = "week";
                        this.weekAnchor = new Date();
                        this.weekRecenter = true;
                        this.savedScrollTop = 0;
                        this.savedScrollLeft = null;
                        this.render();
                    }],
                    ["month", lrpText("Month"), () => {
                        this.viewMode = "month";
                        this.monthAnchor = new Date();
                        this.monthSelection = getTodayDate$1();
                        this.savedScrollTop = 0;
                        this.savedScrollLeft = null;
                        this.render();
                    }],
                    ["flow", "清单流", () => {
                        this.viewMode = "flow";
                        this.weekAnchor = new Date();
                        this.flowMonth = new Date();
                        this.flowJump = getTodayDate$1();
                        this.savedScrollTop = 0;
                        this.savedScrollLeft = null;
                        this.render();
                    }],
                ];
                for (const [mode, label, onSelect] of modes) {
                    const btn = popover.createEl("button", {
                        text: label,
                        cls: `myday-mode-btn${this.viewMode === mode ? " myday-mode-btn-active" : ""}`,
                        attr: { type: "button", role: "menuitemradio", "aria-checked": String(this.viewMode === mode) },
                    });
                    btn.onclick = (event) => {
                        event.stopPropagation();
                        closePopover();
                        onSelect();
                        this.containerEl.querySelector(".lrp-calendar-mode-trigger")?.focus({preventScroll:true});
                    };
                }
            },
            buildExtraActions: (actionsEl) => {
                if (this.viewMode !== "month") {
                    const weekNav = actionsEl.createDiv("myday-week-nav lrp-header-week-nav");
                    const prevBtn = weekNav.createEl("button", { cls: "myday-week-nav-btn", title: lrpText("Previous week") });
                    obsidian.setIcon(prevBtn, "chevron-left");
                    prevBtn.onclick = () => this.shiftDisplayedWeek(-1);
                    if (this.viewMode === "week") {
                        const viewedWeek = getLrpWeekInfo(this.weekAnchor);
                        const currentWeek = getLrpWeekInfo(new Date());
                        weekNav.createSpan({
                            cls: "lrp-viewed-week",
                            text: viewedWeek.year === currentWeek.year
                                ? `查看第${viewedWeek.week}周` : `查看 ${formatLrpWeek(this.weekAnchor)}`,
                            attr: {title: `正在查看 ${formatLrpWeek(this.weekAnchor)}`},
                        });
                    }
                    const todayNavBtn = weekNav.createEl("button", { cls: "myday-week-nav-today", text: "回到本周", attr:{title:`回到今天所在周：${formatLrpWeek(new Date())}`,'aria-label':'回到本周'} });
                    todayNavBtn.onclick = () => {
                        this.weekAnchor = new Date();
                        this.weekRecenter = true;
                        if (this.viewMode==="flow") {
                            this.flowMonth = new Date();
                            this.flowJump = getTodayDate$1();
                        }
                        this.savedScrollTop = 0;
                        this.savedScrollLeft = null;
                        this.render();
                    };
                    const nextBtn = weekNav.createEl("button", { cls: "myday-week-nav-btn", title: lrpText("Next week") });
                    obsidian.setIcon(nextBtn, "chevron-right");
                    nextBtn.onclick = () => this.shiftDisplayedWeek(1);
                } else {
                    const monthNav = actionsEl.createDiv("myday-week-nav lrp-header-week-nav");
                    const prevBtn = monthNav.createEl("button", { cls: "myday-week-nav-btn", title: lrpText("Previous month") });
                    obsidian.setIcon(prevBtn, "chevron-left");
                    prevBtn.onclick = () => {
                        this.monthAnchor = new Date(this.monthAnchor.getFullYear(), this.monthAnchor.getMonth() - 1, 1);
                        this.monthSelection = toDateStr(this.monthAnchor);
                        this.savedScrollTop = null;
                        this.savedScrollLeft = null;
                        this.render();
                    };
                    const y = this.monthAnchor.getFullYear();
                    const m = this.monthAnchor.getMonth();
                    const isCurrentMonth = y === new Date().getFullYear() && m === new Date().getMonth();
                    const monthNavLabel = `${MONTH_NAMES[m]} ${y}`;
                    const thisMonthBtn = monthNav.createEl("button", {
                        cls: `myday-week-nav-today${isCurrentMonth ? " myday-week-nav-today-active" : ""}`,
                        text: monthNavLabel,
                        title: lrpText("Go to today's month"),
                    });
                    thisMonthBtn.onclick = () => {
                        this.monthAnchor = new Date();
                        this.monthSelection = getTodayDate$1();
                        this.savedScrollTop = null;
                        this.savedScrollLeft = null;
                        this.render();
                    };
                    const nextBtn = monthNav.createEl("button", { cls: "myday-week-nav-btn", title: lrpText("Next month") });
                    obsidian.setIcon(nextBtn, "chevron-right");
                    nextBtn.onclick = () => {
                        this.monthAnchor = new Date(this.monthAnchor.getFullYear(), this.monthAnchor.getMonth() + 1, 1);
                        this.monthSelection = toDateStr(this.monthAnchor);
                        this.savedScrollTop = null;
                        this.savedScrollLeft = null;
                        this.render();
                    };
                }
                // Add Tasks button
                const addTasksBtn = actionsEl.createEl("button", {
                    cls: `myday-add-tasks-btn${this.pickerOpen ? " myday-add-tasks-btn-active" : ""}`,
                });
                addTasksBtn.createSpan({ text: this.pickerOpen ? "关闭" : "安排任务" });
                addTasksBtn.onclick = () => {
                    this.pickerOpen = !this.pickerOpen;
                    this.pickerSearch = "";
                    this.render();
                };
            },
        });
    }
    // ---------------------------------------------------------------------------
    // Toolbar
    // ---------------------------------------------------------------------------
    renderToolbar(wrapper) {
        const toolbar = wrapper.createDiv("myday-toolbar");
        // Priority filter
        const priorityGroup = toolbar.createDiv("planner-filter-group");
        priorityGroup.createSpan({ cls: "planner-filter-label", text: lrpText("Priority:") });
        const prioritySelect = priorityGroup.createEl("select", { cls: "planner-filter-select" });
        ["All", "Low", "Medium", "High", "Critical"].forEach((p) => {
            const opt = prioritySelect.createEl("option", { text: lrpText(p), value: p });
            if (p === this.currentFilters.priority)
                opt.selected = true;
        });
        prioritySelect.onchange = () => {
            this.currentFilters.priority = prioritySelect.value;
            this.render();
        };
        // Search
        const searchInput = toolbar.createEl("input", {
            type: "text",
            placeholder: lrpText("Search tasks..."),
            cls: "planner-filter-search",
        });
        searchInput.value = this.currentFilters.search;
        searchInput.oninput = () => {
            this.currentFilters.search = searchInput.value;
            this.render();
        };
        // Show completed toggle
        const toggleGroup = toolbar.createDiv("myday-toggle-group");
        const toggleLabel = toggleGroup.createEl("label", { cls: "myday-toggle-label" });
        const toggleCheckbox = toggleLabel.createEl("input", { attr: { type: "checkbox" } });
        toggleCheckbox.checked = this.currentFilters.showCompleted;
        toggleLabel.appendText(" 显示已完成");
        toggleCheckbox.onchange = () => {
            this.currentFilters.showCompleted = toggleCheckbox.checked;
            this.render();
        };
        // Today / Week / Month mode toggle
        const modeToggle = toolbar.createDiv("myday-mode-toggle");
        const weekBtn = modeToggle.createEl("button", {
            text: lrpText("Week"),
            cls: `myday-mode-btn${this.viewMode === "week" ? " myday-mode-btn-active" : ""}`,
        });
        weekBtn.onclick = () => {
            this.viewMode = "week";
            this.weekAnchor = new Date();
            this.weekRecenter = true;
            this.savedScrollTop = 0;
            this.savedScrollLeft = null;
            this.render();
        };
        const monthBtn = modeToggle.createEl("button", {
            text: lrpText("Month"),
            cls: `myday-mode-btn${this.viewMode === "month" ? " myday-mode-btn-active" : ""}`,
        });
        monthBtn.onclick = () => {
            if (this.viewMode !== "month") {
                this.viewMode = "month";
                this.monthAnchor = new Date();
                this.monthSelection = getTodayDate$1();
                this.savedScrollTop = null;
                this.savedScrollLeft = null;
                this.render();
            }
        };
        const flowBtn = modeToggle.createEl("button", {
            text:"清单流",cls:"myday-mode-btn" + (this.viewMode==="flow" ? " myday-mode-btn-active" : ""),
        });
        flowBtn.onclick = () => {
            if (this.viewMode==="flow") return;
            this.viewMode = "flow";
            this.weekAnchor = new Date();
            this.flowMonth = new Date();
            this.flowJump = getTodayDate$1();
            this.savedScrollTop = this.savedScrollLeft = null;
            this.render();
        };
        if (this.viewMode !== "month") {
            const weekNav = toolbar.createDiv("myday-week-nav");
            const prevBtn = weekNav.createEl("button", { cls: "myday-week-nav-btn", title: lrpText("Previous week") });
            obsidian.setIcon(prevBtn, "chevron-left");
            prevBtn.onclick = () => {
                this.weekAnchor.setDate(this.weekAnchor.getDate() - 7);
                if (this.viewMode==="flow") {
                    this.flowMonth = new Date(this.weekAnchor);
                    this.flowJump = toDateStr(getWeekDates(this.weekAnchor)[0]);
                }
                this.savedScrollTop = null;
                this.savedScrollLeft = null;
                this.render();
            };
            const todayNavBtn = weekNav.createEl("button", { cls: "myday-week-nav-today", text: "回到本周", attr:{title:`回到今天所在周：${formatLrpWeek(new Date())}`,'aria-label':'回到本周'} });
            todayNavBtn.onclick = () => {
                this.weekAnchor = new Date();
                if (this.viewMode==="flow") {
                    this.flowMonth = new Date();
                    this.flowJump = getTodayDate$1();
                }
                this.savedScrollTop = null;
                this.savedScrollLeft = null;
                this.render();
            };
            const nextBtn = weekNav.createEl("button", { cls: "myday-week-nav-btn", title: lrpText("Next week") });
            obsidian.setIcon(nextBtn, "chevron-right");
            nextBtn.onclick = () => {
                this.weekAnchor.setDate(this.weekAnchor.getDate() + 7);
                if (this.viewMode==="flow") {
                    this.flowMonth = new Date(this.weekAnchor);
                    this.flowJump = toDateStr(getWeekDates(this.weekAnchor)[0]);
                }
                this.savedScrollTop = null;
                this.savedScrollLeft = null;
                this.render();
            };
        }
        // Month navigation (only in month mode)
        if (this.viewMode === "month") {
            const monthNav = toolbar.createDiv("myday-week-nav");
            const prevBtn = monthNav.createEl("button", { cls: "myday-week-nav-btn", title: lrpText("Previous month") });
            obsidian.setIcon(prevBtn, "chevron-left");
            prevBtn.onclick = () => {
                this.monthAnchor = new Date(this.monthAnchor.getFullYear(), this.monthAnchor.getMonth() - 1, 1);
                this.monthSelection = toDateStr(this.monthAnchor);
                this.savedScrollTop = null;
                this.savedScrollLeft = null;
                this.render();
            };
            const y = this.monthAnchor.getFullYear();
            const m = this.monthAnchor.getMonth();
            const isCurrentMonth = y === new Date().getFullYear() && m === new Date().getMonth();
            const monthNavLabel = `${MONTH_NAMES[m]} ${y}`;
            const thisMonthBtn = monthNav.createEl("button", {
                cls: `myday-week-nav-today${isCurrentMonth ? " myday-week-nav-today-active" : ""}`,
                text: monthNavLabel,
                title: lrpText("Go to today's month"),
            });
            thisMonthBtn.onclick = () => {
                this.monthAnchor = new Date();
                this.monthSelection = getTodayDate$1();
                this.savedScrollTop = null;
                this.savedScrollLeft = null;
                this.render();
            };
            const nextBtn = monthNav.createEl("button", { cls: "myday-week-nav-btn", title: lrpText("Next month") });
            obsidian.setIcon(nextBtn, "chevron-right");
            nextBtn.onclick = () => {
                this.monthAnchor = new Date(this.monthAnchor.getFullYear(), this.monthAnchor.getMonth() + 1, 1);
                this.monthSelection = toDateStr(this.monthAnchor);
                this.savedScrollTop = null;
                this.savedScrollLeft = null;
                this.render();
            };
        }
    }
    // ===========================================================================
    // WEEK content (continuous multi-week horizontal strip with native inertia)
    // ===========================================================================
    shiftDisplayedWeek(direction) {
        if (this.viewMode === "week") {
            const scroll = this.containerEl?.querySelector(".myday-week-scroll");
            const cols = scroll?.querySelector(".myday-week-columns")?.children;
            if (scroll && cols && cols.length > 1) {
                const step = cols[1].offsetLeft - cols[0].offsetLeft;
                if (step > 0) {
                    scroll.scrollBy({ left: direction * 7 * step, behavior: "smooth" });
                    return;
                }
            }
        }
        this.weekAnchor = lrpShiftDate(this.weekAnchor, direction * 7);
        this.weekRecenter = true;
        if (this.viewMode === "flow") {
            this.flowMonth = new Date(this.weekAnchor);
            this.flowJump = toDateStr(getWeekDates(this.weekAnchor)[0]);
        }
        this.savedScrollTop = 0;
        this.savedScrollLeft = null;
        this.render();
    }
    updateViewedWeekBadge(date) {
        const badge = this.containerEl?.querySelector(".lrp-viewed-week");
        if (!badge) return;
        const viewed = getLrpWeekInfo(date);
        const current = getLrpWeekInfo(new Date());
        if (!viewed) return;
        badge.textContent = viewed.year === current.year
            ? `查看第${viewed.week}周` : `查看 ${formatLrpWeek(date)}`;
        badge.setAttribute("title", `正在查看 ${formatLrpWeek(date)}`);
    }
    renderWeekContent(wrapper, thisRender) {
        const shouldRecenter = this.weekRecenter || !this.weekRangeAnchor;
        if (shouldRecenter) this.weekRangeAnchor = getWeekDates(this.weekAnchor)[0];
        const bufferWeeks = 2;
        const totalDays = (bufferWeeks * 2 + 1) * 7;
        const startMonday = lrpShiftDate(this.weekRangeAnchor, -bufferWeeks * 7);
        const dates = Array.from({ length: totalDays }, (_, idx) => lrpShiftDate(startMonday, idx));
        const taskMap = this.getDateRangeTaskMap(dates);
        const dispatchByDate = indexLrpCalendarDispatchEntries(this, dates.map(toDateStr));
        const todayStr = getTodayDate$1();
        const scroll = wrapper.createDiv({
            cls:"myday-week-scroll lrp-week-strip-scroll",
            attr:{tabindex:"0",role:"region"},
        });
        scroll.addEventListener("wheel", event => {
            if (!event.shiftKey || event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
            event.preventDefault();
            const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroll.clientWidth : 1;
            scroll.scrollLeft += event.deltaY * unit;
        }, { passive: false });
        const columnsContainer = scroll.createDiv("myday-week-columns lrp-week-strip-columns");
        for (let i = 0; i < dates.length; i++) {
            const date = dates[i];
            const dateStr = toDateStr(date);
            const isToday = dateStr === todayStr;
            const isMonday = date.getDay() === 1;
            const rawTasks = taskMap.get(dateStr) || [];
            const filtered = this.applyFilters(rawTasks);
            const column = columnsContainer.createEl("section", {
                cls: `myday-week-col${isToday ? " myday-week-col-today" : ""}${isMonday && i > 0 ? " is-week-start" : ""}`,
                attr: {"data-date": dateStr},
            });
            this.attachLrpCalendarDropTarget(column, dateStr);
            // Column header
            const colHeader = column.createDiv("myday-week-col-header");
            colHeader.createDiv({
                text: DAY_NAMES_SHORT[date.getDay()],
                cls: "myday-week-col-day",
            });
            colHeader.createDiv({
                text: `${date.getMonth() + 1}-${date.getDate()}`,
                cls: `myday-week-col-num${isToday ? " myday-week-col-num-today" : ""}`,
            });
            const summary=this.getDayCompletionSummary(rawTasks);
            colHeader.createDiv({
                text: summary.total ? summary.text : "",
                cls: "myday-week-col-count",
                attr: {'aria-label':`${dateStr}，${summary.total}项任务，已完成${summary.completed}个`,title:`当前项目及筛选范围：已完成 ${summary.completed} / 共 ${summary.total} 项`},
            });
            // Column body (task cards)
            const colBody = column.createDiv("myday-week-col-body");
            const doneSink = colBody.createDiv("lrp-completed-sink");
            renderLrpCalendarDispatch(this,colBody,dateStr,colHeader,null,false,doneSink,dispatchByDate.get(dateStr));
            for (const item of sortTasks(filtered)) {
                const isDone = getLrpTaskState(this.plugin, item.task).done;
                this.renderWeekCard(isDone ? doneSink : colBody, item);
            }
            colBody.appendChild(doneSink);
            doneSink.hidden = doneSink.children.length === 0;
        }
        const anchorIndex = bufferWeeks * 7;
        this.weekRecenter = false;
        const targetSavedLeft = this.savedScrollLeft;
        const targetSavedTop = this.savedScrollTop;
        this.savedScrollTop = null;
        this.savedScrollLeft = null;
        const cols = columnsContainer.children;
        const getStep = () => (cols[dates.length - 1].offsetLeft - cols[0].offsetLeft) / (dates.length - 1);
        let lastLeft;
        const visibleDateAt = (left, step) => dates[Math.min(dates.length - 1, Math.floor(left / step + .005) + 3)];
        const alignStrip = () => {
            const step = getStep();
            if (!step) return;
            scroll.scrollLeft = shouldRecenter ? anchorIndex * step : (targetSavedLeft ?? anchorIndex * step);
            if (targetSavedTop !== null) scroll.scrollTop = targetSavedTop;
            lastLeft = scroll.scrollLeft;
            this.updateViewedWeekBadge(shouldRecenter ? this.weekRangeAnchor : visibleDateAt(lastLeft, step));
        };
        alignStrip();
        const retryAlignment = (remaining) => {
            if (lastLeft !== undefined || !remaining) return;
            scroll.ownerDocument.defaultView?.requestAnimationFrame?.(() => {
                if (this.renderVersion !== thisRender || !scroll.isConnected) return;
                alignStrip();
                retryAlignment(remaining - 1);
            });
        };
        retryAlignment(12);
        scroll.onscroll = () => {
            const left = Math.max(0, scroll.scrollLeft);
            if (lastLeft === undefined || lastLeft === left) return;
            lastLeft = left;
            const step = getStep();
            if (!step) return;
            const visibleDate = visibleDateAt(left, step);
            this.weekAnchor = visibleDate;
            this.updateViewedWeekBadge(visibleDate);
            clearTimeout(this.weekStripTimer);
            this.weekStripTimer = setTimeout(() => {
                if (!scroll.isConnected || this.lrpDraggingEntry || this.flowDragged || this.weekEditingInput) return;
                const doc = scroll.ownerDocument;
                const active = doc.activeElement;
                if ((active !== scroll && scroll.contains(active)) || doc.querySelector(".lrp-task-preview, .lrp-dispatch-popover")) return;
                const right = scroll.scrollWidth - scroll.clientWidth - left;
                if (Math.min(left, right) > step * 3) return;
                const nextRange = getWeekDates(visibleDate)[0];
                const shiftDays = Math.round((nextRange - this.weekRangeAnchor) / 86400000);
                this.weekRangeAnchor = nextRange;
                this.savedScrollTop = scroll.scrollTop;
                this.savedScrollLeft = left - shiftDays * step;
                this.render();
                if (active === scroll) this.containerEl.querySelector(".myday-week-scroll")?.focus({preventScroll:true});
            }, 180);
        };
    }
    renderWeekCard(container, item, openInline, showMeta = false) {
        const { task, projectName, projectId } = item;
        const taskState = getLrpTaskState(this.plugin,task);
        const card = container.createDiv(`myday-week-card${taskState.done ? " myday-week-card-completed" : ""}${showMeta ? " is-wide-card" : ""}`);
        card.style.setProperty("--lrp-project-color", getProjectCalendarColor(this.plugin.settings.projects || [], projectId));
        card.setAttribute("title", projectName);
        card.setAttribute("draggable", "true");
        card.ondragstart = (event) => this.startLrpCalendarDrag(event, item, card);
        card.ondragend = () => this.endLrpCalendarDrag(card);
        // Top row: checkbox + title
        if(task._lrpSubId || task.parentId)card.classList.add("lrp-calendar-subtask");
        const cardTop = card.createDiv("myday-week-card-top");
        const checkCell = cardTop.createDiv("lrp-task-first-line-check");
        const checkbox = checkCell.createEl("input", {cls:"lrp-task-check",attr:{type:"checkbox"}});
        checkbox.checked = taskState.done;
        checkbox.onclick = (evt) => evt.stopPropagation();
        checkbox.onchange = async () => {
            const isDone = checkbox.checked;
            await updateLrpCalendarTask(this.taskStore,task, {
                completed: isDone,
                status: isDone ? "Completed" : "Not Started",
            });
        };
        checkbox.setAttribute("aria-label","完成 " + task.title);
        const titleSpan = renderLrpCalendarLabel(this,cardTop,item,
            `myday-week-card-title${taskState.done ? " myday-task-completed" : ""}`);
        if (isUrgentPriority(task.priority)) cardTop.createSpan({text:"!",cls:"lrp-calendar-priority",attr:{
            title:task.priority==="Critical" ? "最高优先级" : "高优先级","aria-label":"高优先级"}});
        if (showMeta) {
            const meta = cardTop.createDiv("lrp-card-meta-tags");
            if (projectName) meta.createSpan({text: projectName, cls:"lrp-card-project-pill"});
            meta.createSpan({text: taskState.label, cls:"lrp-card-status-pill is-status-" + String(taskState.status || "").toLowerCase().replace(/\s+/g,"-")});
        }

        const openDetail = () => openInline ? openInline(card) : this.plugin.openTaskDetail(task,{anchor:card});
        card.onclick = openDetail;
        titleSpan.setAttribute("role","button");
        titleSpan.setAttribute("tabindex","0");
        titleSpan.onkeydown = event => {
            if (!["Enter"," "].includes(event.key)) return;
            event.preventDefault();
            openDetail();
        };
        // Context menu
        card.oncontextmenu = (evt) => {
            evt.preventDefault();
            this.showRowMenu(item, evt);
        };
        return card;
    }
    // ---------------------------------------------------------------------------
    // Drag to reschedule — dropping a card on a day makes that date its due date
    // ---------------------------------------------------------------------------
    startLrpCalendarDrag(event, item, card) {
        this.lrpDraggingEntry = item;
        card?.classList?.add?.("myday-card-dragging");
        if (event?.dataTransfer) {
            event.dataTransfer.effectAllowed = "move";
            try { event.dataTransfer.setData("text/plain", item?.task?.title || ""); } catch {}
        }
    }
    endLrpCalendarDrag(card) {
        this.lrpDraggingEntry = null;
        card?.classList?.remove?.("myday-card-dragging");
        this.containerEl?.querySelectorAll?.(".myday-drop-target")?.forEach?.((el) => el.classList.remove("myday-drop-target"));
    }
    attachLrpCalendarDropTarget(element, dateStr) {
        element.ondragover = (event) => {
            if (!this.lrpDraggingEntry) return;
            event.preventDefault();
            if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
            element.classList?.add?.("myday-drop-target");
        };
        element.ondragleave = (event) => {
            if (element.contains?.(event.relatedTarget)) return;
            element.classList?.remove?.("myday-drop-target");
        };
        element.ondrop = async (event) => {
            event.preventDefault();
            element.classList?.remove?.("myday-drop-target");
            const entry = this.lrpDraggingEntry;
            this.lrpDraggingEntry = null;
            if (!entry) return;
            await this.moveLrpCalendarEntry(entry, dateStr);
        };
    }
    async moveLrpCalendarEntry(entry, dateStr) {
        const task = entry?.task;
        if (!task || !dateStr) return false;
        const current = task._lrpRealDueDate || task.dueDate || null;
        if (current === dateStr) return false;
        try {
            await updateLrpCalendarTask(this.taskStore, task, { dueDate: dateStr });
            new obsidian.Notice(`已把“${task.title}”的截止日期改为 ${dateStr}`);
            return true;
        } catch (error) {
            new obsidian.Notice("移动任务失败，请重试。");
            console.error(error);
            return false;
        }
    }
    // ===========================================================================
    // MONTH content (calendar grid)
    // ===========================================================================
    renderMonthContent(wrapper, thisRender) {
        renderLrpMonthStarMap(this,wrapper,thisRender);
    }
    // ===========================================================================
    // Task picker panel
    // ===========================================================================
    getAllPickerTasks() {
        const settings = this.plugin.settings;
        const projects = getVisibleLrpProjects(settings);
        const today = getTodayDate$1();
        const result = [];
        for (const project of projects) {
            const allTasks = this.taskStore.getAllForProject(project.id) || [];
            // Show incomplete tasks that are NOT already due today
            const eligible = allTasks.filter((t) => getLrpTaskState(this.plugin,t,allTasks).actionable && t.dueDate !== today);
            if (eligible.length > 0) {
                result.push({ projectName: project.name, projectId: project.id, tasks: eligible });
            }
        }
        return result;
    }
    renderPickerPanel(body) {
        const panel = body.createDiv("myday-picker");
        // Panel header
        const panelHeader = panel.createDiv("myday-picker-header");
        panelHeader.createDiv({ text: lrpText("Schedule Tasks"), cls: "myday-picker-title" });
        const closeBtn = panelHeader.createEl("button", { cls: "myday-picker-close", title: lrpText("Close") });
        obsidian.setIcon(closeBtn, "x");
        closeBtn.onclick = () => {
            this.pickerOpen = false;
            this.pickerSearch = "";
            this.render();
        };
        // Search
        const searchInput = panel.createEl("input", {
            type: "text",
            placeholder: lrpText("Search tasks..."),
            cls: "myday-picker-search",
        });
        searchInput.value = this.pickerSearch;
        searchInput.oninput = () => {
            this.pickerSearch = searchInput.value;
            this.renderPickerList(panel);
        };
        // Auto-focus search when picker opens
        requestAnimationFrame(() => searchInput.focus());
        // Task list container
        this.renderPickerList(panel);
    }
    renderPickerList(panel) {
        // Remove old list if re-rendering (from search)
        const existing = panel.querySelector(".myday-picker-list");
        if (existing)
            existing.remove();
        const list = panel.createDiv("myday-picker-list");
        const groups = this.getAllPickerTasks();
        const query = this.pickerSearch.toLowerCase();
        let totalShown = 0;
        for (const group of groups) {
            const matchingTasks = query
                ? group.tasks.filter((t) => t.title.toLowerCase().includes(query))
                : group.tasks;
            if (matchingTasks.length === 0)
                continue;
            // Project group header
            list.createDiv({ text: group.projectName, cls: "myday-picker-group" });
            for (const task of matchingTasks) {
                totalShown++;
                const row = list.createDiv("myday-picker-row");
                // Task info
                const info = row.createDiv("myday-picker-row-info");
                info.createDiv({ text: task.title, cls: "myday-picker-row-title" });
                const meta = info.createDiv("myday-picker-row-meta");
                if (task.priority) {
                    this.createPriorityPill(meta, task.priority);
                }
                if (task.dueDate) {
                    meta.createSpan({ text: this.formatDate(task.dueDate), cls: "myday-picker-row-date" });
                }
                else {
                    meta.createSpan({ text: lrpText("No due date"), cls: "myday-picker-row-date myday-picker-row-nodate" });
                }
                // Add button
                const addBtn = row.createEl("button", {
                    cls: "myday-picker-add-btn",
                    title: lrpText("Set due date to today"),
                });
                const btnIcon = addBtn.createSpan();
                obsidian.setIcon(btnIcon, "plus");
                addBtn.createSpan({ text: lrpText("Add") });
                addBtn.onclick = async () => {
                    await updateLrpCalendarTask(this.taskStore,task, { dueDate: getTodayDate$1() }, { skipParentRollUp: true });
                };
            }
        }
        if (totalShown === 0) {
            const empty = list.createDiv("myday-picker-empty");
            if (query) {
                empty.textContent = lrpText("No tasks matching your search.");
            }
            else {
                empty.textContent = lrpText("All tasks are either completed or already due today.");
            }
        }
    }
    // ===========================================================================
    // Shared helpers
    // ===========================================================================
    restoreScroll(el, thisRender) {
        if (this.savedScrollTop !== null || this.savedScrollLeft !== null) {
            const top = this.savedScrollTop;
            const left = this.savedScrollLeft;
            requestAnimationFrame(() => {
                if (this.renderVersion !== thisRender)
                    return;
                if (top !== null)
                    el.scrollTop = top;
                if (left !== null)
                    el.scrollLeft = left;
                this.savedScrollTop = null;
                this.savedScrollLeft = null;
            });
        }
    }
    // ---------------------------------------------------------------------------
    // Today-mode table
    // ---------------------------------------------------------------------------
    renderTable(content, items) {
        const table = content.createEl("table", { cls: "myday-table" });
        const thead = table.createEl("thead");
        const headerRow = thead.createEl("tr");
        ["", "Task", "Project", "Status", "Priority", "Due"].forEach((label) => {
            headerRow.createEl("th", { text: label });
        });
        const tbody = table.createEl("tbody");
        const sorted = sortTasks(items);
        for (const item of sorted) {
            this.renderRow(tbody, item);
        }
    }
    renderRow(tbody, item) {
        const { task, projectName } = item;
        const row = tbody.createEl("tr", { cls: "myday-row" });
        if (getLrpTaskState(this.plugin,task).done)
            row.classList.add("myday-row-completed");
        // Checkbox
        const checkCell = row.createEl("td", { cls: "myday-check-cell" });
        const checkbox = checkCell.createEl("input", { attr: { type: "checkbox" } });
        checkbox.checked = getLrpTaskState(this.plugin,task).done;
        checkbox.onchange = async () => {
            const isDone = checkbox.checked;
            await updateLrpCalendarTask(this.taskStore,task, {
                completed: isDone,
                status: isDone ? "Completed" : "Not Started",
            });
        };
        // Title
        const titleCell = row.createEl("td", { cls: "myday-title-cell" });
        const titleSpan = titleCell.createSpan({ text: task.title, cls: "myday-task-title" });
        if (getLrpTaskState(this.plugin,task).done)
            titleSpan.classList.add("myday-task-completed");
        titleSpan.onclick = () => this.plugin.openTaskDetail(task);
        // Project
        row.createEl("td", { text: projectName, cls: "myday-project-cell" });
        // Status pill
        const statusCell = row.createEl("td");
        renderLrpTaskStatus(statusCell,this.plugin,task);
        // Priority pill
        const priorityCell = row.createEl("td");
        this.createPriorityPill(priorityCell, task.priority || "Medium");
        // Due date
        row.createEl("td", { text: this.formatDate(task.dueDate), cls: "myday-date-cell" });
        // Right-click context menu
        row.oncontextmenu = (evt) => {
            evt.preventDefault();
            this.showRowMenu(item, evt);
        };
    }
    // ---------------------------------------------------------------------------
    // Pills
    // ---------------------------------------------------------------------------
    createStatusPill(container, status) {
        const settings = this.plugin.settings;
        const statusDef = settings.availableStatuses?.find((s) => s.name === status);
        const color = statusDef?.color || "var(--text-muted)";
        const pill = container.createSpan({ text: lrpText(status), cls: "planner-status-pill" });
        pill.style.setProperty("--status-color", color);
    }
    createPriorityPill(container, priority) {
        if (!isUrgentPriority(priority)) return;
        const badge = container.createSpan({text: lrpText("‼️"), cls: "lrp-urgent-marker"});
        badge.setAttribute("title", priority === "Critical" ? "最高优先级" : "高优先级");
        badge.setAttribute("aria-label", priority === "Critical" ? "最高优先级" : "高优先级");
    }
    // ---------------------------------------------------------------------------
    // Context menu
    // ---------------------------------------------------------------------------
    showRowMenu(item, evt) {
        const menu = new obsidian.Menu();
        const { task, projectId, projectName } = item;
        menu.addItem((i) => i
            .setTitle(lrpText("Open details"))
            .setIcon("pencil")
            .onClick(() => this.plugin.openTaskDetail(task)));
        menu.addItem((i) => i
            .setTitle(lrpText(task.completed ? "Mark incomplete" : "Mark complete"))
            .setIcon(task.completed ? "circle" : "check-circle")
            .onClick(async () => {
            const isDone = !task.completed;
            await updateLrpCalendarTask(this.taskStore,task, {
                completed: isDone,
                status: isDone ? "Completed" : "Not Started",
            });
        }));
        menu.addItem((i) => i
            .setTitle(lrpText("Remove from My Day"))
            .setIcon("calendar-minus")
            .onClick(async () => {
            await updateLrpCalendarTask(this.taskStore,task, { dueDate: "",startDate:"" });
        }));
        menu.addSeparator();
        // Move to project (one item per target project, only shown when >1 project exists)
        const otherProjects = task._lrpSubId ? [] : (this.plugin.settings.projects || []).filter((p) => p.id !== projectId);
        if (otherProjects.length > 0) {
            for (const proj of otherProjects) {
                menu.addItem((i) => i
                    .setTitle(`Move to: ${proj.name}`)
                    .setIcon("folder-input")
                    .onClick(async () => {
                    await this.taskStore.moveTaskToProject(task.id, proj.id);
                }));
            }
        }
        else {
            menu.addItem((i) => i
                .setTitle(`Project: ${projectName}`)
                .setIcon("folder")
                .setDisabled(true));
        }
        menu.showAtMouseEvent(evt);
    }
}

// Helper to get today's date in YYYY-MM-DD format
function getTodayDate() {
    const now = new Date();
    return now.toISOString().slice(0, 10);
}
// Helper to parse YYYY-MM-DD date string without timezone issues
function parseDate(dateStr) {
    const parts = dateStr.split("-").map(Number);
    if (parts.length !== 3 || parts.some(isNaN))
        return new Date(NaN);
    const [y, m, d] = parts;
    return new Date(y, m - 1, d);
}
// Helper to format a Date to YYYY-MM-DD
function toISODate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}
// Helper to add days to a date string, returning a new YYYY-MM-DD string
function addDays(dateStr, days) {
    const date = parseDate(dateStr);
    date.setDate(date.getDate() + days);
    return toISODate(date);
}
class TaskStore {
    constructor(plugin) {
        this.plugin = plugin;
        this.tasksByProject = {};
        this.tasks = [];
        this.taskIndex = new Map();
        this.listeners = new Set();
        this.loaded = false;
        this.plugin = plugin;
    }
    // Resolve through the selected project, never a pointer left over from the previous view.
    get tasks() {
        return this.tasksByProject[this.activeProjectId] ||= [];
    }
    set tasks(tasks) {
        this.tasksByProject[this.activeProjectId] = tasks;
    }
    // ---------------------------------------------------------------------------
    // VAULT FILE HELPERS — per-project .planner-tasks.json
    // ---------------------------------------------------------------------------
    /**
     * Returns the vault-relative path for a project's task file.
     * e.g. "long-range-planner/My Project/.planner-tasks.json"
     */
    getProjectFilePath(projectId) {
        const project = this.plugin.settings.projects.find(p => p.id === projectId);
        if (!project)
            return null;
        const basePath = (this.plugin.settings.projectsBasePath || "long-range-planner").trim();
        const projectFolder = project.storageKey ?? project.name;
        return obsidian.normalizePath(`${basePath}/${projectFolder}/.planner-tasks.json`);
    }
    /** Read a project's tasks from its vault file. Returns null if file doesn't exist yet. */
    async readProjectFile(projectId) {
        const filePath = this.getProjectFilePath(projectId);
        if (!filePath)
            return null;
        try {
            const adapter = this.plugin.app.vault.adapter;
            if (!(await adapter.exists(filePath)))
                return null;
            const raw = await adapter.read(filePath);
            const data = JSON.parse(raw);
            if (!Array.isArray(data.tasks) || data.projectId && data.projectId !== projectId)
                throw new Error('任务文件格式或项目归属不匹配');
            (this.plugin.lrpRootPlugin?.taskStore || this).lrpUnreadableProjects?.delete(projectId);
            return data.tasks;
        }
        catch (error) {
            const root = this.plugin.lrpRootPlugin?.taskStore || this;
            (root.lrpUnreadableProjects ||= new Set()).add(projectId);
            throw new Error(`无法读取项目任务，已保留原数据：${error.message}`);
        }
    }
    /** Write a project's tasks to its vault file, creating the folder if needed. */
    async writeProjectFile(projectId, tasks) {
        const root = this.plugin.lrpRootPlugin?.taskStore || this;
        if (root.lrpUnreadableProjects?.has(projectId))throw new Error('任务文件读取失败，已阻止覆盖；请先重新加载项目。');
        const revisions = root.lrpProjectRevisions ||= {};
        revisions[projectId] = (revisions[projectId] || 0) + 1;
        const filePath = this.getProjectFilePath(projectId);
        if (!filePath)
            return;
        const adapter = this.plugin.app.vault.adapter;
        const folder = obsidian.normalizePath(filePath.substring(0, filePath.lastIndexOf("/")));
        const writing=root.lrpWritingProjects ||= {};
        writing[projectId]=(writing[projectId] || 0)+1;
        try {
        if (folder && !(await adapter.exists(folder))) {
            await adapter.mkdir(folder);
        }
        const data = { version: 1, projectId, tasks };
        await adapter.write(filePath, JSON.stringify(data, null, 2));
        (this.plugin.lrpRootPlugin || this.plugin).lrpAppleSync?.schedule();
        (this.plugin.lrpRootPlugin || this.plugin).lrpJianguoyunSync?.schedule();
        } finally {writing[projectId]--;}
    }
    /**
     * Copy all tasks from sourceProjectId to targetProjectId, assigning fresh IDs
     * to every task, subtask, and dependency reference. bucketIdMap remaps old
     * bucket IDs to the new IDs used by the copied project.
     */
    async copyProjectTasks(sourceProjectId, targetProjectId, bucketIdMap) {
        const sourceTasks = (await this.readProjectFile(sourceProjectId)) ?? [];
        // Build a task ID remap: old task ID → new task ID
        const taskIdMap = new Map();
        for (const task of sourceTasks) {
            taskIdMap.set(task.id, crypto.randomUUID());
        }
        const copiedTasks = sourceTasks.map((task) => ({
            ...task,
            id: taskIdMap.get(task.id),
            parentId: task.parentId ? (taskIdMap.get(task.parentId) ?? null) : task.parentId,
            bucketId: task.bucketId ? (bucketIdMap.get(task.bucketId) ?? undefined) : task.bucketId,
            dependencies: task.dependencies?.map((dep) => ({
                ...dep,
                predecessorId: taskIdMap.get(dep.predecessorId) ?? dep.predecessorId,
            })),
            subtasks: task.subtasks?.map((st) => ({
                ...st,
                id: crypto.randomUUID(),
            })),
        }));
        await this.writeProjectFile(targetProjectId, copiedTasks);
    }
    get activeProjectId() {
        return this.plugin.settings.activeProjectId;
    }
    // ---------------------------------------------------------------------------
    // LOADING WITH FULL MIGRATION + NON-DESTRUCTIVE LOGIC
    // ---------------------------------------------------------------------------
    async load() {
        if(this.lrpLoadPromise)return this.lrpLoadPromise;
        const pending=this.loadProjectSnapshot();
        this.lrpLoadPromise=pending;
        try{return await pending;}
        finally{if(this.lrpLoadPromise===pending)this.lrpLoadPromise=null;}
    }
    async loadProjectSnapshot() {
        const projects=[...(this.plugin.settings.projects || [])];
        let revisions={...(this.lrpProjectRevisions || {})};
        const writingAtStart=new Set(Object.keys(this.lrpWritingProjects || {}).filter(id=>this.lrpWritingProjects[id]>0));
        const raw = ((await this.plugin.loadData()) || {});
        // -----------------------------------------------------------------------
        // MIGRATION: move legacy tasksByProject / tasks from data.json to vault files
        // -----------------------------------------------------------------------
        const legacyByProject = raw.tasksByProject;
        const legacyTasks = raw.tasks;
        let migrated = false;
        if (legacyByProject && Object.keys(legacyByProject).length > 0) {
            for (const [pid, tasks] of Object.entries(legacyByProject)) {
                // Only write vault file if one doesn't already exist
                if (!(await this.readProjectFile(pid))) {
                    await this.writeProjectFile(pid, Array.isArray(tasks) ? tasks : []);
                }
            }
            delete raw.tasksByProject;
            migrated = true;
        }
        if (Array.isArray(legacyTasks) && legacyTasks.length > 0) {
            if (!(await this.readProjectFile(this.activeProjectId))) {
                await this.writeProjectFile(this.activeProjectId, legacyTasks);
            }
            delete raw.tasks;
            migrated = true;
        }
        if (migrated) {
            // Persist cleaned data.json (settings only, no task data)
            await this.plugin.saveData(raw);
            revisions={...(this.lrpProjectRevisions || {})};
        }
        // -----------------------------------------------------------------------
        // Load all projects from their vault files
        // -----------------------------------------------------------------------
        // Build off to the side: subscribers/scoped views must never see a partially loaded map.
        const snapshot = {};
        for (const project of projects) {
            const tasks = await this.readProjectFile(project.id) ?? [];
            applyLrpProgress(tasks);
            snapshot[project.id] = tasks;
        }
        const currentProjects=new Set((this.plugin.settings.projects || []).map(project=>project.id));
        for(const id of Object.keys(this.tasksByProject))if(!currentProjects.has(id))delete this.tasksByProject[id];
        for(const [id,tasks] of Object.entries(snapshot)) {
            if(!currentProjects.has(id))continue;
            // A save during the read is newer than this snapshot. Keep the live project.
            if((this.lrpProjectRevisions?.[id] || 0)!==(revisions[id] || 0))continue;
            if(writingAtStart.has(id) || this.lrpWritingProjects?.[id]>0)continue;
            this.tasksByProject[id]=tasks;
        }
        const projectId = this.activeProjectId;
        // Loading/switching projects never creates or replaces real task files.
        if (!this.tasksByProject[projectId])this.tasksByProject[projectId] = [];
        this.tasks = this.tasksByProject[projectId];
        this.rebuildIndex();
        this.loaded = true;
        this.emit();
    }
    /** Rebuild the O(1) lookup index from the current tasks array. */
    rebuildIndex() {
        this.taskIndex.clear();
        for (const t of this.tasks) {
            this.taskIndex.set(t.id, t);
        }
    }
    // ---------------------------------------------------------------------------
    // NON-DESTRUCTIVE SAVE (MERGES INTO EXISTING DATA)
    // ---------------------------------------------------------------------------
    /**
     * Persist current task data to disk AND notify all view subscribers.
     * Use this for simple, single-step operations (addTask, setOrder, etc.).
     */
    async save() {
        await this.saveQuietly();
        this.emit();
    }
    /**
     * Persist current task data to disk WITHOUT notifying views.
     * Used by multi-step operations (updateTask, deleteTask, makeSubtask,
     * promoteSubtask) that need to cascade / roll-up before emitting once
     * at the very end to avoid triggering N full DOM rebuilds per action.
     */
    async saveQuietly() {
        const projectId = this.activeProjectId;
        if (!projectId)
            return;
        // Keep in-memory map in sync
        applyLrpProgress(this.tasks);
        this.tasksByProject[projectId] = this.tasks;
        // Write active project to its vault file (task data is no longer in data.json)
        await this.writeProjectFile(projectId, this.tasks);
    }
    // ---------------------------------------------------------------------------
    // PUBLIC API
    // ---------------------------------------------------------------------------
    getAll() {
        return this.tasks;
    }
    getAllForProject(projectId) {
        return this.tasksByProject[projectId] || [];
    }
    isLoaded() {
        return this.loaded;
    }
    async ensureLoaded() {
        if (!this.loaded) {
            await this.load();
        }
    }
    subscribe(listener) {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }
    emit() {
        for (const l of this.listeners) {
            try {
                l();
            }
            catch (e) {
                console.error("TaskStore subscriber error:", e);
            }
        }
    }
    // Public method to manually trigger view updates (e.g., after settings change)
    refresh() {
        this.emit();
    }
    async addTask(title, overrides) {
        const today = getTodayDate();
        const task = {
            id: crypto.randomUUID(),
            title,
            status: this.plugin.settings.defaultTaskStatus || "Not Started",
            priority: "Medium",
            completed: false,
            parentId: null,
            collapsed: false,
            createdDate: today,
            lastModifiedDate: today,
            startDate: today, // Set start date to today by default
        };
        if (overrides)
            Object.assign(task, overrides);
        this.tasks.push(task);
        this.taskIndex.set(task.id, task);
        this.updateProjectTimestamp();
        await this.save();
        // Sync to markdown if enabled
        if (this.plugin.settings.enableMarkdownSync && this.plugin.settings.autoCreateTaskNotes) {
            try {
                await this.plugin.taskSync.syncTaskToMarkdown(task, this.activeProjectId);
            }
            catch (error) {
                console.error("Failed to sync task to markdown:", error);
            }
        }
        return task;
    }
    /**
     * Create a new task and insert it at a specific index in one atomic
     * operation. Only emits once after the task is in its final position,
     * preventing intermediate renders that flash the task at the wrong spot.
     */
    async addTaskAtIndex(title, index, overrides) {
        const today = getTodayDate();
        const task = {
            id: crypto.randomUUID(),
            title,
            status: this.plugin.settings.defaultTaskStatus || "Not Started",
            priority: "Medium",
            completed: false,
            parentId: null,
            collapsed: false,
            createdDate: today,
            lastModifiedDate: today,
            startDate: today,
        };
        if (overrides)
            Object.assign(task, overrides);
        // Insert directly at the requested position
        const clampedIndex = Math.max(0, Math.min(index, this.tasks.length));
        this.tasks.splice(clampedIndex, 0, task);
        this.taskIndex.set(task.id, task);
        this.updateProjectTimestamp();
        await this.save(); // save + emit once
        // Sync to markdown if enabled
        if (this.plugin.settings.enableMarkdownSync && this.plugin.settings.autoCreateTaskNotes) {
            try {
                await this.plugin.taskSync.syncTaskToMarkdown(task, this.activeProjectId);
            }
            catch (error) {
                console.error("Failed to sync task to markdown:", error);
            }
        }
        return task;
    }
    async addTaskFromObject(task) {
        // Check if task already exists
        const existing = this.tasks.find(t => t.id === task.id);
        if (existing) {
            // Merge incoming task into existing — only overwrite properties that are
            // explicitly present on the incoming task object.  This prevents stale
            // markdown sync-back from wiping in-memory fields (e.g. bucketId) that
            // were never written to the markdown file.
            for (const key of Object.keys(task)) {
                if (task[key] !== undefined) {
                    // Safe dynamic assignment — both sides share the same key
                    existing[key] = task[key];
                }
            }
        }
        else {
            // Set timestamps if not already set
            if (!task.createdDate)
                task.createdDate = getTodayDate();
            if (!task.lastModifiedDate)
                task.lastModifiedDate = getTodayDate();
            this.tasks.push(task);
            this.taskIndex.set(task.id, task);
        }
        this.updateProjectTimestamp();
        await this.save();
    }
    async addTaskToProject(task, projectId) {
        // Ensure project bucket exists
        if (!this.tasksByProject[projectId]) {
            this.tasksByProject[projectId] = [];
        }
        // Check if task already exists in this project
        const projectTasks = this.tasksByProject[projectId];
        const existing = projectTasks.find(t => t.id === task.id);
        if (existing) {
            // Update instead of adding duplicate
            Object.assign(existing, task);
            existing.lastModifiedDate = getTodayDate();
        }
        else {
            // Set timestamps if not already set
            if (!task.createdDate)
                task.createdDate = getTodayDate();
            if (!task.lastModifiedDate)
                task.lastModifiedDate = getTodayDate();
            projectTasks.push(task);
            this.taskIndex.set(task.id, task);
        }
        // Update the project bucket
        this.tasksByProject[projectId] = projectTasks;
        // Update project timestamp
        const project = this.plugin.settings.projects.find(p => p.id === projectId);
        if (project) {
            project.lastUpdatedDate = new Date().toISOString();
        }
        // Write to vault file
        await this.writeProjectFile(projectId, projectTasks);
        // If this is the active project, refresh the working tasks reference
        if (projectId === this.activeProjectId) {
            this.tasks = this.tasksByProject[projectId];
        }
        this.emit();
    }
    async updateTask(id, partial, options) {
        let task = this.tasks.find((t) => t.id === id);
        let crossProjectId = null;
        // If not in the active project, search all projects (needed by MyDayView
        // which aggregates tasks across every project).
        if (!task) {
            for (const [projId, projTasks] of Object.entries(this.tasksByProject)) {
                task = projTasks.find((t) => t.id === id);
                if (task) {
                    crossProjectId = projId;
                    break;
                }
            }
        }
        if (!task)
            return;
        // Moving between bucket weeks carries default Monday–Sunday dates to the target week.
        if (partial.bucketId !== undefined && partial.bucketId !== task.bucketId) {
            const movedDates = getLrpBucketMoveDefaults(task, task.bucketId, partial.bucketId, this.plugin.settings.projects || []);
            if (movedDates) {
                if (partial.startDate === undefined)
                    partial.startDate = movedDates.startDate;
                if (partial.dueDate === undefined)
                    partial.dueDate = movedDates.dueDate;
            }
        }
        // Track old title for file rename detection
        const oldTitle = task.title;
        const titleChanged = partial.title !== undefined && partial.title !== oldTitle;
        // Bidirectional sync: status takes precedence
        if (partial.status !== undefined) {
            partial.completed = partial.status === "Completed";
        }
        else if (partial.completed !== undefined) {
            partial.status = partial.completed ? "Completed" : task.status || "Not Started";
        }
        if (task.progressMode === 'manual' && partial.manualRemaining === undefined && partial.completed !== undefined) {
            partial.manualRemaining=partial.completed ? 0 : (task.manualRemaining===0 ? 100 : task.manualRemaining ?? 100);
        }
        if (task.progressMode !== 'manual' && partial.completed !== undefined && !partial.subtasks && task.subtasks?.length) {
            partial.subtasks=task.subtasks.map(item=>({...item,completed:partial.completed}));
        }
        if (partial.progressMode === 'manual' || partial.manualRemaining !== undefined) {
            const remaining=partial.manualRemaining ?? task.manualRemaining ?? 100;
            partial.percentComplete=100-remaining;
            partial.completed=remaining===0;
            partial.status=remaining===0 ? 'Completed' : remaining===100 ? 'Not Started' : 'In Progress';
        } else if (partial.completed===false && task.completed && !partial.subtasks) {
            partial.percentComplete=0;
        }
        // Track old dates for dependency scheduling cascade
        const oldStartDate = task.startDate;
        const oldDueDate = task.dueDate;
        // Set last modified timestamp
        partial.lastModifiedDate = getTodayDate();
        const reviewRequests = prepareLrpSubtaskReviews(this,task,partial,crossProjectId ?? this.activeProjectId);
        // Object.assign mutates the task in-place. For cross-project tasks
        // this correctly modifies the reference inside tasksByProject[crossProjectId].
        Object.assign(task, partial);
        applyLrpProgress(crossProjectId ? this.tasksByProject[crossProjectId] : this.tasks);
        this.updateProjectTimestamp();
        // Persist without emitting — cascade/rollup may trigger additional saves.
        // We emit exactly once at the very end to avoid N full DOM rebuilds.
        await this.saveQuietly();
        // For cross-project tasks, saveQuietly() only writes the active project file.
        // Explicitly write the cross-project file too.
        if (crossProjectId) {
            await this.writeProjectFile(crossProjectId, this.tasksByProject[crossProjectId]);
        }
        // Resolve the project ID the task actually belongs to
        const effectiveProjectId = crossProjectId ?? this.activeProjectId;
        // Sync to markdown if enabled
        if (this.plugin.settings.enableMarkdownSync && this.plugin.settings.autoCreateTaskNotes) {
            try {
                // If title changed, delete old file and create new one
                if (titleChanged) {
                    await this.plugin.taskSync.handleTaskRename(task, oldTitle, effectiveProjectId);
                }
                else {
                    await this.plugin.taskSync.syncTaskToMarkdown(task, effectiveProjectId);
                }
            }
            catch (error) {
                console.error("Failed to sync task to markdown:", error);
            }
        }
        // Cascade & roll-up only apply within the active project's task array.
        // Cross-project updates skip these — the task's dependents and parent
        // live in its own project and will cascade when that project is active.
        if (!crossProjectId) {
            // Dependency-driven auto-scheduling: cascade date changes to dependent tasks
            if (this.plugin.settings.enableDependencyScheduling) {
                const datesChanged = (partial.startDate !== undefined && task.startDate !== oldStartDate) ||
                    (partial.dueDate !== undefined && task.dueDate !== oldDueDate);
                if (datesChanged) {
                    await this.cascadeDependencyDates(task.id, new Set());
                }
            }
            // Parent task roll-up: recalculate parent's dates, effort, and % complete
            if (this.plugin.settings.enableParentRollUp && task.parentId && !options?.skipParentRollUp) {
                await this.rollUpParentFields(task.parentId);
            }
        }
        // Single emit after ALL work is done — views render once with final data
        this.emit();
        if(!options?.deferReviewDialog)enqueueLrpSubtaskReviews(this.plugin,reviewRequests);
    }
    // ---------------------------------------------------------------------------
    // Parent Task Roll-Up (MS Project style)
    // ---------------------------------------------------------------------------
    /**
     * Recalculate a parent task's dates, effort, and % complete from its
     * direct children. Cascades upward if the parent itself has a parent.
     *
     * - **Dates**: startDate = earliest child start; dueDate = latest child due
     * - **Effort**: effortCompleted = Σ children completed; effortRemaining = Σ children remaining
     * - **% Complete**: duration-weighted average: Σ(childDuration × child%) / Σ(childDuration)
     *   If no children have durations, uses equal weighting.
     */
    async rollUpParentFields(parentId) {
        const parent = this.tasks.find(t => t.id === parentId);
        if (!parent)
            return;
        const children = this.tasks.filter(t => t.parentId === parentId);
        if (children.length === 0)
            return;
        // --- Date roll-up: earliest start, latest due ---
        let earliestStart;
        let latestDue;
        for (const child of children) {
            if (child.startDate) {
                if (!earliestStart || child.startDate < earliestStart) {
                    earliestStart = child.startDate;
                }
            }
            if (child.dueDate) {
                if (!latestDue || child.dueDate > latestDue) {
                    latestDue = child.dueDate;
                }
            }
        }
        // --- Effort roll-up: sum of children ---
        let totalCompleted = 0;
        let totalRemaining = 0;
        for (const child of children) {
            totalCompleted += child.effortCompleted ?? 0;
            totalRemaining += child.effortRemaining ?? 0;
        }
        // --- Cost roll-up: sum of children's estimated and actual costs ---
        const project = this.plugin.settings.projects?.find(p => p.id === this.activeProjectId);
        let totalCostEstimate = 0;
        let totalCostActual = 0;
        for (const child of children) {
            totalCostEstimate += getTaskEstimatedCost(child, project);
            totalCostActual += getTaskActualCost(child, project);
        }
        const anyCostData = totalCostEstimate > 0 || totalCostActual > 0;
        const rolledPct = calculateLrpProgress(parent, this.tasks);
        // --- Determine if the parent's status should sync with rolled-up % ---
        const totalEffort = totalCompleted + totalRemaining;
        let newStatus;
        let newCompleted;
        if (rolledPct === 100) {
            newStatus = "Completed";
            newCompleted = true;
        }
        else if (rolledPct > 0 && parent.status === "Completed") {
            // Was marked complete but children say otherwise
            newStatus = "In Progress";
            newCompleted = false;
        }
        // --- Apply changes only if something actually changed ---
        const changes = {};
        let changed = false;
        if (earliestStart !== undefined && earliestStart !== parent.startDate) {
            changes.startDate = earliestStart;
            changed = true;
        }
        if (latestDue !== undefined && latestDue !== parent.dueDate) {
            changes.dueDate = latestDue;
            changed = true;
        }
        if (totalEffort > 0) {
            if (totalCompleted !== (parent.effortCompleted ?? 0)) {
                changes.effortCompleted = totalCompleted;
                changed = true;
            }
            if (totalRemaining !== (parent.effortRemaining ?? 0)) {
                changes.effortRemaining = totalRemaining;
                changed = true;
            }
        }
        if (rolledPct !== (parent.percentComplete ?? 0)) {
            changes.percentComplete = rolledPct;
            changed = true;
        }
        // Cost roll-up
        if (anyCostData) {
            if (totalCostEstimate !== (parent.costEstimate ?? 0)) {
                changes.costEstimate = totalCostEstimate;
                changed = true;
            }
            if (totalCostActual !== (parent.costActual ?? 0)) {
                changes.costActual = totalCostActual;
                changed = true;
            }
            // Mark parent as fixed cost type so rolled values display correctly
            if (parent.costType !== "fixed") {
                changes.costType = "fixed";
                changed = true;
            }
        }
        if (newStatus !== undefined && newStatus !== parent.status) {
            changes.status = newStatus;
            changes.completed = newCompleted;
            changed = true;
        }
        if (!changed)
            return;
        changes.lastModifiedDate = getTodayDate();
        Object.assign(parent, changes);
        // Sync parent to markdown if enabled
        if (this.plugin.settings.enableMarkdownSync && this.plugin.settings.autoCreateTaskNotes) {
            try {
                await this.plugin.taskSync.syncTaskToMarkdown(parent, this.activeProjectId);
            }
            catch (error) {
                console.error("Failed to sync rolled-up parent to markdown:", error);
            }
        }
        // Save the updated parent (quiet — caller will emit once at the end)
        this.updateProjectTimestamp();
        await this.saveQuietly();
        // Cascade upward: if this parent also has a parent, roll up again
        if (parent.parentId) {
            await this.rollUpParentFields(parent.parentId);
        }
    }
    // ---------------------------------------------------------------------------
    // Dependency-Driven Auto-Scheduling (MS Project / GanttProject style)
    // ---------------------------------------------------------------------------
    /**
     * Find all tasks that depend on `predecessorId` and shift their dates
     * according to each dependency type. Cascades recursively to downstream
     * dependents. Uses a `visited` Set to prevent infinite loops from
     * circular dependencies.
     */
    async cascadeDependencyDates(predecessorId, visited) {
        if (visited.has(predecessorId))
            return; // Circular dependency guard
        visited.add(predecessorId);
        const predecessor = this.tasks.find(t => t.id === predecessorId);
        if (!predecessor)
            return;
        // Find all tasks that list this task as a predecessor
        const dependents = this.tasks.filter(t => t.dependencies?.some(d => d.predecessorId === predecessorId));
        for (const dependent of dependents) {
            const dep = dependent.dependencies.find(d => d.predecessorId === predecessorId);
            const updates = this.calculateScheduledDates(predecessor, dependent, dep.type);
            if (!updates)
                continue; // No changes needed
            // Check if dates actually changed to avoid unnecessary saves
            const startChanged = updates.startDate !== undefined && updates.startDate !== dependent.startDate;
            const dueChanged = updates.dueDate !== undefined && updates.dueDate !== dependent.dueDate;
            if (!startChanged && !dueChanged)
                continue;
            // Apply the date changes
            const partial = { lastModifiedDate: getTodayDate() };
            if (startChanged)
                partial.startDate = updates.startDate;
            if (dueChanged)
                partial.dueDate = updates.dueDate;
            Object.assign(dependent, partial);
            // Sync to markdown if enabled
            if (this.plugin.settings.enableMarkdownSync && this.plugin.settings.autoCreateTaskNotes) {
                try {
                    await this.plugin.taskSync.syncTaskToMarkdown(dependent, this.activeProjectId);
                }
                catch (error) {
                    console.error("Failed to sync cascaded task to markdown:", error);
                }
            }
            // Recurse: this dependent's dates changed, so cascade to its own dependents
            await this.cascadeDependencyDates(dependent.id, visited);
        }
        // Save once after all cascades from this level (quiet — caller emits)
        this.updateProjectTimestamp();
        await this.saveQuietly();
    }
    /**
     * Calculate what the dependent task's start/due dates should be based on
     * the predecessor's dates, the dependency type, and the dependent task's
     * current duration (preserves task duration when shifting).
     *
     * Returns { startDate, dueDate } partial, or null if no shift is needed
     * (e.g., predecessor has no dates set).
     */
    calculateScheduledDates(predecessor, dependent, depType) {
        // Compute the dependent's current duration in days (to preserve when shifting)
        let durationDays = 0;
        if (dependent.startDate && dependent.dueDate) {
            const s = parseDate(dependent.startDate);
            const e = parseDate(dependent.dueDate);
            durationDays = Math.max(0, Math.round((e.getTime() - s.getTime()) / (86400000)));
        }
        switch (depType) {
            case "FS": {
                // Finish-to-Start: dependent starts the day after predecessor finishes
                if (!predecessor.dueDate)
                    return null;
                const newStart = addDays(predecessor.dueDate, 1);
                // Only shift forward (don't pull tasks earlier than they already are)
                if (dependent.startDate && newStart <= dependent.startDate)
                    return null;
                const newDue = durationDays > 0 ? addDays(newStart, durationDays) : undefined;
                return { startDate: newStart, dueDate: newDue ?? dependent.dueDate };
            }
            case "SS": {
                // Start-to-Start: dependent starts when predecessor starts
                if (!predecessor.startDate)
                    return null;
                const newStart = predecessor.startDate;
                if (dependent.startDate && newStart <= dependent.startDate)
                    return null;
                const newDue = durationDays > 0 ? addDays(newStart, durationDays) : undefined;
                return { startDate: newStart, dueDate: newDue ?? dependent.dueDate };
            }
            case "FF": {
                // Finish-to-Finish: dependent finishes when predecessor finishes
                if (!predecessor.dueDate)
                    return null;
                const newDue = predecessor.dueDate;
                if (dependent.dueDate && newDue <= dependent.dueDate)
                    return null;
                const newStart = durationDays > 0 ? addDays(newDue, -durationDays) : undefined;
                return { startDate: newStart ?? dependent.startDate, dueDate: newDue };
            }
            case "SF": {
                // Start-to-Finish: dependent finishes when predecessor starts
                if (!predecessor.startDate)
                    return null;
                const newDue = predecessor.startDate;
                if (dependent.dueDate && newDue <= dependent.dueDate)
                    return null;
                const newStart = durationDays > 0 ? addDays(newDue, -durationDays) : undefined;
                return { startDate: newStart ?? dependent.startDate, dueDate: newDue };
            }
            default:
                return null;
        }
    }
    /**
     * Move a task to a different project.
     * Clears project-scoped fields (bucketId, parentId, dependencies) since
     * those references are meaningless in the target project.
     */
    async moveTaskToProject(taskId, targetProjectId) {
        if (targetProjectId === this.activeProjectId)
            return;
        // Find which project currently owns this task
        let sourceProjectId = null;
        let task;
        for (const [projId, projTasks] of Object.entries(this.tasksByProject)) {
            const found = projTasks.find(t => t.id === taskId);
            if (found) {
                sourceProjectId = projId;
                task = found;
                break;
            }
        }
        if (!task || !sourceProjectId)
            return;
        const oldParentId = task.parentId;
        // Promote children in the source project to top-level
        const sourceTasks = this.tasksByProject[sourceProjectId] || [];
        for (const child of sourceTasks) {
            if (child.parentId === taskId)
                child.parentId = null;
        }
        // Remove from source
        this.tasksByProject[sourceProjectId] = sourceTasks.filter(t => t.id !== taskId);
        if (sourceProjectId === this.activeProjectId) {
            this.tasks = this.tasksByProject[sourceProjectId];
        }
        this.taskIndex.delete(taskId);
        // Roll up source parent before the task disappears
        if (this.plugin.settings.enableParentRollUp && oldParentId && sourceProjectId === this.activeProjectId) {
            await this.rollUpParentFields(oldParentId);
        }
        // Clear project-scoped fields
        task.bucketId = undefined;
        task.parentId = null;
        task.dependencies = [];
        task.lastModifiedDate = getTodayDate();
        // Add to target
        if (!this.tasksByProject[targetProjectId]) {
            this.tasksByProject[targetProjectId] = [];
        }
        this.tasksByProject[targetProjectId].push(task);
        this.taskIndex.set(taskId, task);
        if (targetProjectId === this.activeProjectId) {
            this.tasks = this.tasksByProject[targetProjectId];
        }
        // Persist both affected project files
        await this.writeProjectFile(sourceProjectId, this.tasksByProject[sourceProjectId]);
        await this.writeProjectFile(targetProjectId, this.tasksByProject[targetProjectId]);
        this.emit();
    }
    async deleteTask(id) {
        // Get task before deleting for sync purposes
        const task = this.tasks.find(t => t.id === id);
        const deletedParentId = task?.parentId;
        // Find children of the task being deleted
        const children = this.tasks.filter(t => t.parentId === id);
        // Promote children to top-level tasks (orphan handling)
        for (const child of children) {
            child.parentId = null;
        }
        // Remove the task itself
        this.tasks = this.tasks.filter(t => t.id !== id);
        this.taskIndex.delete(id);
        this.updateProjectTimestamp();
        await this.saveQuietly();
        // Delete markdown note if enabled
        if (task && this.plugin.settings.enableMarkdownSync && this.plugin.settings.autoCreateTaskNotes) {
            const project = this.plugin.settings.projects.find(p => p.id === this.activeProjectId);
            if (project) {
                await this.plugin.taskSync.deleteTaskMarkdown(task, project.id);
            }
        }
        // Roll up parent after child deletion
        if (this.plugin.settings.enableParentRollUp && deletedParentId) {
            await this.rollUpParentFields(deletedParentId);
        }
        // Single emit after all work is done
        this.emit();
    }
    async setOrder(ids) {
        const idToTask = new Map(this.tasks.map((t) => [t.id, t]));
        this.tasks = ids
            .map((id) => idToTask.get(id))
            .filter((t) => !!t);
        this.rebuildIndex();
        await this.save();
    }
    async toggleCollapsed(id) {
        const task = this.tasks.find((t) => t.id === id);
        if (!task)
            return;
        task.collapsed = !task.collapsed;
        await this.save();
    }
    async makeSubtask(taskId, parentId) {
        const task = this.tasks.find((t) => t.id === taskId);
        if (!task)
            return;
        const oldParentId = task.parentId;
        task.parentId = parentId;
        await this.saveQuietly();
        // Roll up both new and old parent
        if (this.plugin.settings.enableParentRollUp) {
            await this.rollUpParentFields(parentId);
            if (oldParentId)
                await this.rollUpParentFields(oldParentId);
        }
        // Single emit after all work is done
        this.emit();
    }
    getTaskById(id) {
        return this.tasks.find(task => task.id === id);
    }
    /** Look up a task by id across all loaded projects, not just the active one. */
    getTaskByIdAcrossProjects(id) {
        const indexed = this.getTaskById(id);
        if (indexed)
            return indexed;
        for (const tasks of Object.values(this.tasksByProject)) {
            const found = tasks.find(t => t.id === id);
            if (found)
                return found;
        }
        return null;
    }
    getTasks() {
        return this.tasks;
    }
    async promoteSubtask(taskId) {
        const task = this.tasks.find((t) => t.id === taskId);
        if (!task)
            return;
        const oldParentId = task.parentId;
        task.parentId = null;
        await this.saveQuietly();
        // Roll up old parent after losing a child
        if (this.plugin.settings.enableParentRollUp && oldParentId) {
            await this.rollUpParentFields(oldParentId);
        }
        // Single emit after all work is done
        this.emit();
    }
    updateProjectTimestamp() {
        const activeProject = this.plugin.settings.projects.find(p => p.id === this.plugin.settings.activeProjectId);
        if (activeProject) {
            activeProject.lastUpdatedDate = new Date().toISOString();
        }
    }
}

/**
 * Handles bidirectional synchronization between plugin JSON data and vault markdown notes.
 * Tasks are stored as markdown files with YAML frontmatter in {ProjectName}/Tasks/{TaskTitle}.md
 */
class TaskSync {
    constructor(app, plugin) {
        this.syncInProgress = new Set(); // Prevent infinite loops
        this.watchedProjects = new Map();
        this.app = app;
        this.plugin = plugin;
    }
    /** Clear the watcher registry so watchProjectFolder re-registers after a base-path change. */
    clearWatchedProjects() {
        this.watchedProjects.clear();
    }
    resolveProject(projectIdentifier) {
        return this.plugin.settings.projects.find(p => p.id === projectIdentifier)
            ?? this.plugin.settings.projects.find(p => p.name === projectIdentifier);
    }
    /**
     * Convert a PlannerTask to YAML frontmatter + markdown content
     */
    taskToMarkdown(task, projectName) {
        const yaml = {
            id: task.id,
            title: task.title,
            status: task.status,
            completed: task.completed,
        };
        // Optional fields
        if (task.parentId)
            yaml.parentId = task.parentId;
        if (task.priority)
            yaml.priority = task.priority;
        if (task.bucketId)
            yaml.bucketId = task.bucketId;
        if (task.startDate)
            yaml.startDate = task.startDate;
        if (task.dueDate)
            yaml.dueDate = task.dueDate;
        if (task.createdDate)
            yaml.createdDate = task.createdDate;
        if (task.lastModifiedDate)
            yaml.lastModifiedDate = task.lastModifiedDate;
        if (task.tags && task.tags.length > 0)
            yaml.tags = task.tags;
        if (task.collapsed !== undefined)
            yaml.collapsed = task.collapsed;
        // Effort tracking
        if (task.effortCompleted != null && task.effortCompleted > 0)
            yaml.effortCompleted = task.effortCompleted;
        if (task.effortRemaining != null && task.effortRemaining > 0)
            yaml.effortRemaining = task.effortRemaining;
        if (task.percentComplete != null && task.percentComplete > 0)
            yaml.percentComplete = task.percentComplete;
        // Dependencies
        if (task.dependencies && task.dependencies.length > 0) {
            yaml.dependencies = task.dependencies.map(d => `${d.type}:${d.predecessorId}`);
        }
        // Build content
        let content = `---\n`;
        for (const [key, value] of Object.entries(yaml)) {
            if (Array.isArray(value)) {
                content += `${key}:\n`;
                value.forEach(v => content += `  - ${v}\n`);
            }
            else {
                content += `${key}: ${value}\n`;
            }
        }
        content += `---\n\n`;
        // Description
        if (task.description) {
            content += `${task.description}\n\n`;
        }
        // Subtasks
        if (task.subtasks && task.subtasks.length > 0) {
            content += `## Subtasks\n\n`;
            task.subtasks.forEach(st => {
                const checkbox = st.completed ? '[x]' : '[ ]';
                content += `- ${checkbox} ${st.title}\n`;
            });
            content += `\n`;
        }
        // Dependencies (as links)
        if (task.dependencies && task.dependencies.length > 0) {
            content += `## Dependencies\n\n`;
            task.dependencies.forEach(dep => {
                const depTask = this.plugin.taskStore.getTaskById(dep.predecessorId);
                if (depTask) {
                    content += `- ${dep.type}: [[${depTask.title}]]\n`;
                }
            });
            content += `\n`;
        }
        // Links
        if (task.links && task.links.length > 0) {
            content += `## Links\n\n`;
            task.links.forEach(link => {
                if (link.type === "obsidian") {
                    content += `- [[${link.url}]]\n`;
                }
                else {
                    content += `- [${link.url}](${link.url})\n`;
                }
            });
            content += `\n`;
        }
        // Footer
        content += `---\n*Task from Project: ${projectName}*\n`;
        return content;
    }
    /**
     * Convert YAML frontmatter + markdown to a PlannerTask
     */
    async markdownToTask(file, projectId) {
        const cache = this.app.metadataCache.getFileCache(file);
        if (!cache?.frontmatter)
            return null;
        const fm = cache.frontmatter;
        // Required fields
        if (!fm.id || !fm.title)
            return null;
        const task = {
            id: fm.id,
            title: fm.title,
            status: fm.status || "Not Started",
            completed: fm.completed === true,
        };
        // Optional fields
        if (fm.parentId)
            task.parentId = fm.parentId;
        if (fm.priority)
            task.priority = fm.priority;
        if (fm.bucketId)
            task.bucketId = fm.bucketId;
        if (fm.startDate)
            task.startDate = fm.startDate;
        if (fm.dueDate)
            task.dueDate = fm.dueDate;
        if (fm.createdDate)
            task.createdDate = fm.createdDate;
        if (fm.lastModifiedDate)
            task.lastModifiedDate = fm.lastModifiedDate;
        if (fm.tags)
            task.tags = Array.isArray(fm.tags) ? fm.tags : [fm.tags];
        if (fm.collapsed !== undefined)
            task.collapsed = fm.collapsed;
        // Effort tracking
        if (fm.effortCompleted != null)
            task.effortCompleted = Number(fm.effortCompleted) || 0;
        if (fm.effortRemaining != null)
            task.effortRemaining = Number(fm.effortRemaining) || 0;
        if (fm.percentComplete != null)
            task.percentComplete = Number(fm.percentComplete) || 0;
        // Dependencies
        if (fm.dependencies && Array.isArray(fm.dependencies)) {
            task.dependencies = fm.dependencies.map((d) => {
                const [type, predecessorId] = d.split(':');
                return {
                    type: type,
                    predecessorId,
                };
            });
        }
        // Read file content to parse description, subtasks, and links
        try {
            const content = await this.app.vault.read(file);
            const parsed = this.parseMarkdownContent(content);
            if (parsed.description)
                task.description = parsed.description;
            if (parsed.subtasks && parsed.subtasks.length > 0)
                task.subtasks = parsed.subtasks;
            if (parsed.links && parsed.links.length > 0)
                task.links = parsed.links;
        }
        catch (error) {
            console.error('Error reading task file:', error);
        }
        return task;
    }
    /**
     * Parse markdown content to extract description, subtasks, and links
     */
    parseMarkdownContent(content) {
        const result = {};
        // Split content by frontmatter
        const parts = content.split('---');
        if (parts.length < 3)
            return result;
        // Get content after frontmatter
        let bodyContent = parts.slice(2).join('---').trim();
        // Extract description (content before first ## heading)
        const firstHeadingMatch = bodyContent.match(/^##\s/m);
        if (firstHeadingMatch) {
            const descriptionEnd = firstHeadingMatch.index || 0;
            result.description = bodyContent.substring(0, descriptionEnd).trim();
            bodyContent = bodyContent.substring(descriptionEnd);
        }
        else {
            // No headings found, check if there's content before the footer
            const footerMatch = bodyContent.match(/\n---\n\*Task from Project:/);
            if (footerMatch) {
                result.description = bodyContent.substring(0, footerMatch.index).trim();
            }
            else {
                result.description = bodyContent.trim();
            }
            return result; // No sections to parse
        }
        // Parse subtasks section
        const subtasksMatch = bodyContent.match(/##\s+Subtasks\s*\n([\s\S]*?)(?=\n##|\n---|\n*$)/);
        if (subtasksMatch) {
            const subtasksText = subtasksMatch[1];
            const subtaskLines = subtasksText.split('\n').filter(line => line.trim().startsWith('-'));
            const parsedSubtasks = [];
            subtaskLines.forEach(line => {
                const checkboxMatch = line.match(/- \[([ x])\]\s*(.+)/);
                if (checkboxMatch) {
                    parsedSubtasks.push({
                        id: crypto.randomUUID(),
                        title: checkboxMatch[2].trim(),
                        completed: checkboxMatch[1] === 'x',
                    });
                }
            });
            result.subtasks = parsedSubtasks;
        }
        // Parse links section
        const linksMatch = bodyContent.match(/##\s+Links\s*\n([\s\S]*?)(?=\n##|\n---|\n*$)/);
        if (linksMatch) {
            const linksText = linksMatch[1];
            const linkLines = linksText.split('\n').filter(line => line.trim().startsWith('-'));
            const parsedLinks = [];
            linkLines.forEach(line => {
                // Obsidian internal link: - [[Link]]
                const obsidianMatch = line.match(/- \[\[([^\]]+)\]\]/);
                if (obsidianMatch) {
                    parsedLinks.push({
                        id: crypto.randomUUID(),
                        title: obsidianMatch[1],
                        url: obsidianMatch[1],
                        type: 'obsidian',
                    });
                    return;
                }
                // External link: - [url](url) or - [title](url)
                const externalMatch = line.match(/- \[([^\]]+)\]\(([^\)]+)\)/);
                if (externalMatch) {
                    parsedLinks.push({
                        id: crypto.randomUUID(),
                        title: externalMatch[1],
                        url: externalMatch[2],
                        type: 'external',
                    });
                }
            });
            result.links = parsedLinks;
        }
        return result;
    }
    /**
     * Get the file path for a task's markdown note
     */
    getTaskFilePath(task, projectId) {
        const project = this.resolveProject(projectId);
        if (!project) {
            return `${task.title.replace(/[\\/:*?"<>|]/g, '-')}.md`;
        }
        const safeName = task.title.replace(/[\\/:*?"<>|]/g, '-');
        const basePath = this.plugin.settings.projectsBasePath;
        const projectFolder = project.storageKey ?? project.name;
        if (basePath) {
            return obsidian.normalizePath(`${basePath}/${projectFolder}/Tasks/${safeName}.md`);
        }
        return obsidian.normalizePath(`${projectFolder}/Tasks/${safeName}.md`);
    }
    /**
     * Handle task rename by deleting old file and creating new one
     */
    async handleTaskRename(task, oldTitle, projectId) {
        const project = this.resolveProject(projectId);
        if (!project)
            return;
        // Get old file path using old title
        const oldTask = { ...task, title: oldTitle };
        const oldFilePath = this.getTaskFilePath(oldTask, projectId);
        // Guard BEFORE deleting so the vault delete watcher skips deleteTask
        // (this is a rename, not a user-initiated file deletion)
        this.syncInProgress.add(task.id);
        // Delete old file if it exists
        const oldFile = this.app.vault.getAbstractFileByPath(oldFilePath);
        if (oldFile instanceof obsidian.TFile) {
            try {
                await this.app.vault.delete(oldFile);
            }
            catch (error) {
                console.error(`[TaskSync] Failed to delete old file: ${oldFilePath}`, error);
            }
        }
        // Create new file with updated title
        await this.syncTaskToMarkdown(task, projectId);
    }
    /**
     * Sync a task from JSON to markdown (create or update the note)
     * Forward sync (task→markdown) is always allowed — the syncInProgress
     * guard only blocks reverse sync (markdown→task) to prevent infinite loops.
     */
    async syncTaskToMarkdown(task, projectId) {
        const project = this.resolveProject(projectId);
        if (!project)
            return;
        const filePath = this.getTaskFilePath(task, projectId);
        // Mark forward sync in progress so reverse sync (md→task) is blocked.
        // Always allow forward writes — reset timer if already set.
        this.syncInProgress.add(task.id);
        try {
            const content = this.taskToMarkdown(task, project.name);
            const existingFile = this.app.vault.getAbstractFileByPath(filePath);
            if (existingFile instanceof obsidian.TFile) {
                await this.app.vault.modify(existingFile, content);
            }
            else {
                // Ensure parent folders exist
                const folderPath = filePath.substring(0, filePath.lastIndexOf('/'));
                const folder = this.app.vault.getAbstractFileByPath(folderPath);
                if (!folder) {
                    try {
                        await this.app.vault.createFolder(folderPath);
                    }
                    catch {
                        // Folder may already exist from a concurrent sync
                    }
                }
                await this.app.vault.create(filePath, content);
            }
        }
        finally {
            // Keep guard up for 1s to block the reverse metadata-cache event
            setTimeout(() => this.syncInProgress.delete(task.id), 1000);
        }
    }
    /**
     * Sync a task from markdown to JSON (update the plugin data)
     */
    async syncMarkdownToTask(file, projectId) {
        const task = await this.markdownToTask(file, projectId);
        if (!task)
            return;
        // Prevent infinite loop
        if (this.syncInProgress.has(task.id)) {
            return;
        }
        this.syncInProgress.add(task.id);
        try {
            const existingTask = this.plugin.taskStore.getTaskById(task.id);
            if (existingTask) {
                // Check if title changed in markdown - if so, rename the file
                const titleChanged = existingTask.title !== task.title;
                // Update existing task (always update to ensure markdown is source of truth)
                // Don't use updateTask as it triggers lastModifiedDate change
                // Instead use addTaskFromObject which handles merging
                await this.plugin.taskStore.addTaskFromObject(task);
                // If title changed, rename the markdown file to match new title
                if (titleChanged) {
                    const project = this.resolveProject(projectId);
                    if (project) {
                        const newFilePath = this.getTaskFilePath(task, projectId);
                        // Only rename if the file path actually changed
                        if (file.path !== newFilePath) {
                            try {
                                await this.app.fileManager.renameFile(file, newFilePath);
                            }
                            catch (error) {
                                console.error(`[TaskSync] Failed to rename file:`, error);
                            }
                        }
                    }
                }
            }
            else {
                // Task doesn't exist in JSON - new task created via markdown
                await this.plugin.taskStore.addTaskFromObject(task);
            }
        }
        finally {
            // Longer timeout for Obsidian Sync delays
            setTimeout(() => this.syncInProgress.delete(task.id), 1000);
        }
    }
    /**
     * Delete a task's markdown note
     */
    async deleteTaskMarkdown(task, projectId) {
        const filePath = this.getTaskFilePath(task, projectId);
        const file = this.app.vault.getAbstractFileByPath(filePath);
        if (file instanceof obsidian.TFile) {
            await this.app.vault.delete(file);
        }
    }
    /**
     * Watch for changes to markdown files in project folders
     */
    watchProjectFolder(projectId) {
        const project = this.resolveProject(projectId);
        if (!project)
            return;
        const basePath = this.plugin.settings.projectsBasePath;
        const projectFolder = project.storageKey ?? project.name;
        const folderPath = basePath ? `${basePath}/${projectFolder}/Tasks` : `${projectFolder}/Tasks`;
        const existingFolder = this.watchedProjects.get(projectId);
        if (existingFolder === folderPath) {
            return;
        }
        this.watchedProjects.set(projectId, folderPath);
        // Track task IDs by file path so we can delete tasks after the file
        // (and its metadata cache) are gone. Obsidian clears the cache on
        // deletion, so reading it inside the 'delete' handler always returns null.
        const taskIdByPath = new Map();
        // Watch for metadata cache changes (most reliable for YAML frontmatter changes)
        this.plugin.registerEvent(this.app.metadataCache.on('changed', async (file) => {
            if (file instanceof obsidian.TFile && file.path.startsWith(folderPath) && file.extension === 'md') {
                // Keep our path→ID map up to date on every cache refresh
                const cache = this.app.metadataCache.getFileCache(file);
                if (cache?.frontmatter?.id) {
                    taskIdByPath.set(file.path, cache.frontmatter.id);
                }
                await this.syncMarkdownToTask(file, projectId);
            }
        }));
        // Watch for file deletions — use the pre-built path→ID map
        this.plugin.registerEvent(this.app.vault.on('delete', async (file) => {
            if (file instanceof obsidian.TFile && file.path.startsWith(folderPath) && file.extension === 'md') {
                const taskId = taskIdByPath.get(file.path);
                if (taskId) {
                    taskIdByPath.delete(file.path);
                    // Skip if this deletion is part of a rename (syncInProgress guards that)
                    if (!this.syncInProgress.has(taskId)) {
                        await this.plugin.taskStore.deleteTask(taskId);
                    }
                }
            }
        }));
        // Watch for new files (manual task creation). Use metadataCache 'resolve'
        // so we sync only after the cache is populated — avoids an untracked setTimeout.
        this.plugin.registerEvent(this.app.metadataCache.on('resolve', async (file) => {
            if (file instanceof obsidian.TFile && file.path.startsWith(folderPath) && file.extension === 'md') {
                await this.syncMarkdownToTask(file, projectId);
            }
        }));
    }
    /**
     * Perform initial sync - scan project folder and sync all markdown files
     */
    async initialSync(projectId) {
        const project = this.resolveProject(projectId);
        if (!project)
            return;
        // Check if we've synced recently (within last 5 minutes) to avoid repeated syncs
        const now = Date.now();
        const fiveMinutes = 5 * 60 * 1000;
        if (project.lastSyncTimestamp && (now - project.lastSyncTimestamp) < fiveMinutes) {
            return;
        }
        const basePath = this.plugin.settings.projectsBasePath;
        const projectFolder = project.storageKey ?? project.name;
        const folderPath = basePath ? `${basePath}/${projectFolder}/Tasks` : `${projectFolder}/Tasks`;
        const folder = this.app.vault.getAbstractFileByPath(folderPath);
        if (!folder) {
            return;
        }
        const files = this.app.vault.getMarkdownFiles().filter(f => f.path.startsWith(folderPath));
        // Batch process files to avoid overwhelming the system
        for (let i = 0; i < files.length; i++) {
            await this.syncMarkdownToTask(files[i], projectId);
            // Small delay between files to prevent race conditions
            if (i < files.length - 1) {
                await new Promise(resolve => setTimeout(resolve, 100));
            }
        }
        // Update last sync timestamp
        project.lastSyncTimestamp = Date.now();
        await this.plugin.saveSettings();
    }
}

/**
 * Scans daily notes and other markdown files for tagged tasks
 * and automatically imports them into the appropriate project.
 *
 * Supports tag patterns like:
 * - #planner (uses default project)
 * - #planner/ProjectName (adds to specific project)
 * - Custom patterns defined in settings
 */
class DailyNoteTaskScanner {
    constructor(app, plugin) {
        this.processedTasks = new Set(); // Track task IDs to avoid duplicates
        this.scanTimeout = null;
        this.pendingScans = new Set(); // Track files pending scan
        // Map: "filePath:lineNumber" -> taskId to track task locations (persisted to settings)
        this.taskLocationMap = new Map();
        this.app = app;
        this.plugin = plugin;
        this.loadTaskLocationMap();
    }
    /**
     * Clean up pending timeouts and state
     */
    destroy() {
        if (this.scanTimeout) {
            clearTimeout(this.scanTimeout);
            this.scanTimeout = null;
        }
        this.pendingScans.clear();
    }
    /**
     * Load taskLocationMap from persisted settings
     */
    loadTaskLocationMap() {
        const saved = this.plugin.settings.dailyNoteTaskLocations;
        if (saved) {
            this.taskLocationMap = new Map(Object.entries(saved));
        }
    }
    /**
     * Save taskLocationMap to persisted settings
     */
    async saveTaskLocationMap() {
        this.plugin.settings.dailyNoteTaskLocations = Object.fromEntries(this.taskLocationMap);
        await this.plugin.saveSettings();
    }
    /**
     * Generate a stable ID for a task from a daily note.
     * Uses the persisted taskLocationMap to return the same ID for a known
     * file+line, falling back to crypto.randomUUID() for genuinely new tasks.
     */
    generateStableTaskId(file, taskContent, locationKey) {
        // If we already have a persisted ID for this location, reuse it
        if (locationKey && this.taskLocationMap.has(locationKey)) {
            return this.taskLocationMap.get(locationKey);
        }
        // New task — assign a proper UUID
        return `daily-task-${crypto.randomUUID()}`;
    }
    /**
     * Find existing task by content similarity to avoid duplicates
     */
    findDuplicateTaskByContent(title) {
        const normalizedTitle = title.trim().toLowerCase();
        // Search all projects, not just the active one
        for (const project of this.plugin.settings.projects) {
            const tasks = this.plugin.taskStore.getAllForProject(project.id);
            const match = tasks.find(t => t.id.startsWith('daily-task-') &&
                t.title.trim().toLowerCase() === normalizedTitle);
            if (match)
                return match;
        }
        return null;
    }
    /**
     * Extract project name from a tag pattern
     * Examples:
     * - "#planner/long-range-planner" -> "long-range-planner"
     * - "#planner/Project-Planner" -> "long-range-planner"
     * - "#planner" -> null (use default)
     */
    extractProjectFromTag(tag) {
        const basePattern = this.plugin.settings.dailyNoteTagPattern.replace('#', '');
        // Match format: #planner/Project-Name (hyphens for spaces)
        // Captures non-whitespace characters after the slash (tag ends at whitespace)
        const regex = new RegExp(`#${basePattern}/([^\\s#]+)`, 'i');
        const match = tag.match(regex);
        if (!match)
            return null;
        // Clean up the project name and replace hyphens with spaces
        let projectName = match[1].trim();
        projectName = projectName.replace(/-/g, ' ');
        return projectName;
    }
    /**
     * Find the project ID by name or use default
     */
    findProjectId(projectName) {
        if (projectName) {
            const project = this.plugin.settings.projects.find(p => p.name.toLowerCase() === projectName.toLowerCase());
            return project?.id || null;
        }
        return this.plugin.settings.dailyNoteDefaultProject || null;
    }
    /**
     * Check if a line contains a task with the tag pattern
     */
    isTaggedTask(line) {
        const basePattern = this.plugin.settings.dailyNoteTagPattern.replace('#', '');
        // Match task lines: - [ ] or - [x] or - [X]
        const taskRegex = /^[\s]*-\s+\[([ xX])\]\s+(.+)/;
        const tagRegex = new RegExp(`#${basePattern}(?:/[^\\s#]+)?`, 'i');
        return taskRegex.test(line) && tagRegex.test(line);
    }
    /**
     * Parse a tagged task line into a PlannerTask object
     */
    async parseTaskLine(line, file, lineNumber) {
        const taskRegex = /^[\s]*-\s+\[([ xX])\]\s+(.+)/;
        const match = line.match(taskRegex);
        if (!match)
            return null;
        const isCompleted = match[1].toLowerCase() === 'x';
        const taskContent = match[2].trim();
        // Extract tags
        const basePattern = this.plugin.settings.dailyNoteTagPattern.replace('#', '');
        const tagRegex = new RegExp(`#${basePattern}(?:/([^\\s#]+))?`, 'gi');
        const tags = [];
        let tagMatch;
        while ((tagMatch = tagRegex.exec(taskContent)) !== null) {
            if (tagMatch[1]) {
                tagMatch[1];
            }
            tags.push(tagMatch[0]);
        }
        // Remove tags from title
        let title = taskContent;
        tags.forEach(tag => {
            title = title.replace(tag, '').trim();
        });
        // Extract priority from text (e.g., "!!!" or "🔴" or "(high)")
        let priority;
        const priorityPatterns = [
            { pattern: /!!!/g, value: "Critical" },
            { pattern: /!!/g, value: "High" },
            { pattern: /!/g, value: "Medium" },
            { pattern: /\(critical\)/gi, value: "Critical" },
            { pattern: /\(high\)/gi, value: "High" },
            { pattern: /\(medium\)/gi, value: "Medium" },
            { pattern: /\(low\)/gi, value: "Low" },
        ];
        for (const { pattern, value } of priorityPatterns) {
            if (pattern.test(title)) {
                priority = value;
                title = title.replace(pattern, '').trim();
                break;
            }
        }
        // Extract due date from text (e.g., "📅 2026-01-15" or "due: 2026-01-15")
        let dueDate;
        const dueDatePatterns = [
            /📅\s*(\d{4}-\d{2}-\d{2})/,
            /due:\s*(\d{4}-\d{2}-\d{2})/i,
            /@(\d{4}-\d{2}-\d{2})/,
        ];
        for (const pattern of dueDatePatterns) {
            const dateMatch = title.match(pattern);
            if (dateMatch) {
                dueDate = dateMatch[1];
                title = title.replace(pattern, '').trim();
                break;
            }
        }
        // Extract additional tags (excluding planner tag)
        const additionalTagRegex = /#([^\s#]+)/g;
        const additionalTags = [];
        let additionalTagMatch;
        while ((additionalTagMatch = additionalTagRegex.exec(taskContent)) !== null) {
            const tag = additionalTagMatch[1];
            if (!tag.startsWith(basePattern)) {
                // Find matching tag in settings
                const matchedTag = this.plugin.settings.availableTags.find(t => t.name.toLowerCase() === tag.toLowerCase());
                if (matchedTag) {
                    additionalTags.push(matchedTag.id);
                }
            }
        }
        // Generate location key for tracking (file path + line number)
        const locationKey = `${file.path}:${lineNumber}`;
        // Check if we already have a task at this location
        let taskId = this.taskLocationMap.get(locationKey);
        let isNewTask = !taskId;
        // If no existing task at this location, try to find by content similarity
        if (!taskId) {
            // Check for duplicate by title before generating a new ID
            const duplicate = this.findDuplicateTaskByContent(title);
            if (duplicate) {
                taskId = duplicate.id;
                isNewTask = false;
            }
            else {
                taskId = this.generateStableTaskId(file, title, locationKey);
                isNewTask = true;
            }
            // Always update location map for future lookups
            this.taskLocationMap.set(locationKey, taskId);
        }
        // Get today's date in YYYY-MM-DD format
        const today = new Date().toISOString().slice(0, 10);
        // Create the task object with source tracking
        const task = {
            id: taskId,
            title: title,
            completed: isCompleted,
            status: isCompleted ? "Completed" : "Not Started",
            description: `Imported from: [[${file.basename}]]\nLine: ${lineNumber + 1}`,
        };
        // Set timestamps
        if (isNewTask) {
            task.createdDate = today;
        }
        task.lastModifiedDate = today;
        if (priority)
            task.priority = priority;
        if (dueDate)
            task.dueDate = dueDate;
        if (additionalTags.length > 0)
            task.tags = additionalTags;
        // Add link back to the source note
        task.links = [{
                id: crypto.randomUUID(),
                title: file.basename,
                url: file.path,
                type: "obsidian",
            }];
        return { task, locationKey };
    }
    /**
     * Schedule a debounced scan of a file
     */
    scheduleScan(file) {
        this.pendingScans.add(file.path);
        if (this.scanTimeout) {
            clearTimeout(this.scanTimeout);
        }
        this.scanTimeout = setTimeout(async () => {
            const paths = Array.from(this.pendingScans);
            this.pendingScans.clear();
            for (const path of paths) {
                const fileToScan = this.app.vault.getAbstractFileByPath(path);
                if (fileToScan instanceof obsidian.TFile) {
                    await this.scanFile(fileToScan);
                }
            }
        }, 1000); // Wait 1 second after last change
    }
    /**
     * Scan a single file for tagged tasks
     */
    async scanFile(file) {
        if (file.extension !== 'md')
            return;
        // Check if file is in scan folders (if specified)
        if (this.plugin.settings.dailyNoteScanFolders.length > 0) {
            const shouldScan = this.plugin.settings.dailyNoteScanFolders.some(folder => file.path.startsWith(obsidian.normalizePath(folder)));
            if (!shouldScan)
                return;
        }
        const content = await this.app.vault.read(file);
        const lines = content.split('\n');
        const currentFileTasks = new Set(); // Track task IDs in this file
        // File-local dedup: prevents duplicate lines within the same file from
        // being processed twice, while still allowing re-scans of modified files.
        const locallyProcessed = new Set();
        for (let lineNumber = 0; lineNumber < lines.length; lineNumber++) {
            const line = lines[lineNumber];
            if (this.isTaggedTask(line)) {
                const result = await this.parseTaskLine(line, file, lineNumber);
                if (result) {
                    const { task, locationKey } = result;
                    // Track that we found a task at this location
                    currentFileTasks.add(locationKey);
                    // Check if task already processed in this file or batch
                    if (locallyProcessed.has(task.id)) {
                        continue;
                    }
                    // Extract project name from tag
                    const projectName = this.extractProjectFromTag(line);
                    const projectId = this.findProjectId(projectName);
                    if (!projectId) {
                        console.warn(`[DailyNoteScanner] No project found for task: ${task.title}. Project name from tag: ${projectName || 'none (using default)'}`);
                        console.warn(`[DailyNoteScanner] Available projects:`, this.plugin.settings.projects.map(p => p.name));
                        console.warn(`[DailyNoteScanner] Default project ID:`, this.plugin.settings.dailyNoteDefaultProject);
                        continue;
                    }
                    // Check if task already exists by ID
                    const existingTask = this.plugin.taskStore.getTaskById(task.id);
                    if (!existingTask) {
                        // Double-check for content-based duplicates before adding
                        const contentDuplicate = this.findDuplicateTaskByContent(task.title);
                        if (contentDuplicate) {
                            // Update the existing duplicate instead of creating new task
                            await this.plugin.taskStore.updateTask(contentDuplicate.id, task);
                            // Update location map to point to existing task
                            this.taskLocationMap.set(locationKey, contentDuplicate.id);
                            locallyProcessed.add(contentDuplicate.id);
                            this.processedTasks.add(contentDuplicate.id);
                        }
                        else {
                            // No duplicates found, add new task
                            await this.plugin.taskStore.addTaskToProject(task, projectId);
                            locallyProcessed.add(task.id);
                            this.processedTasks.add(task.id);
                        }
                    }
                    else {
                        // Update existing task (content may have changed)
                        await this.plugin.taskStore.updateTask(task.id, task);
                        locallyProcessed.add(task.id);
                        this.processedTasks.add(task.id);
                    }
                }
            }
        }
        // Clean up location map entries for tasks that were removed from this file
        const allKeysForFile = Array.from(this.taskLocationMap.keys()).filter(key => key.startsWith(`${file.path}:`));
        let removedCount = 0;
        for (const key of allKeysForFile) {
            if (!currentFileTasks.has(key)) {
                // Task was removed from this location
                this.taskLocationMap.get(key);
                this.taskLocationMap.delete(key);
                removedCount++;
                // Optionally: Delete task from TaskStore if it no longer exists in any file
                // (only if we're confident about this - could be handled by user manually)
                // await this.plugin.taskStore.deleteTask(removedTaskId);
            }
        }
        // Save location map if any changes were made
        if (removedCount > 0 || currentFileTasks.size > 0) {
            await this.saveTaskLocationMap();
        }
    }
    /**
     * Scan all notes in the vault for tagged tasks
     */
    async scanAllNotes() {
        this.processedTasks.clear();
        const files = this.app.vault.getMarkdownFiles();
        let tasksFound = 0;
        for (const file of files) {
            const beforeCount = this.processedTasks.size;
            await this.scanFile(file);
            const afterCount = this.processedTasks.size;
            tasksFound += (afterCount - beforeCount);
        }
        new obsidian.Notice(`Imported ${tasksFound} tasks from daily notes`);
    }
    /**
     * Watch for changes to files and scan them
     */
    setupWatchers() {
        // Watch for file modifications
        this.plugin.registerEvent(this.app.vault.on('modify', (file) => {
            if (file instanceof obsidian.TFile) {
                this.scheduleScan(file);
            }
        }));
        // Watch for new files
        this.plugin.registerEvent(this.app.vault.on('create', (file) => {
            if (file instanceof obsidian.TFile) {
                this.scheduleScan(file);
            }
        }));
        // Watch for file deletions to clean up location map
        this.plugin.registerEvent(this.app.vault.on('delete', (file) => {
            if (file instanceof obsidian.TFile) {
                this.handleFileDelete(file);
            }
        }));
        // Watch for file renames to update location map
        this.plugin.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
            if (file instanceof obsidian.TFile) {
                this.handleFileRename(file, oldPath);
            }
        }));
    }
    /**
     * Handle file deletion - clean up location map
     */
    async handleFileDelete(file) {
        const keysToDelete = Array.from(this.taskLocationMap.keys())
            .filter(key => key.startsWith(`${file.path}:`));
        if (keysToDelete.length > 0) {
            keysToDelete.forEach(key => this.taskLocationMap.delete(key));
            await this.saveTaskLocationMap();
        }
    }
    /**
     * Handle file rename - update location map with new paths
     */
    async handleFileRename(file, oldPath) {
        const oldKeys = Array.from(this.taskLocationMap.keys())
            .filter(key => key.startsWith(`${oldPath}:`));
        if (oldKeys.length > 0) {
            const updates = [];
            // Create new keys with updated file path
            oldKeys.forEach(oldKey => {
                const taskId = this.taskLocationMap.get(oldKey);
                if (taskId) {
                    // Extract line number from old key (split on last colon to handle paths containing ':')
                    const lastColon = oldKey.lastIndexOf(':');
                    const lineNumber = lastColon !== -1 ? oldKey.substring(lastColon + 1) : oldKey;
                    const newKey = `${file.path}:${lineNumber}`;
                    updates.push([oldKey, newKey]);
                }
            });
            // Apply updates
            updates.forEach(([oldKey, newKey]) => {
                const taskId = this.taskLocationMap.get(oldKey);
                if (taskId) {
                    this.taskLocationMap.delete(oldKey);
                    this.taskLocationMap.set(newKey, taskId);
                }
            });
            await this.saveTaskLocationMap();
        }
    }
    /**
     * Perform a quick scan and provide user feedback
     */
    async quickScan() {
        new obsidian.Notice('正在扫描带标签的任务…');
        await this.scanAllNotes();
    }
}

// Internal plugin view type
const VIEW_TYPE_PLANNER = "lrp-program-view";
class ProjectPlannerPlugin extends obsidian.Plugin {
    constructor() {
        super(...arguments);
        this.inlineStyleEl = null;
    }
    async onload() {
        this.registerDomEvent(document,'pointerdown',event=>{
            const target=event.target?.closest?.('.planner-gantt-bar,.myday-week-card,.myday-month-task,.lrp-task-open,.planner-grid-table tr,.dashboard-task-modal-item');
            this.lrpPreviewAnchor=target?.getBoundingClientRect?.() || {left:event.clientX,right:event.clientX,top:event.clientY,bottom:event.clientY};
        },true);
        this.register(()=>this.lrpClosePreview?.());
        await this.loadSettings();
        refreshLrpHiddenProjectFolders(this);
        // Migrate existing projects to add timestamps if missing
        this.migrateProjectTimestamps();
        // Ensure stylesheet is present (self-heal if Obsidian didn't attach it)
        await this.ensureStylesheetLoaded();
        // Initialize central task store
        this.taskStore = new TaskStore(this);
        await this.taskStore.load();
        this.lrpDispatch = new LrpDispatchStore(this);
        await this.lrpDispatch.refresh();
        const refreshDispatch = file => {
            if ([this.manifest.id + "/ai-tasks.json",this.manifest.id + "/quick-todos.json"].includes(file?.path)) {
                void this.lrpDispatch.refresh();
            }
        };
        for (const event of ["modify","create","delete","rename"]) {
            this.registerEvent(this.app.vault.on(event,(file,oldPath)=>{
                refreshDispatch(file);
                if (oldPath) refreshDispatch({path:oldPath});
            }));
        }
        this.lrpAppleSync = new LrpAppleRemindersSync(this);
        try { await this.lrpAppleSync.initialize(); }
        catch(error) { this.lrpAppleSync.status=error.message; console.error("Apple sync initialization:",error.message); }
        this.lrpJianguoyunSync = new LrpJianguoyunSync(this);
        try { await this.lrpJianguoyunSync.initialize(); }
        catch(error) { this.lrpJianguoyunSync.status=error.message; console.error("Jianguoyun sync initialization:",error.message); }
        this.addCommand({
            id: "lrp-jianguoyun-sync-now",
            name: "坚果云双向同步（日序安卓端）",
            callback: async () => {
                const res = await this.lrpJianguoyunSync?.run(true);
                if (res?.message) new obsidian.Notice(res.message);
            },
        });
        // Initialize task sync system
        this.taskSync = new TaskSync(this.app, this);
        // Initialize daily note task scanner
        this.dailyNoteScanner = new DailyNoteTaskScanner(this.app, this);
        // Start sync if enabled
        if (this.settings.enableMarkdownSync) {
            await this.initializeTaskSync();
        }
        // Start daily note scanning if enabled
        if (this.settings.enableDailyNoteSync) {
            await this.initializeDailyNoteScanner();
        }
        // Ribbon icons (conditionally added based on settings)
        if (this.settings.showRibbonIconGrid) {
            this.addRibbonIcon("calendar-check", "Open long-range-planner", async () => {
                await this.activateView();
            });
        }
        if (this.settings.showRibbonIconDashboard) {
            this.addRibbonIcon("layout-dashboard", "Open Dashboard", async () => {
                await this.activateDashboardView();
            });
        }
        if (this.settings.showRibbonIconBoard) {
            this.addRibbonIcon("layout-grid", "Open Board View", async () => {
                await this.activateBoardView();
            });
        }
        if (this.settings.showRibbonIconGraph) {
            this.addRibbonIcon("git-fork", "Open Dependency Graph", async () => {
                await this.openDependencyGraph();
            });
        }
        // Add ribbon icon for daily note scanning (if enabled in both settings)
        if (this.settings.enableDailyNoteSync && this.settings.showRibbonIconDailyNoteScan) {
            this.addRibbonIcon("scan", "Scan Daily Notes for Tasks", async () => {
                await this.dailyNoteScanner.quickScan();
            });
        }
        if (this.settings.showRibbonIconMyTasks) {
            this.addRibbonIcon("sun", "Open My Tasks", async () => {
                await this.activateMyDayView();
            });
        }
        // Register main GridView
        this.registerView(VIEW_TYPE_PLANNER, (leaf) => new GridView(leaf, this));
        // Register Board View
        this.registerView(VIEW_TYPE_BOARD, (leaf) => new BoardView(leaf, this));
        // Register right-side Task Detail Panel
        this.registerView(VIEW_TYPE_TASK_DETAIL, (leaf) => new TaskDetailView(leaf, this));
        // Register Dependency Graph View
        this.registerView(VIEW_TYPE_DEPENDENCY_GRAPH, (leaf) => new DependencyGraphView(leaf, this));
        // Register Gantt View (Timeline)
        this.registerView(VIEW_TYPE_GANTT, (leaf) => new GanttView(leaf, this));
        this.registerEvent(this.app.workspace.on('active-leaf-change',leaf=>{
            if(leaf?.view?.getViewType?.()===VIEW_TYPE_GANTT)void focusLrpTimelineCurrentWeek(leaf.view);
            const view = leaf?.view;
            if (!view || view.getViewType?.() === VIEW_TYPE_TASK_DETAIL) return;
            const root = this.app.workspace.rootSplit;
            if (root && leaf.getRoot && leaf.getRoot() !== root) return;
            if (this.lrpLastMainView === view) return;
            this.lrpLastMainView = view;
            if (view.getViewType?.() === VIEW_TYPE_MY_DAY) view.focusCurrentWeek();
        }));
        // Register Dashboard View
        this.registerView(VIEW_TYPE_DASHBOARD, (leaf) => new DashboardView(leaf, this));
        // Register My Tasks View
        this.registerView(VIEW_TYPE_DISPATCH, leaf => new LrpDispatchView(leaf,this));
        this.registerView(VIEW_TYPE_MY_DAY, (leaf) => new MyDayView(leaf, this));
        // Command palette entry
        this.addCommand({
            id: "open-long-range-planner",
            name: lrpText("Open long-range-planner"),
            callback: async () => await this.activateView(),
        });
        // Command: Open Board View
        this.addCommand({
            id: "open-board-view",
            name: lrpText("Open Board View"),
            callback: async () => await this.activateBoardView(),
        });
        // Command: Open Dependency Graph
        this.addCommand({
            id: "open-dependency-graph",
            name: lrpText("Open Dependency Graph"),
            callback: async () => await this.openDependencyGraph(),
        });
        // Command: Open Timeline (Gantt)
        this.addCommand({
            id: "open-gantt-view",
            name: lrpText("Open Timeline (Gantt) View"),
            callback: async () => await this.activateGanttView(),
        });
        // Command: Open Dashboard
        this.addCommand({
            id: "open-dashboard-view",
            name: lrpText("Open Dashboard"),
            callback: async () => await this.activateDashboardView(),
        });
        // Command: Open My Tasks
        this.addCommand({
            id:"open-dispatch-view",
            name:"打开任务调度台",
            callback:()=>this.activateDispatchView(),
        });
        this.addCommand({
            id: "open-my-day-view",
            name: lrpText("Open My Tasks"),
            callback: async () => await this.activateMyDayView(),
        });
        // Command: Scan Daily Notes
        this.addCommand({
            id: "scan-daily-notes",
            name: lrpText("Scan Daily Notes for Tagged Tasks"),
            callback: async () => {
                if (this.settings.enableDailyNoteSync) {
                    await this.dailyNoteScanner.quickScan();
                }
                else {
                    new obsidian.Notice('日记任务扫描尚未启用，可在设置中开启。');
                }
            },
        });
        // Register URI protocol handler for opening tasks directly
        this.registerObsidianProtocolHandler("open-lrp-program-task", async (params) => {
            const taskId = params.id;
            const projectId = params.project;
            if (taskId) {
                await this.openTaskById(taskId, projectId);
            }
        });
        // Settings tab
        this.settingTab = new ProjectPlannerSettingTab(this.app, this);
        this.addSettingTab(this.settingTab);
    }
    migrateProjectTimestamps() {
        let updated = false;
        const now = new Date().toISOString();
        for (const project of this.settings.projects) {
            if (!project.createdDate) {
                project.createdDate = now;
                updated = true;
            }
            if (!project.lastUpdatedDate) {
                project.lastUpdatedDate = now;
                updated = true;
            }
        }
        if (updated) {
            void this.saveSettings();
        }
    }
    async ensureStylesheetLoaded() {
        const head = document.head;
        const hasLink = Array.from(head.querySelectorAll('link[rel="stylesheet"]'))
            .some((l) => l.href.includes(this.manifest.id) && l.href.endsWith("styles.css"));
        if (hasLink)
            return;
        try {
            // Attempt to read stylesheet directly from vault (plugin is inside .obsidian/plugins)
            const cssPath = `.obsidian/plugins/${this.manifest.id}/styles.css`;
            const adapter = this.app.vault.adapter;
            if (adapter instanceof obsidian.FileSystemAdapter) {
                const css = await adapter.read(cssPath);
                if (css && typeof css === 'string') {
                    const styleEl = document.createElement('style');
                    styleEl.id = `${this.manifest.id}-inline-style`;
                    styleEl.textContent = css;
                    head.appendChild(styleEl);
                    this.inlineStyleEl = styleEl;
                    console.info("long-range-planner: injected stylesheet inline as fallback.");
                }
            }
        }
        catch (e) {
            console.warn("long-range-planner: could not auto-inject stylesheet", e);
        }
    }
    // ---------------------------------------------------------------------------
    // ---------------------------------------------------------------------------
    // Shared view opener — reduces duplication across view activation methods
    // ---------------------------------------------------------------------------
    async openViewByType(viewType, forceNewTab = false, reuseLeaf = false) {
        const openInNewTab = !reuseLeaf && (forceNewTab || this.settings?.openViewsInNewTab === true);
        let leaf;
        if (openInNewTab) {
            leaf = this.app.workspace.getLeaf('tab');
        }
        else {
            leaf = this.app.workspace.getMostRecentLeaf() ?? this.app.workspace.getLeaf(true);
        }
        if (viewType === VIEW_TYPE_MY_DAY && this.lrpLastMainView === leaf.view &&
            leaf.view?.getViewType?.() === VIEW_TYPE_MY_DAY) leaf.view.focusCurrentWeek();
        await leaf.setViewState({
            type: viewType,
            active: true,
        });
        this.app.workspace.revealLeaf(leaf);
        if(viewType===VIEW_TYPE_GANTT)await focusLrpTimelineCurrentWeek(leaf.view);
        return leaf;
    }
    // ---------------------------------------------------------------------------
    // Open MAIN planner view (center workspace)
    // ---------------------------------------------------------------------------
    async activateView(forceNewTab = false) {
        return this.openViewByType(VIEW_TYPE_PLANNER, forceNewTab);
    }
    // ---------------------------------------------------------------------------
    // Open BOARD view (center workspace)
    // ---------------------------------------------------------------------------
    async activateBoardView(forceNewTab = false) {
        return this.openViewByType(VIEW_TYPE_BOARD, forceNewTab);
    }
    // ---------------------------------------------------------------------------
    // Open DASHBOARD view (center workspace)
    // ---------------------------------------------------------------------------
    async activateDashboardView(forceNewTab = false) {
        return this.openViewByType(VIEW_TYPE_DASHBOARD, forceNewTab);
    }
    // ---------------------------------------------------------------------------
    // Open GANTT view (center workspace)
    // ---------------------------------------------------------------------------
    async activateGanttView(forceNewTab = false) {
        return this.openViewByType(VIEW_TYPE_GANTT, forceNewTab);
    }
    // ---------------------------------------------------------------------------
    // Open MY TASKS view (center workspace)
    // ---------------------------------------------------------------------------
    async activateDispatchView(date) {
        const leaf = await this.openViewByType(VIEW_TYPE_DISPATCH);
        if (lrpValidDispatchDate(date)) leaf.view?.focusDate?.(date);
        return leaf;
    }
    async activateMyDayView(forceNewTab = false) {
        return this.openViewByType(VIEW_TYPE_MY_DAY, forceNewTab);
    }
    // ---------------------------------------------------------------------------
    // Open Task Detail Panel (RIGHT-SIDE split)
    // ---------------------------------------------------------------------------
    async openTaskDetail(task, options = {}) {
        const boardColumn = options.anchor?.closest?.(".planner-board-wrapper .planner-board-column");
        const boardColor = boardColumn?.ownerDocument.defaultView?.getComputedStyle(boardColumn)
            .getPropertyValue("--lrp-board-column-color").trim();
        if(!options.edit)return openLrpTaskPreview(this,task,options.anchor,boardColor);
        this.lrpClosePreview?.();
        const workspace=this.app.workspace;
        const detailLeaf=workspace.getRightLeaf(false) || workspace.getLeaf(true);
        this.lrpEditLeaf=detailLeaf;
        await detailLeaf.setViewState({type:VIEW_TYPE_TASK_DETAIL,active:true});
        detailLeaf.view.setTask?.(task, boardColor);
        for(const oldLeaf of workspace.getLeavesOfType(VIEW_TYPE_TASK_DETAIL)){if(oldLeaf!==detailLeaf)oldLeaf.detach();}
        workspace.revealLeaf(detailLeaf);
    }
    // ---------------------------------------------------------------------------
    // Shared Task Update API — used by GridView, BoardView + TaskDetailView
    // ---------------------------------------------------------------------------
    async updateTask(id, fields) {
        await this.taskStore.updateTask(id, fields);
        // Markdown sync is already handled inside taskStore.updateTask() — no
        // need to sync again here.  The duplicate sync could trigger extra vault
        // watcher events and unnecessary re-renders.
    }
    // ---------------------------------------------------------------------------
    // Task Sync Methods
    // ---------------------------------------------------------------------------
    async initializeTaskSync() {
        if (!this.taskSync)
            return;
        for (const project of this.settings.projects) {
            this.taskSync.watchProjectFolder(project.id);
            if (this.settings.syncOnStartup) {
                await this.taskSync.initialSync(project.id);
            }
        }
    }
    async initializeDailyNoteScanner() {
        if (!this.dailyNoteScanner) {
            console.error('[DailyNoteScanner] Scanner not initialized');
            return;
        }
        // Set up file watchers
        this.dailyNoteScanner.setupWatchers();
        // Perform initial scan
        await this.dailyNoteScanner.scanAllNotes();
    }
    async syncAllTasksToMarkdown() {
        const activeProject = this.settings.projects.find(p => p.id === this.settings.activeProjectId);
        if (!activeProject)
            return;
        const tasks = this.taskStore.getTasks();
        for (const task of tasks) {
            await this.taskSync.syncTaskToMarkdown(task, activeProject.id);
        }
    }
    // ---------------------------------------------------------------------------
    // Settings (non-destructive merge, supports migration)
    // ---------------------------------------------------------------------------
    async loadSettings() {
        const raw = ((await this.loadData()) || {});
        // Load settings if nested, otherwise fall back to legacy root
        const storedSettings = raw.settings ??
            raw; // legacy root-level settings
        this.settings = Object.assign({}, DEFAULT_SETTINGS, storedSettings);
        if (!this.settings.personalLayoutVersion || this.settings.personalLayoutVersion < 2) {
            this.settings.dashboardHiddenKPIs = (this.settings.dashboardHiddenKPIs || []).filter(id => id !== "critical-priority");
            this.settings.personalLayoutVersion = 2;
        }
        if (!this.settings.bucketContrastVersion) {
            for (const project of this.settings.projects || []) {
                const buckets=project.buckets || [];
                for (let i=1;i<buckets.length;i++) {
                    if (buckets[i].colorMode !== "manual" && LRP_BUCKET_PALETTE.includes(buckets[i].color) && bucketColorsAreSimilar(buckets[i-1].color,buckets[i].color)) {
                        buckets[i].color=chooseBucketColor(buckets,[buckets[i-1],buckets[i+1]]);
                    }
                }
            }
            this.settings.bucketContrastVersion=1;
        }
        // Ensure we have at least one project
        if (!this.settings.projects || this.settings.projects.length === 0) {
            const defaultProjectId = crypto.randomUUID();
            this.settings.projects = [{ id: defaultProjectId, name: "My Project", storageKey: "My Project" }];
            this.settings.activeProjectId = defaultProjectId;
        }
        // Ensure activeProjectId is valid
        if (!this.settings.activeProjectId ||
            !this.settings.projects.some((p) => p.id === this.settings.activeProjectId)) {
            this.settings.activeProjectId = this.settings.projects[0].id;
        }
        // Ensure default statuses exist
        if (!this.settings.availableStatuses || this.settings.availableStatuses.length === 0) {
            this.settings.availableStatuses = DEFAULT_SETTINGS.availableStatuses;
        }
        // Ensure default priorities exist
        if (!this.settings.availablePriorities || this.settings.availablePriorities.length === 0) {
            this.settings.availablePriorities = DEFAULT_SETTINGS.availablePriorities;
        }
        for (const project of this.settings.projects) {
            if (!project.storageKey) {
                project.storageKey = project.name;
            }
        }
        // Save settings nested properly
        await this.saveSettings();
    }
    async saveSettings() {
        refreshLrpHiddenProjectFolders(this);
        ensureProjectCalendarColors(this.settings.projects || []);
        await this.saveData({ settings: this.settings });
    }
    setActiveProject(projectId) {
        const found = this.settings.projects.find((p) => p.id === projectId);
        if (!found)
            return;
        this.settings.activeProjectId = projectId;
        void this.saveSettings();
    }
    // ---------------------------------------------------------------------------
    // Open Dependency Graph View
    // ---------------------------------------------------------------------------
    async openDependencyGraph() {
        await this.openViewByType(VIEW_TYPE_DEPENDENCY_GRAPH);
    }
    // ---------------------------------------------------------------------------
    // Open Task by ID (from URI link)
    // ---------------------------------------------------------------------------
    async openTaskById(taskId, projectId) {
        // Switch to the project if specified
        if (projectId && projectId !== this.settings.activeProjectId) {
            const projectExists = this.settings.projects.some(p => p.id === projectId);
            if (projectExists) {
                this.setActiveProject(projectId);
                await this.taskStore.load();
            }
        }
        // Ensure store is ready and find task directly
        await this.taskStore.ensureLoaded();
        const task = this.taskStore.getAll().find((t) => t.id === taskId);
        if (task) {
            await this.openTaskDetail(task);
        }
        else {
            console.warn(`Task with ID ${taskId} not found`);
        }
    }
    // ---------------------------------------------------------------------------
    // Create Task Notes
    // ---------------------------------------------------------------------------
    async createTaskNotes() {
        await this.taskStore.ensureLoaded();
        const tasks = this.taskStore.getAll();
        const activeProjectId = this.settings.activeProjectId;
        if (!activeProjectId)
            return;
        let succeeded = 0;
        let failed = 0;
        for (const task of tasks) {
            try {
                await this.taskSync.syncTaskToMarkdown(task, activeProjectId);
                succeeded++;
            }
            catch (error) {
                console.error(`Failed to create/update task note: ${task.title}`, error);
                new obsidian.Notice(`Failed to create task note: ${task.title}`);
                failed++;
            }
        }
        if (succeeded > 0) {
            new obsidian.Notice(`Created ${succeeded} task note${succeeded !== 1 ? 's' : ''}${failed > 0 ? ` (${failed} failed)` : ''}`);
        }
    }
    // ---------------------------------------------------------------------------
    // Cleanup
    // ---------------------------------------------------------------------------
    onunload() {
        this.lrpJianguoyunSync?.stop();
        this.lrpAppleSync?.stop();
        this.lrpScoringUnloaded=true;
        this.lrpScoreQueue=[];
        this.lrpActiveScoreModal?.close();
        if (this.dailyNoteScanner) {
            this.dailyNoteScanner.destroy();
        }
        if (this.inlineStyleEl && this.inlineStyleEl.parentElement) {
            this.inlineStyleEl.parentElement.removeChild(this.inlineStyleEl);
            this.inlineStyleEl = null;
        }
    }
}

/* @include help-ui.js */


/* @include multi-project.js */


/* @include personal-progress.js */


/* @include bucket-color-modal.js */


/* @include portfolio.js */


/* @include task-preview.js */


/* @include timeline-v2.js */


/* @include day-tasks.js */


/* @include hidden-project-folders.js */


/* @include dependency-graph.js */

/* @include project-scoring.js */

/* @include weekly-schedule.js */

/* @include ui-refinements.js */

/* @include project-management.js */

/* @include experience.js */

/* @include apple-reminders.js */

/* @include dispatch.js */

/* @include calendar-dispatch.js */

/* @include jianguoyun-sync.js */

module.exports = ProjectPlannerPlugin;
//# sourceMappingURL=main.js.map
