import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";

const assets = new Map([
    ["", ["page.html", "text/html; charset=utf-8"]],
    ["page.js", ["page.js", "text/javascript; charset=utf-8"]],
    ["page.css", ["page.css", "text/css; charset=utf-8"]],
]);

export async function startServer(loadProject, defaults = {}, saveConfig = async () => {}, openIssueSession) {
    const base = `/${randomBytes(24).toString("hex")}/`;
    let snapshot;
    let pending;
    let origin;
    let config = defaults.config;
    const listeners = new Set();
    const openingSessions = new Map();
    const publish = value => {
        snapshot = value;
        for (const listener of listeners) listener.write(`data: ${JSON.stringify(value)}\n\n`);
        return value;
    };
    const refresh = () => {
        if (!config) return Promise.reject(new Error("Select a repository or Project and scope in the panel first."));
        pending ??= loadProject(config).then(publish).finally(() => { pending = undefined; });
        return pending;
    };
    const server = createServer(async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'");
        const json = (status, data) => {
            res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify(data));
        };
        if (req.headers.host !== new URL(origin).host || !req.url?.startsWith(base)) {
            json(404, { error: "Not found" });
            return;
        }
        const path = req.url.slice(base.length);
        try {
            if (path === "events" && req.method === "GET") {
                res.writeHead(200, { "Content-Type": "text/event-stream", "Connection": "keep-alive" });
                res.write(": connected\n\n");
                listeners.add(res);
                res.on("close", () => listeners.delete(res));
            } else if (path === "state" && req.method === "GET") {
                json(200, { setup: true, defaults: { ...defaults, config }, snapshot, sessionsAvailable: Boolean(openIssueSession) });
            } else if (["refresh", "configure", "scope", "session"].includes(path) && req.method === "POST") {
                if (req.headers.origin !== origin || req.headers["x-canvas-request"] !== "1") {
                    json(403, { error: "Only this canvas may request an action." });
                    return;
                }
                if (path !== "refresh") {
                    if (pending && path !== "session") throw new Error("A load is already running. Wait before changing source.");
                    let body = "";
                    for await (const chunk of req) {
                        body += chunk;
                        if (Buffer.byteLength(body) > 8192) throw new Error("Configuration is too large.");
                    }
                    const input = JSON.parse(body);
                    if (path === "session") {
                        if (!input || typeof input !== "object" || Array.isArray(input) ||
                            Object.keys(input).length !== 1 || typeof input.id !== "string") {
                            throw new Error("Select a ticket from the loaded snapshot.");
                        }
                        if (!openIssueSession) throw new Error("This Copilot host cannot open ticket sessions.");
                        const item = snapshot?.items.find(value => value.id === input.id && value.__typename === "Issue");
                        if (!item) throw new Error("This ticket is no longer in the loaded snapshot. Refresh and try again.");
                        const issueUrl = new URL(item.url);
                        if (issueUrl.protocol !== "https:" || issueUrl.hostname !== snapshot.host ||
                            issueUrl.username || issueUrl.password || issueUrl.port ||
                            issueUrl.pathname !== `/${item.repository.nameWithOwner}/issues/${item.number}` ||
                            issueUrl.search || issueUrl.hash) {
                            throw new Error("The ticket identity does not match the selected GitHub host.");
                        }
                        if (!openingSessions.has(item.id)) {
                            const host = snapshot.host;
                            const operation = Promise.resolve().then(() => openIssueSession(item, host))
                                .finally(() => openingSessions.delete(item.id));
                            openingSessions.set(item.id, operation);
                        }
                        json(200, await openingSessions.get(item.id));
                        return;
                    }
                    if (path === "scope") {
                        if (!config) throw new Error("Load a source before changing assignment.");
                        if (!input || typeof input !== "object" || Array.isArray(input) ||
                            Object.keys(input).length !== 1 || !["all", "assigned"].includes(input.scope)) {
                            throw new Error("Choose all open work or tickets assigned to the active account.");
                        }
                        const next = { ...config, scope: input.scope };
                        pending = loadProject(next).then(async value => {
                            await saveConfig(next);
                            config = next;
                            return publish(value);
                        }).finally(() => { pending = undefined; });
                        json(200, await pending);
                        return;
                    }
                    if (!input || typeof input !== "object" || Array.isArray(input) ||
                        Object.keys(input).some(key => !["source", "scope", "itemKinds", "taskLabel"].includes(key))) {
                        throw new Error("Unsupported configuration.");
                    }
                    const next = {
                        source: input.source, scope: input.scope,
                        itemKinds: input.itemKinds, taskLabel: input.taskLabel ?? "",
                    };
                    pending = loadProject(next).then(async value => {
                        next.accountLogin = value.viewer;
                        await saveConfig(next);
                        config = next;
                        return publish(value);
                    }).finally(() => { pending = undefined; });
                    json(200, await pending);
                } else {
                    json(200, await refresh());
                }
            } else if (assets.has(path) && req.method === "GET") {
                const [file, type] = assets.get(path);
                const content = await readFile(new URL(file, import.meta.url));
                res.writeHead(200, { "Content-Type": type });
                res.end(content);
            } else {
                json(404, { error: "Not found" });
            }
        } catch (error) {
            json(502, { error: error.message });
        }
    });
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    origin = `http://127.0.0.1:${server.address().port}`;
    return {
        url: origin + base,
        refresh,
        close: () => new Promise((resolve, reject) => {
            for (const listener of listeners) listener.end();
            server.close(error => error ? reject(error) : resolve());
            server.closeIdleConnections();
        }),
    };
}
