import AppKit
import CoreGraphics
import EventKit
import Foundation
import Darwin

struct SyncRow: Decodable {
    let key: String
    let bucket: String?
    let title: String
    let date: String
    let time: String?
    let notes: String
    let completed: Bool
    let reminderId: String?
    let lastCompleted: Bool?
    let lastTitle: String?
    let lastDate: String?
    let lastTime: String?
}
struct ClaimRow: Decodable {
    let key: String
    let reminderId: String
}
struct Request: Decodable {
    let action: String
    let namespace: String?
    let listName: String?
    let calendarId: String?
    let shortListName: String?
    let shortCalendarId: String?
    let rows: [SyncRow]?
    let deletions: [DeleteRow]?
    let claims: [ClaimRow]?
}
struct DeleteRow: Decodable { let key: String; let reminderId: String; let keepReminderId: String? }
struct ReminderInventory: Encodable {
    let id: String
    let title: String
    let date: String?
    let completed: Bool
    let marker: String?
    let notes: String?
}
struct CalendarInventory: Encodable { let id: String; let title: String; let reminders: [ReminderInventory] }
struct RowResult: Encodable {
    let key: String
    var reminderId: String? = nil
    var completed: Bool? = nil
    var title: String? = nil
    var date: String? = nil
    var time: String? = nil
    var error: String? = nil
}
struct CreatedReminder: Encodable {
    let reminderId: String
    let title: String
    let date: String?
    let time: String?
    let completed: Bool
    let notes: String?
}
struct Response: Encodable {
    var ok = true
    var error: String? = nil
    var calendarId: String? = nil
    var shortCalendarId: String? = nil
    var rows: [RowResult]? = nil
    var created: [CreatedReminder]? = nil
    var claimed: [String]? = nil
    var deleted: [String]? = nil
    var inventory: [CalendarInventory]? = nil
}
struct BridgeError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

