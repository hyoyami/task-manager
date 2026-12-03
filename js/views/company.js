/* ==========================================================================
   Aba Empresa (administrador): dados e endereço, pedidos de entrada, convites, membros,
   cargos e categorias de aparelho. Problemas e tarefas periódicas ficam em Configurar tarefas.
   ========================================================================== */
'use strict';


const cargoOptions = (current) => each(Object.entries(companyCargos()), ([k, v]) =>
  '<option value="' + esc(k) + '"' + when(k === current, ' selected') + '>' + esc(v.n) + '</option>');

function joinRequestRow(p) {
  return '<div class="set-card member-row" data-member="' + esc(p.id) + '">'
    + '<div class="row nowrap">' + avatar(p.id, p.name, 34)
    + '<div class="grow"><b>' + esc(p.name) + '</b><div class="muted">' + esc(p.email || '')
    + when(p.requestedAt, ' · pedido ' + timeAgo(p.requestedAt)) + '</div></div></div>'
    + '<div class="row nowrap set-inline"><select class="jr-cargo grow" data-id="' + esc(p.id) + '" aria-label="Cargo"><option value="">Escolha o cargo…</option>'
    + cargoOptions(p.ws?.cargo) + '</select>'
    + '<button class="primary" data-accept="' + esc(p.id) + '">Aceitar</button>'
    + '<button class="danger" data-reject="' + esc(p.id) + '">Recusar</button></div></div>';
}

function memberRow(p) {
  const self = p.id === state.uid;
  const editable = !self && p.role !== 'admin';
  return '<div class="set-item member-row">' + avatar(p.id, p.name, 34)
    + '<div class="set-item-main"><b>' + esc(p.name) + '</b>' + when(self, ' <span class="muted">(você)</span>')
    + '<div class="set-item-meta">' + esc(p.email || '') + when(!editable, ' · ' + esc(cargoName(p))) + '</div></div>'
    + when(editable, '<div class="set-item-actions"><select class="m-cargo" data-id="' + esc(p.id) + '" aria-label="Cargo de ' + esc(p.name) + '">'
      + when(!cargoOf(p), '<option value="">Sem cargo — escolha…</option>') + cargoOptions(p.ws?.cargo) + '</select>'
      + '<button class="small danger" data-mremove="' + esc(p.id) + '">Remover</button></div>')
    + '</div>';
}

function inviteRow([code, inv]) {
  const label = inv.cargo ? companyCargos()[inv.cargo]?.n || inv.cargo : 'Membro (escolhe o cargo ao entrar)';
  return '<div class="set-card"><div class="row between nowrap"><b>' + esc(label) + '</b>'
    + '<span class="muted">criado ' + timeAgo(inv.created) + '</span></div>'
    + '<div class="row nowrap set-inline"><input type="text" class="invite-link grow" readonly value="' + esc(inviteLink(code)) + '" aria-label="Link de convite">'
    + '<button class="primary" data-invcopy="' + esc(code) + '">Copiar</button>'
    + '<button class="danger" data-invdel="' + esc(code) + '">Excluir</button></div></div>';
}

function cargoCard([key, cargo]) {
  const cats = companyCategories();
  const perms = [cargo.devAccess === 'log' ? 'só consulta e anota nos aparelhos' : 'cuida dos aparelhos', cargo.stock && 'controla o estoque'].filter(Boolean);
  const people = Object.values(state.profiles).filter((p) => isMember(p) && p.ws?.cargo === key).length;
  return '<div class="set-card"><div class="row between nowrap"><div><b>' + esc(cargo.n) + '</b>'
    + '<div class="muted">' + plural(people, 'pessoa', 'pessoas') + ' · ' + esc(perms.join(' · ')) + '</div></div>'
    + (cargo.builtin ? tag('De fábrica') : when(Object.keys(companyCargos()).length > 1, '<button class="small danger" data-cgdel="' + esc(key) + '">Excluir</button>')) + '</div>'
    + when(!cargo.builtin, '<div class="set-label">Permissões</div><div class="chips">'
      + '<label class="chip check-chip"><input type="checkbox" class="cg-perm" data-cargo="' + esc(key) + '" data-perm="manage"'
      + when(cargo.devAccess !== 'log', ' checked') + '>Cuida dos aparelhos (Área de Trabalho)</label>'
      + '<label class="chip check-chip"><input type="checkbox" class="cg-perm" data-cargo="' + esc(key) + '" data-perm="stock"'
      + when(cargo.stock, ' checked') + '>Aba Estoque</label></div>')
    + '<div class="set-label">Categorias que atende</div><div class="chips">'
    + each(cats, (c) => '<label class="chip check-chip"><input type="checkbox" class="cg-cat" data-cargo="' + esc(key) + '" data-cgcat="' + esc(c.name) + '"'
      + when((cargo.cats || []).includes(c.name), ' checked') + '>' + esc(c.name) + '</label>') + '</div>'
    + (cargo.periodic ? '<p class="muted mb-0">Tarefa periódica padrão: <b>' + esc(cargo.periodic.prob) + '</b> — '
      + '<button class="link" data-go="tmodels#tc-periodicas">configurar em Configurar tarefas</button></p>' : '')
    + '</div>';
}

