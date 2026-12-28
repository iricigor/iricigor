import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { createHash } from "node:crypto";
import { parseSource, discoverSources, collectPages, loadWork } from "./github.mjs";
import { startServer } from "./server.mjs";
import { issueSessionOpener } from "./sessions.mjs";

const pageInfo = { hasNextPage: false, endCursor: null };
const connection = nodes => ({ nodes, pageInfo });
const source = "https://github.example.com/acme/widget";
const config = { source, scope: "assigned", itemKinds: "issues", taskLabel: "" };
function issue(id, login = "viewer") {
    return {
        id, number: Number(id.replace(/\D/g, "")) || 1, title: `Issue ${id}`, body: "Network probe",
        url: `${source}/issues/${id}`, state: "OPEN", repository: { nameWithOwner: "acme/widget" },
        parent: null, labels: connection([{ name: "task", color: "123456" }]),
        assignees: connection(login ? [{ login }] : []),
    };
}
function fixtureRun(rows, { project = false, view, events = [], children = [] } = {}) {
    return async (host, query) => {
        assert.equal(host, "github.example.com");
        assert(!query.includes("mutation"));
        if (query.includes("viewer")) return { viewer: { login: "viewer" } };
        if (query.includes("timelineItems")) return { node: { timelineItems: connection(events) } };
        if (query.includes("subIssues(")) return { node: { subIssues: { ...connection(children), totalCount: children.length } } };
        if (project) return { organization: { projectV2: { title: "Work", view, items: connection(rows) } } };
        return { repository: { issues: connection(rows) } };
    };
}

test("parses repository and org/user Project context without fixed identities", () => {
    assert.equal(parseSource(`${source}.git`).url, source);
    assert.equal(parseSource("https://github.example.com/orgs/acme/projects/12/views/3").ownerKind, "organization");
    assert.equal(parseSource("https://github.com/users/someone/projects/8").number, 8);
    for (const invalid of ["http://github.com/a/b", "https://user:token@github.com/a/b", "https://github.com:123/a/b",
        "https://github.com/a/b?token=bad", "https://github.com/a/b/issues/1", "https://github.com/orgs/a/projects/0"]) {
        assert.throws(() => parseSource(invalid));
    }
});

test("discovers distinct remote candidates and never guesses a Project or SSH alias host", async () => {
    const result = await discoverSources("X:\\checkout", async () => ({ stdout:
        "origin https://github.com/a/b.git (fetch)\nupstream https://github.com/c/d.git (fetch)\nssh git@work-alias:a/b.git (fetch)\n" }));
    assert.deepEqual(result.sources, ["https://github.com/a/b", "https://github.com/c/d"]);
    assert.match(result.notice, /none was selected/);
    const unavailable = await discoverSources();
    assert.deepEqual(unavailable.sources, []);
});

test("pagination rejects missing, inaccessible and repeated-cursor results", async () => {
    await assert.rejects(collectPages(async () => null, "Items"), /incomplete/);
    await assert.rejects(collectPages(async () => connection([null]), "Items"), /inaccessible/);
    await assert.rejects(collectPages(async () => ({
        nodes: [], pageInfo: { hasNextPage: true, endCursor: "repeat" },
    }), "Items"), /did not advance/);
    const cursors = [];
    assert.deepEqual(await collectPages(async cursor => {
        cursors.push(cursor);
        return cursor ? connection([2]) : { nodes: [1], pageInfo: { hasNextPage: true, endCursor: "next" } };
    }, "Items"), [1, 2]);
    assert.deepEqual(cursors, [undefined, "next"]);
});

test("assigned issues and all repository issues have distinct exact row sets", async () => {
    const rows = [issue("1"), issue("2", "other"), issue("3", "")];
    const assigned = await loadWork(config, fixtureRun(rows));
    assert.deepEqual(assigned.items.map(row => row.id), ["1"]);
    assert.equal(assigned.scope, "assigned");
    assert.equal(assigned.items[0].status, "No Project status");
    const all = await loadWork({ ...config, scope: "all" }, fixtureRun(rows));
    assert.deepEqual(all.items.map(row => row.id), ["1", "2", "3"]);
    assert.equal(all.scope, "all");
    assert(!all.scopeText.includes("Any assignee"));
    assert(!assigned.scopeText.includes("Assigned to"));
});

