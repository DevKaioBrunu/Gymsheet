import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
export const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
export const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export const password = process.env.DEMO_PASSWORD;
export function localOnly() {
  if (
    !url ||
    !["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname)
  )
    throw new Error("Este script só pode usar um Supabase local.");
  if (!password || password.length < 12)
    throw new Error("Defina DEMO_PASSWORD com pelo menos 12 caracteres.");
}
export const admin = () =>
  createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
export async function login(email) {
  const sb = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error)
    throw new Error("Falha ao entrar em conta fictícia: " + error.message);
  return sb;
}
export async function rpc(sb, name, args = {}) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data;
}
export function fakeCPF(base = "987654321") {
  let s = base;
  for (const n of [9, 10]) {
    let total = 0;
    for (let i = 0; i < n; i++) total += Number(s[i]) * (n + 1 - i);
    s += ((total * 10) % 11) % 10;
  }
  return s;
}
export function fixtureDraft(catalog) {
  const groups = [
    ["A • Peito e tríceps", [0, 1, 3], [1, 4]],
    ["B • Pernas", [4, 5, 6], [2, 5]],
    ["C • Costas e ombros", [8, 9, 11], [3]],
  ];
  return {
    title: "Força e consistência",
    objective: "Hipertrofia",
    level: "Intermediário",
    startDate: "",
    endDate: "",
    notes:
      "Priorize a execução. Anote a carga realizada e respeite o intervalo de descanso.",
    divisions: groups.map(([name, indexes, days]) => ({
      id: randomUUID(),
      name,
      days,
      exercises: indexes.map((n, i) => ({
        id: randomUUID(),
        exerciseId: catalog[n].id,
        name: catalog[n].name,
        sets: 3,
        mode: "reps",
        repsMin: 10,
        repsMax: 12,
        seconds: 30,
        load: i === 0 ? 20 : 10,
        rest: 60,
        notes: i === 0 ? "Desça com controle. Evite impulso." : "",
      })),
    })),
  };
}
