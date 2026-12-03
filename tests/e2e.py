"""Teste ponta a ponta do TASK MANAGER (Playwright + banco local).

Percorre os fluxos principais com o relógio do navegador fixo (quarta-feira,
11/11/2026, 09:00 em São Paulo) para que o resultado seja determinístico:

  funcionário: cadastro, configuração da Área de Trabalho, aparelho, folgas,
               problemas da categoria, tutorial;
  solicitante: cadastro, Equipe, Aparelhos, criação de tarefas (com e sem aparelho);
  funcionário: aceite automático, agendamento por toque, início antecipado,
               conclusão com relato (vai para o log do aparelho), cancelamento;
  ambos:       notificações, tema, histórico.

Requer:  pip install playwright && playwright install chromium
Uso:     python tests/e2e.py              (executa e valida)
         python tests/e2e.py --dump out.json   (também grava telas + banco p/ comparação)
         python tests/e2e.py --shots pasta/    (também salva capturas de tela PNG)
"""
import base64
import json
import pathlib
import re
import sys
from datetime import datetime
from zoneinfo import ZoneInfo

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
INDEX = (ROOT / "index.html").as_uri() + "?backend=local"  # testes usam o banco local
TZ = ZoneInfo("America/Sao_Paulo")
NOW = datetime(2026, 11, 11, 9, 0, tzinfo=TZ)

_mac_seq = iter(range(1, 10_000))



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

def fake_mac(area):
    """MAC único para impressora (obrigatório); vazio para as outras categorias."""
    return "02:00:00:00:%02X:%02X" % divmod(next(_mac_seq), 256) if "Impressora" in area else ""


def ms(h, m=0, day=11):
    return int(datetime(2026, 11, day, h, m, tzinfo=TZ).timestamp() * 1000)


# ---------- APIs externas simuladas (CEP e feriados), para o teste não depender da internet ----------
CEPS = {
    "01001000": {"cep": "01001-000", "logradouro": "Praça da Sé", "bairro": "Sé", "localidade": "São Paulo", "uf": "SP", "ibge": "3550308"},
    "20040002": {"cep": "20040-002", "logradouro": "Rua da Assembleia", "bairro": "Centro", "localidade": "Rio de Janeiro", "uf": "RJ", "ibge": "3304557"},
}
H = lambda d, n, t, uf=None, ibge=None: {"data": d, "nome": n, "tipo": t, "descricao": "", "uf": uf, "codigo_ibge": ibge}
HOLIDAYS_2026 = {
    "nacional": [H("01/01/2026", "Ano Novo", "NACIONAL"), H("15/11/2026", "Proclamação da República", "NACIONAL"),
                 H("20/11/2026", "Consciência Negra", "NACIONAL"), H("25/12/2026", "Natal", "NACIONAL")],
    "estadual": [H("09/07/2026", "Revolução Constitucionalista", "ESTADUAL", "SP"), H("23/04/2026", "São Jorge", "ESTADUAL", "RJ")],
    "municipal": [H("25/01/2026", "Aniversário da Cidade", "MUNICIPAL", "SP", 3550308),
                  H("12/11/2026", "Feriado de Teste", "MUNICIPAL", "RJ", 3304557),
                  H("04/06/2026", "Corpus Christi", "MUNICIPAL", "RJ", 3304557)],
    "facultativo": [H("13/11/2026", "Dia do Ponto Facultativo", "FACULTATIVO", ""),
                    H("14/12/2026", "Aniversário de Outra Cidade", "FACULTATIVO", "SP")],
}
BRASILAPI_2027 = [{"date": "2027-01-01", "name": "Confraternização mundial", "type": "national"},
                  {"date": "2027-02-09", "name": "Carnaval", "type": "national"}]


def mock_apis(page):
    def viacep(route):
        cep = route.request.url.split("/ws/")[1].split("/")[0]
        route.fulfill(json=CEPS.get(cep, {"erro": "true"}), headers={"Access-Control-Allow-Origin": "*"})

    def dataset(route):
        kind, _, year = route.request.url.split("/dados/feriados/")[1].replace(".json", "").split("/")
        if year == "2026":
            route.fulfill(json=HOLIDAYS_2026[kind], headers={"Access-Control-Allow-Origin": "*"})
        else:
            route.fulfill(status=404, body="Not found", headers={"Access-Control-Allow-Origin": "*"})

    def brasilapi(route):
        year = route.request.url.rstrip("/").split("/")[-1]
        route.fulfill(json=BRASILAPI_2027 if year == "2027" else [], headers={"Access-Control-Allow-Origin": "*"})

    page.route("**/viacep.com.br/ws/**", viacep)
    page.route("**/cdn.jsdelivr.net/gh/joaopbini/feriados-brasil@master/dados/feriados/**", dataset)
    page.route("**/brasilapi.com.br/api/feriados/**", brasilapi)


class Run:
    def __init__(self, page, shots_dir=None):
        self.pg = page
        self.shots_dir = shots_dir
        self.shots = []
        self.errors = []
        page.on("pageerror", lambda e: self.errors.append(str(e)))
        # 404 de um ano de feriados ainda não publicado é esperado (o app usa a BrasilAPI no lugar).
        page.on("console", lambda m: m.type == "error" and "status of 404" not in m.text and self.errors.append(m.text))
        page.on("dialog", lambda d: d.accept())  # confirm() de exclusões
        mock_apis(page)

    def wait(self, t=120):
        self.pg.wait_for_timeout(t)

    def shot(self, label, sel="#app", full_page=True):
        self.wait()
        txt = self.pg.inner_text(sel)
        self.shots.append({"label": label, "text": re.sub(r"[ \t]+", " ", txt).strip()})
        if self.shots_dir:
            n = len(self.shots)
            self.pg.screenshot(path=str(self.shots_dir / f"{n:02d}-{label}.png"), full_page=full_page, animations="disabled")
        return txt

    def click(self, sel):
        # Botões de tarefa: o app ignora um 2º toque no mesmo cartão em < 0,7 s (proteção contra toque duplo).
        if "data-a=" in sel or "data-claim=" in sel or "data-d=" in sel:
            import time
            gap = time.monotonic() - getattr(self, "_last_task_click", 0)
            if gap < 0.75:
                self.pg.wait_for_timeout(int((0.75 - gap) * 1000))
            self._last_task_click = time.monotonic()
        self.pg.click(sel)
        self.wait()

    def tab(self, key):
        self.click(f'nav [data-tab="{key}"]')

    def menu(self, go):
        go = {"folgas": "perfil"}.get(go, go)  # horário e folgas ficam em Minha conta
        self.click("#mnb")
        self.click(f'#mn_b [data-go="{go}"]')

    def signup(self, name, email):
        """Cria a conta. Sem convite cai na tela de entrada na empresa; com convite, já entra."""
        pg = self.pg
        pg.wait_for_selector("#a_go")
        if not pg.query_selector("#a_n"):
            self.click("#a_mode")
        pg.fill("#a_n", name)
        pg.fill("#a_u", email.split("@")[0])
        pg.fill("#a_e", email)
        pg.fill("#a_p", "123456")
        pg.check("#a_k")
        self.click("#a_go")
        pg.wait_for_selector("nav button, #ob_cn, #ob_cancel, #w_c")
        self.wait(250)

    def fill_address(self, prefix="ob", cep="01001000", num="100"):
        """CEP → rua/bairro/cidade/UF preenchidos sozinhos; o número a pessoa digita."""
        self.pg.fill(f"#{prefix}_cep", cep)
        self.pg.wait_for_function(f"document.querySelector('#{prefix}_cid').value !== ''")
        self.pg.fill(f"#{prefix}_num", num)

    def create_company(self, name, devices=(), cep="01001000"):
        """Cria a empresa e passa pela etapa "Aparelhos da empresa" (cadastrando `devices` ou pulando)."""
        self.pg.fill("#ob_cn", name)
        self.fill_address(cep=cep)
        self.click("#ob_create")
        self.pg.wait_for_selector("#cs_done")
        for area, dev_name, ip in devices:
            self.pg.select_option("#dv_a", area)
            self.pg.fill("#dv_n", dev_name)
            self.pg.fill("#dv_i", ip)
            self.pg.fill("#dv_m", fake_mac(area))
            self.click("#dv_add")
        if not devices:
            self.pg.check("#cs_skip")
        self.click("#cs_done")
        self.pg.wait_for_selector("nav button")

    def invite(self, kind="func"):
        """Link de convite (aba Empresa, administrador) para um cargo. "func" = Manutenção (chave "ti");
        "sol" = o antigo solicitante: cargo "Atendimento" (só consulta/anota nos aparelhos, sem estoque), criado se preciso."""
        cargo = {"func": "ti", "sol": "atendimento"}.get(kind, kind)
        self.tab("empresa")
        if cargo == "atendimento" and not self.pg.evaluate("!!state.company.cargos?.atendimento"):
            self.pg.fill("#adm_cg_n", "Atendimento")
            self.click("#adm_cg_add")
            self.pg.uncheck('.cg-perm[data-cargo="atendimento"][data-perm="manage"]')  # só consulta e anota
            self.wait(200)
        self.pg.select_option("#adm_ic", cargo)
        self.click("#adm_inv")
        code = self.pg.evaluate(f"Object.entries(state.invites).find(([k, v]) => v.cargo === '{cargo}')[0]")
        return self.pg.evaluate(f"inviteLink('{code}')")

    def uid_of(self, email):
        db = json.loads(self.pg.evaluate("localStorage.getItem('tm_db_v1')"))
        return next(k.split("/", 1)[1] for k, v in db.items() if k.startswith("profiles/") and v.get("email") == email)

    def login(self, email, password="123456"):
        pg = self.pg
        pg.wait_for_selector("#a_go")
        if pg.query_selector("#a_n"):
            self.click("#a_mode")
        pg.fill("#a_e", email)
        pg.fill("#a_p", password)
        self.click("#a_go")
        pg.wait_for_selector("nav button")
        self.wait()

    def logout(self):
        self.click("#mnb")
        self.click("#a_out")
        self.pg.wait_for_selector("#a_go")

    def tabs(self):
        return self.pg.eval_on_selector_all("nav button", "e => e.map(x => x.textContent)")

    def db(self):
        raw = json.loads(self.pg.evaluate("localStorage.getItem('tm_db_v1')"))
        rand = {k.split("/", 1)[1] for k in raw if not k.startswith(("cred/", "profiles/"))}
        out = {}
        for k, v in raw.items():
            col = k.split("/", 1)[0]
            if col == "cred":
                v = {**v, "salt": "<salt>", "hash": "<hash>"}
            s = json.dumps(v, sort_keys=True, ensure_ascii=False)
            for r in rand:
                s = s.replace(r, "<ID>")
            out.setdefault(col, []).append(s)
        return {c: sorted(v) for c, v in sorted(out.items())}


