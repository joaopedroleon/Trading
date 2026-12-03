/* `DOLAR_CONSOL_TAB_ID` mora no pos-state.js (registro único de ids de aba). */
const UC_FACE_USD = 50_000;   // face do contrato de dólar cheio (UC)
const dolarConsolData = {};   // trader → API response (cache próprio, não conflita com posDataByTab)

// ── Trader da aba "Análise de Opções": o ÚLTIMO escolhido vale até ser trocado ──────
// Persiste em localStorage (mesmo padrão do `jgp_rolagem_cfg_v1`), então sobrevive a F5 e
// a reabrir a página. `ECotrim` é só o default de quem nunca escolheu.
// ⚠️ Valida contra `DOLAR_CONSOL_TRADERS` na leitura: um trader que saia da lista deixaria
// a aba pedindo `/reference` de alguém que não existe mais, e o <select> abriria vazio.
const LS_DOLAR_CONSOL_TRADER = 'jgp_dolar_consol_trader_v1';
const DOLAR_CONSOL_TRADERS = ['EMota', 'ECotrim', 'PortfolioRF', 'PAlves', 'GBranquinho', 'LAguiar', 'PAbinader'];
let dolarConsolTrader = (() => {
  try {
    const t = localStorage.getItem(LS_DOLAR_CONSOL_TRADER);
    if (t && DOLAR_CONSOL_TRADERS.includes(t)) return t;
  } catch (_) {}
  return 'ECotrim';
})();
/* nº de contratos equivalentes (1 casa, verde +, vermelho entre parênteses) */
function fmtUc(v) {
  if (v == null || !isFinite(v)) return '<span style="color:var(--text-muted)">—</span>';
  const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (v > 0) return `<span style="color:var(--green)">+${s}</span>`;
  if (v < 0) return `<span style="color:var(--red)">(${s})</span>`;
  return '<span style="color:var(--text-muted)">—</span>';
}

// Classifica a row como instrumento de dólar; null se não é.
function _dollarKind(r) {
  const ref = (r.instrument_reference || '').toUpperCase();
  const isCurncy = ref.endsWith('CURNCY');
  if (isCurncy && ref.startsWith('UC'))  return 'uc';    // dólar cheio (futuro)
  if (isCurncy && ref.startsWith('WDO')) return 'wdo';   // mini dólar (futuro)
  if (r.is_option && r.option_subtype === 'dol') return 'dolopt';
  // ⚠️ USD **e** BRL: `includes('BRL')` sozinho aceitaria uma EURBRL como instrumento de
  // DÓLAR. Não era visível enquanto o `option_undl` de um `Digital_EURBRL…` saía quebrado
  // ("IGITAL"); com o rótulo correto (set/2026) passaria a entrar nesta tabela. Mesmo
  // aperto no `_isDolUsdbrlOpt` (pos-render.js) e no `dollar_kind` (positions/classify.py).
  // ⭐ A EURBRL PASSOU A ENTRAR (set/2026, pedido da mesa) — mas com kind PRÓPRIO, nunca
  // como 'fxopt'. Ela é BRL contra EUR, e o que a traz para cá é só a PERNA DE BRL, que se
  // converte em UC-equivalente (ver `metric`/`ucEq`). O kind separado é o que permite (a)
  // dizer isso na tela, coluna Tipo + nota de rodapé, e (b) deixar o `dollar_kind` do
  // Python intocado — é ele que monta o NAV por caixinha de dólar, onde EURBRL não entra.
  if (r.is_option && r.option_subtype === 'fx') {
    const _u = (r.option_undl || '').toUpperCase();
    if (_u.includes('USD') && _u.includes('BRL')) return 'fxopt';
    if (_u.includes('EUR') && _u.includes('BRL')) return 'eurbrlopt';
  }
  if (r.is_fx) {
    const nm = (r.instrument_name || '').toUpperCase().replace(/\s/g, '');
    if (nm.includes('USD') && nm.includes('BRL')) return 'fxfwd';
  }
  return null;
}

const _DOLLAR_KIND_LABEL = {
  uc: 'Futuro cheio (UC)', wdo: 'Futuro mini (WDO)',
  dolopt: 'Opção DOL', fxopt: 'Opção USDBRL', fxfwd: 'Spot/Fwd USD/BRL',
  eurbrlopt: 'Opção EURBRL →USD',
};
// Tooltip da célula Tipo. Só a EURBRL tem: é a única linha da tabela cujo UC-equiv depende
// de uma PREMISSA (EURUSD parado) em vez de só de uma razão de contrato ou de face.
const _DOLLAR_KIND_TIP = {
  eurbrlopt: 'Opção EURBRL. O nocional em EUR já vem convertido a USD pelo EURUSD spot; '
           + 'o delta é contra o EURBRL. O UC-equiv é a PERNA DE BRL equivalente '
           + '(EURBRL = EURUSD × USDBRL, com EURUSD constante) — não é posição em dólar.',
};
/* Opções da tabela, quebradas por MOEDA — cada recorte é um BLOCO com total próprio
   (set/2026, pedido da mesa). DOL BMF e USDBRL somam a MESMA perna (dólar contra real) e
   por isso continuam juntos; a EURBRL entra por equivalência de perna de BRL, sob a
   premissa de EURUSD parado (ver `_DOLLAR_KIND_TIP` e a nota de rodapé) — misturá-la no
   mesmo subtotal escondia o tamanho dessa premissa dentro do número do dólar. */
const _DOLLAR_OPT_USDBRL_KINDS = new Set(['dolopt', 'fxopt']);

/* ☠️ `_dollarKind(r) != null` DEIXOU DE SIGNIFICAR "é dólar" quando a EURBRL passou a ter
   kind (set/2026) — e era exatamente esse teste que o chip de par das abas de trader
   (`_netFxPair`, pos-render.js) usava para carimbar 'USDBRL'. Sem separar os dois recortes,
   a EURBRL perderia o chip próprio que a mesa pediu e passaria a somar no chip do dólar,
   em silêncio. Quem pergunta "é dólar?" usa `isUsdBrlDollarRow`; quem pergunta "entra na
   tabela Consolidado Dólar?" continua usando `_dollarKind() != null`. */
const _DOLLAR_USDBRL_KINDS = new Set(['uc', 'wdo', 'dolopt', 'fxopt', 'fxfwd']);
function isUsdBrlDollarRow(r) {
  const k = _dollarKind(r);
  return k != null && _DOLLAR_USDBRL_KINDS.has(k);
}

/* ── Payload REAPROVEITÁVEL da aba de trader ───────────────────────────────────────────
   A aba "Análise de Opções" chama o MESMO `/api/positions/reference` que a aba do trader, e
   com os MESMOS parâmetros — conferido query string por query string: as duas mandam
   `use_groups=false` fora de EMota/ECotrim, e nada mais difere (o `fx_from_deals` da aba do
   PAbinader é a 2ª onda, vai para o `fxDealsByTab`, não para o `posDataByTab`). Aferido
   também no servidor: duas chamadas com os mesmos parâmetros devolvem payload idêntico,
   campo a campo. Então, quando a aba do trader acabou de buscar, refazer o request é pagar
   de novo por um resultado que já está na memória.

   ☠️ **Só vale DENTRO da janela de frescor** (`_cacheIsFresh`, 10s = o TTL do cache de preço
   da Bloomberg no backend). Fora dela esta função devolve `null` e a aba busca AO VIVO. É o
   que garante que o reuso nunca mostre número mais velho do que uma busca nova mostraria —
   sem isso a aba abriria com o preço do momento em que a PÁGINA carregou, que pode ser de
   horas atrás.
   ⚠️ A concordância de `use_groups` é CALCULADA dos dois lados, não escrita à mão: se um dia
   o `useGroups` de uma aba mudar no `TRADER_TABS`, o reuso se desliga sozinho em vez de
   servir um payload com outro corte de fundos. */
function _reusableTraderPayload(trader) {
  const tab = TRADER_TABS.find(t => t.trader === trader);
  if (!tab || !posDataByTab[tab.id]) return null;
  const dcNoGroups  = (trader !== 'EMota' && trader !== 'ECotrim');   // regra do loadDolarConsol
  const tabNoGroups = !tab.useGroups;                                 // regra do loadPositionsForTab
  if (dcNoGroups !== tabNoGroups) return null;
  if (!_cacheIsFresh(tab.id)) return null;
  return posDataByTab[tab.id];
}

function showDolarConsolTab() {
  activeTraderTab = DOLAR_CONSOL_TAB_ID;
  _showPanel(DOLAR_CONSOL_TAB_ID);

  // popula o seletor de trader uma vez
  const sel = document.getElementById('dolarConsolTraderSelect');
  if (sel && !sel.options.length) {
    sel.innerHTML = DOLAR_CONSOL_TRADERS.map(t => `<option value="${t}">${t}</option>`).join('');
    sel.value = dolarConsolTrader;
  }
  _openDolarConsol(dolarConsolTrader);
}

function selectDolarConsolTrader(trader) {
  dolarConsolTrader = trader;
  // Grava a escolha: é ela que a aba abre da próxima vez (inclusive depois de F5).
  try { localStorage.setItem(LS_DOLAR_CONSOL_TRADER, trader); } catch (_) {}
  _openDolarConsol(trader);
}

/* Abrir a aba (ou trocar o trader nela) — a ordem das 3 chances, da mais barata à mais cara:
     1) cache PRÓPRIO da aba, se FRESCO         → pinta na hora, 0 request
     2) payload da aba do trader, se FRESCO     → pinta na hora, 0 request
     3) busca AO VIVO
   ☠️ O `_cacheIsFresh` no passo 1 é a mudança que importa: antes bastava `dolarConsolData[t]`
   EXISTIR para a aba repintar dele, sem olhar idade nenhuma — abrir a aba às 16h mostrava o
   preço da última vez que ela foi aberta, ainda que de manhã, e nada na tela dizia isso.
   A aba continua **não se atualizando sozinha** (não entra em prefetch nenhum, não tem
   polling): quem dispara a busca é abrir a aba, trocar o trader, o ⟳ ou o "Atualizar tudo". */
async function _openDolarConsol(trader) {
  if (dolarConsolData[trader] && _cacheIsFresh(`dc:${trader}`)) {
    _dirtyTabs.delete(DOLAR_CONSOL_TAB_ID);
    renderDolarConsol(trader);
    return;
  }
  const reuse = _reusableTraderPayload(trader);
  if (reuse) {
    dolarConsolData[trader] = reuse;
    _noteFetchSig(`dc:${trader}`);
    _dirtyTabs.delete(DOLAR_CONSOL_TAB_ID);
    noteBbgSource(reuse);
    document.getElementById('srcLabel').textContent =
      `Abertura: ${fmtDate(reuse.opening_date)}  |  Boletas: ${fmtDate(reuse.ref_date)}`;
    // ⚠️ O cadastro de ticker de DOL NÃO vem no `/reference` — quem o busca é o
    // `loadDolarConsol`, que este caminho está pulando. Sem ele a coluna de ticker da
    // tabela de opções (`dolarOptTickers[...]`, adiante) sairia VAZIA, como se nenhuma
    // opção estivesse cadastrada. É cadastro, não preço: basta uma vez por página.
    await _ensureDolarOptTickers();
    renderDolarConsol(trader);
    return;
  }
  loadDolarConsol(trader);
}

/* Cadastro de ticker BBG das opções de DOL (arquivo local, 0,2s). Não é dado de mercado —
   só muda quando alguém edita um ticker na própria tela, e aí os handlers já atualizam o
   mapa em memória. Por isso é buscado UMA vez e não entra na janela de frescor. */
