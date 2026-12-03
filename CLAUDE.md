# TASK MANAGER — Agenda Inteligente de Tarefas

Sistema web (mobile-first, funciona no PC), **multiempresa**, para distribuir tarefas entre os **membros** da empresa
(todos pedem e recebem tarefas; cada um tem um **cargo**), com um **administrador** por empresa,
agenda automática, aparelhos (Área de Trabalho), logs e tutoriais.
Idioma da interface e dos textos: **português do Brasil**. Responda ao usuário em português.

## Estrutura
JavaScript puro, **sem build**: scripts clássicos carregados em ordem pelo `index.html`
(todos compartilham o escopo global; funciona até abrindo o arquivo direto, via `file://`).

```
index.html                 esqueleto HTML + ordem de carregamento dos scripts
confirmado.html            página do link de confirmação de e-mail (independente do app)
css/styles.css             tema (tokens em :root / [data-theme=dark]) e componentes
js/runtime/                config.js (escolhe o back-end + URL/chave pública do Supabase),
                           supabase-runtime.js (banco/login/tempo real no Supabase — produção),
                           local-runtime.js (localStorage + login simulado — desenvolvimento/testes).
                           Ambos expõem claude.use('db'|'auth'|'user') com a mesma API.
supabase/schema.sql        tabelas, RLS, funções, tempo real e visões (idempotente)
js/core/                   utils.js (DOM, datas, formatação, cripto, imagens),
                           constants.js (status, prioridades, cargos, PRESETS),
                           state.js (objetos `state` e `ui`, acesso ao banco)
js/domain/                 regras de negócio, sem HTML:
                           schedule.js (semana, findSlot, fitsAt, disponibilidade),
                           tasks.js (criar/aceitar/iniciar/concluir/reagendar),
                           company.js (empresa, membros, convites, funções, categorias, problemas),
                           holidays.js (endereço pelo CEP e feriados da cidade),
                           stock.js (estoque de materiais: saldo, mínimo, entradas e usos),
                           devices.js (aparelhos da empresa, tutoriais),
                           layout.js (ordem e grupos dos aparelhos),
                           auth.js (login, contas salvas, assinaturas onSnapshot)
js/views/                  funções que devolvem HTML (string): components, layout,
                           agenda, tasks, team, devices, account, notifications,
                           tutorials, modals, onboarding (entrar/criar empresa),
                           company (aba Empresa do administrador)
js/app/                    render.js (abas e render()), actions.js (o que cada botão faz),
                           events.js (listeners globais), drag.js (arrastar tarefas),
                           device-drag.js (arrastar aparelhos/grupos), main.js (boot)
tests/smoke.py             teste rápido (cadastro + login)
tests/e2e.py               teste ponta a ponta dos fluxos principais (relógio fixo, modo local)
tests/supabase_e2e.py      integração real com o Supabase (2 navegadores, tempo real, RLS) + limpeza
scripts/relatorio.py       relatórios em Markdown: commits | usuarios | tarefas | aparelhos | jornada × dia|semana|mes|intervalo
                           (usuarios = funcionários × solicitantes separados, desempenho por pessoa)
                           (os da empresa leem o Supabase só para leitura, `--empresa`; `empresas` lista);
                           a cada execução apaga de relatorios/ os .md/.pdf com mais de 7 dias (`limpar` só limpa)
scripts/relatorio-commits.sh  dados dos commits (usado por relatorio.py commits)
scripts/relatorio-pdf.py   .md do relatório → PDF diagramado, qualquer tipo (Playwright/Chromium; usar .venv/bin/python);
                           seções "## Gráfico — …" (tabela: rótulo + colunas numéricas) viram colunas agrupadas (SVG)
.claude/agents/relatorios.md, .claude/skills/relatorio/  agente + comando /relatorio (escolhem tipo/período/empresa,
                           escrevem o resumo e salvam em relatorios/ — fora do git — o .md e o .pdf)
scripts/capturas.py        refaz as imagens do README (docs/img/) com uma empresa de demonstração (modo local)
```

## Como rodar
`python -m http.server 8000` na pasta e abrir http://localhost:8000 (ou extensão Live Server).
Por padrão usa o **Supabase** (projeto `fguabpdfmqjcmvrpdicg`, região São Paulo).
Modo local (dados no localStorage, chave `tm_db_v1`): abrir com `?backend=local`
ou `localStorage.setItem('tm_backend','local')`.

## Banco (Supabase)
- Cada coleção é uma tabela `{id text, data jsonb}` + colunas geradas (`company`, `emp`, `req`, `dev`, `owner`,
  `to_user`…) usadas em índices e permissões. `update()` do app = função `doc_merge` (mescla jsonb);
  `db.call('join_with_invite', {code})` = entrar pelo link de convite; `claim_task` = assumir tarefa aberta;
  `username_available` / `email_for_username` = nome de usuário (RPCs validadas no servidor);
  `add_device_log` = anotação no log do aparelho por qualquer membro (o solicitante só acrescenta essa linha,
  "Anotação de <nome>: …", montada no banco).