def main():
    arg = lambda k: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else None
    dump, shots_dir = arg("--dump"), arg("--shots")
    if shots_dir:
        shots_dir = pathlib.Path(shots_dir)
        shots_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 420, "height": 900}, timezone_id="America/Sao_Paulo", locale="pt-BR")
        pg = ctx.new_page()
        pg.clock.set_fixed_time(NOW)
        r = Run(pg, shots_dir)
        pg.goto(INDEX)
        r.shot("login")

        # ---------- Administrador Carlos: cria a empresa, problemas e convites ----------
        r.signup("Carlos", "carlos@teste.com")
        r.shot("onboarding")
        r.click("#ob_create")
        assert "nome da empresa" in pg.inner_text("#toast")
        r.create_company("Empresa Teste")
        assert r.tabs() == ["Agenda", "Tarefas", "Equipe", "Área de Trabalho", "Empresa"], r.tabs()
        r.tab("empresa")
        r.click('[data-cat="Impressora"]')
        assert pg.evaluate("ui.tab") == "tmodels" and pg.locator('[data-tcat="Impressora"].on').count() == 1
        pg.fill("#pb_n", "Sem tinta")
        r.click("#pb_add")
        assert "Sem tinta" in pg.inner_text("#tc-problemas")
        r.shot("problemas")
        # Menu sem "Empresa" (já é aba) e sem "Horário de trabalho e folgas" (fica em Minha conta).
        r.click("#mnb")
        assert pg.locator('#mn_b [data-go="empresa"], #mn_b [data-go="folgas"]').count() == 0
        r.click("#mnx")
        func_link = r.invite("func")
        sol_link = r.invite("sol")
        r.shot("empresa")
        r.logout()

        # ---------- Funcionária Ana: entra pelo convite e monta a Área de Trabalho ----------
        pg.goto(func_link)
        assert "convite" in pg.inner_text("#app")
        r.signup("Ana", "ana@teste.com")
        assert r.tabs() == ["Agenda", "Tarefas", "Equipe", "Área de Trabalho"], r.tabs()
        ana_id = pg.evaluate("state.uid")
        r.shot("ana-agenda-vazia")
        r.tab("workstation")
        r.shot("ws-funcao")
        r.click('[data-wst="new"]')
        pg.select_option("#dv_a", "Impressora")
        pg.fill("#dv_n", "HP Recepção")
        pg.fill("#dv_i", "192.168.0.300")
        r.click("#dv_add")  # IP inválido -> recusado
        assert "IP v" in pg.inner_text("#toast")
        pg.fill("#dv_i", "192.168.0.10")
        r.click("#dv_add")  # impressora sem MAC -> recusado
        assert "MAC" in pg.inner_text("#toast")
        pg.fill("#dv_m", "a4-5d-36-10-00-01")
        r.click("#dv_add")
        r.shot("ws-lista")
        dev_id = pg.get_attribute("[data-dev]", "data-dev")
        r.click(f'[data-dev="{dev_id}"]')
        pg.select_option(".dv_st", "Fora de uso")
        r.wait()
        pg.fill("#dv_t", "Troca de toner")
        r.click(f'[data-lg="{dev_id}"]')
        r.shot("dev-modal", "#mdb")
        r.click("#dn_no")

        # Configurações de trabalho (funcionário): cria categoria e problema; categoria com aparelho não se exclui.
        r.menu("wcfg")
        pg.fill("#wc_n", "Scanner")
        pg.set_input_files("#wc_f", files=[{"name": "s.png", "mimeType": "image/png", "buffer": PNG_1PX}])
        r.click("#wc_add")
        r.wait(300)
        assert pg.locator('[data-cat="Scanner"]').count() == 1
        r.click('[data-cat="Scanner"]')
        # Funcionário: Configurar tarefas só com os problemas das categorias do cargo.
        assert pg.locator("#tc-problemas").count() == 1 and pg.locator("#tc-modelos, #tm_save").count() == 0
        pg.fill("#pb_n", "Sem papel")
        r.click("#pb_add")
        assert "Sem papel" in pg.inner_text("#tc-problemas")
        r.menu("wcfg")
        assert pg.locator('[data-cdel="Impressora"]').count() == 0   # tem aparelho: só o admin exclui
        assert pg.locator('[data-cdel="Scanner"]').count() == 1      # vazia: o funcionário pode excluir
        r.shot("wcfg")

        # Folgas: sábado e domingo + folga pontual
        r.menu("folgas")
        pg.check('.wk[value="0"]')
        pg.check('.wk[value="6"]')
        r.click("#wk_go")
        pg.fill("#o_s", "2026-11-13")
        pg.fill("#o_e", "2026-11-13")
        pg.fill("#o_n", "Consulta")
        r.click("#o_go")
        r.wait(1000)
        r.shot("folgas")

        # Perfil: jornada
        r.menu("perfil")
        pg.fill("#p_n", "Ana Souza")
        r.click("#p_go")
        r.shot("perfil")

        # Tutorial
        r.menu("tutoriais")
        r.shot("tutoriais")
        r.click('[data-tut="Impressora||Limpeza"]')
        pg.fill("#tu_t", "Desligue a impressora.")
        r.click("#tu_add")
        pg.fill("#tu_t", "Limpe o cabeçote.")
        r.click("#tu_add")
        first = pg.get_attribute("[data-tmv]", "data-tmv").split("|")[0]
        r.click(f'[data-tmv="{first}|1"]')
        r.shot("tutorial-modal", "#mdb")
        r.click("#dn_no")

        # Tema escuro
        r.menu("perfil")
        r.click('[data-th="dark"]')
        assert pg.evaluate("document.documentElement.dataset.theme") == "dark"
        r.click('[data-th="light"]')
        r.logout()

        # ---------- Solicitante Bruno (convite) ----------
        pg.goto(sol_link)
        r.signup("Bruno", "bruno@teste.com")
        assert r.tabs() == ["Agenda", "Tarefas", "Equipe", "Aparelhos"], r.tabs()
        r.shot("bruno-agenda")
        r.tab("equipe")
        r.shot("equipe")
        r.tab("aparelhos")
        r.shot("aparelhos")
        pg.select_option("#af_s", "Operacional")
        r.shot("aparelhos-filtro")
        pg.select_option("#af_s", "")
        r.click(f'[data-rodev="{dev_id}"]')
        r.shot("aparelho-ro", "#mdb")
        # Solicitante registra no log do aparelho (vai com o nome dele, para todos verem).
        status_before = pg.evaluate(f"JSON.parse(localStorage.getItem('tm_db_v1'))['devices/{dev_id}'].status")
        r.click(f'[data-rlg="{dev_id}"]')
        assert "Escreva o que aconteceu" in toast(r)
        pg.fill("#rl_t", "Luz de erro piscando")
        r.click(f'[data-rlg="{dev_id}"]')
        assert "Anotação de Bruno: Luz de erro piscando" in pg.inner_text("#mdb .history.log")
        stored = pg.evaluate(f"JSON.parse(localStorage.getItem('tm_db_v1'))['devices/{dev_id}'].log.map(l => l.x)")
        assert stored[-1] == "Anotação de Bruno: Luz de erro piscando", stored
        assert pg.evaluate(f"JSON.parse(localStorage.getItem('tm_db_v1'))['devices/{dev_id}'].status") == status_before
        r.click("#dn_no")

        # Tarefa simples (validação + envio)
        r.click("#nfab")
        r.click("#f_go")
        assert "Escolha o cargo" in pg.inner_text("#f_m")
        pg.fill("#f_t", "Instalar Office")
        pg.fill("#f_d", "Notebook do financeiro")
        pick_emp(pg, ana_id)
        pg.click('[data-fp="alta"]')
        r.click("#f_go")
        # Tarefa de manutenção (aparelho + problema pré-definido)
        r.click("#nfab")
        pick_dev(pg, dev_id)
        r.wait()
        r.shot("nova-com-aparelho", "#mdb")
        r.click('[data-pk="Limpeza"]')
        pick_emp(pg, ana_id)
        r.click("#f_go")
        # O aparelho vinculado fica inoperante até o funcionário iniciar (visível na aba Aparelhos).
        assert device_status(r, dev_id) == "Inoperante"
        r.tab("aparelhos")
        assert "status: inoperante" in pg.inner_text(f'.device-card[data-did="{dev_id}"]')
        # Terceira tarefa, que será cancelada pelo solicitante
        r.click("#nfab")
        pg.fill("#f_t", "Trocar mouse")
        pg.fill("#f_d", "Mouse quebrado")
        pick_emp(pg, ana_id)
        pg.click('[data-fp="baixa"]')
        r.click("#f_go")
        r.tab("tarefas")
        r.shot("bruno-tarefas")
        cancel_id = pg.eval_on_selector_all(
            "[data-tid]", "e => e.find(x => x.textContent.includes('Trocar mouse')).dataset.tid")
        r.click(f'[data-a="cancelar"][data-i="{cancel_id}"]')
        r.shot("bruno-tarefas-pos-cancel")
        r.logout()

        # ---------- Ana agenda e executa ----------
        r.login("ana@teste.com")
        r.shot("ana-agenda-pendentes")
        ids = pg.eval_on_selector_all(".strip [data-tid]", "e => e.map(x => [x.dataset.tid, x.textContent])")
        office = next(i for i, t in ids if "Office" in t)
        limpeza = next(i for i, t in ids if "Limpeza" in t)
        r.click(f'[data-a="aceitar"][data-i="{office}"]')  # sem duração -> aviso
        assert "dura" in pg.inner_text("#toast")
        pg.select_option(f'.dsel[data-i="{office}"]', "30")
        r.wait()
        r.click(f'[data-a="aceitar"][data-i="{office}"]')
        pg.select_option(f'.dsel[data-i="{limpeza}"]', "60")
        r.wait()
        # agendamento por toque: seleciona o cartão e toca num horário livre
        r.click(f'.strip [data-tid="{limpeza}"] b')
        r.click(f'.slot[data-t="{ms(10)}"]')
        r.shot("ana-agenda-agendada")
        r.click(f'[data-d="15"][data-i="{office}"]')
        r.click(f'[data-d="-15"][data-i="{office}"]')
        r.click('[data-prop="1"]')
        r.shot("proposta")
        r.click('[data-no="1"]')
        # executa Office
        r.click(f'[data-a="iniciar"][data-i="{office}"]')
        r.click(f'[data-a="pausar"][data-i="{office}"]')
        r.click(f'[data-a="retomar"][data-i="{office}"]')
        r.click(f'[data-a="iniciar"][data-i="{limpeza}"]')  # bloqueado: já há uma em andamento
        assert "andamento" in pg.inner_text("#toast")
        r.click(f'[data-a="concluir"][data-i="{office}"]')
        pg.fill("#dn_t", "Instalado e ativado.")
        r.click("#dn_ok")
        assert device_status(r, dev_id) == "Inoperante"  # agendada, ainda não iniciada
        # executa Limpeza antes do horário (puxa para agora)
        r.click(f'[data-a="iniciar"][data-i="{limpeza}"]')
        assert device_status(r, dev_id) == "Em manutenção"
        r.click(f'[data-a="pausar"][data-i="{limpeza}"]')
        assert device_status(r, dev_id) == "Em manutenção"  # pausada continua em manutenção
        r.click(f'[data-a="retomar"][data-i="{limpeza}"]')
        r.click(f'[data-h="{limpeza}"]')
        r.shot("ana-agenda-andamento")
        r.click(f'[data-a="concluir"][data-i="{limpeza}"]')
        pg.fill("#dn_t", "Cabeçote limpo.")
        r.click("#dn_ok")
        r.tab("tarefas")
        r.click('[data-tf="hist"]')
        r.shot("ana-historico")
        r.click(f'[data-open="{limpeza}"]')
        r.shot("info-modal", "#mdb")
        r.click("#dn_no")
        r.tab("workstation")
        r.click(f'[data-dev="{dev_id}"]')
        r.shot("dev-log-final", "#mdb")
        log = pg.inner_text("#mdb")
        assert "Fora de uso → Inoperante (tarefa “Manutenção: Limpeza” aberta por Bruno)" in log, log
        assert "Inoperante → Em manutenção (tarefa “Manutenção: Limpeza” iniciada por Ana Souza)" in log, log
        assert "Em manutenção → Operacional (manutenção concluída)" in log, log
        assert device_status(r, dev_id) == "Operacional"
        # Log resumido (5 últimos) e "+log" com o histórico completo.
        preview = [l for l in pg.inner_text("#mdb .history.log").split("\n") if l.strip()]
        assert len(preview) == 5 and preview[0].endswith("Operacional (manutenção concluída)"), preview
        assert "(5 de 8)" in pg.inner_text("#mdb .log-head")  # inclui a anotação do solicitante
        r.click(f'[data-fulllog="{dev_id}"]')
        assert pg.locator("#mdb .log-row").count() == 8
        assert "Anotação de Bruno: Luz de erro piscando" in pg.inner_text("#mdb")  # visível para a funcionária
        assert pg.inner_text("#mdb .log-row >> nth=-1").count("Cadastro") == 1  # mais antigo por último
        r.shot("log-completo", "#mdb")
        r.click(f'#mdb [data-dev="{dev_id}"]')  # voltar ao aparelho
        assert pg.locator("#mdb .dv_st").count() == 1
        r.click("#dn_no")
        # notificações
        r.click("#bell")
        r.shot("ana-notifs", "#pnb")
        r.click("#nclr")
        r.click("#pnx")
        r.shot("ana-topo", "#top")
        # trocar de conta pelo menu
        r.click("#mnb")
        r.click('[data-sw="1"]')
        r.shot("menu-trocar", "#mn_b")
        r.click("#mnx")
        r.logout()

        # ---------- Bruno vê o resultado ----------
        r.login("bruno@teste.com")
        r.click("#bell")
        r.shot("bruno-notifs", "#pnb")
        r.click("#pnx")
        r.tab("tarefas")
        r.click('[data-tf="hist"]')
        r.shot("bruno-historico")

        data = r.db()
        assert len(data["tasks"]) == 3, data["tasks"]
        statuses = sorted(json.loads(t)["status"] for t in data["tasks"])
        assert statuses == ["cancelada", "concluida", "concluida"], statuses
        dev = json.loads(data["devices"][0])
        assert any("Cabeçote limpo" in l["x"] for l in dev["log"]), dev["log"]
        assert len(data["tutorials"]) == 2
        assert not r.errors, r.errors
        if dump:
            pathlib.Path(dump).write_text(json.dumps({"shots": r.shots, "db": data}, ensure_ascii=False, indent=1))

        extra_flows(r)
        assert not r.errors, r.errors
        n = priority_flow(b, shots_dir)
        n += company_flow(b, shots_dir)
        n += open_task_flow(b, shots_dir)
        n += deletion_flow(b, shots_dir)
        n += recurrence_flow(b, shots_dir)
        n += email_confirmation_flow(b, shots_dir)
        n += holiday_flow(b, shots_dir)
        n += absent_flow(b, shots_dir)
        n += after_hours_flow(b, shots_dir)
        n += mobile_strip_flow(b, shots_dir)
        n += pause_flow(b, shots_dir)
        n += device_edit_flow(b, shots_dir)
        n += device_retire_flow(b, shots_dir)
        n += all_roles_flow(b, shots_dir)
        n += task_models_flow(b, shots_dir)
        n += print_cargo_flow(b, shots_dir)
        n += agenda_visibility_flow(b, shots_dir)
        n += break_flow(b, shots_dir)
        n += partial_absence_flow(b, shots_dir)
        n += overtime_flow(b, shots_dir)
        n += end_of_day_pause_flow(b, shots_dir)
        print(f"OK: {len(r.shots) + n} telas verificadas, sem erros de JavaScript.")
        b.close()


# PNG 1×1 válido, usado como ícone de categoria.
PNG_1PX = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")


