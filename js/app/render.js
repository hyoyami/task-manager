/* ==========================================================================
   Roteamento por abas e renderização.

   render() redesenha a tela inteira a partir de `state`/`ui`. Não redesenha:
   - durante um arrasto (ui.drag / ui.deviceDrag), para não perder o cartão;
   - com um campo de texto em foco dentro de <main> (exceto na Agenda),
     para não apagar o que o usuário está digitando.
   ========================================================================== */
'use strict';

/**
 * Abas do perfil. Todos: Agenda, Tarefas, Equipe. Depois, pelo cargo: Área de Trabalho (cargo que gerencia aparelhos)
 * ou Aparelhos (só consultar/anotar) + Estoque (cargo com estoque). Administrador: Área de Trabalho + Empresa
 * (o Estoque dele fica no menu).
 */
function tabsFor(profile) {
  const tabs = [['agenda', 'Agenda'], ['tarefas', 'Tarefas'], ['equipe', 'Equipe']];
  if (profile?.role === 'admin') return [...tabs, ['workstation', 'Área de Trabalho'], ['empresa', 'Empresa']];
  tabs.push(logOnlyDevices(profile) ? ['aparelhos', 'Aparelhos'] : ['workstation', 'Área de Trabalho']);
  if (hasStock(profile)) tabs.push(['estoque', 'Estoque']);
  return tabs;
}

/** Telas: aba → [função de renderização, papéis permitidos (vazio = todos) ou regra (perfil → true/false)]. */
const VIEWS = {
  agenda: [viewAgenda, []],
  tarefas: [viewTasks, []],
  equipe: [viewTeam, []],
  aparelhos: [viewDevices, (p) => logOnlyDevices(p)],
  workstation: [viewWorkstation, (p) => p.role === 'admin' || (isMember(p) && !logOnlyDevices(p))],
  wcfg: [viewWorkstationConfig, (p) => isMember(p) && !logOnlyDevices(p)],
  estoque: [viewStock, (p) => hasStock(p)],
  empresa: [viewCompany, ['admin']],
  tmodels: [viewTaskModels, (p) => p.role === 'admin' || (isMember(p) && !logOnlyDevices(p))],
  perfil: [viewAccount, []],
  tutoriais: [viewTutorials, []],
};

/** Telas de configuração (padrão settingsPage): mais largas, com navegação por seções. */
const SETTINGS_TABS = ['perfil', 'tmodels', 'wcfg', 'empresa', 'tutoriais'];

/** Atalhos antigos: aba → [aba atual, seção]. */
const TAB_ALIASES = { folgas: ['perfil', 'acc-jornada'] };

/** Depois de redesenhar: rola até a seção pedida (ui.jumpTo), uma vez. */
function jumpToPendingSection() {
  const id = ui.jumpTo;
  if (!id) return syncSettingsNav();
  ui.jumpTo = null;
  requestAnimationFrame(() => jumpToSection(id, false));
}

/** Rola até a seção da tela de configuração e marca o item na navegação. */
function jumpToSection(id, smooth = true) {
  const el = document.getElementById(id);
  if (!el) return;
  const top = el.getBoundingClientRect().top + window.scrollY - settingsOffset();
  window.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
  markSettingsNav(id);
}

/** Altura do cabeçalho fixo (+ faixa de seções, no celular). */
function settingsOffset() {
  const header = $('#top')?.offsetHeight || 0;
  const nav = document.querySelector('.set-nav');
  const navH = nav && innerWidth < 900 ? nav.offsetHeight : 0;
  return header + navH + 12;
}

function markSettingsNav(id) {
  $$('.set-nav [data-sjump]').forEach((b) => b.classList.toggle('on', b.dataset.sjump === id));
}

/** Rolagem: a seção visível fica marcada na navegação. */
function syncSettingsNav() {
  const secs = $$('.set-sec');
  if (!secs.length) return;
  const limit = settingsOffset() + 8;
  let current = secs[0].id;
  for (const s of secs) if (s.getBoundingClientRect().top <= limit) current = s.id;
  if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) current = secs[secs.length - 1].id;
  markSettingsNav(current);
}