- Login: Supabase Auth (`profiles.id = auth.uid()`); a coleção `cred` só existe no modo local.
  **Confirmação de e-mail ligada**: o signUp envia `{name, username}` nos metadados e o gatilho `handle_new_user`
  (em `auth.users`) cria o perfil (username repetido desfaz o cadastro). Sem sessão até confirmar: o app mostra
  "Confirme seu e-mail" (`ui.authMode='check'`, reenviar link); o link abre `confirmado.html` (lê o resultado na URL,
  apaga os tokens, oferece reenviar se expirou). Site URL/redirects no Supabase: `https://hyoyami.github.io/task-manager/**`
  e `localhost:8000`. Modelos de e-mail em português em `supabase/email/` (aplicar no painel quando houver SMTP próprio).
- RLS (ver `supabase/schema.sql`): cada tabela só mostra linhas da empresa do usuário (`my_company()`, só
  membros **ativos**). Tarefa: o solicitante cria e só solicitante/responsável alteram; aparelho: funcionários e
  admin cadastram/alteram (solicitante só com tarefa vinculada), apagam quem cadastrou e o admin; notificação só o
  destinatário lê; tutoriais: funcionários e admin editam; convites só o admin vê.
  O gatilho `guard_profile` impede autoaprovação: a própria pessoa só pode pedir entrada (`pending`), cancelar/sair
  ou virar admin da empresa que acabou de criar; o admin só aceita/muda papel (sol/func)/remove membros da empresa dele.
  Reencaixar a agenda (`scheduleWaiting`) só roda no cliente do próprio funcionário.
- No modo local não há RLS: `applyCompanyScope()` (domain/auth.js) filtra tudo por empresa no navegador.
- Mudou o esquema? Edite `supabase/schema.sql` e execute-o de novo (é idempotente).
- Visões para relatórios: `v_tasks`, `v_devices`.

Testes: `pip install playwright && playwright install chromium`, depois
`python tests/smoke.py` e `python tests/e2e.py` (modo local). Rode o e2e após qualquer mudança.
`python tests/supabase_e2e.py` testa contra o Supabase real (usa `~/.supabase-token` para criar as contas de teste
já confirmadas, sem enviar e-mail, e para limpar tudo no final).

## Modelo de dados (coleções do banco)
- `companies/<id>` — `{name, admin(uid), created, cats:[{name,icon}] (criadas), hidden:[] (de fábrica excluídas),
  probs:{categoria:[problema]}, probRec:{categoria:{problema:{n,u}}} (aviso periódico padrão do problema),
  cargos:{chave:{n, cats:[categoria]}}}` (funções e as categorias que cada uma vê),
  `taskModels:{id:{n, desc, cargo, kind:'comum'|'etapas'|'periodica', steps:[nome], rec:{n,u}, prio}}` (modelos de tarefa
  do admin, aba "Configurar tarefas"; `guard_company` só deixa o admin mudar),
  `addr:{cep,rua,num,comp,bairro,cidade,uf,ibge}`, `holidays:{ibge, at, years:{AAAA:[{d:'AAAA-MM-DD', n, t:'N'|'E'|'M'|'F', est?}]}}`.
- `invites/<código>` — `{company, role:'func', cargo, by, created}`. Link: `?convite=<código>` (entra direto, ativo, no cargo).
- `cred/<id>` — só no modo local: `{salt, hash, aid}` credenciais (PBKDF2 no navegador). `id` = hash do e-mail.
- `profiles/<aid>` — `{name, role:'admin'|'func' (membro), company, status:'pending'|'active', requestedAt, email, ck,
  theme, seen, start,end,bs,be (jornada),
  off:[{s,e,note, brk?, part?}] (folgas pontuais; brk = intervalo, part = ausência parcial), wk:[0..6] (folga semanal),
  noBreak (sem almoço fixo), extra:[{s,e,note}] (horas extras programadas), ws:{cargo,setup,layout}}`.
  `ws.layout` = organização dos aparelhos: `[{type:'dev',id} | {type:'group',id,name,cat?,items:[devId]}]`
  (sem layout, cada categoria vira um grupo — ver `js/domain/layout.js`).
  Solicitante: `devCatOrder:[categoria]` = ordem das categorias na aba Aparelhos.
  Categorias e problemas ficavam no perfil (`ws.cats/hidden/probs/areas`); agora ficam na empresa.
- `tasks/<id>` — `{title,desc,prio:'alta|neutra|baixa',dur,emp,req,status,start,initial,hist[],summary,
  dev,devName,devArea,devIp,devPrev,preset,tipo:'manutencao', pool, cat}`. `devPrev` = status do aparelho antes da tarefa.
  Tarefa aberta para a equipe: `pool:true`, `emp:null`, `cat` = categoria do aparelho.
  `cargo` = cargo de destino (modelo ou escolhido na hora; também "Reabastecer Tinta"), `model` = id do modelo,
  `kind:'comum'|'etapas'|'periodica'`, `steps:[{n, done?, by?}]` (por etapas). Periódica pode ter `want` = primeira data.
  Status: `aguardando` → `pendente`/`agendada` → `andamento` ⇄ `pausada` → `concluida` | `cancelada`.
  `worked` (min feitos antes de pausar), `ot` (minutos de hora extra registrados).
  Manutenção periódica: `rec:{n, u:'d'|'m'|'y'}`; a próxima ocorrência nasce `programada` com `want` = data,
  `series` = id da primeira e `dur` herdada.
- `stock/<id>` — `{company, name, unit, qty (saldo), min, by (quem cadastrou), created,
  moves:[{t, k:'in'|'out', q, note, task?, dev?, by}]}` — material do estoque (aba Estoque).
