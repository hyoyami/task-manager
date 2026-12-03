"""Capturas de tela do README (docs/img/*.png).

Monta uma empresa de demonstração no modo local (dados fictícios, relógio fixo, CEP e feriados simulados)
e fotografa as principais telas no computador e no celular. Rode de novo quando a interface mudar:

    .venv/bin/python scripts/capturas.py
"""
import pathlib
import sys
from datetime import datetime

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tests"))
import e2e  # noqa: E402
from e2e import INDEX, TZ, Run  # noqa: E402  (reaproveita os ajudantes e as APIs simuladas dos testes)

# Feriados reais de São Paulo/SP no lugar dos fictícios dos testes.
H = e2e.H
e2e.HOLIDAYS_2026.update({
    "nacional": [H("01/01/2026", "Ano Novo", "NACIONAL"), H("21/04/2026", "Tiradentes", "NACIONAL"),
                 H("12/10/2026", "Nossa Senhora Aparecida", "NACIONAL"), H("02/11/2026", "Finados", "NACIONAL"),
                 H("15/11/2026", "Proclamação da República", "NACIONAL"), H("20/11/2026", "Consciência Negra", "NACIONAL"),
                 H("25/12/2026", "Natal", "NACIONAL")],
    "estadual": [H("09/07/2026", "Revolução Constitucionalista", "ESTADUAL", "SP")],
    "municipal": [H("25/01/2026", "Aniversário da Cidade", "MUNICIPAL", "SP", 3550308)],
    "facultativo": [H("28/10/2026", "Dia do Servidor Público", "FACULTATIVO", None),
                    H("24/12/2026", "Véspera de Natal (após 14h)", "FACULTATIVO", "")],
})
from playwright.sync_api import sync_playwright  # noqa: E402

OUT = ROOT / "docs" / "img"
DESKTOP = {"width": 1280, "height": 820}
PHONE = {"width": 390, "height": 844}



def pick_emp(pg, uid):
    """Nova tarefa: escolhe o cargo da pessoa (chip) e marca quem vai fazer."""
    sel = f'.f_e[value="{uid}"]'
    if pg.locator(sel).count() == 0:
        cargo = pg.evaluate(f"state.profiles['{uid}']?.ws?.cargo || Object.keys(companyCargos())[0]")
        pg.click(f'[data-fcg="{cargo}"]')
        pg.wait_for_selector(sel, state="attached")
    pg.check(sel)


def pick_cargo(pg, cargo):
    """Nova tarefa: escolhe o cargo (chip)."""
    pg.click(f'[data-fcg="{cargo}"]')


def pick_dev(pg, dev):
    """Nova tarefa: escolhe um cargo que cuida da categoria do aparelho (se preciso) e o aparelho."""
    if pg.locator(f'#f_v option[value="{dev}"]').count() == 0:
        cargo = pg.evaluate("(id) => { const a = state.devices[id].area; return Object.entries(companyCargos())"
                            ".find(([k, c]) => c.devAccess !== 'log' && (c.cats || []).includes(a))[0]; }", dev)
        pg.click(f'[data-fcg="{cargo}"]')
    pg.select_option("#f_v", dev)


def pick_model(pg, mid, cargo=None):
    """Nova tarefa: escolhe o cargo (o primeiro do modelo) e a tarefa pré-definida."""
    cargo = cargo or pg.evaluate("(id) => taskModel(id) && modelCargos(taskModel(id))[0]", mid)
    pg.click(f'[data-fcg="{cargo}"]')
    pg.click(f'[data-fmod="{mid}"]')

