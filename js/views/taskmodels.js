/* ==========================================================================
   Aba "Configurar tarefas" (menu): tudo o que define as tarefas da empresa.
   - Tarefas pré-definidas (modelos: comum, por etapas, periódica; um ou mais cargos) — administrador.
   - Tarefas periódicas: a periódica padrão do cargo (ex.: Reabastecer Tinta), os modelos periódicos e
     os avisos periódicos dos problemas — administrador.
   - Problemas dos aparelhos por categoria (nome + aviso periódico padrão) — administrador (todas as
     categorias) e quem cuida dos aparelhos (as categorias do seu cargo).
   Ids com prefixo tm_ (modelo), cp_ (periódica do cargo) e pb_ (problemas).
   ========================================================================== */
'use strict';

/** Categorias cujos problemas o usuário edita: o admin, todas; o funcionário, as do seu cargo. */
const problemCategories = () => (isAdmin() ? companyCategories() : myCategories());

/** Categoria escolhida na seção Problemas (a primeira, se a escolhida não existir mais). */
function problemArea() {
  const cats = problemCategories();
  return cats.some((c) => c.name === ui.tcfgCat) ? ui.tcfgCat : cats[0]?.name || '';
}

const cargoLabel = (k) => companyCargos()[k]?.n || k;

// ---------- Tarefas pré-definidas ----------
function modelItem(m) {
  const armed = ui.modelDeleteArmed === m.id;
  const meta = [esc(m.cargos.map(cargoLabel).join(', ')),
    m.kind === 'etapas' && plural((m.steps || []).length, 'etapa', 'etapas'),
    m.kind === 'periodica' && m.rec && 'repete ' + recurrenceLabel(m.rec),
    m.desc && esc(m.desc)].filter(Boolean).join(' · ');
  return settingsItem('<b>' + esc(m.n) + '</b> ' + tag(TASK_KINDS[m.kind]) + ' ' + prioTag(m.prio),
    meta,
    '<button class="small" data-tmedit="' + esc(m.id) + '">Editar</button>'
    + '<button class="small danger" data-tmdel="' + esc(m.id) + '">' + (armed ? 'Confirmar exclusão' : 'Excluir') + '</button>',
    when(ui.modelEdit === m.id, ' aria-current="true"'));
}

const prioTag = (p) => '<span class="tag prio-tag prio-' + (p || 'neutra') + '-tag">' + PRIORITY_LABEL[p || 'neutra'] + '</span>';

function modelsSection(models) {
  const cargos = companyCargos();
  const filter = cargos[ui.tmCargo] ? ui.tmCargo : '';
  const list = filter ? models.filter((m) => m.cargos.includes(filter)) : models;
  const chip = (k, label, n) => '<button class="chip' + when(filter === k, ' on') + '" data-tmcg="' + esc(k) + '">'
    + esc(label) + ' <span class="chip-sub">' + n + '</span></button>';
  return { id: 'tc-modelos', nav: 'Pré-definidas', title: 'Tarefas pré-definidas',
    desc: 'Aparecem na Nova tarefa quando a pessoa escolhe um dos cargos da tarefa. Quem cria só toca nela e envia.',
    body: '<div class="chips">' + chip('', 'Todos os cargos', models.length)
      + each(Object.entries(cargos), ([k, c]) => chip(k, c.n, models.filter((m) => m.cargos.includes(k)).length)) + '</div>'
      + '<div class="set-list">' + (each(list, modelItem) || settingsEmpty(filter ? 'Nenhuma tarefa pré-definida para este cargo.' : 'Nenhuma tarefa pré-definida ainda.')) + '</div>',
    foot: '<button class="primary" data-sjump="tc-form">Nova tarefa pré-definida</button>' };
}