function canSee(tab, profile) {
  const view = VIEWS[tab];
  if (!view) return false;
  const rule = view[1];
  return typeof rule === 'function' ? !!rule(profile || {}) : !rule.length || rule.includes(profile?.role);
}

function goTo(tab) {
  if (TAB_ALIASES[tab]) [tab, ui.jumpTo] = TAB_ALIASES[tab];
  ui.tab = tab;
  render();
}

function isTypingInMain() {
  const el = document.activeElement;
  return el && /INPUT|TEXTAREA|SELECT/.test(el.tagName) && el.closest('main');
}

function render() {
  if (ui.drag || ui.deviceDrag) return;
  if (state.me && ui.tab !== 'agenda' && isTypingInMain()) return;

  if (!state.me) return renderLoggedOut();
  document.body.classList.remove('auth-screen');
  document.body.classList.toggle('auth-bg', !isActiveMember() || needsCompanySetup());

  $('#top').innerHTML = headerHtml();
  $('#pnb').innerHTML = viewNotifications();
  $('#mn_b').innerHTML = menuHtml();

  // Sem empresa (ou aguardando aprovação): só a tela de entrada.
  if (!isActiveMember()) {
    if (ui.tab !== 'perfil') ui.tab = 'onboarding';
    $('#nav').innerHTML = '';
    $('#nfab').classList.remove('show');
    $('#app').classList.remove('wide');
    renderApp(ui.tab === 'perfil' ? viewAccount() : viewOnboarding());
    return;
  }

  // Membro sem cargo (ex.: antigo solicitante, ou cargo excluído): escolhe o cargo antes de usar o sistema.
  if (needsCargo()) {
    if (ui.tab !== 'perfil') ui.tab = 'cargo';
    $('#nav').innerHTML = '';
    $('#nfab').classList.remove('show');
    $('#app').classList.remove('wide');
    document.body.classList.add('auth-bg');
    renderApp(ui.tab === 'perfil' ? viewAccount() : viewChooseCargo());
    return;
  }

  // Empresa recém-criada: etapa "Aparelhos da empresa" antes de liberar as abas.
  if (needsCompanySetup()) {
    if (ui.tab !== 'perfil') ui.tab = 'setup';
    $('#nav').innerHTML = '';
    $('#nfab').classList.remove('show');
    $('#app').classList.remove('wide');
    renderApp(ui.tab === 'perfil' ? viewAccount() : viewCompanySetup());
    return;
  }

  if (!canSee(ui.tab, state.me)) ui.tab = 'agenda';
  $('#nav').innerHTML = navHtml();
  $('#nfab').classList.toggle('show', canRequest());
  $('#app').classList.toggle('wide', ui.tab === 'agenda');
  $('#app').classList.toggle('settings', SETTINGS_TABS.includes(ui.tab));
  renderApp(VIEWS[ui.tab][0]());
  jumpToPendingSection();
}

function renderLoggedOut() {
  document.body.classList.toggle('auth-screen', !state.uid);
  document.body.classList.remove('auth-bg');
  $('#nav').innerHTML = '';
  $('#top').innerHTML = '';
  $('#nfab').classList.remove('show');
  openNotifications(false);
  openMenu(false);
  // Com sessão salva, o perfil ainda está chegando do banco.
  if (state.uid) {
    $('#app').innerHTML = '<p class="muted">Carregando…</p>';
    lastRenderedTab = null;
    return;
  }
  // Mesma tela (entrar/criar conta): mantém o que já foi digitado, até a senha.
  // Depois de recarregar a página, volta para a tela em que a pessoa estava (ex.: "Criar conta").
  if (!draftModeRestored) {
    draftModeRestored = true;
    if (readDraft()._mode === 'up' && ui.authMode === 'in') ui.authMode = 'up';
  }
  const app = $('#app');
  const key = 'login:' + ui.authMode;
  const saved = lastRenderedTab === key ? captureFields(app) : null;
  app.innerHTML = viewLogin();
  lastRenderedTab = key;
  if (saved && saved.size) restoreFields(app, saved);
  restoreDraft(app);
}