test("exact optional task label filtering does not classify every issue as a task", async () => {
    const bug = issue("2"); bug.labels = connection([{ name: "bug", color: "111111" }]);
    const result = await loadWork({ ...config, scope: "all", taskLabel: "task" }, fixtureRun([issue("1"), bug]));
    assert.deepEqual(result.items.map(row => row.id), ["1"]);
    assert.match(result.scopeText, /Issues labeled task/);
});

test("Project work preserves all repositories, PR states and explicit view constraints", async () => {
    const projectSource = "https://github.example.com/orgs/acme/projects/12";
    const rows = [issue("1"), { ...issue("2"), __typename: "PullRequest", repository: { nameWithOwner: "other/repo" }, isDraft: true }];
    const entries = rows.map(row => ({
        isArchived: false, content: { __typename: "Issue", ...row },
        fieldValues: connection([{ name: "Doing", field: { name: "Custom status" } }]),
    }));
    entries.push({ content: null }, { content: { __typename: "DraftIssue" } });
    const result = await loadWork({ ...config, source: projectSource, itemKinds: "work" }, fixtureRun(entries, { project: true }));
    assert.equal(result.items.length, 2);
    assert.equal(result.items[1].repository.nameWithOwner, "other/repo");
    assert.equal(result.items[1].isDraft, true);
    assert.equal(result.unavailable, 1);
    assert.equal(result.omitted, 1);
    assert.match(result.scopeText, /All Project repositories/);
    assert.equal(result.items[0].labels[1].name, "Custom status: Doing");
    await assert.rejects(loadWork({ ...config, source: `${projectSource}/views/2` }, fixtureRun([], {
        project: true, view: { filter: "assignee:@me", layout: "TABLE_LAYOUT", groupByFields: { nodes: [] }, sortByFields: { totalCount: 0 } },
    })), /Unsupported saved view/);
});

test("linked PRs retain merged/draft states, ignore mere mentions and remove disconnected associations", async () => {
    const pull = { id: "p1", number: 7, state: "MERGED", isDraft: false, url: `${source}/pull/7`, title: "Fix" };
    const result = await loadWork(config, fixtureRun([issue("1")], { events: [
        { __typename: "ConnectedEvent", subject: pull },
        { __typename: "DisconnectedEvent", subject: pull },
        { __typename: "CrossReferencedEvent", willCloseTarget: false, source: pull },
        { __typename: "CrossReferencedEvent", willCloseTarget: true, source: { ...pull, id: "p2", isDraft: true, state: "OPEN" } },
    ] }));
    assert.equal(result.items[0].pulls.length, 1);
    assert.equal(result.items[0].pulls[0].isDraft, true);
});

test("native parent totals include all direct children independent of assignment and row filters", async () => {
    const child = issue("1");
    child.parent = { id: "parent", number: 10, title: "Parent", url: `${source}/issues/10` };
    const result = await loadWork(config, fixtureRun([child], { children: [
        { id: "1", state: "OPEN" }, { id: "closed-outside-source", state: "CLOSED" },
    ] }));
    assert.deepEqual(result.items[0].parent.summary, { total: 2, done: 1 });
});

test("incomplete metadata and changed accounts fail instead of silently filtering or switching identity", async () => {
    const row = issue("1");
    row.assignees.pageInfo = { hasNextPage: true };
    await assert.rejects(loadWork(config, fixtureRun([row])), /incomplete/);
    await assert.rejects(loadWork({ ...config, accountLogin: "previous" }, fixtureRun([])), /account changed/);
    await assert.rejects(loadWork({ ...config, itemKinds: "work" }, fixtureRun([])), /Project/);
});

