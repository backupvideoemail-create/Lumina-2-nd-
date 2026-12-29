"""Drive the installed app with adb and save real screenshots plus UI dumps."""
import pathlib
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

OUT = pathlib.Path(sys.argv[1])
OUT.mkdir(exist_ok=True)
PKG = "com.aiprimestudio.app"


def adb(*args, check=True):
    return subprocess.run(["adb", *args], capture_output=True, check=check).stdout


def shell(cmd, check=True):
    return adb("shell", cmd, check=check).decode(errors="replace")


def nodes():
    shell("uiautomator dump /sdcard/ui.xml", check=False)
    xml = adb("exec-out", "cat", "/sdcard/ui.xml", check=False).decode(errors="replace")
    try:
        return xml, list(ET.fromstring(xml).iter("node"))
    except ET.ParseError:
        return xml, []


def tap_text(label):
    for node in nodes()[1]:
        if label in (node.get("text"), node.get("content-desc")):
            x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds")))
            shell(f"input tap {(x1 + x2) // 2} {(y1 + y2) // 2}")
            return True
    print(f"not found: {label}")
    return False


def shot(name, wait=8):
    time.sleep(wait)
    # Dismiss a system "isn't responding" dialog if the emulator shows one.
    if any("isn't responding" in (n.get("text") or "") for n in nodes()[1]):
        tap_text("Wait")
        time.sleep(5)
    (OUT / f"{name}.png").write_bytes(adb("exec-out", "screencap", "-p"))
    (OUT / f"{name}.xml").write_text(nodes()[0])
    print(f"saved {name}")


def swipe_up():
    shell("input swipe 540 1500 540 700 600")


# 9:16 portrait, and a clean status bar without personal notifications.
shell("wm size 1080x1920")
shell("wm density 420")
shell("settings put global window_animation_scale 0")
shell("settings put global sysui_demo_allowed 1")
demo = "am broadcast -a com.android.systemui.demo -e command "
for part in ("enter", "clock -e hhmm 1000", "battery -e level 100 -e plugged false",
             "network -e wifi show -e level 4 -e mobile hide", "notifications -e visible false"):
    shell(demo + part)

shell(f"monkey -p {PKG} -c android.intent.category.LAUNCHER 1")
time.sleep(30)
tap_text("Allow")
shot("01-home", wait=15)
swipe_up()
shot("02-templates-a", wait=10)
swipe_up()
shot("03-templates-b", wait=10)
swipe_up()
shot("04-templates-c", wait=10)
for tab, name in (("Studio", "05-studio"), ("Avatar", "06-avatar"),
                  ("VIP Access", "07-plans")):
    tap_text(tab)
    shot(name)
swipe_up()
shot("08-plans-more")
swipe_up()
swipe_up()
shot("09-plans-bottom")
(OUT / "activity.txt").write_text(shell("dumpsys activity activities | grep -i resumed", check=False))
