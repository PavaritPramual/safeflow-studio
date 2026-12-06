import { randomUUID } from "node:crypto";
import { decide, type Reference } from "@safeflow/core";
import Fastify from "fastify";
import {
  homeCommands, type HomeCommand, type HomeState, type WindowEvent,
} from "../../../packages/contracts/home.ts";
import { homeModel, homeRuleReferences } from "@safeflow/core/home";

type Entry = Readonly<{
  sequence: number;
  source: "external-event" | "controlled-command";
  stateBefore: HomeState;
  stateAfter: HomeState;
}>;

type Run = {
  runId: string;
  startedAt: number;
  initialState: HomeState;
  state: HomeState;
  entries: Entry[];
};

export function createApp(
  clock: () => number = () => performance.now(),
  activeRules: readonly Reference[] = homeRuleReferences,
) {
  const runs = new Map<string, Run>();
  function newRun(): Run {
    const initialState = { ...homeModel.initialState, timeMs: 0 };
    const run: Run = {
      runId: randomUUID(), startedAt: clock(), initialState, state: initialState, entries: [],
    };
    runs.set(run.runId, run);
    return run;
  }

  let current = newRun();
  function snapshot(run: Run): HomeState {
    return { ...run.state, timeMs: Math.max(run.state.timeMs, Math.floor(clock() - run.startedAt)) };
  }

  const app = Fastify({ ajv: { customOptions: { coerceTypes: false, removeAdditional: false } } });
  app.register(async (home) => {
    home.get("/home/state", async () => current.state);

    home.post("/home/reset", async () => {
      current = newRun();
      return { runId: current.runId, state: current.state };
    });

    home.get<{ Params: { runId: string } }>("/home/runs/:runId", async (request, reply) => {
      const run = runs.get(request.params.runId);
      if (!run) return reply.code(404).send({ message: "Experiment run not found." });
      return { runId: run.runId, initialState: run.initialState, entries: run.entries };
    });

    home.post<{ Body: WindowEvent }>("/home/events", {
      schema: {
        body: {
          type: "object",
          required: ["type"],
          additionalProperties: false,
          properties: { type: { type: "string", enum: ["window.open", "window.close"] } },
        },
      },
    }, async (request) => {
      const stateBefore = snapshot(current);
      const stateAfter = { ...stateBefore, windowOpen: request.body.type === "window.open" };
      current.state = stateAfter;
      const entry = {
        sequence: current.entries.length + 1,
        source: "external-event",
        event: request.body.type,
        stateBefore,
        stateAfter,
      } as const;
      current.entries.push(entry);
      return stateAfter;
    });

    home.post<{ Body: { command: HomeCommand } }>("/home/commands", {
      schema: {
        body: {
          type: "object",
          required: ["command"],
          additionalProperties: false,
          properties: { command: { type: "string", enum: homeCommands } },
        },
      },
    }, async (request, reply) => {
      // No await between taking the snapshot, deciding, applying, and recording.
      const stateBefore = snapshot(current);
      const { timeMs, ...state } = stateBefore;
      const { command } = request.body;
      const model = homeModel.reference;
      const decision = decide([homeModel], { model, rules: activeRules, state, timeMs, command });
      const stateAfter = decision.outcome === "allow"
        ? { ...decision.nextState, timeMs }
        : current.state;
      current.state = stateAfter;

      const entry = {
        ...decision,
        runId: current.runId,
        sequence: current.entries.length + 1,
        source: "controlled-command",
        model,
        rules: activeRules,
        command,
        stateBefore,
        stateAfter,
      } as const;
      current.entries.push(entry);
      return reply.code(decision.outcome === "invalid" ? 500 : 200).send(entry);
    });
  }, { prefix: "/api/v1" });

  return app;
}
