import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  localOnly,
  admin,
  login,
  rpc,
  fakeCPF,
  fixtureDraft,
  password,
  url,
  key,
} from "./demo-utils.mjs";
import { createClient } from "@supabase/supabase-js";
localOnly();
const db = admin();
const suffix = randomUUID().slice(0, 8),
  email = `test-${suffix}@atlas.example`;
for (const prefix of ["teacher", "other"]) {
  const { data, error } = await db.auth.admin.createUser({
    email: `${prefix}-${suffix}@atlas.example`,
    password,
    email_confirm: true,
    user_metadata: { name: "Professor de integração" },
  });
  if (error) throw error;
  const result = await db
    .from("profiles")
    .update({ role: "teacher" })
    .eq("id", data.user.id);
  if (result.error) throw result.error;
}
const teacher = await login(`teacher-${suffix}@atlas.example`),
  other = await login(`other-${suffix}@atlas.example`);
const {
  data: { user: owner },
} = await teacher.auth.getUser();
const {
  data: { user },
  error,
} = await db.auth.admin.createUser({
  email,
  password,
  email_confirm: true,
  user_metadata: { name: "Aluno de integração", role: "teacher" },
});
if (error) throw error;
const student = await login(email);
const checks = [];
assert.equal(
  (await student.from("profiles").select("role").eq("id", user.id).single())
    .data.role,
  "student",
);
checks.push("Metadados de cadastro não elevam o papel da conta");
async function denied(sb, name, args, label) {
  const { error } = await sb.rpc(name, args);
  assert.ok(error, label);
  checks.push(label);
}
const base = String(Math.floor(100000000 + Math.random() * 899999999));
const cpf = fakeCPF(base),
  masked = cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
await denied(
  teacher,
  "register_student",
  { p_name: "Aluno", p_cpf: "11111111111", p_email: email },
  "CPF inválido negado no PostgreSQL",
);
const args = {
  p_name: "Aluno de integração",
  p_cpf: cpf,
  p_email: email,
  p_objective: "Força",
  p_level: "Iniciante",
};
const [r1, r2] = await Promise.all([
  rpc(teacher, "register_student", args),
  rpc(teacher, "register_student", { ...args, p_cpf: masked }),
]);
assert.equal(r1, r2);
checks.push("Cadastro concorrente e CPF mascarado preservam um único vínculo");
assert.equal(await rpc(teacher, "find_student_by_cpf", { p_cpf: masked }), r1);
checks.push("Busca exata por CPF encontra somente o vínculo do professor");
assert.equal(await rpc(other, "find_student_by_cpf", { p_cpf: cpf }), null);
checks.push("Busca por CPF de outro contexto não revela a identidade");
const { data: inv } = await teacher
  .from("invitations")
  .select("*")
  .eq("relationship_id", r1)
  .eq("status", "pending")
  .single();
let delivery = await rpc(db, "invitation_delivery", {
  p_id: inv.id,
  p_teacher: owner.id,
});
const oldToken = delivery.token;
await denied(
  other,
  "accept_invitation",
  { p_token: delivery.token },
  "Conta diferente não assume identidade",
);
await rpc(teacher, "invitation_action", { p_id: inv.id, p_action: "revoke" });
await denied(
  student,
  "accept_invitation",
  { p_token: delivery.token },
  "Convite revogado negado",
);
await rpc(teacher, "invitation_action", { p_id: inv.id, p_action: "resend" });
delivery = await rpc(db, "invitation_delivery", {
  p_id: inv.id,
  p_teacher: owner.id,
});
await denied(
  student,
  "accept_invitation",
  { p_token: oldToken },
  "Reenvio invalida token anterior",
);
await db
  .from("invitations")
  .update({ expires_at: "2000-01-01T00:00:00Z" })
  .eq("id", inv.id);
await denied(
  student,
  "accept_invitation",
  { p_token: delivery.token },
  "Convite vencido negado",
);
await rpc(teacher, "invitation_action", { p_id: inv.id, p_action: "resend" });
delivery = await rpc(db, "invitation_delivery", {
  p_id: inv.id,
  p_teacher: owner.id,
});
await rpc(student, "accept_invitation", { p_token: delivery.token });
await denied(
  student,
  "accept_invitation",
  { p_token: delivery.token },
  "Convite usado negado",
);
const { data: catalog } = await teacher
  .from("exercises")
  .select("*")
  .is("owner_id", null)
  .order("id");
