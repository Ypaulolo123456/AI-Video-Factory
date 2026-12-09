import { resumePending } from "../../../lib/server";

export async function POST(request: Request) {
  if (process.env.YS_PORTABLE !== "1") return new Response(null, { status: 404 });
  try {
    const { episodeId } = await request.json() as { episodeId?: unknown };
    if (typeof episodeId !== "string" || !/^[a-z0-9-]{1,121}$/.test(episodeId)) return new Response(null, { status: 400 });
    const job = resumePending(episodeId);
    return job ? Response.json({ job }, { status: 202 }) : new Response(null, { status: 409 });
  } catch {
    return new Response(null, { status: 409 });
  }
}
