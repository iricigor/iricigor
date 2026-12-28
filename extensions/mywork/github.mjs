import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execute = promisify(execFile);
const namePattern = /^[A-Za-z0-9_.-]+$/;
export function parseSource(value) {
    let url;
    try { url = new URL(value); } catch { throw new Error("Enter a canonical HTTPS GitHub repository or Project URL."); }
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash ||
        !/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/i.test(url.hostname)) {
        throw new Error("Use an HTTPS GitHub host without credentials, port, query or fragment.");
    }
    const parts = url.pathname.replace(/\/$/, "").split("/").slice(1);
    if (parts.length === 2 && parts.every(part => namePattern.test(part))) {
        const [owner, raw] = parts;
        const name = raw.replace(/\.git$/, "");
        if (!name) throw new Error("Repository name is missing.");
        return { kind: "repository", host: url.hostname, owner, name, url: `https://${url.hostname}/${owner}/${name}` };
    }
    if (["users", "orgs"].includes(parts[0]) && namePattern.test(parts[1] ?? "") &&
        parts[2] === "projects" && /^[1-9]\d*$/.test(parts[3] ?? "") &&
        (parts.length === 4 || (parts.length === 6 && parts[4] === "views" && /^[1-9]\d*$/.test(parts[5])))) {
        return {
            kind: "project", host: url.hostname, owner: parts[1],
            ownerKind: parts[0] === "users" ? "user" : "organization",
            number: Number(parts[3]), view: parts[5] ? Number(parts[5]) : undefined,
            url: url.href.replace(/\/$/, ""),
        };
    }
    throw new Error("Supported URLs: https://HOST/OWNER/REPO or https://HOST/users|orgs/OWNER/projects/N[/views/N].");
}

export async function discoverSources(cwd, run = execute) {
    if (!cwd) return { sources: [], notice: "No repository context. Select a source explicitly." };
    let stdout;
    try {
        ({ stdout } = await run("git", ["remote", "-v"], { cwd, windowsHide: true, timeout: 10000 }));
    } catch {
        return { sources: [], notice: "Repository remotes could not be read. Enter a source explicitly." };
    }
    const sources = new Set();
    for (const line of stdout.split(/\r?\n/)) {
        const remote = line.match(/^\S+\s+(\S+)\s+\(fetch\)$/)?.[1];
        if (!remote) continue;
        const ssh = remote.match(/^git@([^:]+):([^/]+\/[^/]+)$/);
        const candidate = ssh?.[1] === "github.com" ? `https://github.com/${ssh[2]}` : remote;
        try { sources.add(parseSource(candidate).url); } catch { /* Unsupported remotes require explicit selection. */ }
    }
    return {
        sources: [...sources],
        notice: sources.size > 1 ? "Multiple remotes: choose the intended source; none was selected." :
            sources.size ? "Repository source discovered from this session's fetch remote." :
                "No unambiguous HTTPS repository remote. Enter a source; SSH aliases are not assumed to be API hosts.",
    };
}

export async function runQuery(host, query, variables = {}) {
    const args = ["api", "graphql", "--hostname", host, "-f", `query=${query}`];
    for (const [key, value] of Object.entries(variables)) {
        if (value !== undefined) args.push(typeof value === "number" ? "-F" : "-f", `${key}=${value}`);
    }
    let stdout;
    try {
        ({ stdout } = await execute("gh", args, {
            windowsHide: true, timeout: 45000, maxBuffer: 32 * 1024 * 1024,
            env: { ...process.env, GH_PROMPT_DISABLED: "1" },
        }));
    } catch (error) {
        if (error.code === "ENOENT") throw new Error("GitHub CLI (gh) is not installed.");
        throw new Error(`GitHub read failed on ${host}. Check the active gh account, repository access and Project read access. No scope or account was changed.`);
    }
    const response = JSON.parse(stdout);
    if (response.errors?.length) throw new Error(response.errors.map(error => error.message).join("; "));
    if (!response.data) throw new Error("GitHub returned no data; no partial result was published.");
    return response.data;
}

export async function collectPages(read, context) {
    const nodes = [];
    const seen = new Set();
    let cursor;
    do {
        const connection = await read(cursor);
        if (!connection?.pageInfo || !Array.isArray(connection.nodes) || connection.nodes.some(node => !node)) {
            throw new Error(`${context}: incomplete or inaccessible data.`);
        }
        nodes.push(...connection.nodes);
        if (!connection.pageInfo.hasNextPage) break;
        cursor = connection.pageInfo.endCursor;
        if (!cursor || seen.has(cursor)) throw new Error(`${context}: pagination did not advance.`);
        seen.add(cursor);
    } while (true);
    return nodes;
}