let _dolarOptTickersLoaded = false;
async function _ensureDolarOptTickers() {
  if (_dolarOptTickersLoaded) return;
  try {
    dolarOptTickers = await (await fetch(`${API_BASE}/api/positions/dolar-opt-tickers`)).json() || {};
    _dolarOptTickersLoaded = true;
  } catch { /* mantém o que tiver; tenta de novo na próxima abertura */ }
}

async function loadDolarConsol(trader, opts = {}) {
  const { fresh = false } = opts;
  const refDate   = document.getElementById('refDate').value;
  const status    = document.getElementById('refStatus');
  const btn       = document.getElementById('btnLoad');
  const container = document.getElementById('dolarConsolContainer');
  // As DUAS seções da aba (Consolidado Dólar e Análise de Opções) saem deste mesmo
  // request — a de opções é pintada por `renderOptionsAnalysis`, que antes ficava com a
  // tabela velha em silêncio durante a carga. Ver pos-busy.js.
  PosBusy.on('dc');
  status.textContent = 'Buscando dados...';
  status.style.color = 'var(--text-muted)';
  btn.disabled = true;
  try {
    const params = new URLSearchParams({ trader });
    if (refDate) params.set('ref_date', refDate);
    const forceOpening = document.getElementById('forceOpening').value;
    if (forceOpening) params.set('force_opening', forceOpening);
    if (fresh) params.set('fresh', 'true');
    // Só EMota/ECotrim usam grupos MM/MM Prev; demais traders trazem tudo ('Todos').
    if (trader !== 'EMota' && trader !== 'ECotrim') params.set('use_groups', 'false');
    // A Análise de Opções sai do MESMO /reference da aba do trader — e reusa o cache dela
    // (`_cacheIsFresh`). Se não passasse o mesmo modo, as duas discordariam no nocional.
    applyUsdbrlParam(params);
    const data = await (await fetch(`${API_BASE}/api/positions/reference?${params}`)).json();
    if (data.error) {
      status.textContent = 'Erro: ' + data.error;
      status.style.color = 'var(--red)';
      container.innerHTML = `<div class="card no-data">${data.error}</div>`;
      return;
    }
    dolarConsolData[trader] = data;
    _noteFetchSig(`dc:${trader}`);
    if (typeof renderUsdbrlChip === 'function' && activeTraderTab === DOLAR_CONSOL_TAB_ID)
      renderUsdbrlChip(data);
    status.textContent = '';
    document.getElementById('srcLabel').textContent =
      `Abertura: ${fmtDate(data.opening_date)}  |  Boletas: ${fmtDate(data.ref_date)}`;
    // mapa de tickers cadastrados (compartilhado com a aba Check Dólar Exposure) — é cadastro,
    // não preço: `_ensureDolarOptTickers` busca UMA vez por página (02/10/2026; antes refazia
    // o fetch a cada carga, inclusive no prefetch).
    await _ensureDolarOptTickers();
    if (dolarConsolTrader === trader) {
      // delta/preço live já vêm do backend (option_delta/price_live, inclusive DOL via ticker)
      renderDolarConsol(trader);
    }
  } catch (e) {
    status.textContent = 'Erro ao conectar: ' + e.message;
    status.style.color = 'var(--red)';
  } finally {
    PosBusy.off('dc');
    btn.disabled = false;
  }
}

