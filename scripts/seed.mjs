import { mkdir, writeFile } from "node:fs/promises";
import {
  localOnly,
  admin,
  login,
  rpc,
  fakeCPF,
  fixtureDraft,
  password,
} from "./demo-utils.mjs";
localOnly();
const db = admin();
const people = [
  ["professor@atlas.example", "Ana Costa", "teacher"],
  ["outro-professor@atlas.example", "Pedro Lima", "teacher"],
  ["aluno@atlas.example", "Lucas Andrade", "student"],
];
const {
  data: { users },
  error: usersError,
} = await db.auth.admin.listUsers();
if (usersError) throw usersError;
for (const [email, name, role] of people) {
  let user = users.find((u) => u.email === email);
  if (!user) {
    const { data, error } = await db.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name },
    });
    if (error) throw error;
    user = data.user;
  } else {
    const { error } = await db.auth.admin.updateUserById(user.id, { password });
    if (error) throw error;
  }
  const { error } = await db
    .from("profiles")
    .update({ role, name })
    .eq("id", user.id);
  if (error) throw error;
}
const teacher = await login(people[0][0]),
  student = await login(people[2][0]);
const rid = await rpc(teacher, "register_student", {
  p_name: "Lucas Andrade",
  p_cpf: fakeCPF(),
  p_email: people[2][0],
  p_objective: "Hipertrofia",
  p_level: "Intermediário",
});
const { data: rel } = await teacher
  .from("relationships")
  .select("*")
  .eq("id", rid)
  .single();
if (rel.status === "pending") {
  const { data: inv } = await teacher
    .from("invitations")
    .select("id")
    .eq("relationship_id", rid)
    .eq("status", "pending")
    .single();
  const {
    data: { user },
  } = await teacher.auth.getUser();
  const delivery = await rpc(db, "invitation_delivery", {
    p_id: inv.id,
    p_teacher: user.id,
  });
  await rpc(student, "accept_invitation", { p_token: delivery.token });
}
await rpc(teacher, "register_student", {
  p_name: "Beatriz Souza",
  p_cpf: fakeCPF("876543210"),
  p_email: "convite@atlas.example",
  p_objective: "Condicionamento",
  p_level: "Iniciante",
});
const { data: catalog } = await teacher
  .from("exercises")
  .select("*")
  .is("owner_id", null)
  .order("id");
const { data: existing } = await teacher
  .from("plans")
  .select("*")
  .eq("relationship_id", rid)
  .limit(1);
if (!existing.length) {
  const draft = fixtureDraft(catalog);
  const plan = await rpc(teacher, "save_plan", {
    p_id: null,
    p_relationship: rid,
    p_template: false,
    p_draft: draft,
    p_revision: 0,
  });
  await rpc(teacher, "publish_plan", {
    p_id: plan.id,
    p_revision: plan.revision,
  });
  const sid = await rpc(student, "start_session", {
    p_plan: plan.id,
    p_division: draft.divisions[0].id,
  });
  for (const e of draft.divisions[0].exercises)
    for (let n = 1; n <= e.sets; n++)
      await rpc(student, "record_set", {
        p_session: sid,
        p_prescription: e.id,
        p_number: n,
        p_status: "done",
        p_reps: 12,
        p_load: e.load,
        p_seconds: null,
      });
  await rpc(student, "finish_session", { p_session: sid, p_confirm: false });
  const running = await rpc(student, "start_session", {
    p_plan: plan.id,
    p_division: draft.divisions[1].id,
  });
  const e = draft.divisions[1].exercises[0];
  await rpc(student, "record_set", {
    p_session: running,
    p_prescription: e.id,
    p_number: 1,
    p_status: "done",
    p_reps: 10,
    p_load: 20,
    p_seconds: null,
  });
  await rpc(teacher, "save_plan", {
    p_id: null,
    p_relationship: null,
    p_template: true,
    p_draft: { ...fixtureDraft(catalog), title: "Hipertrofia • Base A/B/C" },
    p_revision: 0,
  });
}
await mkdir(".local", { recursive: true });
await writeFile(
  ".local/demo-access.md",
  `# Acessos fictícios locais\n\nSenha de todas as contas: ${password}\n\n${people.map(([email, name, role]) => `- ${name} (${role}): ${email}`).join("\n")}\n\nCaixa de convites: http://127.0.0.1:54324\n`,
  { mode: 0o600 },
);
console.log(
  "Demonstração persistida: dois professores, um aluno ativo, vínculo pendente, ficha A/B/C, modelo, histórico e sessão em andamento. Acessos em .local/demo-access.md (não versionado).",
);
