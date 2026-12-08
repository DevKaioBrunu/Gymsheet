import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import {
  admin,
  fakeCPF,
  localOnly,
  password,
} from "../../scripts/demo-utils.mjs";
async function login(page: Page, email: string) {
  await page.goto("/");
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(password!);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator(".topbar")).toBeVisible();
}
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}
test("painel real e editor responsivo", async ({ page, browser }) => {
  localOnly();
  await mkdir(".local/screenshots", { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, "professor@atlas.example");
  await expect(
    page.getByRole("heading", { name: "Vamos em frente, Ana." }),
  ).toBeVisible();
  await noOverflow(page);
  await page.screenshot({
    path: ".local/screenshots/painel-desktop.png",
    fullPage: true,
  });
  await page.goto("/fichas");
  await page.getByRole("link", { name: "Abrir ficha" }).first().click();
  await expect(
    page.getByRole("heading", { name: "Editar ficha", exact: true }),
  ).toBeVisible();
  await noOverflow(page);
  await page.screenshot({
    path: ".local/screenshots/editor-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await noOverflow(page);
  await page.screenshot({
    path: ".local/screenshots/editor-mobile.png",
    fullPage: true,
  });
  const title = page.getByLabel("Título da ficha", { exact: true });
  const originalTitle = await title.inputValue();
  await title.fill("Edição recuperável de teste");
  await page.context().setOffline(true);
  await page
    .getByRole("button", { name: "Salvar rascunho", exact: true })
    .click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Falha de conexão" }),
  ).toBeVisible();
  await page.context().setOffline(false);
  page.once("dialog", (d) => d.accept());
  await page.reload();
  await page
    .getByRole("button", { name: "Recuperar edição", exact: true })
    .click();
  await expect(title).toHaveValue("Edição recuperável de teste");
  await title.fill(originalTitle);
  await page
    .getByRole("button", { name: "Salvar rascunho", exact: true })
    .click();
  await expect(page.locator(".save-state")).toContainText("Rascunho salvo");
  const other = await browser.newPage();
  await login(other, "outro-professor@atlas.example");
  await other.goto(page.url());
  await expect(
    other.getByRole("heading", { name: "Ficha indisponível" }),
  ).toBeVisible();
  await other.close();
});
test("professor → convite local → publicação A/B → séries mobile → histórico", async ({
  browser,
  page,
  request,
}) => {
  localOnly();
  const db = admin(),
    suffix = randomUUID().slice(0, 8),
    teacherEmail = `e2e-prof-${suffix}@atlas.example`,
    studentEmail = `e2e-aluno-${suffix}@atlas.example`;
  for (const [email, name, role] of [
    [teacherEmail, "Professora de teste", "teacher"],
  ]) {
    const { data, error } = await db.auth.admin.createUser({
      email,
      password: password!,
      email_confirm: true,
      user_metadata: { name },
    });
    expect(error).toBeNull();
    const updated = await db
      .from("profiles")
      .update({ role })
      .eq("id", data.user!.id);
    expect(updated.error).toBeNull();
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, teacherEmail);
  await page
    .getByRole("link", { name: "Alunos", exact: false })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Adicionar aluno", exact: true })
    .click();
  await page.getByLabel("Nome completo").fill("Aluno de teste");
  await page
    .getByLabel("CPF", { exact: true })
    .fill(fakeCPF(String(Math.floor(100000000 + Math.random() * 899999999))));
  await page.getByLabel("E-mail do convite").fill(studentEmail);
  const register = page.waitForResponse((r) =>
    r.url().endsWith("/api/students/save"),
  );
  await page.getByRole("button", { name: "Salvar e enviar convite" }).click();
  const created = await (await register).json();
  expect(created.warning).toBeUndefined();
  expect(created.error).toBeUndefined();
  const rid = created.data;
  await expect(page.getByRole("dialog")).not.toBeVisible();
  // Lê somente a caixa SMTP local. O token não é impresso nem salvo em relatórios.
  let token = "";
  for (let attempt = 0; attempt < 10 && !token; attempt++) {
    const response = await request.get(
      `${process.env.MAILBOX_URL || "http://127.0.0.1:54324"}/api/v1/messages`,
    );
    const inbox = await response.json();
    const message = inbox.messages?.find((m: { To: { Address: string }[] }) =>
      m.To.some((to) => to.Address === studentEmail),
    );
    if (message) {
      const mail = await (
        await request.get(
          `${process.env.MAILBOX_URL || "http://127.0.0.1:54324"}/api/v1/message/${message.ID}`,
        )
      ).json();
      token =
        (mail.Text as string).match(/convite#token=([a-f0-9]{64})/)?.[1] || "";
    }
  }
  expect(Boolean(token)).toBe(true);
  await page.goto(`/fichas/nova?aluno=${rid}`);
  await page
    .getByLabel("Título da ficha", { exact: true })
    .fill("Plano de teste A/B");
  await page
    .locator(".library-item")
    .filter({ hasText: "Supino reto com barra" })
    .locator("input")
    .check();
  await page
    .locator(".library-item")
    .filter({ hasText: "Tríceps na polia" })
    .locator("input")
    .check();
  await page.locator(".library-footer button").click();
  await expect(page.locator(".prescription-row")).toHaveCount(2);
  await page
    .getByRole("button", { name: "Subir Tríceps na polia", exact: true })
    .click();
  await expect(page.locator(".prescription-row").first()).toContainText(
    "Tríceps na polia",
  );
  await page.getByRole("button", { name: "Divisão", exact: true }).click();
  await page.getByLabel("Nome da divisão", { exact: true }).fill("B • Pernas");
  await page
    .locator(".library-item")
    .filter({ hasText: "Agachamento livre" })
    .locator("input")
    .check();
  await page.locator(".library-footer button").click();
  const saving = page.waitForResponse((r) =>
    r.url().endsWith("/api/plans/save"),
  );
  await page
    .getByRole("button", { name: "Salvar rascunho", exact: true })
    .click();
  const plan = (await (await saving).json()).data;
  expect(plan.id).toBeTruthy();
  await expect(page.locator(".save-state")).toContainText("Rascunho salvo");
  const mobile = await browser.newContext({
    viewport: { width: 360, height: 800 },
    isMobile: true,
    hasTouch: true,
  });
  const student = await mobile.newPage();
  await student.goto(`/convite#token=${token}`);
  await student
    .getByRole("button", { name: "Recebi um convite", exact: true })
    .click();
  await student.getByLabel("Seu nome", { exact: true }).fill("Aluno de teste");
  await student.getByLabel("E-mail", { exact: true }).fill(studentEmail);
  await student.getByLabel("Senha", { exact: true }).fill(password!);
  await student
    .getByRole("button", { name: "Criar acesso", exact: true })
    .click();
  await expect(
    student.getByRole("status").filter({ hasText: "Confira seu e-mail" }),
  ).toBeVisible();
  const messages = await (
    await request.get(
      `${process.env.MAILBOX_URL || "http://127.0.0.1:54324"}/api/v1/messages`,
    )
  ).json();
  const confirmation = messages.messages.find(
    (m: { Subject: string; To: { Address: string }[] }) =>
      m.To.some((to) => to.Address === studentEmail) &&
      !m.Subject.includes("convite"),
  );
  expect(Boolean(confirmation)).toBe(true);
  const confirmationMail = await (
    await request.get(
      `${process.env.MAILBOX_URL || "http://127.0.0.1:54324"}/api/v1/message/${confirmation.ID}`,
    )
  ).json();
  const confirmationLink = (confirmationMail.Text as string).match(
    /https?:\/\/[^\s<>()]+/,
  )?.[0];
  expect(Boolean(confirmationLink)).toBe(true);
  await student.goto(confirmationLink!);
  await expect(
    student.getByRole("heading", { name: "Seu convite de acompanhamento" }),
  ).toBeVisible();
  await student.getByRole("button", { name: "Aceitar acompanhamento" }).click();
  await expect(
    student.getByRole("heading", { name: "Seu próximo treino está a caminho" }),
  ).toBeVisible();
  await expect(
    student.getByRole("heading", { name: "Plano de teste A/B" }),
  ).not.toBeVisible();
  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: "Publicar ficha", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Ficha publicada" }),
  ).toBeVisible();
  await student.reload();
  await expect(
    student.getByRole("heading", { name: "Plano de teste A/B" }),
  ).toBeVisible();
  await noOverflow(student);
  await student
    .locator(".student-division")
    .first()
    .getByRole("button", { name: "Iniciar treino" })
    .click();
  await expect(
    student.getByRole("heading", { name: "Foco na próxima série." }),
  ).toBeVisible();
  await student.getByLabel("Repetições", { exact: true }).fill("12");
  await student.getByLabel("Carga realizada (kg)").fill("25");
  await student
    .getByRole("button", { name: "Concluir série", exact: true })
    .click();
  await expect(
    student.getByRole("heading", { name: "Registrar série 2" }),
  ).toBeVisible();
  await student.reload();
  await expect(
    student.getByRole("heading", { name: "Registrar série 2" }),
  ).toBeVisible();
  await noOverflow(student);
  await student.screenshot({
    path: ".local/screenshots/treino-mobile.png",
    fullPage: true,
  });
  await mobile.setOffline(true);
  await student
    .getByRole("button", { name: "Concluir série", exact: true })
    .click();
  await expect(
    student.getByText("Há uma série aguardando confirmação."),
  ).toBeVisible();
  await mobile.setOffline(false);
  await student
    .getByRole("button", { name: "Tentar novamente", exact: true })
    .click();
  await expect(
    student.getByRole("heading", { name: "Registrar série 3" }),
  ).toBeVisible();
  await student.locator(".series-row").first().click();
  await expect(
    student.getByRole("heading", { name: "Corrigir série 1" }),
  ).toBeVisible();
  await student.getByLabel("Carga realizada (kg)").fill("30");
  await student.getByRole("button", { name: "Salvar correção" }).click();
  await expect(student.locator(".series-row").first()).toContainText("30 kg");
  student.once("dialog", (d) => d.accept());
  await student
    .getByRole("button", { name: "Finalizar treino", exact: true })
    .click();
  await expect(
    student.getByRole("heading", { name: "Mais um passo na sua evolução." }),
  ).toBeVisible();
  await student.getByRole("link", { name: "Ver meu histórico" }).click();
  await student.locator(".history-card").first().click();
  await expect(student.getByRole("dialog")).toContainText("30 kg");
  await page.goto(`/historico?aluno=${rid}`);
  await page.locator(".history-card").first().click();
  await expect(page.getByRole("dialog")).toContainText("30 kg");
  await mobile.close();
});
