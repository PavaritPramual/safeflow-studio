import { createApp } from "./home.ts";

const app = createApp();
const address = await app.listen({ host: process.env.HOST ?? "127.0.0.1", port: 3000 });
console.log(`SafeFlow Studio listening at ${address}`);