/**
 * Campos de endereço (ids <prefixo>_cep/_num/_rua/_bai/_comp/_cid/_uf). Ao digitar o CEP, rua, bairro, cidade e UF
 * vêm do ViaCEP (cidade/UF ficam travadas: definem os feriados); número e complemento a pessoa preenche.
 */
function addressFields(p, a = {}) {
  const field = (id, label, value, extra = '') => '<div><label for="' + p + '_' + id + '">' + label + '</label>'
    + '<input type="text" id="' + p + '_' + id + '" value="' + esc(value || '') + '"' + extra + '></div>';
  return '<div class="grid-2">'
    + field('cep', 'CEP', a.cep, ' class="cep-input" inputmode="numeric" maxlength="9" placeholder="00000-000" autocomplete="postal-code"')
    + field('num', 'Número', a.num, ' maxlength="10" placeholder="Ex.: 120"') + '</div>'
    + '<p class="muted cep-msg" id="' + p + '_cepm">' + (a.ibge ? '' : 'Digite o CEP: rua, bairro e cidade são preenchidos sozinhos.') + '</p>'
    + field('rua', 'Rua', a.rua, ' maxlength="120" autocomplete="address-line1"')
    + '<div class="grid-2">' + field('bai', 'Bairro', a.bairro, ' maxlength="80"') + field('comp', 'Complemento', a.comp, ' maxlength="60" placeholder="Opcional"') + '</div>'
    + '<div class="grid-2">' + field('cid', 'Cidade', a.cidade, ' readonly tabindex="-1"') + field('uf', 'UF', a.uf, ' readonly tabindex="-1"') + '</div>';
}

/** Lê os campos de endereço: { addr } ou { error }. A cidade (código IBGE) vem da consulta do CEP. */
function readAddress(p, current = null) {
  const cep = formatCep($('#' + p + '_cep')?.value);
  const found = ui.cepLookup[p];
  const base = found && found.cep === cep ? found : current && current.cep === cep ? current : null;
  if (cep.length !== 9) return { error: 'Informe o CEP da empresa.' };
  if (!base?.ibge) return { error: 'CEP não encontrado. Confira o número.' };
  const num = $('#' + p + '_num').value.trim();
  if (!num) return { error: 'Informe o número do endereço.' };
  return { addr: { cep, rua: $('#' + p + '_rua').value.trim(), num, comp: $('#' + p + '_comp').value.trim(),
    bairro: $('#' + p + '_bai').value.trim(), cidade: base.cidade, uf: base.uf, ibge: base.ibge } };
}

/** Feriados da cidade (seção Endereço e feriados). */
function holidaysGroup(c) {
  const a = c.addr || {};
  if (!a.ibge) return '';
  const next = upcomingHolidays(6);
  const h = c.holidays;
  return settingsGroup('Próximos feriados de ' + esc(a.cidade) + '/' + esc(a.uf),
    '<p class="muted">Feriados oficiais viram dia sem expediente na agenda de todos; pontos facultativos só aparecem como aviso.'
    + (h?.at ? ' Atualizado ' + timeAgo(h.at) + '.' : '') + '</p>'
    + '<div class="set-list">' + (each(next, (x) => settingsItem('<b>' + new Date(x.d + 'T00:00').toLocaleDateString('pt-BR') + '</b>', esc(holidayText(x))))
      || settingsEmpty('Carregando feriados…')) + '</div>'
    + '<div class="set-actions"><button id="adm_hol">Atualizar feriados</button></div>');
}

/** Quem pode excluir a categoria: o admin sempre; o funcionário só se ela não tiver aparelhos. */
const canDeleteCategory = (name) => isAdmin() || !Object.values(state.devices).some((d) => d.area === name);

