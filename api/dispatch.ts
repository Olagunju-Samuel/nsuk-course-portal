import type { VercelRequest, VercelResponse } from "@vercel/node";

export default async function (req: VercelRequest, res: VercelResponse) {
  try {
    const { handleRequest } = await import("./_lib/handler.js");
    await handleRequest(req, res);
  } catch (cause) {
    console.error(
      "API function failed before completing the request",
      cause instanceof Error ? cause.stack || cause.message : cause,
    );
    res.status(500).json({ error: "The API function could not complete this request." });
  }
}