function modelFormSection(editing) {
  const cargos = companyCargos();
  const m = editing ? { ...editing, cargos: modelCargos(editing) } : { n: '', desc: '', cargos: [], kind: 'comum', steps: [], rec: { n: 1, u: 'm' }, prio: 'neutra' };
  const kindOpt = (k) => '<option value="' + k + '"' + when(m.kind === k, ' selected') + '>' + TASK_KINDS[k] + '</option>';
  return { id: 'tc-form', nav: editing ? 'Editar' : 'Nova', title: editing ? 'Editar: ' + esc(editing.n) : 'Nova tarefa pré-definida',
    desc: 'Comum abre e finaliza; por etapas conclui uma etapa de cada vez; periódica marca a próxima ao concluir.',
    body: '<div class="grid-2"><div><label for="tm_n">Nome</label><input type="text" id="tm_n" maxlength="80" value="' + esc(m.n) + '" placeholder="Ex.: Correção de prova"></div>'
      + '<div><label for="tm_k">Tipo</label><select id="tm_k">' + kindOpt('comum') + kindOpt('etapas') + kindOpt('periodica') + '</select></div></div>'
      + '<label for="tm_d">Descrição <span class="muted">(opcional)</span></label><textarea id="tm_d" rows="2">' + esc(m.desc || '') + '</textarea>'
      + '<label>Cargos que recebem <span class="muted">(um ou mais)</span></label><div class="chips">'
      + each(Object.entries(cargos), ([k, c]) => '<label class="chip check-chip"><input type="checkbox" class="tm_c" id="tm_c_' + esc(k) + '" value="' + esc(k) + '"'
        + when(m.cargos.includes(k), ' checked') + '>' + esc(c.n) + '</label>') + '</div>'
      + '<div id="tm_sbox"' + when(m.kind !== 'etapas', ' hidden') + '><label for="tm_s">Etapas <span class="muted">(uma por linha, na ordem)</span></label>'
      + '<textarea id="tm_s" rows="5" placeholder="Desempacotar as provas e cortar as bordas&#10;Escanear as provas&#10;Subir o escaneamento no sistema&#10;Verificar e corrigir os logs">'
      + esc((m.steps || []).join('\n')) + '</textarea></div>'
      + '<div id="tm_rbox"' + when(m.kind !== 'periodica', ' hidden') + '><label>Repetir</label><div class="row nowrap recurrence"><span>A cada</span>'
      + '<input type="number" id="tm_rn" min="1" max="999" inputmode="numeric" value="' + (m.rec?.n || 1) + '" aria-label="Intervalo">'
      + '<select id="tm_ru" aria-label="Unidade">' + each(Object.entries(RECURRENCE_UNITS), ([u, [, many]]) => '<option value="' + u + '"'
        + when(u === (m.rec?.u || 'm'), ' selected') + '>' + many + '</option>') + '</select></div>'
      + '<p class="muted">A primeira data é escolhida por quem cria a tarefa.</p></div>'
      + '<label for="tm_p">Prioridade</label><select id="tm_p">'
      + each(['alta', 'neutra', 'baixa'], (p) => '<option value="' + p + '"' + when((m.prio || 'neutra') === p, ' selected') + '>' + PRIORITY_LABEL[p] + '</option>') + '</select>',
    foot: when(editing, '<button id="tm_cancel">Cancelar edição</button>')
      + '<button class="primary" id="tm_save">' + (editing ? 'Salvar alterações' : 'Criar tarefa pré-definida') + '</button>' };
}

