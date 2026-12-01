"""Headless integration checks. Route only the Pages asset set and fake desk reads."""
import argparse
import json
from mimetypes import guess_type
from pathlib import Path
import subprocess
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SITE = "http://localhost/ghost-run/"
RECORDING = json.loads((ROOT / "test/fixtures/league-history.json").read_text())
# Invoke the public index formatter in memory. A clean checkout has no generated index.
PACK = """
import {readFileSync,readdirSync} from 'node:fs';
import {buildRunsIndex} from './tools/registry/registry-format.mjs';
const history=JSON.parse(readFileSync('test/fixtures/league-history.json')).timeline.items;
const entries=readdirSync('runs').filter(id=>/^g[0-9]{3}\\.json$/.test(id)).map(file=>({
  file,text:readFileSync('runs/'+file),credit:history.find(r=>r.item_id+'.json'===file&&!r.removed_at)?.handle||'Loopfunder'
}));
const {index,skipped}=buildRunsIndex(entries);
if(skipped.length)throw Error(JSON.stringify(skipped));
console.log(JSON.stringify(index));
"""
FAKE_PRESENCE = """
export async function join(project,opts) {
  if(project!=='ghost-run')throw Error('wrong project');
  window.joins=(window.joins||0)+1;
  opts.onChange({enabled:true,count:2,selfKey:'me',visitors:[
    {key:'me',x:40,y:0,slot:'g001'}, {key:'other',x:90,y:1,slot:'g018'}]});
  return {active:true,move(p){window.lastPoint=p},leave(){window.leaves=(window.leaves||0)+1}};
}
"""


