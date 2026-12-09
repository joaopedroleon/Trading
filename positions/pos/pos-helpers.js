/* ⛔ **O veículo do sleeve NÃO entra na chave** — a linha consolidada é UMA (04/11/2026).
   Chegou a entrar, para separar Class N de Class I, e a mesa pediu o contrário: na visão
   consolidada a posição é uma só e o detalhe por veículo vive na auxiliar. O backend consolida
   antes (ver `_AGG_KEYS`), então aqui não há duas linhas para distinguir. */
function rowKey(r) {
  return [r.group, r.trader, r.instrument_reference, r.area, r.subarea, r.strategy, r.maturity].join('||');
}

/* ── Chave da MARRETA de quantidade/#PL ──────────────────────────────────────────────
   ☠️ **No modo "por fundo" a marreta é DO FUNDO, e por isso a chave leva o fundo.**
   O `rowKey` não o contém (de propósito: a linha do livro é uma só), então as sintéticas
   dos dois blocos compartilhavam a chave da principal — editar a "Qtd operada" de UM fundo
   gravava a marreta do LIVRO INTEIRO, que no re-render voltava rateada pelos dois blocos: o
   número digitado nunca aparecia na célula e os dois fundos mudavam juntos. Lia-se como
   "não deixa alterar" (mesa, 09/11/2026).
   ⚠️ O prefixo `FS|` separa os dois espaços: marreta do livro (visao Consolidado) e
   marreta por fundo (visao Por fundo) convivem nos MESMOS mapas sem se misturar — e por
   isso são limpas juntas na troca de aba. **Uma não vaza para a outra**: o que a mesa
   marreta no bloco de um fundo vale naquele bloco (e nos nets/checks dele), e o Consolidado
   continua mostrando o livro como o backend o entrega, com a marreta do livro por cima.
   O PREÇO fica fora disto — é por INSTRUMENTO (`instKey`) e, quando deriva #PL, grava na
   chave do LIVRO para descer rateado a todos os blocos (ver `posPriceApplyEdit`). */
function ovrKey(r) {
  return r._fundSplit ? `FS|${r._fsFund}|${rowKey(r)}` : rowKey(r);
}

// Quantidades EFETIVAS de um SWAP (a "qtd" É o DV01) aplicando as marretas de abertura/
// operada/dv01-total — MESMA regra da tabela de Posição (pos-render). Usado também pelo PnL
// para refletir a marreta no ESTOQUE (=DV01 de abertura × Δtaxa) e na qtd exibida.
function swapEffQty(r) {
  const k = rowKey(r);
  const opening = swapOpeningOverrides.has(k) ? swapOpeningOverrides.get(k) : (r.opening_qty ?? 0);
  const traded  = swapTradedOverrides.has(k)  ? swapTradedOverrides.get(k)  : (r.traded_qty ?? 0);
  const final   = swapDv01Overrides.has(k)    ? swapDv01Overrides.get(k)    : (opening + traded);
  return { opening, traded, final };
}

/* ── Valores EFETIVOS de UMA linha da tabela de Posição — fonte única ─────────────────
   Extraído VERBATIM do `renderTable` (pos-render.js) quando o resumo "net por grupo de
   ativo" (a tira abaixo da tabela) passou a precisar do MESMO número que a coluna #PL
   imprime. Duas implementações divergiriam na 1ª marreta, e em SILÊNCIO — e o resumo mora
   colado na tabela que ele soma, então a divergência seria lida como erro de conta.
   Devolve quantidades + #PL/DV01 já com as marretas de QUANTIDADE aplicadas
   (abertura/operada/DV01 do SWAP).
   ⚠️ A marreta DIRETA de #PL (`plOverrides`) NÃO entra aqui: ela é do #PL e não escala o
   DV01 (a célula de DV01 continua mostrando o derivado da quantidade). Quem quer o número
   COMO A COLUNA MOSTRA chama `effectiveRowPl`. */
function effectiveRowValues(r) {
  /* ☠️ **Linha SINTÉTICA do split por fundo (pos-fundsplit.js) já chega EFETIVA.**
     Não se pode reaplicar marreta aqui: a do LIVRO entrou lá UMA vez, pela proporção do
     fundo (reaplicá-la daria o valor CHEIO em CADA bloco, o dobro do livro, sem erro
     nenhum), e a marreta DO FUNDO — que é keyed por `ovrKey`, com o fundo dentro — também
     já foi lida lá, porque é ela que manda nas quantidades, no DV01 e no #PL rateado.
     O `_fsQtyOvr` existe só para o ★ e para quem pergunta "esta linha está marretada?". */
  if (r._fundSplit) {
    return { isSwap: r.swap_detail != null, qtyOvr: !!r._fsQtyOvr,
             opening: r.opening_qty, traded: r.traded_qty, final: r.final_qty,
             dv01: r.usd_dv01, pl: r.pl, plType: r.pl_type };
  }
  const isSwap     = r.swap_detail != null;
  const k          = rowKey(r);
  const nav        = r.nav ?? (posDataByTab[activeTraderTab] ?? positionsData)?.traders?.[r.trader];
  const hasOpenOvr = swapOpeningOverrides.has(k);
  const hasTrdOvr  = swapTradedOverrides.has(k);
  const hasDv01Ovr = isSwap && swapDv01Overrides.has(k);
  const qtyOvr     = hasOpenOvr || hasTrdOvr || hasDv01Ovr;
  const opening    = hasOpenOvr ? swapOpeningOverrides.get(k) : r.opening_qty;
  const traded     = hasTrdOvr  ? swapTradedOverrides.get(k)  : r.traded_qty;
  const final      = hasDv01Ovr ? swapDv01Overrides.get(k)                  // marreta de DV01 domina
                   : (qtyOvr || isSwap) ? (opening ?? 0) + (traded ?? 0)
                   : r.final_qty;

  // #PL de partida: o do backend, OU — se a opção tem marreta de delta (área "Análise de
  // Opções") — o recomposto com o delta efetivo. Ver `optPlFromDelta`.
  const basePl = optPlFromDelta(r);

  let dv01, pl, plType;
  if (isSwap) {                        // SWAP: a "qtd" É o DV01 — marreta direta OU abertura+operada
    dv01   = final || null;
    pl     = (dv01 != null && nav) ? dv01 * 10_000 / nav : basePl;
    plType = dv01 != null ? 'nominal' : r.pl_type;
  } else if (qtyOvr && r.final_qty) {  // linha normal marretada: escala linear pela nova qtd
    const ratio = final / r.final_qty;
    dv01   = r.usd_dv01 != null ? r.usd_dv01 * ratio : null;
    pl     = basePl     != null ? basePl     * ratio : basePl;
    plType = r.pl_type;
  } else {                             // sem override (ou final_qty=0): valores do backend
    dv01   = r.usd_dv01;
    pl     = basePl;
    plType = r.pl_type;
  }
  return { isSwap, qtyOvr, opening, traded, final, dv01, pl, plType };
}

/* #PL EFETIVO — exatamente o número que a coluna #PL imprime: a marreta direta
   (`plOverrides`, sempre fração do NAV) domina; senão o derivado das marretas de
   quantidade. `eff` é opcional, só p/ não recalcular quem já tem. */
function effectiveRowPl(r, eff) {
  /* Sintética do split por fundo: a marreta DIRETA de #PL é lida na chave COM o fundo
     (`ovrKey`) — é o #PL daquele bloco, fração do NAV daquele fundo. A marreta de #PL do
     LIVRO não entra aqui de novo: ela já desceu rateada pelo `buildFundSplitRows`. */
  if (r._fundSplit) {
    const ovFs = plOverrides.get(ovrKey(r));
    if (ovFs !== undefined) return { pl: ovFs, type: 'pct' };
    const e = eff || effectiveRowValues(r);
    return { pl: e.pl, type: e.plType };
  }
  const ov = plOverrides.get(rowKey(r));
  if (ov !== undefined) return { pl: ov, type: 'pct' };
  const e = eff || effectiveRowValues(r);
  return { pl: e.pl, type: e.plType };
}

/* ── Fonte única de preço/delta efetivos (por instrumento) ───────────────── */
// Identidade do instrumento p/ marreta — independe de trader/aba (mesmo ticker → mesma marreta).
// Referências "família" (FX forwards p/ value date; SWAPs por tenor) repetem a MESMA ref em
// vencimentos diferentes → o maturity faz parte da identidade. Já um ticker único (ex.: futuro
// "ODF31 Comdty") identifica sozinho — e o JRS às vezes traz maturity inconsistente para ele
// (null p/ um trader, data p/ outro); incluir maturity aí quebraria a marreta compartilhada.
function instKey(r) {
  const ref = r.instrument_reference;
  if (!ref) return (r.instrument_name || '') + '||' + (r.maturity || '');
  const isFamily = r.is_fx || ref.startsWith('SWAP') || ref.includes('/');
  return isFamily ? ref + '||' + (r.maturity || '') : ref;
}
/* ── Vencimento de OPÇÃO para AGRUPAR/EXIBIR ─────────────────────────────────
   ☠️ `r.maturity` vem do JRS (posição de ABERTURA). Opção **aberta hoje**, sem posição
   D-1 em nenhum fundo, não tem linha JRS — e o JDS (boletas) não traz maturity. Resultado:
   `maturity: null` justamente nas opções que a mesa acabou de operar (medido em 27/08/2026:
   3 das 5 USDBRL do EMota, todas `_260930`). Agrupar por vencimento com esse buraco jogaria
   as opções do dia num balde "Sem vencimento" — que é como pareceria quebrado.
   O nome carrega a data nos dois padrões que o `classify.py` reconhece:
     • FX / DOL BMF  `CUSDBRL_5.25_260930`  → sufixo `_AAMMDD`
     • ação US       `EWZ US 09/04/26 C36`  → token `MM/DD/AA`
   ⚠️ Derivar é SÓ para exibir/agrupar — não vira `r.maturity`. O `maturity` participa do
   `rowKey`/`instKey` (identidade de linha e de marreta) e do agregado do backend; reescrevê-lo
   mudaria agrupamento de posição e P&L. Quem consome recebe `derived: true` e a tela marca.
   Janela de século: `AA` < 70 → 20AA. Opção listada não tem vencimento em 1970.            */
function optMaturity(r) {
  const raw = r.maturity;
  if (raw) return { iso: String(raw).slice(0, 10), derived: false };
  const name = r.instrument_name || '';
  let m = name.match(/_(\d{2})(\d{2})(\d{2})\s*$/);          // ..._AAMMDD
  if (m) return { iso: `${_optYY(m[1])}-${m[2]}-${m[3]}`, derived: true };
  m = name.match(/(?:^|[^\d])(\d{2})\/(\d{2})\/(\d{2})(?!\d)/);   // MM/DD/AA
  if (m) return { iso: `${_optYY(m[3])}-${m[1]}-${m[2]}`, derived: true };
  return { iso: null, derived: false };
}
function _optYY(yy) { const n = Number(yy); return String(n < 70 ? 2000 + n : 1900 + n); }

/* Chave de ORDENAÇÃO por vencimento — SÓ para ordenar, nunca exibida.
   Estende o `optMaturity` com o padrão de FUTURO da BBG (`... Jan29`, `... Oct26`), que ele
   de propósito não cobre: ali o nome dá o MÊS do contrato, não o dia, e devolver um dia
   inventado ("01/01/2029" para o ODF29) seria mentira numa coluna de vencimento. Para
   ORDENAR o mês basta, e é o que separa `Jan29` de `Jan31` na mesma sub-área.
   Mesma origem do buraco de sempre: `maturity` vem do JRS (abertura) e o JDS não traz — o
   contrato ABERTO HOJE chega sem vencimento (medido em 27/08/2026: `ONE-DAY BANK DEP Jan29`,
   `ODF29 Comdty`, era a única linha não-opção sem maturity do EMota). Sem este fallback ele
   ia para o FIM da sub-área, depois do Jan31 — logo na tabela que a mesa lê por vértice.
   Sem vencimento nenhum → `9999`, no fim: é o único lugar onde a linha não atrapalha. */