test("mywork slash command routes through runtime with isolated explicit-source identities", async () => {
    const manifest = JSON.parse(await readFile(new URL("extension.json", import.meta.url), "utf8"));
    const code = (await readFile(new URL("extension.mjs", import.meta.url), "utf8")).replace(/^import .*;\r?$/gm, "");
    let options;
    const opens = [];
    await runInNewContext(`(async () => { ${code} })()`, {
        manifest, createHash, parseSource, issueSessionOpener, createCanvas: value => value, CanvasError: Error,
        joinSession: async value => {
            options = value;
            return { rpc: { canvas: { open: async input => opens.push(JSON.parse(JSON.stringify(input))) } } };
        },
    });
    await options.interaction.commands[0].handler({ args: "" });
    await options.interaction.commands[0].handler({ args: source });
    assert.equal(manifest.commands[0].name, "mywork");
    assert.equal(opens[0].canvasId, "personal-mywork");
    assert.notEqual(opens[0].instanceId, opens[1].instanceId);
    assert.deepEqual(opens[1].input, { source });
    await assert.rejects(options.interaction.commands[0].handler({ args: "not a URL" }), /HTTPS/);
});

test("loopback server isolates reads, configuration, stale refreshes and persistence", async t => {
    let fail = false;
    const saves = [];
    const server = await startServer(async input => {
        if (fail) throw new Error("Read unavailable");
        return { items: [], viewer: "viewer", url: input.source };
    }, { sources: [source] }, async input => saves.push({ ...input }));
    t.after(() => server.close());
    const origin = new URL(server.url).origin;
    const initial = await (await fetch(`${server.url}state`)).json();
    assert.equal(initial.setup, true);
    assert.equal((await fetch(`${server.url}configure`, { method: "POST", body: "{}" })).status, 403);
    const headers = { Origin: origin, "X-Canvas-Request": "1" };
    const response = await fetch(`${server.url}configure`, { method: "POST", headers, body: JSON.stringify(config) });
    assert.equal(response.status, 200);
    assert.equal(saves[0].accountLogin, "viewer");
    assert.equal((await server.refresh()).url, source);
    fail = true;
    await assert.rejects(server.refresh(), /Read unavailable/);
    const retained = await (await fetch(`${server.url}state`)).json();
    assert.equal(retained.snapshot.url, source);
    assert.equal(saves.length, 1);
    assert.equal((await fetch(`${server.url}../page.js`)).status, 404);
    const html = await fetch(server.url);
    assert.match(html.headers.get("content-security-policy"), /default-src 'none'/);
});

async function mountPage(snapshot, { now, sessionsAvailable } = {}) {
    class Element {
        constructor(tag) {
            this.tagName = tag; this.children = []; this.attributes = {}; this.handlers = {};
            this.style = { setProperty(name, value) { this[name] = value; } };
        }
        set textContent(value) { this.text = String(value); this.children = []; }
        get textContent() { return (this.text ?? "") + this.children.map(child => child.textContent).join(""); }
        append(...children) { this.children.push(...children); }
        prepend(child) { this.children.unshift(child); }
        replaceChildren(...children) { this.text = ""; this.children = children; }
        setAttribute(name, value) { this.attributes[name] = value; }
        addEventListener(name, handler) { this.handlers[name] = handler; }
        contains(element) { return this === element || this.children.some(child => child.contains(element)); }
        focus() { document.activeElement = this; }
        setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
    }
    const ids = ["items", "loading", "error", "warning", "main", "legend", "font-controls", "source-form", "source",
        "scope", "item-kinds", "task-label", "source-options", "context-notice", "current-scope", "status-help",
        "toggle-filters", "source-controls", "work-toolbar", "work-actions", "ticket-search", "no-matches", "session-notice"];
    const elements = Object.fromEntries(ids.map(id => [id, new Element(id)]));
    elements["source-form"].elements = [];
    let events;
    const document = {
        documentElement: new Element("html"), activeElement: null,
        getElementById: id => elements[id], querySelector: selector => elements[selector],
        createElement: tag => new Element(tag), createElementNS: (namespace, tag) => new Element(tag),
    };
    let response = sessionsAvailable === undefined ? snapshot :
        { setup: true, defaults: {}, snapshot, sessionsAvailable };
    let ok = true;
    const requests = [];
    runInNewContext(await readFile(new URL("page.js", import.meta.url), "utf8"), {
        document, URL, EventSource: class { constructor() { events = this; } },
        Date: now ? class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } } : Date,
        fetch: async (url, options) => {
            requests.push({ url, options });
            return { ok, json: async () => response };
        },
    });
    await new Promise(setImmediate);
    return { elements, document, events, requests, setResponse: (value, success = true) => { response = value; ok = success; } };
}

