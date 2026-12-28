import { joinSession, createCanvas, CanvasError } from "@microsoft/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };
import { startServer } from "./server.mjs";
import { discoverSources, loadWork, parseSource } from "./github.mjs";
import { preferencesFor } from "./preferences.mjs";
import { issueSessionOpener } from "./sessions.mjs";
import { createHash } from "node:crypto";

const servers = new Map();
const [declaration] = manifest.canvases;
const session = await joinSession({
    interaction: { commands: manifest.commands.map(command => ({
        ...command,
        handler: async ({ args }) => {
            const source = args.trim();
            if (source) parseSource(source);
            await session.rpc.canvas.open({
                canvasId: declaration.id,
                instanceId: source ? `mywork-${createHash("sha256").update(source).digest("hex").slice(0, 20)}` : "personal-mywork",
                input: source ? { source } : {},
            });
        },
    })) },
    canvases: { definitions: [createCanvas({
        ...declaration,
        actions: declaration.actions.map(action => ({
            ...action,
            handler: async ({ instanceId }) => {
                const entry = servers.get(instanceId);
                if (!entry) throw new CanvasError("not_open", "Open My work first.");
                return entry.refresh();
            },
        })),
        open: async ({ instanceId, input, workingDirectory, session: currentSession }) => {
            let entry = servers.get(instanceId);
            if (!entry) {
                const defaults = await discoverSources(workingDirectory);
                const preferences = await preferencesFor(workingDirectory);
                entry = await startServer(loadWork, {
                    ...defaults,
                    config: input?.source ? undefined : preferences.config,
                    source: input?.source ?? (defaults.sources.length === 1 ? defaults.sources[0] : ""),
                }, preferences.save, await issueSessionOpener(currentSession));
                servers.set(instanceId, entry);
            }
            return { title: "My work", url: entry.url };
        },
        onClose: async ({ instanceId }) => {
            const entry = servers.get(instanceId);
            if (entry) {
                servers.delete(instanceId);
                await entry.close();
            }
        },
    })] },
});