def priority_flow(browser, shots_dir):
    """Aceite respeita a urgência: a mais urgente entra na frente das menos urgentes já agendadas."""
    ctx = browser.new_context(viewport={"width": 420, "height": 900}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    pg.clock.set_fixed_time(NOW)
    r = Run(pg, shots_dir / "prioridade" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    r.signup("Gestor", "gestor@teste.com")
    r.create_company("Oficina Prioridade")
    func_link, sol_link = r.invite("func"), r.invite("sol")
    r.logout()
    pg.goto(func_link)
    r.signup("Carla", "carla@teste.com")
    carla_id = pg.evaluate("state.uid")
    r.logout()
    pg.goto(sol_link)
    r.signup("Davi", "davi@teste.com")
    for title, prio in [("Em curso", "neutra"), ("Baixa 1", "baixa"), ("Neutra 1", "neutra"), ("Urgente", "alta")]:
        r.click("#nfab")
        pg.fill("#f_t", title)
        pg.fill("#f_d", "Teste de prioridade")
        pick_emp(pg, carla_id)
        pg.click(f'[data-fp="{prio}"]')
        r.click("#f_go")
    r.logout()
    r.login("carla@teste.com")

    def task(title):
        db = json.loads(pg.evaluate("localStorage.getItem('tm_db_v1')"))
        return next(v for k, v in db.items() if k.startswith("tasks/") and v["title"] == title)

    def accept(title, minutes):
        tid = task(title)["id"]
        assert pg.inner_text(f'.strip [data-a="aceitar"][data-i="{tid}"]') == "Aceitar"
        pg.select_option(f'.dsel[data-i="{tid}"]', str(minutes))
        r.wait()
        r.click(f'.strip [data-a="aceitar"][data-i="{tid}"]')
        return tid

    starts = lambda *ts: [task(t)["start"] for t in ts]
    running = accept("Em curso", 30)
    r.click(f'[data-a="iniciar"][data-i="{running}"]')
    assert task("Em curso")["status"] == "andamento"
    accept("Baixa 1", 30)
    assert starts("Baixa 1") == [ms(9, 30)]
    accept("Neutra 1", 60)                     # neutra passa na frente da baixa
    assert starts("Neutra 1", "Baixa 1") == [ms(9, 30), ms(10, 30)], starts("Neutra 1", "Baixa 1")
    accept("Urgente", 30)                      # alta passa na frente de todas, sem mexer na em andamento
    assert starts("Em curso", "Urgente", "Neutra 1", "Baixa 1") == [ms(9), ms(9, 30), ms(10), ms(11)], \
        starts("Em curso", "Urgente", "Neutra 1", "Baixa 1")
    assert any("Reorganizada por prioridade" in h["x"] for h in task("Baixa 1")["hist"])
    r.shot("agenda-por-prioridade")
    # Cartão em andamento: borda da prioridade e previsão de término que acompanha o +15 min.
    assert pg.locator(".card.running").count() >= 1
    assert pg.locator(".card.running").first.get_attribute("data-tid") == running
    header = lambda: pg.inner_text(f'.card.running[data-tid="{running}"] .task-time')
    assert "09:30" in header(), header()
    r.click(f'[data-d="15"][data-i="{running}"]')
    assert "09:45" in header() and "45 min" in header(), header()
    # A urgente que colidiu volta logo depois, ainda na frente das menos urgentes.
    assert starts("Urgente", "Neutra 1", "Baixa 1") == [ms(9, 45), ms(10, 15), ms(11, 15)], \
        starts("Urgente", "Neutra 1", "Baixa 1")
    assert pg.locator('.strip .task-time:has-text("Horário a definir")').count() == 0  # nada pendente
    # Painel detalhado da tarefa em andamento (no celular, no topo; no computador, fixo à direita).
    detail = f'.agenda-side .running-detail[data-tid="{running}"]'
    assert pg.locator(detail).count() == 1
    text = pg.inner_text(detail)
    for part in ("Em execução há", "Faltam 45 min", "Solicitante", "Davi", "Duração prevista", "Histórico"):
        assert part in text, (part, text)
    pg.set_viewport_size({"width": 1280, "height": 900})
    r.wait()
    main_box = pg.locator(".agenda-main").bounding_box()
    side_box = pg.locator(".agenda-side").bounding_box()
    assert side_box["x"] > main_box["x"] + main_box["width"] - 1, (main_box, side_box)  # lado a lado
    pg.mouse.wheel(0, 900)
    r.wait(200)
    assert pg.locator(".agenda-side").bounding_box()["y"] >= 90  # continua fixo ao rolar
    r.shot("desktop-em-andamento", full_page=False)
    # Clicar no cartão fixo leva até a tarefa na agenda e a destaca.
    pg.evaluate("window.scrollTo(0, document.body.scrollHeight)")
    r.wait(200)
    target = f'.agenda-main [data-tid="{running}"]'
    assert pg.evaluate(f"document.querySelector('{target}').getBoundingClientRect().top") < 0  # fora da tela
    pg.click(".agenda-side .running-detail .detail-title")
    r.wait(900)
    top = pg.evaluate(f"document.querySelector('{target}').getBoundingClientRect().top")
    assert 90 <= top <= 900, top
    assert "flash" in pg.get_attribute(target, "class")
    pg.set_viewport_size({"width": 420, "height": 900})
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def company_flow(browser, shots_dir):
    """Empresa: pedido de entrada e aprovação, funções x categorias, papéis, remoção e isolamento."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    pg.clock.set_fixed_time(NOW)
    r = Run(pg, shots_dir / "empresa" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    profile = lambda email: next(v for k, v in json.loads(pg.evaluate("localStorage.getItem('tm_db_v1')")).items()
                                 if k.startswith("profiles/") and v.get("email") == email)

    # Administrador cria a empresa e cadastra os aparelhos na etapa "Aparelhos da empresa".
    r.signup("Gil", "gil@teste.com")
    pg.fill("#ob_cn", "Alfa")
    r.click("#ob_create")
    assert "CEP" in toast(r), toast(r)  # endereço obrigatório
    r.fill_address()
    r.click("#ob_create")
    pg.wait_for_selector("#cs_done")
    assert pg.locator("nav button").count() == 0          # abas só depois da configuração
    r.click("#cs_done")
    assert "Cadastre ao menos um aparelho" in toast(r), toast(r)
    for area, name, ip in [("Impressora", "Impressora Alfa", "10.0.0.1"), ("Computador", "PC Alfa", "10.0.0.2"),
                           ("Computador", "Sobra", "10.0.0.3")]:
        pg.select_option("#dv_a", area)
        pg.fill("#dv_n", name)
        pg.fill("#dv_i", ip)
        pg.fill("#dv_m", fake_mac(area))
        r.click("#dv_add")
        assert pg.input_value("#dv_n") == ""                 # formulário volta limpo
    pg.fill("#dv_n", "IP ruim")
    pg.fill("#dv_i", "999.1.1.1")
    r.click("#dv_add")
    assert "IP v" in toast(r)
    sobra = pg.evaluate("Object.values(state.devices).find(d => d.name === 'Sobra').id")
    r.click(f'[data-csdel="{sobra}"]')
    assert pg.locator(".setup-list .list-row").count() == 2
    r.shot("empresa-aparelhos")
    r.click("#cs_done")
    pg.wait_for_selector("nav button")
    assert pg.evaluate("ui.tab") == "workstation" and pg.locator(".device-card").count() == 2
    alfa = pg.evaluate("state.company.id")
    r.tab("empresa")
    pg.fill("#adm_cg_n", "Desenvolvedor")
    r.click("#adm_cg_add")
    pg.check('.cg-cat[data-cargo="desenvolvedor"][data-cgcat="Computador"]')
    r.wait(200)
    cargos = pg.evaluate("state.company.cargos")
    assert cargos["desenvolvedor"]["cats"] == ["Computador"], cargos
    r.logout()

    # Hugo pede para entrar como solicitante e fica aguardando.
    r.signup("Hugo", "hugo@teste.com")
    pg.select_option("#ob_company", alfa)
    r.click("#ob_join")
    pg.wait_for_selector("#ob_cancel")
    assert pg.locator("nav button").count() == 0 and "Alfa" in pg.inner_text("#app")
    assert pg.evaluate("Object.keys(state.devices).length") == 0  # pendente não vê nada da empresa
    r.shot("aguardando-aprovacao")
    r.logout()

    # O administrador vê o pedido (com contador) e aceita como funcionário/Desenvolvedor.
    r.login("gil@teste.com")
    assert "1" in pg.inner_text('nav [data-tab="empresa"]')
    r.tab("empresa")
    hugo = pg.get_attribute("[data-accept]", "data-accept")
    r.click(f'[data-accept="{hugo}"]')
    assert "Escolha o cargo" in toast(r)  # cargo é obrigatório
    pg.select_option(f'.jr-cargo[data-id="{hugo}"]', "desenvolvedor")
    r.click(f'[data-accept="{hugo}"]')
    r.shot("membro-aceito")
    h = profile("hugo@teste.com")
    assert (h["status"], h["role"], h["ws"]["cargo"]) == ("active", "func", "desenvolvedor"), h
    r.logout()

    # Hugo (Desenvolvedor) só enxerga os computadores.
    r.login("hugo@teste.com")
    assert r.tabs() == ["Agenda", "Tarefas", "Equipe", "Área de Trabalho"], r.tabs()
    r.tab("workstation")
    names = pg.eval_on_selector_all(".device-card .device-name", "e => e.map(x => x.textContent)")
    assert names == ["PC Alfa"], names
    r.logout()

    # O administrador muda o cargo de Hugo para Manutenção e depois o remove da empresa.
    r.login("gil@teste.com")
    r.tab("empresa")
    pg.select_option(f'.m-cargo[data-id="{hugo}"]', "ti")
    r.wait(200)
    assert profile("hugo@teste.com")["ws"]["cargo"] == "ti"
    r.click(f'[data-mremove="{hugo}"]')
    assert profile("hugo@teste.com")["company"] is None
    r.logout()

    # Nome de usuário: repetido é recusado (sem diferença de maiúsculas); login pelo nome funciona.
    pg.wait_for_selector("#a_go")
    if not pg.query_selector("#a_n"):
        r.click("#a_mode")
    pg.fill("#a_n", "Outro Gil")
    pg.fill("#a_u", "GIL")
    pg.fill("#a_e", "outro.gil@teste.com")
    pg.fill("#a_p", "123456")
    r.click("#a_go")
    assert pg.inner_text("#a_m") == "Este nome de usuário já está em uso.", pg.inner_text("#a_m")
    pg.fill("#a_u", "gil@x")
    r.click("#a_go")
    assert "Nome de usuário:" in pg.inner_text("#a_m"), pg.inner_text("#a_m")
    r.click("#a_mode")
    pg.fill("#a_e", "gil")
    pg.fill("#a_p", "errada")
    r.click("#a_go")
    r.wait(300)
    assert "incorretos" in pg.inner_text("#a_m"), pg.inner_text("#a_m")
    r.login("gil")  # entra pelo nome de usuário
    assert pg.evaluate("state.me.email") == "gil@teste.com"
    # Troca do nome de usuário nas configurações: repetido é recusado, livre é salvo.
    r.menu("perfil")
    pg.fill("#p_u", "hugo")
    r.click("#p_go")
    r.wait(200)
    assert toast(r) == "Este nome de usuário já está em uso.", toast(r)
    pg.fill("#p_u", "Gil.Admin")
    r.click("#p_go")
    r.wait(200)
    assert profile("gil@teste.com")["username"] == "gil.admin"
    r.logout()
    r.login("gil.admin")
    r.logout()

    # Outra empresa não enxerga nada da Alfa.
    r.signup("Isa", "isa@teste.com")
    r.create_company("Beta")
    seen = pg.evaluate("({ dev: Object.keys(state.devices).length, people: Object.keys(state.profiles).length })")
    assert seen == {"dev": 0, "people": 1}, seen
    r.tab("equipe")
    assert "Gil" not in pg.inner_text("#app")
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def open_task_flow(browser, shots_dir):
    """Tarefa sem responsável: aparece para quem atende a categoria (e o admin); o primeiro que aceitar fica."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    pg.clock.set_fixed_time(NOW)
    r = Run(pg, shots_dir / "aberta" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    task = lambda title: next(v for k, v in json.loads(pg.evaluate("localStorage.getItem('tm_db_v1')")).items()
                              if k.startswith("tasks/") and v["title"] == title)

    # Admin cria a empresa, uma impressora, a função Desenvolvedor (só Computador) e os convites.
    r.signup("Lia", "lia@teste.com")
    r.create_company("Oficina Aberta")
    r.tab("workstation")
    r.click('[data-wst="new"]')
    pg.select_option("#dv_a", "Impressora")
    pg.fill("#dv_n", "Impressora Sala 2")
    pg.fill("#dv_i", "10.0.0.20")
    pg.fill("#dv_m", fake_mac("Impressora"))
    r.click("#dv_add")
    dev = pg.get_attribute(".device-card", "data-did")
    r.tab("empresa")
    pg.fill("#adm_cg_n", "Desenvolvedor")
    r.click("#adm_cg_add")
    pg.check('.cg-cat[data-cargo="desenvolvedor"][data-cgcat="Computador"]')
    r.wait(200)
    links = {c: r.invite(c) for c in ("ti", "desenvolvedor")}
    sol_link = r.invite("sol")
    r.logout()
    for name, email, cargo in [("Téo TI", "teo@teste.com", "ti"), ("Dani Dev", "dani@teste.com", "desenvolvedor")]:
        pg.goto(links[cargo])
        r.signup(name, email)
        assert pg.evaluate("state.me.ws.cargo") == cargo  # o convite já traz o cargo
        r.logout()

    # Solicitante abre manutenção na impressora sem escolher ninguém → tarefa aberta (categoria Impressora).
    pg.goto(sol_link)
    r.signup("Sol", "sol@teste.com")
    r.click("#nfab")
    pick_dev(pg, dev)
    r.wait()
    assert pg.locator(".f_e:checked").count() == 0
    r.click('[data-pk="Limpeza"]')
    r.click("#f_go")
    t = task("Manutenção: Limpeza")
    assert t["pool"] is True and t["emp"] is None and t["cat"] == "Impressora", t
    # E uma tarefa escrita na hora, para o cargo Desenvolvedor, também aberta.
    r.click("#nfab")
    pg.fill("#f_t", "Organizar cabos")
    pg.fill("#f_d", "Sala de reunião")
    pick_cargo(pg, "desenvolvedor")
    r.wait()
    r.click("#f_go")
    assert task("Organizar cabos")["cat"] is None and task("Organizar cabos")["cargo"] == "desenvolvedor"
    r.tab("tarefas")
    assert "aberta para a equipe" in pg.inner_text("#app")
    r.logout()

    # Dev não recebe a da impressora, mas recebe a geral; não consegue assumir a da impressora nem forçando.
    r.login("dani")
    titles = pg.eval_on_selector_all(".strip .open-task > .row.between b", "e => e.map(x => x.textContent)")
    assert titles == ["Organizar cabos"], titles
    forced = pg.evaluate(f"""async () => {{ try {{ await state.db.call('claim_task', {{ task_id: '{t["id"]}' }}); return 'ok'; }}
                                          catch (e) {{ return e.message; }} }}""")
    assert forced == "Esta tarefa é de outro cargo.", forced  # tarefa com aparelho vai para o cargo escolhido (Manutenção)
    r.logout()

    # Admin vê as duas.
    r.login("lia")
    titles = sorted(pg.eval_on_selector_all(".strip .open-task > .row.between b", "e => e.map(x => x.textContent)"))
    assert titles == ["Manutenção: Limpeza", "Organizar cabos"], titles
    r.logout()

    # TI (Manutenção) só vê a da impressora: a de Desenvolvedor é de outro cargo (nem forçando).
    r.login("teo")
    teo = pg.evaluate("state.uid")
    titles = pg.eval_on_selector_all(".strip .open-task > .row.between b", "e => e.map(x => x.textContent)")
    assert titles == ["Manutenção: Limpeza"], titles
    cabos = task("Organizar cabos")["id"]
    forced = pg.evaluate(f"""async () => {{ try {{ await state.db.call('claim_task', {{ task_id: '{cabos}' }}); return 'ok'; }}
                                          catch (e) {{ return e.message; }} }}""")
    assert forced == "Esta tarefa é de outro cargo.", forced
    tid = t["id"]
    r.click(f'[data-claim="{tid}"]')
    assert toast(r) == "Defina a duração antes.", toast(r)
    pg.select_option(f'.psel[data-i="{tid}"]', "30")
    r.click(f'[data-claim="{tid}"]')
    r.wait(300)
    t = task("Manutenção: Limpeza")
    assert t["emp"] == teo and t["dur"] == 30 and t["status"] == "agendada", t
    assert any("Assumida por Téo TI" in h["x"] for h in t["hist"]), t["hist"]
    assert pg.locator(f'.open-task[data-tid="{tid}"]').count() == 0
    r.shot("aberta-assumida")
    r.logout()

    # Depois de assumida, ninguém mais pega (nem o admin).
    r.login("lia")
    assert pg.locator(f'.open-task[data-tid="{tid}"]').count() == 0
    forced = pg.evaluate(f"""async () => {{ try {{ await state.db.call('claim_task', {{ task_id: '{tid}' }}); return 'ok'; }}
                                          catch (e) {{ return e.message; }} }}""")
    assert forced == "Outro funcionário já pegou esta tarefa.", forced
    # Admin: sem "Configurações de trabalho" no menu (faz tudo na aba Empresa); exclui aparelho pela janela dele.
    r.click("#mnb")
    assert pg.locator('#mn_b [data-go="wcfg"]').count() == 0
    r.click("#mnx")
    r.tab("workstation")
    r.click(f'[data-dev="{dev}"]')
    r.click(f'[data-devdel="{dev}"]')
    r.click("#dx_ok")  # confirmação na janela do sistema
    assert pg.locator(f'.device-card[data-did="{dev}"]').count() == 0
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def deletion_flow(browser, shots_dir):
    """Excluir conta (com confirmação e senha) e excluir empresa (só o admin, apaga tudo dela)."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    pg.clock.set_fixed_time(NOW)
    r = Run(pg, shots_dir / "exclusao" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    db = lambda: json.loads(pg.evaluate("localStorage.getItem('tm_db_v1')"))
    rows = lambda col: [v for k, v in db().items() if k.startswith(col + "/")]

    r.signup("Zé", "ze@teste.com")
    r.create_company("Zeta")
    r.tab("workstation")
    r.click('[data-wst="new"]')
    pg.select_option("#dv_a", "Computador")
    pg.fill("#dv_n", "PC Zeta")
    pg.fill("#dv_i", "10.0.0.30")
    r.click("#dv_add")
    func_link, sol_link = r.invite("func"), r.invite("sol")
    r.logout()
    pg.goto(func_link)
    r.signup("Rui", "rui@teste.com")
    rui = pg.evaluate("state.uid")
    r.logout()
    pg.goto(sol_link)
    r.signup("Mia", "mia@teste.com")
    r.click("#nfab")
    pg.fill("#f_t", "Trocar teclado")
    pg.fill("#f_d", "Tecla quebrada")
    pick_emp(pg, rui)
    r.click("#f_go")
    r.logout()

    # Rui exclui a conta: confirmação e senha são exigidas.
    r.login("rui")
    r.menu("perfil")
    r.click("#xa_open")
    pg.fill("#xa_p", "123456")
    pg.fill("#xa_t", "sim")
    r.click("#xa_ok")
    assert toast(r) == "Digite EXCLUIR para confirmar.", toast(r)
    pg.fill("#xa_p", "errada")
    pg.fill("#xa_t", "excluir")
    r.click("#xa_ok")
    r.wait(300)
    assert toast(r) == "Senha atual incorreta.", toast(r)
    pg.fill("#xa_p", "123456")
    r.click("#xa_ok")
    pg.wait_for_selector("#a_go")
    assert not any(p.get("email") == "rui@teste.com" for p in rows("profiles"))
    t = next(t for t in rows("tasks") if t["title"] == "Trocar teclado")
    assert t["emp"] is None and t["pool"] is True and t["status"] == "aguardando", t  # volta para a equipe
    pg.fill("#a_e", "rui")
    pg.fill("#a_p", "123456")
    r.click("#a_go")
    r.wait(300)
    assert "incorretos" in pg.inner_text("#a_m")  # a conta não existe mais

    # O admin não exclui a conta enquanto tiver empresa; exclui a empresa (nome tem de conferir).
    r.login("ze")
    r.menu("perfil")
    assert pg.locator("#xa_open").count() == 0 and "exclua a empresa antes" in pg.inner_text("#acc-excluir")
    r.tab("empresa")
    r.click("#xc_open")
    pg.fill("#xc_t", "Zet")
    pg.fill("#xc_p", "123456")
    r.click("#xc_ok")
    assert toast(r) == "O nome digitado não confere.", toast(r)
    pg.fill("#xc_t", "Zeta")
    r.click("#xc_ok")
    pg.wait_for_selector("#ob_cn")  # admin volta para a tela de entrada
    assert rows("companies") == [] and rows("tasks") == [] and rows("devices") == [] and rows("invites") == []
    mia = next(p for p in rows("profiles") if p.get("email") == "mia@teste.com")
    assert mia["company"] is None and mia["status"] is None, mia
    # Sem empresa, agora o admin pode excluir a própria conta.
    r.menu("perfil")
    r.click("#xa_open")
    pg.fill("#xa_p", "123456")
    pg.fill("#xa_t", "EXCLUIR")
    r.click("#xa_ok")
    pg.wait_for_selector("#a_go")
    assert not any(p.get("email") == "ze@teste.com" for p in rows("profiles"))
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def recurrence_flow(browser, shots_dir):
    """Manutenção periódica: prioridade alta, não deixa o aparelho inoperante e se repete ao concluir."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    pg.clock.set_fixed_time(NOW)
    r = Run(pg, shots_dir / "periodica" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    tasks = lambda: [v for k, v in json.loads(pg.evaluate("localStorage.getItem('tm_db_v1')")).items() if k.startswith("tasks/")]

    r.signup("Rui", "rui@teste.com")
    r.create_company("Gráfica Periódica", [("Impressora", "Impressora Balcão", "10.0.0.5")])
    me = pg.evaluate("state.uid")
    dev = pg.evaluate("Object.keys(state.devices)[0]")

    def create(n, unit, problem):
        # O aviso periódico vem do problema (Configurar tarefas → Problemas); a Nova tarefa não oferece "periódica".
        idx = pg.evaluate(f"problemsOf('Impressora').indexOf('{problem}')")
        pg.evaluate(f"saveProblem('Impressora', {idx}, '{problem}', {{ n: {n}, u: '{unit}' }})")
        r.wait()
        r.click("#nfab")
        assert pg.locator("#f_rc").count() == 0
        pick_dev(pg, dev)
        r.wait()
        pick_emp(pg, me)
        r.click(f'[data-pk="{problem}"]')
        assert "Manutenção periódica" in pg.inner_text("#mdb") and pg.is_checked(f'.f_e[value="{me}"]')  # continua marcado
        assert pg.input_value("#f_p") == "alta" and pg.locator('[data-fp="baixa"][disabled]').count() == 1
        r.click("#f_go")
        return next(t for t in tasks() if t.get("preset") == problem and t["status"] == "aguardando")

    def run_and_finish(t, summary):
        r.tab("tarefas")
        pg.select_option(f'.dsel[data-i="{t["id"]}"]', "30")
        r.wait(200)
        r.click(f'[data-a="aceitar"][data-i="{t["id"]}"]')
        r.tab("agenda")
        r.click(f'[data-a="iniciar"][data-i="{t["id"]}"]')
        assert device_status(r, dev) == "Em manutenção"
        r.click(f'[data-a="concluir"][data-i="{t["id"]}"]')
        pg.fill("#dn_t", summary)
        r.click("#dn_ok")
        r.wait(300)

    # A cada 3 meses: criada com prioridade alta e o aparelho continua Operacional até iniciar.
    t = create(3, "m", "Limpeza")
    assert t["prio"] == "alta" and t["rec"] == {"n": 3, "u": "m"}, t
    assert device_status(r, dev) == "Operacional"
    run_and_finish(t, "Limpeza feita")
    assert device_status(r, dev) == "Operacional"
    nxt = next(x for x in tasks() if x.get("series") == t["id"])
    due = int(datetime(2027, 2, 11, tzinfo=TZ).timestamp() * 1000)
    assert nxt["status"] == "programada" and nxt["want"] == due, nxt
    assert nxt["prio"] == "alta" and nxt["dur"] == 30 and nxt["emp"] == me and nxt["dev"] == dev, nxt
    log = pg.evaluate(f"JSON.parse(localStorage.getItem('tm_db_v1'))['devices/{dev}'].log.map(l => l.x)")
    assert any("próxima em 11/02/2027" in x for x in log), log
    r.tab("tarefas")
    txt = r.shot("periodica-programada")
    assert "próxima manutenção" in txt.lower() and "11/02/2027" in txt and "a cada 3 meses" in txt, txt

    # A cada 1 dia: a próxima cai nesta semana, então já entra na agenda (amanhã).
    t2 = create(1, "d", "Esvaziar Impressora")
    run_and_finish(t2, "Esvaziada")
    nxt2 = next(x for x in tasks() if x.get("series") == t2["id"])
    assert nxt2["status"] == "agendada" and ms(0, 0, 12) <= nxt2["start"] < ms(0, 0, 13), nxt2
    assert device_status(r, dev) == "Operacional"

    # Problema pré-definido editável: renomear e deixar o aviso periódico já marcado na Nova tarefa.
    r.tab("empresa")
    r.click('[data-cat="Impressora"]')
    idx = pg.evaluate("problemsOf('Impressora').indexOf('Esvaziar Impressora')")
    r.click(f'[data-pedit="{idx}"]')
    pg.fill("#pb_en", "Esvaziamento da impressora")
    pg.check("#pb_rc")
    pg.fill("#pb_rn", "2")
    pg.select_option("#pb_ru", "m")
    r.click("#pb_save")
    assert "Aviso periódico: a cada 2 meses" in pg.inner_text("#tc-problemas"), pg.inner_text("#tc-problemas")
    assert "Esvaziamento da impressora" in pg.inner_text("#tc-periodicas")  # também em "Avisos dos problemas"
    assert pg.evaluate("problemsOf('Impressora')[%d]" % idx) == "Esvaziamento da impressora"
    r.click("#nfab")
    pick_dev(pg, dev)
    r.wait()
    r.click('[data-pk="Esvaziamento da impressora"]')
    assert "a cada 2 meses" in pg.inner_text("#mdb") and pg.input_value("#f_p") == "alta"
    r.click('[data-pk="Esvaziamento da impressora"]')  # desmarcar o problema desfaz o aviso automático
    assert "Manutenção periódica" not in pg.inner_text("#mdb") and pg.input_value("#f_p") == "neutra"
    r.click("#dn_no")

    # Cancelar a programada encerra a repetição.
    r.tab("tarefas")
    r.click(f'[data-a="cancelar"][data-i="{nxt["id"]}"]')
    assert next(x for x in tasks() if x["id"] == nxt["id"])["status"] == "cancelada"

    # Alerta na Área de Trabalho: aparelho novo, problema periódico (a cada 2 meses) nunca feito e nada marcado.
    card = f'.device-card[data-did="{dev}"]'
    r.tab("workstation")
    assert pg.locator(card + " .device-alert").count() == 0  # cadastrado hoje: ainda longe do fim
    created = ms(9, 0, 11) - 40 * 86400000  # cadastrado há 40 dias → vence em ~21 dias (falta menos de 1 mês)
    pg.evaluate(f"""() => {{ const db = JSON.parse(localStorage.getItem('tm_db_v1'));
                             db['devices/{dev}'].created = {created}; localStorage.setItem('tm_db_v1', JSON.stringify(db)); }}""")
    pg.reload()
    pg.wait_for_selector("nav button")
    r.tab("workstation")
    alert = pg.inner_text(card + " .device-alert")
    assert "Esvaziamento da impressora" in alert and "vence em" in alert, alert
    assert pg.locator(card + " .alert-ping").count() == 1
    r.shot("periodica-alerta")
    # Marcada uma tarefa desse problema, o alerta some.
    r.click("#nfab")
    pick_dev(pg, dev)
    r.wait()
    r.click('[data-pk="Esvaziamento da impressora"]')
    pick_emp(pg, me)
    r.click("#f_go")
    r.tab("workstation")
    assert pg.locator(card + " .device-alert").count() == 0

    # Agenda por dia, semana e mês; ir para uma data em 2 cliques (campo de data → dia).
    r.tab("agenda")
    r.click('[data-av="semana"]')
    assert pg.locator(".week-day").count() == 7
    assert "Esvaziada" not in pg.inner_text(".week-grid")  # títulos, não relatos
    week_txt = pg.inner_text(".week-grid")
    assert "Esvaziar Impressora" in week_txt, week_txt  # a de amanhã (12/11)
    r.shot("agenda-semana")
    r.click('[data-av="mes"]')
    assert pg.locator(".month-day").count() == 30 and "Novembro de 2026" in pg.inner_text(".agenda-label")
    r.click('[data-day="1"]')
    assert "Dezembro de 2026" in pg.inner_text(".agenda-label")
    pg.fill("#ag_d", "2027-02-11")
    r.wait()
    assert "Fevereiro de 2027" in pg.inner_text(".agenda-label")
    pg.set_viewport_size({"width": 1280, "height": 900})
    r.click('[data-agtoday="1"]')
    r.click('[data-av="mes"]')
    r.click('[data-agday="%d"]' % ms(0, 0, 11))
    r.shot("agenda-mes-dia")  # tocar no dia abre a visão Dia
    assert pg.locator('[data-av="dia"].primary').count() == 1
    assert "11/11/2026" in pg.inner_text(".agenda-label")
    r.click('[data-av="mes"]')
    r.shot("agenda-mes-desktop")
    r.click('[data-av="semana"]')
    r.shot("agenda-semana-desktop")
    r.click('[data-av="dia"]')
    pg.fill("#ag_d", "2026-11-20")
    r.wait()
    assert "fora da semana atual" in pg.inner_text("#app") and pg.locator(".slot[data-t]").count() == 0
    r.click('[data-agtoday="1"]')
    assert pg.locator(".slot[data-t]").count() > 0  # hoje: horários livres clicáveis
    pg.set_viewport_size({"width": 420, "height": 1400})
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def holiday_flow(browser, shots_dir):
    """Endereço pelo CEP e feriados da cidade na agenda (oficiais sem expediente; facultativo só aviso)."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    pg.clock.set_fixed_time(NOW)
    r = Run(pg, shots_dir / "feriados" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    r.signup("Bia", "bia@teste.com")
    pg.fill("#ob_cn", "Carioca Ltda")
    pg.fill("#ob_cep", "99999999")
    pg.wait_for_function("document.querySelector('#ob_cepm').textContent.includes('não encontrado')")
    pg.fill("#ob_cep", "20040002")
    pg.wait_for_function("document.querySelector('#ob_cid').value === 'Rio de Janeiro'")
    assert pg.input_value("#ob_rua") == "Rua da Assembleia" and pg.input_value("#ob_bai") == "Centro"
    assert pg.input_value("#ob_uf") == "RJ" and pg.input_value("#ob_num") == ""  # número não é preenchido
    assert pg.input_value("#ob_cep") == "20040-002"
    pg.fill("#ob_num", "10")
    r.shot("empresa-endereco")
    r.click("#ob_create")
    pg.wait_for_selector("#cs_done")
    pg.check("#cs_skip")
    r.click("#cs_done")
    pg.wait_for_function("!!state.company.holidays?.years?.[2027]")
    addr = pg.evaluate("state.company.addr")
    assert addr == {"cep": "20040-002", "rua": "Rua da Assembleia", "num": "10", "comp": "", "bairro": "Centro",
                    "cidade": "Rio de Janeiro", "uf": "RJ", "ibge": "3304557"}, addr
    hol = pg.evaluate("state.company.holidays.years")
    days = {h["d"]: h for h in hol["2026"]}
    assert days["2026-11-12"] == {"d": "2026-11-12", "n": "Feriado de Teste", "t": "M"}, days
    assert days["2026-04-23"]["t"] == "E" and "2026-07-09" not in days and "2026-01-25" not in days  # só RJ/Rio
    assert days["2026-11-13"]["t"] == "F" and "2026-12-14" not in days  # facultativo de outra cidade fica de fora
    # 2027 ainda sem dados: nacionais pela BrasilAPI (Carnaval = facultativo) + previstos do ano anterior.
    d27 = {h["d"]: h for h in hol["2027"]}
    assert d27["2027-01-01"]["t"] == "N" and d27["2027-02-09"]["t"] == "F", d27
    assert d27["2027-05-27"] == {"d": "2027-05-27", "n": "Corpus Christi", "t": "M", "est": 1}, d27  # Páscoa 2027 + 60
    assert d27["2027-11-12"]["est"] == 1

    # Agenda: feriado oficial vira dia sem expediente; o facultativo só avisa.
    assert pg.evaluate("isHolidayOff(%d) && !isHolidayOff(%d)" % (ms(9, 0, 12), ms(9, 0, 13)))
    assert pg.evaluate("findSlot(profileOf(state.uid), [], 30, %d)" % ms(8, 0, 12)) == ms(8, 0, 13)
    assert pg.evaluate("fitsAt({ emp: state.uid, dur: 30, id: 'x' }, %d)" % ms(9, 0, 12)) is False
    r.tab("agenda")
    r.click('[data-av="semana"]')
    week = r.shot("feriado-semana")
    assert "Feriado municipal: Feriado de Teste" in week and "Ponto facultativo: Dia do Ponto Facultativo" in week, week
    r.click('[data-agday="%d"]' % ms(0, 0, 12))
    assert "Dia sem expediente" in pg.inner_text(".agenda-main") and pg.locator(".slot[data-t]").count() == 0
    r.click('[data-day="1"]')
    assert "dia normal de trabalho" in pg.inner_text(".agenda-main")
    pg.set_viewport_size({"width": 1280, "height": 900})
    r.click('[data-av="mes"]')
    r.shot("feriado-mes-desktop")
    pg.set_viewport_size({"width": 420, "height": 1400})

    # Tarefa que estava agendada num dia que virou feriado é reagendada.
    r.click("#nfab")
    pg.fill("#f_t", "Conferir rede")
    pg.fill("#f_d", "Teste")
    pick_emp(pg, pg.evaluate("state.uid"))
    r.click("#f_go")
    tid = pg.evaluate("allTasks().find(t => t.title === 'Conferir rede').id")
    pg.evaluate(f"(async () => {{ await commitTask('{tid}', {{ dur: 30, status: 'agendada', start: {ms(9, 0, 12)} }}, 'teste'); await requeueHolidayTasks(); }})()")
    r.wait(300)
    t = pg.evaluate(f"state.tasks['{tid}']")
    assert t["status"] == "agendada" and not pg.evaluate(f"isHolidayOff({t['start']})"), t
    assert any("Feriado municipal: Feriado de Teste" in h["x"] for h in t["hist"]), t["hist"]

    # Aba Empresa: endereço editável e próximos feriados.
    r.tab("empresa")
    txt = r.shot("empresa-feriados")
    assert "feriados de rio de janeiro/rj" in txt.lower() and "Feriado de Teste" in txt, txt
    r.fill_address("adm", "01001000", "5")
    r.click("#adm_addr")
    pg.wait_for_function("state.company.holidays.ibge === '3550308'")
    assert pg.evaluate("isHolidayOff(%d)" % ms(9, 0, 12)) is False  # em São Paulo, 12/11 é dia normal
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def absent_flow(browser, shots_dir):
    """"Marcar hoje como ausente": confirmação, folga só de hoje e tarefas de hoje no dia seguinte (pela urgência)."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    pg.clock.set_fixed_time(NOW)
    r = Run(pg, shots_dir / "ausente" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    r.signup("Edu", "edu@teste.com")
    r.create_company("Ausência Ltda")
    me = pg.evaluate("state.uid")

    def new_task(title, prio):
        r.click("#nfab")
        pg.fill("#f_t", title)
        pg.fill("#f_d", "Teste")
        pg.click(f'[data-fp="{prio}"]')
        pick_emp(pg, me)
        r.click("#f_go")
        tid = pg.evaluate(f"allTasks().find(t => t.title === '{title}').id")
        r.tab("tarefas")
        pg.select_option(f'.dsel[data-i="{tid}"]', "60")
        r.wait(200)
        r.click(f'[data-a="aceitar"][data-i="{tid}"]')
        return tid

    low = new_task("Organizar arquivo", "baixa")
    high = new_task("Servidor fora do ar", "alta")
    task = lambda tid: pg.evaluate(f"state.tasks['{tid}']")
    assert all(ms(0, 0, 11) <= task(t)["start"] < ms(0, 0, 12) for t in (low, high))  # as duas hoje

    r.menu("folgas")
    assert "Marcar hoje como ausente" in pg.inner_text("#app") and "2 tarefas agendadas" in pg.inner_text("#app")
    r.click("#ab_open")
    modal = r.shot("ausente-confirmar", "#mdb")
    assert "Marcar hoje como ausente?" in modal and "Servidor fora do ar" in modal and "Organizar arquivo" in modal, modal
    r.click("#dn_no")  # cancelar não muda nada
    assert not pg.evaluate("isAbsentOn(profileOf(state.uid), %d)" % ms(0, 0, 11))
    r.click("#ab_open")
    r.click("#ab_ok")
    r.wait(400)
    assert "2 tarefas reagendadas" in toast(r), toast(r)
    off = pg.evaluate("state.me.off")
    assert off == [{"s": ms(0, 0, 11), "e": ms(0, 0, 12), "note": "Ausente"}], off  # só o dia de hoje
    h, l = task(high), task(low)
    assert h["status"] == l["status"] == "agendada", (h, l)
    assert h["start"] == ms(8, 0, 12) and l["start"] == ms(9, 0, 12), (h["start"], l["start"])  # amanhã, urgente primeiro
    assert any("ausente em 11/11/2026" in x["x"] for x in h["hist"]), h["hist"]
    txt = r.shot("ausente-marcado")
    assert "Você está marcado como ausente hoje" in txt, txt
    r.tab("agenda")
    assert "Indisponível: Ausente" in pg.inner_text(".agenda-main")
    assert pg.locator(".slot[data-t]").count() == 0  # hoje não aceita mais tarefas
    r.tab("equipe")
    assert "De folga (Ausente)" in pg.inner_text("#app")
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def after_hours_flow(browser, shots_dir):
    """Depois do expediente: aceitar agenda para o dia seguinte; iniciar hoje só com confirmação; toque duplo ignorado."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    pg.clock.set_fixed_time(datetime(2026, 11, 11, 17, 30, tzinfo=TZ))  # expediente 08:00–17:00 já acabou
    r = Run(pg, shots_dir / "expediente" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    r.signup("Iva", "iva@teste.com")
    r.create_company("Noturna Ltda")
    me = pg.evaluate("state.uid")
    r.click("#nfab")
    pg.fill("#f_t", "Urgente da noite")
    pg.fill("#f_d", "Teste")
    pg.click('[data-fp="alta"]')
    pick_emp(pg, me)
    r.click("#f_go")
    tid = pg.evaluate("allTasks().find(t => t.title === 'Urgente da noite').id")
    r.tab("tarefas")
    pg.select_option(f'.dsel[data-i="{tid}"]', "60")
    r.wait(200)
    task = lambda: pg.evaluate(f"state.tasks['{tid}']")
    # Toque duplo: o segundo toque cai no "Iniciar" que aparece no lugar — deve ser ignorado.
    btn = f'[data-a="aceitar"][data-i="{tid}"]'
    box = pg.locator(btn).bounding_box()
    pg.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    r.wait(150)
    pg.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    r.wait(300)
    t = task()
    assert t["status"] == "agendada" and t["start"] == ms(8, 0, 12) and t["dur"] == 60, t  # dia seguinte; 2º toque ignorado
    assert pg.locator("#md.open").count() == 0
    # Iniciar agora (fora do expediente) pede confirmação; cancelar mantém amanhã.
    r.wait(800)
    r.click(f'[data-a="iniciar"][data-i="{tid}"]')
    txt = r.shot("iniciar-fora-expediente", "#mdb")
    assert "Iniciar fora do expediente?" in txt and "08:00–17:00" in txt, txt
    r.click("#dn_no")
    assert task()["start"] == ms(8, 0, 12)
    r.click(f'[data-a="iniciar"][data-i="{tid}"]')
    r.click("#so_ok")
    r.wait(300)
    t = task()
    assert t["status"] == "andamento" and t["start"] == ms(17, 30, 11), t  # só assim entra hoje, fora do horário
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def mobile_strip_flow(browser, shots_dir):
    """"Tarefas para agendar": lista vertical no celular (3 + "Ver todas"), contador na aba Tarefas,
    arrastar pela alça ⠿ com o dedo, e faixa lateral deslizável em tela larga com toque (tablet)."""
    ctx = browser.new_context(viewport={"width": 412, "height": 915}, device_scale_factor=2, is_mobile=True, has_touch=True,
                              timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    pg.clock.set_fixed_time(NOW)
    r = Run(pg, shots_dir / "celular" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    r.signup("Rita", "rita@teste.com")
    r.create_company("Faixa Ltda")
    me = pg.evaluate("state.uid")
    for i, prio in enumerate(["baixa", "neutra", "alta", "neutra", "baixa"]):
        r.click("#nfab")
        pg.fill("#f_t", f"Tarefa {i} {prio}")
        pg.fill("#f_d", "Teste")
        pg.click(f'[data-fp="{prio}"]')
        pick_emp(pg, me)
        r.click("#f_go")
    r.tab("agenda")
    # Contador na aba Tarefas: 5 esperando aceite.
    assert pg.inner_text('nav [data-tab="tarefas"] .badge') == "5"
    # Celular: lista vertical, mais urgente primeiro, só 3 visíveis + "Ver todas".
    visible = pg.eval_on_selector_all(".strip.waiting .card", "e => e.filter(x => x.offsetParent).map(x => x.querySelector('b').innerText)")
    assert len(visible) == 3 and "alta" in visible[0], visible
    assert pg.evaluate("getComputedStyle(document.querySelector('.strip.waiting')).flexDirection") == "column"
    r.shot("lista-celular")
    r.click('[data-seeall="1"]')
    assert pg.eval_on_selector_all(".strip.waiting .card", "e => e.filter(x => x.offsetParent).length") == 5
    assert "Mostrar menos" in pg.inner_text('[data-seeall="1"]')

    cdp = ctx.new_cdp_session(pg)

    def touch(points):
        (x0, y0), rest = points[0], points[1:]
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x0, "y": y0}]})
        for x, y in rest:
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x, "y": y}]})
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        r.wait(400)

    # Arrastar pela alça ⠿ (toque) até 10:00 agenda a tarefa; o contador diminui.
    tid = pg.get_attribute(".strip.waiting .card", "data-tid")
    pg.select_option(f'.dsel[data-i="{tid}"]', "30")
    r.wait()
    pg.evaluate("window.scrollTo(0, 0)")
    pg.set_viewport_size({"width": 412, "height": 2600})  # alça e horário na tela ao mesmo tempo
    r.wait()
    grip = pg.locator(f'.strip [data-tid="{tid}"] .drag-handle').bounding_box()
    target = pg.locator(f'.slot[data-t="{ms(10)}"]').bounding_box()
    gx, gy = grip["x"] + grip["width"] / 2, grip["y"] + grip["height"] / 2
    tx, ty = target["x"] + 40, target["y"] + target["height"] / 2
    touch([(gx, gy)] + [(gx + (tx - gx) * k / 12, gy + (ty - gy) * k / 12) for k in range(1, 13)])
    t = pg.evaluate(f"state.tasks['{tid}']")
    assert t["status"] == "agendada" and t["start"] == ms(10), t
    assert pg.inner_text('nav [data-tab="tarefas"] .badge') == "4"

    # Tablet (tela larga, toque): faixa lateral que desliza em qualquer parte do cartão (até no título).
    pg.set_viewport_size({"width": 1024, "height": 900})
    r.wait()
    assert pg.evaluate("getComputedStyle(document.querySelector('.strip.waiting')).flexDirection") == "row"
    strip_left = lambda: pg.evaluate("document.querySelector('.strip').scrollLeft")
    assert pg.evaluate("(() => { const s = document.querySelector('.strip'); return s.scrollWidth > s.clientWidth; })()")
    first = pg.locator(".strip .card").first
    for part in (".task-time", ".drag-row b", ".dsel"):
        pg.evaluate("document.querySelector('.strip').scrollLeft = 0")
        box = first.locator(part).first.bounding_box()
        y = box["y"] + box["height"] / 2
        x0 = box["x"] + box["width"] - 12  # dentro do 1º cartão, longe da alça ⠿
        touch([(x0, y)] + [(x0 - 20 * k, y) for k in range(1, 11)])
        assert strip_left() > 100, (part, strip_left())
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def pause_flow(browser, shots_dir):
    """Pausar: reserva só o que falta, outra tarefa entra no lugar, a reserva se reajusta e "Retomar" continua de onde parou."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    at = lambda h, m=0: pg.clock.set_fixed_time(datetime(2026, 11, 11, h, m, tzinfo=TZ))
    at(9)
    r = Run(pg, shots_dir / "pausa" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    r.signup("Gui", "gui@teste.com")
    r.create_company("Pausa Ltda")
    me = pg.evaluate("state.uid")

    def new_task(title, minutes):
        r.click("#nfab")
        pg.fill("#f_t", title)
        pg.fill("#f_d", "Teste")
        pick_emp(pg, me)
        r.click("#f_go")
        tid = pg.evaluate(f"allTasks().find(t => t.title === '{title}').id")
        r.tab("tarefas")
        pg.select_option(f'.dsel[data-i="{tid}"]', str(minutes))
        r.wait(200)
        r.click(f'[data-a="aceitar"][data-i="{tid}"]')
        return tid

    a_id, b_id = new_task("Tarefa A", 60), new_task("Tarefa B", 30)
    task = lambda tid: pg.evaluate(f"state.tasks['{tid}']")
    assert (task(a_id)["start"], task(b_id)["start"]) == (ms(9), ms(10))
    r.tab("agenda")
    r.click(f'[data-a="iniciar"][data-i="{a_id}"]')

    # 09:20 pausa A: 20 min feitos, reserva os 40 que faltam no próximo horário livre (depois de B).
    at(9, 20)
    r.click(f'[data-a="pausar"][data-i="{a_id}"]')
    a = task(a_id)
    assert a["status"] == "pausada" and a["worked"] == 20 and a["start"] == ms(10, 30), a
    assert pg.evaluate(f"taskEnd(state.tasks['{a_id}'])") == ms(11, 10)
    # Puxa B para agora, no lugar de A (antes recusava: "conflita com uma tarefa pausada").
    r.click(f'[data-a="iniciar"][data-i="{b_id}"]')
    assert task(b_id)["status"] == "andamento" and task(b_id)["start"] == ms(9, 20)
    a = task(a_id)
    assert a["status"] == "pausada" and a["start"] == ms(9, 50), a  # continua pausada; reserva adiantada para o espaço que abriu
    r.shot("pausada-e-outra")
    r.click(f'[data-a="retomar"][data-i="{a_id}"]')
    assert "Já há uma tarefa em andamento" in toast(r)
    at(9, 50)
    r.click(f'[data-a="concluir"][data-i="{b_id}"]')
    r.click("#dn_ok")
    r.wait(300)
    # 10:50 e A não foi retomada: a reserva (10:30) passou e é reajustada para o próximo horário livre.
    at(10, 50)
    pg.evaluate("reflowPausedTasks()")
    r.wait(300)
    a = task(a_id)
    assert a["status"] == "pausada" and a["start"] == ms(11), a
    # Retomar continua de onde parou: faltam 40 min.
    at(11)
    r.click(f'[data-a="retomar"][data-i="{a_id}"]')
    a = task(a_id)
    assert a["status"] == "andamento" and a["start"] == ms(11) and pg.evaluate(f"taskEnd(state.tasks['{a_id}'])") == ms(11, 40), a
    assert "faltam 40 de 60 min" in pg.inner_text(f'.agenda-side [data-tid="{a_id}"]')
    r.shot("retomada")
    # Concluir soma os trechos: 20 + 30 = 50 min.
    at(11, 30)
    r.click(f'.agenda-side [data-a="concluir"][data-i="{a_id}"]')
    r.click("#dn_ok")
    r.wait(300)
    a = task(a_id)
    assert a["status"] == "concluida" and a["dur"] == 50 and a["planDur"] == 60 and a["start"] == ms(10, 40), a
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def device_retire_flow(browser, shots_dir):
    """MAC identifica a impressora (único, inclusive desativadas); desativar libera nome/IP; voltar a uso; desmontar."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    pg.clock.set_fixed_time(NOW)
    r = Run(pg, shots_dir / "desativar" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    r.signup("Pri", "pri@teste.com")
    r.create_company("Prateleira Ltda", [("Impressora", "A11", "192.168.10.11")])
    old = pg.evaluate("Object.keys(state.devices)[0]")
    old_mac = pg.evaluate(f"state.devices['{old}'].mac")
    assert re.fullmatch(r"([0-9A-F]{2}:){5}[0-9A-F]{2}", old_mac), old_mac
    r.tab("workstation")
    assert old_mac in pg.inner_text(f'.device-card[data-did="{old}"]')

    def add(name, ip, mac):
        r.click('[data-wst="new"]') if pg.locator("#dv_add").count() == 0 else None
        pg.select_option("#dv_a", "Impressora")
        pg.fill("#dv_n", name)
        pg.fill("#dv_i", ip)
        pg.fill("#dv_m", mac)
        r.click("#dv_add")
        return toast(r)

    assert "Informe o MAC" in add("B11", "192.168.10.21", "")
    assert "MAC inválido" in add("B11", "192.168.10.21", "zz:11")
    assert "já é do aparelho A11" in add("B11", "192.168.10.21", old_mac.lower().replace(":", "-"))
    assert len(pg.evaluate("Object.keys(state.devices)")) == 1
    # Nome e IP podem repetir (posição na prateleira): só o MAC identifica o aparelho.
    assert "Aparelho cadastrado" in add("A11", "192.168.10.11", "cc:cc:cc:cc:cc:01")
    twin = pg.evaluate(f"Object.keys(state.devices).find(k => k !== '{old}')")
    assert pg.locator("#dv_board .device-card").count() == 2
    pg.evaluate(f"deleteDevice('{twin}')")
    r.wait()

    # Desativar: sai da organização, vai para "Desativados e desmontados", com motivo no log.
    r.click(f'.device-card[data-did="{old}"] [data-dev="{old}"]')
    r.click(f'[data-devoff="{old}"]')
    assert "nome" in pg.inner_text("#mdb") and "IP" in pg.inner_text("#mdb")
    r.shot("desativar-confirmar", "#mdb")
    pg.fill("#dr_t", "substituída")
    r.click("#dr_ok")
    d = pg.evaluate(f"state.devices['{old}']")
    assert d["status"] == "Desativado" and d["retiredAt"], d
    assert any("→ Desativado" in l["x"] and "substituída" in l["x"] for l in d["log"]), d["log"]
    assert pg.locator(f'#dv_board .device-card[data-did="{old}"]').count() == 0
    assert pg.locator(f'.retired-group .device-card[data-did="{old}"]').count() == 1
    assert pg.evaluate("Object.keys(companyCargos()).flatMap(devicesForCargo).length") == 0  # some da Nova tarefa

    # Outro aparelho no mesmo lugar (nome e IP iguais), com outro MAC; o MAC antigo continua bloqueado.
    assert "já é do aparelho A11 (Impressora, desativado)" in add("A11", "192.168.10.11", old_mac)
    assert "Aparelho cadastrado" in add("A11", "192.168.10.11", "bb-bb-bb-bb-bb-01")
    new = pg.evaluate(f"Object.keys(state.devices).find(k => k !== '{old}')")
    assert pg.evaluate(f"state.devices['{new}'].mac") == "BB:BB:BB:BB:BB:01"
    r.shot("desativado-e-substituto")

    # Voltar a uso, em outra posição da prateleira (nome/IP atualizados).
    r.click(f'.retired-group [data-dev="{old}"]')
    assert pg.locator(f'[data-devback="{old}"]').count() == 1 and pg.locator(f'[data-devdism="{old}"]').count() == 1
    r.click(f'[data-devback="{old}"]')
    assert pg.input_value("#db_n") == "A11"
    pg.fill("#db_n", "A12")
    pg.fill("#db_i", "192.168.10.12")
    r.click("#db_ok")
    d = pg.evaluate(f"state.devices['{old}']")
    assert (d["status"], d["name"], d["ip"]) == ("Operacional", "A12", "192.168.10.12"), d
    assert any("voltou a uso" in l["x"] and 'nome "A11" → "A12"' in l["x"] for l in d["log"]), d["log"]
    assert pg.locator(f'#dv_board .device-card[data-did="{old}"]').count() == 1
    assert pg.locator(".retired-group").count() == 0

    # Desativar de novo e desmontar (definitivo: sem "Voltar a uso").
    r.click(f'#dv_board [data-devedit="{old}"]')
    r.click(f'[data-devoff="{old}"]')
    r.click("#dr_ok")
    r.click(f'.retired-group [data-dev="{old}"]')
    r.click(f'[data-devdism="{old}"]')
    r.click("#dr_ok")
    assert pg.evaluate(f"state.devices['{old}'].status") == "Desmontado"
    r.click(f'.retired-group [data-dev="{old}"]')
    assert pg.locator(f'[data-devback="{old}"]').count() == 0 and "desmontado" in pg.inner_text("#mdb").lower()
    r.shot("desmontado", "#mdb")
    r.click("#dn_no")
    # Editar o MAC do aparelho em uso: inválido recusado; o de um desmontado também.
    r.click(f'#dv_board [data-devedit="{new}"]')
    pg.fill("#de_m", old_mac)
    r.click("#de_ok")
    assert "já é do aparelho A12" in toast(r)
    pg.fill("#de_m", "bb:bb:bb:bb:bb:02")
    r.click("#de_ok")
    assert pg.evaluate(f"state.devices['{new}'].mac") == "BB:BB:BB:BB:BB:02"
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def device_edit_flow(browser, shots_dir):
    """Área de Trabalho: editar nome, IP e categoria do aparelho (com log) e excluir com confirmação."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    pg.clock.set_fixed_time(NOW)
    r = Run(pg, shots_dir / "aparelho" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    r.signup("Olga", "olga@teste.com")
    r.create_company("Editar Ltda", [("Impressora", "Impressora Velha", "10.0.0.7")])
    dev = pg.evaluate("Object.keys(state.devices)[0]")
    r.tab("workstation")
    card = f'.device-card[data-did="{dev}"]'
    pg.evaluate("saveLayout(myLayoutCopy())")  # organização pessoal salva (grupo da categoria Impressora)
    r.wait()
    r.click(f'{card} [data-devedit="{dev}"]')
    assert pg.input_value("#de_n") == "Impressora Velha" and pg.input_value("#de_i") == "10.0.0.7"
    assert pg.input_value("#de_a") == "Impressora"
    r.shot("editar-aparelho", "#mdb")
    pg.fill("#de_n", "Impressora Nova")
    pg.fill("#de_i", "999.1.1.1")
    r.click("#de_ok")
    assert "IP válido" in toast(r)
    pg.fill("#de_i", "10.0.0.8")
    pg.select_option("#de_a", "Computador")
    r.click("#de_ok")
    d = pg.evaluate(f"state.devices['{dev}']")
    assert (d["name"], d["ip"], d["area"]) == ("Impressora Nova", "10.0.0.8", "Computador"), d
    assert any(l["x"].startswith('Dados alterados: nome "Impressora Velha" → "Impressora Nova"; IP 10.0.0.7 → 10.0.0.8; '
                                 'categoria Impressora → Computador') for l in d["log"]), d["log"]
    assert "IMPRESSORA NOVA" in pg.inner_text(card).upper() and "10.0.0.8" in pg.inner_text(card)
    # Saiu do grupo "Impressora" (some, vazio) e foi para o de "Computador".
    assert pg.evaluate(f"document.querySelector('{card}').closest('.dev-group')?.querySelector('h3')?.innerText || ''").find("Computador") >= 0
    # Excluir: pede confirmação; cancelar mantém.
    r.click(f'{card} [data-devedit="{dev}"]')
    r.click(f'[data-devdel="{dev}"]')
    assert "Excluir aparelho?" in pg.inner_text("#mdb")
    r.click("#dn_no")
    assert pg.evaluate(f"!!state.devices['{dev}']")
    r.click(f'{card} [data-devedit="{dev}"]')
    r.click(f'[data-devdel="{dev}"]')
    r.click("#dx_ok")
    assert pg.locator(card).count() == 0 and not pg.evaluate(f"!!state.devices['{dev}']")
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def agenda_visibility_flow(browser, shots_dir):
    """Agenda do funcionário aberta a todos: um solicitante vê tarefas que não pediu e a que está em andamento."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    pg.clock.set_fixed_time(NOW)
    r = Run(pg, shots_dir / "visibilidade" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    r.signup("Ada", "ada@teste.com")
    r.create_company("Aberta Ltda", [("Impressora", "Impressora Hall", "10.0.0.9")])
    dev = pg.evaluate("Object.keys(state.devices)[0]")
    func_link, sol_link = r.invite("func"), r.invite("sol")
    r.logout()
    pg.goto(func_link)
    r.signup("Fred", "fred@teste.com")
    fred = pg.evaluate("state.uid")
    r.logout()
    # Ada (admin) pede duas tarefas para o Fred; ele aceita as duas e inicia a primeira.
    r.login("ada")
    for title, link in [("Trocar toner", True), ("Organizar cabos", False)]:
        r.click("#nfab")
        if link:
            pick_dev(pg, dev)
            r.wait()
        pg.fill("#f_t", title)
        pg.fill("#f_d", "Teste")
        pick_emp(pg, fred)
        r.click("#f_go")
    r.logout()
    r.login("fred")
    for title in ("Manutenção: Trocar toner", "Organizar cabos"):
        tid = pg.evaluate(f"allTasks().find(t => t.title === '{title}').id")
        r.tab("tarefas")
        pg.select_option(f'.dsel[data-i="{tid}"]', "30")
        r.wait(200)
        r.click(f'[data-a="aceitar"][data-i="{tid}"]')
    toner = pg.evaluate("allTasks().find(t => t.title === 'Manutenção: Trocar toner').id")
    r.tab("agenda")
    r.click(f'[data-a="iniciar"][data-i="{toner}"]')
    r.logout()
    # Sol (solicitante que não pediu nada) vê a agenda completa do Fred.
    pg.goto(sol_link)
    r.signup("Sol", "sol@teste.com")
    r.tab("agenda")
    pg.select_option("#selEmp", fred)
    r.wait()
    main_txt, side_txt = pg.inner_text(".agenda-main"), pg.inner_text(".agenda-side")
    assert "Ocupado" not in main_txt and "Organizar cabos" in main_txt and "Trocar toner" in main_txt, main_txt
    assert "de Ada para Fred" in main_txt, main_txt
    assert "Em andamento" in side_txt and "Trocar toner" in side_txt and "Impressora Hall" in side_txt, side_txt
    # Só vê: sem iniciar/pausar/concluir/±15 nem cancelar (não pediu).
    assert pg.locator('.agenda-side [data-a], .agenda-main [data-a], [data-d]').count() == 0
    r.shot("agenda-de-outro")
    r.click('[data-av="semana"]')
    assert "Organizar cabos" in pg.inner_text(".week-grid")
    # Abas Tarefas/Histórico continuam individuais.
    r.tab("tarefas")
    assert "Organizar cabos" not in pg.inner_text("#app")
    r.logout()

    # Tarefas › Ativas: filtros "Criada por" e "Vinculada a"; sem usuário vinculado no final.
    r.login("ada")
    me = pg.evaluate("state.uid")
    r.click("#nfab")
    pg.fill("#f_t", "Conferir backup")
    pg.fill("#f_d", "Teste")
    pick_emp(pg, me)
    r.click("#f_go")
    r.click("#nfab")
    pg.fill("#f_t", "Limpar sala")  # ninguém marcado: aberta para a equipe (sem usuário vinculado)
    pg.fill("#f_d", "Teste")
    pick_cargo(pg, "ti")
    r.click("#f_go")
    r.tab("tarefas")
    titles = lambda: pg.eval_on_selector_all("#app .card > .row.between b", "e => e.map(x => x.textContent.trim())")
    t = titles()
    assert t[-1] == "Limpar sala" and {"Organizar cabos", "Conferir backup"} <= set(t[:-1]), t  # sem vínculo por último
    assert "Sem usuário vinculado" in pg.inner_text("#app")
    pg.select_option("#tf_e", fred)
    r.wait()
    txt = r.shot("filtro-usuario")
    assert titles() == ["Organizar cabos"], titles()
    pg.select_option("#tf_e", "__none")
    r.wait()
    assert titles() == ["Limpar sala"], titles()
    pg.select_option("#tf_e", "")
    pg.select_option("#tf_r", me)
    r.wait()
    assert set(titles()) == {"Organizar cabos", "Conferir backup", "Limpar sala"}, titles()
    pg.select_option("#tf_e", me)
    r.wait()
    assert titles() == ["Conferir backup"], titles()
    r.click('[data-tfclear="1"]')
    assert len(titles()) == 3 and pg.input_value("#tf_r") == "" and pg.input_value("#tf_e") == ""
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def break_flow(browser, shots_dir):
    """Sem almoço fixo: "Iniciar intervalo" pausa a tarefa em andamento e empurra a agenda para depois, na mesma ordem."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    at = lambda h, m=0: pg.clock.set_fixed_time(datetime(2026, 11, 11, h, m, tzinfo=TZ))
    at(9)
    r = Run(pg, shots_dir / "intervalo" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    r.signup("Nina", "nina@teste.com")
    r.create_company("Intervalo Ltda")
    me = pg.evaluate("state.uid")
    # Horário de trabalho: desmarca o almoço fixo.
    r.menu("folgas")
    assert pg.is_visible("#p_bs")
    pg.check("#p_nb")
    assert not pg.is_visible("#p_bs")  # campos de almoço somem
    r.click("#wh_go")
    assert pg.evaluate("state.me.noBreak") is True
    r.tab("agenda")
    assert "12:00–13:00 · Intervalo" not in pg.inner_text(".agenda-main")  # sem almoço reservado

    ids = []
    for title, minutes in [("Tarefa A", 60), ("Tarefa B", 30), ("Tarefa C", 30)]:
        r.click("#nfab")
        pg.fill("#f_t", title)
        pg.fill("#f_d", "Teste")
        pick_emp(pg, me)
        r.click("#f_go")
        tid = pg.evaluate(f"allTasks().find(t => t.title === '{title}').id")
        r.tab("tarefas")
        pg.select_option(f'.dsel[data-i="{tid}"]', str(minutes))
        r.wait(200)
        r.click(f'[data-a="aceitar"][data-i="{tid}"]')
        ids.append(tid)
    a, b, c = ids
    task = lambda tid: pg.evaluate(f"state.tasks['{tid}']")
    assert [task(t)["start"] for t in ids] == [ms(9), ms(10), ms(10, 30)]
    r.tab("agenda")
    r.click(f'[data-a="iniciar"][data-i="{a}"]')

    # 09:20: intervalo "Almoço" de 30 min.
    at(9, 20)
    r.click("#br_open")
    r.click('[data-brn="Almoço"]')
    assert pg.input_value("#br_n") == "Almoço" and pg.input_value("#br_m") == "60"
    pg.select_option("#br_m", "30")
    r.shot("iniciar-intervalo", "#mdb")
    r.click("#br_ok")
    r.wait(400)
    ta, tb, tc = task(a), task(b), task(c)
    assert ta["status"] == "pausada" and ta["worked"] == 20 and ta["start"] == ms(9, 50), ta  # o que falta, logo após o intervalo
    assert (tb["start"], tc["start"]) == (ms(10, 30), ms(11)), (tb["start"], tc["start"])  # mesma ordem, empurradas
    assert any("Pausada automaticamente: intervalo" in h["x"] for h in ta["hist"]), ta["hist"]
    txt = r.shot("em-intervalo")
    assert "Em intervalo: Almoço" in txt and "Intervalo: Almoço" in txt, txt
    r.tab("equipe")
    assert "Em intervalo (Almoço) até 09:50" in pg.inner_text("#app")
    # Encerrar antes: o intervalo termina agora.
    at(9, 30)
    r.tab("agenda")
    r.click("#br_end")
    assert pg.evaluate("currentBreak()") is None and pg.locator("#br_open").count() == 1
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def partial_absence_flow(browser, shots_dir):
    """Ausência parcial (Horário de trabalho e folgas): bloqueia o período, pausa a tarefa em andamento e empurra a agenda."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    at = lambda h, m=0: pg.clock.set_fixed_time(datetime(2026, 11, 11, h, m, tzinfo=TZ))
    at(9)
    r = Run(pg, shots_dir / "ausencia-parcial" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    r.signup("Caio", "caio@teste.com")
    r.create_company("Parcial Ltda")
    me = pg.evaluate("state.uid")
    ids = []
    for title, minutes in [("Tarefa A", 60), ("Tarefa B", 30), ("Tarefa C", 30)]:
        r.click("#nfab")
        pg.fill("#f_t", title)
        pg.fill("#f_d", "Teste")
        pick_emp(pg, me)
        r.click("#f_go")
        tid = pg.evaluate(f"allTasks().find(t => t.title === '{title}').id")
        r.tab("tarefas")
        pg.select_option(f'.dsel[data-i="{tid}"]', str(minutes))
        r.wait(200)
        r.click(f'[data-a="aceitar"][data-i="{tid}"]')
        ids.append(tid)
    a, b, c = ids
    task = lambda tid: pg.evaluate(f"state.tasks['{tid}']")
    r.tab("agenda")
    r.click(f'[data-a="iniciar"][data-i="{a}"]')

    # 09:30: sai para o médico até 10:30.
    at(9, 30)
    r.menu("folgas")
    r.click("#pa_open")
    assert pg.input_value("#pa_s") == "09:30" and pg.input_value("#pa_e") == "10:30"
    preview = pg.inner_text("#pa_aff")
    assert "Tarefa B" in preview and "Tarefa A" in preview and "será pausada" in preview, preview
    pg.fill("#pa_e", "09:00")
    pg.dispatch_event("#pa_e", "change")
    assert "depois da saída" in pg.inner_text("#pa_aff")
    pg.fill("#pa_e", "10:30")
    pg.dispatch_event("#pa_e", "change")
    r.click('[data-pan="Médico"]')
    r.shot("ausencia-parcial", "#mdb")
    r.click("#pa_ok")
    r.wait(400)
    ta, tb, tc = task(a), task(b), task(c)
    assert ta["status"] == "pausada" and ta["worked"] == 30 and ta["start"] == ms(10, 30), ta
    assert (tb["start"], tc["start"]) == (ms(11), ms(11, 30)), (tb["start"], tc["start"])  # mesma ordem, depois
    assert any("Pausada automaticamente: ausência" in h["x"] for h in ta["hist"]), ta["hist"]
    off = pg.evaluate("state.me.off")
    assert off == [{"s": ms(9, 30), "e": ms(10, 30), "note": "Médico", "part": 1}], off
    txt = pg.inner_text("#app")
    assert "Ausência parcial\nqua., 11/11 · 09:30–10:30 · Médico" in txt, txt
    r.tab("agenda")
    assert "Ausente: Médico" in pg.inner_text(".agenda-main")
    r.tab("equipe")
    assert "Ausente (Médico) até 10:30" in pg.inner_text("#app")

    # Ausência futura (14:00–15:00): nada é pausado; a tarefa das 14:00 vai para depois.
    r.menu("folgas")
    r.click("#pa_open")
    pg.fill("#pa_s", "14:00")
    pg.fill("#pa_e", "15:00")
    pg.fill("#pa_n", "Banco")
    r.click("#pa_ok")
    assert len(pg.evaluate("state.me.off")) == 2 and task(b)["start"] == ms(11)
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def overtime_flow(browser, shots_dir):
    """Hora extra: programada (a agenda usa o horário, sem confirmação) e registrada por tarefa (inclusive a imprevista)."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    at = lambda h, m=0: pg.clock.set_fixed_time(datetime(2026, 11, 11, h, m, tzinfo=TZ))
    at(16, 30)
    r = Run(pg, shots_dir / "hora-extra" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    r.signup("Hugo", "hugo@teste.com")
    r.create_company("Extra Ltda")
    me = pg.evaluate("state.uid")
    task = lambda tid: pg.evaluate(f"state.tasks['{tid}']")

    def new_task(title, minutes):
        r.click("#nfab")
        pg.fill("#f_t", title)
        pg.fill("#f_d", "Teste")
        pick_emp(pg, me)
        r.click("#f_go")
        tid = pg.evaluate(f"allTasks().find(t => t.title === '{title}').id")
        r.tab("tarefas")
        pg.select_option(f'.dsel[data-i="{tid}"]', str(minutes))
        r.wait(200)
        return tid

    # Programa hora extra hoje, 17:00–19:00 (pela Agenda).
    r.tab("agenda")
    r.click("#he_open")
    assert pg.input_value("#he_s") == "17:00" and pg.input_value("#he_e") == "18:00"
    pg.fill("#he_e", "19:00")
    pg.fill("#he_n", "Fechamento")
    r.click("#he_ok")
    assert pg.evaluate("state.me.extra") == [{"s": ms(17), "e": ms(19), "note": "Fechamento"}]
    main = pg.inner_text(".agenda-main")
    assert "Hora extra · 17:00–19:00 · Fechamento" in main and "18:30 · livre" in main, main
    r.shot("agenda-hora-extra")
    # Aceitar às 16:30 uma tarefa de 1 h: cabe hoje (16:30–17:30) graças à hora extra.
    a_id = new_task("Relatório mensal", 60)
    r.click(f'[data-a="aceitar"][data-i="{a_id}"]')
    assert task(a_id)["start"] == ms(16, 30), task(a_id)
    r.tab("agenda")
    r.click(f'[data-a="iniciar"][data-i="{a_id}"]')
    assert pg.locator("#md.open").count() == 0 and task(a_id)["status"] == "andamento"  # sem confirmação
    at(17, 30)
    r.tab("agenda")
    r.click(f'[data-a="concluir"][data-i="{a_id}"]')
    r.click("#dn_ok")
    r.wait(300)
    t = task(a_id)
    assert t["status"] == "concluida" and t["ot"] == 30, t  # 17:00–17:30 fora do expediente
    assert any("hora extra: 30 min" in h["x"] for h in t["hist"]), t["hist"]
    r.tab("equipe")
    assert "Em hora extra até 19:00 (Fechamento)" in pg.inner_text("#app")
    # Cartão da Equipe: listas por situação abrem/fecham; "+" abre a Nova tarefa já vinculada à pessoa.
    sec = pg.locator(".member-card [data-tsec]:not([disabled])").first
    other = sec.get_attribute("data-tsec").split(":")[0]
    sec.click()
    r.wait()
    assert pg.locator(".member-tasks li").count() >= 1
    r.click(f'.member-card [data-send="{other}"]')
    assert pg.evaluate("ui.presetEmp") == other and pg.locator("#f_t").count() == 1
    assert pg.locator(f'#mdb input[value="{other}"]:checked').count() == 1, pg.inner_html("#f_ebox")
    r.click("#dn_no")

    # Imprevista: às 19:30 (depois da hora extra) aceita outra — vai para amanhã — e inicia agora, com confirmação.
    at(19, 30)
    b_id = new_task("Backup urgente", 30)
    r.click(f'[data-a="aceitar"][data-i="{b_id}"]')
    assert task(b_id)["start"] == ms(8, 0, 12), task(b_id)
    r.click(f'[data-a="iniciar"][data-i="{b_id}"]')
    assert "fora do expediente" in pg.inner_text("#mdb")
    r.click("#so_ok")
    at(20)
    r.tab("agenda")
    r.click(f'.agenda-side [data-a="concluir"][data-i="{b_id}"]')
    r.click("#dn_ok")
    r.wait(300)
    assert task(b_id)["ot"] == 30, task(b_id)
    r.tab("tarefas")
    r.click('[data-tf="hist"]')
    r.click(f'[data-open="{b_id}"]')
    info = pg.inner_text("#mdb")
    assert "30 min fora do expediente" in info, info
    r.click("#dn_no")

    # Remover a hora extra (folgas): some da lista.
    r.menu("folgas")
    assert pg.locator('[data-herm="0"]').count() == 0  # já passou: não aparece mais
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def end_of_day_pause_flow(browser, shots_dir):
    """Pausou depois do expediente: pergunta se leva a tarefa para ser a primeira do próximo dia (com o tempo salvo)."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    at = lambda h, m=0: pg.clock.set_fixed_time(datetime(2026, 11, 11, h, m, tzinfo=TZ))
    at(16)
    r = Run(pg, shots_dir / "fim-expediente" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    r.signup("Lu", "lu@teste.com")
    r.create_company("Turno Ltda")
    me = pg.evaluate("state.uid")
    task = lambda tid: pg.evaluate(f"state.tasks['{tid}']")

    def new_task(title, minutes):
        r.click("#nfab")
        pg.fill("#f_t", title)
        pg.fill("#f_d", "Teste")
        pick_emp(pg, me)
        r.click("#f_go")
        tid = pg.evaluate(f"allTasks().find(t => t.title === '{title}').id")
        r.tab("tarefas")
        pg.select_option(f'.dsel[data-i="{tid}"]', str(minutes))
        r.wait(200)
        r.click(f'[data-a="aceitar"][data-i="{tid}"]')
        return tid

    a_id = new_task("Inventário", 120)      # não cabe hoje → amanhã 08:00; inicia agora (puxa para 16:00)
    r.tab("agenda")
    r.tab("tarefas")
    r.click(f'[data-a="iniciar"][data-i="{a_id}"]')
    b_id = new_task("Conferir e-mails", 30)  # amanhã 08:00
    assert task(a_id)["status"] == "andamento" and task(b_id)["start"] == ms(8, 0, 12)

    # 17:30: pausa depois do expediente → janela.
    at(17, 30)
    r.tab("agenda")
    r.click(f'.agenda-side [data-a="pausar"][data-i="{a_id}"]')
    txt = r.shot("fim-expediente", "#mdb")
    assert "Seu expediente terminou" in txt and "90 de 120 min feitos" in txt and "qui., 12/11 08:00" in txt, txt
    # "Não": fecha e a tarefa continua pausada (reserva normal, depois da de mesma urgência já marcada).
    r.click("#dn_no")
    a = task(a_id)
    assert a["status"] == "pausada" and a["worked"] == 90 and a["ot"] == 30 and a["start"] == ms(8, 30, 12), a
    # "Sim": vira a primeira do dia seguinte; a outra vai para depois.
    pg.evaluate(f"openEndOfDayPause('{a_id}')")
    r.click("#nd_ok")
    r.wait(400)
    a, b = task(a_id), task(b_id)
    assert a["status"] == "pausada" and a["start"] == ms(8, 0, 12) and a["worked"] == 90 and a["ot"] == 30, a
    assert b["start"] == ms(8, 30, 12), b
    assert any("primeira do próximo dia" in h["x"] for h in a["hist"]), a["hist"]
    # Pausar dentro do expediente não mostra a janela.
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def task_models_flow(browser, shots_dir):
    """Modelos de tarefa (admin) por cargo e tipo; filtro por cargo; tarefa por etapas; periódica com primeira data."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    pg.clock.set_fixed_time(NOW)
    r = Run(pg, shots_dir / "modelos" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    task = lambda title: pg.evaluate(f"allTasks().find(t => t.title === '{title}')")
    r.signup("Rita", "rita@teste.com")
    r.create_company("Modelos Ltda", [("Impressora", "P1", "10.0.0.41")])
    dev = pg.evaluate("Object.keys(state.devices)[0]")
    links = {c: r.invite(c) for c in ("ti", "impressao")}
    r.logout()
    for name, email, cargo in [("Tom", "tom@teste.com", "ti"), ("Ivo", "ivo@teste.com", "impressao")]:
        pg.goto(links[cargo])
        r.signup(name, email)
        r.logout()
    r.login("rita")
    rita, tom, ivo = (r.uid_of(e) for e in ("rita@teste.com", "tom@teste.com", "ivo@teste.com"))

    # Configurar tarefas (menu do admin): por etapas (Impressão) e periódica (Manutenção).
    r.menu("tmodels")
    pg.fill("#tm_n", "Correção de prova")
    pg.check('.tm_c[value="impressao"]')
    pg.select_option("#tm_k", "etapas")
    assert pg.is_visible("#tm_s") and not pg.is_visible("#tm_rn")
    pg.fill("#tm_s", "Desempacotar")
    r.click("#tm_save")
    assert "duas etapas" in toast(r)
    pg.fill("#tm_s", "Desempacotar e cortar as bordas\nEscanear\nSubir no sistema\nVerificar e corrigir os logs")
    r.click("#tm_save")
    pg.fill("#tm_n", "Backup do servidor")
    pg.check('.tm_c[value="ti"]')
    pg.select_option("#tm_k", "periodica")
    pg.fill("#tm_rn", "7")
    pg.select_option("#tm_ru", "d")
    pg.select_option("#tm_p", "alta")
    r.click("#tm_save")
    models = pg.evaluate("taskModels().map(m => [m.n, m.cargo, m.kind, (m.steps || []).length, m.rec ? m.rec.n + m.rec.u : ''])")
    assert sorted(models) == [["Backup do servidor", "ti", "periodica", 0, "7d"],
                              ["Correção de prova", "impressao", "etapas", 4, ""]], models
    r.shot("configurar-tarefas")
    # Editar mantém o tipo; nome novo.
    mid = pg.evaluate("taskModels().find(m => m.n === 'Backup do servidor').id")
    r.click(f'[data-tmedit="{mid}"]')
    assert pg.input_value("#tm_n") == "Backup do servidor" and pg.input_value("#tm_k") == "periodica"
    pg.fill("#tm_n", "Backup semanal")
    r.click("#tm_save")
    assert pg.evaluate(f"taskModel('{mid}').n") == "Backup semanal"
    # Modelo para mais de um cargo: aparece nos dois na Nova tarefa; quem recebe é o cargo escolhido.
    pg.fill("#tm_n", "Inventário")
    pg.check('.tm_c[value="ti"]')
    pg.check('.tm_c[value="impressao"]')
    r.click("#tm_save")
    inv = pg.evaluate("taskModels().find(m => m.n === 'Inventário')")
    assert inv["cargos"] == ["ti", "impressao"] and inv["cargo"] == "ti", inv
    r.click("#nfab")
    assert pg.locator("#f_mod").count() == 1 and pg.locator("select#f_mod").count() == 0  # sem "Tipo de tarefa"
    pick_cargo(pg, "impressao")
    assert pg.locator(f'[data-fmod="{inv["id"]}"]').count() == 1 and pg.locator(f'[data-fmod="{mid}"]').count() == 0
    pg.click(f'[data-fmod="{inv["id"]}"]')
    pg.check(f'.f_e[value="{ivo}"]')
    r.click("#f_go")
    t = task("Inventário")
    assert t["cargo"] == "impressao" and t["model"] == inv["id"] and t["emp"] == ivo and t["desc"] == "", t
    r.click("#nfab")
    pick_cargo(pg, "ti")
    assert pg.locator(f'[data-fmod="{inv["id"]}"]').count() == 1 and pg.locator(f'[data-fmod="{mid}"]').count() == 1
    r.click("#dn_no")

    # Nova tarefa pelo modelo por etapas: só Impressão (Ivo) e o admin podem receber.
    prova = pg.evaluate("taskModels().find(m => m.n === 'Correção de prova').id")
    r.click("#nfab")
    pick_model(pg, prova)
    r.wait()
    assert pg.input_value("#f_t") == "Correção de prova" and not pg.is_visible("#f_t") and pg.locator("#f_mod").count() == 1
    who = sorted(pg.eval_on_selector_all(".f_e", "e => e.map(x => x.value)"))
    assert who == sorted([rita, ivo]), who
    r.shot("nova-tarefa-etapas", "#mdb")
    pg.check(f'.f_e[value="{ivo}"]')
    r.click("#f_go")
    t = task("Correção de prova")
    assert t["cargo"] == "impressao" and t["kind"] == "etapas" and len(t["steps"]) == 4 and t["emp"] == ivo, t

    # Com aparelho (pedido de manutenção): só quem cuida dos aparelhos (Tom) e o admin — a Impressão não.
    r.click("#nfab")
    pick_dev(pg, dev)
    r.wait()
    who = sorted(pg.eval_on_selector_all(".f_e", "e => e.map(x => x.value)"))
    assert who == sorted([rita, tom]), who
    r.click('[data-pk="Limpeza"]')
    r.click("#f_go")  # ninguém marcado: aberta para quem cuida dos aparelhos
    pool = task("Manutenção: Limpeza")
    assert pool["pool"] and pool.get("cargo") == "ti", pool  # o cargo escolhido (Manutenção)

    # Periódica pelo modelo, com a primeira data daqui a 2 semanas: fica programada.
    r.click("#nfab")
    pick_model(pg, mid)
    r.wait()
    assert "a cada 7 dias" in pg.inner_text("#mdb") and pg.is_visible("#f_rd")
    pg.fill("#f_rd", "2026-11-25")
    pg.check(f'.f_e[value="{tom}"]')
    r.click("#f_go")
    b = task("Backup semanal")
    assert b["status"] == "programada" and b["rec"] == {"n": 7, "u": "d"} and b["cargo"] == "ti", b
    assert b["want"] == pg.evaluate("new Date(2026, 10, 25).getTime()"), b
    # Tarefa escrita na hora exige o cargo.
    r.click("#nfab")
    pg.fill("#f_t", "Pedido livre")
    pg.fill("#f_d", "Teste")
    r.click("#f_go")
    assert "Escolha o cargo" in pg.inner_text("#f_m")
    r.click("#dn_no")
    r.logout()

    # Ivo (Impressão): não assume o pedido de manutenção nem forçando; executa a tarefa por etapas.
    r.login("ivo")
    forced = pg.evaluate(f"""async () => {{ try {{ await state.db.call('claim_task', {{ task_id: '{pool["id"]}' }}); return 'ok'; }}
                                          catch (e) {{ return e.message; }} }}""")
    assert forced == "Esta tarefa é de outro cargo.", forced
    tid = t["id"]
    r.tab("tarefas")
    pg.select_option(f'.dsel[data-i="{tid}"]', "60")
    r.wait(200)
    r.click(f'[data-a="aceitar"][data-i="{tid}"]')
    r.tab("agenda")
    r.click(f'[data-a="iniciar"][data-i="{tid}"]')
    for i in (1, 2, 3):
        btn = f'.agenda-side [data-a="etapa"][data-i="{tid}"]'
        assert pg.inner_text(btn) == f"Concluir etapa {i}/4", pg.inner_text(btn)
        if i == 2:
            r.shot("etapas-em-andamento")
        r.click(btn)
        r.wait(200)
        assert sum(1 for x in task("Correção de prova")["steps"] if x.get("done")) == i
    assert pg.locator(f'.agenda-side [data-a="etapa"][data-i="{tid}"]').count() == 0
    r.click(f'.agenda-side [data-a="concluir"][data-i="{tid}"]')
    pg.fill("#dn_t", "Provas corrigidas")
    r.click("#dn_ok")
    r.wait(300)
    done = task("Correção de prova")
    assert done["status"] == "concluida" and all(x.get("done") for x in done["steps"]), done
    assert any("Etapa 2 de 4 concluída: Escanear" in h["x"] for h in done["hist"]), done["hist"]
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def all_roles_flow(browser, shots_dir):
    """Todos pedem e recebem tarefas: funcionário cria, solicitante recebe/executa e assume tarefa aberta."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    pg.clock.set_fixed_time(NOW)
    r = Run(pg, shots_dir / "todos" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    r.signup("Bel", "bel@teste.com")
    r.create_company("Todos Ltda")
    func_link, sol_link = r.invite("func"), r.invite("sol")
    r.logout()
    pg.goto(sol_link)
    r.signup("Sami", "sami@teste.com")
    sami = pg.evaluate("state.uid")
    r.logout()
    pg.goto(func_link)
    r.signup("Fabi", "fabi@teste.com")
    # Funcionária cria tarefa (antes não tinha o "+") e envia para a solicitante.
    assert pg.is_visible("#nfab")
    r.click("#nfab")
    pg.fill("#f_t", "Revisar planilha")
    pg.fill("#f_d", "Conferir os valores do mês")
    pick_emp(pg, sami)
    r.click("#f_go")
    t = pg.evaluate("allTasks().find(t => t.title === 'Revisar planilha')")
    assert t["emp"] == sami and t["status"] == "aguardando", t
    # E uma aberta para a equipe do cargo da Sami (Atendimento).
    r.click("#nfab")
    pg.fill("#f_t", "Repor papel")
    pg.fill("#f_d", "Sala 2")
    pick_cargo(pg, "atendimento")
    r.click("#f_go")
    r.logout()

    # Solicitante recebe, aceita, executa e conclui; também assume a aberta.
    r.login("sami")
    assert [re.sub(r"\d+$", "", x) for x in r.tabs()] == ["Agenda", "Tarefas", "Equipe", "Aparelhos"], r.tabs()
    assert pg.inner_text('nav [data-tab="tarefas"] .badge') == "2"  # a dela + a aberta
    r.tab("tarefas")
    pg.select_option(f'.dsel[data-i="{t["id"]}"]', "30")
    r.wait(200)
    r.click(f'[data-a="aceitar"][data-i="{t["id"]}"]')
    r.tab("agenda")
    assert "Revisar planilha" in pg.inner_text(".agenda-main")  # agenda própria
    r.click(f'[data-a="iniciar"][data-i="{t["id"]}"]')
    r.click(f'.agenda-side [data-a="concluir"][data-i="{t["id"]}"]')
    pg.fill("#dn_t", "Valores conferidos.")
    r.click("#dn_ok")
    r.wait(300)
    assert pg.evaluate(f"state.tasks['{t['id']}'].status") == "concluida"
    pool = pg.evaluate("allTasks().find(t => t.title === 'Repor papel').id")
    pg.select_option(f'.psel[data-i="{pool}"]', "15")
    r.click(f'[data-claim="{pool}"]')
    r.wait(300)
    p = pg.evaluate(f"state.tasks['{pool}']")
    assert p["emp"] == sami and p["status"] == "agendada", p
    # Minha conta: horário de trabalho e folgas também para a solicitante (seções da mesma tela).
    r.menu("perfil")
    assert pg.locator("#acc-jornada #wh_go").count() == 1 and pg.locator("#acc-folgas #wk_go").count() == 1
    r.shot("solicitante-executa")
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def print_cargo_flow(browser, shots_dir):
    """Cargo Impressão: aba Aparelhos (só anotar), aba Estoque com saldo e "Reabastecer Tinta" periódica por impressora."""
    ctx = browser.new_context(viewport={"width": 420, "height": 1400}, timezone_id="America/Sao_Paulo", locale="pt-BR")
    pg = ctx.new_page()
    pg.clock.set_fixed_time(NOW)
    r = Run(pg, shots_dir / "impressao" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    r.signup("Ana Admin", "anaadm@teste.com")
    r.create_company("Gráfica Cargo", [("Impressora", "Epson 1", "10.0.0.11"), ("Impressora", "HP 2", "10.0.0.12"),
                                       ("Computador", "PC 1", "10.0.0.21")])
    devs = pg.evaluate("Object.fromEntries(Object.values(state.devices).map(d => [d.name, d.id]))")
    # Convite antigo de "solicitante" (sem cargo, como os que já existiam): quem entra vira membro e escolhe o cargo.
    code = "convite-antigo"
    pg.evaluate(f"doc('invites/{code}').set({{ company: state.company.id, role: 'sol', by: state.uid, created: Date.now() }})")
    link = pg.evaluate(f"inviteLink('{code}')")
    r.logout()

    # Tela obrigatória "escolha o seu cargo" (sem abas até escolher) → Impressão: Aparelhos + Estoque, sem Área de Trabalho.
    pg.goto(link)
    r.signup("Ivo", "ivo@teste.com")
    ivo = pg.evaluate("state.uid")
    assert pg.evaluate("state.me.role") == "func" and pg.locator("nav button").count() == 0
    txt = r.shot("escolher-cargo")
    assert "escolha o seu cargo" in txt and "Manutenção" in pg.inner_text("#w_c") and "Impressão" in pg.inner_text("#w_c"), txt
    pg.select_option("#w_c", "impressao")
    r.click("#w_save")
    pg.wait_for_selector("nav button")
    tabs = [re.sub(r"\d+$", "", x) for x in r.tabs()]
    assert tabs == ["Agenda", "Tarefas", "Equipe", "Aparelhos", "Estoque"], tabs
    r.click("#mnb")
    assert pg.locator('#mn_b [data-go="wcfg"]').count() == 0
    r.click("#mnx")
    # Aparelhos: só consulta e anotação no log.
    r.tab("aparelhos")
    assert pg.locator("[data-devedit], [data-dev]").count() == 0
    r.click(f'[data-rodev="{devs["Epson 1"]}"]')
    pg.fill("#rl_t", "Tinta magenta acabando")
    r.click(f'[data-rlg="{devs["Epson 1"]}"]')
    assert "Anotação de Ivo: Tinta magenta acabando" in pg.inner_text("#mdb")
    r.click("#dn_no")

    # Estoque: material com saldo, entrada, uso ligado à impressora, mínimo e saldo insuficiente.
    r.tab("estoque")
    pg.fill("#st_n", "Tinta preta")
    pg.fill("#st_q", "2")
    pg.select_option("#st_u", "L")
    pg.fill("#st_m", "1")
    r.click("#st_add")
    mat = pg.evaluate("Object.keys(state.stock)[0]")
    assert "2 L" in pg.inner_text("#app")
    r.click(f'[data-stin="{mat}"]')
    pg.fill("#sm_q", "3")
    pg.fill("#sm_note", "Compra")
    r.click("#sm_ok")
    r.click(f'[data-stout="{mat}"]')
    pg.fill("#sm_q", "4.5")
    pg.select_option("#sm_dev", devs["HP 2"])
    r.click("#sm_ok")
    m = pg.evaluate(f"state.stock['{mat}']")
    assert m["qty"] == 0.5 and m["moves"][-1]["dev"] == devs["HP 2"] and m["moves"][-1]["k"] == "out", m
    assert "Abaixo do mínimo" in pg.inner_text("#app")
    r.click(f'[data-stout="{mat}"]')
    pg.fill("#sm_q", "1")
    r.click("#sm_ok")
    assert "Saldo insuficiente" in toast(r)
    r.click("#dn_no")
    r.click(f'[data-stin="{mat}"]')
    pg.fill("#sm_q", "4")
    r.click("#sm_ok")
    # Mais materiais, com usos espalhados pelos últimos dias (histórico gravado direto, como se fosse antigo).
    for name, q, unit, mn in [("Papel A4", "40", "folha", "10"), ("Tinta ciano", "1", "L", "1")]:
        pg.fill("#st_n", name)
        pg.fill("#st_q", q)
        pg.select_option("#st_u", unit)
        pg.fill("#st_m", mn)
        r.click("#st_add")
    pg.evaluate("""(async () => {
      const day = 24 * 60 * 60 * 1000, now = Date.now();
      for (const m of Object.values(state.stock)) {
        const moves = [{ t: now - 29 * day, k: 'in', q: 60, by: state.uid, note: 'Saldo inicial' }];
        let qty = 60;
        for (const [ago, q] of [[25, 3], [20, 5], [14, 2], [9, 6], [5, 4], [2, 3], [1, 5]]) { moves.push({ t: now - ago * day, k: 'out', q, by: state.uid }); qty -= q; }
        if (m.name === 'Tinta ciano') { moves.push({ t: now - 3600e3, k: 'out', q: qty - 0.5, by: state.uid }); qty = 0.5; }
        if (m.name === 'Tinta preta') { moves.push({ t: now - 3600e3, k: 'out', q: qty - 20, by: state.uid }); qty = 20; }
        await doc('stock/' + m.id).update({ moves, qty, created: now - 29 * day });
        state.stock[m.id] = { ...m, moves, qty, created: now - 29 * day };
      }
    })()""")
    r.tab("agenda")
    r.tab("estoque")
    levels = pg.evaluate("Object.fromEntries(materials().map(m => [m.name, stockLevel(m)]))")
    assert levels == {"Papel A4": "ok", "Tinta ciano": "urgent", "Tinta preta": "watch"}, levels
    kpis = pg.eval_on_selector_all(".kpi-grid .kpi-tile", "e => e.map(x => x.innerText.replace(/\\s+/g, ' ').trim())")
    assert kpis == ["3 materiais", "1 para repor", "1 em atenção", "23 usos em 30 dias"], kpis
    names = lambda: pg.eval_on_selector_all(".material:not([hidden]) .material-name", "e => e.map(x => x.textContent)")
    assert names() == ["Tinta ciano", "Tinta preta", "Papel A4"], names()  # mais urgentes primeiro
    r.shot("estoque")
    r.click('[data-stf="need"]')
    assert names() == ["Tinta ciano"], names()
    r.click('[data-stf="all"]')
    pg.fill("#stf_q", "tinta")
    assert names() == ["Tinta ciano", "Tinta preta"], names()
    pg.fill("#stf_q", "")
    papel = pg.evaluate("materials().find(m => m.name === 'Papel A4').id")
    r.click(f'[data-sthist="{papel}"]')
    assert "saldo 32 folha" in pg.inner_text("#mdb"), pg.inner_text("#mdb")  # saldo após cada movimento
    pg.fill("#sh_min", "35")
    r.click("#sh_min_ok")
    assert pg.evaluate(f"state.stock['{papel}'].min") == 35
    r.shot("estoque-detalhes", "#mdb")
    r.click("#dn_no")
    r.logout()

    # Administradora: cargo de fábrica Impressão com a periódica "Reabastecer Tinta" — cria para as 2 impressoras.
    r.login("anaadm")
    r.tab("empresa")
    assert pg.locator("#cp_n_impressao").count() == 0  # saiu da aba Empresa
    r.click('#emp-cargos [data-go="tmodels#tc-periodicas"]')
    card = pg.locator("#tc-periodicas .set-card", has_text="Reabastecer Tinta")
    assert "Impressão" in card.inner_text() and "2 sem" in card.inner_text(), card.inner_text()
    pg.fill("#cp_n_impressao", "15")
    pg.select_option("#cp_u_impressao", "d")
    pg.select_option("#cp_d_impressao", "15")
    assert pg.input_value("#cp_e_impressao") == ivo
    r.click('[data-cgper="impressao"]')
    r.wait(400)
    assert "2 tarefas periódicas criadas" in toast(r), toast(r)
    per = pg.evaluate("allTasks().filter(t => t.preset === 'Reabastecer Tinta')")
    assert len(per) == 2 and {t["dev"] for t in per} == {devs["Epson 1"], devs["HP 2"]}, per
    assert all(t["emp"] == ivo and t["rec"] == {"n": 15, "u": "d"} and t["prio"] == "alta" for t in per), per
    assert pg.evaluate("state.company.probRec.Impressora['Reabastecer Tinta']") == {"n": 15, "u": "d"}
    assert "Todos já têm a tarefa" in pg.inner_text("#tc-periodicas .set-card:has-text('Reabastecer Tinta')")
    r.shot("empresa-cargo-impressao")
    r.logout()

    # Ivo: as duas entram na agenda; conclui uma informando a tinta usada (sai do estoque, ligada à tarefa e impressora).
    r.login("ivo")
    r.wait(500)
    per = pg.evaluate("allTasks().filter(t => t.preset === 'Reabastecer Tinta')")
    assert all(t["status"] == "agendada" for t in per), [t["status"] for t in per]
    first = min(per, key=lambda t: t["start"])
    r.tab("agenda")
    r.click(f'[data-a="iniciar"][data-i="{first["id"]}"]')
    r.click(f'.agenda-side [data-a="concluir"][data-i="{first["id"]}"]')
    pg.select_option("#dn_mat", mat)
    pg.fill("#dn_q", "0.5")
    pg.fill("#dn_t", "Tinta reabastecida.")
    r.click("#dn_ok")
    r.wait(400)
    m = pg.evaluate(f"state.stock['{mat}']")
    assert m["qty"] == 19.5 and m["moves"][-1]["task"] == first["id"] and m["moves"][-1]["dev"] == first["dev"], m
    nxt = pg.evaluate(f"allTasks().find(t => t.series === '{first['id']}')")
    assert nxt and nxt["status"] == "programada" and nxt["emp"] == ivo, nxt
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def email_confirmation_flow(browser, shots_dir):
    """Tela "Confirme seu e-mail" (após o cadastro) e a página confirmado.html (link do e-mail)."""
    ctx = browser.new_context(viewport={"width": 420, "height": 900}, locale="pt-BR")
    pg = ctx.new_page()
    r = Run(pg, shots_dir / "email" if shots_dir else None)
    if r.shots_dir:
        r.shots_dir.mkdir(exist_ok=True)
    pg.goto(INDEX)
    pg.wait_for_selector("#a_go")
    pg.evaluate("showConfirmEmail('nova@teste.com')")
    txt = r.shot("confirme-email")
    assert "Confirme seu e-mail" in txt and "nova@teste.com" in txt, txt
    r.click("#a_back")
    assert pg.input_value("#a_e") == "nova@teste.com"

    # Celular: recarregar a página (puxar para atualizar / aba descartada) não apaga o cadastro (só a senha).
    if not pg.query_selector("#a_n"):
        r.click("#a_mode")
    for sel, v in [("#a_n", "Maria"), ("#a_u", "maria"), ("#a_e", "maria@teste.com"), ("#a_p", "segredo1")]:
        pg.fill(sel, v)
    pg.evaluate("renderLoggedOut()")  # redesenho da mesma tela mantém tudo, inclusive a senha
    assert pg.input_value("#a_p") == "segredo1" and pg.input_value("#a_n") == "Maria"
    pg.reload()
    pg.wait_for_selector("#a_n")
    assert [pg.input_value(s) for s in ("#a_n", "#a_u", "#a_e", "#a_p")] == ["Maria", "maria", "maria@teste.com", ""]
    assert "segredo1" not in (pg.evaluate("sessionStorage.getItem('tm_draft')") or "")
    assert pg.evaluate("getComputedStyle(document.documentElement).overscrollBehaviorY") == "none"
    pg.fill("#a_p", "123456")
    pg.check("#a_k")
    r.click("#a_go")
    pg.wait_for_selector("#ob_cn")
    assert pg.evaluate("sessionStorage.getItem('tm_draft')") is None  # cadastro feito: rascunho apagado
    # Criar empresa: o rascunho volta após recarregar (e o CEP refaz a busca de cidade/UF).
    pg.fill("#ob_cn", "Empresa Rascunho")
    r.fill_address(num="42")
    pg.reload()
    pg.wait_for_selector("#ob_cn")
    pg.wait_for_function("document.querySelector('#ob_cid').value === 'São Paulo'")
    assert pg.input_value("#ob_cn") == "Empresa Rascunho" and pg.input_value("#ob_num") == "42"
    r.click("#ob_create")
    pg.wait_for_selector("#cs_done")
    assert pg.evaluate("sessionStorage.getItem('tm_draft')") is None

    page = (ROOT / "confirmado.html").as_uri()
    pg.goto(page + "#access_token=abc&refresh_token=def&type=signup")
    pg.wait_for_selector("#c_enter")
    txt = r.shot("email-confirmado")
    assert "E-mail confirmado!" in txt, txt
    assert "access_token" not in pg.url  # tokens saem da barra de endereço
    r.click("#c_enter")
    pg.wait_for_selector("#a_go")  # volta para o sistema (tela de login)

    pg.goto(page + "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired")
    pg.wait_for_selector("#c_go")
    txt = r.shot("link-expirado")
    assert "Link inválido ou expirado" in txt, txt
    r.click("#c_go")
    assert "e-mail válido" in pg.inner_text("#c_m")
    assert not r.errors, r.errors
    ctx.close()
    return len(r.shots)


def device_status(r, did):
    return r.pg.evaluate(f"JSON.parse(localStorage.getItem('tm_db_v1'))['devices/{did}'].status")


def toast(r):
    return r.pg.inner_text("#toast")


def layout(r):
    """Organização salva dos aparelhos da funcionária, simplificada para comparação."""
    ws = r.pg.evaluate("Object.entries(JSON.parse(localStorage.getItem('tm_db_v1')))"
                       ".find(([k, v]) => k.startsWith('profiles/') && v.role === 'func')[1].ws")
    out = []
    for x in ws.get("layout") or []:
        out.append(("group", x["name"], x["items"]) if x["type"] == "group" else ("dev", x["id"]))
    return out


def drag(r, src, dst, fy=0.5, fx=0.5):
    """Arrasta com o mouse de `src` até `dst` (fy: fração da altura; negativo = px a partir de baixo)."""
    pg = r.pg
    s = pg.locator(src).first.bounding_box()
    d = pg.locator(dst).first.bounding_box()
    y = d["y"] + d["height"] + fy if fy < 0 else d["y"] + d["height"] * fy
    pg.mouse.move(s["x"] + s["width"] / 2, s["y"] + min(30, s["height"] / 2))
    pg.mouse.down()
    pg.mouse.move(d["x"] + d["width"] * fx, y, steps=15)
    pg.mouse.up()
    r.wait(250)


def extra_flows(r):
    """Fluxos complementares: arrasto com mouse, conta, categorias, troca de conta, temas/desktop."""
    pg = r.pg
    ana_id = r.uid_of("ana@teste.com")
    bruno_id = r.uid_of("bruno@teste.com")
    # Bruno pede mais uma tarefa para Ana.
    r.click("#nfab")
    pg.fill("#f_t", "Configurar VPN")
    pg.fill("#f_d", "Acesso remoto")
    pick_emp(pg, ana_id)
    r.click("#f_go")
    r.logout()

    # Ana arrasta o cartão com o mouse até 14:00.
    r.login("ana@teste.com")
    vpn = pg.get_attribute(".strip [data-tid]", "data-tid")
    pg.select_option(f'.dsel[data-i="{vpn}"]', "45")
    r.wait()
    pg.set_viewport_size({"width": 420, "height": 2000})  # cartão e horário visíveis ao mesmo tempo
    r.wait()
    slot = pg.locator(f'.slot[data-t="{ms(14)}"]')
    handle = pg.locator(f'.strip [data-tid="{vpn}"] .drag-row').bounding_box()
    pg.mouse.move(handle["x"] + 20, handle["y"] + 10)
    pg.mouse.down()
    target = slot.bounding_box()
    pg.mouse.move(target["x"] + 40, target["y"] + 10, steps=12)
    pg.mouse.up()
    r.wait(300)
    task = pg.evaluate(f"JSON.parse(localStorage.getItem('tm_db_v1'))['tasks/{vpn}']")
    assert task["status"] == "agendada" and task["start"] == ms(14), task
    pg.set_viewport_size({"width": 420, "height": 900})

    # Horário de trabalho: validação e reagendamento do que ficar fora da jornada.
    r.menu("folgas")
    pg.fill("#p_s", "08:00")
    pg.fill("#p_e", "07:00")
    r.click("#wh_go")
    assert toast(r) == "A saída precisa ser depois da entrada.", toast(r)
    pg.fill("#p_e", "14:30")
    pg.fill("#p_bs", "15:00")
    pg.fill("#p_be", "15:30")
    r.click("#wh_go")
    assert toast(r) == "O almoço precisa ficar dentro do horário de trabalho.", toast(r)
    pg.fill("#p_bs", "11:30")
    pg.fill("#p_be", "12:30")
    r.click("#wh_go")
    r.wait(300)
    assert toast(r) == "Horário de trabalho salvo.", toast(r)
    prof = pg.evaluate("Object.entries(JSON.parse(localStorage.getItem('tm_db_v1'))).find(([k, v]) => k.startsWith('profiles/') && v.role === 'func')[1]")
    assert (prof["start"], prof["end"], prof["bs"], prof["be"]) == ("08:00", "14:30", "11:30", "12:30"), prof
    task = pg.evaluate(f"JSON.parse(localStorage.getItem('tm_db_v1'))['tasks/{vpn}']")
    assert task["status"] == "agendada" and task["start"] == ms(9), task  # 14:00–14:45 não cabe mais
    assert any("horário de trabalho alterado" in h["x"] for h in task["hist"]), task["hist"]
    r.shot("horario-trabalho")

    # Troca de senha e de e-mail; login com os novos dados.
    r.menu("perfil")
    pg.fill("#pw_c", "errada")
    pg.fill("#pw_n", "abcdef")
    r.click("#pw_go")
    r.wait(400)
    assert toast(r) == "Senha atual incorreta.", toast(r)
    pg.fill("#pw_c", "123456")
    pg.fill("#pw_n", "abcdef")
    r.click("#pw_go")
    r.wait(400)
    assert toast(r) == "Senha alterada.", toast(r)
    pg.fill("#em_n", "bruno@teste.com")
    pg.fill("#em_p", "abcdef")
    r.click("#em_go")
    r.wait(400)
    assert toast(r) == "Este e-mail já está em uso.", toast(r)
    pg.fill("#em_n", "ana2@teste.com")
    pg.fill("#em_p", "abcdef")
    r.click("#em_go")
    r.wait(400)
    assert toast(r) == "E-mail alterado.", toast(r)
    r.logout()
    pg.fill("#a_e", "ana@teste.com")
    pg.fill("#a_p", "abcdef")
    r.click("#a_go")
    r.wait(400)
    assert "incorretos" in pg.inner_text("#a_m")
    r.login("ana2@teste.com", "abcdef")

    # Categoria com ícone PNG: cria e exclui (administrador, aba Empresa).
    r.logout()
    r.login("carlos@teste.com")
    r.tab("empresa")
    pg.fill("#wc_n", "Roteador")
    pg.set_input_files("#wc_f", files=[{"name": "r.png", "mimeType": "image/png", "buffer": PNG_1PX}])
    r.click("#wc_add")
    r.wait(300)
    assert pg.locator('#cat-sec .set-item', has_text="Roteador").locator('img.cat-mark').count() == 1
    r.click('[data-cdel="Roteador"]')
    r.click("#cd_ok")
    assert pg.locator('[data-cat="Roteador"]').count() == 0
    r.logout()
    r.login("ana2@teste.com", "abcdef")

    # Novo aparelho pela Área de Trabalho.
    r.tab("workstation")
    r.click('[data-wst="new"]')
    pg.select_option("#dv_a", "Computador")
    pg.fill("#dv_n", "PC Caixa")
    pg.fill("#dv_i", "10.0.0.5")
    r.click("#dv_add")
    assert pg.locator("[data-dev]").count() == 2
    hp = pg.get_attribute('.device-card:has-text("HP Recepção")', "data-did")
    pc = pg.get_attribute('.device-card:has-text("PC Caixa")', "data-did")

    # Organização dos aparelhos: começa com um grupo por categoria.
    heads = pg.eval_on_selector_all("#dv_board .dev-group h3", "e => e.map(x => x.textContent)")
    assert heads == ["⠿🖨️ Impressora (1)", "⠿💻 Computador (1)"], heads
    pg.set_viewport_size({"width": 420, "height": 2400})
    r.wait()
    card = lambda did: f'.device-card[data-did="{did}"]'
    drag(r, card(hp), "#dv_board", fy=-15)          # solta fora dos grupos
    assert layout(r) == [("group", "Computador", [pc]), ("dev", hp)], layout(r)
    drag(r, card(pc), "#dv_board", fy=-15)
    assert layout(r) == [("dev", hp), ("dev", pc)], layout(r)
    drag(r, card(pc), card(hp), fy=0.5)             # sobre outro aparelho: cria grupo
    assert "Grupo criado" in pg.inner_text("#mdb")
    pg.fill("#gr_n", "Rede")
    r.click("#gr_ok")
    assert layout(r) == [("group", "Rede", [hp, pc])], layout(r)
    drag(r, card(pc), card(hp), fy=0.1)             # borda de cima: reordena dentro do grupo
    assert layout(r) == [("group", "Rede", [pc, hp])], layout(r)
    r.click("[data-grename]")
    pg.fill("#gr_n", "Rede local")
    pg.keyboard.press("Enter")
    r.wait()
    assert layout(r) == [("group", "Rede local", [pc, hp])], layout(r)
    r.click("[data-gungroup]")
    assert layout(r) == [("dev", pc), ("dev", hp)], layout(r)
    drag(r, card(hp), card(pc), fy=0.1)             # reordena aparelhos soltos
    assert layout(r) == [("dev", hp), ("dev", pc)], layout(r)
    drag(r, card(pc), card(hp), fy=0.5)
    r.click("#dn_no")                               # mantém o nome sugerido
    assert layout(r) == [("group", "Grupo 1", [hp, pc])], layout(r)
    r.shot("ws-grupos")

    # Aparelho novo entra no fim; o grupo pode ser arrastado para depois dele.
    r.click('[data-wst="new"]')
    pg.select_option("#dv_a", "Computador")
    pg.fill("#dv_n", "Lixo")
    pg.fill("#dv_i", "10.0.0.9")
    r.click("#dv_add")
    lixo = pg.get_attribute('.device-card:has-text("Lixo")', "data-did")
    order = pg.eval_on_selector_all("#dv_board > *", "e => e.map(x => x.className)")
    assert order == ["dev-group", "device-grid loose"], order  # novo aparelho aparece solto, no fim
    gid = pg.get_attribute("#dv_board .dev-group", "data-gid")
    drag(r, f'.dev-group[data-gid="{gid}"] .dev-group-head h3', card(lixo), fy=0.9)
    assert layout(r) == [("dev", lixo), ("group", "Grupo 1", [hp, pc])], layout(r)
    pg.set_viewport_size({"width": 420, "height": 900})

    # Exclusão com confirmação (e o aparelho some da organização).
    r.menu("wcfg")
    r.click(f'[data-ddel="{lixo}"]')
    assert pg.inner_text(f'[data-ddel="{lixo}"]') == "Confirmar exclusão"
    r.click(f'[data-ddel="{lixo}"]')
    assert pg.locator(f'[data-ddel="{lixo}"]').count() == 0
    assert layout(r) == [("group", "Grupo 1", [hp, pc])], layout(r)

    # Trocar de conta pelo menu (sem senha).
    r.click("#mnb")
    r.click('[data-sw="1"]')
    r.click(f'#mn_b [data-acc="{bruno_id}"]')
    pg.wait_for_selector('nav [data-tab="equipe"]')
    assert r.tabs() == ["Agenda", "Tarefas", "Equipe", "Aparelhos"], r.tabs()
    # Aba Aparelhos do solicitante: agrupada por categoria; só as categorias se movem.
    r.tab("aparelhos")
    heads = lambda: pg.eval_on_selector_all("#cat_board .dev-group h3", "e => e.map(x => x.textContent)")
    assert heads() == ["⠿🖨️ Impressora (1)", "⠿💻 Computador (1)"], heads()
    assert pg.locator(".dv-handle, [data-grename], [data-gungroup]").count() == 0
    pg.set_viewport_size({"width": 420, "height": 2000})
    r.wait()
    ana_layout = layout(r)
    drag(r, card(hp), card(pc), fy=0.5)              # aparelho não se move
    assert heads() == ["⠿🖨️ Impressora (1)", "⠿💻 Computador (1)"], heads()
    drag(r, '.dev-group[data-gid="Computador"] .group-handle', '.dev-group[data-gid="Impressora"]', fy=0.1)
    assert heads() == ["⠿💻 Computador (1)", "⠿🖨️ Impressora (1)"], heads()
    order = pg.evaluate("Object.entries(JSON.parse(localStorage.getItem('tm_db_v1')))"
                        ".find(([k, v]) => k.startsWith('profiles/') && v.ws?.cargo === 'atendimento')[1].devCatOrder")
    assert order == ["Computador", "Impressora"], order
    assert layout(r) == ana_layout  # organização da funcionária não muda
    pg.set_viewport_size({"width": 420, "height": 900})
    r.shot("aparelhos-solicitante")

    # Manutenção cancelada: os registros dela saem do log do aparelho e ele volta a Operacional.
    pc_card = f'.device-card[data-did="{pc}"]'
    assert device_status(r, pc) == "Operacional"
    log_of = lambda: r.pg.evaluate(f"JSON.parse(localStorage.getItem('tm_db_v1'))['devices/{pc}'].log.map(h => h.x)")
    log_before = log_of()
    r.click("#nfab")
    pick_dev(pg, pc)
    r.wait()
    pick_emp(pg, ana_id)
    pg.fill("#f_t", "Teclado falhando")
    pg.fill("#f_d", "Teclas não respondem")
    r.click("#f_go")
    assert device_status(r, pc) == "Inoperante"
    assert "status: inoperante" in pg.inner_text(pc_card)
    r.tab("tarefas")
    r.click('[data-tf="ativas"]')
    tid = pg.eval_on_selector_all("[data-tid]", "e => e.find(x => x.textContent.includes('Teclado')).dataset.tid")
    assert any("Teclado" in x for x in log_of())
    r.click(f'[data-a="cancelar"][data-i="{tid}"]')
    assert device_status(r, pc) == "Operacional"
    assert log_of() == log_before, log_of()  # nenhum registro da tarefa cancelada
    # Já iniciada (Em manutenção) e cancelada: idem, e uma anotação manual no meio fica.
    pg.evaluate(f"""(async () => {{
      const id = '{pc}';
      await createTasks({{ title: 'Fonte queimada', desc: '', prio: 'alta', emps: [state.uid], link: {{ dev: id, devName: 'x', devArea: 'Computador', tipo: 'manutencao' }} }});
      const t = allTasks().find(x => x.title === 'Fonte queimada');
      await markDeviceStarted(t);
      await addDeviceLog(id, 'Anotação: cheiro de queimado');
      await commitTask(t.id, {{ status: 'cancelada' }}, 'Cancelada');
      await releaseDevice(state.tasks[t.id], 'cancelar');
    }})()""")
    r.wait()
    assert device_status(r, pc) == "Operacional"
    assert log_of() == log_before + ["Anotação: cheiro de queimado"], log_of()

    # Tema escuro e layout de desktop (capturas para revisão visual).
    r.menu("perfil")
    r.click('[data-th="dark"]')
    r.tab("agenda")
    r.shot("escuro-agenda")
    pg.set_viewport_size({"width": 1280, "height": 900})
    r.shot("desktop-agenda")
    r.menu("perfil")
    r.click('[data-th="light"]')


if __name__ == "__main__":
    main()
