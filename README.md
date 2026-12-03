<div align="center">

# TASK MANAGER

**Agenda inteligente de tarefas, manutenção e estoque para equipes**

Todo mundo pede e recebe tarefas — filtradas pelo **cargo** de cada pessoa —, a agenda de cada um se monta sozinha
(respeitando urgência, jornada, folgas e feriados da cidade), tarefas podem ser **comuns, por etapas ou periódicas**,
cada aparelho é identificado pelo **MAC** e tem histórico completo, e o **estoque** mostra quanto tempo cada material ainda dura.

[**Abrir o sistema →**](https://hyoyami.github.io/task-manager/)

![JavaScript](https://img.shields.io/badge/JavaScript-puro%2C%20sem%20build-262626?style=flat-square&logo=javascript&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL%20%2B%20Auth%20%2B%20Realtime-262626?style=flat-square&logo=supabase&logoColor=white)
![Playwright](https://img.shields.io/badge/testes-Playwright-262626?style=flat-square&logo=playwright&logoColor=white)
![Mobile first](https://img.shields.io/badge/celular%20e%20computador-mobile--first-262626?style=flat-square)

<br>

<img src="docs/img/agenda-desktop.png" alt="Agenda no computador, com a tarefa em andamento fixada à direita" width="78%">
&nbsp;
<img src="docs/img/agenda-celular.png" alt="Agenda no celular" width="19%">

</div>

---

## Sumário

- [Visão geral](#visão-geral)
- [Funcionalidades](#funcionalidades)
- [Telas](#telas)
- [Como funciona](#como-funciona)
- [Arquitetura](#arquitetura)
- [Como rodar](#como-rodar)
- [Banco de dados (Supabase)](#banco-de-dados-supabase)
- [Testes](#testes)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Scripts úteis](#scripts-úteis)
- [Limitações e próximos passos](#limitações-e-próximos-passos)

---

## Visão geral

O TASK MANAGER é um sistema web **multiempresa**, usado no celular (em campo) e no computador (na mesa).
Cada empresa tem seus dados isolados, um **administrador** e os **membros**. **Todo mundo pede e recebe tarefas** —
cada pessoa tem a própria agenda, define a duração do que recebe e executa (iniciar, pausar, concluir com relato).
Todo membro tem um **cargo**, que define o resto:

| Cargo | Além de pedir e receber tarefas |
|---|---|
| **Manutenção** | Cuida dos aparelhos das categorias do cargo (Área de Trabalho), dos problemas e dos tutoriais. |
| **Impressão** | Consulta e anota nos aparelhos, controla o **Estoque** de materiais e recebe a "Reabastecer Tinta" periódica de cada impressora. |
| **Cargos criados pelo administrador** | Escolhem as categorias que atendem, se cuidam dos aparelhos ou só consultam/anotam, e se têm a aba Estoque. |

O **administrador** cria a empresa, aceita membros (escolhendo o cargo) ou convida por link já com o cargo, cria e
configura cargos, cadastra aparelhos e define endereço e feriados.

A ideia central: **quem pede não precisa saber quando dá**. Quem pede descreve o problema; quem vai fazer só
informa quanto tempo leva e toca em **Aceitar** — o sistema encontra o horário, reorganiza pela urgência e avisa
todo mundo do que mudou.

## Funcionalidades

**Agenda inteligente**
- Encaixe automático pela urgência: tarefas mais urgentes passam na frente e as menos urgentes são empurradas, na mesma ordem.
- Respeita jornada, almoço (fixo ou sob demanda), folgas semanais e pontuais, ausências, horas extras e **feriados nacionais, estaduais e municipais** da cidade da empresa.
- Visões **Dia, Semana e Mês**, ir para qualquer data em dois toques, arrastar cartões para um horário.
- Uma tarefa em andamento por vez; **pausar** reserva só o tempo que falta e libera o lugar para outra; a reserva se reajusta sozinha.
- **Hora extra** programada (a agenda passa a usar esse tempo) e registrada automaticamente em cada tarefa.
- **Ausência parcial**, "ausente hoje" e **intervalo sob demanda** reorganizam o dia sem perder nada.
- Pausou depois do expediente? O sistema oferece levar a tarefa para ser **a primeira do próximo dia**.

**Tarefas**
- Tarefa direcionada a uma pessoa ou **aberta para a equipe** (o primeiro que aceitar fica com ela) — sempre filtrada pelo
  **cargo** escolhido por quem cria.
- **Nova tarefa em 3 cliques**: escolha o cargo, toque numa tarefa pré-definida dele (ou escreva outra) e envie. Descrição,
  aparelho, responsável e prioridade são opcionais e já vêm com padrão.
- Três tipos: **comum**, **por etapas** (conclui uma etapa de cada vez) e **periódica** (ao concluir, a próxima já nasce marcada).
- **Tarefas pré-definidas** (modelos) configuradas pelo administrador (menu → Configurar tarefas), cada uma para **um ou
  mais cargos**. Periódica só se define ali (ou no aviso padrão do problema do aparelho).
- Filtros por quem criou e por quem executa; histórico individual; notificações em tempo real.

**Área de Trabalho (aparelhos)**
- Aparelhos da empresa por categoria, com **status automático** (Inoperante → Em manutenção → Operacional) e **log** de tudo o que aconteceu.
- Organização livre arrastando (grupos, ordem), edição de nome/IP/categoria, alerta quando uma manutenção periódica está para vencer.
- **MAC** como identificação única da impressora (nome e IP são a posição na prateleira e podem repetir). Aparelho **desativado** sai de uso mantendo o histórico e pode voltar a uso ou ser **desmontado**.
- Problemas pré-definidos por categoria e **tutoriais** passo a passo com fotos.

**Estoque**
- Materiais com saldo e estoque mínimo (aviso quando chega nele), entradas e usos ligados à impressora e à tarefa.
- Barra do saldo com a marca do mínimo, **consumo médio por dia**, **quantos dias ainda dura** e quando chega ao mínimo.
- Faixas de risco (Zerado, Repor já, Atenção, Saudável), busca, filtros, gráfico de uso dos últimos 30 dias e registro das movimentações com o saldo após cada uma.
- Ao concluir uma tarefa, o material usado já sai do estoque.

**Empresa e contas**
- Cadastro com **confirmação de e-mail**, login por e-mail ou nome de usuário, contas salvas no aparelho.
- Endereço pelo **CEP** (rua, bairro e cidade preenchidos sozinhos) e feriados da cidade carregados automaticamente.
- Tema claro e escuro.

**Configurações**
- Telas de configuração no mesmo padrão: navegação por seções (coluna lateral no computador, faixa fixa no celular) e
  cartões com as ações no rodapé.
- **Minha conta** reúne perfil, aparência, horário de trabalho, folgas e ausências, hora extra e segurança.
- **Configurar tarefas** reúne tudo o que aparece na Nova tarefa: tarefas pré-definidas, tarefas periódicas (inclusive a
  periódica padrão do cargo, como "Reabastecer Tinta") e os problemas dos aparelhos de cada categoria.
- Menu organizado em Configurações, Ferramentas e Sessão; a aba Empresa traz dados, pedidos, convites, membros, cargos e categorias.

## Telas

<table>
  <tr>
    <td width="50%"><img src="docs/img/agenda-semana.png" alt="Agenda na visão semana"><br><sub><b>Semana</b> — tarefas por dia e feriados (domingo, 15/11, sem expediente).</sub></td>
    <td width="50%"><img src="docs/img/agenda-mes.png" alt="Agenda na visão mês"><br><sub><b>Mês</b> — calendário com as tarefas e os feriados da cidade.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/img/area-de-trabalho.png" alt="Área de Trabalho com aparelhos agrupados por categoria"><br><sub><b>Área de Trabalho</b> — aparelhos por categoria, com status em tempo real.</sub></td>
    <td><img src="docs/img/tarefas.png" alt="Aba Tarefas com filtros"><br><sub><b>Tarefas</b> — filtros "Criada por" e "Vinculada a"; aparelho em destaque em cada cartão.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/img/equipe.png" alt="Aba Equipe com um cartão por pessoa: cargo, progresso da tarefa em andamento, fila, pausadas e concluídas"><br><sub><b>Equipe</b> — cartão de cada pessoa: cargo, disponibilidade, progresso da tarefa em andamento, quantas estão na fila, pausadas e concluídas (listas que abrem e fecham) e "+" para criar uma tarefa já para ela.</sub></td>
    <td><img src="docs/img/empresa.png" alt="Aba Empresa com navegação por seções"><br><sub><b>Empresa</b> — dados, endereço e feriados, pedidos, convites, membros, cargos e categorias (administrador).</sub></td>
  </tr>
  <tr>
    <td><img src="docs/img/nova-tarefa.png" alt="Janela de nova tarefa em três blocos: cargo, tarefa e detalhes"><br><sub><b>Nova tarefa</b> — cargo → tarefa → Enviar; aparelho, problema, quem faz e prioridade já vêm com padrão.</sub></td>
    <td><img src="docs/img/aparelho-log.png" alt="Janela do aparelho com status e log"><br><sub><b>Aparelho</b> — status e log automático de cada manutenção.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/img/configurar-tarefas.png" alt="Configurar tarefas com tarefas pré-definidas, periódicas e problemas"><br><sub><b>Configurar tarefas</b> — tarefas pré-definidas, periódicas e problemas dos aparelhos, numa só tela.</sub></td>
    <td><img src="docs/img/nova-tarefa-etapas.png" alt="Nova tarefa a partir de um modelo por etapas"><br><sub><b>Tarefa pré-definida</b> — ao escolher o cargo aparecem as tarefas dele; as etapas já vêm prontas.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/img/tarefa-etapas.png" alt="Tarefa por etapas em andamento"><br><sub><b>Tarefa por etapas</b> — conclui uma etapa de cada vez; a última conclui a tarefa.</sub></td>
    <td><img src="docs/img/estoque.png" alt="Aba Estoque com indicadores, faixas de risco e movimentações"><br><sub><b>Estoque</b> — saldo, consumo por dia, quantos dias dura, faixas de risco e movimentações.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/img/minha-conta.png" alt="Minha conta com navegação por seções"><br><sub><b>Minha conta</b> — perfil, aparência, horário, folgas e ausências, hora extra e segurança numa só tela.</sub></td>
    <td align="center"><img src="docs/img/menu.png" alt="Menu lateral com grupos Configurações, Ferramentas e Sessão" width="55%"><br><sub><b>Menu</b> — Configurações (Minha conta, Configurar tarefas), Ferramentas e Sessão.</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/img/configuracoes-celular.png" alt="Configurar tarefas no celular" width="45%"><br><sub><b>Configurações no celular</b> — seções numa faixa fixa no topo.</sub></td>
    <td></td>
  </tr>
  <tr>
    <td><img src="docs/img/agenda-escuro.png" alt="Agenda no tema escuro"><br><sub><b>Tema escuro</b> — agenda de um membro vista pela administradora.</sub></td>
    <td align="center"><img src="docs/img/login-celular.png" alt="Tela de entrada no celular" width="45%"><br><sub><b>Entrada</b> — no celular.</sub></td>
  </tr>
</table>

> As imagens são de uma empresa de demonstração com dados fictícios, geradas por [`scripts/capturas.py`](scripts/capturas.py).

## Como funciona

### Do pedido à execução

```mermaid
sequenceDiagram
    autonumber
    actor S as Quem pede
    participant A as TASK MANAGER
    actor F as Quem executa
    S->>A: Nova tarefa (título, aparelho, problema, urgência)
    A-->>F: Notificação "nova tarefa para aceitar"
    Note over A: Aparelho vinculado → status "Inoperante"
    F->>A: Define a duração e toca em Aceitar
    A->>A: Procura o 1º horário livre pela urgência<br/>(jornada, folgas, feriados, horas extras)
    A-->>S: "Tarefa aceita e agendada para 09:15"
    F->>A: Iniciar
    Note over A: Aparelho → "Em manutenção"
    F->>A: Concluir com relato
    A->>A: Relato vai para o log do aparelho
    Note over A: Aparelho → "Operacional"
    A-->>S: "Tarefa concluída — relato"
```

### Quem recebe cada tarefa

```mermaid
flowchart TD
    N["Nova tarefa"] --> C["1. Escolhe o cargo"]
    C --> M{"2. Tarefa pré-definida<br/>do cargo?"}
    M -- sim --> P["Etapas / repetição<br/>vêm do modelo"]
    M -- não --> W["Escreve a tarefa<br/>(aparelho opcional,<br/>só das categorias do cargo)"]
    P & W --> R["Recebem: pessoas do cargo<br/>+ administrador"]
    R --> E{"Escolheu alguém?"}
    E -- sim --> F["Vai para essas pessoas aceitarem"]
    E -- não --> G["Aberta para a equipe:<br/>o primeiro que aceitar fica com ela"]
```

A mesma regra vale no banco (`claim_task`): mesmo forçando, ninguém assume uma tarefa de outro cargo.

**Tipos de tarefa:** **comum** (abre e finaliza), **por etapas** (o modelo traz as etapas; "Concluir etapa 1/4" avança
para a próxima e a última conclui a tarefa) e **periódica** (quem cria escolhe o intervalo e a primeira data; ao concluir,
o sistema já marca a próxima). Os modelos são criados pelo administrador em **menu → Configurar tarefas**.

### Ciclo de vida de uma tarefa

```mermaid
stateDiagram-v2
    direction LR
    [*] --> aguardando: criada
    aguardando --> agendada: aceita (horário livre)
    aguardando --> pendente: aceita (sem horário na semana)
    aguardando --> cancelada: recusada / cancelada
    pendente --> agendada: abriu um horário
    agendada --> andamento: iniciar
    andamento --> andamento: concluir etapa (por etapas)
    andamento --> pausada: pausar
    pausada --> andamento: retomar
    andamento --> concluida: concluir (com relato)
    pausada --> concluida: concluir
    agendada --> cancelada: cancelar
    concluida --> programada: periódica (próxima data)
    programada --> pendente: chegou a semana da data
    concluida --> [*]
    cancelada --> [*]
```

| Status | Significado |
|---|---|
| `aguardando` | Esperando quem recebeu aceitar (ou alguém do cargo assumir, se estiver aberta para a equipe). |
| `pendente` | Aceita, mas sem horário livre na semana — entra sozinha quando abrir espaço. |
| `agendada` | Com horário marcado na agenda. |
| `andamento` / `pausada` | Em execução. A pausada reserva só o tempo que falta e se reajusta até ser retomada. |
| `concluida` / `cancelada` | Encerrada (vai para o histórico). |
| `programada` | Próxima ocorrência de uma tarefa periódica (ou a primeira, com data futura), esperando a data. |

### Como a agenda encontra um horário

```mermaid
flowchart TD
    A["Aceitar / reencaixar uma tarefa"] --> B["Janelas de trabalho do dia<br/>expediente + horas extras"]
    B --> C{"Dia de folga semanal<br/>ou feriado oficial?"}
    C -- sim, sem hora extra --> N["Próximo dia da semana"]
    C -- não --> D["Tira almoço, folgas, ausências,<br/>intervalos e tarefas já marcadas"]
    D --> E{"Ignorando as agendadas<br/>de urgência menor, cabe?"}
    E -- não --> N
    N --> B
    E -- sim --> F["Marca a tarefa no 1º horário livre"]
    F --> G["Empurra as de urgência menor<br/>que ficaram no caminho, na mesma ordem"]
    G --> H["Avisa quem pediu do novo horário"]
    N -. "acabou a semana" .-> P["Fica pendente até abrir espaço"]
```

Regras que valem em toda a agenda:

- **Urgência primeiro, depois a ordem de chegada.** Tarefas já iniciadas e as de urgência igual ou maior não se mexem.
- **Nunca fora do expediente sozinho.** Só a própria pessoa pode iniciar fora do horário — com confirmação — e
  o tempo trabalhado fora dele é registrado como hora extra.
- **Arrastar é escolha manual:** coloca a tarefa no horário escolhido sem reorganizar o resto.
- A agenda pode ser **vista** em qualquer data; o encaixe acontece na **semana atual**.

### Status do aparelho

```mermaid
flowchart LR
    O(["Operacional"]) -- "tarefa aberta" --> I(["Inoperante"])
    I -- "iniciada" --> M(["Em manutenção"])
    M -- "concluída (sem outra aberta)" --> O
    I -- "cancelada / recusada:<br/>registros dela saem do log" --> O
    M -- "outra tarefa aberta" --> I
    O -- "desativar" --> X(["Desativado"])
    X -- "voltar a uso" --> O
    X -- "desmontar (definitivo)" --> Y(["Desmontado"])
```

Manutenções periódicas não deixam o aparelho inoperante: ele só passa a "Em manutenção" quando o trabalho começa.
Toda mudança (e cada relato de conclusão) fica registrada no log do aparelho; quem só consulta os aparelhos também pode anotar no log.

## Arquitetura

```mermaid
flowchart LR
    subgraph Navegador["Navegador (celular ou computador)"]
        V["views/<br/>telas em HTML"] --> R["app/render<br/>redesenha a partir do estado"]
        E["app/events + actions<br/>cliques, toques, arrastar"] --> D["domain/<br/>regras: agenda, tarefas,<br/>cargos, aparelhos, estoque"]
        D --> S["core/state<br/>estado da sessão"]
        S --> R
        D --> RT["runtime/<br/>mesma API: db, auth"]
    end
    RT -- "produção" --> SB[("Supabase<br/>PostgreSQL + RLS<br/>Auth + Realtime")]
    RT -. "?backend=local" .-> LS[("localStorage<br/>desenvolvimento e testes")]
    D -- "CEP" --> VC["ViaCEP"]
    D -- "feriados" --> FB["feriados-brasil<br/>+ BrasilAPI"]
```

- **JavaScript puro, sem build:** scripts clássicos carregados em ordem pelo `index.html`; funciona em qualquer
  servidor estático (o site é publicado pelo GitHub Pages).
- **Um estado, uma renderização:** os dados chegam em tempo real do banco, montam o `state`, e `render()` redesenha a
  tela — preservando o que a pessoa está digitando.
- **Back-end trocável:** `js/runtime/` expõe a mesma API (`db`, `auth`) para o Supabase e para o modo local; as
  regras de negócio não sabem qual está em uso.
- **Segurança no banco:** cada tabela só mostra as linhas da empresa do usuário (RLS) e gatilhos impedem, por exemplo,
  que alguém se aprove sozinho ou mude o que não pode. Ações sensíveis (assumir tarefa aberta — conferindo o cargo —, entrar
  por convite, excluir conta/empresa, anotar no log) são funções do banco, e o MAC de cada aparelho é único no banco.

Detalhes do modelo de dados, das regras e das convenções do código estão em [CLAUDE.md](CLAUDE.md).
O contexto do produto está em [PRODUCT.md](PRODUCT.md) e o sistema visual em [DESIGN.md](DESIGN.md).

## Como rodar

Basta um servidor estático (Python já resolve):

```bash
python -m http.server 8000
# abra http://localhost:8000
```

Ou rode `iniciar.sh` (Linux/macOS) / `iniciar.bat` (Windows), ou use a extensão Live Server do VS Code.

Por padrão o sistema usa o **Supabase** do projeto. Para desenvolver sem internet e sem conta, abra com
**`?backend=local`** — os dados ficam no navegador (`localStorage`):

```
http://localhost:8000/?backend=local
```

## Banco de dados (Supabase)

Todo o esquema está em [`supabase/schema.sql`](supabase/schema.sql) — tabelas, permissões (RLS), gatilhos, funções,
tempo real e visões para relatórios (`v_tasks`, `v_devices`). O arquivo é **idempotente**: rode de novo sempre que mudar.

Para usar um projeto Supabase próprio:

1. Crie o projeto e execute `supabase/schema.sql` no SQL Editor.
2. Em [`js/runtime/config.js`](js/runtime/config.js), troque a URL e a chave **pública** (`anon`) do projeto.
3. Em *Authentication → URL Configuration*, use o endereço do site como *Site URL* e libere `<site>/**` nos redirects
   (o link de confirmação de e-mail abre [`confirmado.html`](confirmado.html)).
4. Para enviar e-mails de confirmação a usuários reais, configure um **SMTP próprio** em *Authentication → Emails*
   (o envio padrão do plano gratuito é limitado). Os modelos de e-mail em português estão em [`supabase/email/`](supabase/email/).

## Testes

```bash
python3 -m venv .venv && .venv/bin/pip install playwright && .venv/bin/playwright install chromium

.venv/bin/python tests/smoke.py          # cadastro e login (rápido)
.venv/bin/python tests/e2e.py            # fluxos completos, relógio fixo, modo local
.venv/bin/python tests/supabase_e2e.py   # integração real: vários navegadores, tempo real e permissões
```

- **`e2e.py`** percorre os fluxos de todos os papéis com o relógio fixo (incluindo celular emulado, pausas, intervalos,
  ausências, hora extra, feriados e manutenção periódica), com as APIs externas simuladas.
- **`supabase_e2e.py`** abre quatro navegadores ao mesmo tempo contra o Supabase real e confere tempo real,
  isolamento entre empresas e as regras de segurança; cria as contas de teste já confirmadas e apaga tudo no final
  (precisa de um token de acesso em `~/.supabase-token`).

## Estrutura do projeto

```
index.html            página principal (esqueleto + ordem dos scripts)
confirmado.html       página do link de confirmação de e-mail
css/styles.css        tema claro/escuro e componentes
js/runtime/           back-end: Supabase (produção) ou local (desenvolvimento/testes)
js/core/              utilitários, constantes e estado
js/domain/            regras de negócio: agenda, tarefas, modelos de tarefa e cargos, empresa, feriados,
                      aparelhos (MAC, desativar), estoque, organização, login
js/views/             telas e componentes (geram HTML)
js/app/               renderização, ações, eventos, arrastar e inicialização
supabase/             esquema SQL e modelos de e-mail
tests/                testes automatizados (Playwright)
scripts/              relatórios (.md e PDF: commits, usuários, tarefas, aparelhos, jornada) e capturas do README
docs/img/             imagens do README
```

## Scripts úteis

| Comando | O que faz |
|---|---|
| `python3 scripts/relatorio.py TIPO dia\|semana\|mes [--empresa NOME]` | Relatório em Markdown. Tipos: `commits` (o que foi desenvolvido), `usuarios` (execução e pedidos de cada pessoa, com o cargo), `tarefas` (produtividade), `aparelhos` (manutenção e tempo parado), `jornada` (horas extras e ausências). |
| `.venv/bin/python scripts/relatorio-pdf.py relatorios/<arquivo>.md` | Versão diagramada em PDF de qualquer relatório. |
| `python3 scripts/relatorio.py limpar` | Apaga os relatórios com mais de 7 dias (isso também acontece sozinho sempre que um relatório é gerado). |
| `/relatorio` (Claude Code) | Pergunta tipo, período e empresa, escreve um resumo com os pontos de atenção e salva `.md` + `.pdf` em `relatorios/` (fora do git). |
| `.venv/bin/python scripts/capturas.py` | Refaz as imagens deste README a partir de uma empresa de demonstração. |

## Limitações e próximos passos

- As regras de agenda rodam no navegador; o banco garante **quem** pode alterar o quê, mas não valida a lógica de
  encaixe. Próximo passo: mover as ações críticas para funções do banco.
- Fotos dos tutoriais ficam no próprio banco (como texto); para muitas fotos, o ideal é o Supabase Storage.
- Só a categoria **Impressora** vem com problemas pré-definidos; os tutoriais estão prontos, mas ainda sem conteúdo.
- Envio de e-mails de confirmação para usuários reais depende de um SMTP próprio.