function renderDolarConsol(trader) {
  const container = document.getElementById('dolarConsolContainer');
  if (!container) return;
  const data = dolarConsolData[trader];
  const navTrader = data?.traders?.[trader];

  // MM apenas; exclui Hedge_Cambial (igual ao filtro padrão da aba de posições); só dólar
  const rows = (data?.rows ?? [])
    .filter(r => r.group !== 'MM Prev' && r.subarea !== 'Hedge_Cambial')
    .map(r => ({ r, kind: _dollarKind(r) }))
    .filter(x => x.kind);

  if (!rows.length) {
    container.innerHTML = `<div class="card no-data">Nenhuma posição de dólar (UC/WDO, opção DOL/USDBRL/EURBRL, USD/BRL) para ${trader} no book MM.</div>`;
    return;
  }

  // métrica por linha (respeita delta manual e delta/preço live via ticker BBG p/ DOL)
  const metric = ({ r, kind }) => {
    const ref   = r.instrument_reference || '';
    const nav   = r.nav ?? navTrader;
    const isOpt = !!r.is_option;
    // delta efetivo: override manual → live BBG (ticker) → backend.
    // Normaliza pelo TIPO (CALL = +|δ|, PUT = −|δ|): o sinal cru da BBG reflete a
    // direção da posição cadastrada, e a direção já vem da qtd → evita inverter 2×.
    const ik = instKey(r);
    // delta: marreta → backend (live p/ DOL via ticker) → normalizado CALL/PUT (helper único)
    const delta = isOpt ? effectiveDelta(r) : 1;
    // preço efetivo (mesma fonte única das outras abas); sempre positivo.
    let price = effectivePrice(r);
    if (price != null) price = Math.abs(price);
    // exposição NOMINAL em USD (delta-independente)
    let nominalUsd;
    if (kind === 'dolopt')     nominalUsd = (r.final_qty != null) ? r.final_qty * UC_FACE_USD : null;          // face US$50k/contrato
    // fxopt e eurbrlopt: MESMO ramo de propósito. O `option_nominal_exp` do backend já sai
    // em USD para as duas — para a EURBRL ele é `qty_EUR × (USD por EUR) / nav` (o
    // `usd_factor` de `pricing/pnl.py`, que divide pelo spot USDEUR). Aferido em 09/09/2026:
    // 500.000 EUR → US$ 581.314, EURUSD 1,1626. Não converter aqui de novo.
    else if (kind === 'fxopt' || kind === 'eurbrlopt')
                               nominalUsd = (r.option_nominal_exp != null && nav) ? r.option_nominal_exp * nav : null;
    else                       nominalUsd = (r.pl != null && nav) ? r.pl * nav : null;                          // futuros/FX (delta=1)
    const expUsd = isOpt ? (nominalUsd != null && delta != null ? nominalUsd * delta : null) : nominalUsd;
    const expPct = (expUsd != null && nav) ? expUsd / nav : null;
    // UC-equivalente: futuros por contagem de contrato (razão fixa); opção DOL = qtd×delta;
    // USDBRL/spot = nocional ÷ face.
    // ⭐ **EURBRL cai no MESMO ÷ face, e a conta fecha sem ajuste extra.** A sensibilidade a
    // BRL de uma EURBRL é `δ × nocional_EUR × ΔEURBRL`; com `EURBRL = EURUSD × USDBRL` e
    // EURUSD parado, `ΔEURBRL = EURUSD × ΔUSDBRL`, logo ela iguala a de uma USDBRL de
    // `δ × nocional_EUR × EURUSD` dólares — que é EXATAMENTE o `expUsd` desta linha (o
    // nocional já vem convertido pelo EURUSD, ver acima). Daí `expUsd / face` ser o
    // UC-equivalente correto. A premissa (EURUSD constante) vai no tooltip e no rodapé.
    let ucEq;
    if (kind === 'uc')          ucEq = r.final_qty != null ? r.final_qty : null;          // dólar cheio 1:1
    else if (kind === 'wdo')    ucEq = r.final_qty != null ? r.final_qty / 5 : null;      // mini ÷ 5
    else if (kind === 'dolopt') ucEq = (r.final_qty != null && delta != null) ? r.final_qty * delta : null;
    else                        ucEq = expUsd != null ? expUsd / UC_FACE_USD : null;       // fxopt, fxfwd
    const premium = (isOpt && r.final_qty != null && price != null && r.calc_factor != null)
                    ? r.final_qty * price * r.calc_factor : null;
    return { ref, ik, nav, isOpt, kind, delta, price, expUsd, expPct, ucEq, premium };
  };

  const optUsdRows = rows.filter(x => _DOLLAR_OPT_USDBRL_KINDS.has(x.kind));
  const futRows    = rows.filter(x => x.kind === 'uc' || x.kind === 'wdo' || x.kind === 'fxfwd');
  const eurbrlRows = rows.filter(x => x.kind === 'eurbrlopt');

  // Cabeçalho em DUAS linhas, padrão `.jgp-tbl` (mesmo da Análise de Opções logo abaixo):
  // a 1ª linha agrupa por natureza — o que o papel É, como ele está MARCADO, e o que isso
  // DÁ de exposição. Antes eram 10 colunas soltas numa faixa só, e "Delta" ao lado de
  // "Ticker BBG" ao lado de "Preço Live" não dizia que os três são a marcação.
  const head = `<thead>
    <tr>
      <th rowspan="2" class="left">Instrumento</th>
      <th rowspan="2" class="left">Tipo</th>
      <th rowspan="2" class="left">Vencto</th>
      <th rowspan="2" class="sep">Qtd Final</th>
      <th colspan="3" class="center sep">Marcação (BBG)</th>
      <th colspan="3" class="center sep">Exposição</th>
    </tr>
    <tr>
      <th class="sep">Delta</th>
      <th class="left">Ticker BBG (DOL)</th>
      <th>Preço Live</th>
      <th class="sep">Prêmio USD</th>
      <th>% NAV</th>
      <th>UC-equiv</th>
    </tr>
  </thead>`;

  let gPrem = 0, gUsd = 0, gPct = 0, gUc = 0;

  const deltaCell = (m) => {
    if (!m.isOpt) return `<td class="sep nd">1.00</td>`;
    const ek = m.ik.replace(/'/g, "\\'");
    const hasOv = deltaOverrides.has(m.ik);
    const bord = hasOv ? 'var(--green)' : 'var(--border)';
    const val = m.delta != null ? Number(m.delta.toFixed(4)) : '';
    return `<td class="sep"><input type="number" step="0.01" value="${val}"
      style="width:64px;text-align:right;background:var(--bg);color:var(--text);border:1px solid ${bord};border-radius:4px;padding:2px 4px"
      onchange="consolSetDelta('${ek}', this.value)"></td>`;
  };
  const tickerCell = (r, kind) => {
    if (kind !== 'dolopt') return `<td class="left nd">—</td>`;
    const ek = (r.instrument_reference || '').replace(/'/g, "\\'");
    const tk = (dolarOptTickers[r.instrument_reference] || '').replace(/"/g, '&quot;');
    return `<td class="left"><input type="text" value="${tk}" placeholder="ticker BBG"
      style="width:150px;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:4px;padding:2px 6px"
      onchange="consolSetTicker('${ek}', this.value)"></td>`;
  };

  /* Renderiza um conjunto de linhas e devolve o HTML + os subtotais daquele conjunto.
     Saiu de dentro do `renderBlock` porque o bloco de opções passou a ter DOIS níveis
     (bloco → vencimento) e os dois precisam da mesma soma. */
  const renderRows = (blockRows) => {
    let sUsd = 0, sPct = 0, sUc = 0, sPrem = 0;
    const trs = sortRows(blockRows.map(x => x.r)).map(r => {
      const x = blockRows.find(b => b.r === r);
      const m = metric(x);
      if (m.expUsd != null) { sUsd += m.expUsd; gUsd += m.expUsd; }
      if (m.expPct != null) { sPct += m.expPct; gPct += m.expPct; }
      if (m.ucEq   != null) { sUc  += m.ucEq;   gUc  += m.ucEq; }
      if (m.premium!= null) { sPrem+= m.premium; gPrem+= m.premium; }
      // fxopt e eurbrlopt cotam em % do nocional (FXOPT_PRICE PERC, já em USD no backend).
      const priceFmt = (m.kind === 'fxopt' || m.kind === 'eurbrlopt') ? fmtPricePct(m.price) : fmtPrice(m.price);
      const kindTip  = _DOLLAR_KIND_TIP[x.kind] ? ` title="${_DOLLAR_KIND_TIP[x.kind]}"` : '';
      return `<tr>
        <td class="lbl">${r.instrument_name ?? '—'}</td>
        <td class="left nd" style="font-size:11px"${kindTip}>${_DOLLAR_KIND_LABEL[x.kind]}${kindTip ? ' <span style="cursor:help">ⓘ</span>' : ''}</td>
        <td class="left">${fmtOptMaturity(r)}</td>
        <td class="sep">${fmtFinalQty(r.final_qty)}</td>
        ${deltaCell(m)}
        ${tickerCell(r, x.kind)}
        <td class="val">${priceFmt}</td>
        <td class="sep">${fmtMoney(m.premium)}</td>
        <td>${fmtPL(m.expPct, 'pct')}</td>
        <td class="dc-uc">${fmtUc(m.ucEq)}</td>
      </tr>`;
    }).join('');
    return { trs, sUsd, sPct, sUc, sPrem };
  };

  /* Respiro BRANCO entre blocos (e antes do TOTAL GERAL) — pedido da mesa (ago/2026):
     as réguas sozinhas não separavam "Opções" de "Futuros e Spot". É uma <tr> própria, com
     o fundo do CARD e sem régua (`.jgp-tbl tbody tr.gap`), e não padding da faixa seguinte:
     a faixa `.grp` tem fundo creme e borda embaixo, então o vazio sairia bege e riscado. */
  const spacer = `<tr class="gap"><td colspan="10"></td></tr>`;

  const subtotalRow = (label, s, cls = '', tip = '') => `<tr class="tot${cls}">
      <td class="lbl" colspan="7"${tip}>${label}</td>
      <td class="sep">${fmtMoney(s.sPrem)}</td>
      <td>${fmtPL(s.sPct, 'pct')}</td>
      <td class="dc-uc">${fmtUc(s.sUc)}</td>
    </tr>`;

  /* Bloco do corpo. Com `byMaturity`, quebra por VENCIMENTO — cada faixa com subtotal
     próprio e SEM cabeçalho (pedido da mesa, ago/2026: o rótulo do subtotal já diz a data,
     e a faixa "Vencimento XXX" em cima de 2-3 linhas pesava mais do que separava). A quebra
     em si continua: a exposição de dólar POR VENCIMENTO é a leitura que importa (rolagem), e
     com as opções intercaladas pela ordem de área/sub-área/estratégia do `sortRows` ela tinha
     de ser somada de cabeça. O tooltip do `~` (vencimento derivado do nome) migrou junto,
     do cabeçalho para o rótulo do subtotal — é o único lugar que ainda mostra a data.
     ⚠️ A ordenação é sobre a data ISO crua (`YYYY-MM-DD` ordena certo como string) — NÃO
     sobre o `fmtDate` (dd/mm/aaaa), que ordenaria por dia do mês. Linha sem vencimento
     (não deveria haver em opção, mas o campo é opcional) cai numa faixa própria, no fim. */
  const renderBlock = (title, blockRows, byMaturity = false) => {
    if (!blockRows.length) return '';
    // Faixa de subgrupo dentro do corpo (padrão `.jgp-tbl`) — o respiro entre blocos vem
    // do padding-top dela, não de uma <tr> vazia (que virava buraco na imagem copiada).
    const header = `<tr class="grp"><td colspan="10">${title}</td></tr>`;
    if (!byMaturity) {
      const s = renderRows(blockRows);
      return header + s.trs + subtotalRow(`Subtotal · ${title}`, s);
    }
    const byMat = new Map();
    for (const x of blockRows) {
      const { iso, derived } = optMaturity(x.r);
      const k = iso || '';
      if (!byMat.has(k)) byMat.set(k, { derived: false, rows: [] });
      byMat.get(k).rows.push(x);
      if (derived) byMat.get(k).derived = true;
    }
    const keys = [...byMat.keys()].sort((a, b) =>
      (a === '' ? 1 : b === '' ? -1 : String(a).localeCompare(String(b))));
    const blk   = { sUsd: 0, sPct: 0, sUc: 0, sPrem: 0 };
    const parts = [];
    for (const k of keys) {
      const g   = byMat.get(k);
      const s   = renderRows(g.rows);   // ⚠️ 1× por conjunto: acumula os `g*` do TOTAL GERAL
      const lbl = k ? fmtDate(k) + (g.derived ? '~' : '') : 'Sem vencimento';
      const tip = g.derived
        ? ' title="Vencimento (~) lido do NOME do instrumento — o JRS não trouxe maturity para ao menos uma linha deste vencimento."' : '';
      parts.push({ s, lbl, tip });
      blk.sUsd += s.sUsd; blk.sPct += s.sPct; blk.sUc += s.sUc; blk.sPrem += s.sPrem;
    }
    /* UM vencimento só ⇒ UMA linha de total. Passou a importar quando o bloco de opções se
       quebrou por moeda (set/2026): o de EURBRL costuma ter vencimento único, e ali
       "Subtotal · 06/11/2026" seguido de "Subtotal · Opções EURBRL" repetia os MESMOS
       números em duas linhas. O rótulo funde bloco + data; a conta é a mesma. */
    if (parts.length === 1) {
      const p = parts[0];
      return header + p.s.trs + subtotalRow(`Subtotal · ${title} · ${p.lbl}`, p.s, '', p.tip);
    }
    const inner = parts.map(p => p.s.trs + subtotalRow(`Subtotal · ${p.lbl}`, p.s, ' tot-sub', p.tip)).join('');
    return header + inner + subtotalRow(`Subtotal · ${title}`, blk);
  };

  /* Um bloco por MOEDA da opção, cada um com seu total — o de dólar (DOL BMF + USDBRL) e o
     de EURBRL. `renderBlock` devolve '' para lista vazia, então o trader sem EURBRL vê
     exatamente a tabela de antes, com o título do bloco mais preciso. */
  const body = [
    renderBlock('Opções DOL / USDBRL', optUsdRows, true),
    renderBlock('Opções EURBRL', eurbrlRows, true),
    renderBlock('Futuros e Spot (UC / WDO / USD/BRL)', futRows),
  ].filter(Boolean).join(spacer);

  // TOTAL GERAL: `tot-grand` (régua dupla, caixa alta) para não se confundir com os
  // subtotais de bloco, que agora são `tot` — antes a distinção vinha da linha vazia.
  const grand = spacer + `<tr class="tot tot-grand">
    <td class="lbl" colspan="7">TOTAL DÓLAR — ${trader}</td>
    <td class="sep">${fmtMoney(gPrem)}</td>
    <td>${fmtPL(gPct, 'pct')}</td>
    <td class="dc-uc">${fmtUc(gUc)}</td>
  </tr>`;

  /* Nota de premissa. Aparece SÓ quando há EURBRL na tabela — é a única linha cujo
     UC-equiv não sai de uma razão de contrato/face, e sim de uma equivalência de perna de
     BRL que supõe o EURUSD parado. Fica dentro do `.section-copy-target` de propósito: o
     número copiado para o WhatsApp tem de levar a premissa com ele.
     ⚠️ Ela APONTA para o subtotal do bloco de EURBRL em vez de repetir o número: desde que o
     bloco de opções se quebrou por moeda (set/2026) a parcela já está numa linha própria da
     tabela, e ter os dois obrigaria a mesa a conferir se batem.
     ☠️ **`jgp-tbl-note` é obrigatório, não enfeite** (set/2026): o alvo do "⎘ Copiar" é o
     `.section-copy-target`, que é `width: fit-content` para medir exatamente a TABELA. Um
     parágrafo de texto corrido tem `max-content` gigante e passa a ditar esse fit-content —
     o alvo ia à largura do card e a imagem saía com uma faixa branca morta à direita
     (medido com as 2 EURBRL do EMota: alvo 1504px × tabela 1084px, 420px de branco em
     viewport de 1600 — e mais no monitor da mesa). A classe (`width:0; min-width:100%`)
     zera a contribuição do texto na largura e o devolve quebrando na borda da tabela.
     Mesma trava das notas da Análise de Opções, logo abaixo. */
  const eurbrlNote = eurbrlRows.length ? `<div class="jgp-tbl-note" style="margin-top:8px;font-size:11px;color:var(--text-muted);line-height:1.5">
      <b>EURBRL em UC-equiv:</b> o nocional em EUR vira USD pelo EURUSD spot e o delta é contra o EURBRL,
      então o número é a <b>perna de BRL equivalente</b> — a posição em USDBRL de mesma sensibilidade ao real,
      supondo <b>EURUSD constante</b> (EURBRL = EURUSD × USDBRL). Não é posição em dólar contra o euro.
      O tamanho dessa premissa é o <b>Subtotal · Opções EURBRL</b> acima
      (${eurbrlRows.length} linha${eurbrlRows.length > 1 ? 's' : ''}), que o total em dólar embute.
    </div>` : '';

  const navStr = navTrader ? `NAV: USD ${navTrader.toLocaleString('en-US',{maximumFractionDigits:0})}` : '';
  const netLabel = gUc >= 0 ? 'comprado' : 'vendido';
  const netColor = gUc >= 0 ? 'var(--green)' : 'var(--red)';
  container.innerHTML = `<div class="card">
    <div class="section-title" style="padding:8px 0 10px 0;display:flex;align-items:center;gap:16px;flex-wrap:wrap">
      <span>Consolidado Dólar <span style="font-weight:400;color:var(--text-muted);font-size:13px">— ${trader} (MM)</span></span>
      ${navStr ? `<span style="font-weight:400;color:var(--text-muted);font-size:12px">${navStr}</span>` : ''}
      <button class="btn btn-secondary" data-html2canvas-ignore="true" style="padding:3px 12px;font-size:12px;margin-left:auto" onclick="copyCardImage(this)">⎘ Copiar</button>
    </div>
    <div style="font-size:14px;margin-bottom:10px;padding:8px 12px;background:var(--bg-row-alt);border-left:3px solid var(--border);border-radius:4px">
      Posição líquida em dólar: <b style="color:${netColor};font-size:16px">${fmtUc(gUc)}</b> contratos equiv. de dólar cheio (UC) — <b>${netLabel}</b>
      <span style="color:var(--text-muted);font-size:11px">(face US$ ${UC_FACE_USD.toLocaleString('en-US')} · exposição ${fmtMoney(gUsd)})</span>
    </div>
    <div class="section-copy-target">
      <table class="jgp-tbl">
        ${head}
        <tbody>${body}${grand}</tbody>
      </table>
      ${eurbrlNote}
    </div>
  </div>`;

  renderOptionsAnalysis();   // segunda tabela (todas as opções MM) logo abaixo, mesmos dados
}

/* edição manual de delta (marreta global por instrumento) */
function consolSetDelta(ik, value) {
  const v = parseFloat(value);
  if (value === '' || isNaN(v)) deltaOverrides.delete(ik);
  else deltaOverrides.set(ik, v);
  _markTabsDirtyAndRerender();
}

/* salva o ticker BBG da opção de DOL (cache compartilhado); não re-renderiza p/ não perder o foco */
async function consolSetTicker(ref, ticker) {
  ticker = (ticker || '').trim();
  if (ticker) dolarOptTickers[ref] = ticker;
  else delete dolarOptTickers[ref];
  const status = document.getElementById('refStatus');
  try {
    await fetch(`${API_BASE}/api/positions/dolar-opt-tickers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [ref]: ticker }),
    });
    if (status) { status.textContent = 'Ticker salvo'; status.style.color = 'var(--text-muted)'; }
  } catch (e) {
    if (status) { status.textContent = 'Erro ao salvar ticker: ' + e.message; status.style.color = 'var(--red)'; }
  }
}

// opts.fresh: ignora o cache TTL de mercado do backend (⟳ da seção / "Atualizar tudo").
// Sem este fio o botão de atualizar passaria a servir cache — que é o que ele existe p/ furar.
async function loadDolarExposure(opts = {}) {
  const { fresh = false } = opts;
  const refDate   = document.getElementById('refDate').value;
  const status    = document.getElementById('refStatus');
  const srcLabel  = document.getElementById('srcLabel');
  const btn       = document.getElementById('btnLoad');
  const container = document.getElementById('dolarContainer');

  PosBusy.on('dolarexp');
  status.textContent = 'Buscando dados...';
  status.style.color = 'var(--text-muted)';
  btn.disabled = true;

  try {
    const params = new URLSearchParams();
    if (refDate) params.set('ref_date', refDate);
    const forceOpening = document.getElementById('forceOpening').value;
    if (forceOpening) params.set('force_opening', forceOpening);
    if (fresh) params.set('fresh', 'true');
    const data = await (await fetch(`${API_BASE}/api/positions/dolar-exposure?${params}`)).json();

    if (data.error) {
      status.textContent = 'Erro: ' + data.error;
      status.style.color = 'var(--red)';
      container.innerHTML = `<div class="card no-data">${data.error}</div>`;
      return;
    }

    posDataByTab[DOLAR_TAB_ID] = data;
    _noteFetchSig(DOLAR_TAB_ID);
    noteBbgSource(data);   // estado global (BBG viva/cache)
    status.textContent = '';
    srcLabel.textContent =
      `Abertura: ${fmtDate(data.opening_date)}  |  Boletas: ${fmtDate(data.ref_date)}`;
    await _ensureDolarOptTickers();   // cadastro, 1× por página (ver acima)
    // delta live das opções de DOL já vem do backend (option via ticker cadastrado)
    renderDolarTable(data);
  } catch (e) {
    status.textContent = 'Erro ao conectar: ' + e.message;
    status.style.color = 'var(--red)';
  } finally {
    PosBusy.off('dolarexp');
    btn.disabled = false;
  }
}

// Origem do NAV por fundo (out/2026): JDS.NAVS = NAV oficial + movimentações do dia (gravado
// ~16h); antes disso o backend usa o JRS (abertura) e o `nav_source_label` diz isso.
function _navSourceInline(data) {
  const lbl = data?.nav_source_label;
  if (!lbl) return '';
  const ok = /^JDS \(/.test(lbl);
  return ` <span style="color:${ok ? 'var(--text-muted)' : 'var(--yellow)'}" title="JDS = NAV oficial + movimentações do dia (o que o sistema de boletas usa p/ alocar); JRS = NAV de abertura, usado enquanto o JDS não gravou o dia (~16h).">(${lbl})</span>`;
}

function renderDolarTable(data) {
  const container = document.getElementById('dolarContainer');
  if (!container) return;

  const navDateStr = data.nav_date ? fmtDate(data.nav_date) : '—';
  const usdbrlStr  = data.usdbrl != null
    ? data.usdbrl.toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 }) : '—';
  const navMismatch = data.nav_date && data.opening_date && data.nav_date !== data.opening_date;
  const navInfo = `<span style="font-weight:400;color:${navMismatch ? 'var(--yellow)' : 'var(--text-muted)'};font-size:12px">
    ${navMismatch ? '⚠ ' : ''}NAV: ${navDateStr}${_navSourceInline(data)} &nbsp;·&nbsp; USDBRL (interno): ${usdbrlStr}</span>`;

  // Valor BRL de 1 contrato (mini=10, cheio=50) × preço do dólar (UCA PX_LAST)
  const miniVal = data.uca_px ? 10 * data.uca_px : null;
  const fullVal = data.uca_px ? 50 * data.uca_px : null;

  // ── Tabela única: 1 linha por fundo ──────────────────────────────────────
  // *.e = exposição BRL; *.q = qtd de contratos (para tooltip)
  const gz = () => ({ eo:0, et:0, ef:0, qo:0, qt:0, qf:0 });
  const grandTotal = { mini: gz(), cheio: gz(), option: gz(), fimie: 0, to:0, tt:0, tf:0, nav:0 };

  // NET (default): operações somam com sinal e netam contra o FIM IE.
  // GROSS (Sulamerica): |operações líquidas| + |FIM IE| — nunca netam.
  const _effExp = (opsNet, fimie, isSula) =>
    isSula ? Math.abs(opsNet) + Math.abs(fimie || 0) : opsNet + (fimie || 0);

  const bodyRows = data.funds.map(fund => {
    const nav = fund.nav;
    const isSula = /sulamerica/i.test(fund.fund_label);
    const sums = {};
    for (const c of _DOLAR_CATS) sums[c.key] = gz();
    for (const inst of fund.instruments) {
      const e = _dolarInstExp(inst);
      const s = sums[inst.category]; if (!s) continue;
      s.eo += e.opening || 0; s.et += e.trade || 0; s.ef += e.final || 0;
      s.qo += inst.opening_qty || 0; s.qt += inst.traded_qty || 0; s.qf += inst.final_qty || 0;
    }
    const fimie = fund.fim_ie_exp;

    // operações líquidas (mini+cheio+opções), com sinal
    const opsO = sums.mini.eo + sums.cheio.eo + sums.option.eo;
    const opsT = sums.mini.et + sums.cheio.et + sums.option.et;
    const opsF = sums.mini.ef + sums.cheio.ef + sums.option.ef;
    // FIM IE é posição estática: entra na abertura e na final, não nos trades
    const totO = _effExp(opsO, fimie, isSula);
    const totT = isSula ? Math.abs(opsT) : opsT;
    const totF = _effExp(opsF, fimie, isSula);

    for (const k of ['mini','cheio','option']) {
      grandTotal[k].eo += sums[k].eo; grandTotal[k].et += sums[k].et; grandTotal[k].ef += sums[k].ef;
      grandTotal[k].qo += sums[k].qo; grandTotal[k].qt += sums[k].qt; grandTotal[k].qf += sums[k].qf;
    }
    grandTotal.fimie += fimie || 0;
    grandTotal.to += totO; grandTotal.tt += totT; grandTotal.tf += totF;
    grandTotal.nav += nav || 0;

    const navStr = nav != null
      ? `BRL ${nav.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`
      : '<span style="color:var(--red)">—</span>';
    const regimeTag = `<span style="font-size:10px;color:var(--text-muted)">${isSula ? 'GROSS' : 'NET'}</span>`;

    const fimieCell = `<td class="num" style="border-left:1px solid var(--border)" title="Rateio proporcional do FIM IE">${_fmtBrl(fimie)}<br><span style="font-size:11px;color:var(--text-muted)">${(fimie != null && nav) ? fmtPct(fimie / nav) : '—'}</span></td>`;

    return `<tr>
      <td>${fundLabelMesa(fund.fund_label)} ${regimeTag}</td>
      <td class="num">${navStr}</td>
      ${_expCell(sums.mini.eo, nav, sums.mini.qo, true)}${_expCell(sums.mini.et, nav, sums.mini.qt)}${_expCell(sums.mini.ef, nav, sums.mini.qf)}
      ${_expCell(sums.cheio.eo, nav, sums.cheio.qo, true)}${_expCell(sums.cheio.et, nav, sums.cheio.qt)}${_expCell(sums.cheio.ef, nav, sums.cheio.qf)}
      ${_expCell(sums.option.eo, nav, sums.option.qo, true)}${_expCell(sums.option.et, nav, sums.option.qt)}${_expCell(sums.option.ef, nav, sums.option.qf)}
      ${fimieCell}
      ${_expCell(totO, nav, null, true)}${_expCell(totT, nav, null)}${_totalFinalCell(totF, nav ? totF / nav : null)}
      ${_reframeCell(totF, opsF, nav, isSula, miniVal, fullVal)}
    </tr>`;
  }).join('');

  const gnav = grandTotal.nav || null;
  const totalRow = `<tr class="area-divider" style="font-weight:600">
    <td>Total (BRL)</td>
    <td class="num">${gnav ? 'BRL ' + gnav.toLocaleString('pt-BR', { maximumFractionDigits: 0 }) : '—'}</td>
    ${_expCell(grandTotal.mini.eo, gnav, grandTotal.mini.qo, true)}${_expCell(grandTotal.mini.et, gnav, grandTotal.mini.qt)}${_expCell(grandTotal.mini.ef, gnav, grandTotal.mini.qf)}
    ${_expCell(grandTotal.cheio.eo, gnav, grandTotal.cheio.qo, true)}${_expCell(grandTotal.cheio.et, gnav, grandTotal.cheio.qt)}${_expCell(grandTotal.cheio.ef, gnav, grandTotal.cheio.qf)}
    ${_expCell(grandTotal.option.eo, gnav, grandTotal.option.qo, true)}${_expCell(grandTotal.option.et, gnav, grandTotal.option.qt)}${_expCell(grandTotal.option.ef, gnav, grandTotal.option.qf)}
    ${_expCell(grandTotal.fimie, gnav, null, true)}
    ${_expCell(grandTotal.to, gnav, null, true)}${_expCell(grandTotal.tt, gnav, null)}<td class="num" style="border-left:2px solid var(--border);border-right:2px solid var(--border)">${_brlPlain(grandTotal.tf)}<br><span style="font-size:12px">${gnav ? fmtPct(grandTotal.tf / gnav) : '—'}</span></td>
    <td class="num" style="${_SEP_TD};color:var(--text-muted)">—</td>
  </tr>`;

  const grp = lbl => `<th colspan="3" class="num" style="border-left:1px solid var(--border);text-align:center">${lbl}</th>`;
  const sub = lb => `<th class="num"${lb ? ' style="border-left:1px solid var(--border)"' : ''}>Abert.</th><th class="num">Trades</th><th class="num">Final</th>`;
  const subTotal = `<th class="num" style="border-left:2px solid var(--border)">Abert.</th><th class="num">Trades</th><th class="num" style="border-left:2px solid var(--border);border-right:2px solid var(--border)">Final</th>`;

  const legend = `<div style="margin-top:8px;font-size:11px;color:var(--text-muted)">
    Limite 20%. <b>NET</b> (geral): operações de dólar netam contra o FIM IE. <b>GROSS</b> (Sulamerica): |operações| + |FIM IE|.
    &nbsp;Cor: <span style="color:var(--green)">&lt;15%</span> ·
    <span style="color:var(--alert-1)">15–17%</span> ·
    <span style="color:var(--alert-2)">17–19%</span> ·
    <span style="color:#fff;background:var(--alert-3);padding:0 4px">19–20%</span> ·
    <span style="color:#fff;background:var(--alert-4);padding:0 4px">&gt;20%</span></div>`;

  const mainTable = `
    <div class="card">
      <div class="section-title" style="padding:8px 0 10px 0;display:flex;align-items:baseline;gap:16px">
        <span>Exposição por fundo (BRL)</span>${navInfo}
      </div>
      <table class="data-table" style="white-space:nowrap;width:auto">
        <thead>
          <tr>
            <th rowspan="2">Fundo</th>
            <th rowspan="2" class="num">NAV</th>
            ${grp('Mini Dólar (WDO)')}${grp('Dólar Cheio (UC)')}${grp('Opções DOL')}
            <th rowspan="2" class="num" style="border-left:1px solid var(--border)">FIM IE</th>
            <th colspan="3" class="num" style="border-left:2px solid var(--border);border-right:2px solid var(--border);text-align:center">Total vs NAV — limite 20%</th>
            <th rowspan="2" class="num" style="${_SEP_TD};text-align:center">Reenquadramento<br><span style="font-weight:400;font-size:10px">(contratos p/ o limite)</span></th>
          </tr>
          <tr>${sub(true)}${sub(true)}${sub(true)}${subTotal}</tr>
        </thead>
        <tbody>${bodyRows}${totalRow}</tbody>
      </table>
      ${legend}
    </div>`;

  // ── Resumo de opções de DOL: delta editável (global, afeta todos os fundos) ─
  const optMap = new Map();   // key → { name, key, delta, px_last, mult, o, t, f }
  for (const fund of data.funds) {
    for (const inst of fund.instruments) {
      if (inst.category !== 'option') continue;
      const key = _dolarOptKey(inst);
      let agg = optMap.get(key);
      if (!agg) {
        agg = { name: inst.instrument_name || inst.instrument_reference, key,
                instrument_reference: inst.instrument_reference, instrument_name: inst.instrument_name,
                maturity: inst.maturity,
                delta: inst.delta, px_last: inst.px_last, mult: inst.mult, o:0, t:0, f:0, donos:{} };
        optMap.set(key, agg);
      }
      agg.o += inst.opening_qty || 0; agg.t += inst.traded_qty || 0; agg.f += inst.final_qty || 0;
      for (const td of inst.traders || []) {   // soma o final por trader entre os fundos
        agg.donos[td.trader] = (agg.donos[td.trader] || 0) + (td.final_qty || 0);
      }
    }
  }

  let optSumO = 0, optSumT = 0, optSumF = 0, optSumExp = 0, optAnyExp = false;
  const optRows = [...optMap.values()].map(a => {
    const ik  = instKey(a);
    const dl  = _effOptDelta(ik, a.delta, a.name);   // delta usado (normalizado por tipo)
    const ok  = dl != null && a.px_last != null;
    const exp = ok ? a.f * dl * a.mult * a.px_last : null;
    const ov  = deltaOverrides.has(ik);
    const sign = _optTypeSign(a.name);
    const defNorm = a.delta != null ? (sign != null ? sign * Math.abs(a.delta) : a.delta) : null;
    const kind = sign === 1 ? 'CALL' : sign === -1 ? 'PUT' : '';
    optSumO += a.o; optSumT += a.t; optSumF += a.f;
    if (exp != null) { optSumExp += exp; optAnyExp = true; }
    const ek  = a.key.replace(/'/g, "\\'");          // chave do ticker (instrument_reference)
    const ekd = ik.replace(/'/g, "\\'");             // chave da marreta de delta (instKey)
    const tk  = dolarOptTickers[a.key] || '';
    return `<tr>
      <td>${a.name} ${kind ? `<span style="font-size:10px;color:var(--text-muted)">${kind}</span>` : ''}</td>
      <td class="num">${fmtFinalQty(a.o)}</td>
      <td class="num">${fmtTradedQty(a.t)}</td>
      <td class="num">${fmtFinalQty(a.f)}</td>
      <td style="font-size:11px;color:var(--text-muted)">${_dolarDonos(a.donos) || '—'}</td>
      <td><input type="text" value="${tk.replace(/"/g, '&quot;')}" placeholder="ticker BBG"
        style="width:140px;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:4px;padding:2px 6px"
        onchange="dolarSetTicker('${ek}', this.value)"></td>
      <td class="num">${defNorm != null ? defNorm.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '—'}</td>
      <td class="num"><input type="number" step="0.01" value="${dl != null ? Number(dl.toFixed(4)) : ''}"
        style="width:64px;text-align:right;background:var(--bg);color:var(--text);border:1px solid ${ov ? 'var(--green)' : 'var(--border)'};border-radius:4px;padding:2px 4px"
        onchange="dolarSetDelta('${ekd}', this.value)"></td>
      <td class="num">${_fmtBrl(exp)}</td>
    </tr>`;
  }).join('');

  const optTotalRow = `<tr class="area-divider" style="font-weight:600">
    <td>Total</td>
    <td class="num">${fmtFinalQty(optSumO)}</td>
    <td class="num">${fmtTradedQty(optSumT)}</td>
    <td class="num">${fmtFinalQty(optSumF)}</td>
    <td></td><td></td><td class="num">—</td><td class="num">—</td>
    <td class="num">${optAnyExp ? _fmtBrl(optSumExp) : '<span style="color:var(--text-muted)">—</span>'}</td>
  </tr>`;

  const optTable = optMap.size ? `
    <div class="card">
      <div class="section-title" style="padding:8px 0 10px 0">
        <span>Opções de DOL — delta (altera todos os fundos)</span>
      </div>
      <table class="data-table" style="white-space:nowrap;width:auto">
        <thead><tr>
          <th>Opção</th><th class="num">Abertura</th><th class="num">Trades</th><th class="num">Final</th>
          <th>Donos</th><th>Ticker BBG</th><th class="num">Delta default</th><th class="num">Delta usado</th><th class="num">Exp. final (BRL)</th>
        </tr></thead>
        <tbody>${optRows}${optTotalRow}</tbody>
      </table>
    </div>` : '';

  container.innerHTML = mainTable + optTable + _renderFimIeTable(data);
}

// Gradação de cor para o limite de 100% do FIM IE.
function _fimLimitStyle(pct) {
  if (pct == null) return 'color:var(--text-muted)';
  const a = Math.abs(pct);
  if (a < 0.75) return 'color:var(--green)';
  if (a < 0.90) return 'color:var(--alert-1)';
  if (a < 1.00) return 'color:var(--alert-2)';
  if (a <= 1.01) return 'color:#fff;background:var(--alert-3);font-weight:700';
  return 'color:#fff;background:var(--alert-4);font-weight:700';
}

const _CAT_LABEL = { mini: 'Mini (WDO)', cheio: 'Cheio (UC)', option: 'Opção DOL' };

// Coluna "Donos": final por trader (não-zero), maior |qtd| primeiro. Aceita lista
// [{trader, final_qty}] (FIM IE) ou objeto {trader: final} (agregado de opções).
function _dolarDonos(traders) {
  if (!traders) return '';
  const arr = Array.isArray(traders)
    ? traders.map(t => [t.trader, t.final_qty])
    : Object.entries(traders);
  return arr.filter(([, q]) => Math.round(q) !== 0)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .map(([t, q]) => `${t} ${fmtFinalQty(q)}`)
    .join('  /  ');
}

// Check do veículo JGP FIM IE-A: posição de dólar por área-subárea-estratégia (limite 100% do NAV).
function _renderFimIeTable(data) {
  const positions = data.fim_ie_positions || [];
  const nav = data.fim_ie_nav;
  if (!positions.length && nav == null) return '';

  // consolida por subárea (ordena por subárea → instrumento)
  const rows = [...positions].sort((a, b) =>
    (a.subarea || '').localeCompare(b.subarea || '') ||
    (a.instrument_name || '').localeCompare(b.instrument_name || ''));

  let totExp = 0, anyExp = false;
  let lastGrp = null;
  let bodyHtml = '';
  let grpExp = 0;

  const flushGroup = () => {
    if (lastGrp !== null) {
      bodyHtml += `<tr style="font-weight:600;background:rgba(128,128,128,0.06)">
        <td colspan="7" style="text-align:right">Subtotal ${lastGrp}</td>
        <td class="num">${_fmtBrl(grpExp)}</td>
        <td class="num">${nav ? fmtPct(grpExp / nav) : '—'}</td>
      </tr>`;
    }
  };

  for (const p of rows) {
    const grp = p.subarea || '(sem subárea)';
    if (grp !== lastGrp) { flushGroup(); lastGrp = grp; grpExp = 0;
      bodyHtml += `<tr class="area-divider"><td colspan="9" style="font-weight:600;color:var(--text-muted)">${grp}</td></tr>`;
    }
    const e = _dolarInstExp(p);                 // mesma conta dos fundos (delta normalizado p/ opções)
    const ef = e.final;
    if (ef != null) { totExp += ef; anyExp = true; grpExp += ef; }
    const dlStr = p.category === 'option'
      ? (e.delta != null ? e.delta.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '—') : '';
    bodyHtml += `<tr>
      <td style="padding-left:18px">${p.instrument_name || p.instrument_reference}</td>
      <td>${_CAT_LABEL[p.category] || p.category}</td>
      <td class="num" title="${Math.round(p.opening_qty).toLocaleString('pt-BR')} contratos">${fmtFinalQty(p.opening_qty)}</td>
      <td class="num">${fmtTradedQty(p.traded_qty)}</td>
      <td class="num" style="font-weight:600" title="${Math.round(p.final_qty).toLocaleString('pt-BR')} contratos">${fmtFinalQty(p.final_qty)}</td>
      <td style="font-size:11px;color:var(--text-muted)">${_dolarDonos(p.traders) || '—'}</td>
      <td class="num">${dlStr}</td>
      <td class="num">${_fmtBrl(ef)}</td>
      <td class="num">${nav ? fmtPct(ef / nav) : '—'}</td>
    </tr>`;
  }
  flushGroup();

  const pctTot = nav ? totExp / nav : null;
  const navStr = nav != null ? `BRL ${nav.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}` : '—';
  const totalRow = `<tr class="area-divider" style="font-weight:700">
    <td colspan="7" style="text-align:right">TOTAL dólar vs NAV (limite 100%)</td>
    <td class="num">${anyExp ? _fmtBrl(totExp) : '—'}</td>
    <td class="num" style="${_fimLimitStyle(pctTot)};font-size:14px">${pctTot != null ? fmtPct(pctTot) + (Math.abs(pctTot) >= 0.95 ? ' ⚠' : '') : '—'}</td>
  </tr>`;

  const emptyMsg = positions.length ? '' :
    `<tr><td colspan="9" class="no-data" style="color:var(--text-muted)">Sem posição de dólar no FIM IE</td></tr>`;

  return `
    <div class="card">
      <div class="section-title" style="padding:8px 0 10px 0;display:flex;align-items:baseline;gap:16px">
        <span>Check JGP FIM IE — dólar por estratégia</span>
        <span style="font-weight:400;color:var(--text-muted);font-size:12px">NAV: ${navStr} · limite 100%</span>
      </div>
      <table class="data-table" style="white-space:nowrap;width:auto">
        <thead><tr>
          <th>Estratégia / Instrumento</th><th>Tipo</th>
          <th class="num">Abert. (qtd)</th><th class="num">Trades (qtd)</th><th class="num">Final (qtd)</th>
          <th>Donos</th><th class="num">Delta</th><th class="num">Exp. (BRL)</th><th class="num">% NAV</th>
        </tr></thead>
        <tbody>${bodyHtml}${emptyMsg}${totalRow}</tbody>
      </table>
    </div>`;
}

function dolarSetDelta(ik, value) {
  const v = parseFloat(value);
  if (value === '' || isNaN(v)) deltaOverrides.delete(ik);
  else deltaOverrides.set(ik, v);
  _markTabsDirtyAndRerender();
}

// Salva/atualiza o ticker BBG da opção no cache do backend (não re-renderiza p/ não perder o foco).
async function dolarSetTicker(optKey, ticker) {
  ticker = (ticker || '').trim();
  if (ticker) dolarOptTickers[optKey] = ticker;
  else delete dolarOptTickers[optKey];
  const status = document.getElementById('refStatus');
  try {
    await fetch(`${API_BASE}/api/positions/dolar-opt-tickers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [optKey]: ticker }),
    });
    if (status) { status.textContent = 'Ticker salvo'; status.style.color = 'var(--text-muted)'; }
  } catch (e) {
    if (status) { status.textContent = 'Erro ao salvar ticker: ' + e.message; status.style.color = 'var(--red)'; }
  }
}

