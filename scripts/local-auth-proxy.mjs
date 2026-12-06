import http from "node:http";

const targetUrl = process.env.LOCAL_GOTRUE_URL ?? "http://auth:9999";
const port = Number(process.env.LOCAL_AUTH_PROXY_PORT ?? 8001);

const server = http.createServer((request, response) => {
  const path = (request.url ?? "").replace(/^\/auth\/v1(?=\/|\?|$)/, "") || "/";
  const target = new URL(path, targetUrl);
  const proxyRequest = http.request(
    target,
    { method: request.method, headers: { ...request.headers, host: target.host } },
    (proxyResponse) => {
      response.writeHead(proxyResponse.statusCode ?? 502, proxyResponse.headers);
      proxyResponse.pipe(response);
    },
  );
  proxyRequest.on("error", (error) => {
    if (!response.headersSent) response.writeHead(502);
    response.end(`GoTrue proxy error: ${error.message}`);
  });
  request.pipe(proxyRequest);
});

server.listen(port, "0.0.0.0", () => console.log(`[local] GoTrue /auth/v1 proxy listening on ${port}`));
