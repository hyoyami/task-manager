/* ==========================================================================
   Estado global da aplicação.

   `state` guarda os dados vindos do banco (atualizados em tempo real pelos
   onSnapshot em auth.js) e `ui` guarda o estado da interface. Tudo é
   redesenhado a partir daqui por render() — ver app/render.js.
   ========================================================================== */
'use strict';

const state = {
  /** Banco de dados e login do back-end ativo (js/runtime/: Supabase ou local). */
  db: null,
  auth: null,
  /** Id da conta logada (aid) e seu perfil. */
  uid: null,
  me: null,

  /** Empresa do usuário logado (companies/<id> + id) — só quando ele é membro ativo. */
  company: null,
  /** Todas as empresas (para a lista "pedir para entrar"). */
  companies: {},
  /** Pedidos de entrada pendentes na empresa (visível ao administrador). */
  joinRequests: [],
  /** Links de convite da empresa (administrador): invites/<código>. */
  invites: {},

  /** profiles/<id> → membros ativos da empresa (+ o próprio usuário). */
  profiles: {},
  /** tasks/<id> → tarefa. */
  tasks: {},
  /** Notificações do usuário logado (+ _id). */
  notifs: [],
  /** devices/<id> → aparelhos da empresa. */
  devices: {},
  /** Aparelhos que o usuário logado gerencia na Área de Trabalho (categorias da função dele). */
  myDevices: {},
  /** tutorials/<id> → passo de tutorial. */
  tutorials: {},
  /** Estoque da empresa: materiais com saldo e movimentos (ver domain/stock.js). */
  stock: {},
};

const ui = {
  tab: 'agenda',
  /** Funcionário cuja agenda está sendo vista (solicitante escolhe). */
  agendaEmp: null,
  /** Dia exibido na agenda (início do dia, ms). */
  agendaDay: startOfDay(Date.now()),
  /** Visão da agenda: 'dia' | 'semana' | 'mes'. */
  agendaView: 'dia',
  /** Celular: lista "Tarefas para agendar" expandida (Ver todas). */
  showAllWaiting: false,
  /** Resultado da consulta de CEP por formulário (prefixo → endereço do ViaCEP). */
  cepLookup: {},
  /** Sugestão de reorganização pendente de aprovação: [{task, start}]. */
  proposal: null,
  /** Tarefas com histórico expandido: { [id]: true }. */
  openHistory: {},
  /** Aba Tarefas: 'ativas' | 'hist'. */
  taskFilter: 'ativas',
  /** Aba Tarefas › Ativas: filtros "Criada por" (solicitante) e "Vinculada a" (responsável; '__none' = sem ninguém). */
  taskReq: '',
  taskEmp: '',
  /** Filtros da aba Aparelhos. */
  deviceFilter: { cat: '', status: '' },
  /** Área de Trabalho: 'dev' (lista), 'new' (formulário), 'back1' (voltar ao cargo). */
  wsStep: 'dev',
  /** Exclusão de aparelho aguardando confirmação (id). */
  deviceDeleteArmed: null,
  /** Configurar tarefas: categoria aberta em "Problemas" e cargo do filtro das pré-definidas ('' = todos). */
  tcfgCat: '',
  tmCargo: '',
  /** Telas de configuração: seção para rolar depois de redesenhar (id da seção). */
  jumpTo: null,
  /** Menu: lista de contas salvas aberta. */
  accountSwitcher: false,
  /** Duração escolhida em cada tarefa aberta antes de aceitar: { [id]: minutos }. */
  poolDur: {},
  /** Funcionário pré-selecionado ao abrir "Nova tarefa" pela Equipe. */
  presetEmp: null,

  /** Tela de login: 'in' (entrar) | 'up' (criar conta) e mensagem de erro. */
  authMode: 'in', // 'in' entrar | 'up' criar conta | 'check' confirmar o e-mail
  /** E-mail aguardando confirmação (tela 'check'). */
  pendingEmail: '',
  authMsg: '',

  /** Notificações: horário da última visualização ao abrir o painel. */
  notifSeenAt: 0,
  /** Ids de notificações já conhecidas (para mostrar pop-up só das novas). */
  knownNotifs: new Set(),
  notifsLoaded: false,

  /** Arrasto de cartão em andamento (ver app/drag.js). */
  drag: null,
  /** Arrasto de aparelho/grupo na Área de Trabalho (ver app/device-drag.js). */
  deviceDrag: null,
  /** Cartão selecionado por toque, aguardando o toque num horário livre. */
  selectedTask: null,

  /** Contexto dos modais. */
  modal: {
    doneTaskId: null,
    /** Tarefa a iniciar fora do expediente, aguardando confirmação. */
    startTaskId: null,
    startAction: null, // 'iniciar' | 'retomar'
    deviceEdit: null, // aparelho em edição
    nextDayTask: null, // pausada depois do expediente (enviar para o próximo dia?)
    stockMove: null, // { id do material, k: 'in' | 'out' } na janela de movimento do estoque
    deviceDelete: null, // aparelho aguardando confirmação de exclusão
    category: null,
    /** Problema em edição (índice na lista da categoria). */
    problemIndex: null,
    categoryToDelete: null,
    tutorial: null, // [categoria, problema]
    group: null, // grupo de aparelhos sendo renomeado
  },

  /** Funções para cancelar as assinaturas do banco. */
  unsubscribers: [],
};

