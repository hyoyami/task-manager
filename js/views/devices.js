/* ==========================================================================
   Aparelhos: aba Aparelhos (solicitante, somente leitura), Área de Trabalho
   (funcionário: configuração inicial e lista) e "Configurações de trabalho".
   ========================================================================== */
'use strict';

const byText = (key) => (a, b) => String(key(a)).localeCompare(String(key(b)));

// ---------- Organização (grupos e ordem) ----------
function groupHtml(owner, group, ids, editable) {
  const icon = when(group.cat, categoryIcon(categoryByName(group.cat)));
  return '<section class="dev-group" data-gid="' + esc(group.id) + '">'
    + '<div class="row between nowrap dev-group-head">'
    + '<h3>' + when(editable, '<span class="group-handle" title="Arrastar grupo" aria-hidden="true">⠿</span>')
    + icon + esc(group.name) + ' <span class="muted">(' + ids.length + ')</span></h3>'
    + when(editable, '<span class="row nowrap gap-sm">'
      + '<button class="small" data-grename="' + esc(group.id) + '" aria-label="Renomear grupo" title="Renomear grupo">✎</button>'
      + '<button class="small" data-gungroup="' + esc(group.id) + '" aria-label="Desfazer grupo" title="Desfazer grupo">Desagrupar</button></span>')
    + '</div><div class="device-grid">' + each(ids, (id) => deviceCard(state.devices[id], editable)) + '</div></section>';
}

/**
 * Aparelhos de `owner` na organização definida por ele.
 * Aparelhos soltos consecutivos ficam numa mesma grade; cada grupo é uma seção.
 */
function deviceBoard(owner, { editable = false, filter = null } = {}) {
  const pass = (id) => !filter || filter(state.devices[id]);
  let html = '';
  let loose = [];
  const flush = () => {
    if (loose.length) html += '<div class="device-grid loose">' + each(loose, (id) => deviceCard(state.devices[id], editable)) + '</div>';
    loose = [];
  };
  for (const item of deviceLayout(owner)) {
    if (item.type === 'dev') {
      if (pass(item.id)) loose.push(item.id);
      continue;
    }
    flush();
    const ids = item.items.filter(pass);
    if (ids.length) html += groupHtml(owner, item, ids, editable);
  }
  flush();
  return html;
}

// ---------- Aba Aparelhos (solicitante) ----------
/** Seção de uma categoria: só pode ser arrastada (reordenar), sem mexer nos aparelhos. */
function requesterCategoryGroup(cat, devices) {
  return '<section class="dev-group" data-gid="' + esc(cat) + '">'
    + '<div class="row between nowrap dev-group-head"><h3><span class="group-handle" title="Arrastar categoria" aria-hidden="true">⠿</span>'
    + categoryIcon(categoryByName(cat)) + esc(cat) + ' <span class="muted">(' + devices.length + ')</span></h3></div>'
    + '<div class="device-grid">' + each(devices, (d) => deviceCard(d, false)) + '</div></section>';
}

function viewDevices() {
  const everything = Object.values(state.devices);
  const all = everything.filter((d) => !isRetired(d));
  const f = ui.deviceFilter;
  const filter = (d) => (!f.cat || d.area === f.cat) && (!f.status || d.status === f.status);
  const option = (value, current) => '<option' + when(current === value, ' selected') + '>' + esc(value) + '</option>';
  const cats = requesterCategoryOrder(new Set(everything.map((d) => d.area)));
  const retired = retiredSection(everything.filter((d) => isRetired(d) && filter(d)));
  const groups = each(cats, (cat) => {
    const devices = all.filter((d) => d.area === cat && filter(d)).sort(byText((d) => d.name));
    return devices.length ? requesterCategoryGroup(cat, devices) : '';
  });

  return '<h1>Aparelhos</h1><div class="row toolbar lg">'
    + '<select id="af_c" class="inline"><option value="">Todas as categorias</option>' + each([...cats].sort(), (c) => option(c, f.cat)) + '</select>'
    + '<select id="af_s" class="inline"><option value="">Todos os status</option>' + each([...DEVICE_STATUSES, ...RETIRED_STATUSES], (s) => option(s, f.status)) + '</select>'
    + '</div>'
    + (groups
      ? '<p class="muted">Arraste a categoria pelo ⠿ (ou pelo título, com o mouse) para mudar a ordem.</p><div id="cat_board" class="dev-board">' + groups + '</div>'
      : retired ? '' : emptyCard('Nenhum aparelho encontrado.', true))
    + retired;
}

