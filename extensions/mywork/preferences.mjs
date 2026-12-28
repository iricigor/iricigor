import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";

export async function preferencesFor(workingDirectory) {
    const key = createHash("sha256").update(workingDirectory ?? "no-workspace").digest("hex");
    const directory = new URL("./artifacts/", import.meta.url);
    const file = new URL(`${key}.json`, directory);
    let config;
    try { config = JSON.parse(await readFile(file, "utf8")); }
    catch (error) {
        if (error.code !== "ENOENT") throw new Error("My work preferences are unreadable. Repair the matching JSON in the extension's artifacts directory.");
    }
    return {
        config,
        save: async value => {
            await mkdir(directory, { recursive: true });
            const temporary = new URL(`${key}.${process.pid}.tmp`, directory);
            await writeFile(temporary, JSON.stringify(value, null, 2), "utf8");
            await rename(temporary, file);
        },
    };
}