- `devices/<id>` — `{company, owner (quem cadastrou), name, ip, mac, area,
  status:'Operacional|Inoperante|Em manutenção|Fora de uso|Desativado|Desmontado', retiredAt, log[], created}`.
  Aparelho é **da empresa** (não tem responsável fixo). `mac` (`AA:BB:CC:DD:EE:FF`) é o identificador: único na empresa
  (coluna gerada + índice `devices_company_mac_key`), inclusive entre desativados/desmontados.
- `tasks`, `notifs`, `tutorials` também têm `company`.
- `notifs/<id>` — `{to,txt,at}`.
- `tutorials/<id>` — um documento por passo: `{cat,prob,order,img(dataURL),txt,by}`.
- localStorage (fora do banco): `theme`, `accts` (contas salvas), `tm_backend`; modo local: `aid` (sessão);
  Supabase: sessão do Auth, `tm_keep` (manter conectado) e `tm_sessions` (sessões das contas salvas).

**Não renomeie campos nem chaves**: os dados já gravados nos navegadores dependem deles.

## Regras de negócio principais
- Papéis: só **admin** (criou a empresa; aba Empresa; vê todas as categorias) e **membro** (`role:'func'`). Não existe
  mais "solicitante": o antigo `role:'sol'` foi migrado para `func` (`isMember()` ainda aceita 'sol' por segurança).
  **Todo membro tem um cargo** (`profiles.ws.cargo`; sem cargo válido → tela "escolha o seu cargo", `needsCargo()` /
  `viewChooseCargo()`, antes das abas). **Todos pedem e recebem tarefas** (`canRequest()`/`executes()`): "+", agenda
  própria, aba Equipe, "Horário de trabalho e folgas", responsável/assumir tarefa aberta. O **cargo** define o resto
  (`cargoOf()`, `cargoName()`): categorias que atende (`canSeeCategory()`), `devAccess` — `'manage'` = Área de
  Trabalho + Configurações de trabalho + tutoriais (`managesDevice(s)()`) ou `'log'` = aba Aparelhos só para
  consultar/anotar (`logOnlyDevices()`) — e `stock` = aba Estoque (`hasStock()`). Abas por perfil: `tabsFor(profile)`.
  Cargos de fábrica: **Manutenção** (chave `ti`, o antigo "TI"; nome antigo gravado é trocado na leitura) e **Impressão**;
  cargos criados pelo admin (aba Empresa → Cargos) entram na mesma lista, por padrão cuidam dos aparelhos das suas
  categorias e sem estoque; o admin marca/desmarca "Cuida dos aparelhos" e "Aba Estoque" no cartão (`setCargoPermission()`).
  **Convite por cargo** (`invites.cargo`; `join_with_invite` põe o cargo); **pedido de entrada** sem papel — o admin
  escolhe o cargo ao aceitar (obrigatório); em Membros, só o seletor de cargo.
  No banco, quem executa uma tarefa com aparelho pode atualizar o status/log dele (`devices_update`: req **ou** emp).
- Conta nova → tela de entrada (`views/onboarding.js`): criar empresa (vira admin) ou pedir entrada (fica `pending`
  até o admin aceitar escolhendo o cargo). Link de convite (`?convite=`) entra direto, já no cargo do link.
- Empresa recém-criada tem `setup:false`: o admin passa pela etapa **"Aparelhos da empresa"** (`viewCompanySetup()`)
  antes das abas — cadastra aparelhos (ou marca "cadastrar depois") e conclui (`setup:true`). Empresas sem o
  campo são consideradas prontas.
- **Menu ☰** (sem emojis), em grupos: Configurações → **Minha conta** (`perfil`), **Configurar tarefas** (`tmodels`, admin e
  quem cuida dos aparelhos), **Configurações de trabalho** (`wcfg`); Ferramentas → Tutoriais, Estoque (admin); Sessão.
  "Empresa" não está no menu (é aba do admin). **Telas de configuração** usam `settingsPage(título, resumo, seções)`
  (views/components.js; seção = `{id, nav, title, desc, body, foot, danger}`, mais `settingsGroup`/`settingsItem`/
  `settingsEmpty`/`categoryMark`): navegação por seções (`data-sjump` → `jumpToSection()`; faixa fixa no celular, coluna
  lateral ≥ 900px; `syncSettingsNav()` marca a seção à vista), cartões com rodapé de ações; `SETTINGS_TABS` em render.js
  deixa o `main` mais largo. Ir direto a uma seção: `ui.jumpTo = '<id>'` ou `data-go="aba#secao"`.
- **Minha conta** (`viewAccount()`): Perfil, Aparência, e (membro ativo) **Horário** (`acc-jornada`), **Folgas e ausências**
  (`acc-folgas`: folga semanal, ausente hoje, ausência parcial, folgas pontuais), **Hora extra** (`acc-extra`), Segurança,
  Excluir conta. A antiga aba `folgas` virou atalho (`TAB_ALIASES`) para essa seção.
