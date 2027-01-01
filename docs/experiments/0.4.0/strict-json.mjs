import { readFileSync } from "node:fs";

// Check names before JSON.parse collapses repeated members. Only object braces and
// complete strings are relevant here. JSON.parse still checks the whole grammar.
export function parseJson(text) {
  const scopes = [];
  for (const [token, colon] of text.matchAll(/"(?:\\.|[^"\\])*"(\s*:)?|[{}]/g)) {
    if (token === "{") scopes.push(new Set());
    else if (token === "}") scopes.pop();
    else if (colon) {
      const key = JSON.parse(token.slice(0, -colon.length));
      const names = scopes.at(-1);
      if (!names) throw new SyntaxError("JSON key outside object");
      if (names.has(key)) throw new SyntaxError("Duplicate JSON key: " + key);
      names.add(key);
    }
  }
  return JSON.parse(text);
}

export function readJson(path) {
  const bytes = readFileSync(new URL(path, import.meta.url));
  return parseJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}
