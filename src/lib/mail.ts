import "server-only";
import nodemailer from "nodemailer";
import { brand } from "./brand";
import { supabaseAdmin } from "./supabase/server";
export async function deliverInvitation(id: string, teacher: string) {
  const { data, error } = await supabaseAdmin().rpc("invitation_delivery", {
    p_id: id,
    p_teacher: teacher,
  });
  if (error)
    throw new Error("Não foi possível preparar o convite. Tente reenviar.");
  if (!data) return;
  const link = `${process.env.APP_URL || "http://localhost:3000"}/convite#token=${data.token}`;
  const mail = nodemailer.createTransport({
    host: process.env.SMTP_HOST || "127.0.0.1",
    port: Number(process.env.SMTP_PORT || 54325),
    secure: Number(process.env.SMTP_PORT) === 465,
    ...(process.env.SMTP_USER
      ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } }
      : {}),
  });
  await mail.sendMail({
    from: process.env.SMTP_FROM || `${brand.name} <convites@atlas.example>`,
    to: data.email,
    subject: `Seu convite para o ${brand.name}`,
    text: `Um professor convidou você para acompanhar seus treinos no ${brand.name}. Entre com sua conta verificada ou crie seu acesso com este e-mail.\n\n${link}\n\nO convite é individual, pode ser usado uma vez e expira em 72 horas. Se não solicitou, ignore esta mensagem.`,
  });
}
