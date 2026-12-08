# GymSheet

Gestão de fichas de musculação para professores e alunos. Aplicação GymSheet, conforme [briefing](Prompts/Prompt-1.md). Aplicação em português com Next.js App Router, TypeScript estrito, Tailwind CSS, Supabase Auth e PostgreSQL com RLS.

Professor: alunos e convites por CPF, biblioteca de exercícios, modelos, editor com divisões e prescrição em linha, publicação de versões e histórico. Aluno: aceite de convite, fichas publicadas, execução no celular, retomada, correção/pulo de séries, descanso e evolução por exercício.

## Executar localmente

Pré-requisitos: Node.js 22.12+ e npm; Docker com daemon ativo e acesso do usuário ao socket. Portas 3000 e 54320–54326 livres. O primeiro início baixa as imagens do Supabase. Não exige uma conta Supabase hospedada.

```bash
npm ci
npm run db:start
npm run setup:local
npm run demo:seed
npm run dev
```

Abra [http://localhost:3000](http://localhost:3000). Use esse endereço, pois `APP_URL` define a origem permitida e os links de e-mail. Os acessos fictícios e a senha gerada estão em `.local/demo-access.md`, arquivo privado ignorado pelo Git. Há dois professores, um aluno ativo, outro vínculo pendente, uma ficha A/B/C, um modelo, uma sessão concluída e outra em andamento. As métricas são calculadas desses registros.

O catálogo global é carregado por `supabase/seed.sql`. O seed de demonstração usa o serviço de autenticação e RPCs reais, é restrito a endereço local e pode ser executado novamente sem duplicar a ficha inicial. Nunca execute dados de demonstração em produção.

Para parar o banco preservando dados: `npm run db:stop`. Para recriar **somente o ambiente local descartável**, removendo seus dados: `npm run db:reset` e `npm run demo:seed`. As migrações são aplicadas automaticamente na primeira inicialização; `db:reset` reaplica todas do zero.

## Configuração e autenticação

`.env.example` contém somente nomes e valores públicos locais. `setup:local` obtém as chaves do CLI sem imprimi-las, gera uma senha de demonstração, cria `.env.local` com permissão 0600 e preserva arquivos já existentes. Alternativamente, copie `.env.example` e preencha com `npx supabase status -o env`.

- `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_ANON_KEY`: cliente público. Não concedem acesso sem sessão/RLS.
- `SUPABASE_SERVICE_ROLE_KEY`: exclusivamente servidor e scripts locais. Nunca prefixar com `NEXT_PUBLIC_`.
- `APP_URL`: origem exata da aplicação, incluindo protocolo e porta. Em produção, use HTTPS e configure os redirecionamentos correspondentes no Supabase Auth.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`: envio de convites. No desenvolvimento, `127.0.0.1:54325`. Para SMTP externo, configure também usuário/senha quando necessário. Produção exige provedor SMTP e remetente verificado; configurar o SMTP do Supabase Auth para confirmação e recuperação de conta.
- `DEMO_PASSWORD`: somente scripts de dados fictícios locais; 12+ caracteres. Não é uma senha fixa do produto.

Cadastro público cria somente perfil de aluno. Professores são provisionados por operador: criar/confirmar o usuário no Supabase Auth e atualizar `public.profiles.role` para `teacher` com credenciais administrativas. O cliente não tem permissão de alterar o papel, inclusive por chamada direta. Metadados de signup não definem papéis. O seed faz esse provisionamento apenas nas contas fictícias.

## Convite sem e-mail externo

1. Entre como professor, abra **Alunos → Adicionar aluno** e informe nome, CPF válido e e-mail fictício. CPF com máscara ou sem máscara representa a mesma identidade. Para conta existente, o destino efetivo será o e-mail já verificado; o professor não recebe essa informação.
2. Abra a caixa local [Mailpit](http://127.0.0.1:54324). Use somente em desenvolvimento: ela contém links privados de teste.
3. Abra o convite em outra sessão do navegador. Se precisar, use **Recebi um convite**, crie o acesso com o e-mail destinatário e confirme-o pela mensagem de autenticação no Mailpit. Depois entre e aceite o acompanhamento. O convite fica guardado somente na sessão daquele navegador até ser aceito.
4. O professor pode preparar a ficha enquanto o vínculo está pendente. O aluno precisa aceitar e a ficha precisa ser publicada para aparecer em **Treino**.

Convites expiram em 72 horas, são de uso único e podem ser reenviados ou revogados no cadastro. O reenvio invalida o token anterior. Falha de SMTP preserva o vínculo e mostra a ação de reenvio. Token é fragmento do link (não parâmetro de requisição) e fica somente como hash no banco. Não compartilhe mensagens, tokens ou a caixa local.

## Usar o produto

- **Fichas → Criar ficha**: selecione aluno, defina título/objetivo, divisões e dias opcionais. Marque vários exercícios na biblioteca e adicione de uma vez. Ajuste séries, faixa de repetições/duração, carga sugerida, descanso e observações na própria linha. Reordene com arraste ou os botões Subir/Descer.
- **Salvar rascunho** mantém a edição privada. O estado de salvamento é visível. Alterações ainda não salvas ganham uma cópia de recuperação no mesmo aparelho; uma edição concorrente no banco é rejeitada para não sobrescrever outra janela.
- **Publicar ficha** valida a prescrição e cria uma versão imutável. Revisões passam a valer no próximo treino iniciado. A sessão em andamento e o histórico mantêm o snapshot original.
- **Modelos** geram cópias independentes. Exercícios próprios usados em fichas devem ser arquivados; só os sem referências permitem exclusão definitiva.
- **Treino**: aluno escolhe divisão, inicia/continua, informa os valores realizados e conclui, corrige ou pula séries. Cada confirmação é persistida. A carga sugerida permanece separada da realizada. Descanso é restaurado pelo horário de término.
- Se uma confirmação falhar, o registro fica pendente neste aparelho. **Tentar novamente** reenvia sem criar duplicatas. Não há modo completo de uso sem internet: é preciso conexão para abrir a aplicação e confirmar gravações.
- **Finalizar treino** exige confirmação quando há séries pendentes. **Histórico** mostra a execução original e permite filtrar por data, aluno (professor) e exercício. Encerrar vínculo preserva conta, histórico e outros acompanhamentos; sessões abertas nesse vínculo são finalizadas com os registros já salvos.

## Verificações

Com o banco configurado e a demonstração carregada:

```bash
npm run typecheck
npm run lint
npm test
npm run test:integration
npm run build
npm run start
# Em outro terminal, com a aplicação em localhost:3000:
npx playwright install chromium
npm run test:e2e
```

Testes de unidade verificam CPF, validações de prescrição, cópias e resumo de execução. Integração usa Supabase/PostgreSQL real e cobre concorrência, convites, RLS, versões, idempotência, papel, arquivo e encerramento. Os testes criam contas fictícias próprias, separadas das contas da demonstração; vínculos de teste permanecem isolados nessas contas e desaparecem com `db:reset`.

Navegador verifica professor → convite SMTP local → ficha A/B → publicação → registro mobile → recarga → falha/reenvio → correção → finalização → histórico do professor, além da largura de 360 px e desktop. Capturas sem credenciais ficam em `.local/screenshots/`. Relatórios de falha do Playwright podem conter valores de formulários; são ignorados pelo Git e devem ser tratados como privados. [Evidências e limites](docs/validacao.md).

Se o build falhar somente no sandbox do agente ao executar subprocessos de TypeScript, repita no terminal normal. Isso não exige alterar o projeto. Em distribuições não suportadas pelo Playwright, pode ser necessário instalar as dependências de sistema do Chromium conforme a mensagem do instalador.

## Organização

- `src/domains/`: tipos, regras e validação compartilhada.
- `src/app/api/`: validação de servidor, sessão verificada, comandos e consultas sujeitos a RLS.
- `src/components/`: áreas do professor e aluno, editor e execução.
- `src/lib/`: marca, clientes Supabase e entrega de convite no servidor.
- `supabase/migrations/`: modelo, restrições, índices, RLS e operações transacionais.
- `.spec/`, `prompts/`, `docs/decisoes/`: requisitos, tarefas, autorização e decisões.

Personalização: nome em `src/lib/brand.ts`; paleta e fontes nos tokens iniciais de `src/app/globals.css`. As fontes são empacotadas localmente, sem requisição ao Google durante build ou uso.

Limites atuais: sem envio SMTP de produção configurado, sem publicação externa e sem revisão humana registrada. Consultas da primeira versão carregam até 1.000 registros por tabela (limite local da API); paginação é a próxima melhoria para bases maiores. Não há recuperação da cópia local em outro aparelho. Credenciais de produção e dados reais não foram usados.
