import { lstatSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { EpisodeState } from "./state.ts";

export function portableExports(state: EpisodeState, writing: boolean): EpisodeState {
  const root = process.env.YS_PORTABLE === "1" ? process.env.YS_ROOT : undefined;
  if (!root || (!state.render && !state.short)) return state;
  if (!/^[a-z0-9][a-z0-9-]{0,120}$/.test(state.id)) throw new Error("Invalid portable episode id.");
  const episode = join(root, ".data", "episodes", state.id);
  for (const folder of [join(root, ".data", "episodes"), episode]) {
    if (lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Invalid portable output folder.");
  }
  const relocate = (value: string) => {
    const name = basename(value.replaceAll("\\", "/"));
    if (!/^[a-z0-9.-]+\.(mp4|jpg|jpeg|png)$/i.test(name) || !name.startsWith(state.id + ".") ||
        lstatSync(join(episode, name), { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Invalid portable output path.");
    if (!writing) return join(episode, name);
    const origin = resolve(root, value);
    const diff = relative(episode, origin);
    if (diff === ".." || diff.startsWith(".." + sep) || isAbsolute(diff)) throw new Error("Export is outside its portable episode directory.");
    return relative(root, join(episode, name)).split(sep).join("/");
  };
  return {
    ...state,
    ...(state.render ? { render: { ...state.render, path: relocate(state.render.path),
      ...(state.render.thumbnail ? { thumbnail: relocate(state.render.thumbnail) } : {}) } } : {}),
    ...(state.short ? { short: { ...state.short, path: relocate(state.short.path) } } : {}),
  };
}