const _MON3 = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
                jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
function sortMaturityKey(r) {
  const iso = optMaturity(r).iso;
  if (iso) return iso;
  const m = (r.instrument_name || '').match(/(^|[^A-Za-z])([A-Za-z]{3})(\d{2})\s*$/);
  const mon = m && _MON3[m[2].toLowerCase()];
  return mon ? `${_optYY(m[3])}-${mon}-01` : '9999';
}

// CALL → +1, PUT → -1, senão null. Procura em QUALQUER parte do nome (não só no
// fim): há opções cadastradas com CALL/PUT no meio do nome.
function _optTypeSign(name) {
  const n = (name || '').toUpperCase();
  if (n.includes('CALL')) return 1;
  if (n.includes('PUT'))  return -1;
  return null;
}
// Preço efetivo: marreta manual → price_pnl (= BBG live → boleta → D-1, resolvido no backend).
function effectivePrice(r) {
  const k = instKey(r);
  if (priceOverrides.has(k)) return priceOverrides.get(k);
  return r.price_live != null ? r.price_live : r.price_pnl;
}
// Origem do preço p/ exibição/cor.
function priceSrc(r) {
  return priceOverrides.has(instKey(r)) ? 'manual' : (r.price_live_source || null);
}
// Delta efetivo de opção: marreta → option_delta (backend; live p/ DOL via ticker). Normaliza CALL/PUT.
function effectiveDelta(r) {
  const k = instKey(r);
  let d = deltaOverrides.has(k) ? deltaOverrides.get(k) : r.option_delta;
  if (d == null) return null;
  const sign = _optTypeSign(r.instrument_name);
  return sign != null ? sign * Math.abs(d) : d;
}
/* ── #PL de OPÇÃO com marreta de DELTA ──────────────────────────────────────────────
   A marreta de delta mora na aba "Análise de Opções", mas o delta é do INSTRUMENTO
   (`instKey`), não da aba — e a exposição que a mesa lê está na aba do TRADER. Até
   out/2026 a coluna #PL ficava com o `pl` do backend: a linha ganhava a ★ e o número não
   mudava, ou seja a tela dizia "marretado" e mostrava o valor não marretado.

   ⭐ **Não é uma 2ª fórmula — é a MESMA do backend.** Em TODOS os ramos de opção do
   `compute_pl` (positions/pricing/pnl.py) o #PL sai de `opt_nominal_pct × delta`, e o
   `option_nominal_exp` do payload é exatamente esse `opt_nominal_pct` — a exposição
   NOMINAL, que não depende do delta (ela já é a coluna "Nominal" da Análise de Opções).
   Trocar o delta é, portanto, trocar um fator de um produto de dois. Aferido no book de
   20/10/2026 (18 opções, 5 subtipos): `option_nominal_exp × option_delta == pl` em 18/18.

   ⚠️ **Só recompõe `pl_type === 'pct'`.** O 1º ramo do `compute_pl` é o do DV01
   (`usd_dv01 ≠ null → pl = DV01 × 10.000/NAV`, `pl_type: 'nominal'`), que uma opção de
   futuro de SOFR/Euribor alcança — e ali o #PL NÃO é delta × nominal, é risco de taxa.
   Escalar aquilo pelo delta seria inventar unidade. Nessas linhas (nenhuma no book de
   hoje) o #PL segue o backend; a ★ e a Análise de Opções continuam mostrando a marreta.

   ⚠️ **Sem marreta devolve o `pl` do backend INTACTO** — e não `nominal ×
   effectiveDelta`. Os dois coincidem hoje, mas o `effectiveDelta` normaliza o sinal por
   CALL/PUT no NOME e o backend só faz isso no subtipo `dol`: um papel com "PUT" no nome e
   delta positivo na BBG mudaria de SINAL no dia em que ninguém marretou nada. Dia sem
   marreta tem de imprimir o número do servidor. */
function optPlFromDelta(r) {
  if (!r.is_option || !deltaOverrides.has(instKey(r))) return r.pl;
  if (r.pl_type !== 'pct') return r.pl;              // ramo do DV01: #PL não é delta × nominal
  const nom = r.option_nominal_exp, d = effectiveDelta(r);
  return (nom != null && d != null) ? nom * d : r.pl;
}

// Após marretar: re-renderiza a aba ativa e marca as demais carregadas p/ re-render ao abrir (sem refetch).
function _markTabsDirtyAndRerender() {
  for (const tab of TRADER_TABS) if (posDataByTab[tab.id] && tab.id !== activeTraderTab) _dirtyTabs.add(tab.id);
  if (dolarConsolData && Object.keys(dolarConsolData).length) _dirtyTabs.add(DOLAR_CONSOL_TAB_ID);
  if (posDataByTab[DOLAR_TAB_ID]) _dirtyTabs.add(DOLAR_TAB_ID);
  _dirtyTabs.delete(activeTraderTab);
  rerenderActive();
}
// Re-render da aba ativa conforme o tipo (sem refetch; preserva estado de colapso/ocultas).
function rerenderActive() {
  if (activeTraderTab === DOLAR_CONSOL_TAB_ID) { renderDolarConsol(dolarConsolTrader); }
  else if (activeTraderTab === DOLAR_TAB_ID)   {
    if (posDataByTab[DOLAR_TAB_ID]) renderDolarTable(posDataByTab[DOLAR_TAB_ID]);
    // a marreta de delta das opções de DOL também muda a seção direcional (mesma `_dolarInstExp`)
    if (posDataByTab[DOLAR_DIR_KEY] && typeof renderDolarDirecional === 'function') renderDolarDirecional(posDataByTab[DOLAR_DIR_KEY]);
  }
  else if (activeTraderTab === ROLAGEM_TAB_ID) { if (posDataByTab[ROLAGEM_TAB_ID]) renderRolagem(); }
  else { rerenderTables(); if (typeof rerenderPnlValues === 'function') rerenderPnlValues(); }
}

function _hiddenForTab(tabId) {
  if (!hiddenRows[tabId]) hiddenRows[tabId] = new Set();
  return hiddenRows[tabId];
}

/* ⚠️ `currentRenderTab()` e não `activeTraderTab` em TODOS os pontos que leem/escrevem as
   ocultas: fora de um render os dois são iguais, mas o prefetch desenha outras abas em
   background e ali `activeTraderTab` aponta para a aba errada. É a mesma família do id
   duplicado documentada no CLAUDE.md ("a aba DESENHADA não é a aba ATIVA"). */
function hideRow(key) {
  _hiddenForTab(currentRenderTab()).add(key);
  rerenderTables(key);   // só re-renderiza o tbody da seção da linha ocultada
  renderRestoreBtn();
}

function restoreHidden() {
  delete hiddenRows[activeTraderTab];
  rerenderTables();
  renderRestoreBtn();
}

/* ── Linhas EXIBIDAS de uma aba de trader — a MESMA seleção do `rerenderTables` ─────────
   Agregação WDO+UC (se ligada) + filtros de aba ativos. Existe para que quem precise da
   lista do que está na tela (o atalho "Ocultar zeradas") não recopie a regra dos dois
   renders — uma cópia que divergisse ocultaria linha que a tabela nem mostra. O ✕ manual
   (`hiddenRows`) NÃO entra aqui: é a camada de cima, aplicada pelo `renderTable`. */
function tabRowFilter(tabId) {
  const tab        = TRADER_TABS.find(t => t.id === tabId);
  const tabFilters = FILTERS.filter(f => (tab?.filters ?? []).includes(f.id) && activeFilters.has(f.id));
  return r => tabFilters.every(f => f.fn(r));
}
function tabDisplayRows(tabId) {
  const rows = posDataByTab[tabId]?.rows;
  if (!rows) return null;
  return wdoUcAggregated.has(tabId) ? applyWdoUcAggregation(rows) : rows;
}

/* ── Atalho "✕ Ocultar zeradas" — POR TABELA de Posição (set/2026, pedido da mesa) ────
   Vive no título de cada card de Posição (ao lado do ⎘ Copiar), um por seção (grupo ×
   trader) — a mesa quis por trader, não um botão geral na toolbar (a 1ª versão era global e
   saiu no mesmo dia). É o MESMO mecanismo do ✕ de linha (`hiddenRows` da aba), só que de
   uma vez para as linhas exibidas DAQUELA tabela cuja QUANTIDADE FINAL efetiva é zero — a
   posição que zerou no dia (ou que já veio zerada) e continua ocupando linha. Entra pelo
   `↩ Restaurar ocultas` como qualquer outra. A quantidade é a EFETIVA (`effectiveRowValues`,
   marreta de qtd aplicada), para concordar com a coluna Final; em SWAP a "qtd" é o DV01, e
   DV01 zero também some. Linha SIMULADA fica de fora — o ✕ dela remove a simulação, não
   oculta, e o atalho não deve fazer o que o ✕ não faria.
   Quem sabe o que está na tabela é o `renderTable` (pos-render.js): ele calcula as chaves
   zeradas das MESMAS `visibleRows` que pinta e as deixa aqui, por tbody, para o clique —
   nada é recontado fora do render, então botão e tabela nunca discordam. */
const _zeroKeysBySection = new Map();   // tbodyId → [rowKey] zeradas exibidas

const _isZeroQtyRow = r => !r.is_simulated && !(Math.abs(Number(effectiveRowValues(r).final) || 0) > 0);

// Chamado pelo renderTable com as linhas que ele acabou de exibir: guarda as chaves e
// atualiza o botão da seção (some quando não há o que ocultar; diz quantas quando há).
function syncHideZeroBtn(tbodyId, visibleRows) {
  const keys = visibleRows.filter(_isZeroQtyRow).map(rowKey);
  _zeroKeysBySection.set(tbodyId, keys);
  const btn = document.getElementById(tbodyId.replace(/^body_/, 'hidezero_'));
  if (!btn) return;
  btn.textContent   = `✕ Ocultar zeradas (${keys.length})`;
  btn.style.display = keys.length ? '' : 'none';
}

function hideZeroRowsInSection(tbodyId) {
  const keys = _zeroKeysBySection.get(tbodyId) ?? [];
  if (!keys.length) return;
  const hid = _hiddenForTab(currentRenderTab());
  for (const k of keys) hid.add(k);
  rerenderTables(keys[0]);   // só o tbody desta seção (a chave carrega group||trader)
  renderRestoreBtn();
}