- **Configurar tarefas** (`viewTaskModels()`): Resumo, Tarefas pré-definidas (filtro por cargo `data-tmcg`), formulário
  (`tc-form`), **Tarefas periódicas** (`tc-periodicas`: periódica padrão do cargo `cp_*`/`data-cgper`, modelos periódicos e
  avisos dos problemas `data-pkedit="cat||i"`) e **Problemas dos aparelhos** (`tc-problemas`: chips `data-tcat` →
  `ui.tcfgCat`, `problemArea()`, `#pb_n`/`#pb_add`, `data-pedit`/`data-pdel`; editar abre `openProblemEdit()`). O funcionário
  vê só Problemas, das categorias do seu cargo. "Problemas" (`data-cat`) na lista de categorias abre essa seção.
- "Configurações de trabalho" (menu, aba `wcfg`) é **só do funcionário**: vê o seu cargo, cria categorias e exclui
  categorias **sem aparelhos** (as com aparelhos só o admin); os problemas ficam em Configurar tarefas. No banco, o gatilho `guard_company`
  deixa o funcionário mudar só categorias/problemas (funções só ganham categorias; nome/admin nunca).
  O admin faz tudo isso na aba Empresa e exclui aparelhos pela janela do aparelho ("Excluir aparelho").
- Excluir conta (Minha conta → Excluir conta; senha + digitar "EXCLUIR"): RPC `delete_my_account` —
  tarefas abertas que a pessoa pediu são canceladas, as que executaria voltam a ficar abertas para a equipe;
  o admin só exclui a conta depois de excluir a empresa. Excluir empresa (aba Empresa; senha + digitar o nome):
  RPC `delete_company` — apaga tarefas, aparelhos, tutoriais, convites e notificações da empresa; os membros
  ficam sem empresa (voltam à tela de entrada).
- A aba de aparelhos do funcionário/admin chama-se **"Área de Trabalho"** (chave interna `workstation`).
- **Cargos (funções) de fábrica**: TI e **Impressão** (`CARGO_PRESETS` em constants.js; `companyCargos()` sempre os
  inclui, `builtin`, sem "Excluir"). Impressão = categoria Impressora, `devAccess:'log'` (sem Área de Trabalho nem
  Configurações de trabalho: abas Agenda, Tarefas, Equipe, **Aparelhos** — só consultar/anotar no log — e **Estoque**;
  `logOnlyDevices()`, `tabsFor(profile)`, regras de `VIEWS` por perfil) e `periodic` = "Reabastecer Tinta": no cartão do
  cargo (Configurar tarefas → Periódicas) o admin escolhe intervalo, duração e responsável e `createCargoPeriodic()` grava o problema com
  aviso periódico na categoria e cria, para cada impressora sem essa tarefa, uma periódica alta (`programada` para agora →
  entra na agenda; `scheduleOwnPending()` encaixa no navegador do responsável quando chega).
- **Estoque** — tela no padrão dos sistemas de estoque: números no topo (materiais, para repor, atenção, usos em 30 dias),
  busca (`#stf_q`, filtra sem redesenhar), filtros por situação (`data-stf`), ordenação (`#stf_s`), cartão com selo da
  **faixa de risco** (`stockLevel()`: Zerado / Repor já = no mínimo ou dura ≤ 7 dias / Atenção = ≤ 1,5× o mínimo ou ≤ 15 dias /
  Saudável; sempre ícone + texto), barra do saldo com a marca do mínimo, consumo/dia, quanto **dura** e quando chega ao mínimo
  (`stockStats()`, média dos últimos 30 dias), uso por dia (30 barras) e "Movimentações recentes"; "Detalhes"
  (`openStockHistory()`) mostra os indicadores, o gráfico maior, o mínimo editável (`#sh_min`) e o saldo após cada movimento.
- **Estoque** (`viewStock()`, `hasStock()`: cargo com `stock` e o admin — admin pelo menu): materiais com saldo e mínimo
  (alerta e notificação ao admin quando chega no mínimo), entradas, usos ligados ao aparelho/tarefa e histórico; ao
  concluir uma tarefa, quem tem estoque informa o material usado (`#dn_mat`/`#dn_q`, confere o saldo antes). RLS: todos
  leem; func/admin cadastram e movimentam; apaga quem cadastrou ou o admin.
- Aba Empresa (admin): pedidos de entrada (contador na aba; aceitar com papel e função), membros (trocar papel
  sol/func e função, remover), links de convite, funções (quais categorias cada uma vê) e categorias/problemas.
- Aparelhos são da empresa; funcionário vê/organiza só os das categorias da sua função (`canSeeCategory()`);
  admin e solicitante veem todos. Manutenção: o solicitante escolhe quem atende entre os que cobrem a categoria
  (`eligibleEmployees()`); se só um puder, já vem marcado.