/** Seção "Categorias de aparelho": nova categoria + lista. Os problemas de cada uma ficam em Configurar tarefas. */
function categorySection(list = companyCategories()) {
  const count = (name) => Object.values(state.devices).filter((d) => d.area === name && !isRetired(d)).length;
  return { id: 'cat-sec', nav: 'Categorias', title: 'Categorias de aparelho',
    desc: 'Tipos de aparelho que a empresa usa. Os problemas de cada categoria ficam em Configurar tarefas.',
    body: '<div class="set-list">' + (each(list, (c) => settingsItem(
      '<span class="row nowrap gap-sm">' + categoryMark(c) + '<b>' + esc(c.name) + '</b></span>',
      plural(count(c.name), 'aparelho', 'aparelhos') + ' · ' + plural(problemsOf(c.name).length, 'problema', 'problemas'),
      '<button class="small" data-cat="' + esc(c.name) + '">Problemas</button>'
      + when(canDeleteCategory(c.name), '<button class="small danger" data-cdel="' + esc(c.name) + '">Excluir</button>')))
      || settingsEmpty('Nenhuma categoria.')) + '</div>'
      + settingsGroup('Nova categoria', '<div class="grid-2"><div><label for="wc_n">Nome</label><input type="text" id="wc_n" placeholder="Ex.: Roteador"></div>'
        + '<div><label for="wc_f">Ícone <span class="muted">(imagem PNG, opcional)</span></label><input type="file" id="wc_f" accept="image/png"></div></div>'
        + '<div class="set-actions"><button class="primary" id="wc_add">Adicionar categoria</button></div>') };
}

function viewCompany() {
  const c = state.company;
  const requests = state.joinRequests;
  const members = Object.values(state.profiles)
    .sort((a, b) => (a.role === 'admin' ? -1 : b.role === 'admin' ? 1 : String(a.name).localeCompare(String(b.name))));
  const invites = Object.entries(state.invites).sort((a, b) => b[1].created - a[1].created);
  const a = c.addr || {};

  return settingsPage('Empresa', 'Dados, pessoas, cargos e categorias de aparelho de ' + esc(c.name) + '.', [
    { id: 'emp-dados', nav: 'Dados', title: 'Dados da empresa', desc: 'O nome aparece para todos os membros.',
      body: '<label for="adm_name">Nome da empresa</label><input type="text" id="adm_name" maxlength="60" value="' + esc(c.name) + '">',
      foot: '<button class="primary" id="adm_save">Salvar nome</button>' },
    { id: 'emp-end', nav: 'Endereço e feriados', title: 'Endereço e feriados',
      desc: 'A cidade define os feriados nacionais, estaduais e municipais que a agenda respeita.',
      body: when(!a.ibge, '<p class="error">Cadastre o CEP para a agenda marcar os feriados da cidade.</p>')
        + addressFields('adm', a)
        + '<div class="set-actions"><button class="primary" id="adm_addr">Salvar endereço</button></div>'
        + holidaysGroup(c) },
    { id: 'emp-pedidos', nav: 'Pedidos' + (requests.length ? ' (' + requests.length + ')' : ''), title: 'Pedidos de entrada'
        + when(requests.length, ' <span class="badge">' + requests.length + '</span>'),
      desc: 'Escolha o cargo de cada pessoa ao aceitar.',
      body: each(requests, joinRequestRow) || settingsEmpty('Nenhum pedido aguardando.') },
    { id: 'emp-convites', nav: 'Convites', title: 'Convidar por link',
      desc: 'Quem se cadastrar pelo link entra direto na empresa, já com o cargo escolhido.',
      body: '<div class="row nowrap set-inline"><select id="adm_ic" class="grow" aria-label="Cargo do convite">' + cargoOptions('ti') + '</select>'
        + '<button class="primary" id="adm_inv">Gerar link</button></div>' + each(invites, inviteRow) },
    { id: 'emp-membros', nav: 'Membros', title: 'Membros <span class="muted">(' + members.length + ')</span>',
      desc: 'Troque o cargo de alguém ou remova da empresa.',
      body: '<div class="set-list">' + each(members, memberRow) + '</div>' },
    { id: 'emp-cargos', nav: 'Cargos', title: 'Cargos',
      desc: 'Todos pedem e recebem tarefas; o cargo define as categorias que a pessoa atende, se cuida dos aparelhos ou só consulta, e se controla o estoque.',
      body: each(Object.entries(companyCargos()), cargoCard)
        + settingsGroup('Novo cargo', '<div class="row nowrap set-inline"><input type="text" id="adm_cg_n" class="grow" maxlength="40" placeholder="Ex.: Recepção" aria-label="Nome do novo cargo">'
          + '<button class="primary" id="adm_cg_add">Adicionar cargo</button></div>') },
    categorySection(),
    { id: 'emp-excluir', nav: 'Excluir empresa', title: 'Excluir empresa', danger: true,
      desc: 'Apaga a empresa e todos os dados dela: tarefas, aparelhos e logs, tutoriais e convites. Os membros (e você) continuam com a conta, mas ficam sem empresa. Não dá para desfazer.',
      body: '', foot: '<button class="danger" id="xc_open">Excluir empresa</button>' },
  ]);
}
