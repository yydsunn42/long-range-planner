"""Build the local EventKit helper. No task data or calendar writes."""
from pathlib import Path
import plistlib
import subprocess
import os
import platform

src = Path(__file__).resolve().parent
app = src / 'LrpRemindersBridge.app'
contents = app / 'Contents'
binary = contents / 'MacOS' / 'LrpRemindersBridge'
binary.parent.mkdir(parents=True, exist_ok=True)
info = {
    'CFBundleIdentifier': 'local.long-range-planner.reminders-bridge',
    'CFBundleName': 'Long Range Planner 提醒事项连接',
    'CFBundleDisplayName': 'Long Range Planner 提醒事项连接',
    'CFBundleExecutable': binary.name,
    'CFBundlePackageType': 'APPL',
    'CFBundleVersion': '1',
    'CFBundleShortVersionString': '1.0',
    'LSMinimumSystemVersion': '14.0',
    'LSUIElement': True,
    'NSRemindersFullAccessUsageDescription': '将有日期的项目任务和轻待办同步到提醒事项，并双向同步完成状态。不会导入其他待办。',
    'NSCalendarsFullAccessUsageDescription': '读取并双向同步苹果日历中的日程时间块与彩色分类到安卓日序，用于统计与跨端编辑。',
}
(contents / 'Info.plist').write_bytes(plistlib.dumps(info))
# The installed default SDK is newer than this machine's Swift 6.3 compiler.
sdk = os.environ.get('SDKROOT') or '/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk'
if not Path(sdk).exists():
    sdk = subprocess.check_output(['xcrun', '--show-sdk-path'], text=True).strip()
subprocess.run(['xcrun', 'swiftc', '-swift-version', '6', '-O', '-sdk', sdk,
    '-target', f'{platform.machine()}-apple-macos14.0', '-module-cache-path', '/private/tmp/lrp-swift-module-cache',
    str(src / 'apple-reminders-bridge.swift'), '-o', str(binary)], check=True)
subprocess.run(['codesign', '--force', '--sign', '-', '--identifier', info['CFBundleIdentifier'], str(app)], check=True)
print(app)
