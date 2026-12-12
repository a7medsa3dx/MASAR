import { pathToFileURL } from "node:url";

export async function cleanupWorkspaceOrphans({ endpoint, key, batchSize = 50 }) {
  const url = new URL(endpoint);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
    throw new Error("Use the isolated local stack");
  if (!key) throw new Error("Missing local service-role key");
  async function request(path, method, body) {
    const response = await fetch(new URL(path, url), {
      method,
      redirect: "error",
      headers: {
        apikey: key,
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(path + " returned HTTP " + response.status);
    return response.json();
  }
  const rows = await request("/rest/v1/rpc/workspace_claim_orphan_uploads", "POST", { batch_size: batchSize });
  if (!rows.length) return 0;
  await request("/storage/v1/object/workspace-forms", "DELETE", {
    prefixes: rows.map(({ path }) => path),
  });
  let finalized = 0;
  for (const { path } of rows)
    if (await request("/rest/v1/rpc/workspace_finish_orphan_upload", "POST", { path })) finalized++;
  if (finalized !== rows.length)
    throw new Error("Some claimed attachments remain. Run another cleanup batch.");
  return finalized;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(await cleanupWorkspaceOrphans({
    endpoint: process.env.WORKSPACE_LOCAL_URL,
    key: process.env.WORKSPACE_LOCAL_SERVICE_KEY,
  }), "orphan reservations removed");
}