/* ── "↩ Restaurar ocultas" POR SEÇÃO (set/2026, pedido da mesa) ────────────────────────
   O restaurar GLOBAL da toolbar saiu: quem oculta numa tabela restaura NAQUELA tabela. O
   `hiddenRows` continua UM Set por aba (o ✕ de linha, o "Ocultar zeradas" e o restaurar do
   snapshot dependem dele) — o que muda por seção é QUAIS chaves pertencem a ela.

   ☠️ **A seção é o CONJUNTO de chaves que ela desenhou, não um PREFIXO da chave.** A 1ª
   versão guardava `${rows[0].group}||${rows[0].trader}||` e filtrava as ocultas por ele, na
   premissa de que uma seção tem um trader só. **Desde que o sleeve do PAbinader passou a
   aparecer intercalado na tabela do PortfolioRF (out/2026), a premissa é falsa** — e o
   efeito era perder linha: medido em 27/10/2026, ocultar o `USD/MXN` do PAbinader na aba do
   PortfolioRF (prefixo gravado `Todos||PortfolioRF||`) deixava o botão em **"(0)" e
   INVISÍVEL**, com a linha fora da tela e sem nenhum caminho de volta — nem o "Restaurar"
   daquela seção a trazia, porque ela não casava o prefixo. A mesa pegou.

   ⭐ Hoje `_sectionKeysByBody` guarda o Set das chaves que o `renderTable` recebeu para
   aquele tbody, e a conta é a interseção com as ocultas da aba. Não depende do FORMATO da
   chave, nem de quantos traders ou grupos a seção mistura.
   ⚠️ `rows` chega já filtrado pelos chips, então uma linha oculta que um chip também esconde
   sai da conta enquanto o chip estiver ligado — e volta a ser restaurável quando ele sair.
   É o comportamento certo: o botão fala do que aquela tabela mostraria. */
const _sectionKeysByBody = new Map();   // tbodyId → Set<rowKey> desenhadas na seção

function _hiddenKeysOfSection(tbodyId) {
  const doSec = _sectionKeysByBody.get(tbodyId);
  if (!doSec || !doSec.size) return [];
  return [..._hiddenForTab(currentRenderTab())].filter(k => doSec.has(k));
}

// Chamado pelo renderTable: carimba as chaves da seção e atualiza o botão (some quando
// não há oculta; diz quantas quando há).
// ⚠️ `rows` é a lista COMPLETA da seção (antes de tirar as ocultas) — é o que permite a
// linha oculta continuar pertencendo à seção e poder voltar.
function syncRestoreBtn(tbodyId, rows) {
  _sectionKeysByBody.set(tbodyId, new Set(rows.map(rowKey)));
  const btn = document.getElementById(tbodyId.replace(/^body_/, 'restore_'));
  if (!btn) return;
  const n = _hiddenKeysOfSection(tbodyId).length;
  btn.textContent   = `↩ Restaurar ocultas (${n})`;
  btn.style.display = n ? '' : 'none';
}

function restoreHiddenInSection(tbodyId) {
  const keys = _hiddenKeysOfSection(tbodyId);
  if (!keys.length) return;
  const hid = _hiddenForTab(currentRenderTab());
  for (const k of keys) hid.delete(k);
  rerenderTables(keys[0]);   // só esta seção
  renderRestoreBtn();        // o global (snapshot) — no positions.html não há botão e ela sai cedo
}

function renderRestoreBtn() {
  const btn = document.getElementById('restoreBtn');
  if (!btn) return;
  const count = _hiddenForTab(currentRenderTab()).size;
  if (count > 0) {
    btn.textContent = `↩ Restaurar ocultas (${count})`;
    btn.style.display = '';
  } else {
    btn.style.display = 'none';
  }
}

/* ── Group order ─────────────────────────────────────────────────────────── */
// ⚠️ 'Todos' passou a ser LISTADO (out/2026). Ele sempre caiu no 99 do `getSections` e
// por isso ficava no fim — o que era o certo enquanto ele era o único grupo da aba.
// Com o sleeve de RF há um 2º card na aba do PortfolioRF, e sem 'Todos' aqui o livro
// do PRÓPRIO PortfolioRF era empurrado para baixo do card do outro trader.
const GROUP_ORDER = ['MM', 'MM Prev', 'MM Allocation', 'Todos', 'RF Offshore'];

/* ── Allocation targets ──────────────────────────────────────────────────── */
// ☠️ O MESMO número vive em `positions/funds.py` (`ALLOC_TARGETS`), servido pelo /navs à
// calculadora de FRA da di.html. Mudar aqui é mudar lá — `tests/test_alloc_targets.py` acusa.
const ALLOC_TARGETS = { EMota: 0.70, ECotrim: 0.60, PAbinader: 0.30, LAguiar: 0.30 };
const ALLOC_TOL     = 0.02;
/* ☠️ **Faixa PRÓPRIA do `Check Qtd`** (09/11/2026, mesa: *"≤ 1pp verde, ≤ 2pp amarelo,
   > 2pp vermelho"*). Não dá para apertar o `ALLOC_TOL` para isso: ele é compartilhado por
   **seis** outros checks (Check #PL, Check Prev, o #PL do dólar, os baldes de câmbio do
   `pos-fxlegs`), e mudar lá apertaria todos de uma vez — nenhum deles foi pedido. Uma
   constante nova é mais barata que um efeito colateral em 6 colunas. */
const RF_QTD_TOL    = 0.01;   // 1pp — rateio da linha entre os fundos (modo Por fundo)

/* Faixa do `Check Qtd`: verde até 1pp, amarelo até 2pp, vermelho além. */
function rfQtdClass(dev) {
  if (dev == null) return '';
  const a = Math.abs(dev);
  if (a <= RF_QTD_TOL)     return 'alloc-ok';
  if (a <= 2 * RF_QTD_TOL) return 'alloc-warn';
  return 'alloc-bad';
}

/* ── Sleeve de RF: o book de um trader de MM espelhado no veículo do RF ───────────────
   O PAbinader boleta ~4% do ticket dele de MM também no `JGP Offshore Segregated
   Portfolio-N`, o veículo offshore do RF Ativa — ao lado dos 30% do Prev. Na aba do
   PortfolioRF essas linhas aparecem em CARD PRÓPRIO, nunca somadas às dele.

   Toda a config vem do BACKEND (`rf_sleeve` no /reference — funds.RF_SLEEVE_*): grupo,
   fundo, NAVs, e os dois alvos. O nome do grupo abaixo é só o fallback do snapshot
   estático antigo, que não tem o campo no payload.

   ⭐ **Os dois checks são a MESMA afirmação em duas unidades**, e é por isso que a tela
   mostra os dois: a regra da mesa é de EXPOSIÇÃO (o RF carrega 1/10 do %NAV do MM), mas o
   que a boleta executa é uma proporção de QUANTIDADE (~4%). Como é o mesmo instrumento dos
   dois lados, preço e tamanho de contrato cancelam e a ponte é só a razão dos NAVs:

       exp_RF / exp_MM  =  (q_RF / q_MM) × (NAV_MM / NAV_RF)

   Logo o 1º check pergunta "a boleta saiu nos 4%?" e o 2º, "os 4% ainda SÃO 1/10?" — este
   acusa quando um dos dois NAVs andou e o número fixo deixou de valer. */
/* O nome do grupo vem de `rfGroupIdFor` (pos-format.js) — fonte única. */

/* ⚠️ **Tolerância RELATIVA ao alvo, não os ±2pp do check MM×Prev.** Os 2pp do `ALLOC_TOL`
   foram calibrados para alvos de 30-70%; num alvo de 4% eles pintariam de verde qualquer
   coisa entre 2% e 6% — metade e uma vez e meia a alocação pedida. Aqui verde é ±15% do
   alvo (±0,6pp sobre 4%), amarelo até ±30%, vermelho além. A tela imprime o desvio em pp,
   que é como a mesa lê, e só a FAIXA é relativa. */
const RF_ALLOC_REL_TOL = 0.15;

/* ── ☠️ A aba que está sendo DESENHADA ≠ a aba ATIVA ──────────────────────────────────
   O `prefetchOtherTabs` monta o DOM das outras abas **em background**, com
   `activeTraderTab` ainda apontando para a aba aberta — e o resultado fica no DOM, porque
   abrir uma aba já carregada não re-renderiza. Quem ler `activeTraderTab` lá dentro lê a
   aba ERRADA, e o que ele decidir fica errado para sempre naquela aba.

   Medido em 08/10/2026: a coluna `Check RF` sumia da aba do PAbinader porque o
   `renderAllocTable` perguntava `rfSleeveCfg(activeTraderTab)` enquanto desenhava a aba
   dele com o EMota ativo — e o EMota não tem sleeve. Mesma família do id duplicado do card
   por moeda: função que desenha uma aba qualquer não pode consultar o estado global de
   "qual está aberta".

   `renderSectionsForTab` carimba a aba que está desenhando; todo o resto pergunta aqui. */
let _renderingTab = null;
function setRenderingTab(t) { _renderingTab = t; }
function currentRenderTab() { return _renderingTab ?? activeTraderTab; }

/* Config do sleeve na aba (ou null). Uma porta só: todo consumidor passa por aqui. */
function rfSleeveCfg(tabId) {
  const _t = tabId ?? currentRenderTab();
  const d = posDataByTab[_t] ?? positionsData;
  const cfg = d?.rf_sleeve ?? null;
  /* ⭐ **O check por MOEDA vem da 2ª onda quando ela chega** (01/12/2026). Só ela traz as
     pernas CONTRATUAIS do Sophis, e sem elas o agregado trata o resultado das rolagens
     (travado em USD) como exposição na outra moeda: no USD/COP do LAguiar, −US$ 208 mil de
     "COP" num livro cuja perna de COP contratual soma ~zero — vermelho falso no Check RF.
     Só os campos de moeda são trocados; alvo, NAVs e piso continuam os da 1ª onda.
     ⚠️ Mesma data e mesma abertura, senão é payload de outra carga (o `fxDealsByTab` é
     apagado a cada recarga da aba, mas a guarda não custa nada). */
  const fx = (typeof fxDealsByTab !== 'undefined') ? fxDealsByTab[_t] : null;
  const fs = fx?.rf_sleeve;
  if (cfg && fs?.ccy_checks && fx.ref_date === d?.ref_date
      && fx.opening_date === d?.opening_date) {
    return { ...cfg, ccy_checks: fs.ccy_checks, ccy_check: fs.ccy_check ?? null,
             _ccy_contratual: true };
  }
  return cfg;
}

/* ── A config VISTA DE UM TRADER (18/11/2026) ──────────────────────────────────────────
   ☠️ **São DOIS espelhadores desde 18/11/2026** (PAbinader e LAguiar), e quase tudo no
   sleeve é POR TRADER — o alvo da boleta e o agregado por moeda têm o NAV de MM dele no
   denominador. As funções desta tela recebem `cfg` e decidem; passar o `cfg` cru a uma
   linha do LAguiar faria o veredito dela sair medido contra o NAV e as moedas do
   PAbinader: números plausíveis, da pessoa errada.

   ⭐ **Em vez de mudar a assinatura de cada consumidor, resolve-se na BORDA**: este helper
   devolve uma VISTA do cfg com os campos por-trader já escolhidos, e quem desenha uma linha
   passa `rfCfgDoTrader(cfg, row.trader)`. Com um trader só (ou sem trader) devolve o próprio
   objeto — então o caminho de hoje é byte a byte o de antes, sem cópia e sem custo.
   ⚠️ O `ccy_check` singular do payload só existe quando há UM trader com linha; a fonte é o
   `ccy_checks`. Ver `_rf_ccy_checks` no router. */