def main():
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport=DESKTOP, timezone_id="America/Sao_Paulo", locale="pt-BR")
        pg = ctx.new_page()
        at = lambda h, m=0, d=11: pg.clock.set_fixed_time(datetime(2026, 11, d, h, m, tzinfo=TZ))
        at(8)
        r = Run(pg)
        pg.goto(INDEX)

        def snap(name, sel=None, full=False):
            pg.evaluate("window.scrollTo(0, 0)")
            r.wait(250)
            pg.evaluate("document.querySelector('#toast')?.classList.remove('show')")
            target = pg.locator(sel) if sel else pg
            target.screenshot(path=str(OUT / f"{name}.png"), **({} if sel else {"full_page": full}), animations="disabled")

        # Tela de entrada (antes de existir qualquer conta).
        pg.set_viewport_size(PHONE)
        r.wait()
        snap("login-celular")
        pg.set_viewport_size(DESKTOP)

        # Empresa de demonstração: administradora, funcionário e solicitante.
        r.signup("Marina Costa", "marina@exemplo.com")
        r.create_company("Gráfica Horizonte", [
            ("Impressora", "HP Recepção", "192.168.0.21"),
            ("Impressora", "Epson Financeiro", "192.168.0.22"),
            ("Computador", "PC Atendimento 01", "192.168.0.31"),
            ("Raspberry Pi", "Painel de Senhas", "192.168.0.41"),
        ])
        devs = pg.evaluate("Object.fromEntries(Object.values(state.devices).map(d => [d.name, d.id]))")
        func_link, sol_link, imp_link = r.invite("func"), r.invite("sol"), r.invite("impressao")
        r.logout()
        pg.goto(func_link)
        r.signup("Rafael Lima", "rafael@exemplo.com")  # convite do cargo Manutenção: já entra no cargo
        rafael = pg.evaluate("state.uid")
        r.logout()
        pg.goto(imp_link)
        r.signup("Joana Prado", "joana@exemplo.com")  # cargo Impressão (Aparelhos para anotar + Estoque)
        joana = pg.evaluate("state.uid")
        r.logout()
        pg.goto(sol_link)
        r.signup("Carlos Mendes", "carlos@exemplo.com")

        def ask(title, desc, prio="neutra", dev=None, problem=None, to=rafael):
            r.click("#nfab")
            if dev:
                pick_dev(pg, devs[dev])
                r.wait()
            if problem:
                r.click(f'[data-pk="{problem}"]')
            if title:
                pg.fill("#f_t", title)
            pg.fill("#f_d", desc)
            pg.click(f'[data-fp="{prio}"]')
            if to:
                pick_emp(pg, to)
            r.click("#f_go")

        ask(None, "Papel preso na bandeja 2", "alta", "HP Recepção", "Encravamento")
        ask("Instalar pacote Office", "Máquina nova do atendimento", "neutra", "PC Atendimento 01")
        ask("Trocar cabo de rede", "Sala de reuniões, ponto 3", "baixa")
        ask("Atualizar painel", "Painel não mostra a senha atual", "neutra", "Painel de Senhas")
        ask("Configurar e-mail", "Nova colaboradora do financeiro", "neutra")
        ask(None, "Manchas na impressão", "neutra", "Epson Financeiro", "Limpeza", to=None)  # aberta para a equipe
        r.logout()

        # Rafael organiza o dia: aceita, conclui uma tarefa cedo e inicia a urgente.
        r.login("rafael@exemplo.com")
        task_id = lambda t: pg.evaluate(f"allTasks().find(x => x.title === {t!r}).id")
        for title, minutes in [("Manutenção: Encravamento", 45), ("Manutenção: Instalar pacote Office", 60), ("Configurar e-mail", 30),
                               ("Manutenção: Atualizar painel", 60)]:
            tid = task_id(title)
            r.tab("tarefas")
            pg.select_option(f'.dsel[data-i="{tid}"]', str(minutes))
            r.wait(150)
            r.click(f'[data-a="aceitar"][data-i="{tid}"]')
        r.tab("agenda")
        mail = task_id("Configurar e-mail")
        r.click(f'[data-a="iniciar"][data-i="{mail}"]')
        at(8, 25)
        r.click(f'[data-a="concluir"][data-i="{mail}"]')
        pg.fill("#dn_t", "Conta criada e assinatura configurada.")
        r.click("#dn_ok")
        at(8, 30)
        hp = task_id("Manutenção: Encravamento")
        r.tab("agenda")
        r.click(f'[data-a="iniciar"][data-i="{hp}"]')
        at(8, 50)
        r.tab("agenda")
        snap("agenda-desktop")

        # Celular: agenda (painel "Em andamento" no topo) e a lista "Tarefas para agendar".
        pg.set_viewport_size(PHONE)
        r.tab("agenda")
        snap("agenda-celular")
        pg.set_viewport_size(DESKTOP)

        # Visões semana e mês (com feriados da cidade).
        r.click('[data-av="semana"]')
        snap("agenda-semana")
        r.click('[data-av="mes"]')
        snap("agenda-mes")
        r.click('[data-av="dia"]')

        # Área de Trabalho (aparelhos agrupados por categoria, com status).
        r.tab("workstation")
        snap("area-de-trabalho")
        # Janela do aparelho (status e log).
        r.click(f'[data-dev="{devs["HP Recepção"]}"]')
        snap("aparelho-log", "#mdb")
        r.click("#dn_no")

        # Tarefas (filtros) e Equipe.
        r.tab("tarefas")
        snap("tarefas")
        r.logout()

        # Nova tarefa: cargo → aparelho → problema (3 toques) e Enviar.
        r.login("carlos@exemplo.com")
        r.tab("equipe")
        rafael = pg.evaluate("Object.values(state.profiles).find((p) => p.name === 'Rafael Lima').id")
        r.click(f'[data-tsec="{rafael}:queue"]')  # lista "Na fila" aberta no cartão de quem está executando
        snap("equipe", full=True)
        r.click("#nfab")
        pick_dev(pg, devs["Epson Financeiro"])
        r.wait()
        r.click('[data-pk="Esvaziar Impressora"]')
        r.wait()
        snap("nova-tarefa", "#mdb")
        r.click("#dn_no")
        r.logout()

        # Administradora: aba Empresa (endereço e feriados, membros, convites).
        r.login("marina@exemplo.com")
        r.tab("empresa")
        snap("empresa", full=False)
        # Configurar tarefas: modelos por cargo (por etapas e periódica).
        r.menu("tmodels")
        for name, cargo, kind, extra in [
            ("Correção de prova", "impressao", "etapas",
             "Desempacotar as provas e cortar as bordas\nEscanear as provas\nSubir o escaneamento no sistema\nVerificar e corrigir os logs"),
            ("Backup do servidor", "ti", "periodica", "7"),
        ]:
            pg.fill("#tm_n", name)
            pg.check(f'.tm_c[value="{cargo}"]')
            pg.select_option("#tm_k", kind)
            if kind == "etapas":
                pg.fill("#tm_s", extra)
            else:
                pg.fill("#tm_rn", extra)
                pg.select_option("#tm_ru", "d")
                pg.select_option("#tm_p", "alta")
            r.click("#tm_save")
        snap("configurar-tarefas", full=True)
        # Tarefa pelo modelo por etapas, para a Joana (só a Impressão e o admin podem receber).
        prova = pg.evaluate("taskModels().find(m => m.n === 'Correção de prova').id")
        r.click("#nfab")
        pick_model(pg, prova)
        r.wait()
        pg.check(f'.f_e[value="{joana}"]')
        snap("nova-tarefa-etapas", "#mdb")
        r.click("#f_go")
        r.logout()

        # Joana (Impressão): executa a tarefa por etapas e controla o estoque.
        r.login("joana@exemplo.com")
        tid = task_id("Correção de prova")
        r.tab("tarefas")
        pg.select_option(f'.dsel[data-i="{tid}"]', "90")
        r.wait(150)
        r.click(f'[data-a="aceitar"][data-i="{tid}"]')
        r.tab("agenda")
        r.click(f'[data-a="iniciar"][data-i="{tid}"]')
        at(9, 20)
        r.click(f'.agenda-side [data-a="etapa"][data-i="{tid}"]')
        at(9, 40)
        r.tab("agenda")
        snap("tarefa-etapas")
        r.tab("estoque")
        for name, q, unit, mn in [("Tinta preta", "20", "L", "4"), ("Tinta ciano", "1", "L", "2"), ("Papel A4", "1500", "folha", "500"),
                                  ("Cartucho HP 664", "6", "cartucho", "2")]:
            pg.fill("#st_n", name)
            pg.fill("#st_q", q)
            pg.select_option("#st_u", unit)
            pg.fill("#st_m", mn)
            r.click("#st_add")
        # Histórico de uso dos últimos 30 dias (gravado direto, como se tivesse acontecido).
        pg.evaluate("""(async () => {
          const day = 24 * 60 * 60 * 1000, now = Date.now();
          const plan = { 'Tinta preta': [60, 20, [[27, 4], [22, 6], [17, 5], [12, 7], [8, 6], [5, 5], [2, 4], [1, 3]]],
                         'Tinta ciano': [20, 1, [[26, 2], [19, 3], [13, 4], [7, 3], [3, 4], [1, 3]]],
                         'Papel A4': [5000, 3200, [[28, 200], [24, 350], [20, 180], [15, 300], [11, 260], [6, 220], [3, 150], [1, 140]]],
                         'Cartucho HP 664': [10, 6, [[21, 1], [9, 2], [2, 1]]] };
          for (const m of Object.values(state.stock)) {
            const [start, end, outs] = plan[m.name];
            const moves = [{ t: now - 29 * day, k: 'in', q: start, by: state.uid, note: 'Saldo inicial' }];
            let qty = start;
            for (const [ago, q] of outs) { moves.push({ t: now - ago * day, k: 'out', q, by: state.uid }); qty -= q; }
            if (qty !== end) moves.push({ t: now - 2 * 3600e3, k: qty > end ? 'out' : 'in', q: Math.abs(qty - end), by: state.uid,
                                          note: qty > end ? '' : 'Compra do fornecedor' });
            await doc('stock/' + m.id).update({ moves, qty: end, created: now - 29 * day });
            state.stock[m.id] = { ...m, moves, qty: end, created: now - 29 * day };
          }
        })()""")
        r.tab("agenda")
        r.tab("estoque")
        snap("estoque", full=True)
        r.logout()

        # Telas de configuração: menu, Minha conta (computador) e Configurar tarefas (celular).
        r.login("marina@exemplo.com")
        r.click("#mnb")
        r.wait(300)
        snap("menu", "#mn")
        r.click("#mnx")
        r.menu("perfil")
        snap("minha-conta", full=False)
        pg.set_viewport_size(PHONE)
        r.menu("tmodels")
        snap("configuracoes-celular")
        pg.set_viewport_size(DESKTOP)

        # Tema escuro (administradora vendo a agenda do Rafael).
        r.menu("perfil")
        r.click('[data-th="dark"]')
        r.tab("agenda")
        pg.select_option("#selEmp", rafael)
        r.wait()
        snap("agenda-escuro")
        b.close()
    print("Capturas em", OUT)


if __name__ == "__main__":
    main()