/** Zera dados e interface ao sair ou trocar de conta. */
function resetSession() {
  Object.assign(state, {
    me: null, company: null, companies: {}, joinRequests: [], invites: {},
    profiles: {}, tasks: {}, notifs: [], devices: {}, myDevices: {}, tutorials: {}, stock: {},
  });
  Object.assign(ui, {
    tab: 'agenda',
    agendaEmp: null,
    agendaDay: startOfDay(Date.now()),
    agendaView: 'dia',
    proposal: null,
    openHistory: {},
    selectedTask: null,
    wsStep: 'dev',
    deviceDeleteArmed: null,
    accountSwitcher: false,
    presetEmp: null,
  });
}

// ---------- Acesso ao banco ----------
const doc = (path) => state.db.doc(path);
const newDoc = (collection) => state.db.collection(collection).doc();
const updateMyProfile = (patch) => doc('profiles/' + state.uid).update(patch);

/** Perfil com a jornada padrão preenchida. */
const profileOf = (id) => ({ ...DEFAULT_SCHEDULE, ...(state.profiles[id] || {}) });
const nameOf = (id) => state.profiles[id]?.name || '—';
/** Papéis de membro da empresa. Todos pedem e recebem tarefas (cada um tem agenda própria). */
const MEMBER_ROLES = ['admin', 'func', 'sol'];
/** Quem pode receber/executar tarefas: qualquer membro com papel (funcionário, solicitante ou administrador). */
const executes = (p) => MEMBER_ROLES.includes(p?.role);
const employees = () => Object.values(state.profiles).filter(executes);
const isAdmin = () => state.me?.role === 'admin';
/** Usuário logado executa tarefas (todos os papéis). */
const isEmployee = () => executes(state.me);
/** Usuário logado pede tarefas (todos os papéis). */
const canRequest = () => MEMBER_ROLES.includes(state.me?.role);
/** Cuida dos aparelhos e tutoriais (Área de Trabalho): funcionário (menos cargos só-anotação) e administrador. */
const managesDevices = () => state.me?.role === 'admin' || (isMember(state.me) && !logOnlyDevices(state.me));
/** Membro ativo de uma empresa (senão, fica na tela de entrada/aprovação). */
const isActiveMember = () => !!(state.me?.company && state.me.status === 'active' && state.company);
const allTasks = () => Object.values(state.tasks);