function rfCfgDoTrader(cfg, trader) {
  if (!cfg || !trader) return cfg;
  const ccy = cfg.ccy_checks?.[trader];
  const alvo = cfg.alloc_targets?.[trader];
  const porVeic = cfg.alloc_target_por_veiculo_por_trader?.[trader];
  const porFundo = cfg.alloc_target_por_fundo_por_trader?.[trader];
  if (ccy === undefined && alvo === undefined && !porVeic && !porFundo) return cfg;
  return {
    ...cfg,
    /* `?? null` e não `?? cfg.ccy_check`: trader de sleeve SEM linha não herda o agregado do
       outro — sem check por moeda a régua volta a ser a quantidade da linha, que é o
       comportamento correto de quem ainda não espelha. */
    ccy_check:   ccy ?? null,
    /* ⭐ **O piso de materialidade também é por trader desde 23/11/2026** — ele virou
       `0,40% × NAV de MM`, e os dois espelhadores têm NAVs diferentes (60,98 MM × 45,74 MM),
       logo pisos de US$ 243.924 e US$ 182.943. Era um escalar absoluto na raiz do `rf_sleeve`
       (US$ 200 mil, igual para os dois); deixá-lo lá mediria a linha de um pelo livro do
       outro, que é o erro que este helper existe para evitar.
       ⚠️ Sem `ccy_check` (trader que ainda não espelha) vale o mapa já resolvido pelo
       backend; sem os dois, `null` — e o consumidor NÃO aplica piso em vez de inventar um. */
    min_usd:     ccy?.min_usd ?? cfg.min_usd_por_trader?.[trader] ?? null,
    alloc_target: alvo ?? cfg.alloc_target,
    alloc_target_por_veiculo: porVeic ?? cfg.alloc_target_por_veiculo,
    alloc_target_por_fundo:   porFundo ?? cfg.alloc_target_por_fundo,
    _trader: trader,
  };
}

/* ── O que a SEÇÃO do sleeve de fato contém (24/11/2026) ──────────────────────────────
   ☠️ **O cabeçalho da seção nomeava UM veículo e UM NAV, e desde 04/11/2026 são dois**
   (mesa: *"aqui só está considerando o Portfolio-N, não entrou o novo fundo offshore do RF"*).
   O `rf_sleeve.fund` e o `rf_sleeve.nav` do payload são o veículo e o NAV **de referência** —
   fixos no `Juros e Moeda` —, e o título os imprimia como se fossem os da seção inteira.
   ⭐ **A resposta sai das PRÓPRIAS LINHAS, não da config**: cada linha carrega
   `rf_sleeve_funds` (os veículos que ela toca), `nav` (o denominador que o backend USOU no
   #PL dela) e `rf_sleeve_owner_label`. Derivar do que foi pintado é o único jeito de o
   cabeçalho não poder contradizer a coluna de #PL logo abaixo — e de ele acompanhar sozinho
   o dia em que entrar um 3º veículo.
   ⚠️ Veículo que a linha toca mas que o payload não lista **não some**: ele entra no fim, em
   vez de ser descartado por não estar na ordem conhecida. */
function rfSleeveVeiculosDe(rows, cfg) {
  const ordem  = (cfg && cfg.funds) || [];
  const vistos = new Set();
  for (const r of (rows || [])) for (const v of (r.rf_sleeve_funds || [])) vistos.add(v);
  return ordem.filter(v => vistos.has(v))
    .concat([...vistos].filter(v => !ordem.includes(v)));
}

/* As BASES de #PL da seção: um item por denominador distinto, com o dono e quantas linhas o
   usam. ⚠️ Mais de um item é o estado NORMAL quando a seção mistura linha de câmbio (só o
   `-N`) com linha de juros (os dois veículos) — não é erro, e por isso o título diz
   "N bases" em vez de escolher uma. */
function rfSleeveBasesDe(rows) {
  const por = new Map();
  for (const r of (rows || [])) {
    const nav = r.nav;
    if (nav == null) continue;
    const k = String(nav);
    const at = por.get(k) || { nav, dono: r.rf_sleeve_owner_label || null, n: 0 };
    at.n += 1;
    if (!at.dono && r.rf_sleeve_owner_label) at.dono = r.rf_sleeve_owner_label;
    por.set(k, at);
  }
  return [...por.values()].sort((a, b) => b.nav - a.nav);
}

/* Traders que a coluna de check do sleeve CONFERE — os cadastrados, tenham linha hoje ou
   não. ⚠️ Isto mudou em 18/11/2026 junto com a coluna virar permanente: ela nasceu lendo
   só quem tinha linha, para "não prometer um veredito que não existe" — mas com a coluna
   sempre presente **"ele espelha e não há nada no RF" é um veredito**, e esconder o nome
   dele do cabeçalho é que seria calar o caso que mais importa. */
function rfSleeveTradersDaColuna(cfg) {
  return (cfg?.traders ?? []).filter(Boolean);
}
/* Selo do DONO numa linha de sleeve — só quando ela está na tabela de OUTRO trader
   (08/10/2026). Com as linhas do Abinader dentro da tabela do PortfolioRF, a coluna
   Instrumento passou a ter duas procedências e o selo é o que as separa a olho: sem ele a
   mesa veria dois USD/MXN seguidos sem saber de quem é cada um. Na aba do próprio dono o
   card já leva o nome dele no título, então o selo não sai (seria ruído em toda linha). */
function isMergedSleeveRow(r) {
  if (!r?.is_rf_sleeve) return false;
  const tabTrader = (typeof TRADER_TABS !== 'undefined'
    ? TRADER_TABS.find(t => t.id === currentRenderTab())?.trader : null);
  return !tabTrader || tabTrader !== r.trader;
}

/* Classe da LINHA do sleeve na tabela de outro trader. ⭐ A mesa pediu **tom de fundo** em
   vez do selo de texto que havia aqui (08/10/2026): o selo repetia o mesmo nome em todas as
   linhas e competia com o nome do instrumento. O tom + a barrinha à esquerda separam os dois
   blocos de relance; o dono fica no `title` da linha, para quem precisar confirmar.
   Ver `.sleeve-row` em positions-v2.css. */
function sleeveRowClass(r) {
  // ⛔ Fora do escopo do veículo (não é juros nem moeda) → marcação PRÓPRIA, vermelha: a
  // faixa do topo nomeia, e aqui a linha se identifica no meio das outras.
  // ⭐ São DUAS regras de escopo, e a marcação é a mesma de propósito: a do SLEEVE
  // (`rf_fora_escopo`, o book do outro trader dentro do veículo) e a do próprio livro do
  // PortfolioRF por FUNDO (`prf_fora_escopo`, 30/10/2026 — o `Juros Global` só opera juros,
  // e bolsa nenhum dos três pode). Quem lê a tela não precisa saber qual das duas disparou;
  // precisa ver que AQUELA linha não deveria existir. O título diz qual é.
  return (isMergedSleeveRow(r) ? ' sleeve-row' : '')
       + (r?.rf_fora_escopo && (r.final_qty || r.traded_qty) ? ' sleeve-fora-escopo' : '')
       + (r?.prf_fora_escopo?.length ? ' prf-fora-escopo' : '');
}


/* Classe CSS pela faixa RELATIVA (ver RF_ALLOC_REL_TOL). `v` e `target` na mesma unidade. */
/* `-0` existe em JS (`0 / -0.0083`) e o `toLocaleString` imprime "-0.0%", que lido na tabela
   parece posição vendida minúscula em vez de zero. Normaliza antes de formatar. */
function _semZeroNegativo(v) {
  return (v != null && Math.abs(v) < 5e-5) ? 0 : v;
}

function rfAllocClass(v, target) {
  if (v == null || !target) return '';
  const rel = Math.abs(v / target - 1);
  if (rel <= RF_ALLOC_REL_TOL)     return 'alloc-ok';
  if (rel <= 2 * RF_ALLOC_REL_TOL) return 'alloc-warn';
  return 'alloc-bad';
}

/* ── Conta única do check do sleeve ───────────────────────────────────────────────────
   Devolve tudo o que as duas abas imprimem, para que a matemática não exista em dois
   lugares (a aba do PAbinader mostra os checks ao lado da tabela de MM dele; a do
   PortfolioRF, ao lado do card do sleeve — layouts diferentes, mesma conta).
     allocPct    razão de QUANTIDADE realizada (q_RF / q_MM)
     expRatio    razão de EXPOSIÇÃO realizada (%NAV do RF ÷ %NAV do MM)
     allocTarget ALVO de quantidade de HOJE — `exposure_ratio × NAV_RF / NAV_MM`
     allocTargetRef o que foi combinado em out/2026 (4,4%), só para referência
   `null` em qualquer um = não afirmado (a tela imprime "—", nunca um número inventado).

   ☠️ **O alvo é DINÂMICO desde 03/11/2026, e vem PRONTO do backend.** Era a constante
   `RF_SLEEVE_ALLOC_TARGET` (4,4%), com um 2º check avisando quando ela deixasse de ser 1/10
   da exposição; a mesa mandou derivá-lo dos NAVs do dia — *"não chame de 4,4%, chame do
   percentual que é o necessário para estar de acordo com a proporção correta dos NAVs"*.
   ⛔ A fórmula NÃO é refeita aqui. Ela já viveu nos dois lados (aqui como `navTarget`, lá
   como a constante) justamente para que um pudesse acusar o outro; com um alvo só, duas
   cópias da mesma conta é como ela passa a divergir em silêncio. Mora em
   `funds.rf_sleeve_alloc_target` e chega em `cfg.alloc_target`. O `navRatio` abaixo continua
   sendo calculado porque é EXIBIÇÃO (o painel mostra a razão), não o alvo. */
function rfAllocEval(mmQty, rfQty, cfg, row) {
  /* ⭐ **O alvo é POR VEÍCULO desde 04/11/2026**, e vem carimbado NA LINHA pelo backend
     (`rf_alloc_target`, de `funds.rf_sleeve_alloc_target` sobre o NAV do fundo DAQUELA linha).
     ☠️ O sleeve passou a ter dois destinos — Class N (Juros e Moeda) e Class I (Juros
     Global) — com NAVs de 28,6 MM e 9,1 MM em 04/11, logo alvos de **4,49%** e **1,43%**.
     Medir a linha do Class I contra o alvo do N acusaria ~−70% de desvio numa boleta certa.
     ⚠️ Sem `row` (o painel de deriva, o rótulo da coluna) vale o alvo de referência, que é o
     comportamento de antes — e também quando a linha é a do MM sem contraparte no RF: ali não
     há veículo a consultar, e o "deveria haver ~X" do tooltip sai contra o fundo de referência. */
  const allocTarget = (row && row.rf_alloc_target != null)
    ? row.rf_alloc_target
    : (cfg?.alloc_target ?? null);
  const expTarget   = cfg?.exposure_ratio ?? null;
  // O NAV do denominador acompanha o alvo: é o do fundo da linha, não o de referência — senão
  // a `expRatio` do tooltip (que divide um pelo outro) contaria a história de outro fundo.
  const navRf       = (row && row.is_rf_sleeve && row.nav) ? row.nav : (cfg?.nav ?? null);
  // `_trader` (posto pelo rfCfgDoTrader) e não `traders[0]`: com dois espelhadores, o 1º da lista
  // mediria a linha do LAguiar pelo NAV de MM do PAbinader (~33% fora, achado em 02/12/2026).
  const navMm       = cfg?.mm_nav?.[cfg?._trader ?? cfg?.traders?.[0]] ?? null;
  const navRatio    = (navRf && navMm) ? navMm / navRf : null;   // NAV_MM / NAV_RF
  const allocPct    = (mmQty && Math.abs(mmQty) > 1e-9) ? rfQty / mmQty : null;
  return {
    allocPct,
    allocTarget,
    allocTargetRef: cfg?.alloc_target_ref ?? null,
    expTarget,
    navRatio,
    expRatio:  (allocPct != null && navRatio != null) ? allocPct * navRatio : null,
    // Alias histórico: o "alvo que os NAVs de hoje pedem" passou a SER o alvo. Mantido
    // porque o painel e a nota o nomeiam assim ao explicar de onde o número sai.
    navTarget: allocTarget,
  };
}