// ---------- Tarefas periódicas ----------
/** Periódica padrão do cargo (ex.: Impressão → Reabastecer Tinta): uma por aparelho da categoria. */
function cargoPeriodicBlock(key, cargo) {
  const per = cargo.periodic;
  const { all, missing } = cargoPeriodicTargets(key);
  const people = membersWithCargo(key);
  const rec = per.rec || { n: 15, u: 'd' };
  return '<div class="set-card">'
    + '<div class="row between nowrap"><b>' + esc(per.prob) + '</b>' + tag(esc(cargo.n)) + '</div>'
    + '<p class="muted">Uma por aparelho de ' + esc(per.cat) + ', prioridade alta; ao concluir, a próxima já fica marcada.</p>'
    + '<div class="set-stats"><span><b>' + all.length + '</b> aparelhos</span><span><b>' + (all.length - missing.length) + '</b> com a tarefa</span>'
    + '<span' + when(missing.length, ' class="warn"') + '><b>' + missing.length + '</b> sem</span></div>'
    + '<div class="grid-3"><div><label for="cp_n_' + key + '">A cada</label><div class="row nowrap gap-sm">'
    + '<input type="number" id="cp_n_' + key + '" min="1" max="999" value="' + rec.n + '" class="num-sm">'
    + '<select id="cp_u_' + key + '" aria-label="Unidade">' + each(Object.entries(RECURRENCE_UNITS), ([u, [, many]]) => '<option value="' + u + '"' + when(u === rec.u, ' selected') + '>' + many + '</option>') + '</select></div></div>'
    + '<div><label for="cp_d_' + key + '">Duração</label><select id="cp_d_' + key + '">'
    + each(DURATION_OPTIONS, (m) => '<option value="' + m + '"' + when(m === (per.dur || 15), ' selected') + '>' + m + ' min</option>') + '</select></div>'
    + '<div><label for="cp_e_' + key + '">Responsável</label><select id="cp_e_' + key + '">'
    + (each(people, (p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>') || '<option value="">Ninguém com este cargo ainda</option>') + '</select></div></div>'
    + '<div class="set-actions"><button class="primary" data-cgper="' + esc(key) + '"' + when(!missing.length, ' disabled') + '>'
    + (missing.length ? 'Criar para ' + plural(missing.length, 'aparelho', 'aparelhos') + ' sem a tarefa' : 'Todos já têm a tarefa') + '</button></div></div>';
}

/** Problemas com aviso periódico padrão, de todas as categorias que o usuário edita. */
function problemNotices() {
  return problemCategories().flatMap((c) => problemsOf(c.name).map((n, i) => ({ cat: c.name, n, i, rec: problemRecurrence(c.name, n) })))
    .filter((x) => x.rec);
}

function periodicSection(models) {
  const withPeriodic = Object.entries(companyCargos()).filter(([, c]) => c.periodic);
  const periodicModels = models.filter((m) => m.kind === 'periodica');
  const notices = problemNotices();
  return { id: 'tc-periodicas', nav: 'Periódicas', title: 'Tarefas periódicas',
    desc: 'Tarefas que se repetem sozinhas: ao concluir, a próxima já nasce marcada. Só se criam por aqui — a Nova tarefa não oferece a opção.',
    body: when(withPeriodic.length, settingsGroup('Periódica padrão do cargo', each(withPeriodic, ([k, c]) => cargoPeriodicBlock(k, c))))
      + settingsGroup('Tarefas pré-definidas periódicas', '<div class="set-list">'
        + (each(periodicModels, (m) => settingsItem('<b>' + esc(m.n) + '</b>', 'Repete ' + recurrenceLabel(m.rec || { n: 1, u: 'm' }) + ' · ' + esc(m.cargos.map(cargoLabel).join(', ')),
          '<button class="small" data-tmedit="' + esc(m.id) + '">Editar</button>'))
          || settingsEmpty('Nenhuma. Crie uma tarefa pré-definida do tipo Periódica.')) + '</div>')
      + settingsGroup('Avisos dos problemas', '<p class="muted">Ao escolher um destes problemas na Nova tarefa, a manutenção já nasce periódica, com prioridade alta.</p>'
        + '<div class="set-list">' + (each(notices, (x) => settingsItem('<b>' + esc(x.n) + '</b>', esc(x.cat) + ' · ' + recurrenceLabel(x.rec),
          '<button class="small" data-pkedit="' + esc(x.cat + '||' + x.i) + '">Editar</button>'))
          || settingsEmpty('Nenhum problema com aviso periódico.')) + '</div>') };
}

// ---------- Problemas dos aparelhos ----------
function problemsSection() {
  const cats = problemCategories();
  const area = problemArea();
  const list = area ? problemsOf(area) : [];
  return { id: 'tc-problemas', nav: 'Problemas', title: 'Problemas dos aparelhos',
    desc: 'Aparecem como opções na Nova tarefa quando há um aparelho da categoria. Com aviso periódico, a manutenção se repete.',
    body: !cats.length ? settingsEmpty('Nenhuma categoria de aparelho.') : '<div class="chips">'
      + each(cats, (c) => '<button class="chip' + when(c.name === area, ' on') + '" data-tcat="' + esc(c.name) + '">' + esc(c.name)
        + ' <span class="chip-sub">' + problemsOf(c.name).length + '</span></button>') + '</div>'
      + '<div class="set-list">' + (each(list, (n, i) => {
        const rec = problemRecurrence(area, n);
        return settingsItem('<b>' + esc(n) + '</b>', rec ? 'Aviso periódico: ' + recurrenceLabel(rec) : 'Sem aviso periódico',
          '<button class="small" data-pedit="' + i + '">Editar</button><button class="small danger" data-pdel="' + i + '">Excluir</button>');
      }) || settingsEmpty('Nenhum problema cadastrado em ' + esc(area) + '.')) + '</div>'
      + '<label for="pb_n">Novo problema em ' + esc(area) + '</label><div class="row nowrap">'
      + '<input type="text" id="pb_n" class="grow" maxlength="60" placeholder="Ex.: Atolamento de papel">'
      + '<button class="primary" id="pb_add">Adicionar</button></div>' };
}

function viewTaskModels() {
  if (!isAdmin()) {
    return settingsPage('Configurar tarefas', 'Problemas dos aparelhos das categorias do seu cargo. Tarefas pré-definidas e periódicas são configuradas pelo administrador.',
      [problemsSection()]);
  }
  const models = taskModels();
  const editing = taskModel(ui.modelEdit);
  const overview = { id: 'tc-resumo', nav: 'Resumo', title: 'Como as tarefas chegam',
    desc: 'Quem cria escolhe o cargo, toca numa tarefa pré-definida dele (ou escreve outra) e envia. Recebem as pessoas do cargo e o administrador.',
    body: '<div class="set-kpis">'
      + '<div><b>' + models.length + '</b><span>pré-definidas</span></div>'
      + '<div><b>' + (models.filter((m) => m.kind === 'periodica').length + Object.values(companyCargos()).filter((c) => c.periodic).length + problemNotices().length) + '</b><span>periódicas</span></div>'
      + '<div><b>' + problemCategories().reduce((n, c) => n + problemsOf(c.name).length, 0) + '</b><span>problemas</span></div>'
      + '<div><b>' + Object.keys(companyCargos()).length + '</b><span>cargos</span></div></div>' };
  return settingsPage('Configurar tarefas', 'Tarefas pré-definidas, periódicas e problemas dos aparelhos — tudo o que aparece na Nova tarefa.',
    [overview, modelsSection(models), modelFormSection(editing), periodicSection(models), problemsSection()]);
}
