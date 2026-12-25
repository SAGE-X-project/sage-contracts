import http from "node:http";
import { network } from "hardhat";

/** The first account of the simulated network. Everybody knows its key, so it is for tests only. */
export const TEST_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

const readBody = async (stream) => {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
};

/**
 * A node on this machine with the chain ID of Sepolia, behind a proxy that can fail. `intercept(method, params)` is
 * asked about every request. It returns nothing to pass the request on, or what happens instead: `status` answers with
 * that HTTP status, `result` with that result, `error` with that JSON-RPC error, and `lost` passes the request on and
 * closes the connection without an answer.
 */
export async function startFailingNode() {
  const node = await network.createServer(
    // Blocks appear by themselves, because the scripts wait for a second confirmation
    { network: "hardhat", override: { chainId: 11155111, mining: { auto: true, interval: 20 } } },
    "127.0.0.1",
  );
  const { port } = await node.listen();
  const state = { intercept: () => undefined };

  const forward = async (body) => {
    const headers = { "content-type": "application/json" };
    return (await fetch(`http://127.0.0.1:${port}`, { method: "POST", headers, body })).text();
  };
  // An assertion that fails in intercept becomes the answer, so that the script and its test fail with it
  const decide = (method, params) => {
    try {
      return state.intercept(method, params) ?? {};
    } catch (failure) {
      return { error: failure.message };
    }
  };
  const proxy = http.createServer(async (request, response) => {
    const body = await readBody(request);
    const { id, method, params } = JSON.parse(body);
    const { status, result, error, lost } = decide(method, params);
    const answer = (content) => response.setHeader("content-type", "application/json").end(content);
    if (lost) {
      await forward(body);
      request.socket.destroy();
    } else if (status) {
      response.writeHead(status).end();
    } else if (result !== undefined || error) {
      answer(JSON.stringify({ jsonrpc: "2.0", id, ...(error ? { error: { code: -32000, message: error } } : { result }) }));
    } else {
      answer(await forward(body));
    }
  });
  await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));

  const url = `http://127.0.0.1:${proxy.address().port}`;
  return {
    connect: () => network.create({ network: "sepolia", override: { url, accounts: [TEST_KEY] } }),
    intercept(action) {
      state.intercept = action;
    },
    async close() {
      proxy.closeAllConnections();
      await new Promise((resolve) => proxy.close(resolve));
      await node.close();
    },
  };
}
