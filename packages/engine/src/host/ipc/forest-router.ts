import type { Registry } from "../ports";
import type { z } from "zod";
import type { ActiveForest, ForestSessionOwner } from "../services/forest-session";
import type { ForestReply, ForestInvocation, operationInputs } from "./operations";

type Inputs = typeof operationInputs;
type Scope = keyof Inputs;
type Name<S extends Scope> = keyof Inputs[S] & keyof ForestInvocation;
type Args<S extends Scope, N extends Name<S>> = Inputs[S][N] extends { input: z.ZodType<infer A extends unknown[]> } ? A : never;
type Result<N extends keyof ForestInvocation> = ForestReply<N> | Promise<ForestReply<N>>;
type ScopedAction<S extends "scoped" | "attributed", N extends Name<S>> =
  (current: S extends "scoped" ? ActiveForest : ActiveForest | undefined, ...args: Args<S, N>) => Result<N>;

export interface ForestOperations {
  handle<N extends Name<"app">>(name: N, action: (...args: Args<"app", N>) => Result<N>): void;
  bound<N extends Name<"scoped">>(name: N, action: ScopedAction<"scoped", N>): void;
  attributed<N extends Name<"attributed">>(name: N, action: ScopedAction<"attributed", N>): void;
  verify(): void;
}

interface RouterDependencies {
  ipcMain: Registry;
  trusted(event: object): boolean;
  session: Pick<ForestSessionOwner, "current" | "perform">;
  inputs: Inputs;
}

export function registerForestOperations({ ipcMain, trusted, session, inputs }: RouterDependencies): ForestOperations {
  const registered = new Set<string>();

  function register<S extends Scope, N extends Name<S>>(scope: S, name: N,
    dispatch: (current: ActiveForest | undefined, args: Args<S, N>) => unknown) {
    if (!Object.hasOwn(inputs[scope], name) || registered.has(name)) {
      throw new Error("Invalid Forest operation registration: " + name);
    }
    // Each entry is a tuple schema. Preserve its specific output after the scope/name lookup.
    const { input } = inputs[scope][name] as { input: z.ZodType<Args<S, N>> };
    registered.add(name);
    ipcMain.handle("forest:" + name, async (event, ...request: unknown[]) => {
      if (!trusted(event)) throw new Error("Unknown workspace caller");
      const sessionId = scope === "app" ? undefined : request.shift();
      const current = scope === "scoped" || sessionId !== undefined ? session.current(sessionId) : undefined;
      const args = input.safeParse(request);
      if (!args.success) throw new Error("Invalid arguments for Forest operation: " + name);
      const run = () => dispatch(current, args.data);
      const value = current ? await session.perform(current, run) : await run();
      if (!trusted(event)) throw new Error("Unknown workspace caller");
      return value;
    });
  }

  return {
    handle: (name, action) => register("app", name, (_current, args) => action(...args)),
    bound: (name, action) => register("scoped", name, (current, args) => action(current!, ...args)),
    attributed: (name, action) => register("attributed", name, (current, args) => action(current, ...args)),
    verify() {
      for (const group of Object.values(inputs)) {
        for (const name of Object.keys(group)) {
          if (!registered.has(name)) throw new Error("Missing Forest operation: " + name);
        }
      }
    },
  };
}
