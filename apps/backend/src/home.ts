import Fastify from "fastify";
import type { HomeState, WindowEvent } from "../../../packages/contracts/home.ts";

export function createApp(clock: () => number = () => performance.now()) {
  const startedAt = clock();
  let state: HomeState = { windowOpen: false, acOn: true, fanOn: false, timeMs: 0 };
  const app = Fastify({ ajv: { customOptions: { coerceTypes: false, removeAdditional: false } } });

  app.register(async (home) => {
    home.get("/home/state", async () => state);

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
      state = {
        ...state,
        windowOpen: request.body.type === "window.open",
        timeMs: Math.max(state.timeMs, Math.floor(clock() - startedAt)),
      };
      return state;
    });
  }, { prefix: "/api/v1" });

  return app;
}