test("setup never silently loads arbitrary sources and sends explicit form scope", async () => {
    const page = await mountPage({ setup: true, defaults: { sources: [source, "https://github.com/other/repo"], notice: "Choose", source: "" } });
    assert.equal(page.requests.length, 1);
    assert.equal(page.elements.source.value, "");
    assert.equal(page.elements.scope.value, "assigned");
    page.elements.source.value = source;
    await page.elements["source-form"].handlers.submit({ preventDefault() {} });
    assert.equal(page.requests[1].url, "configure");
    assert.equal(JSON.parse(page.requests[1].options.body).scope, "assigned");
});

test("renderer keeps root issues, safe host-qualified links, filters and full-parent counts through refresh", async () => {
    const result = await loadWork({ ...config, scope: "all" }, fixtureRun([issue("1"), issue("2")]));
    result.items[0].parent = { id: "parent", number: 9, title: "<unsafe>", url: `${source}/issues/9`, summary: { total: 3, done: 1 } };
    const page = await mountPage(result);
    assert.equal(page.elements.error.hidden, true);
    assert(!page.elements["current-scope"].textContent.includes("Any assignee"));
    assert.equal(page.elements.items.children.length, 2);
    const group = page.elements.items.children[1];
    assert.match(group.children[0].textContent, /3 total.*1 closed.*2 open/);
    const row = group.children[1].children[0];
    assert.equal(row.children[0].href, result.items[0].url);
    assert.equal(row.children[0].textContent, "#1");
    assert.equal(row.children[0].title, "acme/widget#1");
    assert.equal(row.children[0].attributes["aria-label"], "acme/widget#1 (opens in browser)");
    const search = page.elements["ticket-search"];
    search.focus();
    search.setSelectionRange(2, 4);
    search.value = "missing"; search.handlers.input();
    assert.equal(row.hidden, true);
    assert.equal(page.elements["no-matches"].hidden, false);
    page.events.onmessage({ data: JSON.stringify(result) });
    assert.equal(search.value, "missing");
    assert.equal(page.document.activeElement, search);
    assert.deepEqual([search.selectionStart, search.selectionEnd], [2, 4]);
    assert.equal(page.elements.items.children[1].children[1].children[0].hidden, true);
    const changed = { ...result, scope: "assigned" };
    page.events.onmessage({ data: JSON.stringify(changed) });
    assert.equal(search.value, "");
    assert.equal(page.elements["no-matches"].hidden, true);
});

