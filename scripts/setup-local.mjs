import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { randomBytes } from "node:crypto";
if (existsSync(".env.local")) {
  console.log(
    ".env.local já existe e foi preservado. Confira o README para configuração manual.",
  );
  process.exit(0);
}
const output = execFileSync(
  "node_modules/.bin/supabase",
  ["status", "-o", "env"],
  { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
);
const values = Object.fromEntries(
  output
    .split("\n")
    .filter((l) => l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "")];
    }),
);
if (
  !values.ANON_KEY ||
  !values.SERVICE_ROLE_KEY ||
  !["localhost", "127.0.0.1", "[::1]"].includes(
    new URL(values.API_URL).hostname,
  )
)
  throw new Error("Supabase local indisponível. Execute npm run db:start.");
let file = readFileSync(".env.example", "utf8").replace(
  /^NEXT_PUBLIC_SUPABASE_URL=.*$/m,
  `NEXT_PUBLIC_SUPABASE_URL=${values.API_URL}`,
);
for (const [key, value] of Object.entries({
  NEXT_PUBLIC_SUPABASE_ANON_KEY: values.ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: values.SERVICE_ROLE_KEY,
  DEMO_PASSWORD: randomBytes(18).toString("base64url"),
}))
  file = file.replace(`${key}=`, `${key}=${value}`);
writeFileSync(".env.local", file, { mode: 0o600 });
chmodSync(".env.local", 0o600);
console.log(
  "Configuração local criada em .env.local, sem imprimir segredos. Continue com npm run demo:seed.",
);