// ---------- Rascunho das telas de entrada (sobrevive a recarregar a página) ----------
// No celular, "puxar para atualizar" ou o navegador descartar a aba (ao abrir o e-mail, por exemplo)
// recarregam a página. O que foi digitado no cadastro e na criação da empresa fica guardado na sessão
// da aba (sessionStorage) até dar certo. A senha nunca é guardada.
const DRAFT_KEY = 'tm_draft';
const DRAFT_FIELDS = /^(a_(n|u|e|k)|ob_(cn|cep|num|rua|bai|comp|company|role))$/;
let draftModeRestored = false;

function readDraft() {
  try { return JSON.parse(storage.get(DRAFT_KEY, sessionStorage) || '{}'); } catch (_) { return {}; }
}

function saveDraft(el) {
  if (!el?.id || !DRAFT_FIELDS.test(el.id)) return;
  const draft = readDraft();
  draft[el.id] = el.type === 'checkbox' ? el.checked : el.value;
  if (el.id.startsWith('a_')) draft._mode = ui.authMode;
  storage.set(DRAFT_KEY, JSON.stringify(draft), sessionStorage);
}

const clearDraft = () => storage.remove(DRAFT_KEY, sessionStorage);

/** Preenche os campos vazios com o rascunho (e refaz a busca do CEP, que preenche cidade/UF). */
function restoreDraft(root) {
  const draft = readDraft();
  Object.entries(draft).forEach(([id, value]) => {
    if (id.startsWith('_')) return;
    const el = root.querySelector('#' + id);
    if (!el) return;
    if (el.type === 'checkbox') { if (!isDirty(el)) el.checked = !!value; return; }
    if (el.value || value === '' || value == null) return;
    el.value = value;
    if (el.classList.contains('cep-input') && !ui.cepLookup[id.replace(/_cep$/, '')]) onCepInput(el);
  });
}

// ---------- Preservar o que a pessoa está preenchendo ----------
// Atualizações em tempo real redesenham a tela a qualquer momento. Na mesma tela, o que a pessoa já
// escolheu ou digitou (e ainda não salvou) é guardado antes e restaurado depois.
let lastRenderedTab = null;

const fieldKey = (el) => el.id
  || (el.className && (el.dataset.id || el.dataset.i) ? el.className + '|' + (el.dataset.id || el.dataset.i) : '');

function isDirty(el) {
  if (el.type === 'checkbox' || el.type === 'radio') return el.checked !== el.defaultChecked;
  if (el.tagName === 'SELECT') return [...el.options].some((o) => o.selected !== o.defaultSelected);
  return el.value !== el.defaultValue;
}

function captureFields(root) {
  const saved = new Map();
  root.querySelectorAll('input, select, textarea').forEach((el) => {
    const key = fieldKey(el);
    // data-live: o valor vem do estado da tela (ex.: data da agenda), não é rascunho do usuário.
    if (!key || el.type === 'file' || 'live' in el.dataset || !isDirty(el)) return;
    saved.set(key, el.type === 'checkbox' || el.type === 'radio' ? { checked: el.checked } : { value: el.value });
  });
  return saved;
}

function restoreFields(root, saved) {
  root.querySelectorAll('input, select, textarea').forEach((el) => {
    const v = saved.get(fieldKey(el));
    if (!v) return;
    if ('checked' in v) el.checked = v.checked;
    else el.value = v.value;
  });
}

/** Rolagem horizontal das faixas (ex.: "Tarefas para agendar"), para o redesenho não voltar ao início. */
const captureScroll = (root) => [...root.querySelectorAll('.strip')].map((el) => el.scrollLeft);
const restoreScroll = (root, list) => root.querySelectorAll('.strip').forEach((el, i) => { if (list[i]) el.scrollLeft = list[i]; });

function renderApp(html) {
  const app = $('#app');
  const sameTab = lastRenderedTab === ui.tab;
  const saved = sameTab ? captureFields(app) : null;
  const scroll = sameTab ? captureScroll(app) : [];
  app.innerHTML = html;
  lastRenderedTab = ui.tab;
  if (saved && saved.size) restoreFields(app, saved);
  restoreScroll(app, scroll);
  restoreDraft(app);
}
