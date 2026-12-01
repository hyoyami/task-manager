/* ==========================================================================
   Aba "Configurar tarefas" (administrador, pelo menu): modelos de tarefa por cargo e tipo
   (comum, por etapas, periódica). Ids com prefixo tm_.
   ========================================================================== */
'use strict';

function modelCard(m) {
  const armed = ui.modelDeleteArmed === m.id;
  return '<div class="card model-card"><div class="row between nowrap"><b>' + esc(m.n) + '</b>'
    + '<span>' + tag(TASK_KINDS[m.kind]) + ' ' + tag(PRIORITY_LABEL[m.prio || 'neutra']) + '</span></div>'
    + when(m.desc, '<div class="muted">' + esc(m.desc) + '</div>')
    + (m.kind === 'etapas' ? '<ol class="steps">' + each(m.steps || [], (n) => '<li>' + esc(n) + '</li>') + '</ol>' : '')
    + (m.kind === 'periodica' && m.rec ? '<div class="muted">Repete ' + recurrenceLabel(m.rec) + '; a primeira data é escolhida ao criar a tarefa.</div>' : '')
    + '<div class="row actions"><button class="small" data-tmedit="' + esc(m.id) + '">Editar</button>'
    + '<button class="small danger" data-tmdel="' + esc(m.id) + '">' + (armed ? 'Confirmar exclusão' : 'Excluir') + '</button></div></div>';
}

/** Tarefas que o cargo já tem fora dos modelos (periódica padrão do cargo; problemas dos aparelhos). */
function cargoBuiltinTasks(key, c) {
  const items = [];
  if (c.periodic) {
    items.push('<b>' + esc(c.periodic.prob) + '</b> — periódica, uma por aparelho de ' + esc(c.periodic.cat)
      + (c.periodic.rec ? ' (' + recurrenceLabel(c.periodic.rec) + ')' : '') + '. Configure no cartão do cargo, em Empresa → Cargos.');
  }
  if (c.devAccess !== 'log') {
    items.push('<b>Pedidos de manutenção</b> dos aparelhos de ' + esc((c.cats || []).join(', ') || 'nenhuma categoria')
      + ' (problemas de cada categoria em Empresa → Categorias).');
  }
  return items.length ? '<div class="muted builtin-tasks">' + each(items, (x) => '<div>' + x + '</div>') + '</div>' : '';
}

function viewTaskModels() {
  const cargos = companyCargos();
  const models = taskModels();
  const editing = taskModel(ui.modelEdit);
  const m = editing || { n: '', desc: '', cargo: '', kind: 'comum', steps: [], rec: { n: 1, u: 'm' }, prio: 'neutra' };
  const kindOpt = (k) => '<option value="' + k + '"' + when(m.kind === k, ' selected') + '>' + TASK_KINDS[k] + '</option>';
  return '<h1>Configurar tarefas</h1>'
    + '<div class="card"><b>Quem recebe cada tarefa</b><ul class="rules">'
    + '<li>Tarefa de um <b>modelo</b> → só as pessoas do cargo do modelo e o administrador.</li>'
    + '<li>Tarefa com <b>aparelho</b> (pedido de manutenção) → os cargos que cuidam dos aparelhos da categoria (ex.: Manutenção) e o administrador.</li>'
    + '<li>Tarefa <b>escrita na hora</b> → quem cria escolhe o cargo; só ele e o administrador recebem.</li></ul>'
    + '<p class="muted mb-0">Tipos: <b>Comum</b> (abre e finaliza), <b>Por etapas</b> (conclui uma etapa de cada vez; a última conclui a tarefa) '
    + 'e <b>Periódica</b> (ao concluir, o sistema já marca a próxima).</p></div>'
    + each(Object.entries(cargos), ([key, c]) => {
      const list = models.filter((x) => x.cargo === key);
      return '<h2>' + esc(c.n) + ' <span class="muted">(' + plural(list.length, 'modelo', 'modelos') + ')</span></h2>'
        + cargoBuiltinTasks(key, c)
        + (each(list, modelCard) || emptyCard('Nenhum modelo para este cargo.'));
    })
    + '<h2 id="tm_form">' + (editing ? 'Editar modelo' : 'Novo modelo') + '</h2><div class="card">'
    + '<label for="tm_n">Nome</label><input type="text" id="tm_n" maxlength="80" value="' + esc(m.n) + '" placeholder="Ex.: Correção de prova">'
    + '<label for="tm_d">Descrição (opcional)</label><textarea id="tm_d" rows="2">' + esc(m.desc || '') + '</textarea>'
    + '<div class="grid-2"><div><label for="tm_c">Cargo</label><select id="tm_c"><option value="">Selecione…</option>'
    + each(Object.entries(cargos), ([k, c]) => '<option value="' + esc(k) + '"' + when(m.cargo === k, ' selected') + '>' + esc(c.n) + '</option>') + '</select></div>'
    + '<div><label for="tm_k">Tipo</label><select id="tm_k">' + kindOpt('comum') + kindOpt('etapas') + kindOpt('periodica') + '</select></div></div>'
    + '<div id="tm_sbox"' + when(m.kind !== 'etapas', ' hidden') + '><label for="tm_s">Etapas (uma por linha, na ordem)</label>'
    + '<textarea id="tm_s" rows="5" placeholder="Desempacotar as provas e cortar as bordas&#10;Escanear as provas&#10;Subir o escaneamento no sistema&#10;Verificar e corrigir os logs">'
    + esc((m.steps || []).join('\n')) + '</textarea></div>'
    + '<div id="tm_rbox"' + when(m.kind !== 'periodica', ' hidden') + '><label>Repetir</label><div class="row nowrap recurrence"><span>A cada</span>'
    + '<input type="number" id="tm_rn" min="1" max="999" inputmode="numeric" value="' + (m.rec?.n || 1) + '" aria-label="Intervalo">'
    + '<select id="tm_ru" aria-label="Unidade">' + each(Object.entries(RECURRENCE_UNITS), ([u, [, many]]) => '<option value="' + u + '"'
      + when(u === (m.rec?.u || 'm'), ' selected') + '>' + many + '</option>') + '</select></div></div>'
    + '<label for="tm_p">Prioridade</label><select id="tm_p">'
    + each(['alta', 'neutra', 'baixa'], (p) => '<option value="' + p + '"' + when((m.prio || 'neutra') === p, ' selected') + '>' + PRIORITY_LABEL[p] + '</option>') + '</select>'
    + '<div class="row between mt-12">' + (editing ? '<button id="tm_cancel">Cancelar edição</button>' : '<span></span>')
    + '<button class="primary" id="tm_save">' + (editing ? 'Salvar modelo' : 'Criar modelo') + '</button></div></div>';
}