test("short ticket numbers retain repository identity and status on hover and for screen readers", async () => {
    const result = await loadWork({ ...config, scope: "all" }, fixtureRun([issue("1"), issue("2")]));
    result.items[0].status = "Done";
    Object.assign(result.items[1], {
        number: 1, status: "In progress", repository: { nameWithOwner: "other/repo" },
        url: "https://github.example.com/other/repo/issues/1",
    });
    const page = await mountPage(result);
    const rows = page.elements.items.children[0].children[1].children;
    rows.forEach((row, index) => {
        const item = result.items[index];
        const number = row.children[0];
        assert.match(number.textContent, /#1/);
        assert(!number.textContent.includes(item.repository.nameWithOwner));
        assert.equal(number.href, item.url);
        assert.equal(number.title, `${item.repository.nameWithOwner}#1: ${item.status}`);
        assert.equal(number.attributes["aria-label"], `${number.title} (opens in browser)`);
        assert.equal(number.children[0].attributes["aria-hidden"], "true");
    });
});

test("source filters collapse after success, reopen accessibly and remain open on load failure", async () => {
    const page = await mountPage({ setup: true, defaults: { sources: [source], source } });
    const controls = page.elements["source-controls"];
    const toggle = page.elements["toggle-filters"];
    assert.notEqual(controls.hidden, true);
    page.setResponse({ error: "Read failed" }, false);
    await page.elements["source-form"].handlers.submit({ preventDefault() {} });
    assert.notEqual(controls.hidden, true);
    assert.match(page.elements.error.textContent, /Read failed/);
    const result = await loadWork(config, fixtureRun([]));
    page.setResponse(result);
    await page.elements["source-form"].handlers.submit({ preventDefault() {} });
    assert.equal(controls.hidden, true);
    assert.equal(toggle.hidden, false);
    assert.equal(toggle.attributes["aria-expanded"], "false");
    assert.equal(page.elements["work-toolbar"].hidden, false);
    toggle.handlers.click();
    assert.equal(controls.hidden, false);
    assert.equal(toggle.attributes["aria-expanded"], "true");
    page.events.onmessage({ data: JSON.stringify(result) });
    assert.equal(controls.hidden, false, "refresh must not close manually expanded controls");
    await page.elements["source-form"].handlers.submit({ preventDefault() {} });
    assert.equal(controls.hidden, true);
});

test("unparented rows omit only issues already represented by a native parent header", async () => {
    const result = await loadWork({ ...config, scope: "all" }, fixtureRun([issue("1"), issue("2"), issue("3")]));
    const [parent, child, standalone] = result.items;
    parent.title = "🔥 Epic: Parent";
    standalone.title = "🔥 Epic: Standalone";
    child.parent = { ...parent, summary: { total: 4, done: 2 } };
    result.items.push({ ...parent, id: "other-repo-parent", url: "https://github.example.com/other/repo/issues/1",
        repository: { nameWithOwner: "other/repo" } });
    const page = await mountPage(result);
    const [unparented, epic] = page.elements.items.children;
    assert.deepEqual(unparented.children[1].children.map(row => row.children[0].href),
        [standalone.url, "https://github.example.com/other/repo/issues/1"]);
    assert.match(epic.children[0].textContent, /#1 Parent.*4 total.*2 closed.*2 open/);
    assert.equal(epic.children[1].children.length, 1);
    result.items = [parent];
    page.events.onmessage({ data: JSON.stringify(result) });
    assert.equal(page.elements.items.children[0].children[1].children[0].children[0].href, parent.url,
        "parents without a rendered child group must remain visible");
});

test("one header search and clear button filter across groups without repeating header actions", async () => {
    const result = await loadWork({ ...config, scope: "all" }, fixtureRun([issue("1"), issue("2"), issue("3")]));
    result.items[0].parent = { id: "parent", number: 9, title: "Parent", url: `${source}/issues/9` };
    result.items[1].body = "Unique root description";
    result.items[2].body = "Different description";
    result.items[2].labels = [];
    const page = await mountPage(result);
    const [root, parent] = page.elements.items.children;
    assert.equal(parent.children[0].children.length, 2, "epic header contains its title and external link, not filter controls");
    const search = page.elements["ticket-search"];
    search.value = "UNIQUE ROOT"; search.handlers.input();
    assert.equal(parent.hidden, true);
    assert.equal(root.children[1].children[0].hidden, false);
    assert.equal(root.children[1].children[1].hidden, true);
    search.value = ""; search.handlers.input();
    assert.equal(parent.hidden, false);
    for (const group of [root, parent]) {
        const label = group.children[1].children[0].children[1].children[1].children.at(-1);
        label.handlers.click();
        assert.equal(label.attributes["aria-pressed"], "true");
    }
    assert.equal(root.children[1].children[1].hidden, true);
    const [clear, , reload] = page.elements["work-actions"].children;
    assert.equal(clear.disabled, false);
    search.value = "Issue"; search.handlers.input();
    clear.handlers.click();
    assert.equal(clear.disabled, true);
    assert.equal(search.value, "");
    assert.equal(root.children[1].children[1].hidden, false);
    for (const group of [root, parent]) {
        assert.equal(group.children[1].children[0].children[1].children[1].children.at(-1).attributes["aria-pressed"], "false");
    }
    page.setResponse({ error: "Read unavailable" }, false);
    search.value = "unmatched"; search.handlers.input();
    await reload.handlers.click({ preventDefault() {}, stopPropagation() {} });
    assert.equal(page.requests.at(-1).url, "refresh");
    assert.match(page.elements.error.textContent, /previously fetched data/);
    assert.equal(search.value, "unmatched");
    assert.equal(reload.disabled, false);
});

test("Epic external links use the parent URL and do not propagate clicks to the section header", async () => {
    const result = await loadWork(config, fixtureRun([issue("1")]));
    result.items[0].parent = { id: "parent", number: 9, title: "Parent", url: `${source}/issues/9` };
    const page = await mountPage(result);
    const external = page.elements.items.children[0].children[0].children[1];
    assert.equal(external.href, `${source}/issues/9`);
    assert.equal(external.target, "_blank");
    assert.equal(external.rel, "noopener noreferrer");
    assert.equal(external.attributes["aria-label"], "Open acme/widget#9 in browser");
    let stopped = false;
    external.handlers.click({ stopPropagation() { stopped = true; } });
    assert.equal(stopped, true);
    result.items[0].parent.url = "https://unrelated.example.com/issues/9";
    page.events.onmessage({ data: JSON.stringify(result) });
    assert.equal(page.elements.items.children[0].children[0].children[1].href, undefined);
});

test("Epic header display removes the fire Epic prefix with optional whitespace, without changing titles", async () => {
    const titles = ["🔥 Epic: Search", "🔥Epic:Search", " 🔥  Epic :  Search  ", "🔥 Epic:Search",
        "🔥Epic : Search", "Ordinary Epic: Search", "Search 🔥 Epic: elsewhere"];
    const result = await loadWork(config, fixtureRun(titles.map((_, index) => issue(String(index + 1)))));
    result.items.forEach((item, index) => {
        item.parent = { id: `parent${index}`, number: index + 10, title: titles[index], url: `${source}/issues/${index + 10}` };
    });
    const page = await mountPage(result);
    page.elements.items.children.forEach((group, index) => {
        const expected = index < 5 ? "Search" : titles[index];
        assert.equal(group.children[0].children[0].textContent, `#${index + 10} ${expected}`);
        assert.equal(group.children[0].children[0].title, `acme/widget#${index + 10} ${expected}`);
    });
    assert.deepEqual(result.items.map(item => item.parent.title), titles);
});

test("repository shading changes only HSV hue and keeps fixed dark-to-light brightness stops", async () => {
    const result = await loadWork(config, fixtureRun([]));
    const page = await mountPage(result);
    const style = page.document.documentElement.style;
    const colors = () => ["dark-start", "dark-end", "light-start", "light-end"].map(name =>
        style[`--repo-${name}`].match(/[\d.]+/g).map(Number));
    const original = colors();
    const verifyStops = values => values.forEach((channels, index) => {
        const max = Math.max(...channels), min = Math.min(...channels);
        assert(Math.abs((max - min) / max - 0.80) < 0.0002);
        assert(Math.abs(max / 255 - [0.10, 0.40, 0.90, 0.60][index]) < 0.00001);
    });
    verifyStops(original);
    page.events.onmessage({ data: JSON.stringify({ ...result, url: source.toUpperCase() }) });
    assert.deepEqual(colors(), original, "repository identity is case-insensitive");
    page.events.onmessage({ data: JSON.stringify({ ...result, url: "https://github.example.com/acme/another" }) });
    verifyStops(colors());
    assert.notDeepEqual(colors(), original);
    const project = { ...result, sourceKind: "project", url: "https://github.example.com/orgs/acme/projects/2/views/1" };
    page.events.onmessage({ data: JSON.stringify(project) });
    const projectColors = colors();
    page.events.onmessage({ data: JSON.stringify({ ...project, url: project.url.replace("views/1", "views/3") }) });
    assert.deepEqual(colors(), projectColors, "changing a view must not change Project shading");
    for (let index = 0; index < 12; index++) {
        page.events.onmessage({ data: JSON.stringify({ ...result, url: `${source}${index}` }) });
        verifyStops(colors());
        const white = style["--repo-light-foreground"] === "#ffffff";
        const opacity = Number(style["--repo-light-text-surface"].match(/\/ ([\d.]+)/)[1]);
        for (const channels of colors().slice(2)) {
            const luminance = channels.map(channel => {
                const value = (channel * (1 - opacity) + (white ? 0 : 255) * opacity) / 255;
                return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            }).reduce((sum, value, channel) => sum + value * [0.2126, 0.7152, 0.0722][channel], 0);
            assert((white ? 1.05 / (luminance + 0.05) : (luminance + 0.05) / 0.05) >= 4.499);
        }
    }
});

test("refresh timestamps use local today/yesterday dates, 24-hour minutes and no year", async () => {
    const result = await loadWork(config, fixtureRun([]));
    const now = new Date(2027, 0, 1, 12, 30);
    for (const [date, prefix] of [
        [new Date(2027, 0, 1, 0, 5, 59), "today"],
        [new Date(2026, 11, 31, 23, 9, 49), "yesterday"],
        [new Date(2026, 11, 29, 7, 3, 37), new Date(2026, 11, 29).toLocaleDateString(undefined, { month: "short", day: "numeric" })],
    ]) {
        const page = await mountPage({ ...result, updatedAt: date.toISOString() }, { now });
        const time = [date.getHours(), date.getMinutes()].map(part => String(part).padStart(2, "0")).join(":");
        assert(page.elements["current-scope"].textContent.endsWith(`Refreshed ${prefix} ${time}`));
        assert(!page.elements["current-scope"].textContent.includes("2026"));
        assert(!page.elements["current-scope"].textContent.includes("2027"));
    }
});

test("assignment shortcut shows saved scope, changes only assignment and retains it on failure", async () => {
    const result = await loadWork({ ...config, scope: "all" }, fixtureRun([issue("1")]));
    const page = await mountPage(result);
    const [, toggle, reload] = page.elements["work-actions"].children;
    assert.equal(toggle.attributes["aria-pressed"], "false");
    assert.equal(toggle.disabled, false);
    assert.match(toggle.title, /Show my tickets/);
    page.elements.source.value = "https://github.com/unsaved/source";
    page.elements["task-label"].value = "unsaved";
    page.setResponse({ ...result, scope: "assigned" });
    await toggle.handlers.click();
    assert.equal(page.requests.at(-1).url, "scope");
    assert.deepEqual(JSON.parse(page.requests.at(-1).options.body), { scope: "assigned" });
    assert.equal(toggle.attributes["aria-pressed"], "true");
    assert.equal(page.elements.scope.value, "assigned");
    page.setResponse({ error: "Account changed" }, false);
    await toggle.handlers.click();
    assert.equal(toggle.attributes["aria-pressed"], "true");
    assert.match(page.elements.error.textContent, /Account changed/);
    assert.equal(toggle.disabled, false);
    assert.equal(reload.disabled, false);
});

test("assignment changes preserve confirmed account and source, and failed changes preserve saved state", async t => {
    let fail = false;
    const reads = [], saves = [];
    const server = await startServer(async input => {
        reads.push({ ...input });
        if (fail) throw new Error("Account changed");
        return { items: [], viewer: "viewer", url: input.source, scope: input.scope };
    }, {}, async input => saves.push({ ...input }));
    t.after(() => server.close());
    const headers = { Origin: new URL(server.url).origin, "X-Canvas-Request": "1" };
    const post = (path, body) => fetch(server.url + path, { method: "POST", headers, body: JSON.stringify(body) });
    assert.equal((await post("configure", config)).status, 200);
    assert.equal((await post("scope", { scope: "all" })).status, 200);
    assert.equal(reads.at(-1).accountLogin, "viewer");
    assert.equal(reads.at(-1).source, config.source);
    assert.equal(saves.at(-1).scope, "all");
    assert.equal((await post("scope", { scope: "assigned", source: "https://github.com/other/repo" })).status, 502);
    fail = true;
    assert.equal((await post("scope", { scope: "assigned" })).status, 502);
    const state = await (await fetch(server.url + "state")).json();
    assert.equal(state.defaults.config.scope, "all");
    assert.equal(state.snapshot.scope, "all");
});

test("ticket session requests use the native issue tool without implementation prompts", async () => {
    const requests = [];
    let outcome = { resultType: "success", textResultForLlm: "Session opened" };
    const open = await issueSessionOpener({ rpc: { tools: {
        getCurrentMetadata: async () => ({ tools: [{ name: "open_issue_session" }] }),
        execute: async value => { requests.push(value); return outcome; },
    } } });
    const item = { ...issue("1"), title: "Title is data", repository: { nameWithOwner: "acme/widget" } };
    assert.deepEqual(await open(item, "github.com"), { message: "Session opened" });
    assert.deepEqual(requests[0], {
        name: "open_issue_session",
        arguments: { repo_full_name: "acme/widget", issue_number: 1, issue_title: "Title is data" },
    });
    await assert.rejects(open(item, "github.example.com"), /only for github.com/);
    outcome = { resultType: "denied", textResultForLlm: "Permission denied" };
    await assert.rejects(open(item, "github.com"), /Permission denied/);
    assert.equal(await issueSessionOpener({ rpc: {} }), undefined);
});

test("ticket session endpoint validates snapshot identity and coalesces overlapping clicks", async t => {
    const row = { ...issue("1"), __typename: "Issue" };
    let release, started;
    const waiting = new Promise(resolve => { release = resolve; });
    const entered = new Promise(resolve => { started = resolve; });
    let launches = 0;
    const server = await startServer(async () => ({ host: "github.example.com", viewer: "viewer", items: [row] }),
        {}, async () => {}, async (item, host) => {
            assert.equal(item.id, row.id);
            assert.equal(host, "github.example.com");
            launches++;
            started();
            return waiting;
        });
    t.after(() => server.close());
    const headers = { Origin: new URL(server.url).origin, "X-Canvas-Request": "1" };
    const post = (path, body, requestHeaders = headers) => fetch(server.url + path, {
        method: "POST", headers: requestHeaders, body: JSON.stringify(body),
    });
    await post("configure", config);
    assert.equal((await post("session", { id: row.id }, {})).status, 403);
    assert.equal((await post("session", { id: "missing" })).status, 502);
    assert.equal((await post("session", { id: row.id, url: row.url })).status, 502);
    const first = post("session", { id: row.id });
    await entered;
    const second = post("session", { id: row.id });
    await new Promise(resolve => setTimeout(resolve, 20));
    release({ message: "Session opened" });
    const responses = await Promise.all([first, second]);
    assert(responses.every(response => response.status === 200));
    assert.equal(launches, 1);
    row.url = "https://unrelated.example.com/acme/widget/issues/1";
    await post("configure", config);
    assert.equal((await post("session", { id: row.id })).status, 502);
});

test("ticket robot precedes labels, posts only the snapshot id and exposes errors without retrying", async () => {
    const result = await loadWork(config, fixtureRun([issue("1")]));
    result.host = "github.com";
    result.url = "https://github.com/acme/widget";
    result.items[0].url = result.url + "/issues/1";
    const page = await mountPage(result, { sessionsAvailable: true });
    const metadata = page.elements.items.children[0].children[1].children[0].children[1].children[1];
    const robot = metadata.children[0];
    assert.equal(robot.className, "ticket-session");
    assert.equal(robot.disabled, false);
    assert.match(metadata.children[1].className, /badge/);
    page.setResponse({ message: "Session opened" });
    await robot.handlers.click();
    assert.equal(page.requests.at(-1).url, "session");
    assert.deepEqual(JSON.parse(page.requests.at(-1).options.body), { id: "1" });
    assert.equal(page.elements["session-notice"].textContent, "Session opened");
    page.setResponse({ error: "Permission denied" }, false);
    const count = page.requests.length;
    await robot.handlers.click();
    assert.equal(page.requests.length, count + 1);
    assert.match(page.elements["session-notice"].textContent, /Permission denied/);
    assert.equal(page.elements["session-notice"].attributes.role, "alert");
    assert.equal(robot.disabled, false);
    let complete;
    page.setResponse(new Promise(resolve => { complete = resolve; }));
    const opening = robot.handlers.click();
    await new Promise(setImmediate);
    page.events.onmessage({ data: JSON.stringify(result) });
    const replacement = page.elements.items.children[0].children[1].children[0].children[1].children[1].children[0];
    assert.equal(replacement.disabled, true);
    complete({ message: "Session opened" });
    await opening;
    assert.equal(replacement.disabled, false);
    assert.equal(replacement.attributes["aria-busy"], "false");
    assert.equal(page.elements["session-notice"].attributes.role, "status");
});