/* O alvo de hoje a partir da config, sem precisar de um par de quantidades. Porta única para
   quem só quer o número (rótulo da coluna, denominador do %NAV em pos-fxlegs): ler
   `cfg.alloc_target` na mão espalha a suposição de que ele é um número simples, e foi assim
   que a constante antiga acabou em três lugares. */
/* ── Alvo AGREGADO de uma linha do book de MM ─────────────────────────────────
   Na aba de quem BOLETA, a pergunta da coluna é sobre a linha do MM: "do que eu tenho aqui,
   quanto foi para o RF?". Com dois veículos a resposta é a SOMA — em 04/11/2026 o PAbinader
   rateou 442 contratos no MM e espelhou 20 no Class N **mais** 6 no Class I, e o alvo contra
   o qual isso se mede é 4,49% + 1,43% = **5,92%** (26/442 = 5,88% ✅).
   ☠️ **Mas só dos veículos ELEGÍVEIS para aquela linha**, e eles diferem: o Juros e Moeda
   recebe juros e câmbio, o Juros Global **só juros**. Somar os dois num par de moedas pediria
   5,92% onde o certo são 4,49% — e a coluna acusaria desvio de −24% em toda linha de FX do
   sleeve, que é a maior parte do livro de quem espelha.
   ⚠️ Sem `escopo_por_veiculo` no payload (snapshot estático antigo) cai no alvo de
   referência, que é o comportamento de antes. */
function rfLineTarget(cfg, area) {
  const porVeic = cfg?.alloc_target_por_veiculo;
  const escopo  = cfg?.escopo_por_veiculo;
  if (!porVeic || !escopo) return cfg?.alloc_target ?? null;
  const a = (area ?? '').trim();
  let soma = null;
  for (const [veic, alvo] of Object.entries(porVeic)) {
    if (alvo == null) continue;
    if (!(escopo[veic] ?? []).includes(a)) continue;
    soma = (soma ?? 0) + alvo;
  }
  return soma;
}

/* Os veículos elegíveis para aquela área, por extenso — para o tooltip dizer de onde veio a
   soma acima em vez de imprimir um número que a mesa não consegue reconstituir. */
function rfLineTargetParts(cfg, area) {
  const porVeic = cfg?.alloc_target_por_veiculo ?? {};
  const escopo  = cfg?.escopo_por_veiculo ?? {};
  const rot     = cfg?.owner_label_by_fund ?? {};
  const a = (area ?? '').trim();
  return Object.entries(porVeic)
    .filter(([v, alvo]) => alvo != null && (escopo[v] ?? []).includes(a))
    .map(([v, alvo]) => ({ veiculo: v, label: rot[v] ?? v, alvo }));
}

/* ── Os alvos POSSÍVEIS, por área — é isto que o rótulo da coluna anuncia ─────────────
   ☠️ **NÃO existe mais UM alvo** (04/11/2026, pedido da mesa: *"no consolidado não chame o
   check Abi 4,5%, porque não faz mais sentido — já que tem posição (de juros por ex) que seria
   dos dois RFs, então é mais 1,5 (ficando uns 6%)"*). O alvo depende do que a linha É: juros
   espelha nos DOIS fundos (4,5% + 1,4% ≈ 5,9%), câmbio só no Juros e Moeda (4,5%).
   ⭐ **Derivado, nunca escrito**: sai de `alloc_target_por_veiculo` × `escopo_por_veiculo`,
   os dois do payload. Um 3º veículo, ou um veículo que passe a aceitar outra área, aparece
   aqui sozinho — era essa a parte "de forma genérica" do pedido. */
function rfTargetsByArea(cfg) {
  const porVeic = cfg?.alloc_target_por_veiculo;
  const escopo  = cfg?.escopo_por_veiculo;
  if (!porVeic || !escopo) return [];
  const rot   = cfg?.owner_label_by_fund ?? {};
  const areas = [...new Set(Object.values(escopo).flat())];
  return areas.map(a => {
    const veics = Object.keys(porVeic)
      .filter(v => porVeic[v] != null && (escopo[v] ?? []).includes(a));
    if (!veics.length) return null;
    return { area: a, alvo: veics.reduce((x, v) => x + porVeic[v], 0),
             fundos: veics.map(v => rot[v] ?? v) };
  }).filter(Boolean).sort((x, y) => y.alvo - x.alvo);
}

/* Nome da área como a mesa fala. Mapa curto e com FALLBACK para o nome cru: uma área nova
   do JRS aparece com o próprio nome em vez de sumir do rótulo. */
const _RF_AREA_PT = { Rates: 'juros', Currencies: 'câmbio',
                      Equities: 'bolsa', Commodities: 'commodities' };
function rfAreaPt(a) { return _RF_AREA_PT[a] ?? (a || '—'); }

/* A "linha de RF" que o check da aba de quem BOLETA deve usar para uma linha do book de MM.
   ⭐ Devolve um objeto no formato de row cujo `rf_alloc_target` é a SOMA dos alvos dos
   veículos elegíveis àquela área — porque do lado do MM a pergunta é "quanto do meu ticket
   foi espelhado", e o espelho pode ter duas pernas. Não muta nada: com um veículo só, o alvo
   que sai é exatamente o de antes.
   ⚠️ Sem perna no RF devolve a PRÓPRIA linha de MM (com o alvo carimbado): é dela que o
   `rfCheckCell` tira a exposição para o piso de materialidade, e trocar por um objeto
   sintético tiraria `pl`/`pl_type`/`nav` do caminho e o piso deixaria de valer. */
function rfLineRow(cfg, mm, rfAll) {
  const alvo  = rfLineTarget(cfg, mm?.area);
  const partes = rfLineTargetParts(cfg, mm?.area);
  const rot = partes.length ? partes.map(x => x.label).join(' + ') : null;
  const base = (rfAll && rfAll.length) ? rfAll[0] : mm;
  if (!base) return mm;
  return { ...base, rf_alloc_target: alvo, rf_sleeve_owner_label: rot };
}

function rfAllocTarget(cfg, row) {
  return rfAllocEval(null, null, cfg, row).allocTarget;
}

/* Rótulo do fundo de RF que está sendo conferido ("Juros e Moeda"). ⚠️ A aba tem TRÊS fundos
   de RF desde 30/10/2026 — dizer só "o RF" deixou de identificar qual, e o sleeve mora em um
   deles só (`funds.RF_SLEEVE_NAV_FUND`). */
function rfSleeveFundLabel(cfg) {
  return cfg?.nav_fund_label
      ?? (typeof fundLabelMesa === 'function' ? fundLabelMesa(cfg?.nav_fund, true) : null)
      ?? 'RF';
}

/* ── ESPELHO DE JUROS: PortfolioRF × EMota (23/10/2026) ───────────────────────────────
   A mesa segue a MESMA alocação de juros do EMota no PortfolioRF, então os dois têm de
   carregar a mesma exposição **em % do NAV de cada um** — alvo 1:1, não uma fração como no
   sleeve do Abinader.

   ⭐ **A razão sai da QUANTIDADE, e é exata.** O instrumento é o mesmo dos dois lados (o
   vértice de DI), então preço e tamanho de contrato cancelam:

       exp_RF / exp_EM  =  (q_RF / q_EM) × (NAV_EM / NAV_RF)

   Aferido em 23/10/2026 contra o #PL que a própria tela calcula, nos 3 vértices do livro:
   1,01290 × 1,01290 · 1,01159 × 1,01159 · 1,02911 × 1,02911 — casa na 5ª decimal. Por isso o
   backend manda só `qty` por instrumento, sem tocar a Bloomberg para o livro do EMota.

   ☠️ **"RF − EMota" cru MENTE em posição vendida.** O livro de juros do RF está TOMADO (DI
   em −705, −1.021): ali o RF ter MAIS risco que o EMota dá uma diferença NEGATIVA na
   subtração, e a célula se leria como "o RF está alocado a menos" — o oposto do que
   aconteceu. O sinal desta coluna é o da RAZÃO: `+` = o RF carrega mais exposição que o
   EMota, `−` = menos, qualquer que seja o lado da posição. Em lados OPOSTOS (razão < 0) não
   existe "a mais/a menos": a célula diz isso por extenso. */
const RF_MIRROR_REL_TOL = 0.05;   // fallback; o valor que vale vem do payload (`rel_tol`)

/* ☠️ **A FAIXA É ABSOLUTA, EM #PL — não relativa à exposição do EMota** (09/11/2026, mesa:
   *"no check EMota do Juros Local hoje está amarelo, mas a divergência parece muito
   pequena... se o EMota tem 0.10 PL, menor de 0.005 PL pode ficar verde, entre 0.005 e 0.01
   amarelo, e maior que isso vermelho"*).
   ☠️ **Por que a relativa falhava:** ±5% de uma exposição de 0,04% do NAV é 0,002% — um
   décimo do que a mesa considera ruído. Medido no dia: o Juros Local saía **⚠ amarelo com
   −0,00% de diferença**, porque a razão era 94,1% (−5,9%) numa linha cujo desvio absoluto
   é invisível. A faixa relativa aperta onde a posição é pequena — exatamente onde não
   importa — e afrouxa onde ela é grande, que é onde importa.
   ⭐ **A escala muda com a UNIDADE da linha**, porque as duas não são comparáveis: juros
   seco é PL por 100 bps (sem `%`) e opção/digital é **% do NAV de prêmio**. O número 0,005
   é o mesmo nos dois, mas em `pct` ele vale **0,005% do NAV**, não 0,005 do NAV. */
/* ⭐ 01/12/2026, mesa: "deixa para os ativos de juros uma banda de 0.01pl como verde, entre
   0.01 e 0.02 amarelo, e mais que isso vermelho — acho que estão menores as bandas". Era
   0,005 (verde) / 0,010 (amarelo). Vale também no Check #PL, que usa a MESMA régua de
   propósito (ver `rfExpoClass`). Linha `pct` (prêmio de opção) não mudou. */
const RF_MIRROR_TOL_PL  = 0.01;      // linha `nominal`: 0,01 de PL por 100 bps (amarelo até 0,02)
const RF_MIRROR_TOL_PCT = 0.00005;   // linha `pct`: 0,005% do NAV (prêmio de opção)

/* Limiar de VERDE desta linha, na unidade dela. Amarelo vai até o dobro; vermelho além. */
function rfMirrorTol(row) {
  return row?.pl_type === 'pct' ? RF_MIRROR_TOL_PCT : RF_MIRROR_TOL_PL;
}

/* ⭐ **A RÉGUA ÚNICA DE TODO CHECK DE EXPOSIÇÃO DA ABA** (09/11/2026, mesa: *"faz essa regra
   igual à que acabamos de mexer no por fundo e também na lógica do EMota, todos os checks de
   exposição consistentes"*). Usam-na o **Check EMota** (livro × EMota) e o **Check #PL**
   (fundo × grupo) — as duas perguntas são diferentes, mas a GRANDEZA é a mesma: diferença
   de #PL na unidade da linha.
   ☠️ **Antes o Check #PL vivia em 0,02/0,04 e o EMota em 0,005/0,010**, e isso produzia duas
   cores para o MESMO número: medido em 09/11, o `ONE-DAY BANK DEP Jan31` tinha **0,0051** de
   desvio e saía **amarelo no EMota e verde no Check #PL**, células vizinhas. Faixa de check
   é propriedade da GRANDEZA, não da coluna. */
function rfExpoClass(diff, row) {
  if (diff == null) return '';
  const t = rfMirrorTol(row);
  const a = Math.abs(diff);
  if (a <= t)     return 'alloc-ok';
  if (a <= 2 * t) return 'alloc-warn';
  return 'alloc-bad';
}

