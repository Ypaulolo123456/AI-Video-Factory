import { startJob } from "../../../lib/server";

export function POST() {
  if (process.env.YS_PORTABLE !== "1") return new Response(null, { status: 404 });
  try {
    return Response.json({ job: startJob("portable-demo", "render-demo", ["render-demo"]) }, { status: 202 });
  } catch {
    return Response.json({ error: "The demonstration is already active or Studio is saving." }, { status: 409 });
  }
}