/* ── Check Enquadramento — derivativos dos fundos RF (limite 100% NAV/caixinha) ── */
// opts.fresh: idem loadDolarExposure — o ⟳ desta seção passa {fresh:true}.
async function loadEnquadramentoRF(opts = {}) {
  const { fresh = false } = opts;
  const container = document.getElementById('enqRfContainer');
  if (!container) return;
  PosBusy.on('enqrf');
  try {
    const params = new URLSearchParams();
    const refDate = document.getElementById('refDate').value;
    if (refDate) params.set('ref_date', refDate);
    const forceOpening = document.getElementById('forceOpening').value;
    if (forceOpening) params.set('force_opening', forceOpening);
    if (fresh) params.set('fresh', 'true');
    const data = await (await fetch(`${API_BASE}/api/positions/enquadramento-rf?${params}`)).json();
    if (data.error) { container.innerHTML = `<div class="card no-data">${data.error}</div>`; return; }
    posDataByTab[ENQ_RF_TAB_KEY] = data;
    _noteFetchSig(ENQ_RF_TAB_KEY);
    noteBbgSource(data);   // estado global (BBG viva/cache)
    renderEnquadramentoRF(data);
  } catch (e) {
    container.innerHTML = `<div class="card no-data">Erro ao conectar: ${e.message}</div>`;
  } finally {
    PosBusy.off('enqrf');
  }
}