/* Config do espelho na aba (ou null). Uma porta só, como o `rfSleeveCfg`. */
function rfMirrorCfg(tabId) {
  const d = posDataByTab[tabId ?? currentRenderTab()] ?? positionsData;
  return d?.rf_mirror ?? null;
}

/* Conta única do check de espelho. `null` em qualquer campo = não afirmado — a tela imprime
   "—", nunca um número inventado.
     qMm    quantidade do EMota naquele instrumento (soma dos sub-books dele)
     qEq    quantidade que o RF teria de ter para igualar o %NAV do EMota
     ratio  exposição do RF ÷ exposição do EMota (alvo 1)
     rel    ratio − 1 (o desvio que a faixa de cor mede)
     diff   diferença de EXPOSIÇÃO, com o sinal da razão (ver o ☠️ acima)
     tol    tolerância efetiva (ver o ⚠️ do arredondamento de lote)
     caso   'ok' | 'fora' | 'so_rf' | 'zerado_rf' | 'oposto' | null (não afirmado) */
function rfMirrorEval(row, cfg) {
  const out = { qMm: null, qEq: null, ratio: null, rel: null, expRf: null, expMm: null,
                diff: null, tol: cfg?.rel_tol ?? RF_MIRROR_REL_TOL, caso: null };
  if (!cfg || !row?.rf_mirror_scope) return out;
  const navMm = cfg.nav, navRf = row.nav;
  if (!navMm || !navRf) return out;

  const qRf = (typeof effectiveRowValues === 'function'
    ? effectiveRowValues(row).final : row.final_qty) ?? 0;
  const qMm = (cfg.qty ?? {})[row.instrument_reference] ?? 0;
  out.qMm = qMm;
  out.qEq = qMm * (navRf / navMm);
  out.expRf = (typeof effectiveRowPl === 'function' ? effectiveRowPl(row).pl : row.pl) ?? null;

  if (!qRf && !out.qEq) return out;                      // nada dos dois lados
  if (!out.qEq) { out.caso = 'so_rf'; out.diff = out.expRf; return out; }
  if (!qRf)     { out.caso = 'zerado_rf'; return out; }

  out.ratio = qRf / out.qEq;
  out.rel   = out.ratio - 1;
  // Exposição do EMota no NAV DELE, derivada da do RF pela razão (o `k` do instrumento
  // cancela): exp_EM = exp_RF × qEq / qRf.
  out.expMm = out.expRf != null ? out.expRf * (out.qEq / qRf) : null;
  // Fallback relativo: meio contrato, pela mesma razão do `tolAbs` abaixo.
  out.tol = Math.max(out.tol, Math.abs(0.5 / out.qEq));
  if (out.ratio < 0) { out.caso = 'oposto'; return out; }
  // ☠️ O sinal é o da RAZÃO, não o da subtração — ver o ☠️ do cabeçalho.
  out.diff = (out.expRf != null && out.expMm != null)
    ? Math.sign(out.rel) * Math.abs(Math.abs(out.expRf) - Math.abs(out.expMm)) : null;
  // ☠️ **O VEREDITO É O DESVIO ABSOLUTO EM #PL** (ver o ☠️ do `RF_MIRROR_TOL_PL`).
  // ⚠️ A faixa RELATIVA sobrevive só como fallback de quando não há #PL dos dois lados
  // (linha sem preço, DV01 ausente): ali a diferença em #PL não existe para medir, e um
  // 'ok' por falta de dado seria pior do que o veredito antigo.
  // #PL de UM contrato desta linha.
  out.plLote = (out.expRf != null && qRf) ? Math.abs(out.expRf / qRf) : null;
  /* ⭐ **PISO DE MEIO CONTRATO** (02/12/2026, pedido da mesa: "faça da forma que não vai
     deixar buraco pra erro"). Só se boleta contrato inteiro: com o alvo em 20,67 o melhor
     possível é 21, e o resto de 0,33 contrato nenhuma boleta corrige. Quando um contrato
     pesa muito em #PL, esse resto passava da banda e pintava de amarelo/vermelho uma
     posição que estava o mais certa possível. A regra exata é "acusar só quando existe uma
     quantidade INTEIRA melhor que a boletada": o arredondamento ótimo deixa no máximo MEIO
     contrato de desvio, então desvio ≤ ½ contrato é sempre o melhor possível, e acima disso
     sempre há quantidade melhor — não esconde erro nenhum. ⛔ Não é "1 contrato inteiro",
     que esconderia uma boleta errada em 0,9 contrato. Sem posição no RF (`plLote` null) não
     há piso: a diferença é a exposição inteira e tem de aparecer. */
  // (1 + 1e-9): exatamente meio contrato é o melhor possível, e o ponto flutuante não pode
  // empurrar a fronteira para o amarelo.
  out.tolAbs = Math.max(rfMirrorTol(row), out.plLote ? 0.5 * out.plLote * (1 + 1e-9) : 0);
  out.caso = (out.diff != null)
    ? (Math.abs(out.diff) <= out.tolAbs ? 'ok' : 'fora')
    : (Math.abs(out.rel) <= out.tol ? 'ok' : 'fora');
  return out;
}

/* Faixa de cor do espelho: verde dentro da tolerância, amarelo até o dobro, vermelho além.
   ⚠️ A régua é o desvio ABSOLUTO em #PL (`diff` × `tolAbs`); a relativa só entra quando
   não há #PL dos dois lados — o mesmo fallback do `rfMirrorEval`. */
function rfMirrorClass(e) {
  if (!e || e.caso == null) return '';
  if (e.caso === 'ok') return 'alloc-ok';
  if (e.caso === 'oposto' || e.caso === 'so_rf' || e.caso === 'zerado_rf') return 'alloc-bad';
  // Mesma régua do Check #PL — uma função só, para as duas não divergirem de novo.
  if (e.diff != null && e.tolAbs) {
    return Math.abs(e.diff) <= 2 * e.tolAbs ? 'alloc-warn' : 'alloc-bad';
  }
  const a = Math.abs(e.rel ?? 0);
  return a <= 2 * e.tol ? 'alloc-warn' : 'alloc-bad';
}

/* ── Short de bolsa BR: target reduzido no grupo Prev ─────────────────────
   Um fundo do grupo Prev (Sulamérica) não pode ficar vendido em bolsa brasileira, então
   nesses trades a boleta do Prev sai proporcionalmente menor — só entram os demais fundos.
   Target = ALLOC_TARGET × (NAV do grupo ex-bloqueados / NAV do grupo). O fator vem do
   backend (`prev_short_br_equity_factor`, calculado com o NAV do dia); sem ele, o check
   mantém o target cheio e a tabela avisa.

   ⚠️ A restrição é de BOLSA ONSHORE — vale para o que é negociado no Brasil, não para o
   risco Brasil comprado lá fora. `Directional Brazil` carrega os dois: MINI BOVESPA e ação
   local (BRL) de um lado; EWZ, ADR (PBR/ITUB), XP e MELI (USD) do outro. Sem o corte por
   moeda, uma put de EWZ comprada (direção short) puxava o target para ALLOC × 0,71 e a
   boleta correta do Prev (70%) aparecia fora da faixa. Onshore ≡ instrumento em BRL. */
// Moeda do instrumento — onshore é BRL. Vem do JRS (`currency`) e, na linha que só tem
// boleta, do JDS (`currency_name`), então está preenchida nos dois caminhos.
function isOnshoreBr(r) {
  const ccy = (r.currency ?? '').toUpperCase();
  if (ccy) return ccy === 'BRL';
  // Sem moeda (caso raro): só o nome inequívoco de índice local vale como onshore.
  const name = (r.instrument_name ?? '').toUpperCase();
  return name.startsWith('IBOV') || name.includes('BOVESPA');
}

function isBrEquity(r) {
  const area = r.area    ?? '';
  const sub  = r.subarea ?? '';
  if (sub === 'Hedge_Cambial') return false;                     // WDO dentro de Equities
  if (!isOnshoreBr(r)) return false;                             // EWZ/ADR/XP/MELI ficam fora
  if (area === 'Equities' && /bra[sz]il/i.test(sub)) return true;
  const name = (r.instrument_name ?? '').toUpperCase();
  return name.startsWith('IBOV') || name.includes('BOVESPA');    // opção/futuro de índice
}

// −1 short · +1 long · 0 indefinido. Opção: direção = qtd × delta (put comprada = short).
// Âncora na posição FINAL; zerada (ex.: short coberto no dia), usa a ABERTURA.
function brEquityDirection(r) {
  const qty = (r.final_qty ?? 0) || (r.opening_qty ?? 0);
  if (!qty) return 0;
  if (r.is_option) {
    const d = effectiveDelta(r);
    return d == null || d === 0 ? 0 : Math.sign(qty * d);
  }
  return Math.sign(qty);
}

function isBrEquityShort(r) {
  return isBrEquity(r) && brEquityDirection(r) < 0;
}

/* ☠️ DAYTRADE DE BOLSA BR QUE FECHA ZERADO — a direção é INDETERMINÁVEL, e tratá-la
   como "não é short" acusava a boleta certa (13/10/2026, reportado pela mesa).

   O `brEquityDirection` ancora na posição (`final || abertura`). Num daytrade puro as
   duas são 0, a direção sai 0, a regra do Sulamérica não aplica e o alvo volta ao cheio
   — a boleta correta de ~49,3 % do Prev aparecia VERMELHA contra 70 %. Medido no MINI
   BOVESPA do EMota: MM compra 1.000 / vende 1.000, Prev 500 / 500, final 0 dos dois
   lados; o Prev fez 50 % de cada perna, que é o alvo reduzido, e a célula saía
   `alloc-bad`.

   ⛔ E NÃO DÁ PARA INFERIR A DIREÇÃO DESTE PAYLOAD. Vendeu-e-recomprou (short) e
   comprou-e-vendeu (long) produzem exatamente os mesmos campos: `buy_qty`,
   `sell_qty`, `avg_buy_price`, `avg_sell_price`, sem ordem nem horário. Nem o P&L
   desempata — no caso medido a venda média (206.761) saiu abaixo da compra (207.054),
   o que dá prejuízo NOS DOIS sentidos. Timestamp de boleta existe na
   `JDS.VW_BLP_DEALS` (`TRANSACT_TIME`), que esta tela não lê.

   Então a tela NÃO INVENTA direção: a linha passa a aceitar a FAIXA entre o alvo
   reduzido e o alvo cheio. Dentro dela é ✓ (não dá para afirmar que está errado);
   fora, segue vermelho. Uma boleta a 20 % continua sendo acusada. */
function isBrEquityDaytradeFlat(r) {
  if (!isBrEquity(r)) return false;
  return !(r.final_qty ?? 0) && !(r.opening_qty ?? 0) && (r.gross_traded_qty ?? 0) > 0;
}

// Fator do rateio (ex.: 0.71) da aba ativa; null quando o backend não conseguiu o NAV do grupo.
function prevShortBrEquityFactor() {
  const f = posDataByTab[activeTraderTab]?.prev_short_br_equity_factor;
  return typeof f === 'number' && f > 0 && f <= 1 ? f : null;
}

