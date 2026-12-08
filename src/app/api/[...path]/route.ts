import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { configured, supabaseServer } from "@/lib/supabase/server";
import { deliverInvitation } from "@/lib/mail";
import {
  studentSchema,
  exerciseSchema,
  savePlanSchema,
  setSchema,
  idSchema,
  validCPF,
} from "@/domains/validation";
export const dynamic = "force-dynamic";
export async function GET() {
  if (!configured())
    return NextResponse.json(
      { error: "Configure o Supabase conforme o README." },
      { status: 503 },
    );
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user)
    return NextResponse.json(
      { error: "Entre para continuar." },
      { status: 401 },
    );
  const { data: profile, error: pe } = await sb
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single();
  if (pe || !profile)
    return NextResponse.json(
      { error: "Não foi possível carregar o perfil." },
      { status: 500 },
    );
  const tables = [
    "relationships",
    "invitations",
    "exercises",
    "plans",
    "plan_versions",
    "sessions",
    "set_logs",
    "profiles",
  ] as const;
  const results = await Promise.all(tables.map((t) => sb.from(t).select("*")));
  if (results.some((r) => r.error))
    return NextResponse.json(
      { error: "Não foi possível carregar seus dados. Tente novamente." },
      { status: 500 },
    );
  const [
    relationships,
    invitations,
    exercises,
    plans,
    versions,
    sessions,
    logs,
    teachers,
  ] = results.map((r) => r.data || []);
  const { data: studentPlans, error } =
    profile.role === "student"
      ? await sb.rpc("student_plans")
      : { data: [], error: null };
  if (error)
    return NextResponse.json(
      { error: "Não foi possível carregar suas fichas." },
      { status: 500 },
    );
  return NextResponse.json(
    {
      profile,
      relationships,
      invitations,
      exercises,
      plans,
      versions,
      sessions,
      logs,
      teachers,
      studentPlans,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const canonicalOrigin = new URL(process.env.APP_URL || req.url).origin;
  if (req.headers.get("origin") !== canonicalOrigin)
    return NextResponse.json(
      { error: "Origem não autorizada." },
      { status: 403 },
    );
  if (!configured())
    return NextResponse.json(
      { error: "Configure o Supabase conforme o README." },
      { status: 503 },
    );
  const action = (await context.params).path.join("/");
  try {
    const body = await req.json();
    const sb = await supabaseServer();
    if (action === "auth/login") {
      const b = z
        .object({ email: z.email(), password: z.string().min(1) })
        .parse(body);
      const { error } = await sb.auth.signInWithPassword(b);
      return error
        ? NextResponse.json(
            { error: "Confira e-mail, senha e confirmação de e-mail." },
            { status: 400 },
          )
        : NextResponse.json({ ok: true });
    }
    if (action === "auth/signup") {
      const b = z
        .object({
          name: z.string().trim().min(2).max(100),
          email: z.email(),
          password: z
            .string()
            .min(12, "Use uma senha com pelo menos 12 caracteres"),
        })
        .parse(body);
      const { error } = await sb.auth.signUp({
        email: b.email,
        password: b.password,
        options: {
          data: { name: b.name },
          emailRedirectTo: `${process.env.APP_URL || req.nextUrl.origin}/auth/callback`,
        },
      });
      return error
        ? NextResponse.json(
            {
              error:
                "Não foi possível criar o acesso. Tente entrar ou recuperar sua senha.",
            },
            { status: 400 },
          )
        : NextResponse.json({
            ok: true,
            message:
              "Confira seu e-mail para confirmar o acesso. Depois entre para aceitar o convite.",
          });
    }
    if (action === "auth/recover") {
      const b = z.object({ email: z.email() }).parse(body);
      await sb.auth.resetPasswordForEmail(b.email, {
        redirectTo: `${process.env.APP_URL || req.nextUrl.origin}/auth/callback?next=/senha`,
      });
      return NextResponse.json({
        ok: true,
        message: "Se houver uma conta, você receberá as instruções por e-mail.",
      });
    }
    const {
      data: { user },
    } = await sb.auth.getUser();
    if (!user)
      return NextResponse.json(
        { error: "Sua sessão expirou. Entre novamente." },
        { status: 401 },
      );
    if (action === "auth/logout") {
      await sb.auth.signOut();
      return NextResponse.json({ ok: true });
    }
    if (action === "auth/password") {
      const b = z.object({ password: z.string().min(12) }).parse(body);
      const { error } = await sb.auth.updateUser(b);
      if (error) throw new Error("Não foi possível atualizar sua senha.");
      return NextResponse.json({ ok: true });
    }
    let rpc = "";
    let args: Record<string, unknown> = {};
    switch (action) {
      case "students/find": {
        const b = z
          .object({ cpf: z.string().refine(validCPF, "CPF inválido") })
          .parse(body);
        rpc = "find_student_by_cpf";
        args = { p_cpf: b.cpf };
        break;
      }
      case "students/save": {
        const b = studentSchema.parse(body);
        rpc = "register_student";
        args = {
          p_name: b.name,
          p_cpf: b.cpf,
          p_email: b.email,
          p_objective: b.objective,
          p_level: b.level,
        };
        break;
      }
      case "students/update": {
        const b = z
          .object({
            id: z.uuid(),
            name: z.string().trim().min(2).max(100),
            objective: z.string().max(500),
            level: z.string().max(50),
            end: z.boolean().default(false),
          })
          .parse(body);
        rpc = "update_relationship";
        args = {
          p_id: b.id,
          p_name: b.name,
          p_objective: b.objective,
          p_level: b.level,
          p_end: b.end,
        };
        break;
      }
      case "invitations/action": {
        const b = z
          .object({ id: z.uuid(), action: z.enum(["resend", "revoke"]) })
          .parse(body);
        rpc = "invitation_action";
        args = { p_id: b.id, p_action: b.action };
        break;
      }
      case "invitations/accept": {
        const b = z
          .object({ token: z.string().regex(/^[a-f0-9]{64}$/) })
          .parse(body);
        rpc = "accept_invitation";
        args = { p_token: b.token };
        break;
      }
      case "exercises/save": {
        const b = exerciseSchema.parse(body);
        rpc = "save_exercise";
        args = { p_id: b.id || null, p_data: b };
        break;
      }
      case "exercises/remove": {
        const b = z.object({ id: z.uuid(), delete: z.boolean() }).parse(body);
        rpc = "remove_exercise";
        args = { p_id: b.id, p_delete: b.delete };
        break;
      }
      case "plans/save": {
        const b = savePlanSchema.parse(body);
        rpc = "save_plan";
        args = {
          p_id: b.id,
          p_relationship: b.relationshipId,
          p_template: b.isTemplate,
          p_draft: b.draft,
          p_revision: b.revision,
        };
        break;
      }
      case "plans/publish": {
        const b = z
          .object({ id: z.uuid(), revision: z.number().int().positive() })
          .parse(body);
        rpc = "publish_plan";
        args = { p_id: b.id, p_revision: b.revision };
        break;
      }
      case "plans/archive":
        rpc = "archive_plan";
        args = { p_id: idSchema.parse(body).id };
        break;
      case "sessions/start": {
        const b = z
          .object({ planId: z.uuid(), divisionId: z.uuid() })
          .parse(body);
        rpc = "start_session";
        args = { p_plan: b.planId, p_division: b.divisionId };
        break;
      }
      case "sessions/set": {
        const b = setSchema.parse(body);
        rpc = "record_set";
        args = {
          p_session: b.sessionId,
          p_prescription: b.prescriptionId,
          p_number: b.number,
          p_status: b.status,
          p_reps: b.reps,
          p_load: b.load,
          p_seconds: b.seconds,
        };
        break;
      }
      case "sessions/finish": {
        const b = z.object({ id: z.uuid(), confirm: z.boolean() }).parse(body);
        rpc = "finish_session";
        args = { p_session: b.id, p_confirm: b.confirm };
        break;
      }
      case "sessions/rest":
        rpc = "end_rest";
        args = { p_session: idSchema.parse(body).id };
        break;
      case "profile/save": {
        const b = z
          .object({ name: z.string().trim().min(2).max(100) })
          .parse(body);
        rpc = "update_profile";
        args = { p_name: b.name };
        break;
      }
      default:
        return NextResponse.json(
          { error: "Ação não encontrada." },
          { status: 404 },
        );
    }
    const { data, error } = await sb.rpc(rpc, args);
    if (error) {
      // Mensagens de negócio são intencionais; detalhes SQL, chaves e dados nunca saem.
      const safe =
        error.code === "P0001"
          ? error.message
          : error.code === "23505"
            ? "O registro já existe. Reabra e tente novamente."
            : "Não foi possível salvar. Confira os dados e tente novamente.";
      return NextResponse.json({ error: safe }, { status: 400 });
    }
    let warning: string | undefined;
    if (action === "students/save") {
      const { data: inv } = await sb
        .from("invitations")
        .select("id")
        .eq("relationship_id", data)
        .eq("status", "pending")
        .maybeSingle();
      if (inv)
        try {
          await deliverInvitation(inv.id, user.id);
        } catch {
          warning =
            "Aluno salvo. Não foi possível enviar o convite. Use Reenviar convite.";
        }
    }
    if (action === "invitations/action" && args.p_action === "resend")
      try {
        await deliverInvitation(String(args.p_id), user.id);
      } catch {
        warning =
          "Convite atualizado. O envio falhou. Confira o SMTP e tente reenviar.";
      }
    return NextResponse.json({ data, warning });
  } catch (error) {
    if (error instanceof z.ZodError)
      return NextResponse.json(
        {
          error: error.issues
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .join("; "),
          fields: error.flatten(),
        },
        { status: 400 },
      );
    return NextResponse.json(
      {
        error:
          "Não foi possível concluir. Verifique a conexão e tente novamente.",
      },
      { status: 500 },
    );
  }
}