const issueFields = `
  id number title body url state repository { nameWithOwner }
  parent { id number title url }
  labels(first:100) { nodes { name color } pageInfo { hasNextPage } }
  assignees(first:100) { nodes { login } pageInfo { hasNextPage } }
`;
const page = `pageInfo { hasNextPage endCursor }`;
const repositoryQuery = `query($owner:String!,$name:String!,$cursor:String) {
  repository(owner:$owner,name:$name) { nameWithOwner
    issues(first:100,states:OPEN,orderBy:{field:CREATED_AT,direction:DESC},after:$cursor) {
      ${page} nodes { ${issueFields} }
    }
  }
}`;
function projectQuery(source) {
    const view = source.view ? `view(number:${source.view}) {
      name filter layout groupByFields(first:20) { nodes { ... on ProjectV2Field { name } } }
      sortByFields(first:20) { totalCount }
    }` : "";
    return `query($owner:String!,$number:Int!,$cursor:String) {
      ${source.ownerKind}(login:$owner) { projectV2(number:$number) { title ${view}
        items(first:100,after:$cursor) { ${page} nodes { id isArchived
          fieldValues(first:100) { ${page} nodes {
            ... on ProjectV2ItemFieldSingleSelectValue { name field { ... on ProjectV2SingleSelectField { name } } }
            ... on ProjectV2ItemFieldPullRequestValue { pullRequests(first:100) {
              ${page} nodes { id number title url state isDraft }
            } }
          } }
          content { __typename
            ... on Issue { ${issueFields} }
            ... on PullRequest {
              id number title body url state isDraft repository { nameWithOwner }
              labels(first:100) { nodes { name color } pageInfo { hasNextPage } }
              assignees(first:100) { nodes { login } pageInfo { hasNextPage } }
            }
          }
        } }
      } }
    }`;
}
const linksQuery = `query($id:ID!,$cursor:String) {
  node(id:$id) { ... on Issue {
    timelineItems(first:100,after:$cursor,itemTypes:[CONNECTED_EVENT,DISCONNECTED_EVENT,CROSS_REFERENCED_EVENT]) {
      ${page} nodes {
        __typename
        ... on ConnectedEvent { subject { ... on PullRequest { id number title url state isDraft } } }
        ... on DisconnectedEvent { subject { ... on PullRequest { id number title url state isDraft } } }
        ... on CrossReferencedEvent { willCloseTarget source { ... on PullRequest { id number title url state isDraft } } }
      }
    }
  } }
}`;
const summaryQuery = `query($id:ID!,$cursor:String) {
  node(id:$id) { ... on Issue { subIssues(first:100,after:$cursor) {
    totalCount ${page} nodes { id state }
  } } }
}`;
function nestedComplete(content) {
    if (!content.labels?.nodes || !content.assignees?.nodes ||
        content.labels.pageInfo?.hasNextPage || content.assignees.pageInfo?.hasNextPage) {
        throw new Error("Label or assignee metadata is incomplete; assignment/label filtering cannot be evaluated safely.");
    }
}