// ---------- Área de Trabalho (funcionário) ----------
/** Campo MAC: identifica o aparelho (obrigatório para impressora; nome e IP são só a posição). */
const macField = (id, value = '') => '<label for="' + id + '">MAC <span class="muted">(obrigatório para impressora)</span></label>'
  + '<input type="text" id="' + id + '" maxlength="17" autocapitalize="characters" spellcheck="false" value="' + esc(value) + '" placeholder="Ex.: AA:BB:CC:DD:EE:FF">';

/** Desativados e desmontados (fora da organização), no fim da lista. */
function retiredSection(devices, title = 'Desativados e desmontados') {
  if (!devices.length) return '';
  const list = devices.slice().sort((a, b) => (b.retiredAt || 0) - (a.retiredAt || 0) || byText((d) => d.name)(a, b));
  return '<section class="dev-group retired-group"><div class="row between nowrap dev-group-head"><h3>' + esc(title)
    + ' <span class="muted">(' + list.length + ')</span></h3></div>'
    + '<p class="muted">Fora de uso, com o histórico guardado. O MAC continua sendo deles.</p>'
    + '<div class="device-grid">' + each(list, (d) => deviceCard(d, false)) + '</div></section>';
}
function deviceForm() {
  return '<div class="card"><b>Novo aparelho</b>'
    + '<label>Categoria</label><select id="dv_a">' + each(myCategories(), (c) => '<option>' + esc(c.name) + '</option>') + '</select>'
    + '<label>Nome</label><input type="text" id="dv_n" placeholder="Ex.: A11 (posição na prateleira)">'
    + '<label>IP</label><input type="text" id="dv_i" inputmode="decimal" placeholder="Ex.: 192.168.10.11">'
    + macField('dv_m')
    + '<p><button class="primary" id="dv_add">Cadastrar aparelho</button></p></div>';
}

/** Funcionário sem função definida: escolhe a função (define quais categorias de aparelho vê). */
/** O que o cargo pode fazer, em uma frase. */
function cargoSummary(c) {
  const cats = (c.cats || []).length ? 'atende ' + c.cats.join(', ') : 'atende tarefas gerais';
  return [cats, c.devAccess === 'log' ? 'consulta e anota nos aparelhos' : 'cuida dos aparelhos (Área de Trabalho)',
    c.stock && 'controla o estoque'].filter(Boolean).join(' · ');
}

function chooseCargo() {
  return '<p class="muted">Selecione o seu cargo na empresa. Ele define o que você acessa e quais categorias de aparelho atende.</p>'
    + '<div class="card"><label for="w_c">Cargo</label><select id="w_c"><option value="">Selecione…</option>'
    + each(Object.entries(companyCargos()), ([k, v]) => '<option value="' + esc(k) + '"' + when(state.me.ws?.cargo === k, ' selected') + '>' + esc(v.n) + '</option>')
    + '</select>'
    + '<div class="muted cargo-list">' + each(Object.values(companyCargos()), (c) => '<div><b>' + esc(c.n) + '</b> — ' + esc(cargoSummary(c)) + '</div>') + '</div>'
    + '<p><button class="primary" id="w_save">Continuar</button></p></div>';
}

