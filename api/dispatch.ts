import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleRequest } from "./_lib/handler";

export default async function (req: VercelRequest, res: VercelResponse) {
  await handleRequest(req, res);
}