// Formatadores locais (qtd inteira · PU/preço 2 casas · taxa 3 casas).
function _enqNum(v, d = 2) { return (v == null || !isFinite(v)) ? '—' : v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }); }

const _ENQ_DOL_CAT = { mini: 'Mini (WDO)', cheio: 'Cheio (UC)', option: 'Opção' };

// Rótulo curto do ativo (cabeçalho de coluna): tira o sufixo " Comdty"/" Curncy".
function _enqInstLabel(bucketKey, inst) {
  const ref = inst.instrument_reference || '';
  // ⚗ Ativo acrescentado na simulação: a referência é um id interno (`sim-1`), que não diz
  // nada. O rótulo é o nome escolhido, com o frasco marcando que não é posição real.
  if (inst._novo) return `⚗ ${inst.instrument_name || 'simulado'}`;
  // ☠️ Opção de IDI tem FIGI no `instrument_reference` (`BBG0210H1210`) — rótulo ilegível.
  // O nome é que carrega vencimento/tipo/strike, então o rótulo sai dele: `04/27 P566800`.
  if (inst.category === 'idi_option')
    return (inst.instrument_name || '').replace(/^IDIX9\s*/i, '').replace(/\s*Index$/i, '') || ref || '—';
  if (bucketKey === 'di') return ref.replace(/\s*Comdty$/i, '') || inst.instrument_name || '—';
  return ref.replace(/\s*Curncy$/i, '') || inst.instrument_name || '—';
}

