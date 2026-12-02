"""Headless integration checks. Route only the Pages asset set and fake desk reads."""
import argparse
from contextlib import contextmanager
from itertools import permutations
import json
from mimetypes import guess_type
from pathlib import Path
import subprocess
from time import monotonic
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
// Freeze the recorded season's occupancy. Additional real arrivals must remain
// open in this fixture so historical position and claim checks stay reproducible.
const season=new Set([...JSON.parse(readFileSync('desk/kit.json')).seedIds,...history.map(row=>row.item_id)]);
const entries=readdirSync('runs').filter(file=>season.has(file.slice(0,-5))).filter(id=>/^g[0-9]{3}\\.json$/.test(id)).map(file=>({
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


def check_lifecycle(page, desk_items, index):
    chip = page.locator("[data-lane=g006]")
    dialog = page.locator("#lane-dialog")
    claim = dialog.get_by_role("link", name="Claim this spot")
    chip.press("Enter")
    expect(claim).to_have_attribute("href", "https://loopfunder.com/help-build/ghost-run?claim=g006")
    reads = {"index": [], "board": [], "activity": []}

    def hold(route):
        url = urlsplit(route.request.url)
        key = "index" if url.path.endswith("/index.json") else parse_qs(url.query)["action"][0]
        reads[key].append(route)

    def counts():
        return [len(reads[key]) for key in ("index", "board", "activity")]

    @contextmanager
    def desk_read():
        board_count, activity_count = len(reads["board"]), len(reads["activity"])
        yield
        # A browser request event can precede Playwright's route callback.
        deadline = monotonic() + 3
        while len(reads["board"]) == board_count or len(reads["activity"]) == activity_count:
            assert monotonic() < deadline, ("missing desk read", counts())
            page.wait_for_timeout(10)

    def events(*names):
        page.evaluate("names => names.forEach(name => window.dispatchEvent(new Event(name)))", names)

    def hidden(value):
        page.evaluate("""value => {
            Object.defineProperty(document, 'hidden', { configurable: true, value });
            document.dispatchEvent(new Event('visibilitychange'));
        }""", value)

    def board(items):
        reads["board"][-1].fulfill(json={"project": {"slug": "ghost-run", "state": "open"}, "items": items},
                                  headers={"Access-Control-Allow-Origin": "*"})

    def activity():
        reads["activity"][-1].fulfill(json={"cursor": "100", "events": [], "live": []},
                                     headers={"Access-Control-Allow-Origin": "*"})

    page.route("**/api/desk?**", hold)
    page.route("**/runs/index.json", hold)
    # Regaining focus while still visible revokes an already rendered link synchronously.
    with desk_read():
        events("blur", "focus", "focus")
        assert claim.count() == 0, "stale claim on visible focus return"
    expect(chip).to_have_attribute("data-state", "unconfirmed")
    board(desk_items)
    activity()
    expect(claim).to_have_count(1)
    assert counts() == [0, 1, 1], counts()
    reads["board"].clear()
    reads["activity"].clear()

    # The regular poll's index remains in flight across the focus return.
    with desk_read():
        page.clock.fast_forward(15100)
    expect(claim).to_have_count(1)
    without_lane = [row for row in desk_items if row["item_id"] != "g006"]
    board(without_lane)
    expect(page.locator("#dialog-state")).to_have_text("Lane study · no desk ticket")
    expect(claim).to_have_count(0)
    assert dialog.locator("img").evaluate("async img => {await img.decode(); return img.naturalWidth > 0}")
    activity()
    assert counts() == [1, 1, 1]

    # One visible focus return refreshes the desk, even with an outstanding index.
    assert page.evaluate("!document.hidden")
    with desk_read():
        events("blur", "focus", "focus", "focus")
    expect(chip).to_have_attribute("data-state", "unconfirmed")
    assert counts() == [1, 2, 2], counts()
    board(desk_items)
    reads["index"][0].fulfill(json=index)
    expect(claim).to_have_count(0)
    activity()
    expect(claim).to_have_attribute("href", "https://loopfunder.com/help-build/ghost-run?claim=g006")

    # Keep the same dialog open. Nothing may remain clickable on return while
    # the new board is held, including after the activity reply wins the race.
    with desk_read():
        events("blur", "focus")
    expect(claim).to_have_count(0)
    activity()
    expect(chip).to_have_attribute("data-state", "unconfirmed")
    board(without_lane)
    expect(chip).to_have_attribute("data-state", "study")
    assert counts() == [1, 3, 3], counts()

    with desk_read():
        events("blur", "focus")
    board(desk_items)
    activity()
    expect(claim).to_have_count(1)
    with desk_read():
        page.clock.fast_forward(15100)
    expect(claim).to_have_count(1)
    reads["board"][-1].fulfill(status=503, json={}, headers={"Access-Control-Allow-Origin": "*"})
    expect(page.locator("#dialog-state")).to_have_text("Desk availability unconfirmed")
    expect(claim).to_have_count(0)
    activity()
    reads["index"][-1].fulfill(json=index)
    assert counts() == [2, 5, 5], counts()

    # Hidden focus and repeated visibility/focus notifications must not start extra polls.
    events("blur")
    hidden(True)
    events("focus", "blur", "focus")
    page.clock.fast_forward(31000)
    assert counts() == [2, 5, 5], counts()
    with desk_read():
        hidden(False)
        events("focus", "focus", "pageshow")
    board(desk_items)
    reads["index"][-1].fulfill(json=index)
    activity()
    expect(claim).to_have_count(1)
    assert counts() == [3, 6, 6], counts()
    # Rapid genuine focus transitions also have a bounded request count.
    with desk_read():
        events(*(["blur", "focus"] * 15))
        expect(claim).to_have_count(0)
        page.clock.run_for(550)
    assert counts() == [3, 7, 7], counts()
    board(desk_items)
    activity()
    expect(claim).to_have_count(1)

    # Hiding between the focus event and its queued read cancels it.
    page.evaluate("""() => {
        window.dispatchEvent(new Event('blur'));
        window.dispatchEvent(new Event('focus'));
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
    }""")
    page.clock.fast_forward(15100)
    assert counts() == [3, 7, 7], counts()
    with desk_read():
        hidden(False)
    reads["index"][-1].fulfill(json=index)
    board(without_lane)
    activity()
    expect(chip).to_have_attribute("data-state", "study")
    assert counts() == [4, 8, 8], counts()

    page.unroute("**/api/desk?**", hold)
    page.unroute("**/runs/index.json", hold)
    page.keyboard.press("Escape")


def check_keyboard(page, desk_items, index):
    card = page.locator("[data-lane=g006]")
    dialog = page.locator("#lane-dialog")
    status = dialog.locator("#dialog-state")
    summary = dialog.locator("summary")
    claim = dialog.get_by_role("link", name="Claim this spot")
    destination = "https://loopfunder.com/help-build/ghost-run?claim=g006"
    navigations = []
    pending = {}
    # A 204 records a real keyboard navigation and keeps the dialog document.
    def navigate(route):
        assert route.request.is_navigation_request()
        navigations.append(route.request.url)
        route.fulfill(status=204)

    def hold(route):
        url = urlsplit(route.request.url)
        key = "index" if url.path.endswith("/index.json") else parse_qs(url.query)["action"][0]
        assert key not in pending, ("duplicate read", key)
        pending[key] = route

    def wait_reads(expected):
        deadline = monotonic() + 5
        while set(pending) != expected:
            assert monotonic() < deadline, ("missing reads", list(pending))
            page.wait_for_timeout(10)

    def refresh(focus_return=False):
        assert not pending
        if focus_return:
            page.evaluate("() => ['blur','focus'].forEach(type => window.dispatchEvent(new Event(type)))")
            expect(claim).to_have_count(0)
            page.clock.run_for(150)
        else:
            page.clock.fast_forward(15100)
        expected = {"activity", "board"} if focus_return else {"activity", "board", "index"}
        wait_reads(expected)

    def reply(key, *, items=None, project_state="open", failed=False, live=(), replacement_index=None):
        payload = {"board": {"project": {"slug": "ghost-run", "state": project_state},
                             "items": desk_items if items is None else items},
                   "activity": {"cursor": "1", "live": list(live), "events": []},
                   "index": replacement_index or index}[key]
        # Wait for the application to consume each fetch before releasing the next.
        before = page.evaluate("window.keyboardReplies")
        pending.pop(key).fulfill(status=503 if failed else 200, json=payload,
                                 headers={"Access-Control-Allow-Origin": "*"})
        page.wait_for_function("n => window.keyboardReplies > n", arg=before)

    def activate():
        before = len(navigations)
        with page.expect_response(lambda r: r.request.is_navigation_request()):
            page.keyboard.press("Enter")
        assert navigations[before:] == [destination], navigations

    def open_claim():
        expect(card).to_have_attribute("data-state", "open")
        card.press("Enter")
        expect(dialog.get_by_role("button", name="Close")).to_be_focused()
        page.keyboard.press("Tab")
        expect(summary).to_be_focused()
        page.keyboard.press("Tab")
        expect(claim).to_be_focused()

    def escape():
        page.keyboard.press("Escape")
        expect(dialog).not_to_be_visible()
        expect(card).to_be_focused()

    # The grid writes the selected card's state on every render, including an
    # unchanged index response. Observe that DOM write without changing the app.
    card.evaluate("""card => {
        window.keyboardReplies = 0;
        new MutationObserver(() => window.keyboardReplies++).observe(card,
            { attributes: true, attributeFilter: ['data-state'] });
    }""")
    page.route("**/help-build/**", navigate)
    page.route("**/api/desk?**", hold)
    page.route("**/runs/index.json", hold)
    try:
        for order in permutations(("board", "activity", "index")):
            open_claim()
            refresh()
            seen = set()
            for key in order:
                reply(key)
                seen.add(key)
                if len(seen & {"board", "activity"}) == 1:
                    expect(claim).to_have_count(0)
                    expect(status).to_be_focused()
                    before = len(navigations)
                    page.keyboard.press("Enter")
                    assert len(navigations) == before and dialog.is_visible()
                else:
                    expect(claim).to_be_focused()
            activate()
            escape()

        # Retain the same disclosure and its expanded contents while another
        # lane changes and the selected lane passes through the pending state.
        open_claim()
        page.keyboard.press("Shift+Tab")
        page.keyboard.press("Enter")
        original = summary.element_handle()
        refresh()
        reply("activity", live=[{"item_id": "g018", "state": "claimed"}])
        reply("index")
        reply("board")
        expect(summary).to_be_focused()
        assert original.evaluate("node => node === document.activeElement && node.parentElement.open")
        page.keyboard.press("Tab")
        expect(claim).to_be_focused()

        for move in (False, True):
            refresh(focus_return=True)
            expect(status).to_be_focused()
            if move:
                page.keyboard.press("Tab")
                expect(summary).to_be_focused()
            reply("activity")
            expect(claim).to_have_count(0)
            reply("board")
            if move:
                expect(summary).to_be_focused()
                page.keyboard.press("Tab")
            expect(claim).to_be_focused()
            activate()

        # Returning from another browsing context with an explicit choice of
        # focus produces trusted window events. Preserve the chosen disclosure.
        dialog.evaluate("""dialog => {
            window.keyboardFocusEvents = [];
            for (const type of ['blur','focus'])
                window.addEventListener(type, e => keyboardFocusEvents.push([e.type, e.isTrusted, document.hidden]));
            const frame = document.createElement('iframe');
            frame.srcdoc = '<input aria-label="Local focus probe">';
            dialog.append(frame);
        }""")
        dialog.frame_locator("iframe").locator("input").focus()
        summary.focus()
        assert page.evaluate("keyboardFocusEvents") == [["blur", True, False], ["focus", True, False]]
        expect(claim).to_have_count(0)
        expect(summary).to_be_focused()
        wait_reads({"board", "activity"})
        reply("board")
        reply("activity")
        expect(summary).to_be_focused()
        dialog.locator("iframe").evaluate("frame => frame.remove()")
        page.keyboard.press("Tab")
        expect(claim).to_be_focused()

        # Each definitive withdrawal cancels automatic return. A later open
        # lane can still be reached deliberately from the dialog.
        missing = [row for row in desk_items if row["item_id"] != "g006"]
        ticket = next(row for row in desk_items if row["item_id"] == "g006")
        close = dialog.get_by_role("button", name="Close")
        cases = [
            ("board", {"items": missing}, "study"),
            ("board", {"items": missing + [dict(ticket, state="taken")]}, "claimed"),
            ("board", {"items": missing + [dict(ticket, live_agents=1)]}, "claimed"),
            ("board", {"items": missing + [dict(ticket, detail=dict(ticket["detail"], preview="other.svg"))]}, "unconfirmed"),
            ("board", {"items": "malformed"}, "unconfirmed"),
            ("board", {"project_state": "paused"}, "unconfirmed"),
            ("board", {"failed": True}, "unconfirmed"),
            ("activity", {"failed": True}, "unconfirmed"),
            ("activity", {"live": [{"item_id": "g006", "state": "claimed"}]}, "claimed"),
        ]
        for denied_first in (True, False):
            for key, change, expected in cases:
                refresh()
                other = "activity" if key == "board" else "board"
                moved = not denied_first and expected == "study"
                if not denied_first:
                    reply(other)
                    expect(claim).to_have_count(0)
                    expect(status).to_be_focused()
                    if moved:
                        page.keyboard.press("Shift+Tab")
                        expect(close).to_be_focused()
                reply(key, **change)
                expect(card).to_have_attribute("data-state", expected)
                expect(dialog.locator("a")).to_have_count(0)
                target = close if moved else summary
                expect(target).to_be_focused()
                if not moved:
                    opened = summary.evaluate("s => s.parentElement.open")
                    page.keyboard.press("Enter")
                    assert summary.evaluate("s => s.parentElement.open") != opened
                reply("index")
                if other in pending:
                    reply(other)
                expect(target).to_be_focused()
                if change.get("failed") or change.get("project_state") == "paused" or change.get("items") == "malformed":
                    page.clock.fast_forward(15100)
                    wait_reads({"index"})
                    reply("index")
                refresh()
                reply("activity")
                reply("board")
                reply("index")
                expect(claim).to_have_attribute("href", destination)
                expect(target).to_be_focused()
                if moved:
                    page.keyboard.press("Tab")
                    expect(summary).to_be_focused()
                page.keyboard.press("Tab")
                expect(claim).to_be_focused()
                activate()

        # A fresh published tape replaces the requirements disclosure. The
        # dialog's persistent Close button keeps a keyboard exit available.
        source_run = index["runs"][0]
        page.route("**/thumbs/g006.svg", lambda route: route.fulfill(
            content_type="image/svg+xml", path=ROOT / "thumbs" / (source_run["id"] + ".svg")))
        built = dict(index, runs=index["runs"] + [dict(source_run, id="g006")])
        for focus, first in (("status", "board"), ("disclosure", "activity"),
                             ("disclosure", "board"), ("close", "activity")):
            refresh()
            reply(first)
            expect(status).to_be_focused()
            if focus == "disclosure":
                page.keyboard.press("Tab")
                expect(summary).to_be_focused()
                summary.press("Enter")
            elif focus == "close":
                page.keyboard.press("Shift+Tab")
                expect(close).to_be_focused()
            reply("index", replacement_index=built)
            expect(close).to_be_focused()
            reply("board" if first == "activity" else "activity")
            expect(close).to_be_focused()
            expect(dialog.get_by_role("button", name="View race")).to_be_visible()
            assert dialog.locator("img").evaluate("async img => {await img.decode(); return img.naturalWidth > 0}")
            page.keyboard.press("Enter")
            expect(dialog).not_to_be_visible()
            expect(card).to_be_focused()
            if focus != "close":
                refresh()
                reply("index")
                reply("activity")
                reply("board")
                open_claim()
        print(f"{page.viewport_size['width']}px keyboard passed: six reply orders, disclosure focus, "
              f"window returns, both orders of nine denials and four publication transitions; {len(navigations)} intercepted Enter navigations")
    finally:
        page.unroute("**/thumbs/g006.svg")
        page.unroute("**/runs/index.json", hold)
        page.unroute("**/api/desk?**", hold)
        page.unroute("**/help-build/**", navigate)


def check(browser, width, packed, lifecycle_only=False):
    context = browser.new_context(viewport={"width": width, "height": 900}, has_touch=width == 375, reduced_motion="reduce")
    errors, faults, calls, timeline_reads, presence_reads = [], [], [], [], []
    run = next(r for r in packed["runs"] if r["id"] == "g004")
    lane = next(r for r in packed["lanes"] if r["id"] == "g004")
    partial = dict(packed, runs=[r for r in packed["runs"] if r != run], open=packed["open"] + [lane])
    index = partial
    activity = dict(now="2026-12-01T17:00:00Z", cursor="0", events=[], live=[])
    online = True
    timeline_online = True

    desk_items = [{**json.loads((ROOT / ("desk/items/" + lane["id"] + ".json")).read_text()), "state":"open", "live_agents":0}
                  for lane in packed["lanes"] if not lane.get("reserved") and int(lane["id"][1:]) < 100]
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
                if query.get("action") == ["board"]:
                    return route.fulfill(json={"project":{"slug":"ghost-run","state":"open"},"items":desk_items}, headers=cors) if online else route.abort()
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
        expect(page.locator("[data-lane]")).to_have_count(len(packed["lanes"]))
        expect(page.locator("#world-lanes [data-state=built]")).to_have_count(len(partial["runs"]))
        check_keyboard(page, desk_items, index)
        page.goto(SITE)
        check_lifecycle(page, desk_items, index)
        assert not faults and not errors, (faults, errors)
        if lifecycle_only:
            return
        page.goto(SITE)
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
            assert card.locator("img").evaluate("async img => { await img.decode(); return img.naturalWidth > 0 }")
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
        page.locator("[data-lane=g018]").scroll_into_view_if_needed()
        page.mouse.move(0, 0)
        page.locator("[data-lane=g018]").focus()
        page.clock.run_for(1200)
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
        page.evaluate("() => ['blur', 'focus'].forEach(type => window.dispatchEvent(new Event(type)))")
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
        expect(tape).to_have_attribute("data-state", "unconfirmed")
        expect(page.locator("#run-list li")).to_have_count(len(packed["runs"]) - 1)
        page.get_by_role("button", name="Return to live").click()
        expect(tape).to_have_attribute("data-state", "open")
        # A planned lane stays browsable throughout the operator import and
        # stops offering a reservation as soon as the desk stops offering it.
        expansion = next((row for row in packed["lanes"] if row["id"] == "g299"), None)
        if expansion:
            chip = page.locator("[data-lane=g299]")
            chip.press("Enter")
            dialog = page.locator("#lane-dialog")
            claim = dialog.get_by_role("link", name="Claim this spot")
            expect(dialog).to_contain_text("no desk ticket")
            expect(claim).to_have_count(0)
            assert dialog.locator("img").evaluate("async i => { await i.decode(); return i.naturalWidth > 0 }")
            ticket = {**json.loads((ROOT / "desk/items/g299.json").read_text()), "state":"open", "live_agents":0}
            desk_items.append(ticket)
            page.clock.fast_forward(15100)
            expect(claim).to_have_attribute("href","https://loopfunder.com/help-build/ghost-run?claim=g299")
            ticket["live_agents"] = 1
            page.clock.fast_forward(15100)
            expect(claim).to_have_count(0)
            expect(chip).to_have_attribute("data-state","claimed")
            ticket["live_agents"] = 0
            ticket["title"] = "Updated commission"
            page.clock.fast_forward(15100)
            expect(chip).to_have_attribute("data-state","unconfirmed")
            expect(claim).to_have_count(0)
            ticket["title"] = expansion["title"]
            page.clock.fast_forward(15100)
            expect(claim).to_have_count(1)
            online = False
            page.clock.fast_forward(15100)
            expect(claim).to_have_count(0)
            expect(chip).to_have_attribute("data-state","unconfirmed")
            online = True
            desk_items.remove(ticket)
            page.clock.fast_forward(31000)
            expect(chip).to_have_attribute("data-state","study")
            expect(claim).to_have_count(0)
            assert dialog.locator("img").evaluate("async i => { await i.decode(); return i.naturalWidth > 0 }")
        assert not faults, faults
        assert not errors, errors
    finally:
        context.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--chromium", help="Path to an installed headless Chromium executable")
    parser.add_argument("--single-process", action="store_true")
    parser.add_argument("--lifecycle-only", action="store_true")
    args = parser.parse_args()
    packed = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", PACK], cwd=ROOT))
    with sync_playwright() as driver:
        for width in (375, 1440):
            browser = driver.chromium.launch(headless=True, executable_path=args.chromium,
                args=["--single-process", "--no-zygote", "--disable-gpu"] if args.single_process else [])
            try:
                check(browser, width, packed, args.lifecycle_only)
                print(f"{width}px passed")
            finally:
                browser.close()
