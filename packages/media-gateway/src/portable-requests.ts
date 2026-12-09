import { createHash } from "node:crypto";
import { getJson, putJson, type AssetStore } from "@ys/storage";
import type { RunOptions } from "./gateway.ts";
import { HttpError } from "./http.ts";
import { ContentRejectedError } from "./types.ts";

type RequestRecord = {
  status: "uncertain" | "resolved";
  provider: string;
  episodeId: string;
  stage?: string;
  refId?: string;
  requestId?: string;
  at: string;
};

export async function beginPortableRequest(store: AssetStore, hash: string, provider: string, run: RunOptions, local: boolean) {
  if (process.env.YS_PORTABLE !== "1" || !run.episodeId || local) return;
  run.signal?.throwIfAborted();
  const key = "portable-requests/" + createHash("sha256").update(JSON.stringify([run.episodeId, run.stage, run.refId, hash])).digest("hex") + ".json";
  const previous = await getJson<RequestRecord>(store, key);
  if (previous?.status === "uncertain") throw new Error("An earlier provider request requires review in Portable System before retrying.");
  const record: RequestRecord = {
    status: "uncertain", provider, episodeId: run.episodeId, stage: run.stage, refId: run.refId, at: new Date().toISOString(),
  };
  await putJson(store, key, record);
  return {
    submitted: async (id: string) => {
      if (!/^[a-zA-Z0-9_./:@-]{1,512}$/.test(id)) return;
      record.requestId = id;
      await putJson(store, key, record);
    },
    resolve: async () => {
      record.status = "resolved";
      await putJson(store, key, record);
    },
    rejected: (error: unknown) => error instanceof ContentRejectedError ||
      error instanceof HttpError && [400, 401, 403, 404, 413, 415, 422, 429].includes(error.status) && !record.requestId,
  };
}