def check(browser, width, packed):
    context = browser.new_context(viewport={"width": width, "height": 900}, has_touch=width == 375, reduced_motion="reduce")
    errors, faults, calls, timeline_reads, presence_reads = [], [], [], [], []
    run = next(r for r in packed["runs"] if r["id"] == "g004")
    lane = next(r for r in packed["lanes"] if r["id"] == "g004")
    partial = dict(packed, runs=[r for r in packed["runs"] if r != run], open=packed["open"] + [lane])
    index = partial
    activity = dict(now="2026-12-01T17:00:00Z", cursor="0", events=[], live=[])
    online = True
    timeline_online = True

    def serve(route):
        nonlocal activity
        url = urlsplit(route.request.url)
        if route.request.method != "GET":
            faults.append(route.request.method)
            return route.abort()
        if route.request.url.startswith(SITE):
            name = url.path.removeprefix("/ghost-run/") or "index.html"
            if name == "runs/index.json":
                return route.fulfill(json=index)
            if name == "index.html" or name.split("/")[0] in {"src", "courses", "runs", "thumbs"}:
                path = ROOT / name
                if path.is_file():
                    return route.fulfill(body=path.read_bytes(), content_type=guess_type(name)[0])
        if url.netloc == "loopfunder.com":
            query = parse_qs(url.query)
            cors = {"Access-Control-Allow-Origin": "*"}
            if url.path == "/js/world-presence.js":
                presence_reads.append(1)
                return route.fulfill(body=FAKE_PRESENCE, content_type="text/javascript", headers=cors)
            if query.get("project") == ["ghost-run"] and url.path == "/api/desk":
                if query.get("action") == ["activity"]:
                    calls.append(query)
                    return route.fulfill(json=activity, headers=cors) if online else route.abort()
                if query.get("action") == ["timeline"]:
                    timeline_reads.append(1)
                    return route.fulfill(json=RECORDING["timeline"], headers=cors) if timeline_online else route.abort()
        faults.append(route.request.url)
        route.abort()

    try:
        context.route("**/*", serve)
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.clock.install()
        page.goto(SITE)
        page.wait_for_selector("#watch:not([disabled])")
        expect(page.locator("[data-lane]")).to_have_count(34)
        expect(page.locator("#world-lanes [data-state=built]")).to_have_count(len(partial["runs"]))
        assert not presence_reads
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        for ident, tier, effort in [("g006", "starter", 6), ("g018", "standard", 12), ("g030", "showcase", 20)]:
            slot = page.locator(f"[data-lane={ident}]")
            slot.focus()
            slot.press("Enter")
            card = page.locator("#lane-dialog")
            expect(card).to_be_visible()
            expect(card).to_contain_text(tier)
            expect(card).to_contain_text(f"{effort} min")
            expect(card.get_by_role("link", name="Claim this spot")).to_have_attribute("href", "https://loopfunder.com/help-build/ghost-run?claim=" + ident)
            assert card.locator("img").evaluate("img => img.complete && img.naturalWidth > 0")
            expect(card).to_contain_text("How it works")
            page.keyboard.press("Escape")
            expect(slot).to_be_focused()

        # Hit the actual course flag too. At the start the camera is at x=0.
        page.locator('#courses a[href="#course-switchyard"]').click()
        expect(page.locator("#course-name")).to_have_text("Switchyard")
        track = page.locator("#track")
        dimensions = track.evaluate("e => [e.clientWidth,e.clientHeight]")
        course_length = json.loads((ROOT / "courses/switchyard.json").read_text())["finish"]
        ids = sorted(l["id"] for l in packed["lanes"] if l["course"] == "switchyard")
        unit = 2.1 if dimensions[0] < 520 else min(3.6, dimensions[0] / 240)
        flag = {"x": round(30 + (ids.index("g004") + 0.5) * course_length / len(ids) * unit),
                "y": round(dimensions[1] * 0.73) - 62}
        if width == 375:
            track.tap(position=flag)
        else:
            track.hover(position=flag)
            expect(track).to_have_attribute("title", "G004 · Open lane")
            track.click(position=flag)
        expect(page.locator("#dialog-title")).to_have_text(lane["title"])
        expect(page.locator("#lane-dialog a")).to_have_attribute("href", "https://loopfunder.com/help-build/ghost-run?claim=g004")
        page.keyboard.press("Escape")

        page.get_by_role("button", name="Show visitors").click()
        expect(page.locator("#people-count")).to_have_text("2 people here")
        expect(page.locator(".visited")).to_have_count(1)
        page.locator("[data-lane=g018]").focus()
        page.wait_for_function("window.lastPoint?.slot === 'g018' && window.lastPoint.y === 1 && window.lastPoint.x > 0")
        page.get_by_role("button", name="Hide visitors").click()
        expect(page.locator(".visited")).to_have_count(0)
        assert page.evaluate("window.leaves") == 1

        tape = page.locator("[data-lane=g004]")
        def poll(cursor, state=None, kind=None):
            nonlocal activity
            row = dict(item_id="g004", title=lane["title"], handle="~ada")
            activity = dict(now="2026-12-01T18:00:00Z", cursor=str(cursor),
                            live=[dict(row, state=state, since="2026-12-01T17:59:40Z")] if state else [],
                            events=[dict(row, kind=kind, seq=cursor, at="2026-12-01T18:00:00Z")] if kind else [])
            page.clock.fast_forward(15010)

        poll(1, "claimed", "claimed")
        expect(tape).to_have_attribute("data-state", "claimed")
        tape.focus()
        expect(page.locator("#lane-tip")).to_contain_text("Claimed by ~ada")
        tape.press("Enter")
        expect(page.locator("#lane-dialog a")).to_have_count(0)
        for cursor, state in enumerate(("submitted", "checked", "agreeing"), 2):
            poll(cursor, state)
            expect(page.locator("#dialog-state")).to_have_text("Being checked · ~ada")
            expect(tape).to_have_attribute("data-state", state)
        assert tape.evaluate("e=>getComputedStyle(e).animationName") == "none"
        poll(5, kind="released")
        expect(page.locator("#lane-dialog a")).to_have_count(1)
        poll(6, kind="accepted")
        expect(page.locator("#dialog-state")).to_contain_text("awaiting published tape")
        expect(page.locator("#run-list a[href='#g004']")).to_have_count(0)
        index = packed
        poll(7)
        expect(page.locator("#dialog-state")).to_have_text("Placed by ~ada")
        expect(page.locator("#activity-list")).to_contain_text("Placed by ~ada")
        page.locator("#lane-dialog").get_by_role("button", name="View race").click()
        expect(page.locator("#record")).to_contain_text(run["title"])
        page.locator("#watch").click()
        page.locator("#pause").click()
        expect(page.locator("#pause")).to_have_text("Resume")
        poll(8, kind="removed")
        expect(tape).to_have_attribute("data-state", "open")
        expect(page.locator("#run-list a[href='#g004']")).to_have_count(0)
        assert any(q.get("since") == ["7"] for q in calls)
        index = partial
        poll(9)
        expect(page.locator("#record")).not_to_contain_text(run["title"])
        online = False
        index = packed
        poll(10)
        expect(tape).to_have_attribute("data-state", "built")
        expect(page.locator("#run-list a[href='#g004']")).to_have_count(1)
        tape.click()
        expect(page.locator("#record")).to_contain_text(run["title"])

        replay = page.get_by_role("link", name="Replay league history")
        replay.click()
        slider = page.locator("#history-step")
        expect(slider).to_be_enabled()
        assert slider.input_value() == "0"
        expect(page.locator("#run-list li")).to_have_count(0)
        expect(page.locator("#watch")).to_be_disabled()
        paused_calls = len(calls)
        page.clock.fast_forward(30000)
        assert len(calls) == paused_calls
        steps = int(slider.get_attribute("max"))
        # Four undated published tapes, followed by the historical first g004.
        slider.focus()
        for _ in range(5):
            slider.press("ArrowRight")
        expect(tape).to_have_attribute("data-state", "historical")
        expect(page.locator("#run-list a[href='#g004']")).to_have_count(0)
        tape.click()
        expect(page.locator("#lane-dialog")).to_contain_text("earlier tape")
        expect(page.locator("#lane-dialog img")).to_have_count(0)
        page.keyboard.press("Escape")
        slider.press("ArrowRight")
        expect(tape).to_have_attribute("data-state", "empty")
        slider.press("ArrowRight")
        expect(tape).to_have_attribute("data-state", "built")
        expect(page.locator("#history-caption")).to_contain_text("Dec 1, 2026 UTC")
        for speed in ("1", "4", "16"):
            page.locator("#history-speed").select_option(speed)
        page.locator("#history-speed").select_option("1")
        slider.press("Home")
        page.locator("#history-play").click()
        expect(page.locator("#history-play")).to_have_text("Pause")
        page.locator("#history-play").click()
        expect(page.locator("#history-play")).to_have_text("Play")
        slider.press("End")
        assert int(slider.input_value()) == steps
        expect(page.locator("#run-list li")).to_have_count(len(packed["runs"]))
        page.get_by_role("button", name="Return to live").click()
        expect(replay).to_be_focused()
        expect(page.locator("#record")).to_contain_text(run["title"])
        assert "replay=1" not in page.url
        page.emulate_media(reduced_motion="no-preference")
        replay.click()
        expect(page.locator("#history-play")).to_have_text("Pause")
        page.clock.run_for(3500)
        expect(page.locator("#history-play")).to_have_text("Play again")
        assert len(timeline_reads) == 1
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.emulate_media(reduced_motion="reduce")
        timeline_online = False
        page.goto(SITE + "?replay=1")
        expect(slider).to_be_enabled()
        expect(page.locator("#history-source")).to_contain_text("dates unavailable")
        expect(page.locator("#history-play")).to_have_text("Play")
        assert slider.input_value() == "0"
        page.get_by_role("button", name="Return to live").click()
        expect(page.locator("#world-lanes [data-state=built]")).to_have_count(len(packed["runs"]))
        # A direct link must also honor live removals ahead of Pages at its end.
        online = True
        timeline_online = True
        activity = dict(cursor="11", now="2026-12-01T18:00:00Z", live=[], events=[
            dict(item_id="g004", title=lane["title"], handle="~ada", seq=11, kind="removed", at="2026-12-01T18:00:00Z")])
        page.goto(SITE + "?replay=1")
        expect(slider).to_be_enabled()
        slider.press("End")
        expect(tape).to_have_attribute("data-state", "open")
        expect(page.locator("#run-list li")).to_have_count(len(packed["runs"]) - 1)
        page.get_by_role("button", name="Return to live").click()
        expect(tape).to_have_attribute("data-state", "open")
        assert not faults, faults
        assert not errors, errors
    finally:
        context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--chromium", help="Path to an installed headless Chromium executable")
    parser.add_argument("--single-process", action="store_true")
    args = parser.parse_args()
    packed = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", PACK], cwd=ROOT))
    with sync_playwright() as driver:
        for width in (375, 1440):
            browser = driver.chromium.launch(headless=True, executable_path=args.chromium,
                args=["--single-process", "--no-zygote", "--disable-gpu"] if args.single_process else [])
            try:
                check(browser, width, packed)
                print(f"{width}px passed")
            finally:
                browser.close()