- **Quem recebe** (`canReceive()` / `taskAudience()` em `js/domain/taskmodels.js`; o mesmo vale no `claim_task`):
  tarefa com `cargo` (de um modelo, escolhida na hora ou o periódico do cargo, ex.: Reabastecer Tinta, mesmo com
  aparelho) → só as pessoas desse cargo e o admin; **com aparelho e sem cargo** (pedido de manutenção) → cargos que
  cuidam dos aparelhos (`devAccess !== 'log'`) da categoria e o admin; antigas sem cargo → regra antiga (categoria).
  **Nova tarefa** (`newTaskForm()` em views/tasks.js, "regra de 3 cliques": cargo → tarefa → Enviar): blocos
  1) **Para qual cargo** (chips `data-fcg`, valor em `#f_cg`, obrigatório; "+" da Equipe já escolhe), 2) **Qual tarefa**
  (chips das tarefas pré-definidas do cargo `data-fmod` → `#f_mod`, ou "✎ Outra tarefa" = `#f_t`; descrição `#f_d`
  **opcional**), 3) **Detalhes**: aparelho opcional `#f_v` (só os das categorias do cargo, `devicesForCargo()`) + chips dos
  problemas `data-pk` (`#f_k`), quem faz (`.f_e`, nenhum = aberta para o cargo) e prioridade segmentada `data-fp` → `#f_p`.
  Sem "Tipo de tarefa" e **sem opção de periódica**: a periódica vem do modelo periódico (data "Primeira vez em" `#f_rd`;
  depois desta semana → nasce `programada`) ou do aviso padrão do problema (`newTaskRecurrence()`). Toda tarefa nova
  grava o `cargo` escolhido (inclusive com aparelho). Tipos: **comum**, **por etapas** (`completeStep()`, botão `data-a="etapa"` "Concluir etapa i/n";
  a última vira o "Concluir" normal) e **periódica**. Modelos: menu → "Configurar tarefas" (aba `tmodels`; modelos só admin,
  ids `tm_*`, `saveTaskModel()`/`deleteTaskModel()`); um modelo pode servir a **vários cargos** (`cargos:[…]`, caixas
  `.tm_c`; `cargo` = o primeiro, como nos antigos; `modelCargos()`).
- Tarefa **sem responsável escolhido** vira "aberta para a equipe": aparece para todos que podem recebê-la
  (`canTakeTask()` → `canReceive()`). O primeiro que
  aceitar (escolhendo a duração) fica com ela — `claimTask()` → RPC `claim_task` (linha travada; recusa se já
  assumida ou se não é do cargo) — e ela é agendada pela urgência como no aceite normal.
- Solicitante cria a tarefa **sem duração**; só o funcionário define a duração e agenda
  (arrastando o cartão para um horário livre, tocando no cartão e depois no horário, ou botão "Auto").
- Agenda limitada à **semana corrente dentro do mês** (`currentWeek()`); `findSlot()` respeita jornada,
  intervalo, folgas (`off`), folga semanal (`wk`) e tarefas já marcadas.
- Todo encaixe automático segue a urgência (`placeByPriority()`): ao aceitar (botão "Aceitar") e ao reencaixar
  pendentes (`scheduleWaiting()`, ex.: após +15 min, início antecipado, folgas), a tarefa ignora as agendadas
  de urgência menor e ocupa o primeiro horário livre; essas são empurradas para depois, na mesma ordem
  (`pushBackLowerPriority()`). Tarefas iniciadas e as de urgência igual/maior não se mexem (FIFO entre iguais).
  Arrastar para um horário é escolha manual e não reorganiza nada.
- Agenda com visões **Dia / Semana / Mês** (`ui.agendaView`), setas que andam pela unidade da visão, botão "Hoje" e
  campo de data (`#ag_d`) para ir a qualquer data. Qualquer data pode ser **vista**; agendar (horários livres
  clicáveis, arrastar, "Tarefas para agendar") só na semana corrente. Semana/mês mostram as tarefas com horário e as
  periódicas programadas ("Prog."); tocar num dia abre a visão Dia. Campos com `data-live` (valor vindo do estado,
  ex.: data da agenda) não são preservados pelo `renderApp`.
- Agenda: em telas ≥ 900px, agenda à esquerda e painel "Em andamento" fixo à direita (cartão detalhado com
  progresso, tempo decorrido/restante, dados e histórico; atualiza a cada 30 s). No celular o painel fica no topo.
  Clicar no cartão fixo (fora dos botões) rola até a tarefa na agenda e a destaca (`focusTaskInAgenda()`).
  Cartões de tarefa: início → previsão de término no topo, linha, título; só a tarefa em andamento tem a borda
  inteira na cor da prioridade (`.card.running`).
- Encaixe automático nunca usa horário fora do expediente (aceitar depois da saída → primeiro horário do próximo dia
  de trabalho). **Iniciar fora do expediente** (`isOutsideWorkHours()`: antes da entrada, depois da saída, folga,
  ausência ou feriado) pede confirmação (`openStartOutsideHours()`, `#so_ok`) — é o único jeito de a tarefa entrar
  hoje fora do horário. Toque duplo: um 2º toque no mesmo cartão (data-a / data-d / data-claim) em < 0,7 s é
  ignorado (`isDoubleTap()` em app/events.js), pois o cartão é redesenhado e outro botão ocupa o mesmo lugar.
- **Pausar** (`pauseTask()`): guarda os minutos feitos em `worked` (+ `pausedAt`) e a tarefa pausada reserva na agenda
  só o que falta (`remainingMin()`; `taskEnd` usa isso), no próximo horário livre pela urgência. Outra tarefa pode ser
  iniciada no lugar (a pausada é empurrada). Só volta com "Retomar" (`resumeTask()`: `start`=agora, `resumedAt`).
  `reflowPausedTasks()` (ao iniciar/concluir/mudar duração/folgas, ao receber tarefas e a cada 30 s) reajusta a reserva:
  se não vale mais (passou sem retomar, ocupada, fora do expediente) vai para o próximo horário; se abriu espaço antes,
  adianta (sem histórico). Concluir depois de pausa soma os trechos (`dur` = trabalhado, bloco terminando agora).
