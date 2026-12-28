import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { createHash } from "node:crypto";
import { parseSource, discoverSources, collectPages, loadWork } from "./github.mjs";
import { startServer } from "./server.mjs";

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
    assert.match(assigned.scopeText, /Assigned to viewer/);
    assert.equal(assigned.items[0].status, "No Project status");
    const all = await loadWork({ ...config, scope: "all" }, fixtureRun(rows));
    assert.deepEqual(all.items.map(row => row.id), ["1", "2", "3"]);
    assert.match(all.scopeText, /Any assignee/);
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
        manifest, createHash, parseSource, createCanvas: value => value, CanvasError: Error,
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

async function mountPage(snapshot) {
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
        focus() { document.activeElement = this; }
        setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
    }
    const ids = ["items", "loading", "error", "warning", "main", "legend", "font-controls", "source-form", "source",
        "scope", "item-kinds", "task-label", "source-options", "context-notice", "current-scope", "status-help"];
    const elements = Object.fromEntries(ids.map(id => [id, new Element(id)]));
    elements["source-form"].elements = [];
    let events;
    const document = {
        documentElement: new Element("html"), activeElement: null,
        getElementById: id => elements[id], querySelector: selector => elements[selector],
        createElement: tag => new Element(tag), createElementNS: (namespace, tag) => new Element(tag),
    };
    let response = snapshot;
    const requests = [];
    runInNewContext(await readFile(new URL("page.js", import.meta.url), "utf8"), {
        document, URL, EventSource: class { constructor() { events = this; } },
        fetch: async (url, options) => {
            requests.push({ url, options });
            return { ok: true, json: async () => response };
        },
    });
    await new Promise(setImmediate);
    return { elements, document, events, requests, setResponse: value => { response = value; } };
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
    assert.match(page.elements["current-scope"].textContent, /Any assignee/);
    assert.equal(page.elements.items.children.length, 2);
    const group = page.elements.items.children[1];
    assert.match(group.children[0].textContent, /3 total.*1 closed.*2 open/);
    const row = group.children[1].children[0];
    assert.equal(row.children[0].href, result.items[0].url);
    const search = group.children[0].children[1];
    search.value = "missing"; search.handlers.input();
    assert.equal(row.hidden, true);
    page.events.onmessage({ data: JSON.stringify(result) });
    assert.equal(page.elements.items.children[1].children[0].children[1].value, "missing");
    assert.equal(page.elements.items.children[1].children[1].children[0].hidden, true);
    const changed = { ...result, scope: "assigned" };
    page.events.onmessage({ data: JSON.stringify(changed) });
    assert.equal(page.elements.items.children[1].children[0].children[1].value, "");
});