export async function loadWork(config, run = runQuery) {
    const source = parseSource(config.source);
    if (!["assigned", "all"].includes(config.scope)) throw new Error("Choose assigned work or all open work.");
    if (!["issues", "work"].includes(config.itemKinds)) throw new Error("Choose open issues or Project issues and PRs.");
    if (source.kind === "repository" && config.itemKinds !== "issues") throw new Error("Repository mode lists issues. Choose a Project to include PR rows.");
    const taskLabel = String(config.taskLabel ?? "").trim();
    if (taskLabel.length > 100) throw new Error("Task label must be at most 100 characters.");
    const { viewer } = await run(source.host, "query { viewer { login } }");
    if (!viewer?.login) throw new Error("The authenticated GitHub viewer could not be verified.");
    if (config.accountLogin && config.accountLogin !== viewer.login) {
        throw new Error("The active GitHub account changed. Use Load work to explicitly confirm the new account and scope.");
    }
    let title = `${source.owner}/${source.name}`;
    let unavailable = 0;
    let omitted = 0;
    let viewName = "";
    const raw = await collectPages(async cursor => {
        if (source.kind === "repository") {
            const data = await run(source.host, repositoryQuery, { owner: source.owner, name: source.name, cursor });
            if (!data.repository) throw new Error("Repository unavailable to the active account.");
            return data.repository.issues;
        }
        const data = await run(source.host, projectQuery(source), { owner: source.owner, number: source.number, cursor });
        const project = data[source.ownerKind]?.projectV2;
        if (!project) throw new Error("Project unavailable. Check this host's active gh account and Project read access.");
        title = project.title;
        if (source.view) {
            const view = project.view;
            if (!view || view.filter.trim() !== "is:open" || view.layout !== "TABLE_LAYOUT" ||
                view.groupByFields.nodes.length !== 1 || view.groupByFields.nodes[0].name !== "Parent issue" ||
                view.sortByFields.totalCount !== 0) {
                throw new Error("Unsupported saved view. Only is:open tables grouped by Parent issue with no sort are supported. Select the Project URL without /views/N for explicit open-work scope.");
            }
            viewName = view.name;
        }
        return project.items;
    }, "Open work");
    const items = [];
    const ids = new Set();
    for (const entry of raw) {
        if (entry.isArchived) continue;
        const content = source.kind === "repository" ? { __typename: "Issue", ...entry } : entry.content;
        if (!content || content.__typename === "RedactedProjectV2Item") { unavailable++; continue; }
        if (!["Issue", "PullRequest"].includes(content.__typename)) { omitted++; continue; }
        if (content.state !== "OPEN") continue;
        if (config.itemKinds === "issues" && content.__typename !== "Issue") continue;
        nestedComplete(content);
        if (config.scope === "assigned" && !content.assignees.nodes.some(person => person.login.toLowerCase() === viewer.login.toLowerCase())) continue;
        if (taskLabel && (content.__typename !== "Issue" || !content.labels.nodes.some(label => label.name === taskLabel))) continue;
        if (ids.has(content.id)) throw new Error("Repeated issue/PR during loading. Refresh again; no partial result was published.");
        ids.add(content.id);
        const values = entry.fieldValues?.nodes ?? [];
        if (entry.fieldValues?.pageInfo?.hasNextPage || values.some(value => value.pullRequests?.pageInfo.hasNextPage)) {
            throw new Error("Project status or linked-PR metadata is incomplete.");
        }
        const status = values.find(value => value.field?.name === "Status")?.name ??
            (source.kind === "repository" ? "No Project status" : "No Status field value");
        const pulls = new Map(values.flatMap(value => value.pullRequests?.nodes ?? []).map(pull => [pull.id ?? pull.url, pull]));
        if (content.__typename === "Issue") {
            const events = await collectPages(async cursor => {
                const data = await run(source.host, linksQuery, { id: content.id, cursor });
                return data.node?.timelineItems;
            }, `PR links for #${content.number}`);
            for (const event of events) {
                const pull = event.subject?.id ? event.subject : event.willCloseTarget ? event.source : undefined;
                if (pull?.id) {
                    if (event.__typename === "DisconnectedEvent") pulls.delete(pull.id);
                    else pulls.set(pull.id, pull);
                }
            }
        }
        items.push({
            ...content,
            labels: [
                ...content.labels.nodes,
                ...values.filter(value => value.name && value.field?.name && value.field.name !== "Status")
                    .map(value => ({ name: `${value.field.name}: ${value.name}`, color: "" })),
            ],
            assignees: content.assignees.nodes.map(person => person.login),
            status, pulls: [...pulls.values()],
        });
    }
    const parents = new Map(items.filter(item => item.parent).map(item => [item.parent.id, item.parent]));
    for (const parent of parents.values()) {
        let expected;
        const children = await collectPages(async cursor => {
            const data = await run(source.host, summaryQuery, { id: parent.id, cursor });
            const connection = data.node?.subIssues;
            if (expected !== undefined && expected !== connection?.totalCount) throw new Error("Parent changed while loading. Refresh again.");
            expected = connection?.totalCount;
            return connection;
        }, `Children of #${parent.number}`);
        if (children.length !== expected || new Set(children.map(child => child.id)).size !== expected) {
            throw new Error("Parent child count is incomplete. Refresh again.");
        }
        if (children.some(child => !child.id || !["OPEN", "CLOSED"].includes(child.state))) {
            throw new Error("Parent child states are incomplete; no totals were published.");
        }
        parent.summary = { total: children.length, done: children.filter(child => child.state === "CLOSED").length };
    }
    for (const item of items) if (item.parent) item.parent = parents.get(item.parent.id);
    return {
        host: source.host, viewer: viewer.login, title, view: viewName, url: source.url,
        sourceKind: source.kind, scope: config.scope, itemKinds: config.itemKinds, taskLabel,
        items, unavailable, omitted, truncated: false, updatedAt: new Date().toISOString(),
        scopeText: `${source.host} | ${title}${viewName ? ` / ${viewName}` : ""} | ${config.scope === "assigned" ? `Assigned to ${viewer.login}` : "Any assignee"} | ${taskLabel ? `Issues labeled ${taskLabel}` : config.itemKinds === "work" ? "Open issues and PRs" : "Open issues"} | ${source.kind === "project" ? "All Project repositories; Project order" : "Newest-created first"}`,
    };
}