- **Pausar depois do expediente** (`shiftEnded()`: passou da saída e não está em hora extra): abre "Seu expediente
  terminou" (`openEndOfDayPause()`). "Não" fecha (segue pausada, reserva normal); "Sim" (`#nd_ok`,
  `moveToNextDayFirst()`) reserva o restante no **primeiro horário do próximo dia de trabalho** (`nextDayFirstSlot()`,
  ignora as agendadas), mantendo pausada com `worked`/`ot`/histórico, e empurra as agendadas desse dia para depois,
  na mesma ordem (empurra antes de mover a pausada, por causa do `reflowPausedTasks()`).
- Uma tarefa em andamento por vez (por funcionário). Iniciar antes do horário puxa a tarefa para agora;
  concluir antes do previsto encurta a duração e libera o horário.
- Tarefa vinculada a aparelho vira "Manutenção"; o relato da conclusão vai para o log do aparelho. Em todo cartão de
  tarefa o aparelho aparece em destaque logo abaixo do título (`deviceChip()`: ícone + nome atual em negrito +
  categoria; `taskDevice()` usa os dados atuais do aparelho ou, se excluído, os gravados na tarefa).
  Status do aparelho (tudo registrado no log): tarefa criada → "Inoperante" (vermelho) até o funcionário iniciar;
  iniciada (andamento/pausada) → "Em manutenção" (amarelo); ao encerrar, se o status ainda for automático
  (Inoperante/Em manutenção): com outra tarefa aberta, segue o que ela pede; sem nenhuma, concluída → "Operacional",
  cancelada/recusada → **os registros que ela gerou saem do log** (`forgetTaskOnDevice()`; cada registro guarda
  `tasks:[id]` — `addDeviceLog(id, txt, patch, taskIds)`; nos antigos, as linhas de status que citam a tarefa) e o
  aparelho volta a Operacional. Ver `js/domain/tasks.js` (seção "Status do aparelho vinculado").
- **Manutenção periódica** (aviso padrão do problema, em Configurar tarefas → Problemas; escolher o problema na Nova tarefa já a
  torna periódica): intervalo em dias/meses/anos;
  a tarefa é criada já com prioridade **alta** e **não** deixa o aparelho inoperante (só vira "Em manutenção"
  ao iniciar; ao concluir volta a "Operacional"). Ao concluir, `scheduleNextOccurrence()` cria a próxima
  (`programada`, data = conclusão + intervalo; registra no log do aparelho). `activateDueTasks()` (ao receber
  tarefas e a cada 30 s, no navegador do responsável/solicitante) passa a programada para pendente (ou
  aguardando, sem duração/responsável) na semana da data, e ela é encaixada por urgência. Cancelar a
  programada encerra a repetição. Problemas da categoria são editáveis (nome + aviso padrão, `openProblemEdit()` /
  `saveProblem()`; renomear leva junto o tutorial): escolher um problema com aviso já torna a tarefa periódica.
  **Alerta na Área de Trabalho** (`periodicAlerts()` em domain/devices.js): para cada problema com aviso padrão
  da categoria, se o aparelho não tem tarefa aberta/programada desse problema, conta o prazo desde a última
  conclusão dele (ou desde o cadastro do aparelho) e mostra o aviso no cartão (ponto pulsando, laranja; vermelho
  se atrasado) a partir de metade do intervalo antes do fim, no máximo 30 dias antes (a cada 2 meses → falta 1 mês).
  A ligação é pelo nome do problema (`task.preset`). No banco, o responsável pode inserir a próxima ocorrência (política `tasks_insert`).
- **Endereço e feriados** (`js/domain/holidays.js`): criar a empresa exige CEP + número (ViaCEP preenche rua, bairro,
  cidade, UF e o código IBGE; cidade/UF travadas). Os feriados da cidade (ano atual e o seguinte) vêm do
  feriados-brasil (github.com/joaopbini/feriados-brasil, via jsDelivr: nacional/estadual/municipal/facultativo) e,
  para ano ainda não publicado, da BrasilAPI (nacionais; Carnaval = facultativo) + estaduais/municipais do ano
  anterior projetados (`est:1`, "previsto"; móveis pela Páscoa). Ficam gravados na empresa (`ensureHolidays()`,
  admin/funcionário, recarrega a cada 30 dias ou ao mudar a cidade). Feriado oficial (N/E/M) = dia sem expediente:
  `findSlot`/`fitsAt` pulam, a agenda mostra "Feriado …: nome" e `requeueHolidayTasks()` reagenda as tarefas que
  caírem nele; ponto facultativo (F) só aparece como aviso. Só o admin muda o endereço (aba Empresa; `guard_company`).
- O funcionário define o horário de trabalho (entrada, saída e almoço) em Minha conta → "Horário"
  (validação: entrada < almoço início < almoço fim < saída). Caixa **"Não tenho horário fixo de almoço"**
  (`profiles.noBreak`): `breakOf()` fica vazio e a Agenda (dia de hoje, própria) mostra **"Iniciar intervalo"**
  (`openBreakDialog()`: nome — Almoço/Café/Saída rápida ou livre — e duração) → `startBreak()` grava em `off`
  `{s, e, note, brk:1}`, pausa a tarefa em andamento (o que falta vai para logo depois do intervalo) e empurra as
  agendadas que colidirem, na mesma ordem. "Encerrar intervalo" (`endBreak()`) corta o intervalo agora.
  Intervalos não aparecem na lista de folgas; a Equipe mostra "Em intervalo (nome) até hh:mm"
