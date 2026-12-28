export async function issueSessionOpener(session) {
    if (!session?.rpc?.tools?.getCurrentMetadata || !session.rpc.tools.execute) return undefined;
    const { tools } = await session.rpc.tools.getCurrentMetadata();
    const tool = tools?.find(value => value.name === "open_issue_session");
    if (!tool) return undefined;
    return async (item, host) => {
        if (host !== "github.com") throw new Error("Opening ticket sessions is supported only for github.com sources.");
        const result = await session.rpc.tools.execute({
            name: tool.name,
            arguments: {
                repo_full_name: item.repository.nameWithOwner,
                issue_number: item.number,
                issue_title: item.title,
            },
        });
        if (typeof result === "string") return { message: result };
        if (result.resultType !== "success") {
            throw new Error(result.error || result.textResultForLlm || "Copilot could not open the ticket session.");
        }
        return { message: result.textResultForLlm };
    };
}