/* Painel do ⓘ: a CONTA aberta do ativo, linha a linha, até a exposição por unidade.
   ⚠️ Fica no CABEÇALHO da coluna, então só pode trazer o que é do INSTRUMENTO — quantidade e
   exposição mudam por fundo e vivem no tooltip da célula (`_enqMatrixCell`).
   ⚠️ `white-space: pre` no `.jgp-info`, logo o texto já sai quebrado daqui; e vai por
   `data-info`, que é atributo — HTML dentro imprimiria a tag como texto (o mesmo tropeço que
   o `title=` do `fmtFinalQty` já deu nesta tela). */
/* ── Painel do ⓘ num elemento FIXO no <body> ─────────────────────────────────
   ☠️ O painel em CSS puro (`.jgp-info::after`, `position:absolute`) era **CORTADO**: a matriz
   vive dentro de um `overflow-x:auto`, que é contexto de recorte, e o painel passou de ~250px
   para ~450px de altura quando ganhou o bloco "por fundo". Medido em 05/11/2026: ele ia até
   y=920 com o container terminando em y=655 — o rodapé do painel (justamente o "por fundo")
   simplesmente não existia na tela, sem erro nenhum.
   `position: fixed` escapa do recorte, mas aí as coordenadas têm de vir do JS. Daí este
   elemento único no <body>, posicionado no hover e preso à janela nos dois eixos.
   ⚠️ Um elemento SÓ, criado uma vez: a matriz é remontada a cada render e um painel por ⓘ
   vazaria nós a cada atualização. */
let _enqPop = null;
function _enqPopEl() {
  if (_enqPop && document.body.contains(_enqPop)) return _enqPop;
  _enqPop = document.createElement('div');
  _enqPop.id = 'enqInfoPop';
  _enqPop.hidden = true;
  document.body.appendChild(_enqPop);
  return _enqPop;
}
let _enqPopIcon = null;                    // âncora atual, para reposicionar no scroll
function _enqPopPlace(icon) {
  const el = _enqPopEl();
  const r = icon.getBoundingClientRect();
  const w = el.offsetWidth, h = el.offsetHeight, M = 8;
  el.style.left = Math.round(Math.min(Math.max(M, r.left), Math.max(M, innerWidth - w - M))) + 'px';
  // abre para baixo; se não couber, para cima — e nunca acima do topo da janela
  const abaixo = r.bottom + 6;
  el.style.top = Math.round(abaixo + h <= innerHeight - M ? abaixo
                                                          : Math.max(M, r.top - h - 6)) + 'px';
}
function _enqPopShow(icon) {
  const txt = icon.getAttribute('data-info');
  if (!txt) return;
  const el = _enqPopEl();
  el.textContent = txt;
  el.hidden = false;                       // mede DEPOIS de visível, senão altura = 0
  _enqPopIcon = icon;
  _enqPopPlace(icon);
}
function _enqPopHide() { _enqPopIcon = null; if (_enqPop) _enqPop.hidden = true; }

/* ☠️ No scroll, REPOSICIONA — não esconde. Esconder parecia o óbvio (painel `fixed` não pode
   ficar parado enquanto a âncora anda), e criava uma CORRIDA: o evento de `scroll` é entregue
   de forma assíncrona, então um scroll imediatamente anterior ao hover chega DEPOIS dele e
   apagava o painel recém-aberto. Medido: no 1º ⓘ da página isso dava ~50 % de "não abre", com
   o `left`/`top` já preenchidos (prova de que o show tinha rodado) e `hidden = true`.
   Reposicionar mata a corrida e ainda é melhor: a janela acompanha o ícone em vez de sumir. */
function _enqPopFollow() {
  if (!_enqPopIcon || !_enqPop || _enqPop.hidden) return;
  if (!document.body.contains(_enqPopIcon)) { _enqPopHide(); return; }   // matriz remontada
  _enqPopPlace(_enqPopIcon);
}

/* Delegado no documento: a matriz é remontada a cada render e religar listeners por ⓘ seria
   um lugar a mais de onde esquecer. `mouseover`/`mouseout` (e não `mouseenter`) porque só
   estes borbulham. */
document.addEventListener('mouseover', ev => {
  const ic = ev.target.closest && ev.target.closest('#enqRfContainer .jgp-info[data-info]');
  if (ic) _enqPopShow(ic);
});
document.addEventListener('mouseout', ev => {
  if (ev.target.closest && ev.target.closest('#enqRfContainer .jgp-info[data-info]')) _enqPopHide();
});
window.addEventListener('scroll', _enqPopFollow, { passive: true });

/* As linhas POR FUNDO, no fim do painel. ⭐ Entraram em 05/11/2026 para o ⓘ virar a ÚNICA
   janela: antes a quantidade e a exposição daquele fundo só existiam no `title` nativo da
   célula, e o browser desenhava os DOIS (a janela do ⓘ e o balão do SO por cima dela). São só
   3 fundos, então cabem no mesmo painel e os `title=` puderam sair da tabela inteira. */
function _enqPorFundo(L, porFundo) {
  if (!porFundo || !porFundo.length) return;
  L.push(''); L.push('  por fundo:');
  const w = Math.max(...porFundo.map(f => f.label.length));
  for (const f of porFundo) {
    L.push(`    ${f.label.padEnd(w)}  ${String(_enqNum(f.qty, 0)).padStart(9)} cts`
         + `   ${String(_enqNum(f.exp, 0)).padStart(16)}`
         + `   ${f.pct != null ? fmtPct(f.pct).padStart(8) : '       —'} do NAV`);
  }
}

function _enqInfoPanel(bucketKey, inst, porFundo) {
  const venc = inst.maturity ? fmtDate(inst.maturity) : '—';
  const nm = inst.instrument_name || inst.instrument_reference || '';
  const L = [];
  // 15: o rótulo mais longo é `tam. contrato` (13) — com padEnd(13) ele encostava no valor.
  const push = (k, v) => L.push('  ' + k.padEnd(15) + v);

  if (inst._novo) {
    L.push(`⚗ ${nm}`);
    L.push('Ativo ACRESCENTADO na simulação — não está na carteira.');
    L.push('');
    if (inst.maturity) push('vencimento', venc);
    if (inst.du != null) push('DU', String(inst.du));
    if (inst.rate != null) push('taxa', _enqNum(inst.rate, 4) + ' %');
    if (inst.px != null) push('preço', _enqNum(inst.px, 2));
    if (inst.mult != null) push('tam. contrato', _enqNum(inst.mult, 0));
    if (inst.spot != null) push('IDI spot', _enqNum(inst.spot, 2));
    if (inst.delta != null) push('delta', _enqNum(inst.delta, 6) + '   (digitado)');
    L.push('');
    const u = inst.unit_per_delta != null
      ? (inst.delta != null ? inst.delta * inst.unit_per_delta : null) : inst.unit;
    L.push(inst.unit_per_delta != null
      ? '  exposição = delta × nocional × qtd'
      : '  exposição = qtd × exposição por contrato');
    if (u != null) L.push(`              por contrato: ${_enqNum(u, 2)}`);
    _enqPorFundo(L, porFundo);
    return L.join('\n');
  }

  if (inst.category === 'idi_option') {
    const spot = inst.spot, K = inst.strike, bd = inst.bd;
    L.push(nm);
    L.push(`Opção de IDI — ${inst.kind === 'call' ? 'CALL' : 'PUT'}`);
    L.push('');
    push('vencimento', `${venc}   (1º dia útil do mês — regra da B3)`);
    push('strike', _enqNum(K, 0) + ' pts');
    push('Bd', `${inst.bd ?? '—'}   (DU até o vencimento — desconto)`);
    push('Vd', `${inst.vd ?? '—'}   (pregões até o último fixing — prazo da vol)`);
    push('IDI spot', _enqNum(spot, 2));
    L.push('');
    push('taxa DI', inst.rate != null ? _enqNum(inst.rate * 100, 4) + ' %  (curva DI no Bd)' : '—');
    if (spot && K && bd)
      push('strike lin.', `(${_enqNum(K, 0)}/${_enqNum(spot, 2)} − 1) × 252/${bd} = `
                          + (inst.k_lin != null ? _enqNum(inst.k_lin * 100, 3) + ' %' : '—'));
    // ⭐ A vol segue a regra da TELA de IDI: prêmio ⇒ implícita; sem prêmio ⇒ SABR da XP.
    // A da XP aparece ao lado mesmo quando não é a usada — é a conferência que mostra o
    // quanto o mercado está longe da superfície (medido em 05/11: 4,87 % × 6,57 %).
    if (inst.price != null) push('prêmio', _enqNum(inst.price, 2) + ' pts');
    push('vol', inst.vol != null ? `${_enqNum(inst.vol * 100, 3)} %   (${inst.vol_src || '—'})` : '—');
    if (inst.vol_xp != null && inst.vol_src !== 'SABR XP')
      push('vol XP', `${_enqNum(inst.vol_xp * 100, 3)} %   (superfície da XP — conferência)`);
    push('delta', inst.delta != null ? _enqNum(inst.delta, 6) + '   (Black-76 na taxa linear)' : '—');
    L.push('');
    L.push('  exposição = delta × IDI spot × qtd de contratos');
    if (inst.delta != null && spot != null)
      L.push(`              por contrato: ${_enqNum(inst.delta, 6)} × ${_enqNum(spot, 2)}`
             + ` = ${_enqNum(inst.delta * spot, 2)}`);
    if (inst.note) { L.push(''); L.push('  ' + inst.note); }
    if (inst.warn) { L.push(''); L.push('  ⚠ ' + inst.warn); }
    _enqPorFundo(L, porFundo);
    return L.join('\n');
  }

  if (bucketKey === 'di') {
    L.push(nm);
    L.push('Futuro de DI (B3)');
    L.push('');
    push('vencimento', venc);
    push('DU', String(inst.du ?? '—'));
    push('taxa', inst.rate != null ? _enqNum(inst.rate, 4) + ' %   (PX_LAST, Bloomberg)' : '—');
    L.push('');
    L.push('  PU = 100.000 / (1 + taxa)^(DU/252)');
    if (inst.rate != null && inst.du)
      L.push(`     = 100.000 / (1 + ${_enqNum(inst.rate, 4)}%)^(${inst.du}/252) = ${_enqNum(inst.pu, 2)}`);
    L.push('');
    L.push('  exposição = qtd × PU   (nocional, sem delta: futuro tem delta 1)');
    _enqPorFundo(L, porFundo);
    return L.join('\n');
  }

  // Caixinha dólar: futuro (mini/cheio) ou opção de DOL.
  L.push(nm);
  L.push('Dólar — ' + (_ENQ_DOL_CAT[inst.category] || inst.category || '—'));
  L.push('');
  push('vencimento', venc);
  // 4 casas: é cotação de câmbio (5,4321), e 2 esconderiam o movimento do dia.
  push('preço', _enqNum(inst.px, 4) + (inst.category === 'option' ? '   (UCA — spot do dólar)' : ''));
  push('tam. contrato', _enqNum(inst.mult, 0) + ' USD');
  if (inst.category === 'option') push('delta', inst.delta != null ? _enqNum(inst.delta, 4) : '—');
  L.push('');
  L.push(inst.category === 'option'
    ? '  exposição = delta × tam. contrato × spot × qtd'
    : '  exposição = tam. contrato × preço × qtd');
  if (inst.unit != null) L.push(`              por contrato: ${_enqNum(inst.unit, 2)}`);
  _enqPorFundo(L, porFundo);
  return L.join('\n');
}


