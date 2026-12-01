/* ==========================================================================
   Constantes de domínio: prioridades, status, cargos, categorias e problemas.
   ========================================================================== */
'use strict';

/** Papéis: admin (cria a empresa, aprova membros; também pede e executa tarefas), func e sol. */
/** Papéis: administrador e membro (todo membro tem um cargo). 'sol' = antigo "solicitante", tratado como membro. */
const ROLE_LABEL = { admin: 'Administrador', func: 'Membro', sol: 'Membro' };
/** Papéis que o administrador pode atribuir aos membros. */
/** Nome antigo do cargo de fábrica "ti" (empresas que já o tinham gravado passam a ver "Manutenção"). */
const OLD_TI_NAME = 'TI (Técnico de informática)';

const PRIORITY_ORDER = { alta: 0, neutra: 1, baixa: 2 };
const PRIORITY_LABEL = { alta: 'Alta', neutra: 'Neutra', baixa: 'Baixa' };

/**
 * Ciclo de vida: aguardando → pendente/agendada → andamento ⇄ pausada → concluida | cancelada.
 * Manutenção periódica: a próxima ocorrência nasce "programada" e vira pendente/aguardando na semana da data.
 */
const STATUS_LABEL = {
  programada: 'Programada',
  aguardando: 'Aguardando aceite',
  pendente: 'Pendente',
  agendada: 'Agendada',
  andamento: 'Em andamento',
  pausada: 'Pausada',
  concluida: 'Concluída',
  cancelada: 'Cancelada',
};

/** Status que ocupam um horário na agenda. */
const OCCUPYING = ['agendada', 'andamento', 'pausada'];
/** Status ainda sem horário (aguardando aceite ou sem vaga). */
const UNSCHEDULED = ['aguardando', 'pendente'];
/** Intervalos da manutenção periódica (rec.u): [singular, plural]. */
const RECURRENCE_UNITS = { d: ['dia', 'dias'], m: ['mês', 'meses'], y: ['ano', 'anos'] };

/** Status finais. */
const FINISHED = ['concluida', 'cancelada'];

/** Jornada padrão de um funcionário recém-cadastrado. */
const DEFAULT_SCHEDULE = { start: '08:00', end: '17:00', bs: '12:00', be: '13:00', off: [] };

/** Opções do seletor de duração (minutos). */
const DURATION_OPTIONS = [15, 30, 45, 60, 90, 120, 180, 240];
/** Granularidade do agendamento automático e da duração mínima (minutos). */
const SLOT_ROUND = 15;
/** Tamanho dos blocos "livre" exibidos na agenda (minutos). */
const SLOT_STEP = 30;

const WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const DEVICE_STATUSES = ['Operacional', 'Inoperante', 'Em manutenção', 'Fora de uso'];
const DEVICE_STATUS_STYLE = {
  'Operacional': { color: '#22c55e', label: 'operacional' },
  'Inoperante': { color: '#ef4444', label: 'inoperante' },
  'Em manutenção': { color: '#f59e0b', label: 'em manutenção' },
  'Fora de uso': { color: '#ef4444', label: 'fora de uso' },
  'Desativado': { color: '#94a3b8', label: 'desativado' },
  'Desmontado': { color: '#64748b', label: 'desmontado' },
};
/**
 * Aparelho tirado de uso (fica no histórico, fora da Área de Trabalho e dos seletores).
 * Desativado → pode voltar a uso ou ser desmontado; Desmontado é definitivo.
 * Liberam o nome e o IP para outro aparelho; o MAC continua sendo dele.
 */
const RETIRED_STATUSES = ['Desativado', 'Desmontado'];

/** Disponibilidade exibida na aba Equipe. */
const AVAILABILITY = {
  free: { label: 'Disponível', color: '#16a34a' },
  busy: { label: 'Ocupado', color: '#eab308' },
  off: { label: 'Indisponível', color: '#dc2626' },
};

/**
 * Funções (cargos) de fábrica e as categorias de aparelho que cada uma enxerga.
 * Cada empresa pode criar outras funções (companies/<id>.cargos) — ver domain/company.js.
 */
const CARGOS = {
  ti: {
    n: 'Manutenção',
    cats: [
      { name: 'Impressora', icon: '🖨️' },
      { name: 'Computador', icon: '💻' },
      { name: 'Raspberry Pi', icon: '🍓' },
      { name: 'Orange Pi', icon: '🍊' },
      { name: 'Móvel 0', icon: '📱' },
      { name: 'Móvel 1', icon: '📱' },
      { name: 'Móvel 2', icon: '📱' },
      { name: 'Móvel 3', icon: '📱' },
    ],
  },
};

const DEFAULT_CATEGORY_ICON = '📦';

/** Problemas de manutenção de fábrica, por categoria (o funcionário pode editar). */
/**
 * Cargos de fábrica (existem em toda empresa; não podem ser excluídos). A chave "ti" é o antigo "TI": hoje "Manutenção".
 *   devAccess 'manage' = Área de Trabalho (cadastra, edita e organiza aparelhos);
 *   devAccess 'log' = vê os aparelhos na aba Aparelhos só para consultar e anotar no log (sem Área de Trabalho);
 *   stock = tem a aba Estoque; periodic = tarefa periódica padrão por aparelho da categoria.
 */
const CARGO_PRESETS = {
  ti: { n: 'Manutenção', cats: CARGOS.ti.cats.map((c) => c.name), devAccess: 'manage', stock: false },
  impressao: {
    n: 'Impressão', cats: ['Impressora'], devAccess: 'log', stock: true,
    periodic: { prob: 'Reabastecer Tinta', cat: 'Impressora', rec: { n: 15, u: 'd' }, dur: 15 },
  },
};

const PRESETS = {
  Impressora: ['Encravamento', '3B', 'Limpeza', 'Esvaziar Impressora', 'Trocar Cabeçote'],
};