- **Hora extra programada** (Minha conta → seção "Hora extra", ou botão "Hora extra" na Agenda de hoje;
  `openOvertime()`, ids `he_*`): dia + início/fim + motivo → `addOvertime()` grava em `profiles.extra`. As regras de agenda
  usam **janelas de trabalho** (`workWindows()` = expediente normal + horas extras do dia, inclusive em folga/feriado):
  `findSlot`, `fitsAt`, `isOutsideWorkHours` e a linha do tempo (faixa "Hora extra" + horários livres) passam a
  considerá-las; ao programar, pendentes são encaixadas e a pausada adiantada. Remover (`removeOvertime()`) devolve
  para pendente o que estava marcado nela. **Hora extra registrada**: ao pausar/concluir (ou pausa automática), os
  minutos do trecho fora do expediente normal (`overtimeMin()`) somam em `task.ot` + histórico; aparece no cartão,
  no detalhe e no painel "Em andamento" — vale também para a imprevista (iniciar fora do horário com confirmação).
- **Ausência parcial** (Minha conta → Folgas e ausências → "Registrar", `openPartialAbsence()`, ids `pa_*`):
  dia + saída/volta + motivo (atalhos), com prévia das tarefas afetadas → `blockPeriod(s, e, note, 'part')` grava em
  `off` `{s, e, note, part:1}`; se já começou, pausa a tarefa em andamento; as agendadas que colidirem vão para depois,
  na mesma ordem. Aparece na lista de folgas (removível), na agenda ("Ausente: motivo") e na Equipe. `startBreak()`
  (intervalo) usa o mesmo `blockPeriod(..., 'brk')`.
- **Ausente hoje** (Minha conta → Folgas e ausências → "Marcar hoje como ausente", com confirmação): `markAbsentToday()`
  grava uma folga só do dia de hoje (`off` com `note:'Ausente'`) e leva as tarefas **agendadas** de hoje para o dia
  seguinte (`want` = amanhã; `placeByPriority`, pulando folgas/feriados; sem vaga na semana → pendente, e
  `scheduleNewWeek()` as encaixa na virada da semana). Iniciadas não se mexem. Desfaz removendo a folga "Ausente".
- Folga nova (semanal ou pontual) ou mudança no horário de trabalho devolve para "pendente" as tarefas
  agendadas que ficarem fora e reagenda automaticamente.
- "Tarefas para agendar" (agenda): mais urgentes primeiro. Em telas ≥ 900px é uma faixa lateral; no celular vira lista
  vertical com as 3 primeiras + "Ver todas (N)" (`ui.showAllWaiting`, `WAITING_PREVIEW`). A aba **Tarefas** mostra um
  contador das que esperam o aceite do usuário (`tasksToAccept()`: enviadas a ele + abertas que ele pode assumir).
- Faixa lateral (telas largas, inclusive tablet): desliza para o lado em qualquer parte do cartão; no toque só a alça ⠿
  (`.drag-handle`) arrasta para um horário (com o mouse, a linha do título `.drag-row` também). `pointercancel` só
  redesenha se havia arrasto (senão interrompia a rolagem); `renderApp` mantém a rolagem das `.strip`.
- **MAC e tirar de uso** (`checkDeviceData()`, `isRetired()`, `activeDevices()` em domain/devices.js): nome e IP são a
  posição na prateleira (ex.: A11 = coluna A, andar 11); o **MAC** identifica o aparelho — obrigatório para impressora
  (`needsMac()`), campo `#dv_m`/`#de_m`. **Só o MAC não repete**; nome e IP podem repetir à vontade.
  "Desativar aparelho" (`data-devoff`, `deactivateDevice()`; bloqueado com tarefa aberta, encerra as periódicas programadas)
  tira da organização/seletores/alertas; o desativado pode **voltar a uso** (`data-devback`,
  `#db_*`, pode atualizar nome/IP) ou ser **desmontado** (`data-devdism`, definitivo). Aparecem em "Desativados e desmontados".
- Cartão do aparelho na Área de Trabalho: "✎ Editar" (`openDeviceEdit()`, ids `de_*`) troca nome, IP e categoria
  (funcionário: só categorias da sua função) → `updateDeviceData()` registra no log, atualiza o nome/IP/categoria
  nas tarefas abertas ligadas e, na organização de quem editou, move do grupo da categoria antiga para o da nova.
  Excluir (quem cadastrou ou o admin) pede confirmação (`openDeviceDeleteConfirm()`, `#dx_ok`).
- O funcionário organiza os aparelhos na Área de Trabalho arrastando (mouse: cartão inteiro; toque: alça ⠿):
  borda de outro aparelho = reordena; meio = cria grupo (ou entra no grupo dele); fora dos grupos = solta.
- O solicitante pode **registrar no log** do aparelho (janela do aparelho → "Registrar no log", `#rl_t`/`data-rlg`,
  `addDeviceNoteAsMember()` → RPC `add_device_log`); a anotação aparece no histórico para todos. Não muda status/dados.