// Colunas = união dos ativos entre os fundos, por caixinha; ordenadas por DU (DI) / ref.
function _enqInstCols(funds, bucketKey) {
  const seen = new Map();
  for (const f of funds) {
    const bk = (f.buckets || []).find(b => b.key === bucketKey);
    for (const i of ((bk && bk.instruments) || [])) {
      const ck = i.instrument_reference || i.instrument_name;
      if (ck && !seen.has(ck)) seen.set(ck, i);
    }
  }
  const arr = [...seen.entries()].map(([ck, inst]) => ({ ck, inst }));
  // Opção de IDI não tem `du` (tem `bd`); sem isto ela cairia no fim, longe do vértice de DI
  // do mesmo prazo — que é justamente com o que a mesa a compara.
  const _ord = i => i.du ?? i.bd ?? 1e9;
  arr.sort((a, b) => (_ord(a.inst) - _ord(b.inst)) || String(a.ck).localeCompare(String(b.ck)));
  return arr.map(({ ck, inst }) => {
    const porFundo = [];
    for (const f of funds) {
      const bk = (f.buckets || []).find(b => b.key === bucketKey);
      const i = ((bk && bk.instruments) || []).find(x => (x.instrument_reference || x.instrument_name) === ck);
      if (!i || !i.final_qty) continue;     // fundo sem a linha, ou zerado nela
      porFundo.push({ label: fundLabelMesa(f.fund_label), qty: i.final_qty, exp: i.exp,
                      pct: (i.exp != null && f.nav) ? i.exp / f.nav : null });
    }
    return { ck, label: _enqInstLabel(bucketKey, inst), info: _enqInfoPanel(bucketKey, inst, porFundo),
             // ⚠️ `category`/`delta` sobem para o cabeçalho poder oferecer o campo de delta:
             // ele é por ATIVO (uma coluna), não por fundo (uma célula).
             category: inst.category, delta: inst.delta, bucket: bucketKey };
  });
}

// Célula (fundo × ativo): % do NAV em cima, (quantidade final) embaixo. lb = borda de início do grupo.
function _enqMatrixCell(inst, nav, lb, ctx) {
  const bl = lb ? 'border-left:2px solid var(--border);' : '';
  // ⚠️ A tag vai na célula VAZIA também: em modo simulação o fundo pode receber quantidade
  // num ativo que ele não tem hoje, e sem o alvo o refresh não teria onde escrever.
  const tag = ctx ? ` data-enqpct="${_escHtml(`${ctx.bucket}|${ctx.ck}|${ctx.fund}`)}"` : '';
  if (!inst) {
    if (!(ctx && ctx.sim)) return `<td class="num" style="${bl}color:var(--text-muted)">—</td>`;
    return `<td class="num" style="${bl}"><span${tag} style="color:var(--text-muted)">—</span>`
         + `<br>${_enqSimQtyInput(ctx, null)}</td>`;
  }
  const pctStr = (inst.exp != null && nav) ? fmtPct(inst.exp / nav) : '—';
  const qty = Math.round(inst.final_qty || 0).toLocaleString('pt-BR');
  if (ctx && ctx.sim)
    return `<td class="num" style="${bl}"><span${tag}>${pctStr}</span>`
         + `<br>${_enqSimQtyInput(ctx, inst.final_qty)}</td>`;
  /* ⛔ SEM `title=`: a aritmética daquele fundo (qtd → exposição → % do NAV) mora no painel do
     ⓘ do cabeçalho, na seção "por fundo". Eram dois tooltips para o mesmo ativo — a janela
     estilizada e o balão nativo do SO —, e o nativo ainda era o único com o delta na conta. */
  return `<td class="num" style="${bl}"><span${tag}>${pctStr}</span>`
       + `<br><span style="font-size:11px;color:var(--text-muted)">(${qty})</span></td>`;
}

/* Campo de DELTA no cabeçalho da coluna — só em opção, e só em modo simulação.
   ⚠️ Fica no cabeçalho porque o delta é do ATIVO: a mesma opção tem um delta só, qualquer que
   seja o fundo que a carrega. Pôr um por célula deixaria marretar deltas diferentes para o
   mesmo papel em fundos diferentes, que é inventar dois mercados.
   ☠️ Vale tanto para a opção de IDI (`idi_option`) quanto para a de DÓLAR (`option`) — foi o
   buraco da 1ª versão: o `enqSimSetDelta` existia e NENHUMA tela o chamava, então o delta das
   opções já em carteira não dava para mexer. O teste não pegou porque chamava a função direto
   em vez de digitar no campo. */
/* O instrumento REAL (do cache do servidor), para os placeholders.
   ☠️ O cabeçalho e as células são montados a partir da view SIMULADA, então `inst.delta` e
   `inst.final_qty` ali já vêm marretados. Usá-los como placeholder faria o campo dizer
   "vazio = o real" mostrando o valor simulado — ou seja, mentindo justamente sobre qual é o
   número de verdade. O real só existe no `posDataByTab`. */
function _enqRealInst(bucket, ck, fund) {
  const d = (typeof posDataByTab !== 'undefined') ? posDataByTab[ENQ_RF_TAB_KEY] : null;
  for (const f of ((d && d.funds) || [])) {
    if (fund != null && f.fund_label !== fund) continue;
    for (const b of (f.buckets || [])) {
      if (b.key !== bucket) continue;
      for (const i of (b.instruments || []))
        if ((i.instrument_reference || i.instrument_name) === ck) return i;
    }
  }
  return null;
}

function _enqSimDeltaCell(ic) {
  if (ic.category !== 'idi_option' && ic.category !== 'option') return '';
  const k = `${ic.bucket}|${ic.ck}`;
  const v = (typeof _enqSim === "undefined") ? null : _enqSim.delta[k];
  const real = _enqRealInst(ic.bucket, ic.ck, null);
  const dReal = real ? real.delta : ic.delta;
  const ph = dReal != null ? _enqNum(dReal, 4) : '—';
  // `data-*` identificam o alvo no DOM: o `oninput` já carrega os mesmos valores, mas lê-los
  // de lá exigiria parsear a string do handler — e foi assim que um teste apontou para a
  // coluna errada e acusou um bug que não existia.
  return `<br><span style="font-weight:400;font-size:10px;color:var(--text-muted)">Δ</span>`
    + `<input type="text" inputmode="decimal" data-enqdelta="${_escHtml(ic.ck)}" data-enqbucket="${_escHtml(ic.bucket)}"
        value="${v != null ? _enqNum(v, 4) : ''}" placeholder="${ph}"
        oninput="enqSimSetDelta('${ic.bucket}','${_escHtml(ic.ck)}',this.value)"
        title="Delta simulado deste ativo, em todos os fundos. Vazio = o real (${ph})."
        style="width:72px;text-align:right;font-size:11px;padding:1px 3px;margin-left:3px">`;
}

/* Campo de quantidade da simulação. Mostra a quantidade REAL como placeholder: vazio = "usa a
   de verdade", e não "zero" — que seria zerar a linha sem querer. */
function _enqSimQtyInput(ctx, atual) {
  const k = `${ctx.bucket}|${ctx.ck}|${ctx.fund}`;
  const v = (typeof _enqSim === "undefined") ? null : _enqSim.qty[k];
  const real = _enqRealInst(ctx.bucket, ctx.ck, ctx.fund);     // ver `_enqRealInst`
  const qReal = real ? real.final_qty : atual;
  const ph = (qReal != null) ? Math.round(qReal).toLocaleString('pt-BR') : '0';
  return `<input type="text" inputmode="numeric" data-enqqty="${_escHtml(k)}"
     value="${v != null ? v : ''}" placeholder="${ph}"
     oninput="enqSimSetQty('${ctx.bucket}','${_escHtml(ctx.ck)}','${_escHtml(ctx.fund)}',this.value)"
     title="Quantidade simulada. Vazio = a real (${ph})."
     style="width:76px;text-align:right;font-size:11px;padding:1px 3px">`;
}

let enqDiTarget = 0.80;   // target de reenquadramento da caixinha DI (default 80% do NAV)

// Ajusta o target e re-renderiza a partir do cache (aceita "80" ou "0.80").
function enqSetDiTarget(v) {
  const p = parseFloat(String(v).replace(',', '.'));
  if (!isFinite(p) || p <= 0) return;
  enqDiTarget = p > 1.5 ? p / 100 : p;
  const cached = posDataByTab[ENQ_RF_TAB_KEY];
  if (cached) renderEnquadramentoRF(cached);
}