/** Membro sem cargo: escolhe antes de entrar nas abas (o administrador pode mudar depois). */
function viewChooseCargo() {
  return '<section class="auth with-header setup"><h1 class="auth-hello">' + esc(state.company?.name || '') + '</h1>'
    + '<p class="auth-lead">Para começar, escolha o seu cargo. Todos pedem e recebem tarefas; o cargo define o resto.</p>'
    + '<div class="auth-card">' + chooseCargo() + '</div></section>';
}

/** Aparelhos da empresa nas categorias da função, na organização pessoal (arrastável). */
function myDeviceList() {
  const add = '<p><button class="small primary" data-wst="new">＋ Adicionar aparelho</button></p>';
  const retired = retiredSection(Object.values(state.myDevices).filter(isRetired));
  if (!Object.values(state.myDevices).some((d) => !isRetired(d))) return add + emptyCard('Nenhum aparelho em uso.') + retired;
  return add
    + '<p class="muted">Arraste pelo ⠿ (ou pelo cartão, com o mouse) para organizar. Solte <b>sobre</b> outro aparelho para criar um grupo; '
    + 'solte <b>fora dos grupos</b> para tirá-lo do grupo.</p>'
    + '<div id="dv_board" class="dev-board">' + deviceBoard(state.uid, { editable: true }) + '</div>' + retired;
}

function viewWorkstation() {
  const title = '<h1>Área de Trabalho</h1>';
  const cargo = state.me.ws?.cargo;
  if (isMember(state.me) && (!cargo || !companyCargos()[cargo])) return title + chooseCargo();
  if (ui.wsStep === 'new') {
    return '<h1>Novo aparelho</h1><p><button class="small" data-wst="dev">← Voltar aos aparelhos</button></p>' + deviceForm();
  }
  return title + myDeviceList();
}

// ---------- Configurações de trabalho ----------
/** Quem pode excluir o aparelho: quem cadastrou ou o administrador. */
const canDeleteDevice = (d) => isAdmin() || d.owner === state.uid;

function viewWorkstationConfig() {
  const devices = Object.values(state.myDevices).sort((a, b) => byText((d) => d.area)(a, b) || a.created - b.created);
  const deviceRow = (d) => settingsItem('<b>' + esc(d.name) + '</b>' + when(isRetired(d), ' ' + tag(esc(d.status))),
    esc(d.area) + when(d.ip, ' · IP ' + esc(d.ip)) + when(d.mac, ' · MAC ' + esc(d.mac)) + ' · cadastrado por ' + esc(nameOf(d.owner)),
    when(canDeleteDevice(d), '<button class="small danger" data-ddel="' + d.id + '">' + (ui.deviceDeleteArmed === d.id ? 'Confirmar exclusão' : 'Excluir') + '</button>'));
  const cargo = companyCargos()[state.me.ws?.cargo];
  const cats = categorySection(myCategories());

  // Só funcionários que cuidam dos aparelhos (o administrador faz tudo isso na aba Empresa).
  return settingsPage('Configurações de trabalho', 'Seu cargo, as categorias de aparelho que você atende e os aparelhos delas.', [
    { id: 'wc-cargo', nav: 'Meu cargo', title: 'Meu cargo', desc: 'Definido pelo administrador. Ele escolhe as categorias que você atende.',
      body: settingsItem('<b>' + esc(cargo?.n || 'Não definido') + '</b>', esc(cargo ? cargoSummary(cargo) : '')) },
    { ...cats, desc: 'Crie categorias e exclua as que não têm aparelhos (as com aparelhos, só o administrador). '
      + 'Os problemas de cada categoria ficam em Configurar tarefas.' },
    { id: 'wc-aparelhos', nav: 'Aparelhos', title: 'Aparelhos <span class="muted">(' + devices.length + ')</span>',
      desc: 'Excluir: quem cadastrou ou o administrador. Para organizar e editar, use a Área de Trabalho.',
      body: '<div class="set-list">' + (each(devices, deviceRow) || settingsEmpty('Nenhum aparelho cadastrado.')) + '</div>' },
  ]);
}