- Na aba Aparelhos do **solicitante**, os aparelhos de todos aparecem agrupados por categoria; ele só pode
  arrastar as categorias para reordenar (sem mover aparelhos nem desfazer grupos). A ordem é pessoal:
  `profiles/<id>.devCatOrder = [categoria…]` (`requesterCategoryOrder()` / `moveCategory()` em `js/domain/layout.js`).
- Qualquer pessoa enxerga a agenda de qualquer outra (seletor "Agenda de"), **completa**: todas as tarefas agendadas/em andamento/
  concluídas, de qualquer solicitante, e o painel "Em andamento" — só o dono da agenda mexe nela. As abas
  Tarefas/Histórico continuam individuais (as que a pessoa pediu ou executa).
- Aba Tarefas › Ativas: as tarefas da pessoa + as abertas que ela pode assumir, com filtros **"Criada por"**
  (`ui.taskReq`, `#tf_r`) e **"Vinculada a"** (`ui.taskEmp`, `#tf_e`; `'__none'` = sem usuário vinculado). As sem
  usuário vinculado (abertas para a equipe) ficam no final, sob "Sem usuário vinculado".
- **Aba Equipe** (`views/team.js`): um cartão por pessoa (grade `.team-grid`) com avatar, nome, **cargo**, disponibilidade
  (`employeeStatus()`), anel com o progresso da tarefa em andamento (`taskProgress()`: etapas feitas ou `workedMin`/`dur`),
  números "na fila" (aguardando/pendente/agendada), "pausadas" e "concluídas" (7 dias), barra empilhada e listas por situação
  que abrem/fecham (`data-tsec="<uid>:run|paused|queue|done"`, estado em `ui.teamOpen`; tocar na tarefa abre os detalhes).
  O "+" (`data-send`) abre a Nova tarefa já com a pessoa marcada (`presetCargo()`: o cargo dela; admin → o primeiro cargo).
- Ninguém é notificado das próprias ações (`notify()` ignora o próprio usuário).

## Convenções do código
- Nomes em inglês no código, textos da interface em português.
- `viewXxx()` devolvem o HTML de uma aba; componentes em `views/components.js`.
  Todo texto do usuário/banco passa por `esc()`; `when(cond, html)` e `each(lista, fn)` ajudam a montar HTML.
- `render()` redesenha tudo a partir de `state`/`ui`; não redesenha enquanto há campo de texto em foco
  em `<main>` (fora da Agenda) nem durante arrasto (`ui.drag`). Sem empresa ativa, só mostra a tela de entrada.
- `renderApp()` preserva, na mesma aba, o que a pessoa já preencheu/escolheu e ainda não salvou (o tempo real
  redesenha a tela a qualquer momento). Depois de salvar com sucesso, esvazie os campos com `clearFields(...ids)`.
  A tela de login (`renderLoggedOut()`) também preserva os campos. Login/cadastro e criação/entrada na empresa
  guardam um rascunho na sessão da aba (`tm_draft` em sessionStorage, **sem a senha**; `saveDraft`/`restoreDraft`)
  para sobreviver a recarregar a página no celular (puxar para atualizar — bloqueado por `overscroll-behavior` nessas
  telas — ou aba descartada ao abrir o e-mail); apagado com `clearDraft()` quando dá certo.
- Dados chegam crus em `raw` (domain/auth.js) e `applyCompanyScope()` monta `state`. Quando empresa/status do
  usuário mudam, `startSession()` reabre todas as assinaturas (o que o banco deixa ver mudou).
- Cliques passam por um listener global (`app/events.js`) que despacha para `ACTIONS_BY_ID[btn.id]`
  ou `ACTIONS_BY_DATA[chave do data-*]` (`app/actions.js`). Para um botão novo, adicione a entrada lá.
- Modais: `openModal(html, {wide})` / `closeModal()`; o botão `#dn_no` fecha qualquer modal.
- `say(msg)` mostra um toast; `notify(userId, txt)` cria notificação;
  `commitTask(id, patch, txt)` atualiza tarefa + histórico (e o estado local na hora).
- Ids de elementos com prefixo por tela (`a_` login, `ob_` entrada na empresa, `adm_` aba Empresa, `f_` nova tarefa,
  `dv_` aparelho, `p_`/`em_`/`pw_` conta, `o_` folga, `w_`/`wc_` workstation, `tu_` tutorial) — os testes dependem deles.
- Tema: variáveis CSS em `:root` e `:root[data-theme=dark]`.

## Limitações conhecidas / próximos passos
- Regras de agenda rodam no navegador; o RLS limita quem altera o quê, mas a lógica não é validada no
  servidor. Próximo passo possível: mover ações críticas para funções do banco (RPC).
- Fotos dos tutoriais ficam no jsonb (data URL); para muitas fotos, mover para o Supabase Storage.
- E-mails de confirmação: sem SMTP próprio, o Supabase grátis só envia ~2 e-mails/hora e só para membros da equipe do
  projeto, e não deixa mudar os modelos. Para usuários reais, configurar SMTP próprio (Authentication → Emails → SMTP).
- Só a categoria **Impressora** tem problemas pré-definidos de fábrica; faltam Computador, Raspberry Pi, Orange Pi, Móvel 0–3.
- Tutoriais (Menu ☰ → Tutoriais) estão prontos, mas sem conteúdo.
- Fotos de aparelhos ainda não existem (o cartão usa o ícone da categoria).