@MainActor
final class BridgeDelegate: NSObject, NSApplicationDelegate {
    let store = EKEventStore()
    func applicationDidFinishLaunching(_ notification: Notification) {
        Task { await execute() }
    }
    func execute() async {
        let args = CommandLine.arguments
        guard args.count == 3 else { NSApp.terminate(nil); return }
        let output = URL(fileURLWithPath: args[2])
        let response: Response
        do {
            let input = try Data(contentsOf: URL(fileURLWithPath: args[1]))
            let request = try JSONDecoder().decode(Request.self, from: input)
            if request.action == "status" {
                let granted = EKEventStore.authorizationStatus(for: .reminder) == .fullAccess
                response = Response(ok: granted, error: granted ? nil : "尚未授权提醒事项")
            } else if request.action == "authorize" {
                try await authorize()
                response = Response()
            } else if request.action == "sync" {
                guard EKEventStore.authorizationStatus(for: .reminder) == .fullAccess else {
                    throw BridgeError(message: "请点击连接并允许访问提醒事项；不会自动重复申请权限。")
                }
                response = try await synchronize(request)
            } else if request.action == "claim" {
                guard EKEventStore.authorizationStatus(for: .reminder) == .fullAccess else {
                    throw BridgeError(message: "请先重新连接并授权提醒事项。")
                }
                response = try await claimImported(request)
            } else if request.action == "deleteDuplicates" {
                guard EKEventStore.authorizationStatus(for: .reminder) == .fullAccess else { throw BridgeError(message: "请先重新连接并授权提醒事项。") }
                response = try await deleteDuplicates(request)
            } else if request.action == "inspect" {
                guard EKEventStore.authorizationStatus(for: .reminder) == .fullAccess else { throw BridgeError(message: "请先重新连接并授权提醒事项。") }
                response = try await inspect(request)
            } else { throw BridgeError(message: "不支持的操作") }
        } catch { response = Response(ok: false, error: error.localizedDescription) }
        do { try JSONEncoder().encode(response).write(to: output, options: .atomic) }
        catch { /* The plugin may have closed and removed its private request directory. */ }
        NSApp.terminate(nil)
    }
    func authorize() async throws {
        if EKEventStore.authorizationStatus(for: .reminder) == .fullAccess { return }
        NSApp.activate(ignoringOtherApps: true)
        guard try await store.requestFullAccessToReminders() else {
            throw BridgeError(message: "未获得提醒事项权限。可在系统设置 → 隐私与安全性 → 提醒事项中允许 Long Range Planner 提醒事项连接。")
        }
    }
    func reminderIDs(in calendar: EKCalendar) async throws -> [String] {
        try await withCheckedThrowingContinuation { continuation in
            store.fetchReminders(matching: store.predicateForReminders(in: [calendar])) { reminders in
                if let reminders { continuation.resume(returning: reminders.map(\.calendarItemIdentifier)) }
                else { continuation.resume(throwing: BridgeError(message: "无法读取提醒事项，已停止同步。")) }
            }
        }
    }
    func ensureCalendar(id: String?, title: String?, color: CGColor, allowCreateIfMissingId: Bool = false) throws -> EKCalendar {
        if let id {
            if let calendar = store.calendar(withIdentifier: id), calendar.allowedEntityTypes.contains(.reminder), calendar.allowsContentModifications {
                if calendar.cgColor != color {
                    calendar.cgColor = color
                    try? store.saveCalendar(calendar, commit: true)
                }
                return calendar
            }
            if !allowCreateIfMissingId {
                throw BridgeError(message: "关联的提醒事项列表已移除或只读，已停止同步以避免重复创建。")
            }
        }
        guard let title, !title.isEmpty else { throw BridgeError(message: "列表名称无效") }
        let matches = store.calendars(for: .reminder).filter { $0.title == title }
        guard matches.count <= 1 else { throw BridgeError(message: "存在同名同步列表，请先处理重复列表。") }
        if let calendar = matches.first {
            guard calendar.allowsContentModifications else { throw BridgeError(message: "同步列表不可写") }
            if calendar.cgColor != color {
                calendar.cgColor = color
                try? store.saveCalendar(calendar, commit: true)
            }
            return calendar
        }
        guard let source = store.defaultCalendarForNewReminders()?.source else {
            throw BridgeError(message: "没有可写的提醒事项账户，请先打开苹果提醒事项完成账户设置。")
        }
        let calendar = EKCalendar(for: .reminder, eventStore: store)
        calendar.title = title
        calendar.source = source
        calendar.cgColor = color
        try store.saveCalendar(calendar, commit: true)
        return calendar
    }
    func dueComponents(_ value: String, time: String?) throws -> DateComponents {
        let parts = value.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { throw BridgeError(message: "子任务日期无效") }
        let gregorian = Calendar(identifier: .gregorian)
        var components = DateComponents(calendar: gregorian, year: parts[0], month: parts[1], day: parts[2])
        guard let date = gregorian.date(from: components),
              gregorian.component(.year, from: date) == parts[0],
              gregorian.component(.month, from: date) == parts[1],
              gregorian.component(.day, from: date) == parts[2] else { throw BridgeError(message: "子任务日期无效") }
        if let time {
            let parts = time.split(separator: ":").compactMap { Int($0) }
            guard parts.count == 2, (0..<24).contains(parts[0]), (0..<60).contains(parts[1]) else {
                throw BridgeError(message: "提醒时间无效")
            }
            components.hour = parts[0]
            components.minute = parts[1]
        }
        return components
    }
    func formatDue(_ components: DateComponents?) -> (String?, String?) {
        guard let c = components, let y = c.year, let m = c.month, let d = c.day else { return (nil, nil) }
        let dateStr = String(format: "%04d-%02d-%02d", y, m, d)
        if let h = c.hour, let min = c.minute {
            return (dateStr, String(format: "%02d:%02d", h, min))
        }
        return (dateStr, nil)
    }
    func marker(namespace: String, key: String) throws -> URL {
        let encoded = Data(key.utf8).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        guard let url = URL(string: "lrp-planner-reminder://\(namespace.lowercased())/\(encoded)") else { throw BridgeError(message: "子任务标识无效") }
        return url
    }
    func lock(_ namespace: String) throws -> Int32 {
        let path = NSTemporaryDirectory() + "lrp-reminders-" + namespace.lowercased() + ".lock"
        let descriptor = Darwin.open(path, O_CREAT | O_RDWR, S_IRUSR | S_IWUSR)
        guard descriptor >= 0 else { throw BridgeError(message: "无法建立同步锁") }
        guard flock(descriptor, LOCK_EX | LOCK_NB) == 0 else {
            Darwin.close(descriptor)
            throw BridgeError(message: "另一个同步正在进行，请稍后重试。")
        }
        return descriptor
    }
    func inspect(_ request: Request) async throws -> Response {
        var inventory: [CalendarInventory] = []
        for calendar in store.calendars(for: .reminder) where calendar.title.hasPrefix("long-range-planner ·") || calendar.calendarIdentifier == request.calendarId || calendar.calendarIdentifier == request.shortCalendarId {
            let ids = try await reminderIDs(in: calendar)
            let reminders = ids.compactMap { store.calendarItem(withIdentifier: $0) as? EKReminder }
            let rows = reminders.map { reminder in
                let (date, _) = formatDue(reminder.dueDateComponents)
                return ReminderInventory(id: reminder.calendarItemIdentifier, title: reminder.title ?? "", date: date,
                    completed: reminder.isCompleted, marker: reminder.url?.absoluteString, notes: reminder.notes)
            }
            inventory.append(CalendarInventory(id: calendar.calendarIdentifier, title: calendar.title, reminders: rows))
        }
        return Response(inventory: inventory)
    }
    func deleteDuplicates(_ request: Request) async throws -> Response {
        guard let namespace = request.namespace, UUID(uuidString: namespace) != nil else { throw BridgeError(message: "同步标识无效") }
        let descriptor = try lock(namespace)
        defer { flock(descriptor, LOCK_UN); Darwin.close(descriptor) }
        let blueColor = CGColor(srgbRed: 0.18, green: 0.40, blue: 0.76, alpha: 1.0)
        let calendar = try ensureCalendar(id: request.calendarId, title: request.listName, color: blueColor)
        let rows = request.deletions ?? []
        guard Set(rows.map(\.reminderId)).count == rows.count else { throw BridgeError(message: "待删除的提醒标识重复，已停止删除。") }
        let ids = try await reminderIDs(in: calendar)
        let existing = Dictionary(uniqueKeysWithValues: ids.compactMap { store.calendarItem(withIdentifier: $0) as? EKReminder }.map { ($0.calendarItemIdentifier, $0) })
        var selected: [EKReminder] = []
        for row in rows {
            guard let reminder = existing[row.reminderId] else { throw BridgeError(message: "待删除的提醒不存在，已停止删除。") }
            let expected = try marker(namespace: namespace, key: row.key).absoluteString
            guard reminder.url?.absoluteString == expected else { throw BridgeError(message: "待删除提醒的关联标识不匹配，已停止删除。") }
            if let keepId = row.keepReminderId {
                guard keepId != row.reminderId, let kept = existing[keepId], kept.url?.absoluteString == expected else {
                    throw BridgeError(message: "要保留的关联提醒无效，已停止删除。")
                }
            }
            selected.append(reminder)
        }
        do {
            for reminder in selected { try store.remove(reminder, commit: false) }
            if !selected.isEmpty { try store.commit() }
        } catch { store.reset(); throw error }
        return Response(deleted: rows.map(\.key))
    }
    func claimImported(_ request: Request) async throws -> Response {
        guard let namespace = request.namespace, UUID(uuidString: namespace) != nil else { throw BridgeError(message: "同步标识无效") }
        let descriptor = try lock(namespace)
        defer { flock(descriptor, LOCK_UN); Darwin.close(descriptor) }
        let orangeColor = CGColor(srgbRed: 0.90, green: 0.52, blue: 0.12, alpha: 1.0)
        let shortCalendar = try ensureCalendar(id: request.shortCalendarId, title: request.shortListName, color: orangeColor, allowCreateIfMissingId: true)
        var claimed: [String] = []
        for item in request.claims ?? [] {
            guard let reminder = store.calendarItem(withIdentifier: item.reminderId) as? EKReminder else { continue }
            reminder.url = try marker(namespace: namespace, key: item.key)
            if reminder.calendar.calendarIdentifier != shortCalendar.calendarIdentifier {
                reminder.calendar = shortCalendar
            }
            try store.save(reminder, commit: true)
            claimed.append(item.key)
        }
        return Response(shortCalendarId: shortCalendar.calendarIdentifier, claimed: claimed)
    }
    func synchronize(_ request: Request) async throws -> Response {
        guard let namespace = request.namespace, UUID(uuidString: namespace) != nil else { throw BridgeError(message: "同步标识无效") }
        let descriptor = try lock(namespace)
        defer { flock(descriptor, LOCK_UN); Darwin.close(descriptor) }
        let rows = request.rows ?? []
        guard Set(rows.map(\.key)).count == rows.count else { throw BridgeError(message: "子任务标识重复，已停止同步") }

        let blueColor = CGColor(srgbRed: 0.18, green: 0.40, blue: 0.76, alpha: 1.0)
        let orangeColor = CGColor(srgbRed: 0.90, green: 0.52, blue: 0.12, alpha: 1.0)
        let projectCalendar = try ensureCalendar(id: request.calendarId, title: request.listName, color: blueColor)
        let shortCalendar: EKCalendar
        if let shortName = request.shortListName, !shortName.isEmpty {
            shortCalendar = try ensureCalendar(id: request.shortCalendarId, title: shortName, color: orangeColor, allowCreateIfMissingId: true)
        } else {
            shortCalendar = projectCalendar
        }

        let projIDs = try await reminderIDs(in: projectCalendar)
        let shortIDs = shortCalendar.calendarIdentifier == projectCalendar.calendarIdentifier ? [] : (try await reminderIDs(in: shortCalendar))
        let allIDs = Array(Set(projIDs + shortIDs))
        let existing = allIDs.compactMap { store.calendarItem(withIdentifier: $0) as? EKReminder }
        let grouped = Dictionary(grouping: existing.filter { $0.url != nil }, by: { $0.url?.absoluteString ?? "" })
        let byId = Dictionary(uniqueKeysWithValues: existing.map { ($0.calendarItemIdentifier, $0) })

        var results: [RowResult] = []
        var seenMarkers = Set<String>()
        for row in rows {
            do {
                let isShort = (row.bucket == "short")
                let targetCal = isShort ? shortCalendar : projectCalendar
                let m = try marker(namespace: namespace, key: row.key)
                seenMarkers.insert(m.absoluteString)
                let matches = grouped[m.absoluteString] ?? []
                guard matches.count <= 1 else { throw BridgeError(message: "同一子任务存在重复关联，已跳过") }
                let reminder: EKReminder
                let isNew: Bool
                if let found = matches.first {
                    reminder = found
                    isNew = false
                } else if let rid = row.reminderId, let foundById = byId[rid] {
                    reminder = foundById
                    isNew = false
                } else {
                    guard row.reminderId == nil else { throw BridgeError(message: "关联待办已移除或移出同步列表，已保留插件任务") }
                    reminder = EKReminder(eventStore: store)
                    reminder.calendar = targetCal
                    reminder.url = m
                    isNew = true
                }

                // Bidirectional 3-way resolution: local change since last sync wins; otherwise accept Apple edit
                let remoteTitle = (reminder.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let finalTitle: String
                if isNew || row.lastTitle == nil || row.title != row.lastTitle || remoteTitle.isEmpty {
                    finalTitle = row.title
                } else {
                    finalTitle = remoteTitle
                }

                let (remoteDate, remoteTime) = formatDue(reminder.dueDateComponents)
                let finalDate: String
                let finalTime: String?
                if isNew || row.lastDate == nil || row.date != row.lastDate || remoteDate == nil {
                    finalDate = row.date
                } else {
                    finalDate = remoteDate!
                }
                if isNew || row.lastDate == nil || row.time != row.lastTime {
                    finalTime = row.time
                } else {
                    finalTime = remoteTime
                }

                let completion = isNew || row.lastCompleted == nil || row.completed != row.lastCompleted ? row.completed : reminder.isCompleted
                let due = try dueComponents(finalDate, time: finalTime)

                var changed = isNew
                if reminder.calendar.calendarIdentifier != targetCal.calendarIdentifier {
                    reminder.calendar = targetCal
                    changed = true
                }
                if reminder.url?.absoluteString != m.absoluteString {
                    reminder.url = m
                    changed = true
                }
                if reminder.title != finalTitle { reminder.title = finalTitle; changed = true }
                if reminder.notes != row.notes { reminder.notes = row.notes; changed = true }
                let oldDue = reminder.dueDateComponents
                if oldDue?.year != due.year || oldDue?.month != due.month || oldDue?.day != due.day || oldDue?.hour != due.hour || oldDue?.minute != due.minute {
                    reminder.dueDateComponents = due; changed = true
                }
                if row.key.hasPrefix("[\"quick-todo\",") {
                    let alarms = reminder.alarms ?? []
                    let hasDueAlarm = alarms.contains { $0.absoluteDate == nil && $0.structuredLocation == nil && $0.relativeOffset == 0 }
                    if finalTime != nil && !hasDueAlarm {
                        reminder.addAlarm(EKAlarm(relativeOffset: 0)); changed = true
                    } else if finalTime == nil && hasDueAlarm {
                        for alarm in alarms where alarm.absoluteDate == nil && alarm.structuredLocation == nil && alarm.relativeOffset == 0 {
                            reminder.removeAlarm(alarm); changed = true
                        }
                    }
                }
                if reminder.isCompleted != completion { reminder.isCompleted = completion; changed = true }
                if changed { try store.save(reminder, commit: true) }
                results.append(RowResult(key: row.key, reminderId: reminder.calendarItemIdentifier, completed: completion, title: finalTitle, date: finalDate, time: finalTime))
            } catch {
                results.append(RowResult(key: row.key, error: error.localizedDescription))
            }
        }

        // Collect Apple-side newly created reminders (no lrp-planner-reminder marker) in either synced list -> import as Obsidian quick-todo
        let markerPrefix = "lrp-planner-reminder://\(namespace.lowercased())/"
        var created: [CreatedReminder] = []
        for reminder in existing {
            let urlStr = reminder.url?.absoluteString ?? ""
            if urlStr.hasPrefix(markerPrefix) { continue }
            let title = (reminder.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if title.isEmpty { continue }
            let (dStr, tStr) = formatDue(reminder.dueDateComponents)
            created.append(CreatedReminder(
                reminderId: reminder.calendarItemIdentifier,
                title: title,
                date: dStr,
                time: tStr,
                completed: reminder.isCompleted,
                notes: reminder.notes
            ))
        }

        return Response(calendarId: projectCalendar.calendarIdentifier, shortCalendarId: shortCalendar.calendarIdentifier, rows: results, created: created)
    }
}

let app = NSApplication.shared
let delegate = BridgeDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