// Linha de ajuste da caixinha DI: quantos contratos do 1º vencimento (front do MERCADO)
// operar p/ trazer |exposição DI| ao target. net = Σ(qtd×PU) com sinal; reduz operando o front.
function _enqDiAdjust(fund, front) {
  const di  = (fund.buckets || []).find(b => b.key === 'di');
  const nav = fund.nav;
  const curPctStr = (di && di.pct != null) ? fmtPct(di.pct) : '—';
  if (!di || nav == null)
    return `<tr><td>${fundLabelMesa(fund.fund_label)}</td><td class="num" colspan="3" style="color:var(--text-muted)">—</td></tr>`;
  if (!front || !front.pu)
    return `<tr><td>${fundLabelMesa(fund.fund_label)}</td><td class="num" style="${_enqLimitStyle(di.pct)}">${curPctStr}</td>
      <td colspan="2" style="color:var(--text-muted)">front de DI indisponível</td></tr>`;

  const net       = di.net_exp || 0;
  const pu        = front.pu;
  const targetExp = enqDiTarget * nav;
  const diff      = Math.abs(net) - targetExp;    // >0 precisa reduzir; <0 folga

  let action;
  if (diff > 0) {
    const n     = Math.ceil(diff / pu);
    const verb  = net > 0 ? 'vender' : 'comprar';       // net long PU → vende; short → compra
    const color = net > 0 ? 'var(--red)' : 'var(--green)';
    action = `<span style="color:${color};font-weight:600">${verb} ${n.toLocaleString('pt-BR')}</span>`;
  } else {
    const n = Math.floor(Math.abs(diff) / pu);
    action = `<span style="color:var(--green)">dentro do target · folga ${n.toLocaleString('pt-BR')}</span>`;
  }
  return `<tr><td>${fundLabelMesa(fund.fund_label)}</td>
    <td class="num" style="${_enqLimitStyle(di.pct)}">${curPctStr}</td>
    <td class="num">${_fmtBrl(targetExp)}<br><span style="font-size:11px;color:var(--text-muted)">${fmtPct(enqDiTarget)}</span></td>
    <td class="num">${action}</td></tr>`;
}

function renderEnquadramentoRF(dataReal) {
  const container = document.getElementById('enqRfContainer');
  if (!container) return;
  /* ⚗ A simulação é uma CAMADA: o payload real fica intacto em `posDataByTab` (é o que
     `Limpar` devolve e o que o refresh in-place recalcula), e daqui para baixo tudo lê a
     `data` simulada. Com a simulação desligada, `data === dataReal`. */
  const sim  = (typeof enqSimAtivo === 'function') && enqSimAtivo();
  const data = sim ? _enqApplySim(dataReal) : dataReal;
  const funds   = data.funds || [];
  const buckets = (funds[0] && funds[0].buckets) ? funds[0].buckets : [];
  // colunas de ativos (união entre fundos) por caixinha
  const cols = buckets.map(b => ({ key: b.key, label: b.label, insts: _enqInstCols(funds, b.key) }));

  const navDateStr  = data.nav_date ? fmtDate(data.nav_date) : '—';
  const navMismatch = data.nav_date && data.opening_date && data.nav_date !== data.opening_date;
  const usdbrlStr   = data.usdbrl != null
    ? data.usdbrl.toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 }) : '—';

  const warn = (data.warnings && data.warnings.length)
    ? `<div style="margin:6px 0 10px 0;padding:8px 12px;background:var(--bg-row-alt);border-left:3px solid var(--yellow);border-radius:4px;font-size:12px;color:var(--yellow)">
         ${data.warnings.map(w => `⚠ ${w}`).join('<br>')}</div>`
    : '';

  // Cabeçalho: linha 1 = grupos (caixinhas); linha 2 = ativos + Total por grupo.
  const grpHead = cols.map(c =>
    `<th class="num" colspan="${c.insts.length + 1}" style="border-left:2px solid var(--border)">${c.label}</th>`).join('');
  // ⓘ por ativo, com a conta aberta (`_enqInfoPanel`). ⚠️ O painel tem ~420px e o `.jgp-info`
  // abre ancorado à ESQUERDA: nas colunas da metade direita isso o jogaria para fora da tela,
  // então ali ele inverte (`.rt`, ancorado à direita). O corte é pela posição da coluna no
  // cabeçalho INTEIRO, não dentro da caixinha — o que decide é a borda da janela.
  const _nInst = cols.reduce((a, c) => a + c.insts.length, 0);
  let _iCol = 0;
  const instHead = cols.map(c =>
    c.insts.map((ic, j) => {
      const rt = (_iCol++) >= _nInst / 2 ? ' rt' : '';
      /* ⛔ SEM `title=` aqui. Com os dois, o browser desenhava a janela do ⓘ E o balão nativo
         do SO por cima dela — e o balão nativo herdava do <th>, então aparecia inclusive ao
         passar o mouse no próprio ⓘ. A janela do ⓘ é a única, e traz tudo. */
      return `<th class="num"${j === 0 ? ' style="border-left:2px solid var(--border)"' : ''}>`
        + `${ic.label} <span class="jgp-info${rt}" data-info="${_escHtml(ic.info)}">&#9432;</span>`
        + (sim ? _enqSimDeltaCell(ic) : '') + `</th>`;
    }).join('')
    + `<th class="num" style="border-left:1px solid var(--border);font-weight:700">Total</th>`).join('');

  const body = funds.map(f => {
    const nav = f.nav;
    /* ⛔ **Mostrar ≠ ter limite** (03/11/2026). A aba passou a listar os TRÊS fundos do RF
       — a mesa reparou que o `Juros Global` não aparecia e o número interessa para todos —,
       mas ele **não tem** limite de derivativo. Pintar de vermelho, marcar ⚠ ou escrever
       ESTOURO num fundo sem teto é inventar um enquadramento que não existe. Quem tem teto
       vem do backend (`limite_deriv`, de `funds.PORTFOLIORF_REGRAS`). */
    const temLim = f.limite_deriv !== false;
    const estilo = p => temLim ? _enqLimitStyle(p) : '';
    const navStr = nav != null
      ? `BRL ${nav.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`
      : '<span style="color:var(--red)">—</span>';
    const groupCells = cols.map(c => {
      const bk  = (f.buckets || []).find(b => b.key === c.key);
      const lut = {};
      for (const i of ((bk && bk.instruments) || [])) lut[i.instrument_reference || i.instrument_name] = i;
      const instCells = c.insts.map((ic, j) => _enqMatrixCell(
        lut[ic.ck], nav, j === 0, { bucket: c.key, ck: ic.ck, fund: f.fund_label, sim })).join('');
      const totStr = (bk && bk.pct != null) ? fmtPct(bk.pct) + (bk.over ? ' ⚠' : '') : '—';
      const totCell = `<td class="num" data-enqtot="${_escHtml(`${c.key}|${f.fund_label}`)}" style="border-left:1px solid var(--border);font-weight:700;${estilo(bk ? bk.pct : null)}">${totStr}</td>`;
      return instCells + totCell;
    }).join('');
    // Total geral = soma dos MÓDULOS das caixinhas (não se compensam) — é a regra dos 100%.
    let totExp = 0, haveAny = false;
    for (const b of (f.buckets || [])) if (b.net_exp != null) { totExp += Math.abs(b.net_exp); haveAny = true; }
    const totPct  = (haveAny && nav) ? totExp / nav : null;
    const totOver = (temLim && totPct != null && totPct > 1.0);
    const totalGeral = `<td class="num" data-enqgrand="${_escHtml(f.fund_label)}" style="border-left:2px double var(--border);font-weight:700;${estilo(totPct)}">${totPct != null ? fmtPct(totPct) + (totOver ? ' ⚠' : '') : '—'}</td>`;
    const _stTag = ` data-enqstatus="${_escHtml(f.fund_label)}"`;
    const status = !temLim
      ? `<td class="num"${_stTag} style="color:var(--text-muted)" title="${_escHtml(
          fundLabelMesa(f.fund_label) + ' não está sujeito ao limite de 100% do NAV por '
          + 'caixinha (regra da mesa). O % continua aqui porque é o que está boletado — o '
          + 'que não existe é o teto.')}">sem limite</td>`
      : totOver
        ? `<td class="num"${_stTag} style="color:#fff;background:var(--alert-4);font-weight:700">ESTOURO</td>`
        : (totPct != null ? `<td class="num"${_stTag} style="color:var(--green)">OK</td>`
                          : `<td class="num"${_stTag} style="color:var(--text-muted)">—</td>`);
    return `<tr><td>${fundLabelMesa(f.fund_label)}</td><td class="num">${navStr}</td>${groupCells}${totalGeral}${status}</tr>`;
  }).join('');

  container.innerHTML = `<div class="card">
    <div class="section-title" style="padding:8px 0 6px 0">
      Enquadramento de derivativos — Fundos RF
      <span style="font-weight:400;color:${navMismatch ? 'var(--yellow)' : 'var(--text-muted)'};font-size:12px">
        ${navMismatch ? '⚠ ' : ''}Abertura: ${fmtDate(data.opening_date)} · Boletas: ${fmtDate(data.ref_date)} · NAV: ${navDateStr}${_navSourceInline(data)} · USDBRL (interno): ${usdbrlStr} · limite 100% do NAV por caixinha</span>
    </div>
    ${warn}
    ${(typeof _enqSimToolbar === 'function') ? _enqSimToolbar(data) : ''}
    <div style="overflow-x:auto"${sim ? ' class="enq-sim-on"' : ''}>
      <table class="data-table" style="white-space:nowrap;width:auto">
        <thead>
          <tr><th rowspan="2">Fundo</th><th class="num" rowspan="2">NAV</th>${grpHead}<th class="num" rowspan="2">Total geral</th><th rowspan="2">Status</th></tr>
          <tr>${instHead}</tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
    </div>
    <div style="font-size:11px;color:var(--text-muted);margin-top:8px">
      Cada célula: <b>% do NAV</b> e <b>(quantidade final)</b> por ativo. "Total" de cada caixinha = exposição líquida (netada com sinal, em módulo). <b>Total geral</b> = soma dos módulos das caixinhas (não se compensam entre si) — é o número da regra: <b>≤ 100% do NAV</b>. Ex.: 2% de DI + 108% de dólar = 110% (estouro). DI por PU (ao vivo BBG); dólar por nocional (valor-do-ponto × preço [× delta p/ opção]).</div>

    <div class="section-title" style="padding:14px 0 4px 0;font-size:14px">
      Ajuste da caixinha DI — operar o 1º vencimento
      <span style="font-weight:400;font-size:12px;color:var(--text-muted)">&nbsp;· target
        <input type="number" step="1" min="0" value="${Math.round(enqDiTarget * 1000) / 10}"
          onchange="enqSetDiTarget(this.value)"
          style="width:58px;padding:3px 6px;font-size:12px;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:4px"> % do NAV
        ${data.di_front ? `&nbsp;· front: <b>${(data.di_front.instrument_reference || '').replace(/\s*Comdty$/i, '')}</b> (venc ${data.di_front.maturity ? fmtDate(data.di_front.maturity) : '—'} · PU ${_enqNum(data.di_front.pu, 2)}${data.di_front.rate != null ? ' · taxa ' + _enqNum(data.di_front.rate, 3) + '%' : ''})` : ''}
      </span>
    </div>
    <table class="data-table" style="white-space:nowrap;width:auto">
      <thead><tr><th>Fundo</th><th class="num">Exp. DI atual</th>
        <th class="num">Exp. alvo</th><th class="num">Ação p/ ajustar</th></tr></thead>
      <tbody>${funds.map(f => _enqDiAdjust(f, data.di_front)).join('')}</tbody>
    </table>
    <div style="font-size:11px;color:var(--text-muted);margin-top:6px">
      Operando o DI mais curto <b>listado no mercado</b> (front): nº de contratos p/ trazer |exposição DI| ao target (arredonda p/ cima na correção). Vende se a exposição líquida do PU está comprada, compra se vendida.</div>
  </div>`;
  // Os campos que dependem do tipo só podem ser montados DEPOIS do innerHTML — eles escrevem
  // em `#enqSimAtivoWrap`/`#enqSimDeltaWrap`, que acabaram de nascer.
  if (sim && typeof _enqSimRenderAddForm === 'function') _enqSimRenderAddForm();
}