/* ☠️ **Os filtros SÓ DE TAMANHO, e por que eles têm de ser nomeados num lugar só.**
   `no_fx_tiny` (0,40 % do NAV, a régua única — ver `FX_RESIDUO_PCT`) esconde LINHA PEQUENA
   na tabela de Posição — é corte de
   EXIBIÇÃO. (Tinha um irmão absoluto, `no_fx_small`, aposentado em 23/11/2026 — ver lá.) Os demais filtros da aba (`no_hedge_cambial`,
   `no_cash`) são corte de ESCOPO: ali a linha não é pequena, é de outra natureza, e tirá-la
   muda legitimamente o que a aba mede.
   A distinção não é estética: um filtro de tamanho aplicado onde se SOMA apaga número.
   Medido na aba do PAbinader em 09/10/2026, o `no_fx_tiny` tirava **+30.168 USD** do total
   do PnL — uma linha de USD/MXN de **+37.457** entre elas. Exposição pequena e resultado
   grande convivem o tempo todo: é o perfil de quem zerou a posição hoje, ou do resíduo de
   rolagem que girou. Por isso:
     · tabela de Posição  → aplica (é para o que ele existe);
     · PnL                → NÃO aplica (`_pnlTabFilterRows`, pnl.js);
     · Posição por moeda  → NÃO aplica (ela tem corte próprio, no AGREGADO por moeda).
   Irmão do achado dos baldes de alocação: filtro de escopo entra na conta, filtro de
   exibição não. */
const FILTROS_SO_TAMANHO = new Set(['no_fx_tiny']);

/* ⭐ **A RÉGUA ÚNICA DE RESÍDUO DE CÂMBIO — uma constante para a tela inteira** (23/11/2026,
   pedido da mesa: *"acho que tem ferramenta que usa 0,20 e ferramenta que usa 0,40 … quero que
   passe a ser tudo 0,40, sejam os filtros de tela ou análises de resíduo"*).
   ☠️ **Eram DUAS réguas para a mesma pergunta** — "isto é resíduo de rolagem?" —, e por
   acidente histórico: o filtro de LINHA nasceu em 0,10 % (08/10/2026), subiu para 0,20 %
   (09/10) e o corte por MOEDA nasceu em 0,40 % no dia seguinte, sem que ninguém reconciliasse
   os dois. O efeito era a tela se contradizer: linha escondida da Posição por ser pequena e,
   ao lado, a mesma moeda tratada como material na tabela por moeda (e vice-versa).
   ⭐ Hoje **todos** os pisos da família saem daqui: o filtro `no_fx_tiny` (abaixo), o corte de
   exibição da "Posição por moeda" (`_FX_CCY_MIN_PCT`) e o piso que afirma o check MM × MM Prev
   (`_ALLOC_MIN_PCT`), os dois em pos-fxlegs.js, que carrega DEPOIS deste arquivo.
   ⚠️ **O gêmeo do backend é o `_RF_CCY_MIN_PCT` (positions/router.py)** — mesma régua, outra
   linguagem, e por isso é o único lugar onde o número aparece duas vezes. O
   `tests/test_residuo_pct.py` afere que os dois batem; mexendo aqui, mexa lá.
   ⛔ **Não confundir com os pisos de LOTE** (`MIN_QTD_EQ`, `LIMIAR_KUSD_PADRAO`, `TOL`): eles
   respondem *"a boleta desce?"* e seguem absolutos de propósito. */
const FX_RESIDUO_PCT = 0.004;   // 0,40 % do NAV
const _FX_TINY_PL = FX_RESIDUO_PCT;   // piso do filtro `no_fx_tiny` — ver acima
/* Rótulo do corte, escrito a partir da constante: o chip dizia "0,20%" num literal, e um
   número de régua escrito à mão é como ele diverge do que o código faz. */
