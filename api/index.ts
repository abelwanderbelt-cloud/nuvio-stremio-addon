
import type {
  IncomingMessage,
  ServerResponse
} from "node:http";

import { getRuntime } from "../src/runtime.js";

const runtime = getRuntime();

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
) {
  const url = new URL(
    req.url || "/",
    "http://localhost"
  );

  if (
    url.pathname === "/health" ||
    url.pathname === "/stats"
  ) {
    await runtime.snapshots.ensure();
  }

  return runtime.app(req, res);
}