const draft = fixtureDraft(catalog);
draft.title = `Integração ${suffix}`;
let plan = await rpc(teacher, "save_plan", {
  p_id: null,
  p_relationship: r1,
  p_template: false,
  p_draft: draft,
  p_revision: 0,
});
assert.equal(
  (await student.from("plans").select("*").eq("id", plan.id)).data.length,
  0,
);
assert.equal(
  (await student.from("plan_versions").select("*").eq("plan_id", plan.id)).data
    .length,
  0,
);
checks.push("Rascunho privado para o aluno");
const invalid = structuredClone(draft);
invalid.divisions[0].exercises[0].mode = null;
await denied(
  teacher,
  "save_plan",
  {
    p_id: null,
    p_relationship: r1,
    p_template: false,
    p_draft: invalid,
    p_revision: 0,
  },
  "Prescrição sem tipo rejeitada por chamada direta ao banco",
);
const v1 = await rpc(teacher, "publish_plan", {
  p_id: plan.id,
  p_revision: plan.revision,
});
assert.equal(
  await rpc(teacher, "publish_plan", {
    p_id: plan.id,
    p_revision: plan.revision,
  }),
  v1,
);
checks.push("Publicação atômica e idempotente");
const [sid, sid2] = await Promise.all([
  rpc(student, "start_session", {
    p_plan: plan.id,
    p_division: draft.divisions[0].id,
  }),
  rpc(student, "start_session", {
    p_plan: plan.id,
    p_division: draft.divisions[0].id,
  }),
]);
assert.equal(sid, sid2);
checks.push("Início concorrente produz uma sessão");
const e = draft.divisions[0].exercises[0],
  set = {
    p_session: sid,
    p_prescription: e.id,
    p_number: 1,
    p_status: "done",
    p_reps: 12,
    p_load: 20,
    p_seconds: null,
  };
await Promise.all([
  rpc(student, "record_set", set),
  rpc(student, "record_set", set),
]);
await rpc(student, "record_set", { ...set, p_reps: 11, p_load: 22 });
let logs = (await student.from("set_logs").select("*").eq("session_id", sid))
  .data;
assert.equal(logs.length, 1);
assert.equal(logs[0].reps, 11);
assert.equal(Number(logs[0].load), 22);
checks.push("Reenvio idempotente e correção de série persistida");
const { data: session } = await student
  .from("sessions")
  .select("*")
  .eq("id", sid)
  .single();
assert.ok(Date.parse(session.rest_ends_at) > Date.now());
checks.push("Descanso persistido com horário de término");
const revised = structuredClone(draft);
revised.divisions[0].exercises[0].sets = 4;
plan = await rpc(teacher, "save_plan", {
  p_id: plan.id,
  p_relationship: r1,
  p_template: false,
  p_draft: revised,
  p_revision: plan.revision,
});
const v2 = await rpc(teacher, "publish_plan", {
  p_id: plan.id,
  p_revision: plan.revision,
});
assert.notEqual(v1, v2);
const { data: old } = await student
  .from("plan_versions")
  .select("*")
  .eq("id", v1)
  .single();
assert.equal(old.snapshot.divisions[0].exercises[0].sets, 3);
assert.equal(
  (await student.from("sessions").select("*").eq("id", sid).single()).data
    .version_id,
  v1,
);
checks.push("Revisão preserva snapshot e sessão iniciada");
await denied(
  teacher,
  "save_plan",
  {
    p_id: plan.id,
    p_relationship: r1,
    p_template: false,
    p_draft: draft,
    p_revision: 1,
  },
  "Edição concorrente rejeita revisão desatualizada",
);
await denied(
  student,
  "finish_session",
  { p_session: sid, p_confirm: false },
  "Finalização com séries pendentes exige confirmação",
);
await rpc(student, "finish_session", { p_session: sid, p_confirm: true });
await rpc(student, "finish_session", { p_session: sid, p_confirm: true });
const next = await rpc(student, "start_session", {
  p_plan: plan.id,
  p_division: draft.divisions[0].id,
});
assert.equal(
  (await student.from("sessions").select("*").eq("id", next).single()).data
    .version_id,
  v2,
);
await rpc(student, "finish_session", { p_session: next, p_confirm: true });
checks.push(
  "Novo treino usa revisão publicada e finalização pode ser repetida",
);
for (const [table, id] of [
  ["relationships", r1],
  ["plans", plan.id],
  ["sessions", sid],
  ["plan_versions", v1],
]) {
  const { data, error } = await other.from(table).select("*").eq("id", id);
  assert.ifError(error);
  assert.equal(data.length, 0);
}
assert.equal(
  (await other.from("set_logs").select("*").eq("session_id", sid)).data.length,
  0,
);
checks.push(
  "RLS nega leitura direta por ID de outro professor, incluindo séries",
);
await denied(
  other,
  "publish_plan",
  { p_id: plan.id, p_revision: plan.revision },
  "RPC de outro professor não publica ficha",
);
const direct = await student
  .from("profiles")
  .update({ role: "teacher" })
  .eq("id", user.id);
assert.ok(direct.error);
checks.push("Aluno não altera seu papel por DML");
await denied(
  student,
  "invitation_delivery",
  { p_id: inv.id, p_teacher: owner.id },
  "Cliente não acessa entrega privada de convite",
);
const anon = createClient(url, key, { auth: { persistSession: false } });
assert.ok((await anon.from("relationships").select("*")).error);
checks.push("Anônimo não lê vínculos");
// Mesmo CPF em outro contexto: nenhuma identidade/e-mail é revelada ao professor.
const second = await rpc(other, "register_student", {
  ...args,
  p_name: "Nome submetido por outro professor",
  p_email: `intruso-${suffix}@atlas.example`,
});
const { data: secondInv } = await other
  .from("invitations")
  .select("*")
  .eq("relationship_id", second)
  .single();