const _FX_RESIDUO_TXT = (FX_RESIDUO_PCT * 100).toLocaleString('pt-BR',
  { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%';

/* ── Filters ─────────────────────────────────────────────────────────────── */
const FILTERS = [
  {
    id:    'no_hedge_cambial',
    label: 'Excluir Hedge Cambial',
    // Escopo, como o `no_cash` abaixo: vale também no PnL.
    title: 'Esconde o hedge de caixa da tesouraria (subárea Hedge_Cambial). ⚠️ Vale também '
         + 'para o PnL — é filtro de ESCOPO, não de tamanho.',
    fn:    r => r.subarea !== 'Hedge_Cambial',
  },
  {
    /* ⚰️ **`no_fx_small` ("Excluir FX < 200k") FOI APOSENTADO em 23/11/2026** (pedido da
       mesa: *"quero justamente tirar esse filtro de 200k de exibição, quero que seja por %
       assim como os outros"*). Ele escondia a linha de FX com `|final_qty| < 200.000` E
       `giro < 200.000` — e o problema não era só ser absoluto: ele media **QUANTIDADE**, não
       exposição, então 200 mil unidades valiam ~US$ 1,3 mil em JPY e ~US$ 230 mil em EUR.
       Duas moedas, o mesmo chip, dois cortes 175× diferentes.
       ⭐ **Não foi recalibrado, foi SUBSTITUÍDO pelo `no_fx_tiny` abaixo** — convertê-lo para %
       criaria dois chips medindo a mesma coisa com dois números. As abas de EMota e ECotrim,
       que o tinham no padrão, passaram a usar o relativo (ver `TRADER_TABS` em pos-state.js).
       ⚠️ Id órfão em estado salvo é inócuo: `applyFilters` cruza `activeFilters` com `FILTERS`,
       então id que não existe mais simplesmente não acha filtro. */
    /* ⭐ Era o irmão RELATIVO dele (pedido da mesa, 08/10/2026), e hoje é o único corte de
       tamanho da tela. O corte de 200k era absoluto e foi calibrado para os livros grandes;
       num veículo pequeno ele deixava passar resíduo de rolagem que ali já é material, e num
       livro maior esconderia posição que não é. 0,10% do NAV é a mesma régua em qualquer fundo.
       ⚠️ Mede o **#PL** (exposição, fração do NAV), não a quantidade — é o que torna o corte
       comparável entre moedas: 50 AUD e 50 JPY não são a mesma coisa.
       ⚠️ Linha SEM #PL calculável não é cortada: "não sei" não é "é pequeno" (seria sumir com
       a posição que a tela deveria estar denunciando). E linha com giro no dia fica, como no
       irmão: o que foi operado hoje é o que a mesa quer ver, por menor que tenha ficado. */
    // ⚠️ Calibração da mesa, e ela já mudou três vezes: 0,10 % (08/10/2026) → 0,20 % (09/10)
    // → **0,40 % (23/11/2026)**, quando virou a régua ÚNICA de resíduo de câmbio da tela. Por
    // isso é uma constante e não um literal espalhado — e hoje nem o rótulo do chip a repete.
    /* ☠️ **O corte é sobre o MAIOR dos três estados do dia — abertura, giro e final — não só
       sobre o saldo que sobrou** (12/10/2026, a mesa pegou). Medir só o final esconde a linha
       que ABRIU relevante e foi reduzida (0,25 % de abertura virando 0,19 % de saldo: o giro
       foi de 0,06 % e nenhuma das duas pontas passava sozinha no teste antigo) e a que GIROU
       relevante e voltou a quase zero sem zerar exatamente — justamente o que a mesa precisa
       conferir no fim do dia. O que se quer esconder é o irrelevante nas TRÊS pontas: o
       resíduo de rolagem que nasceu pequeno, ficou pequeno e não foi tocado.
       ⭐ Dá para medir as três na mesma régua porque **o #PL de FX é LINEAR na quantidade**
       (`pnl.compute_pl`: `final_qty/nav`, ou `final_qty × preço × fator/nav` no cross): o
       mesmo #PL por unidade converte abertura e giro em fração do NAV, sem refazer preço. */
    id:    'no_fx_tiny',
    label: 'Excluir FX < ' + _FX_RESIDUO_TXT,
    title: 'Esconde só o que foi irrelevante no dia INTEIRO: abertura, giro e saldo final '
         + 'todos abaixo de ' + _FX_RESIDUO_TXT + ' do NAV. Linha que abriu grande ou girou '
         + 'grande aparece, mesmo que tenha sobrado quase nada. Mede o #PL (exposição), não a '
         + 'quantidade. É a MESMA régua do corte por moeda da seção de câmbio.',
    fn:    r => {
      if (!r.is_fx) return true;
      // ⚠️ Abriu e ZEROU hoje: o #PL é 0 por construção e a linha é sobre ATIVIDADE, não
      // saldo — some-la esconderia justamente o day-trade.
      const eff = (typeof effectiveRowValues === 'function') ? effectiveRowValues(r) : null;
      const fin = eff ? eff.final : r.final_qty;
      if ((fin ?? 0) === 0 && (r.gross_traded_qty ?? 0) !== 0) return true;
      const pl = (typeof effectiveRowPl === 'function') ? effectiveRowPl(r, eff).pl : r.pl;
      if (pl == null || !isFinite(pl) || r.pl_type !== 'pct') return true;
      if (Math.abs(pl) >= _FX_TINY_PL) return true;             // saldo final já é relevante
      // #PL por unidade → abertura e giro do dia na mesma unidade (fração do NAV).
      if (!fin) return true;                                    // sem régua: "não sei" ≠ "é pequeno"
      const unit = Math.abs(pl / fin);
      const plOpen   = Math.abs((eff ? eff.opening : r.opening_qty) ?? 0) * unit;
      const plTraded = Math.abs(r.gross_traded_qty ?? 0) * unit;
      return Math.max(plOpen, plTraded) >= _FX_TINY_PL;
    },
  },
  {
    /* ⚠️ Filtro de ESCOPO, não de tamanho (não está em `FILTROS_SO_TAMANHO`): ele vale
       também no **PnL** da seção 02 — ali a linha não é pequena, é de outra natureza. O
       `title` diz isso porque desde 03/11/2026 a barra mora DENTRO da seção 01 na aba do
       PortfolioRF, e de lá ela se leria como filtro só da Posição. */
    id:    'no_cash',
    label: 'Excluir Cash',
    title: 'Esconde a tesouraria (subárea Cash): LFT, mini dólar de carry e o hedge do '
         + 'caixa. ⚠️ Vale também para o PnL — é filtro de ESCOPO, não de tamanho.',
    fn:    r => r.subarea !== 'Cash',
  },
];
const activeFilters = new Set(FILTERS.map(f => f.id)); // todos ativos por default

function applyFilters(rows) {
  const active = FILTERS.filter(f => activeFilters.has(f.id));
  return rows.filter(r => active.every(f => f.fn(r)));
}

function toggleFilter(id) {
  activeFilters.has(id) ? activeFilters.delete(id) : activeFilters.add(id);
  const on = activeFilters.has(id);
  // Atualiza só os chips desse filtro (classe + marca) — não reconstrói a barra,
  // então os chips WDO+UC e blacklist sobrevivem (resolve os gotchas #1/#2).
  document.querySelectorAll(`.filter-chip[data-fid="${id}"]`).forEach(chip => {
    chip.classList.toggle('on', on);
    chip.classList.toggle('off', !on);
    const mark = chip.querySelector('.chip-mark');
    if (mark) mark.textContent = on ? '✕' : '+';
  });
  if (posDataByTab[activeTraderTab]) rerenderTables();
  // O PnL da aba usa os mesmos filtros da Posição → re-renderiza junto p/ não dessincronizar.
  if (typeof rerenderPnlValues === 'function') rerenderPnlValues();
}

function renderFilterBars() {
  for (const tab of TRADER_TABS) {
    const el = document.getElementById(`filterBar-${tab.id}`);
    if (!el) continue;
    el.innerHTML = FILTERS
      .filter(f => tab.filters.includes(f.id))
      .map(f => {
        const on = activeFilters.has(f.id);
        // `title` opcional: o rótulo do chip é curto, e os filtros de TAMANHO precisam dizer
        // sobre o que medem (saldo final? giro do dia?) — senão o que some parece arbitrário.
        return `<span class="filter-chip ${on ? 'on' : 'off'}" data-fid="${f.id}"${f.title ? ` title="${f.title}"` : ''} onclick="toggleFilter('${f.id}')">
          <span class="chip-mark">${on ? '✕' : '+'}</span> ${f.label}
        </span>`;
      }).join('');
    renderWdoUcToggle(tab.id);  // restaura chip WDO+UC após sobrescrever innerHTML
  }
}

/* ── Blacklist ───────────────────────────────────────────────────────────── */
function renderBlacklist(list) {
  const chip = list && list.length
    ? `<span class="filter-chip on" style="cursor:default" title="${list.join('\n')}">🚫 ${list.length} ocultos</span>`
    : '';
  for (const tab of TRADER_TABS) {
    const el = document.getElementById(`filterBar-${tab.id}`);
    if (!el) continue;
    const existing = el.querySelector('.blacklist-chip');
    if (existing) existing.remove();
    if (chip) el.insertAdjacentHTML('beforeend', `<span class="blacklist-chip">${chip}</span>`);
  }
}

/* ── Recortes por trader (funds.TRADER_SUBAREA/INSTRUMENT_EXCLUDE) ───────── */
// Chip por ABA (ao contrário da blacklist, que é global): o corte é por trader e o
// dado nem foi pedido à Bloomberg — a tela precisa dizer isso, senão a posição some
// em silêncio.
function renderExcludedAreas(tabId, rules, count) {
  const el = document.getElementById(`filterBar-${tabId}`);
  if (!el) return;
  const existing = el.querySelector('.excarea-chip');
  if (existing) existing.remove();
  if (!rules || !rules.length) return;
  const n     = count || 0;
  const title = 'Recortes aplicados na origem para este trader — estas posições não são '
              + 'carregadas nem consultadas na Bloomberg:\n· ' + rules.join('\n· ');
  el.insertAdjacentHTML('beforeend',
    `<span class="excarea-chip"><span class="filter-chip on" style="cursor:default"
      title="${title.replace(/"/g, '&quot;')}">🚫 ${n} fora do escopo</span></span>`);
}

/* ── WDO + UC aggregation ────────────────────────────────────────────────── */
const _isWdoBmf = r => { const ref = (r.instrument_reference || '').toUpperCase(); return ref.endsWith('CURNCY') && ref.startsWith('WDO'); };
const _isUcBmf  = r => { const ref = (r.instrument_reference || '').toUpperCase(); return ref.endsWith('CURNCY') && ref.startsWith('UC'); };

function applyWdoUcAggregation(rows) {
  // Coleta todos os UCs (pode ter mais de um contrato)
  const ucRows = rows.filter(r => _isUcBmf(r));
  if (!ucRows.length) return rows;
  if (!rows.some(r => _isWdoBmf(r))) return rows;

  const ucSet = new Set(ucRows); // para remoção por identidade

  return rows.map(r => {
    if (ucSet.has(r)) return null; // remove todo UC

    if (!_isWdoBmf(r)) return r;  // outras linhas inalteradas

    // Para cada WDO (pode existir em MM e em MM Prev), soma contribuição de
    // todos os UCs do mesmo trader
    const matching = ucRows.filter(uc => uc.trader === r.trader && uc.group === r.group);
    if (!matching.length) return r;

    const wdo = { ...r };
    for (const uc of matching) {
      const mult = (r.calc_factor && uc.calc_factor)
        ? Math.round(uc.calc_factor / r.calc_factor) : 5;
      wdo.opening_qty      = (wdo.opening_qty      || 0) + (uc.opening_qty      || 0) * mult;
      wdo.buy_qty          = (wdo.buy_qty          || 0) + (uc.buy_qty          || 0) * mult;
      wdo.sell_qty         = (wdo.sell_qty         || 0) + (uc.sell_qty         || 0) * mult;
      wdo.traded_qty       = (wdo.traded_qty       || 0) + (uc.traded_qty       || 0) * mult;
      wdo.gross_traded_qty = (wdo.gross_traded_qty || 0) + (uc.gross_traded_qty || 0) * mult;
      wdo.final_qty        = (wdo.final_qty        || 0) + (uc.final_qty        || 0) * mult;
      // Exposição/PnL em USD são ADITIVOS e SEM mult: uc.pl já é a exposição cheia do
      // UC (FUT_VAL_PT=50 do próprio UC). Sem isto, o #PL ficava o do WDO bruto.
      for (const f of ['pl', 'usd_dv01', 'estoque_usd', 'compra_usd', 'venda_usd', 'total_usd', 'result_bps']) {
        if (uc[f] != null) wdo[f] = (wdo[f] || 0) + uc[f];
      }
    }
    wdo._wdoUcSynthetic = true;
    return wdo;
  }).filter(r => r !== null);
}

function toggleWdoUcAggregation(tabId) {
  wdoUcAggregated.has(tabId) ? wdoUcAggregated.delete(tabId) : wdoUcAggregated.add(tabId);
  const data = posDataByTab[tabId];
  if (data) renderSectionsForTab(tabId, data.rows);
  renderWdoUcToggle(tabId);
}

function renderWdoUcToggle(tabId) {
  const el = document.getElementById(`filterBar-${tabId}`);
  if (!el) return;
  const existing = el.querySelector(`#wdoUcChip-${tabId}`);
  if (existing) existing.remove();

  const rows = posDataByTab[tabId]?.rows ?? [];
  if (!rows.some(_isWdoBmf) || !rows.some(_isUcBmf)) return;

  const on = wdoUcAggregated.has(tabId);
  const chip = document.createElement('span');
  chip.id        = `wdoUcChip-${tabId}`;
  chip.className = `filter-chip ${on ? 'on' : 'off'}`;
  chip.style.cssText = on ? 'color:var(--yellow);border-color:var(--yellow);background:rgba(255,165,0,0.12)' : '';
  chip.title     = on ? 'Posição agregada — não é a posição real. Clique para reverter.' : 'Concentrar WDO e UC em uma única linha WDO equivalente (1 UC = 5 WDO)';
  chip.textContent = on ? '⚡ WDO+UC Agregado ✕' : '⚡ Agregar WDO+UC';
  chip.onclick   = () => toggleWdoUcAggregation(tabId);
  el.appendChild(chip);
}

// Banner GLOBAL de procedência da BBG: o Terminal fora faz o backend servir preços/
// exposição do último fetch bom (cache) — a POSIÇÃO e as DATAS seguem frescas (Oracle),
// mas os NÚMEROS DE MERCADO não são ao vivo. Deve ficar MUITO claro na tela principal.
// O estado é GLOBAL (o Terminal está fora p/ a página toda): guarda-se a última procedência
// vista em qualquer /reference e o banner lê dela, valendo em todas as abas (inclusive as de
// dólar, que usam outro endpoint). `bbg_source` ('live'|'cache') vem do /reference; ausente
// (payload antigo) → não altera o estado.
let _bbgSource = null;        // 'live' | 'cache' | null (desconhecido)
let _bbgCacheTime = null;

function noteBbgSource(data) {
  // "oracle" = atualização automática (sem BBG): não diz nada sobre o Terminal — mantém o estado
  // da última carga com preços (senão esconderia o banner vermelho de Terminal fora).
  if (data && data.bbg_source === 'oracle') { updateBbgBanner(); return; }
  if (data && data.bbg_source) { _bbgSource = data.bbg_source; _bbgCacheTime = data.bbg_cache_time || null; }
  updateBbgBanner();
}

function updateBbgBanner() {
  const el = document.getElementById('bbgStaleBanner');
  if (!el) return;
  if (_bbgSource !== 'cache') { el.style.display = 'none'; el.textContent = ''; return; }
  const when = _bbgCacheTime ? fmtDateTime(_bbgCacheTime) : '';
  el.textContent = '⚠ DADOS BLOOMBERG NÃO ESTÃO AO VIVO — preços e exposição (#PL) são do último '
    + 'fechamento da BBG' + (when ? ` (${when})` : '') + '. Posição e datas estão atualizadas (Oracle). '
    + 'Clique em "Atualizar" com o Terminal aberto para valores ao vivo.';
  el.style.display = '';
}

/* ── Formatters ──────────────────────────────────────────────────────────── */

/* ── Chave do BREAK POR FUNDO — a linha principal ↔ as linhas de `fund_rows` ──────────
   ☠️ **`trader` TEM de entrar, e a falta dele fazia DUAS LINHAS lerem o break DA MESMA**
   (25/11/2026). A chave era instrumento+área+sub-área+estratégia+vencimento, e o índice é
   `{chave: {fund_label: linha}}` — ou seja, com dois traders no mesmo instrumento e fundo,
   o último sobrescreve o primeiro e AS DUAS linhas principais passam a apontar para ele.
   Medido na aba do PortfolioRF: as linhas do `FFF7 Comdty` do PortfolioRF (85) e do sleeve
   do PAbinader (9) imprimiam as MESMAS colunas por fundo — `21` no Juros Global e `64` no
   Juros e Moeda, que são as do PortfolioRF —, e com elas o `Check Abi · LAg` media a
   proporção contra a quantidade do outro livro.
   ⚠️ **Fora da aba do PortfolioRF é no-op**: toda aba de trader tem UM livro só, então
   `trader` é constante e a chave não muda de comportamento. É a mesma razão pela qual o
   `trader` entrou no `_NONFX_JOIN_KEYS`/`_FX_JOIN_KEYS` do backend no mesmo dia.
   ⛔ **Não é o `rowKey`**, que leva `group` — `fund_rows` não tem essa coluna.
   ⚠️ Mora aqui, no `pos-helpers.js`, porque os consumidores estão em DOIS arquivos
   (`pos-fundtables.js`, publicado no snapshot, e `pos-fundsplit.js`, que não é) e duas
   cópias divergiriam caladas — foi exatamente assim que este defeito nasceu, com a mesma
   expressão escrita à mão em 4 lugares. O `pos-helpers.js` está na lista do
   `snapshot/viewer/index.html`, então o viewer publicado continua de pé. */
function fundBreakKey(r) {
  return `${r.instrument_reference}||${r.area}||${r.subarea}||${r.strategy}`
       + `||${r.maturity ?? ''}||${r.trader ?? ''}`;
}

/* ── SWAP DE JUROS: o espelho no RF é ANÁLISE À PARTE (25/11/2026) ───────────────────
   Regra da mesa: *"por mais que sejam de JUROS (o Abinader e o Lucas operam e deveriam
   alocar no RF nos 10%), nesses casos vai ser sempre uma análise à parte — talvez entre e
   talvez não, e não vai ser na proporção de 10%. Então quero que os checks somente apontem
   um alerta amarelo para verificar."*
   ⛔ Por isso o swap NÃO recebe veredito de proporção em `rfCheckCell` (nem ✓ nem ⛔): o
   alvo de 10% não vale para ele, e tanto o verde quanto o vermelho afirmariam sobre uma
   régua que a mesa acabou de dizer que não se aplica. ⚠ amarelo é o veredito honesto.
   ⚠️ Identidade por DUAS vias porque a linha chega de dois jeitos: **consolidada** (com
   `swap_detail`, que é como ela aparece na tabela de Posição) e **crua**, com o nome da
   perna (`SWAP_COP_IBR_12.190_20271117`), que é como o backend a manda na faixa
   `rf_faltantes`. Só uma das duas deixaria metade dos caminhos sem a regra. */
const _SWAP_RX = /^SWAP[_ ]/i;
function isSwapJuros(r) {
  if (!r) return false;
  if (r.swap_detail != null) return true;
  return _SWAP_RX.test(String(r.instrument_name ?? ''))
      || _SWAP_RX.test(String(r.instrument_reference ?? ''));
}