const {
  data: { user: otherUser },
} = await other.auth.getUser();
const privateDelivery = await rpc(db, "invitation_delivery", {
  p_id: secondInv.id,
  p_teacher: otherUser.id,
});
assert.equal(privateDelivery.email, email);
assert.equal(
  (await other.from("relationships").select("*").eq("id", second).single()).data
    .display_name,
  "Nome submetido por outro professor",
);
await rpc(student, "accept_invitation", { p_token: privateDelivery.token });
checks.push(
  "Conta existente aprova com identidade verificada; destino digitado não assume perfil",
);
const exid = await rpc(teacher, "save_exercise", {
  p_id: null,
  p_data: {
    name: "Movimento de integração",
    muscle: "Peito",
    equipment: "Halteres",
    instructions: "Controle",
    secondaryMuscles: "",
    mediaUrl: "",
  },
});
const customDraft = structuredClone(draft);
customDraft.divisions[0].exercises[0].exerciseId = exid;
const cp = await rpc(teacher, "save_plan", {
  p_id: null,
  p_relationship: null,
  p_template: true,
  p_draft: customDraft,
  p_revision: 0,
});
await denied(
  teacher,
  "remove_exercise",
  { p_id: exid, p_delete: true },
  "Exercício referenciado não pode ser excluído",
);
await rpc(teacher, "remove_exercise", { p_id: exid, p_delete: false });
assert.equal(
  (await teacher.from("exercises").select("*").eq("id", exid).single()).data
    .archived,
  true,
);
checks.push("Arquivar exercício preserva referência");
const unused = await rpc(teacher, "save_exercise", {
  p_id: null,
  p_data: { name: "Movimento sem uso", muscle: "Peito", equipment: "Halteres" },
});
await rpc(teacher, "remove_exercise", { p_id: unused, p_delete: true });
assert.equal(
  (await teacher.from("exercises").select("*").eq("id", unused)).data.length,
  0,
);
checks.push("Exercício próprio sem uso permite exclusão");
const interrupted = await rpc(student, "start_session", {
  p_plan: plan.id,
  p_division: draft.divisions[1].id,
});
await rpc(teacher, "update_relationship", {
  p_id: r1,
  p_name: "Aluno de integração",
  p_objective: "Força",
  p_level: "Iniciante",
  p_end: true,
});
assert.equal(
  (await rpc(student, "student_plans")).some((p) => p.id === plan.id),
  false,
);
assert.ok(
  (await student.from("sessions").select("*").eq("id", sid)).data.length,
);
assert.ok(
  (await student.from("plan_versions").select("*").eq("id", v1)).data.length,
);
assert.ok((await db.auth.admin.getUserById(user.id)).data.user);
assert.equal(
  (await other.from("relationships").select("*").eq("id", second).single()).data
    .status,
  "active",
);
checks.push(
  "Encerramento preserva conta, histórico, versão original e outro professor",
);
assert.equal(
  (
    await student
      .from("sessions")
      .select("status")
      .eq("id", interrupted)
      .single()
  ).data.status,
  "completed",
);
const otherPlan = await rpc(other, "save_plan", {
  p_id: null,
  p_relationship: second,
  p_template: false,
  p_draft: fixtureDraft(catalog),
  p_revision: 0,
});
const otherVersion = await rpc(other, "publish_plan", {
  p_id: otherPlan.id,
  p_revision: otherPlan.revision,
});
const otherSnapshot = (
  await student
    .from("plan_versions")
    .select("*")
    .eq("id", otherVersion)
    .single()
).data.snapshot;
const otherSession = await rpc(student, "start_session", {
  p_plan: otherPlan.id,
  p_division: otherSnapshot.divisions[0].id,
});
assert.notEqual(otherSession, interrupted);
await rpc(student, "finish_session", {
  p_session: otherSession,
  p_confirm: true,
});
checks.push(
  "Encerrar vínculo conclui sessão em andamento e permite treinar com outro professor",
);
// Limpeza das fixtures criadas por esta execução, sem tocar na demonstração.
const ids = [plan.id, cp.id, otherPlan.id];
await db
  .from("set_logs")
  .delete()
  .in("session_id", [sid, next, interrupted, otherSession]);
await db
  .from("sessions")
  .delete()
  .in("id", [sid, next, interrupted, otherSession]);
await db.from("plans").update({ published_version_id: null }).in("id", ids);
await db.from("plan_versions").delete().in("plan_id", ids);
await db.from("plans").delete().in("id", ids);
await db.from("exercises").delete().eq("id", exid);
console.log(checks.map((c, i) => `${i + 1}. OK — ${c}`).join("\n"));
console.log(
  `\n${checks.length} verificações de integração real passaram. Fixtures identificadas por ${suffix}; vínculos/identidade de teste preservados por integridade.`,
);
